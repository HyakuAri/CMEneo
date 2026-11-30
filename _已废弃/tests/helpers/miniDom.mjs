/**
 * 极简 DOM 桩（第 16 步导出弹窗接线回归；第 19 步扩展供图层面板使用）
 *
 * 目的：让 UI 的**真实代码路径**（弹窗选项读取 / 面板渲染 / 事件冒泡 / 虚拟化窗口）
 * 在 node 下可跑，从而测出"选项没传到导出""几万个对象铺满 DOM"这类
 * 只测纯函数测不出的接线缺陷。
 *
 * 选择器支持：#id | tag | .class | [data-x] | [data-x="v"] | 复合属性 | 后代组合
 *
 * 第 22 步：canvas 元素改为复用 `domStubs.makeFakeCanvasElement()`（带假 2D 上下文），
 * 使"真实 fabric.Canvas + 真实 UI 面板"能在同一个 document 下共存 ——
 * 启动回归 `bootWiring.test.js` 靠这一点直接 import `main.js` 重放白屏事故。
 */
import { makeFakeCanvasElement } from './domStubs.mjs'

/** dataset 属性名转换：fooBar -> foo-bar（与浏览器 dataset 语义一致） */
function camelToKebab(s) {
  return s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())
}

class StubEl {
  constructor(tag) {
    this.tagName = String(tag || '').toUpperCase()
    this.id = ''
    this.children = []
    this.parentNode = null
    this.attrs = new Map()
    this._listeners = new Map()
    this.checked = false
    this.value = ''
    this.hidden = false
    this.disabled = false
    this.style = {
      cssText: '',
      setProperty(k, v) {
        this[k] = v
      },
      getPropertyValue(k) {
        return this[k] ?? ''
      },
    }
    this.classList = {
      _s: new Set(),
      add(c) { this._s.add(c) },
      remove(c) { this._s.delete(c) },
      contains(c) { return this._s.has(c) },
      toggle(c, on) { if (on) this._s.add(c); else this._s.delete(c) },
    }
    // dataset 语义与浏览器一致：data-foo-bar <-> dataset.fooBar（连字符转驼峰）
    this.dataset = new Proxy(
      {},
      {
        get: (_, k) => this.attrs.get('data-' + camelToKebab(String(k))),
        set: (_, k, v) => {
          this.attrs.set('data-' + camelToKebab(String(k)), String(v))
          return true
        },
      }
    )
  }

  setAttribute(k, v) {
    this.attrs.set(k, String(v))
    if (k === 'id') this.id = String(v)
    // class 属性与 classList 同步（否则 `.foo` 选择器与 classList.contains 恒不匹配）
    if (k === 'class') {
      this.classList._s = new Set(String(v).split(/\s+/).filter(Boolean))
    }
  }

  getAttribute(k) {
    return this.attrs.has(k) ? this.attrs.get(k) : null
  }

  hasAttribute(k) {
    return this.attrs.has(k)
  }

  removeAttribute(k) {
    this.attrs.delete(k)
  }

  appendChild(child) {
    child.parentNode = this
    this.children.push(child)
    return child
  }

  /** 第三方库（fabric）会用的 DOM 变更方法 */
  append(...nodes) {
    for (const n of nodes) this.appendChild(n)
  }

  insertBefore(child, ref) {
    const i = ref ? this.children.indexOf(ref) : -1
    if (i >= 0) this.children.splice(i, 0, child)
    else this.children.push(child)
    child.parentNode = this
    return child
  }

  removeChild(child) {
    const i = this.children.indexOf(child)
    if (i >= 0) this.children.splice(i, 1)
    child.parentNode = null
    return child
  }

  replaceChild(next, prev) {
    const i = this.children.indexOf(prev)
    if (i >= 0) this.children[i] = next
    else this.children.push(next)
    next.parentNode = this
    prev.parentNode = null
    return prev
  }

  prepend(...nodes) {
    for (const n of nodes) {
      n.parentNode = this
      this.children.unshift(n)
    }
  }

  /** 第三方/UI 代码常用的插入 API（fabric 的 container.insertAdjacentHTML 等） */
  insertAdjacentHTML(pos, html) {
    const parsed = parseHtml(this, String(html))
    if (pos === 'afterbegin') this.children.unshift(...parsed)
    else if (pos === 'beforeend') this.children.push(...parsed)
    else this.children.push(...parsed)
    for (const p of parsed) p.parentNode = this
    this._html = (this._html || '') + String(html)
    return parsed
  }

  setPointerCapture() {}

  releasePointerCapture() {}

  focus() {}

  blur() {}

  contains(el) {
    let node = el
    while (node) {
      if (node === this) return true
      node = node.parentNode
    }
    return false
  }

  /** 元素几何/文档：fabric 的 createLowerCanvas 等会读（boot 回归需要真实 Canvas 能构造） */
  get ownerDocument() {
    return global.document
  }

  setProperty() {}

  getPropertyValue() {
    return ''
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700 }
  }

  getContext() {
    return null
  }

  get firstChild() {
    return this.children[0] || null
  }

  remove() {
    if (this.parentNode) {
      const i = this.parentNode.children.indexOf(this)
      if (i >= 0) this.parentNode.children.splice(i, 1)
    }
    this.parentNode = null
  }

  set innerHTML(html) {
    this._html = String(html)
    this.children = parseHtml(this, String(html))
  }

  get innerHTML() {
    return this._html || ''
  }

  get textContent() {
    return this._textContent != null ? this._textContent : ''
  }

  set textContent(v) {
    this._textContent = String(v)
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, [])
    this._listeners.get(type).push(fn)
  }

  removeEventListener() {}

  /** 模拟点击（等价于用户单击该元素：冒泡到父链上的监听器） */
  click() {
    return this.dispatchEvent({ type: 'click', target: this, bubbles: true, preventDefault() {}, stopPropagation() {} })
  }

  /** 冒泡派发（含父链），与浏览器一致；target 为参数或派发者自身 */
  dispatchEvent(ev) {
    if (!ev.target) ev.target = this
    let node = this
    while (node) {
      const list = node._listeners.get(ev.type)
      if (list) for (const fn of list.slice()) fn.call(node, ev)
      node = node.parentNode
    }
    return true
  }

  querySelector(sel) {
    const all = this.querySelectorAll(sel)
    return all.length ? all[0] : null
  }

  querySelectorAll(sel) {
    const out = []
    walk(this, (el) => {
      // canvas 等"外来元素"（fabric 建的）没有 attrs/_listeners -> 跳过，不参与选择器匹配
      if (!el.attrs || !el._listeners) return
      if (el !== this && matches(el, sel)) out.push(el)
    })
    return out
  }

  /** 与 Element.matches 同义（供事件处理器判断 e.target） */
  matches(sel) {
    return matches(this, sel)
  }

  /** 与 Element.closest 同义（含自身，沿父链向上） */
  closest(sel) {
    let node = this
    while (node) {
      if (matches(node, sel)) return node
      node = node.parentNode
    }
    return null
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }
  }
}

/** 事件对象（change 需要 target/bubbles，click 需要 target；target 缺省指向派发者本身） */
export function stubEvent(type, target, bubbles = true) {
  const ev = {
    type,
    target: null,
    bubbles,
    preventDefault() {},
    stopPropagation() {},
  }
  // target 缺省 = 派发者（dispatchEvent 内补），避免真实处理器解引用 null
  return ev
}

function walk(el, fn) {
  fn(el)
  const kids = el && el.children
  if (!Array.isArray(kids)) return
  for (const c of kids) walk(c, fn)
}

function parseAttrs(str) {
  const attrs = {}
  const re = /([a-zA-Z-][\w:-]*)(?:\s*=\s*"([^"]*)")?/g
  let m
  while ((m = re.exec(str)) !== null) {
    if (re.lastIndex === m.index) re.lastIndex++ // 防零宽匹配死循环
    if (!m[1]) continue
    attrs[m[1]] = m[2] === undefined ? '' : m[2]
  }
  return attrs
}

/** 极小 HTML 解析：标签 / 属性 / 文本 / 自闭合；忽略注释 */
function parseHtml(parent, html) {
  const roots = []
  const stack = [parent]
  /** 同名 radio 互斥（浏览器行为；否则"首个 checked"会读到旧选项） */
  const radioGroups = new Map()
  const re = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^>]*?)?)\s*(\/?)>|([^<]+)/g
  let m
  while ((m = re.exec(html)) !== null) {
    if (m[0].startsWith('<!--')) continue
    if (m[1]) {
      // 关闭标签：弹到匹配元素为止（容错：找不到就只弹一层）
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === m[1].toUpperCase()) {
          stack.length = i
          break
        }
      }
      continue
    }
    if (m[2]) {
      const el = new StubEl(m[2])
      const attrs = parseAttrs(m[3] || '')
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'checked') el.checked = true
        else if (k === 'hidden') el.hidden = true
        else if (k === 'disabled') el.disabled = true
        // value 同时写入 prop 与 attribute（选择器 [value="2"] 与 el.value 都要可用）
        else if (k === 'value') {
          el.value = v
          el.setAttribute('value', v)
        } else el.setAttribute(k, v)
      }
      // radio 分组互斥：勾选新的即取消同组旧的（检查器按"首个 checked"取值）
      if (el.tagName === 'INPUT' && el.attrs.get('type') === 'radio' && el.attrs.get('name')) {
        const group = radioGroups.get(el.attrs.get('name')) || []
        group.push(el)
        radioGroups.set(el.attrs.get('name'), group)
        const isChecked = () => el._checked === true
        Object.defineProperty(el, 'checked', {
          get: isChecked,
          set(v) {
            el._checked = v === true
            if (el._checked) for (const other of group) if (other !== el) other._checked = false
          },
          configurable: true,
        })
      }
      stack[stack.length - 1].appendChild(el)
      if (stack.length === 1) roots.push(el)
      // 容器标签入栈（void / 自闭合标签不入栈）
      if (!m[4] && !/^(input|img|br|hr|meta|link)$/i.test(m[2])) stack.push(el)
      continue
    }
    if (m[5] && m[5].trim()) {
      const el = stack[stack.length - 1]
      if (el !== parent) el.textContent = (el.textContent || '') + m[5]
    }
  }
  return roots
}

function matches(el, selector) {
  const parts = String(selector).trim().split(/\s+/)
  if (parts.length > 1) {
    // 后代组合：最后一段匹配自身，前面各段依次向父链回溯
    if (!matches(el, parts[parts.length - 1])) return false
    let node = el.parentNode
    for (let i = parts.length - 2; i >= 0; i--) {
      let found = false
      while (node) {
        if (matches(node, parts[i])) { found = true; node = node.parentNode; break }
        node = node.parentNode
      }
      if (!found) return false
    }
    return true
  }
  const s = parts[0]
  // ★ 先处理 id / class / 标签选择器，再处理属性选择器——
  //   否则 `.style-cat-label` 会被当成属性选择器（历史 bug：class 选择器恒不匹配）。
  if (s.startsWith('#')) return el.id === s.slice(1)
  if (s.startsWith('.')) return el.classList.contains(s.slice(1))
  if (!s.startsWith('[')) return el.tagName === s.toUpperCase()
  // 复合属性选择器：[data-role="mult"][value="2"]（全部条件都要满足）
  const attrRe = /\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]/g
  let am
  let anyAttr = false
  while ((am = attrRe.exec(s)) !== null) {
    anyAttr = true
    const name = am[1]
    const val = am[2]
    if (name === 'checked') {
      if (!el.checked) return false
      continue
    }
    if (name === 'hidden') {
      if (!el.hidden) return false
      continue
    }
    if (!el.attrs.has(name)) return false
    if (val !== undefined && val !== '' && el.attrs.get(name) !== val) return false
  }
  return anyAttr
}

/** 安装极简 document（仅够导出弹窗/工具栏/面板/启动回归使用）；返回 document 与 body */
export function installMiniDom() {
  const body = new StubEl('body')
  // document 级监听（工具栏/选择过滤抽屉等会注册）
  body.addEventListener('pointerdown', () => {})
  const doc = {
    _byId: new Map(),
    body,
    /**
     * ★ canvas 走 `domStubs.makeFakeCanvasElement()`：它带假 2D 上下文，
     * fabric（真实 Canvas，启动回归要构造）建缓存画布时不会崩；
     * 其余元素用 miniDom 的 StubEl（支持选择器/事件/冒泡，UI 接线测试需要）。
     * 两者在同一 document 下混用是可行的：canvas 也补了 appendChild/ownerDocument。
     */
    createElement(tag) {
      return String(tag).toLowerCase() === 'canvas' ? makeFakeCanvasElement() : new StubEl(tag)
    },
    createElementNS(ns, tag) {
      return String(tag).toLowerCase() === 'canvas' ? makeFakeCanvasElement() : new StubEl(tag)
    },
    /** fabric 等第三方库会调（boot 回归需要真实 Canvas 能构造） */
    getElementById(id) {
      return this.querySelector(`#${id}`)
    },
    getComputedStyle() {
      return {
        getPropertyValue: () => '',
        borderLeftWidth: '0px',
        borderTopWidth: '0px',
        paddingLeft: '0px',
        paddingTop: '0px',
      }
    },
    addEventListener() {},
    removeEventListener() {},
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null
    },
    querySelectorAll(sel) {
      const out = []
      walk(body, (el) => {
        if (el !== body && matches(el, sel)) out.push(el)
      })
      return out
    },
  }
  doc.documentElement = new StubEl('html')
  global.document = doc
  global.window = global
  // ★ 必须在 `global.window = global` **之后**再赋值：之前 global.window 还是 undefined，
  //   写早了 defaultView 就是 undefined（fabric 的 getWindowFromElement 会拿到 null 崩掉）。
  doc.defaultView = global
  // fabric 的 addOrRemove 会往 window 上注册 resize/listener
  if (typeof global.addEventListener !== 'function') global.addEventListener = () => {}
  if (typeof global.removeEventListener !== 'function') global.removeEventListener = () => {}
  if (!global.getComputedStyle) global.getComputedStyle = () => doc.getComputedStyle()
  if (!global.devicePixelRatio) global.devicePixelRatio = 1
  return { document: doc, body, StubEl }
}

export function clearMiniDom() {
  delete global.document
  delete global.window
}
