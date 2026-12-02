# 交接入口（新对话从这里开始）

> 一句话启动：**「读 neo/docs/HANDOFF.md，做 C 线」**
>
> **文档纪律**（详见 `neo-开工交接文档.md` 开头）：已解答的删掉，交接文档只留最新状态，决策只留结论、改动只留一份最终报告。

## 现在在哪

波次 0 完成；**波次 1 的 A 线 6/6、B 线 6/6 完成**（2026-12-01）。`l0-*` 合计 **14/14 全齐**。

- `l0-geom` 7 个：vector / view / bezier / polyline / simplify / polygon / offset
- `l0-model` 4 个：schema（+normalize/elements）、nodes、ids、catalog
- `l0-spatial` 2 个：index（rbush）、grid（均匀网格）；`l0-history` 1 个：snapshot
- **测试：325 passed / 19 files**；`road-lab` 27 PASS / 0 FAIL / 7 PENDING；`vite build` 18 modules / 30.03 kB、无警告

**下一步：波次 1 · C 线**（`l1-*`，PROGRESS 里 10 项）：
`l1-lod/levels.js`（`pxPerNode` 判据 + ±20% 滞回，坑 1）→ `l1-lod/pick.js` → `l1-profile/profile.js` +
`section.js`（band 展开按 D2：1/1/2/4）→ `l1-derive/caps.js` + `overlap.js` → `l1-style/resolve.js` +
`width.js`（D4 曲线）→ `l1-layout/text.js` + `road-label.js`。
C 线只要 `types` + A 线（展平/简化/弧长）；`l1-lod` 的容差按 D8·G3 换算（`0.3 px / scale`）。

## 五条线各管什么（范围以 `PROGRESS.md` 为准）

| 线 | 目录 | 管什么 | 状态 |
|---|---|---|---|
| A 算法 | `l0-geom/` | 坐标 / 相机 / 贝塞尔 / 折线 / 简化 / 面布尔 / 偏移 | ✅ 7/7 |
| B 数据 | `l0-model/` `l0-spatial/` `l0-history/` | 节点增删反转（spans 跟随）/ id / 类别目录 / 空间索引 / 撤销快照 | ✅ 6/6 |
| C 派生 | `l1-*` | 从 `Project` 算绘制数据：LOD / 断面 / 端帽 / 重叠 / 样式 / 宽度 / 文字 | ⬜ 下一步 |
| D 后端 | `l3-backend/svg` `bitmap` | 线描 SVG / 位图金字塔 | ⬜ |
| E 交互 | `l4-hit` `l4-tools` `l5-commands` `l5-store` `l6-ui` | 命中 / 工具 / 命令 / 状态 / 界面（**D7：不提前**） | ⬜ |

## 开工前必读（按顺序，别跳）

1. `neo/docs/PROGRESS.md` —— 进度 + 每批实测数字（**范围以它为准**）
2. `neo/docs/决策记录.md` —— D1–D11，只追加、不改旧条（D7 否掉 / D9 暂缓 / D10 = 审计 B1–B6 / D11 修正 D5 插入边界）
3. `neo/docs/审计-计划漏洞清单.md` —— **只剩 4 条未决**（C1 / C2 / C3 / C4）
4. `neo/src/l2-scene/types.js` —— 契约，**不许改**
5. `neo/src/l0-geom/vector.js`、`l0-model/nodes.js` —— 风格样板（文件头写「为什么手写 / 与库的边界 / 可观测数据」）

## 严禁

- 不动 `l0-geom/vector.js`、`l2-scene/types.js`、`main.js`、`tools/*`
- 不碰 `_已废弃/`、`_ref/`
- 只 import 同目录或更底层（`l0-*` 不许引上层）
- 单文件 ≤600 行
- 不引新依赖（白名单：`polygon-clipping` / `simplify-js` / `clipper-lib` / `rbush` / `fflate`；前四个已装）

## 硬件与数据

```bash
cd neo
npm install --cache .npm-cache --ignore-scripts    # 沙箱环境需要这两个参数
npm test                                            # 当前应 325 passed
npm run lab                                         # 生成 road-lab（gitignore 里，换机器要跑）
```

## 验收

- `npm test` 全绿（当前 325 项）
- `node tools/make-road-lab.mjs` 仍 0 FAIL（当前 27 PASS / 7 PENDING）
- 单文件 ≤600 行；文件头写清「为什么手写 / 与库的边界 / 规则 4 的可观测数据」

**每批做完的收尾**：
1. `PROGRESS.md` 打 `[x]` + **实际完成日期**（不是预期日期）
2. `docs/changes/` 写一份最终报告（改了什么 / 为什么 / 怎么验证 / 实测数字）；**同一主题合并成一份**
3. 更新本文件「现在在哪」；**已解答的旧内容删掉，不留历史**

## 拿不准就停

- 要改 `types.js` 或 `决策记录.md` 的旧条目
- 要引新依赖、要碰当前批次以外的文件（**包括 `tools/*`**）
- 同一个问题改了 3 次还是不对（第 0 章规则 3）
