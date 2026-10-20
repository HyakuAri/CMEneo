/**
 * 既有冒烟测试的 Vitest 包装（第 17 步）
 *
 * tests/smoke.mjs 保持 node:assert 原样（npm run test:smoke 仍可单独运行）；
 * 此处把整个文件包进一个 test()，让 vitest 将其纳入统一报告——
 * smoke.mjs 顶层 assert 抛错即本测试失败，末尾打印 'smoke: ALL PASS'。
 */
import { test } from 'vitest'

test('smoke：既有 1892 行冒烟回归（node:assert 全量）', async () => {
  await import('./smoke.mjs')
})
