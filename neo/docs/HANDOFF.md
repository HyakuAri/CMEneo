# 交接入口（新对话从这里开始）

> 一句话启动：**「读 neo/docs/HANDOFF.md，做 C 线」**
>
> **文档纪律**（详见 `neo-开工交接文档.md` 开头）：已解答的删掉，交接文档只留最新状态，决策只留结论、改动只留一份最终报告。

## 现在在哪

波次 0 完成；**波次 1 的 A 线 6/6、B 线 6/6 完成**（2026-12-01），`l0-*` 合计 **14/14 全齐**。
**C 线 3/10 完成**（2026-12-02）：决策 **D12** 落地 —— 车道模型 + 绘制规格 + D4 宽度。

- `l0-geom` 7 个：vector / view / bezier / polyline / simplify / polygon / offset（+ `polyline.offsetPolyline`）
- `l0-model` 4 个：schema（+normalize/elements）、nodes、ids、catalog
- `l0-spatial` 2 个：index（rbush）、grid；`l0-history` 1 个：snapshot
- `l1-profile/lanes.js` + `section.js`、`l1-style/width.js`（C 线前 3 项）
- **测试：410 passed / 23 files**；`road-lab` 37 条断言 32 PASS / 0 FAIL / 5 PENDING；`vite build` 18 modules / 36.46 kB、无警告

**⚠ D12 改变了道路模型，读代码前先看 `决策记录.md` 的 D12**：
一条路 = 中线 + `lanes{count, divided, separator}` + `style.width`（**单车道宽**，不是总宽）。
分离路渲染成**两段各自独立的道路**（2 casing + 2 surface），中间那道缝**透明**；
`profile` / `Band` 已从数据格式删除。出图见 `docs/changes/images/d12-lane-model.png`。

**下一步：C 线剩余 7 项**（PROGRESS 里带 `- [ ]` 的）：
`l1-lod/levels.js` → `pick.js` → `l1-derive/caps.js` + `overlap.js` → `l1-style/resolve.js` → `l1-layout/text.js` + `road-label.js`。

## 五条线各管什么（范围以 `PROGRESS.md` 为准）

| 线 | 目录 | 管什么 | 状态 |
|---|---|---|---|
| A 算法 | `l0-geom/` | 坐标 / 相机 / 贝塞尔 / 折线 / 简化 / 面布尔 / 偏移 | ✅ 7/7 |
| B 数据 | `l0-model/` `l0-spatial/` `l0-history/` | 节点增删反转（spans 跟随）/ id / 类别目录 / 空间索引 / 撤销快照 | ✅ 6/6 |
| C 派生 | `l1-*` | 从 `Project` 算绘制数据：LOD / 车道 / 端帽 / 重叠 / 样式 / 宽度 / 文字 | 🔄 3/10 |
| D 后端 | `l3-backend/svg` `bitmap` | 线描 SVG / 位图金字塔 | ⬜ |
| E 交互 | `l4-hit` `l4-tools` `l5-commands` `l5-store` `l6-ui` | 命中 / 工具 / 命令 / 状态 / 界面（**D7：不提前**） | ⬜ |

## 开工前必读（按顺序，别跳）

1. `neo/docs/PROGRESS.md` —— 进度 + 每批实测数字（**范围以它为准**）
2. `neo/docs/决策记录.md` —— D1–D11，只追加、不改旧条（D7 否掉 / D9 暂缓 / D10 = 审计 B1–B6 / D11 修正 D5 插入边界）
3. `neo/docs/审计-计划漏洞清单.md` —— **只剩 4 条未决**（C1 / C2 / C3 / C4）
4. `neo/src/l2-scene/types.js` —— 契约，**不许改**
5. `neo/src/l0-geom/vector.js`、`l0-model/nodes.js` —— 风格样板（文件头写「为什么手写 / 与库的边界 / 可观测数据」）

## 严禁

- 不动 `l0-geom/vector.js`、`main.js`、`l2-scene/types.js` 的**既有条目**（新增/改契约要走 D12 这类决策）
- 不碰 `_已废弃/`、`_ref/`
- 只 import 同目录或更底层（`l0-*` 不许引上层）
- 单文件 ≤600 行
- 不引新依赖（白名单：`polygon-clipping` / `simplify-js` / `clipper-lib` / `rbush` / `fflate`；前四个已装）
- **改源文件不要用 PowerShell 的 `Get-Content | Set-Content`**（PS 5.1 会按 GBK 读、写 BOM，中文全成乱码）

## 硬件与数据

```bash
cd neo
npm install --cache .npm-cache --ignore-scripts    # 沙箱环境需要这两个参数
npm test                                            # 当前应 410 passed
npm run lab                                         # 生成 road-lab（gitignore 里，换机器要跑）
npm run build                                       # 当前 18 modules / 36.46 kB、无警告
```

> 测试配置在独立的 `vitest.config.js`（`pool: threads` + `preserveSymlinks`）。
> 原因是本机 `vitest` 默认配置会 `spawn EPERM`，详见 `changes/2026-12-02-决策D12-车道模型落地.md` 的坑 4。
> **不要**把这些塞进 `vite.config.js`（那份只管打包）。

## 验收

- `npm test` 全绿（当前 410 项）
- `node tools/make-road-lab.mjs` 仍 0 FAIL（当前 32 PASS / 5 PENDING）
- 单文件 ≤600 行；文件头写清「为什么手写 / 与库的边界 / 规则 4 的可观测数据」

**每批做完的收尾**：
1. `PROGRESS.md` 打 `[x]` + **实际完成日期**（不是预期日期）
2. `docs/changes/` 写一份最终报告（改了什么 / 为什么 / 怎么验证 / 实测数字）；**同一主题合并成一份**
3. 更新本文件「现在在哪」；**已解答的旧内容删掉，不留历史**

## 拿不准就停

- 要改 `types.js` 或 `决策记录.md` 的旧条目
- 要引新依赖、要碰当前批次以外的文件（**包括 `tools/*`**）
- 同一个问题改了 3 次还是不对（第 0 章规则 3）
