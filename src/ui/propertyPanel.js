/**
 * 右侧属性面板：显示选中对象属性（道路/节点/线段）
 * Z 轴显示在状态栏（Z 字段），编辑用 PageUp/PageDown（见 SelectTool）。
 *
 * 样式系统（用户确认：一切都是样式说话）：
 *   - 样式 = { 道路等级, 默认宽度, 填充, 描边 }；内置 4 预设 + 自定义（map.styles）。
 *   - 颜色不可直接更改：通过"应用样式"（色条按钮组）或工具栏"新建样式"修改。
 *   - 宽度仍可自由调整（自定义覆盖，不影响样式默认宽度）。
 * 经 onApplyStyle / onRoadStyleChange / onNodeStyleChange 回调写回。
 */

import { nodeCount, nodeList } from '../models/nodes.js'
import { getRoadPreset, getGradeRank } from '../models/roadPresets.js'
import { getStyleById } from '../models/roadStyles.js'
import { REGION_TYPES, REGION_TYPE_ORDER, darken } from '../models/regionPresets.js'
import { REGION_PRESETS, REGION_PRESET_ORDER, resolveRegionPreset } from '../models/landUsePresets.js'
import { getRailPreset } from '../models/railPresets.js'
import { getPoiIcon, POI_DEFAULT_COLOR } from '../models/poiPresets.js'

export function initPropertyPanel({ getStyles, getRoads, onRoadStyleChange, onNodeStyleChange, onRegionChange, onRailChange, onPoiChange, onObjectName, onTextChange, onBasemapChange, onResizeModeChange, onBasemapDelete } = {}) {
  const section = document.querySelector('#property-panel-section')
  if (!section) return { showRoad() {}, showNothing() {} }

  const customStyles = () => (getStyles ? getStyles() : [])
  const allRoads = () => (getRoads ? getRoads() : [])

  /** HTML 转义（用户输入进属性面板 input value） */
  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  }

  /** 当前对象引用样式 id（道路级） */
  const roadStyleId = (road) => road.styleId ?? `preset:${road.preset ?? 'secondary'}`

  /** 图层顺序：该道路在所有道路中按渲染排序键（Z 升序 → 等级升序 → 插入序）的位置 */
  function layerOf(road) {
    const order = allRoads()
      .map((r, i) => ({ id: r.id, z: r.z ?? 0, grade: getGradeRank(r.preset), ord: i }))
      .sort((a, b) => a.z - b.z || a.grade - b.grade || a.ord - b.ord)
    const idx = order.findIndex((o) => o.id === road.id)
    return idx >= 0 ? { n: idx + 1, m: order.length } : null
  }

  /** 节点有效样式：nodeStyles 覆盖 -> 道路级 -> 预设；override 记录是否有覆盖，
   *  styleId 记录应用该覆盖时所用的样式（宽度单独调整等无样式来源时为 null）；
   *  preset 记录覆盖来源样式的等级（供段级渲染排序/多样式统计，与渲染一致） */
  function nodeStyle(road, i) {
    const p = getRoadPreset(road.preset)
    const ns = (road.nodeStyles && road.nodeStyles[i]) || null
    return {
      fill: ns?.fill ?? road.fill ?? p.fill,
      stroke: ns?.stroke ?? road.stroke ?? p.stroke,
      width: ns?.width ?? road.width ?? p.width,
      override: !!ns,
      styleId: ns?.styleId ?? null,
      preset: ns?.preset ?? road.preset,
    }
  }

  /** 应用样式已移至右侧「样式库」卡片面板（stylePanel.js），此处不再渲染 */

  /** 范围内全部实际生效样式统计（按显示名计数，按道路等级优先级排序）：
   *  「主路 ×2、支路 ×1」——快速路 > 主路 > 次级 > 支路。
   *  targets: { kind:'roads', roads:[road...] } | { kind:'segs', segs:[{road, segIndex}...] } */
  function collectStyleSummary(targets) {
    const counts = new Map()
    if (!targets) return []
    const gradeOf = (r, st) => getGradeRank(st.preset)
    const addNode = (r, ni) => {
      if (!r) return
      const st = nodeStyle(r, ni)
      let name
      if (st.styleId) name = getStyleById(st.styleId, customStyles()).name
      else if (st.override) name = '自定义覆盖'
      else name = getStyleById(roadStyleId(r), customStyles()).name
      const hit = counts.get(name)
      if (hit) hit.count++
      else counts.set(name, { name, count: 1, fill: st.fill, stroke: st.stroke, rank: gradeOf(r, st) })
    }
    if (targets.kind === 'roads') {
      for (const r of targets.roads) {
        if (!r) continue
        for (let i = 0; i < nodeCount(r.points); i++) addNode(r, i)
      }
    } else if (targets.kind === 'segs') {
      for (const s of targets.segs) {
        if (!s.road) continue
        const n = nodeCount(s.road.points)
        const ni = s.road.closed && s.segIndex === n - 1 ? n - 1 : s.segIndex
        addNode(s.road, ni)
      }
    }
    // 道路优先级：等级高者在前；同级按名称稳定
    return [...counts.values()].sort((a, b) => b.rank - a.rank || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }

  /** 样式行 HTML：局部选中（节点/线段）显示该节点实际样式；
   *  道路级/多选：单一显示样式名，总和多样式则列出「名 ×n」。 */
  const styleCellHtml = (currentStyleName, effFill, effStroke, summary) => {
    const swatch = `<span class="style-swatch" title="填充/描边预览" style="background:${effFill};border-color:${effStroke}"></span>`
    if (summary && summary.length > 1) {
      return (
        summary.map((e) => `${e.name} ×${e.count}`).join('、') +
        `<span class="style-swatch" title="首个样式预览" style="background:${summary[0].fill};border-color:${summary[0].stroke}"></span>`
      )
    }
    return currentStyleName + swatch
  }

  return {
    /** @param {{nodeIndex?: number, segmentIndex?: number}} extra
     *  @param {string} [multiLabel]
     *  @param {{kind:'roads', roads:object[]}|{kind:'segs', segs:{road,segIndex}[]}} [targets] 样式统计范围 */
    showRoad(road, extra, multiLabel, targets) {
      const render = () => {
        const preset = getRoadPreset(road.preset)
        const n = nodeCount(road.points)

        // 节点/线段级：确定"目标节点"（段样式取段起点节点；闭合段取末点）
        let targetNode = null
        let scopeLabel = null
        if (extra && extra.nodeIndex != null) {
          targetNode = extra.nodeIndex
          scopeLabel = `节点 ${extra.nodeIndex + 1} / ${n}`
        } else if (extra && extra.segmentIndex != null) {
          targetNode = road.closed && extra.segmentIndex === n - 1 ? n - 1 : extra.segmentIndex
          scopeLabel = `线段 ${extra.segmentIndex + 1}（节点 ${targetNode + 1}）`
        }

        const extraHtml = scopeLabel
          ? `<dt>${extra && extra.nodeIndex != null ? '节点' : '线段'}</dt><dd>${scopeLabel}（双击切换/插值，PageUp/Down 调 Z）</dd>`
          : `<dt>提示</dt><dd>拖动平移整条；再次点击可选中线段；节点可单独应用样式</dd>`

        // 当前样式名（节点/线段级：优先显示覆盖来源样式名，其次"自定义覆盖"）
        let currentStyleName
        if (targetNode != null) {
          const st = nodeStyle(road, targetNode)
          if (st.styleId) currentStyleName = getStyleById(st.styleId, customStyles()).name
          else if (st.override) currentStyleName = '自定义覆盖'
          else currentStyleName = getStyleById(roadStyleId(road), customStyles()).name
        } else {
          currentStyleName = getStyleById(roadStyleId(road), customStyles()).name
        }

        const effective = targetNode != null ? nodeStyle(road, targetNode) : null
        const effFill = effective ? effective.fill : road.fill ?? preset.fill
        const effStroke = effective ? effective.stroke : road.stroke ?? preset.stroke
        const effWidth = effective ? effective.width : road.width ?? preset.width

        // 道路级/多选：统计范围内全部实际样式；节点/线段级只看局部（诉求：显示按局部实际值）
        const summary = targetNode != null ? null : collectStyleSummary(targets)
        const layer = layerOf(road)

        section.innerHTML = `
          ${multiLabel ? `<p class="panel-multi-banner">${multiLabel}</p>` : ''}
          <h3 class="panel-title">道路属性${scopeLabel ? ` · ${scopeLabel}` : ''}</h3>
          <dl class="prop-list">
            <dt>ID</dt><dd>${road.id}</dd>
            <dt>名称</dt>
            <dd><input class="z-input" type="text" data-prop-name value="${escapeHtml(road.name || '')}" placeholder="未命名（路名默认不显示）" maxlength="40"></dd>
            <dt>等级</dt><dd>${preset.label}</dd>
            ${layer ? `<dt>图层</dt><dd>第 ${layer.n} / ${layer.m} 层（Z → 等级 → 插入序）</dd>` : ''}
            <dt>样式</dt><dd>${styleCellHtml(currentStyleName, effFill, effStroke, summary)}</dd>
            <dt>宽度</dt>
            <dd><input class="z-input" type="number" data-prop-width value="${effWidth}" min="1" max="40" step="1"></dd>
            ${extraHtml}
          </dl>`

        const widthEl = section.querySelector('[data-prop-width]')
        if (widthEl) {
          widthEl.addEventListener('change', () => {
            const w = Math.max(1, Math.min(40, Number(widthEl.value) || effWidth))
            widthEl.value = w
            if (targetNode != null) {
              if (onNodeStyleChange) onNodeStyleChange(road.id, targetNode, { width: w })
            } else if (onRoadStyleChange) onRoadStyleChange(road.id, { width: w })
          })
        }
        // 名称（第 19 步）：有值 = 已命名 -> 路名注记才会显示（配合"只显示已命名的路"）
        const nameEl = section.querySelector('[data-prop-name]')
        if (nameEl) {
          nameEl.addEventListener('change', () => {
            const v = nameEl.value.trim()
            if (onObjectName) onObjectName('road', road.id, v)
            else if (onRoadStyleChange) onRoadStyleChange(road.id, { name: v || undefined })
          })
        }
      }
      render()
    },
    /** 文字注记属性（第 19 步：纯净文字/行政区划）：文本、字号、颜色、描边、旋转、对齐 */
    showText(t) {
      if (!t) {
        this.showNothing()
        return
      }
      const render = () => {
        section.innerHTML = `
          <h3 class="panel-title">文字注记</h3>
          <dl class="prop-list">
            <dt>ID</dt><dd>${t.id}</dd>
            <dt>内容</dt>
            <dd><input class="z-input" type="text" data-text-value value="${escapeHtml(t.text || '')}" maxlength="60" placeholder="输入文字内容"></dd>
            <dt>字号</dt><dd><input class="z-input" type="number" data-text-size value="${t.size ?? 28}" min="8" max="120" step="1"></dd>
            <dt>颜色</dt><dd><input class="color-input" type="color" data-text-color value="${t.color || '#3C4658'}"></dd>
            <dt>描边</dt><dd><input class="color-input" type="color" data-text-stroke value="${t.stroke || '#FFFFFF'}"></dd>
            <dt>旋转</dt><dd><input class="z-input" type="number" data-text-rot value="${t.rotation ?? 0}" min="-180" max="180" step="5"></dd>
            <dt>对齐</dt>
            <dd>
              <button type="button" class="prop-toggle-btn" data-text-align="left" aria-pressed="${t.align === 'left'}">左</button>
              <button type="button" class="prop-toggle-btn" data-text-align="center" aria-pressed="${t.align === 'center'}">中</button>
              <button type="button" class="prop-toggle-btn" data-text-align="right" aria-pressed="${t.align === 'right'}">右</button>
            </dd>
            <dt>提示</dt><dd>拖动移动、双击改内容、Delete 删除；注记不参与 Z 分层（在路名之上、POI 之下）</dd>
          </dl>`

        const on = (sel, ev, fn) => {
          const el = section.querySelector(sel)
          if (el) el.addEventListener(ev, () => fn(el))
        }
        on('[data-text-value]', 'change', (el) => {
          const v = el.value.trim()
          if (onTextChange) onTextChange(t.id, { text: v || t.text })
        })
        on('[data-text-size]', 'change', (el) => {
          const v = Math.max(8, Math.min(120, Number(el.value) || t.size))
          el.value = v
          if (onTextChange) onTextChange(t.id, { size: v })
        })
        on('[data-text-color]', 'change', (el) => {
          if (onTextChange) onTextChange(t.id, { color: el.value })
        })
        on('[data-text-stroke]', 'change', (el) => {
          if (onTextChange) onTextChange(t.id, { stroke: el.value })
        })
        on('[data-text-rot]', 'change', (el) => {
          const v = Math.max(-180, Math.min(180, Number(el.value) || 0))
          el.value = v
          if (onTextChange) onTextChange(t.id, { rotation: v })
        })
        section.querySelectorAll('[data-text-align]').forEach((btn) => {
          btn.addEventListener('click', () => {
            if (onTextChange) onTextChange(t.id, { align: btn.dataset.textAlign })
            render()
          })
        })
      }
      render()
    },

    showNothing() {
      section.innerHTML = `
        <h3 class="panel-title">属性</h3>
        <p class="panel-hint" id="property-hint">未选中对象</p>`
    },

    /** 区域属性（与道路同语义：节点/线段级范围显示；整块改类型/填充/描边/透明度；Z 类型级共享只读） */
    showRegion(region, extra = null) {
      if (!region) {
        this.showNothing()
        return
      }
      /** 洞环（跨块展平编号，与 SelectTool._regionHoleList 同序）；兼容平铺形态 */
      const holeRingOf = (holeIndexOf) => {
        const raw = Array.isArray(region.holes) ? region.holes : []
        const aligned = raw.length > 0 && Array.isArray(raw[0])
        const list = []
        if (aligned) {
          for (const hs of raw) for (const h of Array.isArray(hs) ? hs : []) list.push(h)
        } else if (raw.length && typeof raw[0] === 'number') {
          list.push(raw)
        }
        return list[holeIndexOf] ?? null
      }
      // 当前编辑的环：主体 / 第 N 块（pieces）/ 镂空 N（holes）——用户要求镂空可选中编辑
      const ringName =
        extra && extra.holeIndexOf != null
          ? `镂空 ${extra.holeIndexOf + 1}`
          : extra && extra.ringIndex != null
            ? `第 ${extra.ringIndex + 2} 块`
            : null
      const ringPts = ringName
        ? nodeList(ringName.startsWith('镂空') ? holeRingOf(extra.holeIndexOf) : region.pieces?.[extra.ringIndex])
        : nodeList(region.points)
      const n = ringPts.length || nodeCount(region.points)
      const type = REGION_TYPES[region.type] ?? REGION_TYPES.land
      const fill = region.fill ?? type.fill

      // 节点/线段级范围（与道路面板一致）
      let targetNode = null
      let scopeLabel = null
      if (extra && extra.nodeIndex != null) {
        targetNode = extra.nodeIndex
        scopeLabel = `节点 ${extra.nodeIndex + 1} / ${n}`
      } else if (extra && extra.segmentIndex != null) {
        targetNode = extra.segmentIndex
        scopeLabel = `线段 ${extra.segmentIndex + 1}（节点 ${targetNode + 1}）`
      }

      const extraHtml = scopeLabel
        ? `<dt>${extra && extra.nodeIndex != null ? '节点' : '线段'}</dt><dd>${scopeLabel}（双击切换/插值，右键删点）</dd>`
        : ringName
          ? `<dt>编辑对象</dt><dd>${ringName}（${n} 个节点；拖动改这一圈，再次点击边缘可选中线段，节点可拖动/调曲线）</dd>`
          : `<dt>提示</dt><dd>拖动平移整块；再次点击边缘可选中线段；节点可拖动/调曲线</dd>`

      const render = () => {
        const curPreset = resolveRegionPreset(region.preset, region.type)
        const presetBtn = (id) => {
          const t = REGION_PRESETS[id]
          const on = id === curPreset.id
          return (
            `<button class="prop-preset-btn${on ? ' active' : ''}" data-region-type-sel="${id}" ` +
            `title="${t.label}" aria-label="${t.label}" aria-pressed="${on}">` +
            `<span class="preset-swatch" style="background:${t.fill};border-color:${t.stroke}"></span>` +
            `</button>`
          )
        }
        section.innerHTML = `
          <h3 class="panel-title">区域属性${scopeLabel ? ` · ${ringName ? `${ringName} · ` : ''}${scopeLabel}` : ringName ? ` · ${ringName}` : ''}</h3>
          <dl class="prop-list">
            <dt>ID</dt><dd>${region.id}</dd>
            <dt>名称</dt>
            <dd><input class="z-input" type="text" data-prop-name value="${escapeHtml(region.name || '')}" placeholder="未命名" maxlength="40"></dd>
            <dt>预设</dt>
            <dd>
              <span class="preset-group region-type-switch">
                ${REGION_PRESET_ORDER.map(presetBtn).join('')}
              </span>
            </dd>
            <dt>用地</dt><dd>${curPreset.label}${curPreset.kind === 'landuse' ? `（特殊用地，色系与「${curPreset.iconName}」同组）` : '（基础色）'}</dd>
            <dt>填充</dt><dd><input class="color-input" type="color" data-region-fill value="${fill}"></dd>
            <dt>透明度</dt><dd><input class="z-input" type="number" data-region-opacity value="${region.opacity ?? 1}" min="0" max="1" step="0.05"></dd>
            <dt>节点数</dt><dd>${n}</dd>
            <dt>Z</dt><dd>${region.z ?? 0}（由用地决定，类型级共享、无逐块 Z；特殊用地 z 介于陆地与道路之间）</dd>
            ${extraHtml}
          </dl>`

        section.querySelectorAll('[data-region-type-sel]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const t = btn.dataset.regionTypeSel
            if (t && onRegionChange) onRegionChange(region.id, { preset: t })
            render() // region 为 live 引用，重渲染显示新用地/色
          })
        })
        const fillEl = section.querySelector('[data-region-fill]')
        if (fillEl) {
          fillEl.addEventListener('change', () => {
            if (onRegionChange) onRegionChange(region.id, { fill: fillEl.value })
          })
        }
        const opacityEl = section.querySelector('[data-region-opacity]')
        if (opacityEl) {
          opacityEl.addEventListener('change', () => {
            const o = Math.max(0, Math.min(1, Number(opacityEl.value) || 1))
            opacityEl.value = o
            if (onRegionChange) onRegionChange(region.id, { opacity: o })
          })
        }
        const nameEl = section.querySelector('[data-prop-name]')
        if (nameEl) {
          nameEl.addEventListener('change', () => {
            const v = nameEl.value.trim()
            if (onObjectName) onObjectName('region', region.id, v)
            else if (onRegionChange) onRegionChange(region.id, { name: v || undefined })
          })
        }
      }
      render()
    },

    /** 铁路属性（样式切换由样式库负责，本面板仅调参：宽度/颜色(地铁航线)/虚线/Z） */
    showRail(rail, extra = null) {
      if (!rail) {
        this.showNothing()
        return
      }
      const n = nodeCount(rail.points)

      let scopeLabel = null
      if (extra && extra.nodeIndex != null) {
        scopeLabel = `节点 ${extra.nodeIndex + 1} / ${n}`
      } else if (extra && extra.segmentIndex != null) {
        scopeLabel = `线段 ${extra.segmentIndex + 1}`
      }
      const extraHtml = scopeLabel
        ? `<dt>${extra && extra.nodeIndex != null ? '节点' : '线段'}</dt><dd>${scopeLabel}（双击切换/插值，右键删点）</dd>`
        : `<dt>提示</dt><dd>拖动平移整条；再次点击边缘可选中线段；PageUp/Down 调 Z；样式切换请用样式库</dd>`

      const render = () => {
        const cur = getRailPreset(rail.preset)
        const isRailPattern = rail.preset === 'rail' // 铁路 = 固定黑白相间图案，无颜色/虚线可调
        section.innerHTML = `
          <h3 class="panel-title">铁路属性${scopeLabel ? ` · ${scopeLabel}` : ''}</h3>
          <dl class="prop-list">
            <dt>ID</dt><dd>${rail.id}</dd>
            <dt>名称</dt>
            <dd><input class="z-input" type="text" data-prop-name value="${escapeHtml(rail.name || '')}" placeholder="未命名" maxlength="40"></dd>
            <dt>宽度</dt><dd><input class="z-input" type="number" data-rail-width value="${rail.width ?? cur.width}" min="0.5" max="20" step="0.5"></dd>
            ${isRailPattern
              ? `<dt>图案</dt><dd>黑色描边 + 内部黑白相间（固定）</dd>`
              : `<dt>颜色</dt><dd><input class="color-input" type="color" data-rail-fill value="${rail.fill ?? cur.fill}" title="修改${cur.label}线色"></dd>
                 <dt>虚线</dt><dd><button type="button" class="prop-toggle-btn" data-rail-dash aria-pressed="${rail.dashed ? 'true' : 'false'}">${rail.dashed ? '虚线' : '实线'}</button></dd>`}
            <dt>Z</dt><dd>${rail.z ?? 0}（PageUp/Down 调整，与道路同空间）</dd>
            <dt>节点数</dt><dd>${n}</dd>
            ${extraHtml}
          </dl>`

        const widthEl = section.querySelector('[data-rail-width]')
        if (widthEl) {
          widthEl.addEventListener('change', () => {
            const w = Math.max(0.5, Math.min(20, Number(widthEl.value) || cur.width))
            widthEl.value = w
            if (onRailChange) onRailChange(rail.id, { width: w })
          })
        }
        const fillEl = section.querySelector('[data-rail-fill]')
        if (fillEl) {
          fillEl.addEventListener('input', () => {
            if (onRailChange) onRailChange(rail.id, { fill: fillEl.value })
          })
          fillEl.addEventListener('change', () => {
            render()
          })
        }
        const dashEl = section.querySelector('[data-rail-dash]')
        if (dashEl) {
          dashEl.addEventListener('click', () => {
            if (onRailChange) onRailChange(rail.id, { dashed: !rail.dashed })
            render()
          })
        }
        const nameEl = section.querySelector('[data-prop-name]')
        if (nameEl) {
          nameEl.addEventListener('change', () => {
            const v = nameEl.value.trim()
            if (onObjectName) onObjectName('rail', rail.id, v)
            else if (onRailChange) onRailChange(rail.id, { name: v || undefined })
          })
        }
      }
      render()
    },

    /** POI 属性（地图标记：名称/颜色；图标切换请用右侧样式库卡片，选中时高亮当前图标） */
    showPoi(poi, customIcons = []) {
      if (!poi) {
        this.showNothing()
        return
      }
      const render = () => {
        const isCustom = poi.icon && poi.icon.startsWith('custom:')
        const iconName = isCustom
          ? customIcons.find((c) => c.id === poi.icon.slice(7))?.name || '自定义'
          : getPoiIcon(poi.icon).name

        section.innerHTML = `
          <h3 class="panel-title">POI 属性</h3>
          <dl class="prop-list">
            <dt>ID</dt><dd>${poi.id}</dd>
            <dt>名称</dt>
            <dd><input class="z-input" type="text" data-poi-label value="${escapeHtml(poi.label || '')}" maxlength="40"></dd>
            <dt>图标</dt><dd>${iconName}（右侧样式库点击卡片切换）</dd>
            <dt>颜色</dt><dd><input class="color-input" type="color" data-poi-color value="${poi.color || POI_DEFAULT_COLOR}"></dd>
            <dt>固定大小</dt>
            <dd><button type="button" class="prop-toggle-btn" data-poi-fixed aria-pressed="${poi.fixed ? 'true' : 'false'}">${poi.fixed ? '开启' : '关闭'}</button>
              <span class="panel-hint">开启后 ≥5% 缩放保持大小，<5% 才开始缩小（永不隐藏）</span></dd>
            <dt>坐标</dt><dd>${poi.x}, ${poi.y}（尖端锚点）</dd>
            <dt>提示</dt><dd>双击标签可重命名；拖动移动；Delete 删除；POI 不参与 Z 分层（始终最上层）</dd>
          </dl>`

        const labelEl = section.querySelector('[data-poi-label]')
        if (labelEl) {
          labelEl.addEventListener('change', () => {
            const v = labelEl.value.trim()
            if (onPoiChange) onPoiChange(poi.id, { label: v })
          })
        }
        const fixedEl = section.querySelector('[data-poi-fixed]')
        if (fixedEl) {
          fixedEl.addEventListener('click', () => {
            if (onPoiChange) onPoiChange(poi.id, { fixed: !poi.fixed })
          })
        }
        const colorEl = section.querySelector('[data-poi-color]')
        if (colorEl) {
          colorEl.addEventListener('input', () => {
            if (onPoiChange) onPoiChange(poi.id, { color: colorEl.value })
          })
          colorEl.addEventListener('change', () => render())
        }
      }
      render()
    },

    /** POI 多选批量（全为 POI：批量颜色；图标经样式库批量切换；Delete 批量删除） */
    showPois(pois = []) {
      if (!pois.length) {
        this.showNothing()
        return
      }
      const first = pois[0]
      const render = () => {
        const sameColor = pois.every((p) => p.color === first.color)
        const sameFixed = pois.every((p) => p.fixed === first.fixed)
        section.innerHTML = `
          <h3 class="panel-title">POI 多选 · ${pois.length} 个</h3>
          <dl class="prop-list">
            <dt>图标</dt><dd>右侧样式库点击卡片批量切换</dd>
            <dt>颜色</dt>
            <dd><input class="color-input" type="color" data-poi-batch-color value="${first.color || POI_DEFAULT_COLOR}">${sameColor ? '' : '（颜色不一）'}</dd>
            <dt>固定大小</dt>
            <dd><button type="button" class="prop-toggle-btn" data-poi-batch-fixed aria-pressed="${first.fixed ? 'true' : 'false'}">${first.fixed ? '开启' : '关闭'}${sameFixed ? '' : '（不一）'}</button>
              <span class="panel-hint">批量应用到全部；开启后 ≥5% 缩放保持大小，<5% 才开始缩小（永不隐藏）</span></dd>
            <dt>提示</dt><dd>拖动整体移动；Delete 批量删除；修改将统一应用到全部 ${pois.length} 个</dd>
          </dl>`
        const colorEl = section.querySelector('[data-poi-batch-color]')
        if (colorEl) {
          colorEl.addEventListener('input', () => {
            if (onPoiChange) onPoiChange(first.id, { color: colorEl.value })
          })
          colorEl.addEventListener('change', () => render())
        }
        const fixedEl = section.querySelector('[data-poi-batch-fixed]')
        if (fixedEl) {
          fixedEl.addEventListener('click', () => {
            if (onPoiChange) onPoiChange(first.id, { fixed: !first.fixed })
          })
        }
      }
      render()
    },

    /** 混合选择（道路/线段 + POI）：仅支持整体移动 */
    showMixedSelect() {
      section.innerHTML = `
        <h3 class="panel-title">混合选择</h3>
        <p class="panel-hint">选择集包含道路/线段与 POI，仅支持整体移动；批量修改/删除请分别单选或多选同类对象。</p>`
    },

    /** 底图属性（选中底图后显示；调整大小/旋转/透明度/可见） */
    showBasemap(basemap, { resizeMode = false } = {}) {
      if (!basemap) {
        this.showNothing()
        return
      }
      const render = () => {
        section.innerHTML = `
          <h3 class="panel-title">底图属性</h3>
          <dl class="prop-list">
            <dt>文件</dt><dd>${basemap.originalName || '图片'}</dd>
            <dt>尺寸</dt><dd>${Math.round(basemap.worldWidth * 1000) / 1000} × ${Math.round(basemap.worldHeight * 1000) / 1000}（世界单位，校准所得）</dd>
            <dt>调整大小</dt>
            <dd><button type="button" class="prop-toggle-btn" data-bm-resize aria-pressed="${resizeMode ? 'true' : 'false'}">${resizeMode ? '开启' : '关闭'}</button>
            ${resizeMode ? `<div class="panel-warn">⚠ 调整大小会改变底图尺寸，导致与最初测得比例尺不一致</div>` : ''}</dd>
            <dt>旋转</dt><dd><input class="z-input" type="number" data-bm-rotation value="${Math.round((basemap.rotation ?? 0) * 100) / 100}" min="-360" max="360" step="1"> °</dd>
            <dt>透明度</dt><dd><input type="range" data-bm-opacity min="0.05" max="1" step="0.05" value="${basemap.opacity ?? 1}"> <b data-bm-opacity-val>${Math.round((basemap.opacity ?? 1) * 100)}%</b></dd>
            <dt>可见</dt><dd><input type="checkbox" data-bm-visible ${basemap.visible === false ? '' : 'checked'}> 显示底图</dd>
          </dl>`

        const resizeBtn = section.querySelector('[data-bm-resize]')
        if (resizeBtn) {
          resizeBtn.addEventListener('click', () => {
            const next = !resizeMode
            if (next && onResizeModeChange && onResizeModeChange(true) === false) return
            if (onResizeModeChange && !next) onResizeModeChange(false)
            // 面板状态由 main 的 syncPropertyPanel 统一刷新（此处 render 会以旧 resizeMode 覆盖）
          })
        }
        const rotEl = section.querySelector('[data-bm-rotation]')
        if (rotEl) {
          rotEl.addEventListener('change', () => {
            const v = Math.max(-360, Math.min(360, Number(rotEl.value) || 0))
            rotEl.value = String(v)
            if (onBasemapChange) onBasemapChange(basemap.id, { rotation: v })
          })
        }
        const opEl = section.querySelector('[data-bm-opacity]')
        const opVal = section.querySelector('[data-bm-opacity-val]')
        if (opEl) {
          opEl.addEventListener('input', () => {
            const v = Number(opEl.value)
            opVal.textContent = `${Math.round(v * 100)}%`
            const wrap = document.querySelector(`.basemap-wrap[data-bm-id="${basemap.id}"]`)
            if (wrap) wrap.style.opacity = String(v) // 即时预览
          })
          opEl.addEventListener('change', () => {
            if (onBasemapChange) onBasemapChange(basemap.id, { opacity: Number(opEl.value) })
          })
        }
        const visEl = section.querySelector('[data-bm-visible]')
        if (visEl) {
          visEl.addEventListener('change', () => {
            if (onBasemapChange) onBasemapChange(basemap.id, { visible: visEl.checked })
          })
        }
      }
      render()
    },

    /**
     * 已保存底图列表（底图工具激活且未选中任何图时显示——解决"隐藏后找不到图"）：
     * 每张图可 打开/隐藏、删除。
     */
    showBasemapSaved(list = []) {
      if (!list.length) {
        this.showNothing()
        return
      }
      section.innerHTML = `
        <h3 class="panel-title">底图</h3>
        <p class="panel-hint">未选中底图（点击画布上的底图可选中调整）；已保存 ${list.length} 张：</p>
        <div class="bm-list">
          ${list
            .map(
              (b) =>
                `<div class="bm-list-item" data-bm-id="${b.id}">
                  <span class="bm-list-name" title="${b.originalName || '图片'}">${b.originalName || '图片'}</span>
                  <span class="bm-list-actions">
                    <button type="button" class="prop-toggle-btn" data-bm-open>${b.visible === false ? '打开' : '隐藏'}</button>
                    <button type="button" class="prop-danger-btn" data-bm-del>删除</button>
                  </span>
                </div>`
            )
            .join('')}
        </div>`
      section.querySelectorAll('[data-bm-open]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = btn.closest('[data-bm-id]')
          const b = list.find((x) => x.id === item.dataset.bmId)
          if (b && onBasemapChange) onBasemapChange(b.id, { visible: b.visible === false })
        })
      })
      section.querySelectorAll('[data-bm-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = btn.closest('[data-bm-id]')
          const b = list.find((x) => x.id === item.dataset.bmId)
          if (b && onBasemapDelete) onBasemapDelete(b.id)
        })
      })
    },
  }
}
