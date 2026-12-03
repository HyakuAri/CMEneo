# CitiesMapEditor `neo` · Agent 开工交接文档

> **文档纪律（最高优先级，与第 0 章并列）**
>
> 1. **已经解答完毕的问题，从文档里删掉** —— 不留"曾经问过 / 曾经答过"的痕迹。
> 2. **交接文档只保留最新状态**（本文件、`HANDOFF.md`、`PROGRESS.md`、`审计-计划漏洞清单.md`），不写历史、不写"上一版是错的"。
> 3. **决策只留结论**（`docs/决策记录.md`，只追加、不改旧条）；**改动只留一份最终报告**（`docs/changes/`，同一主题合并成一份，不留草稿）。
> 4. 一句话判断：**新对话读完文档，应该知道"现在是什么、下一步做什么"，而不是"以前发生过什么"**。

> **读者**：接手本项目的 AI agent。
> **性质**：从零新建 `neo/` 工程的交接文档。旧工程 `_已废弃/` 只读参考，不得修改。
> **日期**：2026-12-01
> **替代**：`_ref/开工说明-模块化重构计划.md`（已废弃）、`_ref/v2-开工交接文档.md`（已废弃）
> **配套**：`_ref/OFMP-架构解剖与复活评估.md`（参考项目的架构考古）

---

# 第 0 章 六条工作规则（最高优先级，优先于本文档其余一切）

> 这六条是用户明确要求的。**与后续任何章节冲突时，以本章为准。**

## 规则 1 · 每次改动必须有报告

**要求**：任何一次代码改动，都要留下一份可追溯的报告。

**怎么做**（二选一，不许都不做）：

- 提交到 git，commit message 写清「改了什么 / 为什么 / 怎么验证的」
- 或写 `neo/docs/changes/YYYY-MM-DD-<主题>.md`，内容包含：

```markdown
## 改动
- 文件 A：从 X 改成 Y
- 文件 B：新增函数 Z

## 为什么
（一句话，指向需求或 bug）

## 怎么验证
- 命令：`npm test -- xxx`
- 结果：12 passed
- 数据：性能从 54ms → 41ms（见 bench 输出）
```

**禁止**：无说明的批量改动、一次提交混入多个不相关模块。

## 规则 2 · 先找轮子，非必要不造

**要求**：写任何算法或生成代码之前，**先搜索有没有成熟实现**。

**流程**：

```
1. 先查：npm / GitHub / 论文 / 已有库
2. 评估：许可证、维护状态、体积、性能
3. 能用就用 —— 你的手写实现不会比社区打磨多年的稳定
4. 只有在「这是本项目的唯一特性」时才手写
```

**判定标准**：

| 情况 | 做法 |
|---|---|
| 通用算法（布尔、裁剪、简化、偏移、网格、B 树、文字排版） | **必须用现成库** |
| 本项目的独有语义（贝塞尔节点级 Z、轮廓擦除的环语义、引桥延伸） | 手写，但底层用库 |
| 不确定 | 先搜，搜完再决定，并在报告里写「为什么不直接用 X」 |

**已知可直接用的库**（旧工程已验证）：

| 需求 | 库 | 备注 |
|---|---|---|
| 多边形布尔 | `polygon-clipping` | 旧工程已用，注意 CJS 必须默认导入 |
| 空间索引 | `rbush` | 比手写快、稳 |
| 折线简化 | `simplify-js` | 或自己写 DP（50 行内可接受） |
| 多边形偏移 | `clipper-lib` | 只有需要 offset 时才引 |
| 文字测量 | 浏览器 `getBBox` / `measureText` | 不要手写字体度量 |
| 压缩 | `fflate` | 项目文件压缩 |

**注意**：`_ref/ofmp-main/` 里有大量**自研**的几何代码（BVH、简化、偏移）。那是 OFMP 的选择，不是你的。**学它的思路，用现成库实现。**

## 规则 3 · 三次不收敛立刻停

**要求**：同一现象，连续修改 **3 次**后结果仍然一致（无论改参数、改顺序、改写法），**立即停止，报告**。

**为什么**：连续三次无效，说明你对原因的判断是错的。继续调是在错误的方向上浪费。

**停止后必须报告**：

```markdown
## 卡住
- 现象：xx 仍然是 yy
- 我已尝试：
  1. 改 A → 结果不变
  2. 改 B → 结果不变
  3. 改 C → 结果不变
- 我的假设：可能是 D 导致的
- 需要什么：权限/数据/确认
```

**禁止**：第 4 次盲目尝试、换一种写法再试一次、「可能是缓存」然后重启重试。

## 规则 4 · 一切数据都是不确定的，调试信息必须存在

**要求**：**不要把任何口头描述当作已知事实**。用户说「一点」「差不多」「很快」「应该够了」，全部视为**未知量**，必须实测。

**必须做到**：

1. **每个模块都能输出可观测数据**
   - `l2-scene/build`：输出 `items` 数、被裁剪数、各阶段耗时
   - `l3-backend/canvas`：输出 draw call 数、每帧耗时、fps
   - `l0-model/schema`：输出载入的节点数、要素数、各类计数
   - `l1-lod`：输出选中的级别、各级节点数

2. **调试开关统一**
   ```js
   // 全局开关，任选其一
   ?debug=1
   localStorage.neoDebug = '1'
   ```
   开启后：控制台输出统计、屏幕上叠加 fps/耗时、`Scene` 可导出为 JSON 检查。

3. **用数据说话，不用「看起来对」**
   - 说「性能达标」必须附 bench 输出
   - 说「渲染正确」必须附像素 diff 或截图
   - 说「数据没丢」必须附字段级对比

**反例（旧工程真实教训）**：213 条测试全绿，仍然出现 P0 交互 bug——因为测试断言的是「函数返回值」，不是「操作后界面变成什么样」。

## 规则 5 · 学思路，不抄代码

**要求**：参考 OFMP（`_ref/ofmp-main/`）和旧工程时，**只学设计决策，不复制实现**。

**可以学**：

- 分层模型（paintClass × structure × level）
- edge 钳制公式
- 端帽压制判定条件
- 预渲染 1.7× 视口的思路
- 声明式表单的字段数组结构

**不可以做**：

- 整段复制粘贴 OFMP 代码（即使许可证允许）
- 照搬它的数据结构（`nodes` 全局池、`extensions` 50 个键）
- 抄它的 349 个类别

**判断标准**：如果你能把这段代码的「为什么」用三句话说清，可以重写；说清不，说明还没理解，不要抄。

## 规则 6 · 完全模块化，分类清晰

**要求**：任何模块必须能**独立运行、独立测试、独立替换**。

**六层 DAG**（第 3 章详述）：

```
l6-ui → l5-store → l5-commands
  ↓        ↓           ↓
l4-tools → l4-hit    l2-scene
  ↓                    ↓
l3-backend ←───────────┘
  ↓
l1-* → l0-*
```

**每个模块必须能回答「是」**：

- [ ] 能否用假数据独立跑？（不需要其他模块的实现）
- [ ] 能否独立写测试？（不需要起浏览器）
- [ ] 替换它是否只需改一处 import？
- [ ] 它是否只通过 `Scene` / `Project` / `Command` 三种数据与外界通信？
- [ ] 它是否没有任何 import 指向同层或上层？

**任何一项「否」= 边界没切对，先改边界再写代码。**

---

# 第 1 章 你要造什么

## 1.1 定位

一个**本地运行、离线、单页**的架空地图矢量编辑器。

- 输入：JSON 地图数据（道路 / 用地 / 铁路 / POI / 文字 / 底图）
- 输出：可重开的 JSON 存档 + PNG/JPG/SVG 图片
- 用户：一个人画一张 15–200 km 级别的虚构城市地图
- 不是 GIS，不是真实地理，不做星球/3D

## 1.2 三条硬约束

| 约束 | 数值 | 依据 |
|---|---|---|
| 渲染 | **Canvas 2D 直接绘制**，禁 fabric、禁 three | 实测 fabric 10 万节点 = 20 万对象 = 12,126 ms / 2,849 MB；直绘 54 ms |
| 数据量 | **200 万节点总量**可载入并流畅浏览 | 用户真实数据规模 |
| 帧率 | 总览 ≥60，中间 ≥24，放大 ≥60 | 见第 7 章 |

## 1.3 五条禁止

```
1. 禁止在旧工程 _已废弃/src/ 上写任何新功能（只读）
2. 禁止跨层 import（见第 3 章）
3. 禁止 buildScene 里出现 document / window / canvas / requestAnimationFrame
4. 禁止工具直接改 project —— 必须 dispatch(command)
5. 禁止单文件超过 600 行（工具文件 400 行）
```

第 5 条不是洁癖：旧工程 `SelectTool.js` 长到 3,070 行，12 个已知 bug 里 3 个在里面无法定位。

---

# 第 2 章 旧工程：只读参考

## 2.1 位置

```
D:\git工作目录\CitiesMapEditor\
├── _已废弃/              ← 旧工程（Vite + fabric），只读
│   ├── src/              57 文件 / 18,152 行
│   ├── plan.md           开发史（1,046 行，功能语义权威）
│   ├── BUGS-2026-10-20.md  12 个真实 bug
│   └── 待修复问题.md       验收反馈
├── _ref/
│   ├── ofmp-main/        ← 参考项目，只读
│   ├── proto/            ← 位图→矢量提取脚本
│   ├── OFMP-架构解剖与复活评估.md
│   └── neo-开工交接文档.md   ← 本文
├── src/                  ← 只有 4 张源位图
└── neo/                  ← ★ 你要新建的工程
```

## 2.2 值得读的文件

| 文件 | 行数 | 读什么 |
|---|---|---|
| `plan.md` | 1,046 | **功能语义的唯一权威**。每个功能的用户口径都写在这 |
| `src/models/nodes.js` | 263 | 节点结构 stride 7 |
| `src/models/mapData.js` | 207 | 数据结构与默认值 |
| `src/core/Camera.js` | 176 | 相机 + rebase（用户说调了很久，别重写数学） |
| `src/core/roadGeometry.js` | 148 | 贝塞尔段几何、曲线分割 |
| `src/core/regionBoolean.js` | 472 | 面布尔（纯函数，可直接搬） |
| `src/core/labelLayout.js` | 613 | 路名布局（纯函数，可直接搬） |
| `src/tools/SelectTool.js` | 3,070 | **只读 `_hitTest`(:796)、`_nearestOnSeg`(:2019)、`_regionSelRing`**，其余是反例 |
| `BUGS-2026-10-20.md` | 111 | 12 个 bug，第 10 章提炼成坑 |

## 2.3 反例（别学）

| 反例 | 位置 | 症状 |
|---|---|---|
| 一要素拆 N 个渲染对象 | `RoadRenderer.js:160` 每段 2 个 fabric Path | 10 万节点 → 20 万对象 |
| LOD 用固定缩放比 | `RoadRenderer.js:173` `scale < 0.02` | 地图窄于 96 km 时总览永不触发 |
| 先创建后隐藏 | `Renderer.js:208` | 视口外对象的创建成本已付 |
| 巨型工具类 | `SelectTool.js` 3,070 行 | 框选/多选/手柄/洞环混在一起 |
| 装配无分节 | `main.js` 1,731 行 | 漏一次 `refreshStyleUI()` 就产生 P1 bug |
| 全局 round cap | `RoadRenderer.js:186` | 匝道起点必凸起 |

## 2.4 ★ 旧工程能力清单（判定：保留 / 放弃 / 补）

> **2026-12-01 修正**：原先的口径是"独有能力必须保留"。用户复查后判定——
> **旧工程里有一部分不是特色，是绕弯子**。本章改为三类：保留、放弃、补。
> 凡标 ⛔ 的，**不要照搬旧工程**；凡标 ➕ 的，是 OFMP 有而旧工程没有、要补的。

### 2.4.0 判定框架（三问）

对任何一条"特色"，依次问：

1. **OFMP 有没有用更直接的方式解决同一个问题？** → 有就用它的
2. **它是不是在补偿某个缺失的机制？** → 是就修机制、删补偿
3. **它是不是真·唯一特性（OFMP 没有且确实需要）？** → 是才保留

### 2.4.1 处置总表

| 处置 | 条目 |
|---|---|
| **保留**（真差异） | 贝塞尔双手柄、PS 手感、闭合段曲线、右键删点保手柄、段级 Z（连续坡道）、共享路口 Alt、吸附插共享节点保形、续绘/合并/闭合、区域增添/擦除、洞一等环、区域无描边、底图两点校准、空格抓手、图层自动分类、快照事务、段级 Del 拆分 |

> **⚠ 2026-12-03 决策 D18 改了三项**：~~手柄持续可视化~~、~~手柄直拖（无需先点节点）~~ → **把手只显示在"被选中的那一个点"上**
> （多选不显示、不可拖，因此不参与命中竞争）；~~双击切点型~~ → **右键按住+左键**（键盘兜底 `C`/`S`）；
> ~~三级选中 / 再点选段~~ → **两级**（要素 / 子级，点与段同层）。
| **⛔ 放弃**（绕弯子） | 引桥延伸、路名可见中点（含 12 个阈值）、POI 四对象、节点级样式（改用区间样式） |
| **➕ 补**（OFMP 有） | 真圆弧段、textPath 沿路排字、paint-order 白描边、casing mask、端帽压制、重叠区求交、edge 钳制、paintClass 分层 |
| **待定**（实测后定） | 放弃延伸后段级 Z 是否仍需段级排序、区域类型级 Z 是否保留 |

**净效果**：放弃约 600 行补偿代码（引桥 60 + 路名 200 + POI 150 + 节点样式 200）。
换来的不是代码更少，是**不再有"调一个参数别处又坏"的耦合**。

### 2.4.2 ⛔ 引桥延伸 —— 放弃

**旧做法**：`RoadRenderer.segPathDWithAppend`（60 行）+ `baseExt / fillExtra / startDir / endDir`，
相邻段 z 不同时把高段端点向外延伸，盖住低段的描边。

**根因链条**：
```
描边 = 两个 stroke 宽度差 → 跨层时高段描边比低段路面宽
→ 露出边缘 → 加"延伸"盖住 → 延伸长度要手算 → 另一处又露
```

**替代**：casing 用 mask 挖空所有路面（OFMP `render.js:940-949`）+ 跨层精确重叠区求交
（`road-overlap-regions.js:44`）。**边缘不会产生，也就不需要补偿。**

**连带**：`_buildEntry` 里的 `baseExt`/`fillExtra`/`startDir`/`endDir` 全删。

### 2.4.3 ⛔ 路名可见中点 —— 放弃

**旧做法**：Liang-Barsky 裁剪到视口 → 可见段相接合并 → 弧长中点 → 外加
`minVisiblePx 20`、`hideBelowZoom 5%`、`1.5 屏`、`splitPx 60` 等十余个阈值（约 200 行）。

**根因**：补偿"文字不沿路排"这个缺失。

**替代**（OFMP `text-collision.js`）：

```js
// 锚点 = 整条路径弧长中点
let distance = (path.length - width) / 2
```

- 用 `<textPath>` 沿路径排字（字跟着弯）
- 逐字角度检查 `≤22.5°`（Mapnik 标准，`lineGlyphAnglesFit`）
- 碰撞盒沿路径均分 n 段（`textFootprints`）

Canvas 下 textPath 要自己实现：沿路径逐字 `fillText` + `rotate`。
**屏幕上看到哪段，名字自然出现在那段上**，不需要"可见中点"。

### 2.4.4 ⛔ POI 四对象 —— 放弃

**旧做法**：pin + icon + 文字下层描边 + 文字上层填充 = **4 个 fabric 对象**。

**替代**（OFMP `render.js:1102`）：

```js
} else if (f.geometry === 'point') {
  if (inlineText(f)) parts.push(decoration(mark, scale, index))   // 标签
  parts.push(icon(p, f, scale))                                   // 图标
}
```

- **1 个 icon**（SVG symbol，`scale(1/scale)` 屏幕恒定）
- **1 个 label**（走统一碰撞布局）
- 白描边 = `paint-order="stroke"`（`render.js:611`）；Canvas 下就是**先 stroke 一遍再 fill 一遍**

### 2.4.5 ⛔ 节点级样式 —— 放弃，改区间样式

`nodeStyles[i] = {fill,stroke,width}` 可直接由 `styleRanges = [{from, to, style}]` 表达，
且区间样式在渲染时只需按段切分，不需要每节点一个样式槽。

### 2.4.6 ➕ 要补的（OFMP 有）

| # | 能力 | 位置 |
|---|---|---|
| ➕1 | **真圆弧段**（半径已知） | ~~`alignment/circular-path.js`、`tangent-fit.js`、`rounded-route.js`~~ **⚠ 2026-12-01 决策 D3：放弃，贝塞尔为准（实测拟合误差 12 cm，几厘米不管）** |
| ➕2 | **作图圆弧**（三点定圆/圆心半径） | `geometry/circle-construction.js`，存 `extensions.circle={center,radius}` |
| ➕3 | **textPath 沿路排字** + 22.5° 角度检查 | `render/text-collision.js` |
| ➕4 | **paint-order 白描边**（一次绘制） | `render/render.js:611` |
| ➕5 | **casing mask 挖空** | `render/render.js:940-949` |
| ➕6 | **端帽动态压制** | `render/junction-terminals.js:89` |
| ➕7 | **重叠区精确求交** | `geometry/road-overlap-regions.js:44` |
| ➕8 | **edge 线宽**（见 D4 与 5.4；**casing 是"一圈线"，线宽与道路多宽无关**，只随缩放变） | `render/road-width.js` |
| ➕9 | **paintClass 分层**（9 带 × 3 结构 × level） | `geometry/paint-order.js` |
| ➕10 | **车道模型（双向 = 两段独立道路 + 隔离带）** —— 见 4.7 / D12，**这是地基不是功能** | 思路参考 `smart-roads/`，实现见 `l1-profile/lanes.js` + `section.js` |

**圆弧的边界**：只在两处需要"真圆弧"——**环岛**（必须真圆）和**道岔**（半径是参数）。
其余曲线用贝塞尔（90° 内误差 < 0.03%，视觉不可见）。**圆弧不替代贝塞尔，是追加段类型。**

### 2.4.7 原始能力清单（供查证，处置以上表为准）

> 下表保留原始记录，**处置见 2.4.1**。标「OFMP 无」只说明参考项目没有，不代表必须做。

### A. 贝塞尔与节点编辑

| # | 能力 | OFMP | 来源 |
|---|---|---|---|
| A1 | 每节点 7 个数：`x,y,z,ix,iy,ox,oy`（双手柄） | **无**（折线，每节点 2 数） | `nodes.js` |
| A2 | 点击并拖动建平滑点：出向 = 拖动点，入向 = 镜像（PS 风格） | 无 | `plan.md:370` |
| A3 | 绘制期间手柄**持续可视化**（不随松手消失） | 无 | `plan.md:372` |
| A4 | 双击节点切换角点 ↔ 平滑点 | 无 | `plan.md:390` |
| A5 | 手柄**可直接拖动**（无需先点节点），Alt 分离不对称 | 无 | `plan.md:388-389` |
| A6 | 闭合段（末点→首点）遵循两侧手柄，可为曲线 | 无 | `plan.md:379` |
| A7 | 右键删点**保留两端贝塞尔手柄** | 无 | `plan.md:382` |
| A8 | **合并保贝塞尔**：布尔输出顶点按坐标回溯（容差 1e-6）搬回手柄；绕向异号时交换 in/out | 无 | `plan.md:928-956` |

### B. 选中粒度（三级）

| # | 能力 | OFMP | 来源 |
|---|---|---|---|
| B1 | 整条路 / 单段 / 单节点，三级独立选中 | 只有要素级 | `plan.md:383-388` |
| B2 | **再次点击同一条线 → 选中该段**（局部高亮，整条不高亮） | 无 | `plan.md:387` |
| B3 | 命中优先级：手柄 > 线（最上层） > 节点 > 孤立节点兜底 | 无 | `plan.md:394` |
| B4 | 共享路口拖动：默认两路一起动，**Alt 单独移动** | 无 | `plan.md:397-398` |
| B5 | 节点命中半径 6px（点线不误中节点） | 无 | `plan.md:394` |

### C. 节点级样式与 Z（⛔ C1 放弃，C3 放弃，其余保留）
| # | 能力 | OFMP | 来源 |
|---|---|---|---|
| C1 | **节点级样式覆盖** `nodeStyles[i] = {fill,stroke,width}`，段样式取起点节点 | **无**（只有区间 styleRanges） | `plan.md:358` |
| C2 | **段级 Z** = 段起点节点 z，**负 Z 有效**（不取 max） | 无（只有 feature level） | `plan.md:409-419` |
| C3 | **引桥延伸**：相邻段 z 不同时，高段该端向低段方向延伸遮盖（只渲染不改数据） | 无（用 mask） | `plan.md:420-422` |
| C4 | 区域**类型级共享 Z**（陆地 -3 < 绿地 -2 < 水域 -1），无逐块 Z | 无 | `plan.md:444-445` |
| C5 | 同 z 时按 `zoneRank`（用地类型序号）稳定排序 | 无 | `plan.md:755` |

### D. 钢笔的完整交互

| # | 能力 | OFMP | 来源 |
|---|---|---|---|
| D1 | 吸附支路：12px 阈值，靠近线段高亮 + 吸附标记，Alt 取消 | 有类似（road-join） | `plan.md:380,405-407` |
| D2 | **交点两路共享**：目标路按贝塞尔 de Casteljau 插值插入共享节点，**形状不变** | 无（它直接插节点） | `plan.md:407` |
| D3 | **端点续绘**：靠近端点高亮点击延长本线，起点自动反转保形 | 无 | `plan.md:381` |
| D4 | 续绘中画到**另一条线端点** → Enter **合并两条线** | 无（有 connect-paths 但交互不同） | `plan.md:381` |
| D5 | 续绘中**画回本线另一端点** → Enter **闭合** | 无 | `plan.md:381` |
| D6 | 闭合提示：靠近首点显示闭合虚线 + 首点高亮 | 无 | `plan.md:378` |
| D7 | Esc 取消 / Backspace 退点 / Enter 完成（**双击不完成**） | 部分 | `plan.md:376-377` |
| D8 | 右键空白 = 取消创建（走 rollback，不留历史） | 无 | `plan.md:618-619` |

### E. 区域：增添 / 擦除 / 洞

| # | 能力 | OFMP | 来源 |
|---|---|---|---|
| E1 | **四种完成语义**共用一个绘制内核：新建（无）/ 并（`Shift`）/ 差（`Alt`）/ 交（**`Ctrl`**）—— **⚠ D19：区域是四个单键，不用组合键** | 无 | `plan.md:639-643` |
| E2 | **轮廓擦除**：区域 − 轮廓。切角/横切 → 保留 + 切割处新增节点；内部 → 挖洞；全覆盖 → 整块删除。**⚠ D19：布尔后保曲线（手柄按坐标回溯、绕向异号交换 in/out、弦方向变化 >15° 变角点）** | 无 | `plan.md:966-970` |
| E3 | **洞是一等环**：可选中、可编辑、洞环优先命中、洞内部不算命中 | 部分（holes 有，但不可独立编辑） | `plan.md:976-1000` |
| E4 | 环地址 `{ringIndex, holeIndexOf}`，所有编辑走统一 `_regionSelRing` | 无 | `plan.md:985-995` |
| E5 | 多块 `pieces[]` + 洞 `holes[]` 与块对齐 | 部分 | `plan.md:644-649` |
| E6 | 区域**常态无描边**（现实地图风格），仅选中时加强调边框 | **无**（一直有 casing） | `plan.md:446` |
| E7 | 特殊用地 5 类（楼盘/景区/医院/商场/学校）+ zoneRank | 无 | `plan.md:751-758` |

### F. 标注（⛔ F1–F11 全部放弃，改用 textPath 沿路排字）

| # | 能力 | OFMP | 来源 |
|---|---|---|---|
| F1 | 路名锚点 = **视口内可见部分的中点**（Liang-Barsky 裁剪 + 弧长中点） | 无（它用整条中点） | `plan.md:725-728` |
| F2 | 屏幕外部分不参与中点计算、不占避让位置 | 无 | `plan.md:729` |
| F3 | 可见部分 <20px 才不显示（与整段世界长度无关） | 无 | `plan.md:730` |
| F4 | 缩放 <5% 只显示选中对象的名称 | 无 | `plan.md:732` |
| F5 | 字号 17px；一条路一个名字（可见 ≤1.5 屏） | 无 | `plan.md:733-735` |
| F6 | **只显示编辑过的名称**（默认开） | 无 | `plan.md:736` |
| F7 | 同名且标签几乎重合才合并（60px） | 无 | `plan.md:737` |
| F8 | 标签矩形统一**世界单位**做碰撞（历史 bug：px/world 混算） | 无 | `plan.md:739` |
| F9 | 分层避让：选中标签不被自动标签挤掉 | 部分 | `plan.md:740` |
| F10 | 双 Text 渲染（白描边 + 填充），屏幕恒定 | 无 | `plan.md:741` |
| F11 | `moveText()` 拖动实时预览（O(1) 搬家，不重算布局） | 无 | `plan.md:743` |
| F12 | 纯净文字注记（行政区划），可旋转/对齐/字号 | 部分 | `plan.md:760-769` |

### G. 底图

| # | 能力 | OFMP | 来源 |
|---|---|---|---|
| G1 | **两点定距校准** + 放大器（3× 放大镜 + 坐标读数） | 无 | `plan.md:502-508` |
| G2 | **原图不压缩**（6000px 级 detail 全保留），src = 原始 dataURL | 无 | `plan.md:503` |
| G3 | 多图管理：打开/隐藏/重新校准/导出原图/删除 | 无 | `plan.md:521-522` |
| G4 | 调整大小必须**警告比例尺失效**（confirm + 红字） | 无 | `plan.md:517` |
| G5 | 底图**覆盖在全部图层上方**（z-index 3，参考用途） | 无 | `plan.md:531` |
| G6 | 属性：大小/旋转/透明度/可见性 | 无 | `plan.md:516-520` |

### H. UI 交互

| # | 能力 | OFMP | 来源 |
|---|---|---|---|
| H1 | **空格 = 临时抓手**（按住平移、松开恢复，**草稿/选择不丢**） | 无 | `plan.md:614-617` |
| H2 | 长按 500ms 抽屉：选择过滤（4 类多选开关） | 无 | `plan.md:620-625` |
| H3 | 长按抽屉：区域三种子工具（新建/增添/擦除） | 无 | `plan.md:631-638` |
| H4 | 图层面板**自动分类**（组数恒定 ~十几个）+ 虚拟化（每帧 ≤40 行 DOM） | **无**（349 类平铺） | `plan.md:711-715` |
| H5 | 组级显隐/锁定 = **会话偏好**（localStorage），不写存档 | 无 | `plan.md:716` |
| H6 | 样式卡片高亮**跟随选择**（选择优先，无选择回落绘制预设） | 无 | `plan.md:1002-1018` |
| H7 | 网格"看起来无限延伸"（视口 ±1 屏 + 平移漂移检测） | 无 | `plan.md:610-613` |
| H8 | 右侧面板 Tab 化（图层/属性/样式） | 部分 | `plan.md:709-710` |

### I. 数据与历史

| # | 能力 | OFMP | 来源 |
|---|---|---|---|
| I1 | 快照式事务（MAX_UNDO=100，64MB 预算，**空事务自动弹出**） | 部分 | `plan.md:555-560` |
| I2 | 段级 Del = **拆分道路**（左右为新路、新 id） | 无 | `plan.md:392` |
| I3 | 剪贴板（复制/剪切/粘贴，多块区域一起平移） | 部分 | `plan.md:649` |
| I4 | GeoJSON 导出（多块 = MultiPolygon，单块 = Polygon） | 无 | `plan.md:649` |
| I5 | 自动保存草稿（防抖 500ms）+ 载入迁移 | 无 | `plan.md:546` |

## 2.5 ★ 与 OFMP 冲突时的取舍

**同一件事两边都有、但做法不同时，按此表决策**：

| 议题 | 旧工程做法 | OFMP 做法 | **neo 选** | 理由 |
|---|---|---|---|---|
| 几何表达 | 贝塞尔双手柄 | 折线 | **贝塞尔** | 真差异，用户明确要 |
| Z 语义 | 节点级 z（段级生效） | feature 级 level | **节点级** | 连续坡道需要 |
| 描边 | 两个 stroke 宽度差 | casing 平面 + mask | **mask + 求交** | ⛔ 宽度差是引桥延伸的根因 |
| 跨层遮挡 | 引桥延伸 + 排序 | 精确重叠区求交 | **OFMP** | 修机制，不补补偿 |
| 端帽 | 全局 round | 动态压制 butt | **OFMP** | 更正确 |
| 路名锚点 | 可见部分中点 | 整条中点 + textPath | **OFMP** | ⛔ 可见中点是在补偿"文字不沿路排" |
| POI | 4 个对象 | 1 icon + 1 label | **OFMP** | ⛔ 用对象数模拟绘制效果 |
| 节点级样式 | `nodeStyles[i]` | 区间 `styleRanges` | **区间样式** | ⛔ 等价但更省 |
| 圆弧 | 无（全贝塞尔） | 真圆弧段 | **补圆弧**（环岛/道岔） | ➕ OFMP 有，旧工程缺 |
| 图层 | 自动分类 12 组 | 349 类平铺 | **自动分类** | 旧工程更好 |
| 区域描边 | 常态无描边 | 一直有 casing | **无描边** | 风格目标 |
| 复合道路 | 无 | 剖面派生 band | **车道模型前置**（M1） | 不是"后期做"，是地基；见 4.7 / 6.5.1 / D12 |
| 撤销 | 快照 | 快照 + diff | **快照** | 简单可靠 |

**原则**：
- **编辑交互与数据结构**以旧工程为准 —— 贝塞尔双手柄、节点级 Z、三级选中、区域增添/擦除、洞一等环
- **渲染与标注机制**以 OFMP 为准 —— casing mask、端帽压制、重叠求交、edge 钳制、paintClass 分层、textPath 路名、单 icon POI
- 两者冲突时，先问第 2.4.0 章的三问

---

# 第 3 章 技术栈与目录

## 3.1 技术栈（已定）

| 项 | 选择 |
|---|---|
| 构建 | Vite |
| 语言 | 原生 ESM JavaScript（不引 TypeScript） |
| UI | 手写 DOM（不引 React/Vue） |
| 渲染 | Canvas 2D |
| 依赖 | `polygon-clipping`（必用）、`rbush`（空间索引，建议）、`fflate`（可选） |
| 测试 | vitest |
| 禁 | fabric / three / d3 / pixi / 任何 UI 框架 |

## 3.2 目录

```
neo/
├── index.html
├── package.json
├── vite.config.js
├── styles/
│   └── app.css
├── docs/
│   ├── changes/              ← 规则 1 的改动报告
│   ├── PROGRESS.md           ← 模块完成记录
│   └── ACCEPTANCE.md         ← 验收打勾
├── tests/
│   ├── unit/                 ← 每模块独立测试
│   ├── fixtures/             ← 8 个黄金样本
│   └── bench/                ← 性能基准
└── src/
    ├── main.js               ← 只做装配，≤300 行
    ├── debug.js              ← 规则 4 的调试开关
    ├── l0-geom/              ← vector / bezier / polyline / simplify / offset / polygon
    ├── l0-model/             ← schema / nodes / ids / catalog
    ├── l0-spatial/           ← bvh（用 rbush 包装）/ grid
    ├── l0-history/           ← snapshot
    ├── l1-lod/               ← levels / pick
    ├── l1-profile/           ← ★ lanes / section：车道参数校验 → 两条车行道的绘制规格
    ├── l1-derive/            ← caps（端帽）/ overlap（重叠求交）
    ├── l1-style/             ← resolve / width
    ├── l1-layout/            ← text / road-label
    ├── l2-scene/             ← types / build / sort / cull / decorate
    ├── l3-backend/           ← canvas / svg / bitmap
    ├── l4-hit/               ← index
    ├── l4-tools/             ← index + select / box-select / pen / node-edit / region / rail / poi / text / measure
    ├── l5-commands/          ← index + road / region / rail / common
    ├── l5-store/             ← index
    └── l6-ui/                ← bus / panels / dialogs / toolbar
```

## 3.3 依赖方向（只准往下）

```
l6-ui → l5-store → l5-commands
  ↓        ↓           ↓
l4-tools → l4-hit    l2-scene
  ↓                    ↓
l3-backend ←───────────┘
  ↓
l1-* → l0-*
```

**同一条线的子模块可以互引**（如 `l1-derive` 用 `l1-profile` / `l1-style` 的宽度计算）；
**跨线反向 import 才是返工**（`l0-*` 不许引 `l1+`，`l1-*` 不许引 `l2+`）。

---

# 第 4 章 核心契约（先冻结，再实现）

## 4.1 `Project`

```js
/**
 * @typedef {Object} Project
 * @property {2} version
 * @property {{type:'local', scale:1}} crs          // 1 世界单位 = 1 km
 * @property {{width:number, height:number}} extent  // km
 * @property {Road[]} roads
 * @property {Region[]} regions
 * @property {Rail[]} rails
 * @property {Poi[]} pois
 * @property {Text[]} texts
 * @property {Style[]} styles
 * @property {Basemap[]} basemaps
 * @property {PoiIcon[]} poiIcons
 * @property {{name:string, created:number, modified:number}} meta
 */

/**
 * @typedef {Object} Road
 * @property {string} id
 * @property {number[]} points      // stride 7（见 4.6）
 * @property {boolean} closed
 * @property {number} z             // 道路级 Z（节点 Z 优先）
 * @property {(Object|null)[]} nodeStyles   // ★ 节点级样式覆盖，长度 = 节点数
 * @property {string} category
 * @property {0|1|-1} level
 * @property {'ground'|'bridge'|'tunnel'} structure
 * @property {{width:number, fill:string, stroke:string}} style
 * @property {'no'|'yes'|'-1'} oneway
 * @property {'right'|'left'} drivingSide
 * @property {Object} properties
 * @property {boolean} visible
 * @property {boolean} locked
 * @property {string} name
 * @property {boolean} nameCustom    // 是否被用户编辑过（决定是否显示路名）
 */

/**
 * @typedef {Object} Region
 * @property {string} id
 * @property {'land'|'green'|'water'} type
 * @property {string} preset         // 特殊用地：楼盘/景区/医院/商场/学校
 * @property {number} z              // 类型级 Z（-3/-2/-1/…），不可逐块调
 * @property {number} typeIndex      // zoneRank，同 z 时稳定排序
 * @property {number[]} points       // 主块，stride 7
 * @property {number[][]} pieces     // 副块（多块）
 * @property {number[][][]} holes    // 洞，与 [points, ...pieces] 对齐
 * @property {string} fill
 * @property {string} stroke
 * @property {number} opacity
 * @property {boolean} closed
 * @property {boolean} visible
 * @property {boolean} locked
 * @property {string} name
 */
```

`Rail` / `Poi` / `Text` / `Style` / `Basemap` / `PoiIcon` 见 `l0-model/schema.js`，字段从旧工程 `mapData.js` 搬。

## 4.2 `View`

```js
/**
 * @typedef {Object} View
 * @property {number} scale     // px per km
 * @property {number} baseX     // 渲染基准点（世界坐标）
 * @property {number} baseY
 * @property {number} offsetX   // base 在屏幕上的位置（px）
 * @property {number} offsetY
 * @property {number} width     // 视口宽（CSS px）
 * @property {number} height
 * @property {number} dpr
 */
```

**数学直接搬 `_已废弃/src/core/Camera.js`，不要重写。**

## 4.3 `Scene` ★ 唯一跨层数据

```js
/**
 * @typedef {Object} Scene
 * @property {View} view
 * @property {number} zoom          // = view.scale / 1000
 * @property {number} lodLevel      // 0..4
 * @property {string} key           // 内容哈希，用于缓存
 * @property {DrawItem[]} items     // 已排序、已裁剪、样式已解析
 * @property {DrawItem[]} decorations
 * @property {Array<{id:string, src:string, transform:number[]}>} images
 */

/**
 * @typedef {Object} DrawItem
 * @property {string} key     // `casing:road_5:0` / `surface:road_5:0` / `area:region_2:0` / `label:road_5`
 * @property {'casing'|'surface'|'area'|'text'|'icon'|'image'} kind
 * @property {number[]} z     // 排序键分量，已由 l2-scene/sort 排好
 * @property {{type:'polyline'|'polygon'|'bezier'|'point', points:number[], closed:boolean}} geometry
 * @property {{fill:string, stroke:string, width:number, dash:number[]|null,
 *             opacity:number, lineCap:'butt'|'round', lineJoin:'round'|'miter',
 *             fontSize:number, fontFamily:string}} style
 * @property {string} [text]
 * @property {number[]} [transform]
 */
```

**三条强制保证**：

1. 纯函数产物（同输入必得同输出，可哈希）
2. 只含可见项（视口外含 1.7× 边距外**不进入** `items`）
3. 已排序（后端不得重排）

## 4.4 `Command`

```js
/**
 * @typedef {Object} Command
 * @property {string} id
 * @property {string} label
 * @property {(project:Project) => Project} apply   // 纯函数，返回新对象
 */
```

## 4.5 `Tool`

```js
/**
 * @typedef {Object} Tool
 * @property {string} id
 * @property {(ctx) => void} activate
 * @property {(ctx) => void} deactivate
 * @property {(ctx, pt, ev) => void} [onPointerDown]
 * @property {(ctx, pt, ev) => void} [onPointerMove]
 * @property {(ctx, pt, ev) => void} [onPointerUp]
 * @property {(ctx, ev) => void} [onKeyDown]
 * @property {(ctx) => DrawItem[]} [overlay]
 *
 * @typedef {Object} ToolCtx
 * @property {Project} project      // 只读
 * @property {View} view            // 只读
 * @property {{ids:string[], nodes:Set<string>}} selection
 * @property {(cmd:Command) => void} dispatch
 * @property {() => void} requestRedraw
 */
```

## 4.6 节点数组（stride 7）—— 必须原样保留

```
points = [x1,y1,z1,ix1,iy1,ox1,oy1, x2,y2,z2,ix2,iy2,ox2,oy2, ...]
```

| 字段 | 含义 |
|---|---|
| `x, y` | 坐标（km，精度 1e-6 = 1mm） |
| `z` | 节点级高度（km），**段级 Z = 段起点节点的 z** |
| `ix, iy` | 入向手柄（上一段三次贝塞尔的第 2 控制点） |
| `ox, oy` | 出向手柄（下一段的第 1 控制点） |
| 手柄 == 坐标 | 该侧直线（锐角拐点） |

段渲染：两侧手柄都在自身坐标 → `L`；否则 `C ox,oy, ix',iy', x',y'`。

精度：`roundCoord(v) = Math.round((v + Number.EPSILON) * 1e6) / 1e6`，并消除 `-0`。

旧格式迁移：stride 3 → 手柄 = 坐标；stride 5 → 入向 = 坐标、出向 = 旧手柄。

## 4.7 ★ 车道模型：中线 + 车道数 + 隔离带（本项目的核心模型）

> **权威口径在 [`决策记录.md`](决策记录.md) 的 D12**（本节只是摘要，冲突时以 D12 为准）。
> ⚠ 2026-12-02：原来这一章写的是 OFMP smart-roads 的「断面声明 → 展开 N 条 band」，
> **已被 D12 整体取代**（`profile` / `Band` 从数据格式删除）。参考实现换成：
> **一条路 = 中线 + 总车道数 + 第一条车道宽 + 每车道增量 + 隔离带**。

### 4.7.1 为什么它是地基，不是一个功能

| | 传统模型（旧工程） | 车道模型（neo） |
|---|---|---|
| 一条路是 | 中心线 + 一个宽度 → 一个色块 | 中心线 + **车道数 + 隔离带** → 1 或 2 段独立道路 |
| 双向 | 画两条线，手动对齐 | 一条中线，两个车行道自动分开 |
| 改左右行 | 重画 | 只交换两条车行道的方向绑定，**坐标一个不动** |
| 宽度渐变 | 逐节点改 | 车道参数沿中线插值 |

**差别不是功能多少，是"路"这个词的定义**：路不再是一条固定宽度的带子，
而是"**几条车道 + 中间要不要隔开**"这组参数。分向、变宽、接头全部落在这组参数上。

### 4.7.2 数据（存盘）

```js
Road.style = {
  width,  // **第一条车道**宽（含两侧呼吸），参考 px @20% 缩放
  step,   // 每多一条车道 +多少（纯车道宽）
  fill, stroke
}
Road.lanes  = { count, divided, separator }  // 总车道数 / 是否分离 / 隔离带（参考 px）
Road.attach = { start, end }                 // 单行道接到哪条车行道（{road, side}）
```

派生量（**不存盘**）：`cwFor(n) = width + (n−1)×step`；
`total = divided ? cwFor(ceil(count/2)) + cwFor(floor(count/2)) + separator : cwFor(count)`。

**米是真相，px 是"米 × 夸张系数"**：catalog 存的是米（默认第一条车道 3.5 m、每加一条 +3 m），
`PX_PER_M = 1.0`（= 0.2 px/m × **夸张系数 5**）。为什么要有夸张系数：20% 缩放下 1 m 只有 0.2 px，
真实的 3.5 m 车道是 0.7 px，看不见。旧工程的做法是把宽度直接写屏幕 px（等效夸张 4–5×），
现在把这个系数显式命名。详细展开公式、钳制规则、接头语义见 **D12 · 12.1 / 12.1b / 12.2 / 12.5 / 12.6**。

### 4.7.3 渲染：两段独立道路

```
divided = false          divided = true
  ┌──────────┐            ┌────────┐   ┌────────┐
  │  路面    │            │  路面  │   │  路面  │   ← 每段各有 casing + surface
  └──────────┘            └────────┘   └────────┘
  1 casing + 1 surface    2 casing + 2 surface   ↑ 缝：透明，透出底图
```

- **隔离带不画任何东西**（不是"叠一层背景色"），缝里是底图；
- **结构（桥/隧/地面）永远是整条路的属性**，两条车行道一起是桥，不允许单边；（D12 · 12.3）
- 变宽处切段描线 + 圆头帽（凸弧），切段时必须**所有 casing → 所有 surface 分两遍画**。

### 4.7.4 谁能用多车道 / 隔离带

`canBeDivided(category)`（原 `smartRoadAllowed`）—— 对 `expressway / trunk / primary / secondary / tertiary` 为真。
小路（residential / service / living）不做隔离带。**但它是"建议"，不是硬拦**：
D12 · 12.5 的结论是**全部告警、不拒绝建数据**。

### 4.7.5 预设与实例

`lanes` 存在**每条路上**（实例级）。预设只是"上次用的默认值"，不是外键。

**理由**：地图数据不该在打开文件时因为预设变了而变形。
（用户确认的 B 策略：改预设 → 只有之后新画的路用新预设。）

## 4.8 完整 JSON 示例

```jsonc
{
  "version": 4,
  "crs": { "type": "local", "scale": 1 },
  "extent": { "width": 15, "height": 15 },

  "roads": [
    {
      // ① 普通路：一条带子（count=1、不分离），行为与旧版完全一致
      "id": "road_1",
      "points": [0,0,0,0,0,0,0,  0.5,0,0,0.5,0,0.5,0],
      "closed": false,
      "category": "secondary",
      "lanes": { "count": 1, "divided": false, "separator": 0 },
      "attach": { "start": null, "end": null },
      "style": { "fill": "#FFFFFF", "stroke": "#BBC3BF", "width": 8, "step": 8 },
      "styleRanges": [],
      "spans": [],
      "oneway": "no",
      "drivingSide": "right",
      "name": "",
      "nameCustom": false,
      "visible": true,
      "locked": false
    },
    {
      // ② 分离路：双向 4 车道 + 2px 隔离带（= 两段独立道路，中间透明缝）
      "id": "road_2",
      "points": [2,2,0,2,2,2,2,  8,2,0,8,2,8,2],
      "closed": false,
      "category": "primary",
      "lanes": { "count": 4, "divided": true, "separator": 2 },
      "attach": { "start": null, "end": null },
      "style": { "fill": "#FFFFFF", "stroke": "#BBC3BF", "width": 3.25, "step": 2.75 },
      "styleRanges": [],
      "spans": [
        { "from": 3, "to": 12, "kind": "bridge", "level": 1 }
      ],
      "oneway": "no",
      "drivingSide": "right",
      "name": "建设大道",
      "nameCustom": true,
      "visible": true,
      "locked": false
    }
  ]
}
```

**字段说明**：

| 字段 | 普通路（一条带子） | 分离路（两段独立） |
|---|---|---|
| `lanes.count` | 总车道数 | 总车道数（`divided` 时强制 ≥ 2） |
| `lanes.divided` | `false` | `true` |
| `lanes.separator` | `0`（写了也会被忽略并告警） | 隔离带宽度（参考 px @20% 缩放） |
| `style.width` | **第一条车道**宽（含呼吸），不是总宽 | 同 |
| `style.step` | 每多一条车道 +多少 | 同 |
| 总宽 | `cwFor(count)` | `cwFor(ceil)+cwFor(floor) + separator`（**派生，不存**） |
| 绘制单元 | 2（casing + surface） | 4（两条车行道各 2） |
| `spans` / `level` / `structure` | 整条路 | **整条路**（两条车行道永远同结构） |
| `oneway` | 决定方向 | **忽略**（方向由 `drivingSide` + 左右车行道决定，见 D12 · 12.4） |

## 4.9 旧数据迁移

### 4.9.1 字段映射

| 旧字段 | 新字段 | 处理 |
|---|---|---|
| `preset` | `category` | 重命名 |
| `width` / `step` | `style.width` / `style.step` | 搬进 style（语义按 D12：第一条车道宽 / 每多一条 +多少） |
| `fill` / `stroke` | `style.fill` / `style.stroke` | 搬进 style |
| `nodeStyles[i]` | `styleRanges` | 合并连续相同项，见 2.4.5 |
| `z`（道路级） | `z` | 保留，段级排序用 |
| `points`（节点 z） | `points` | **不变** |
| `closed` | `closed` | 不变 |
| `profile`（v3） | — | **丢弃**（D12 · 12.7：它存物理米，与参考 px 不可换算） |
| — | `lanes: {count:1, divided:false, separator:0}` | **新增**（一条带子，总宽 = `style.width`） |
| — | `style.step = style.width` | **新增**（缺省等宽 → 总数 = `count × width`，与旧数据一致） |
| — | `attach: {start:null, end:null}` | **新增** |
| — | `spans: []` | **新增，缺省空** |
| — | `nameCustom` | 由 `name` 非空推导 |

### 4.9.2 迁移后的行为

**旧存档打开后，每条路都是「1 条车道、不分离」，`style.width` 当成单车道宽用，
总宽仍等于原来的 `style.width` —— 像素级一致。** 一行数据都不用改。

### 4.9.3 不会自动升级

只有用户主动改车道参数（点预设 / 调车道数），`lanes` 才从「1 条车道」变成多车道。

**不自动升级**：自动升级会改变已有地图外观，用户没要求。

### 4.9.4 能降级

把 `divided` 改回 `false`，`lanes` 退回一条带子，`style.width` 按原单车道宽画 —— 视觉上从"两条独立道路"变回一条。

### 4.9.5 ⚠️ 不可逆的信息损失（必须写进文档）

如果用两条独立的线画了双向大道，它们是两条各自 `lanes.count = 1` 的普通路。
**无法自动识别成"应该是一条分隔路"。**

只能：手动把一条改成 `count=4 / divided=true`，删掉另一条。

**"两条线"和"一条线 + 车道参数"在数据上没有对应关系。** 这是早期设计的代价，不可逆。

---

# 第 5 章 移植清单

## 5.1 直接搬（✅）

| 旧文件 | 新位置 | 改动 |
|---|---|---|
| `src/models/nodes.js` | `src/l0-model/nodes.js` | 改具名导出 |
| `src/core/regionBoolean.js` | `src/l0-geom/polygon.js` 布尔部分 | 改 import |
| `src/core/labelLayout.js` | `src/l1-layout/road-label.js` | 改 import |
| `src/utils/geometry.js` 贝塞尔部分 | `src/l0-geom/bezier.js` | 拆函数 |
| `src/core/roadGeometry.js` | `src/l0-geom/bezier.js` + `polyline.js` | 拆分 |
| `src/models/*Presets.js` | `src/l0-model/catalog.js` | 扩到 30–40 类 |
| `src/models/scaleUtils.js` | `src/l0-geom/vector.js` 部分 | — |
| `src/store/persistence.js` 的 `normalizeMap` | `src/l0-model/schema.js` 的 `migrate()` | 扩 v1→v2 |

## 5.2 改造后搬（⚠️）

| 旧文件 | 新位置 | 改造要点 |
|---|---|---|
| `src/core/Camera.js` | `src/l0-geom/view.js` | **接口不变**，数学别重写 |
| `src/store/mapStore.js` | `src/l5-store/index.js` | 保留快照式撤销 |
| `src/core/exportScene.js` | `src/l3-backend/svg.js` + 导出对话框 | 改成 SVG 字符串 → img → canvas |
| `src/core/exportPlan.js` | 导出对话框 | 基本原样 |
| `src/tools/SelectTool.js` 的 `_hitTest`/`_nearestOnSeg`/`_regionSelRing` | `src/l4-hit/index.js` | 剥几何，去 fabric |
| `src/tools/PenTool.js` | `src/l4-tools/pen.js` | 去 fabric 预览，返回 `DrawItem[]` |
| `src/tools/RailTool.js` | `src/l4-tools/rail.js` | 同上 |
| `src/tools/DraftPolygonTool.js` | `src/l4-tools/region.js` | 同上 |
| `src/tools/TextTool.js` | `src/l4-tools/text.js` | 同上 |
| `src/ui/*.js` 13 文件 | `src/l6-ui/**` | 改 import 与状态读取 |
| `src/models/layerGroups.js` | `src/l6-ui/panels/layers-groups.js` | 纯函数，原样 |
| `src/store/layerPrefs.js` | `src/l6-ui/panels/layers-prefs.js` | 原样 |
| `src/models/roadSplit.js` | `src/l5-commands/road.js` 的拆分 | 原样 |

## 5.3 不要搬（❌）

| 旧文件 | 原因 |
|---|---|
| `src/core/Renderer.js` | fabric 封装，整体作废 |
| `src/core/*Renderer.js` × 6 | 由 `l3-backend/canvas.js` + `l2-scene/build.js` 替代 |
| `src/main.js` | 装配层重写，≤300 行 |
| `src/core/BasemapLayer.js` | 重写为 backend 的 image item |
| `src/dev/bench.js` | 由 `tests/bench/` 替代 |

## 5.4 参考 OFMP（学思路）

| 你的模块 | 参考 | 学什么 |
|---|---|---|
| `l2-scene/sort` | `src/editor/geometry/paint-order.js` | 分层：paintClass 9 带 × structureRank × level |
| `l1-style/width` | `src/editor/render/road-width.js` | edge 线宽 **只随缩放变**（`EDGE_REF_PX × D4 因子`，钳 [0.25, 4]），**不随路宽变**；OFMP 原文的 `屏宽×0.18` 是上限，不是比例 |
| `l1-derive/caps` | `src/editor/render/junction-terminals.js:89` | 端帽压制条件 |
| `l1-derive/overlap` | `src/editor/geometry/road-overlap-regions.js:44` | 描边膨胀成面 + 求交 |
| `l2-scene/cull` | `src/editor/render/scene-window.js:25` | 1.7× 预渲染窗口 |
| `l3-backend/svg` | `src/editor/render/render.js:325`（strokePath） | 路径串生成 |
| `l6-ui/panels/properties` | `src/editor/ui/form.js` | 声明式表单字段数组 |
| `l6-ui` 全局 | `src/editor/ui/i18n.js` | 中文原文当 key + MutationObserver |
| 工具切换 | `src/app.js:3123` | 单事件 `editor-tool-change`，各工具自清 |
| `l0-model/catalog` | `src/editor/model/catalog.js` | 类别命名（裁到 30–40） |

## 5.5 OFMP 里明确不要的

- `planet/`（three.js、3D、地形）
- `building/`（7,260 行 + 27 万栋 OSM 模板）
- `fill/` / `scatter/` / `name_generator/`（本期不做）
- WASM 几何内核
- `smart-roads` 完整剖面系统（5,201 行）

---

# 第 6 章 功能需求（必须交付）

> 每项给**验收方式**。第 2.4 章列出的独有能力，验收标准以 `plan.md` 原文为准。

## 6.1 视图

| 项 | 验收 |
|---|---|
| 平移缩放 | 滚轮以光标为锚点；拖拽平移；中键任意工具下平移 |
| 适合画布 | 一键缩放到全部内容 |
| 网格 | 4 级（10km/1km/100m/10m），随缩放切换；**看起来无限延伸**（视口 ±1 屏 + 平移漂移检测） |
| 空格临时抓手 | 按住平移、松开恢复原工具；**草稿/选择不丢** |
| 测量 | 折线长度 + 闭合面积，不产生要素 |
| 坐标显示 | 状态栏显示世界坐标 + 缩放百分比 + 当前 Z |

## 6.2 选择

> **⚠ 2026-12-03 决策 D18 重写了本节**：选择 = 纯函数 + **无时间**状态机，完整定义见 [`操作层规范.md`](操作层规范.md)。
> 被取代的旧口径：`Ctrl+A` 全局全选、`再点同一条线选段`（时间/连点）、`长按 500ms 抽屉`。

| 项 | 验收 |
|---|---|
| 单击选中 | 按粒度分优先级：要素级 = 图标/文字 → 线 → 面；节点级 = 手柄 → 节点 → 线（规范 §2） |
| 追加 / 减去 | **Shift+点 = 加选，Alt+点 = 减选**（不做 toggle）；Shift+Alt+点 = 只留它 |
| 框选 | **`Ctrl` + 拖动**（可叠 Shift/Alt 改运算）；空白拖动无效；**不得被区域吞掉**（旧工程 P0，由"过滤器让类型透明"解决） |
| 全选 | `Ctrl+A` = **把选中项升到整条要素**；空选时无动作（**不做全局全选**，200 万节点会炸） |
| 两级选中 | 要素（整路/整面）与子级（**点与段同一层**，6px 距离分开）；**再点同一要素 = 深一级**，`Esc`、`Ctrl+A` 一步回要素级（局部高亮） |
| 共享路口拖动 | 默认两路一起动，**Alt 单独移动**（在节点编辑工具里；选择工具里 Alt 只做减法） |
| 分类过滤 | **常驻过滤器**（类 + 道路等级），对指针"透明"，同时管点选与框选；**不做长按抽屉** |
| 搜索图层 / 对象 | 输入名称切换/定位 |

## 6.3 绘制（钢笔）

| 项 | 验收 |
|---|---|
| 角点 | 单击建角点（两侧直线） |
| 平滑点 | 点击拖动：出向 = 拖动点，入向 = 镜像；**绘制中**当前点手柄持续可见（D18：提交后只在选中该点时显示） |
| 手柄编辑 | `Shift` 精细 0.2× · `Ctrl` 固定 15° · `Alt` 只动这一侧。**⚠ D18：只有该点被选中时才显示/可拖**（多选不显示） |
| 切点型 | 角点 ↔ 平滑点。**⚠ D18：右键按住 + 按左键**（键盘兜底 `C`/`S`）；**双击已取消** |
| 橡皮筋 | 松手后恒为直线，不拉动保持折线 |
| 增删点 | **⚠ D18：右键方案** —— `右键+Shift` = 光标处插点（投影 t，de Casteljau 保形）；`右键+Alt` = 删 6px 内最近的点；右键无修饰 = 无动作（留给波次 4 的菜单） |
| 吸附支路 | 12px；高亮 + 标记；**`Tab` 关吸附（旧「Alt 取消」已删，D19）**；**目标路按 de Casteljau 插共享节点，形状不变**；插入记 provenance |
| 端点续绘 | 靠近端点高亮点击延长，起点自动反转保形 |
| 合并 | 画到另一条线端点 → Enter 合并 |
| 闭合 | 画回本线另一端点 → Enter 闭合；靠近首点显示虚线提示 |
| 键位 | Esc 取消 / Backspace 退点 / Enter 完成（双击不完成）。**⚠ D18：`Esc` = 放弃整个草稿，右键 = 退一步**（两者不再重复） |
| 右键 | 有草稿：**右键 = 退一步**（任意位置，= `Backspace`；草稿是纯栈，**不许删中间点**）；**无草稿时右键无动作**（留给波次 4 的菜单）。中间点删除留到提交后（右键+Alt 化掉）；提交后反悔用 `Ctrl+Z` |

## 6.4 路径编辑

> **⚠ 2026-12-03 决策 D19**：取消 6.6 的 4 个"生成器"（接入道 / 渠化 / 环岛 / 复线）；
> 圆模式（按住 `R`，弧落库为贝塞尔）替代环岛。详见 [`操作层规范.md`](操作层规范.md) §9–§10。
> `简化` 对**贝塞尔路会把形状拍成折线并丢手柄**（G5），必须在 UI 上提示后确认。

| 项 | 验收 |
|---|---|
| 合并连接 | 两条路端点接成一条，**贝塞尔形状保留** |
| 断开 | 在选中节点拆成两条 |
| 反转 | 节点倒序 + 手柄互换，形状不变 |
| 简化节点 | DP，给定偏差，预览后应用（贝塞尔路先展平，提示"将变折线"） |
| 平滑线形 | 螺旋-圆弧-螺旋 → **E 线只做圆弧版**，螺旋留波次 3 |
| 面布尔 | 并/交/差；**合并后手柄按坐标回溯搬回，绕向异号交换 in/out** |
| 贝塞尔 | 见 6.3；**新增圆模式**（按住 `R`：切点 + 半径 → 一段弧，15° 步进，360° 自动闭合） |
| 绘制孔洞 | 面内画闭合环，evenodd；**洞可单独选中/编辑/拖动** |

## 6.5 结构

| 项 | 验收 |
|---|---|
| 桥梁/隧道/地面区段 | 选路 → 指定两位置 → 该段写进 `spans`，渲染进入不同平面 |
| 升高降低 | PageUp/PageDown 改选中节点 z；**段级生效，负 Z 有效** |
| 车道与分隔 | 见 6.5.1（原"断面道路"） |

### 6.5.1 车道与分隔（★ 核心，权威口径见 D12）

**定义与数据见 4.7 / 4.8。这一节只写验收。**

| 项 | 验收 |
|---|---|
| 车道预设 | 至少 5 个：单行道 / 双向单车道 / 双向 4 车道+隔离带 / 双向 6 车道 / 奇数 3 车道（2+1） |
| 应用车道 | 选中路 → 点预设 → `lanes` 落库 → 立即重绘；是一条命令，可撤销 |
| 分离路 = 两段独立道路 | `divided=true` 产出 **4 个绘制单元**（2 casing + 2 surface），**不是**一条带子加一条盖线 |
| 隔离带 | **不画任何东西**：缝是透明的，透出底图（D12 · 12.3） |
| 方向箭头 | 分离路按 `drivingSide` 给左右车行道各一个方向；非分离路看 `oneway` |
| 改左右行 | 只交换两条车行道的方向绑定，**坐标一个不动** |
| 降级 | `divided` 改回 `false`，退回一条带子 |
| 普通路不受影响 | `count=1` 的路与旧版像素一致 |
| 结构 | `spans` / `level` / `structure` 永远是**整条路**的，两条车行道一起桥/一起地面，**不允许单边** |
| 接头 | 单行道接分离路：`attach.side` 决定落到哪条车行道；偏移量 `sep/2 + 车行道宽/2` 不存盘 |

**输入设计原则**（具体布局留给实现，此处只定原则）：

1. **预设优先** —— 90% 的情况点一个卡片就够
2. **能推导的不问** —— 车道数/隔离带默认由 `category` 决定（见 `catalog.js` 的 `lanes`）
3. **暴露的参数少于数据字段** —— 用户只调「车道数 / 要不要隔离带 / 隔离带多宽」，总宽是派生的
4. **视觉反馈 = 通道上标出两条车行道的边界** —— 不提供拖拽（后期）
5. **不在主界面堆字段** —— 需要精调时再开独立面板（OFMP 的教训）

**分期**：见 D12 · 12.13（第一期 = `lanes` 数据 + 绘制规格 + 变宽分段；`attach` 的编辑工具排第二期）。

## 6.6 道路专项

> **⚠ 2026-12-03 决策 D19：整章取消，不再实现这 4 个生成器。**
>
> | 原条目 | 处置 | 替代 |
> |---|---|---|
> | 接入道 | ❌ 取消 | **钢笔吸附**（画一条短路 + 在别人的路上插共享节点保形） |
> | 渠化道 | ❌ 取消 | **区间样式改 `lanes`**（数据能力仍在，只是没有一键宏） |
> | 环岛 | ❌ 取消 | **圆模式 360°**（按住 `R`，扫角 ≥355° 自动闭合） |
> | 生成复线 | ❌ 取消 | **隔离带**（D12 已覆盖"双向"）；铁路双线先手绘两次 |
>
> 取消的代价：没有 `attach` 时，支路接到**分离路**的落点默认在中线（两条车行道之间）；
> `attach` 属 D12 第二期，不在 E 线内。

~~接入道、渠化道、环岛、生成复线。验收：预览可调，确认后可编辑。~~

## 6.7 铁路专项

| 项 | 验收 |
|---|---|
| rail | 6px，黑色描边 + 内部黑白相间（45px 段长，屏幕恒定） |
| metro | 3px，单色，无描边 |
| air | 8px，虚线（dash 12 / gap 8） |
| 生成道岔 | 两轨间生成，可设道岔号与半径 |
| 绘制站台 | 侧式 / 岛式，可设宽度与净距 |

## 6.8 变换

自由变换、移动、移动到、缩放（比例联动）、旋转、错切、水平/垂直翻转、裁剪图片。

## 6.9 样式

| 项 | 验收 |
|---|---|
| 样式库 | 样式 = {名称, id, 等级, 宽度, fill, stroke}；道路引用 styleId |
| 点击样式 | 应用到当前选择 → 取消选择 → 切钢笔 → 设为当前绘制样式 |
| 快捷键 | 1/2/3/4 切换当前样式 |
| 节点级样式 | 每节点可覆盖 fill/stroke/width，段取起点节点 |
| 图层/类别样式 | 改一层 / 批量改同类 |
| zoom 规则 | 按 zoom 区间覆盖，后者优先 |

## 6.10 数据

| 项 | 验收 |
|---|---|
| 导入素材 | PNG/JPG/WebP/SVG；**不压缩**；两点定距校准 + 放大器 |
| 底图管理 | 多图、打开/隐藏/重校准/导出原图/删除；大小/旋转/透明度 |
| 调整大小 | **必须警告比例尺失效** |
| 导出图片 | PNG/JPG，可选范围、缩放、图层、含/不含注记 |
| 导出存档 | JSON，**可重开且无损** |
| **导出线描 SVG** | 矢量、按图层分组、可在 AI/Inkscape 编辑 |
| GeoJSON | 多块 = MultiPolygon，单块 = Polygon |

## 6.11 质量

| 项 | 验收 |
|---|---|
| 地图检查 | 检出孤立节点、零长段、自交环、同层重叠；可定位 |
| 历史 | 撤销/重做 ≥100 步；**空事务不留痕**；可从任意步跳回 |
| 版本快照 | 手动命名，可恢复 |
| 自动保存 | 防抖 500ms，载入自动恢复 |

## 6.12 标注

| 项 | 验收 |
|---|---|
| 道路名称 | 锚点 = **整条路径弧长中点**；`textPath` 沿路排字；逐字角度变化 ≤22.5°；只显示 `nameCustom=true` 的路 |
| 面名称 | 候选点全在水面内 + 文字矩形四角全在面内（OFMP `area-label.js`） |
| 点名称 | 走统一碰撞布局（先放 POI，再放路名，再放面名） |
| 白描边 | 先 `stroke` 后 `fill` 两遍绘制，不是一个对象 |
| 纯净文字注记 | 独立 `texts` 实体，可旋转/对齐/字号；双击编辑 |
| 缩放门槛 | 低于阈值时只显示选中对象名称 |

> ⛔ 不要实现：可见部分中点、`minVisiblePx 20`、`1.5 屏`、`splitPx 60` 那一套（见 2.4.3）。

---

# 第 7 章 性能设计

## 7.1 指标

| 场景 | 视口内要素 | 帧率 |
|---|---|---|
| 总览（200 万节点全图） | LOD 到 ≤400 条 + 贴图 | **≥60** |
| 中间缩放 | ≤1,200 条 | **≥24** |
| 放大编辑 | ≤300 条 | ≥60 |
| 平移（缩放不变） | 同上 | ≥60 |

## 7.2 实测基准（Canvas 2D / Skia / 1920×1080）

| 道路数 | 总节点 | 每帧 | 帧率 |
|---|---|---|---|
| 2,000 | 10 万 | 54.4 ms | 18.4 |
| 5,000 | 25 万 | 136.7 ms | 7.3 |
| 10,000 | 50 万 | 423.8 ms | 2.4 |
| 40,000 | 200 万 | 1,130 ms | **0.9** |

**200 万节点全绘 = 0.9 fps，任何技术栈都救不了。必须 LOD。**

## 7.3 LOD 分级

| 级别 | 节点上限 | 生成 | 用途 |
|---|---|---|---|
| L0 | 200 万 | 原始 | 放大 |
| L1 | 50 万 | DP ≈0.5px | 中高 |
| L2 | 10 万 | DP ≈2px + 短边合并 | 中间 |
| L3 | 2 万 | DP ≈8px + 同向合并 | 缩小 |
| L4 | 4 千 | 聚簇代表线 | 总览 |

生成时机：**导入时离线生成**，存 `lod.json`，运行时只读。

## 7.4 选级判据（按屏幕密度，不是缩放比）

```js
const pxPerNode = (worldLengthKm / nodeCount) * view.scale
if (pxPerNode > 6) return 0
if (pxPerNode > 2) return 1
if (pxPerNode > 0.8) return 2
if (pxPerNode > 0.3) return 3
return 4
```

**必须加滞回**（±20%），防缩放时跳变。

## 7.5 位图金字塔

L4 仍可能压线。总览贴预渲染位图：

- 导入时为 L4 预渲染 2048×2048
- 总览 → `drawImage`，<2ms
- 数据变化 → 防抖 500ms 重建
- 缩放超阈值 → 切回矢量

## 7.6 三条铁律

1. **先裁后建**：视口外要素不进 `Scene.items`
2. **渲染循环不做排序/裁剪/样式解析**（全在 `buildScene`）
3. **平移不改几何**：预渲染 1.7× 视口，平移只改 offset

---

# 第 8 章 执行顺序

## 波次 0（必须先做，3–5 天）

```
1. neo/ 目录骨架 + package.json + vite 配置 + debug.js
2. src/l2-scene/types.js        ← 只写 JSDoc
3. src/l0-model/schema.js       ← Project 定义 + migrate()
4. tests/fixtures/*.json        ← 8 个黄金样本
```

**8 个黄金样本**（最小回归集，只验格式与基本渲染）：

| 文件 | 内容 | 验证 |
|---|---|---|
| `001-empty.json` | 空 | 边界 |
| `002-single-road.json` | 一条 3 点直线 | 最小渲染 |
| `003-crossroad.json` | 十字路口共享节点 | 路口融合 |
| `004-roundabout.json` | 环岛 + 4 接入 | 圆 + 端帽 |
| `005-bridge-over-road.json` | 桥跨地面路 | 跨层遮挡 |
| `006-dense-1k.json` | 100 × 10 节点 | 常规 |
| `007-dense-10k.json` | 1,000 × 10 | 中等 |
| `008-full-2m.json` | 200 万（生成） | 性能 |

### ★ `road-lab`：全结构验收地图（必做，优先级高于上面 8 个）

> 用户原话："我需要真正的调试，比如写个测试地图，包含所有片段的道路样式，交汇，分支，穿插，曲线，弧线的情况。
> 这样我才知道我们的结果对不对。"
>
> **路网做对了，这个工程就成功了 50%。**

**布局**：10×10 km，九宫格，每格一个主题。

```
┌──────────┬──────────┬──────────┐
│ A 直线   │ B 曲线   │ C 弧线   │
│ 宽窄/端点│ 贝塞尔S │ 圆弧/环岛│
├──────────┼──────────┼──────────┤
│ D 交汇   │ E 车道   │ F 立交   │
│ 十字T斜Y │ 5 种组合 │ 桥/隧穿插│
├──────────┼──────────┼──────────┤
│ G 分支   │ H 端点   │ I 混合   │
│ 匝道分流 │ 断头/续接│ 综合压力 │
└──────────┴──────────┴──────────┘
```

| 格 | 内容 | 断言（自动） |
|---|---|---|
| **A 直线** | 3 条直线，宽 4/8/16m | `DrawItem`=6；casing 宽 = `w+2×edge`；端帽 round |
| **B 曲线** | S 形贝塞尔（4 节点双手柄） | 采样点与解析解误差 <1e-6；简化后最大偏差 ≤ 阈值 |
| **C 弧线** | 半圆弧 + 环岛（整圆+4 接入） | ~~半径误差 <1e-6~~ **⚠ D3：改判「贝塞尔拟合误差 ≤ 0.3 m」**；环岛与 4 条接入**共享同一节点** |
| **D 交汇** | 十字 / T 型 / 45° 斜交 / Y 型 | 每种共享节点数=1；进入内部端 `cap=butt`；无双重描边 |
| **E 车道** | 单行道 / 双向单车道 / 双向 4 车道+隔离带 / 双向 6 车道 / **奇数 3 车道（2+1）** | `total = count×w + sep`；偶数车道 `cwL = cwR`、奇数 `cwL − cwR = w`；`delta = (cwR−cwL)/2`；分离路 = **4 个绘制单元** |
| **F 立交** | 桥跨地面（z=+5）/ 隧道穿地面（z=−5） | 重叠区挖空；**桥下无露边**；跨层 casing 不外溢 |
| **G 分支** | 匝道 30° 分出 / 并入 | 分流点共享节点；匝道起点 `cap=butt`；**无圆头凸起** |
| **H 端点** | 断头 / 两条端点相接 / 闭合环路 | 断头 round；相接合并成一条；闭合首尾同点 |
| **I 混合** | 一条路穿 4 条路，z 从 0 升到 8；全图 200 条 | 4 个缩放级别（0.5%/5%/20%/100%）都正确；60fps |

**三类断言**：

```js
// ① 结构断言（数据）
assert(scene.items.filter(i => i.key.startsWith('casing:road_5')).length === 2)  // 分离路两条车行道
assert(sharedNodeCount(project, ['road_1','road_2']) === 1)

// ② 几何断言（不变量）—— 决策 D12
assert(section.total === section.count * width + (divided ? separator : 0))
assert(Math.abs(section.delta - (section.cwR - section.cwL) / 2) < 1e-12)   // 奇数车道才偏离中线
assert(Math.abs(L.offset) + section.sep / 2 + L.width / 2 === 0)            // 内沿贴住隔离带

// ③ 视觉断言（像素回归，只在改渲染时跑）
assert(pixelDiff(render(project), golden['D-cross']) < 0.1%)
```

**生成方式：不要手画**，写 `tools/make-road-lab.mjs`：

```js
export function buildRoadLab() {
  return {
    version: 3,
    extent: { width: 10, height: 10 },
    roads: [...zoneA(), ...zoneB(), ...zoneC(), ...zoneD(), ...zoneE(),
            ...zoneF(), ...zoneG(), ...zoneH(), ...zoneI()],
  }
}
```

- 参数化，迭代时可重生成
- 断言与生成同文件，不会脱节
- 可生成**压力版**（I 区 ×50 → 1 万条路）

**判定"对不对"的三层**：

| 层 | 判据 | 谁看 |
|---|---|---|
| 数据 | 结构断言全绿 | 自动 |
| 几何 | 不变量断言全绿 | 自动 |
| **视觉** | 每个缩放级别截图，人工过 | **你** |

第三层不能省。数据全对但看起来怪，说明模型缺了东西——比如"车道数对但路口看起来还是断的"。

## 波次 1（五条线并行）

| 线 | 模块 | 开工条件 |
|---|---|---|
| A 算法 | `l0-geom/*` | 无依赖 |
| B 数据 | `l0-model/ids` / `l0-spatial` / `l0-history` | 只要 schema |
| C 派生 | `l1-*` | 只要 types |
| D 后端 | `l3-backend/*` | 只要 types（假 Scene） |
| E 交互 | `l4-hit` / `l4-tools` / `l5-commands` | 只要 types（假 Scene） |

## 波次 2（合流）

`l2-scene/build` 实装 → 接 C → `cull` → `sort` → `decorate` → 接 D 跑通 001–005 → 接 E 可用。

## 波次 3（功能填充）

按第 6 章顺序：结构 → 道路专项 → 铁路专项 → 标注 → 质量。

## 波次 4（打磨）

性能、位图金字塔、SVG 导出、UI 完善。

---

# 第 9 章 工作协议

## 9.1 每次只做一个模块

- 一个模块 = 一个目录或文件
- 完成 = 代码 + 单元测试 + 验收记录（规则 1）+ `docs/PROGRESS.md` 一行

## 9.2 完成清单

- [ ] 独立单元测试，全绿
- [ ] 单文件 ≤600 行（工具 ≤400）
- [ ] 只 import 下层
- [ ] 只通过 `Scene`/`Project`/`Command` 通信
- [ ] 有调试输出（规则 4）
- [ ] 有改动报告（规则 1）

## 9.3 不确定时

1. **看 `plan.md`**（功能语义权威）
2. **看 OFMP**（渲染实现参考）
3. **看第 6 章**（验收标准）
4. 还不行，**停下来问，不要猜**

## 9.4 禁止的顺手优化

- 不提前抽象（等第二个用例）
- 不加没要求的配置项
- 不为"以后可能用到"预留接口
- 不在没测试时改已通过的模块

---

# 第 10 章 已知的坑（从旧工程 12 个 bug 提炼）

| # | 坑 | 症状 | 预防 |
|---|---|---|---|
| 1 | LOD 用固定缩放比 | 地图窄于 96 km 时总览永不简化 | `pxPerNode` 判据 |
| 2 | 先创建后隐藏 | 视口外创建成本已付 | `buildScene` 先裁后建 |
| 3 | 巨型工具类 | `SelectTool` 3,070 行，3 个 bug 无法定位 | 一工具一文件 ≤400 行 |
| 4 | UI 接线遗漏 | 改样式后卡片不刷新 | 面板只读 state |
| 5 | 命中优先级错 | 框选被陆地区域吞掉 | 先判拖拽阈值，再判命中 |
| 6 | 多选变替换 | Shift+点 替换 | 选择状态机独立模块 |
| 7 | 圆头端帽 | 匝道起点凸起 | `l1-derive/caps` |
| 8 | 描边靠宽度差无钳制 | 缩到 0.5% 描边 0.2px 消失 | edge 钳制 |
| 9 | 跨层靠排序压盖 | 桥下露边 | 重叠区求交 |
| 10 | 贝塞尔手柄反向 | 合并后 S 形 | 绕向比较交换 in/out |
| 11 | 洞不是一等环 | 洞不可选、拖动不跟随 | `{ringIndex, holeIndexOf}` 环地址 |
| 12 | 测试断言返回值不测界面 | 213 测试全绿仍有 P0 | 每个功能测「操作后数据/界面」 |

**额外三条**（来自 plan.md 的踩坑记录）：

| # | 坑 | 来源 |
|---|---|---|
| 13 | `polygon-clipping` 是 CJS，**必须默认导入**，具名导入拿到 `undefined` | `plan.md:651` |
| 14 | 未 import 就调用 → 整个 `initToolbar` 抛错 → **所有卡片点不动、无报错** | `plan.md:655-660` |
| 15 | `setMap` 清零 id 计数器 → 重复 id → `getRoad(id)` 恒返回第一条 | `plan.md:484-488` |
| 16 | **补偿式设计**：引桥延伸、可见中点、POI 四对象——都是在补偿"缺 mask / 文字不沿路排 / 缺 paint-order" | 见 2.4.2–2.4.4。**遇到"为了让 X 不露出而加 Y"时，先找 X 的根因** |

---

# 第 11 章 验收

## 11.1 功能

第 6 章 + 2.4 章逐项在 `docs/ACCEPTANCE.md` 打勾，附截图或测试名。

## 11.2 性能

| 场景 | 门槛 |
|---|---|
| 200 万节点总览 | ≥60 fps |
| 10 万节点中间缩放 | ≥24 fps |
| 1,500 路放大 | ≥60 fps |
| 缩放重建 | ≤16 ms |
| 命中查询（10 万要素） | ≤1 ms |
| 10 万节点存档载入 | ≤2 s |

## 11.3 数据

- 旧工程 `cities-map.json` 无损载入并渲染
- 导出 JSON 再载入，逐字段一致
- 导出 SVG 在 Inkscape 打开，图层结构正确

## 11.4 代码

- 无单文件 >600 行
- 无跨层 import（脚本检查）
- 覆盖率：`l0-*` ≥90%，`l1-*` ≥80%
- `npm run build` 无警告

---

# 附录 A 第一批要写的 5 个文件

```
1. neo/src/l2-scene/types.js     ← 纯 JSDoc，冻结契约
2. neo/tests/fixtures/001..008.json ← 黄金样本
3. neo/src/l0-model/schema.js    ← Project + migrate()
4. neo/src/l0-geom/vector.js     ← 150 行，立刻可测
5. neo/src/l3-backend/canvas.js  ← 吃假 Scene，画出第一张图
```

**第 5 个写完就有一个能看的系统**，之后全是往里填，不是叠塔。

# 附录 B 关键数字

| 事实 | 数值 |
|---|---|
| 旧工程 | 57 文件 / 18,152 行 |
| OFMP | 386 文件 / 93,995 行 |
| fabric 10 万节点 | 12,126 ms / 2,849 MB / 204,542 对象 |
| Canvas 直绘 10 万节点 | 54 ms |
| Canvas 200 万节点 | 1,130 ms（0.9 fps） |
| Canvas 24fps 上限 | ≈1,200 路 |
| 世界单位 | 1 单位 = 1 km |
| 100% 缩放 | 1000 px/km |
| 节点精度 | 1e-6 km = 1 mm |
| 路名字号 | 17 px |
| 路名显示门槛 | 可见 <20 px 不显示；<5% 缩放只显示选中 |
| 节点命中半径 | 6 px（移动端 10 px） |
| 吸附阈值 | 12 px |

# 附录 C 术语

| 术语 | 含义 |
|---|---|
| `Project` | 完整地图数据（存档格式） |
| `Scene` | 一次渲染的完整输入（已裁剪、已排序、已解析样式） |
| `DrawItem` | `Scene` 里的一个绘制单元 |
| `LOD` | 细节层级，0 最精细、4 最简 |
| `casing` | 描边层 |
| `surface` | 路面层 |
| `carriageway` | 车行道：分离路里的一条（左或右），**渲染时是一段独立道路** |
| `stride 7` | 节点数组每 7 个数一个节点 |
| 环地址 | `{ringIndex, holeIndexOf}`，定位主块/副块/洞 |
| zoneRank | 区域同 z 时的稳定排序序号 |
