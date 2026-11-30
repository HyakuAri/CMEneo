import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // 既有冒烟测试经 tests/smoke.suite.mjs 包装纳入；新增单元测试放 tests/unit/
    include: ['tests/**/*.test.js', 'tests/smoke.suite.mjs'],
    environment: 'node',
    testTimeout: 30000,
    // 冒烟测试内部自带 DOM/全局桩，按文件隔离避免互相污染
    isolate: true,
  },
})
