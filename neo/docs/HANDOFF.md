# 交接入口（新对话从这里开始）

## 第 0 条（最高优先，2026-12-04 用户要求）

**先有可观测，再谈修 bug。** 任何"这里不对"的判断，必须能落到**看得见的编号与数字**上：
哪条路、第几段、第几个点、吸到了谁、差几 px。做不到就先把调试做出来，再动手改。

验收口径（缺一不可）：

1. `?debug=1` 打开后，画布上必须直接标注：每条路的 `id / level / 节点数 / 是否闭合`、
   每个点 `#i`、每段 `s{i}`（有 spans 时带 `L{level}`）、junction `J{i}`、pin `P{i}`；
2. 右侧面板必须列出：`selection` 的完整地址、`hover` 命中（类型+地址+距离 px）、
   `snap` 目标（类型+地址+`t`+距离 px）、草稿状态、每条路的节点/段/level、junction/pin 引用；
3. 面板里的事件流要能复现"刚才那一下"（pointerdown / keydown / 工具的命中与吸附决策）；
4. `window.__neo.debug()` 一次性导出上面全部内容（JSON），能直接贴进报告或 issue。

> 这条是**开工前置条件**，不是收尾工作。2026-12-04 之前的失误：先改代码、再猜问题，被用户当场否掉。

> 一句话启动：**「读 neo/docs/HANDOFF.md，做 E 线」**
>
> **文档纪律**（详见 `neo-开工交接文档.md` 开头）：已解答的删掉，交接文档只留最新状态，决策只留结论、改动只留一份最终报告。
>
> **UI 是临时的（2026-12-03 用户确认）**：当前工具栏 / 状态栏 / 画布的布局、文案、class/CSS 只是验证壳，
> **不是最终界面**；E-4.1 只修行为与快捷键，不把现有样式当契约，后续 UI 重构只换壳。
## 现在在哪

波次 0 完成；**波次 1 的 A 线 6/6、B 线 6/6、C 线 10/10、D 线 2/2 完成**，
**E 线 E-1（命中 + 选择）、E-2（状态中心）、E-3（选择工具 + 最小 UI）、E-4（钢笔 + 节点编辑 + 道路命令）完成；
E-4.1（工具合并 / 拖动 / 弧 / 虚拟节点 / X·Z + 存档 v6）**实现**完成，但 2026-12-03 晚**验收 19/31 通过**，修复排 E-4.2。
（A/B 2026-12-01，C 2026-12-02，**D / E-1…E-4.1 2026-12-03**），
`l0-*` 14/14、`l1-*` 10/10、`l3-backend` 3/3 全齐。

> **⚠ E-4.1 验收未通过（2026-12-03 晚，用户逐条实测）**：**19 通过 / 4 不通过 / 6 约定理解错误 / 2 无法验证**，
> 另发现 1 条清单外 bug（**闭合路仍可续绘**）与 2 条优化（框选、点与整条路同优先级 → 要改选择层级）。
> **E-4.2 第一轮已按 D24 修完（2026-12-04）**：A2 反向松键 / A5 `S` 幂等 / 闭合后无橡皮筋 + 撤 `Backspace` /
> 吸附只认视口内可见点 / 移动拼接（端点↔端点合并）；单测 847、CDP 端到端 43 全绿，**等第三轮人工验收**。
> 12-03 的输入清单见 [`changes/2026-12-03-E线-E4.1-验收反馈.md`](changes/2026-12-03-E线-E4.1-验收反馈.md)，
> 本轮结果见 [`changes/2026-12-04-E线-E4.2-验收修复.md`](changes/2026-12-04-E线-E4.2-验收修复.md)。
>
> **活跃 bug 现状（2026-12-04 18:50）**：**0 条** —— B-1 / B-2 / B-3 / B-4 全部关闭。
> 口径：D27 简化=删光标点；D28 绘制中 `Ctrl+Z`=退一步；D29 拖节点 `Ctrl`=从上一个点放射；
> D30 吸附节点 6px 优先 + 预览=落点；D31 `Tab` 按住关、关后不钳 360°；D32 钢笔落点投影到射线；
> **D33 吸附侦测头 = 开口路的自由端点**（内部点 / 环线节点不吸附）。
> 唯一入口 [`活跃Bug清单.md`](活跃Bug清单.md)。单测 48 文件 / **894** 项；
> CDP：B-3 11/11、钢笔 11/11、拖拽射线 5/5、吸附 6/6。
> **下一步：E-5（区域工具）→ 波次 2 合流**（见 `PROGRESS.md`）。
>
> **E-4.1 已落地（2026-12-03）**：工具栏只有 选择 / 钢笔；节点编辑是选择工具的内部控制器；
> 虚拟节点（同 level 交点）可命中、可物化；`X`/`Z` + **存档 v6 `pins`**。
> 实现期六条口径见 [`决策记录.md`](决策记录.md) 的 **D23**；实现报告见
> [`changes/2026-12-03-E线-E4.1-实现.md`](changes/2026-12-03-E线-E4.1-实现.md)。
> ⚠ E-4 的旧端到端截图（`e4-*.png`）**行为已过时**（三工具、弧丢把手），只能看"长什么样"，不要当验收依据。

- `l4-hit` 6 个：`index.js`（命中）+ `selection.js`（地址/运算/规范化）+ `virtual.js`（同 level 交点派生）+ 3 个私有件（`features.js` 索引/顺序/过滤器、`address.js` 地址编解码、`geometry.js` 几何底座）
- `l4-tools` 12 个：`index.js`（工具切换）+ `select.js`（手势状态机）+ `select-move.js`（拖动/吸附/合并/拆解）+ `select-actions.js`（Delete/X/Z）+ `select-drag.js`（拖动计划纯函数）+ `snap.js`（共用吸附求值）+ `pen.js` + `pen-arc.js`（圆模式几何）+ `pen-draft.js`（草稿栈与提交载荷）+ `node-edit.js`（**内部控制器**，不占工具位）+ `box-select.js` + `assumed-decorate.js`（**临时**，波次 2 换 `l2-scene/decorate.js`）
- `l5-commands` 9 个：`common.js` + `road.js`（拆分/合并/反转/简化）+ `road-draft.js`（钢笔草稿落库）+ `road-nodes.js` + `road-delete.js`（§10.0 连通分量删除）+ `ranges.js`（§10.6 区间映射）+ `junction.js`（D20 下标同步）+ `pins.js`（D22 下标同步）+ `virtual.js`（X/Z）
- `l5-store` 1 个：`index.js`（project 唯一持有者 + 事务 + 撤销/重做 + 过滤器粘住 + 吸附开关）
- `l6-ui` 5 个：`bus.js` + `toolbar.js` + `statusbar.js` + `input.js`（指针 / 右键按下·抬起 / 键盘 / 空格·中键平移）+ `menu.js`（右键小菜单）
- `l0-geom` 7 个：vector / view / bezier / polyline / simplify / polygon / offset（+ `polyline.offsetPolyline`）
- `l0-model` 4 个：schema（+normalize/elements）、nodes、ids、catalog
- `l0-spatial` 2 个：index（rbush）、grid；`l0-history` 1 个：snapshot
- `l1-*` 10 个：lod（levels / pick）、profile（lanes / section）、derive（caps / overlap）、
  style（resolve / width）、layout（text / road-label）
- `l3-backend` 3 个：canvas（+ text-path）、**svg**、**bitmap**
- **测试：819 passed / 46 files**（E-1 59 + E-2 26 + E-3 47 + E-4 69 + **E-4.1 44**）；`road-lab` 35 条断言 35 PASS / 0 FAIL / **2 PENDING**；
  `vite build` 63 modules / 165.69 kB、无警告（E 线已接进 `main.js`）
- **E-4.1 文档**：[`Bug 清单`](changes/2026-12-03-E线-E4.1-Bug清单与规范修订.md) **31 条**（A1–A7 / B1–B4 / C1–C8 / D1–D7 / P1–P5）
  + [`实现报告`](changes/2026-12-03-E线-E4.1-实现.md) + D21/D22/D23 + `操作层规范.md` 修订
- **E-4.1 端到端**（CDP 真浏览器，`tools/e2e-e4-1.mjs`，17 PASS / 0 FAIL）：工具表 → 点选/子级/拖节点（1 步）/Ctrl+Z →
  右键菜单 + 添加节点（无零长段）→ 钢笔拖动出对称手柄 → 画交叉路、交点命中 `virtual` → `X` 写 pin → `Z` 精确还原；
  出图 `docs/changes/images/e4-1-select.png` / `e4-1-pen.png` / `e4-1-virtual.png`
- **E-4 端到端**（CDP 真浏览器，`docs/changes/2026-12-03-E线-E4-钢笔与节点编辑.md`）：钢笔 3 点 + Enter → 新路 1 步；
  第 3 点吸附到桥段（目标路插点 + junction）；节点工具右键+Shift 插点；Ctrl+Z×2 回滚；出图 `e4-pen-draft.png` / `e4-pen-road.png` / `e4-node-edit.png`
- **E-3 端到端**（CDP 真浏览器，`docs/changes/2026-12-03-E线-E3-选择工具.md`）：点选 → 拖 40 px（1 步历史）→ Ctrl+Z 回原地 →
  Ctrl 框选 5 条 → 滚轮缩放 → Esc 清空；出图 `docs/changes/images/e3-select.png` / `e3-box-select.png`
- 路名出图：`tools/label-proof.html` → `docs/changes/images/d13-label-proof.png`（无头 Chrome 截图，4 格）
- 路口出图：`tools/junction-proof.html` → `docs/changes/images/junction-state.png`（端帽 / 空洞 / 立交）
- **D 线出图**：`tools/svg-proof.html` → `docs/changes/images/d-svg-proof.png`（Canvas vs SVG 并排 + 像素 diff + 2× 放大）；
  `tools/bitmap-proof.html` → `docs/changes/images/d-bitmap-proof.png`（五档金字塔 + 选级表 + 每帧成本）
- **E 线开工前已冻结**：[`操作层规范.md`](操作层规范.md)（选择 / 拖动 / 框选 / 精细 / 修路 / 圆弧），决策 **D18** / **D19**

**⚠ D12 改变了道路模型，读代码前先看 `决策记录.md` 的 D12**：
一条路 = 中线 + `lanes{count, divided, separator}` + `style.width`（**第一条车道**宽）+ `style.step`（每多一条 +多少）。
**米是真相**：catalog 里存米（第一条车道 3.5 m、每加一条 +3 m），`PX_PER_M = 1.0`（= 0.2 px/m × 夸张系数 5）。
分离路渲染成**两段各自独立的道路**（2 casing + 2 surface），中间那道缝**透明**；
描边宽度**与路宽无关**（只随缩放，`EDGE_REF_PX = 2`）；
`profile` / `Band` 已从数据格式删除。出图见 `docs/changes/images/d12-lane-model.png`。

**⚠ D13 改变了路名，读 `road-label.js` 前先看 D13**：
路名 = **沿可见 run 按 360 px 重采样 + 重复**（不是整条弧长中点，也不是可见段中点）；
同文本 180 px 去重、0.6 em 窗口内累计转角 ≤22.5°、挤不下就丢；
`DrawItem` 的 text 允许 `geometry.type='polyline'`（逐字沿路，后端 `text-path.js` 画）。

**⚠ D14 / D20 是路口的两条决策（D14 原则，D20 存储）**：
- **D14**：视觉交叉（X/立交）**不插节点**；只有拓扑连接（T/并入/connect）才插，并记录 provenance，删除时 heal。
- **D20**：provenance = `Project.junctions` + 存档 **v5**：`{id, level, members[{road,node}], inserted[{road,node,t}]}`；
  插/删/反转/拆分/合并/闭环轮转都同步下标；`inserted.t` 是 E-7 heal 反算原曲线的钥匙。
- **D15**：端帽按端拆 item（共享节点 butt / 自由端 round）；路口面只做同 level 共享节点，
  颜色按四档取高档路的 `fill`，层序是「路口 casing → 道路 casing → 路口 surface → 道路 surface」。
  实现排波次 2（`build`/`sort`），**不要**在 `fake-build` 里先糊一版。

**⚠ D16 · SVG 文字用 `<textPath>`（2026-12-03 确认，允许几像素字体差）**：
`text + polyline` 在 SVG 里输出 `<textPath>`（`startOffset=50%` + `text-anchor=middle` + `textLength` + `lengthAdjust=spacing`）；
逐字旋转由 `<textPath>` 自己按切线做，不用另写；白描边用 `paint-order`（AI 不支持就叠两层，`textHalo:'layers'`）。
**不采用**“每字一个 `<text transform>`”的像素级方案（不可整体编辑）。

**⚠ D17 · D 线已定的两条口径（改后端前先看）**：
- **SVG 导出范围 = 当前视口**：`viewBox="0 0 view.width view.height"`，用户单位 = CSS px；
  `pixelRatio` 只放大 `width/height`，几何/线宽/字号都不动。整图导出另走 L4 Scene。
- **位图金字塔每档各自 build**（真 LOD，不是缩图），档 View 只把 `scale/width/height/offset` 同乘 k（世界矩形不变）；
  选级取满足 `档.scale ≥ 屏幕.scale` 的最粗一档（**只缩小不放大**），放大超最细档时标 `upscaled`，调用方回落矢量直绘。
- **已知缺口**：SVG 不内嵌位图（`SceneImage` 缺 `width/height`，计数 `imagePending`），留给波次 3。

## 下一步（下一个对话从这里开始）

**E-4.2 第一轮已完成（2026-12-04）**：12-03 打回的缺陷经过两轮修复（上游 `6a58a08` + 本轮 D24），
单测 **47 文件 / 847 项**、CDP 端到端 **43 项**全绿；**等第三轮人工验收**。
本轮改了什么、怎么复验见 [`changes/2026-12-04-E线-E4.2-验收修复.md`](changes/2026-12-04-E线-E4.2-验收修复.md)；
新增口径（组合键吞菜单 / `S` 幂等 / 吸附只认视口内 / 移动拼接 / 闭合后无橡皮筋 + 撤 `Backspace`）见 **D24**。

**先读 [`操作层规范.md`](操作层规范.md)** —— 选择 / 拖动 / 框选 / 精细 / 修路 / 圆弧全部在里面定死了（已按 D21 修订）；
E-4.1 的实现细节与六条实现口径见 [`changes/2026-12-03-E线-E4.1-实现.md`](changes/2026-12-03-E线-E4.1-实现.md) 与 **D23**；
**规范没写到的交互 = 没有这个功能**，不要临场发明。子批划分见 `PROGRESS.md` 的 E 线表（E-1…E-7）。

| # | 模块 | 为什么排这个位 |
|---|---|---|
| 1 | ✅ **E-1** `l4-hit`（命中 + `geometry.js` 私有底座 + `selection.js` 地址/运算/规范化） | 纯函数、零依赖，已单测出全绿（59 条） |
| 2 | ✅ **E-2** `l5-store`（状态 + 事务 + 撤销 + 过滤器；自动保存按 §0.6 不做） | 工具层要 dispatch/重绘，必须先有它（26 条） |
| 3 | ✅ **E-3** select 工具 + common 命令 + 最小 UI + `main.js` 接线 | **第一个能用的里程碑**（选中/拖/撤销/缩放，47 条 + CDP 端到端） |
| 4 | ✅ **E-4** pen（吸附 + 圆模式）+ node-edit + road 命令 + 契约 v5（D20） | **第二个里程碑**（能画一条路、能改点和手柄，69 条 + CDP 端到端） |
| 5 | ⚠ **E-4.1** 工具合并 / 拖动 / 弧 / 虚拟节点 / X·Z + v6 pins（D21/D22/D23） | 实现完成（+46 条测试 + 17 条 CDP），**验收 19/31**；不通过项已由 E-4.2 处理 |
| 6 | ✅ **E-4.2（第一轮）** 验收返修：A2 / A5 / B4 / C1 / 闭合路 / P2·P3·P4·P5 + 移动拼接 + 吸附可见性（D24） | 43 条 CDP 全绿；**P4 近路口挂起**；B1·C7·C8·框选·优先级仍未做 |
| 7 | **E-5** 区域工具 + 区域命令（新建/增添/擦除/洞） | 能画地块、挖洞、擦除；§14 + `polygon.js restoreHandles` |
| 8 | 波次 2：`build` + `cull` / `sort` / `decorate` + 接线 | **合流只接线**，把 A/B/C/D/E 接起来 |
| 9 | `l1-derive/junction.js`（D15） | 路口面；依赖 sort 的 4 段层序，放波次 2 |

**已定（D20 / D21 / D22）**：`Project.junctions` + 存档 v5、`Project.pins` + 存档 **v6**，`inserted.t` 供 E-7 heal 反算原曲线；
合并 id 沿用 **D19**（数字小的胜）；虚拟节点 / X·Z 口径见 **D21 / D22 / D23**。E-5 起不要再改这些形状。

**开工前必看**：
- **[`操作层规范.md`](操作层规范.md)** —— E 线的实现依据（选择矩阵 / 时间轴 / 粒度阶梯 / 圆模式 / 验收清单）
- `决策记录.md` 的 **D18**（选择与操作）、**D19**（圆模式 + 6.6 砍项）、**D20**（路口 provenance / v5）、**D21**（E-4.1 修订）、**D22**（pins / v6）、**D23**（实现口径），以及 **D12**（车道模型）、**D13**（路名）、
  **D14**（路口拓扑原则）、**D15**（路口渲染）、**D16**（SVG 文字）、**D17**（SVG 范围 / 金字塔选级）、D4、D8
- `changes/2026-12-03-E线-E4.1-实现.md`（E-4.1 改了什么 / 怎么验 / 已知缺口）
- `changes/2026-12-03-E线-E4.1-验收反馈.md`（**E-4.2 的唯一输入**：19/31 通过、每条不通过项的根因定位与排序）
- 本文件「严禁」里的**编码坑**（PowerShell 会把中文写坏）
- 端到端脚本：`tools/e2e-e4-1.mjs`（CDP 真浏览器，先起 dev server；`NEO_BASE` 可覆盖地址）
- 出图自检模板：`tools/lane-proof.html`（车道）、`tools/label-proof.html`（路名）、`tools/junction-proof.html`（路口）、
  `tools/svg-proof.html`（两个后端像素对照）、`tools/bitmap-proof.html`（位图金字塔）
  （`chrome --headless=new --screenshot=out.png --window-size=1180,H --allow-file-access-from-files tools/xxx.html`）

## 五条线各管什么（范围以 `PROGRESS.md` 为准）

| 线 | 目录 | 管什么 | 状态 |
|---|---|---|---|
| A 算法 | `l0-geom/` | 坐标 / 相机 / 贝塞尔 / 折线 / 简化 / 面布尔 / 偏移 | ✅ 7/7 |
| B 数据 | `l0-model/` `l0-spatial/` `l0-history/` | 节点增删反转（spans 跟随）/ id / 类别目录 / 空间索引 / 撤销快照 | ✅ 6/6 |
| C 派生 | `l1-*` | 从 `Project` 算绘制数据：LOD / 车道 / 端帽 / 重叠 / 样式 / 宽度 / 文字 | ✅ 10/10（+ D15 两项追加） |
| D 后端 | `l3-backend/svg` `bitmap` | 线描 SVG / 位图金字塔 | ✅ 2/2（+ canvas） |
| E 交互 | `l4-hit` `l4-tools` `l5-commands` `l5-store` `l6-ui` | 命中 / 工具 / 命令 / 状态 / 界面（**D7：不提前**） | ✅ E-1…E-4.1 完成 |

## 开工前必读（按顺序，别跳）

1. `neo/docs/PROGRESS.md` —— 进度 + 每批实测数字（**范围以它为准**）
2. `neo/docs/决策记录.md` —— D1–D23，只追加、不改旧条（D7 否掉 / D9 暂缓 / D10 = 审计 B1–B6 / D11 修正 D5 / D12 车道 / D13 路名 / D14 路口拓扑 / D15 路口渲染 / D16 SVG 文字 / D17 SVG 范围与金字塔选级 / D18 选择操作 / D19 圆与道路砍项 / D20 路口 provenance / D21 E-4.1 修订 / D22 pins·v6 / D23 E-4.1 实现口径）
3. `neo/docs/审计-计划漏洞清单.md` —— **只剩 1 条未决**（C3，等区域命令）
4. `neo/src/l2-scene/types.js` —— 契约，**不许改**（D13 已扩 text+polyline，新增条目走决策）
5. `neo/src/l0-geom/vector.js`、`l0-model/nodes.js` —— 风格样板（文件头写「为什么手写 / 与库的边界 / 可观测数据」）

## 严禁

- 不动 `l0-geom/vector.js`、`main.js`、`l2-scene/types.js` 的**既有条目**（新增/改契约要走 D12 这类决策）
- 不碰 `_已废弃/`、`_ref/`
- **同一条线的子模块可以互引**（如 `l1-derive` 用 `l1-profile` / `l1-style` 的宽度计算）；
  **不许引上层**（`l0-*` 不许引 `l1+`，`l1-*` 不许引 `l2+`）
- 单文件 ≤600 行
- 不引新依赖（白名单：`polygon-clipping` / `simplify-js` / `clipper-lib` / `rbush` / `fflate`；前四个已装）
- **改源文件不要用 PowerShell 的 `Get-Content | Set-Content`**（PS 5.1 会按 GBK 读、写 BOM，中文全成乱码；
  pwsh 7 也不安全 —— 2026-12-03 实测 `-replace | Set-Content -Encoding UTF8` 同样把整份 HANDOFF 写坏，只能手写重建。
  **改文档一律用编辑器的写文件工具**）

## 临时件命名（假定依赖）

- 凡是"为了替代尚未实现的依赖"而临时存在的文件，**文件名带 `assumed`**（例：`assumed-scene.js`），
  文件头三行写清：**假定什么 / 谁来替换 / 替换时删掉**。
- 已有 `l2-scene/fake-build.js` 是约定之前的历史件，**保留原名**（文件头已声明「波次 2 由 build.js 取代」）。
- D 线：`svg.js` / `bitmap.js` 本身**不假定**（纯 `Scene` 进出），没有 assumed 件；
  测试与出图里的手搭 Scene 就地写（`tests/unit/svg.test.js` 的 `makeScene`、`tools/svg-proof.html` 的 `project`），
  两份各几十行、用途不同（测试要单文件独立读，出图页要独立打开），**不合并**。

## 硬件与数据

```bash
cd neo
npm install --cache .npm-cache --ignore-scripts    # 沙箱环境需要这两个参数
npm test                                            # 当前应 819 passed
npm run lab                                         # 生成 road-lab（gitignore 里，换机器要跑）
npm run build                                       # 当前 63 modules / 165.69 kB、无警告
npm run dev -- --port 5273 --strictPort             # 端到端/手验要用（本机已有服务时它会报端口占用）
node tools/e2e-e4-1.mjs                             # CDP 真浏览器 17 PASS / 0 FAIL（另开终端跑）
```

> 测试配置在独立的 `vitest.config.js`（`pool: threads` + `preserveSymlinks`）。
> 原因是本机 `vitest` 默认配置会 `spawn EPERM`，详见 `changes/2026-12-02-决策D12-车道模型落地.md` 的坑 4。
> **不要**把这些塞进 `vite.config.js`（那份只管打包）。
> 本机 D 线实测：`npm test` 需要 esbuild 起子进程，在 `workspace-write` 沙箱下会 `spawn EPERM`；
> 用 `danger-full-access` 跑，或直接跑 `npx vitest run tests/unit/xxx.test.js`。

## 验收

- `npm test` 全绿（当前 819 项）
- `node tools/make-road-lab.mjs` 仍 0 FAIL（当前 35 PASS / 2 PENDING）
- `node tools/e2e-e4-1.mjs` 17 PASS / 0 FAIL（需要 dev server；只验证 E 线交互）
- 单文件 ≤600 行；文件头写清「为什么手写 / 与库的边界 / 规则 4 的可观测数据」
- **人工验收才是终审**：E-4.1 自动 17/17 全绿，但人工验收只有 19/31 —— 说明自动化覆盖的是"数据对不对"，
  覆盖不到"浏览器事件 / 画面上看不看得见 / 交互是否符合直觉"。E-4.2 起，每条新行为至少配一条**走真实 DOM 的端到端**。

**每批做完的收尾**：
1. `PROGRESS.md` 打 `[x]` + **实际完成日期**（不是预期日期）
2. `docs/changes/` 写一份最终报告（改了什么 / 为什么 / 怎么验证 / 实测数字）；**同一主题合并成一份**
3. 更新本文件「现在在哪」；**已解答的旧内容删掉，不留历史**

## 拿不准就停

- 要改 `types.js` 或 `决策记录.md` 的旧条目
- 要引新依赖、要碰当前批次以外的文件（**包括 `tools/*`**）
- 同一个问题改了 3 次还是不对（第 0 章规则 3）
