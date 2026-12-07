/**
 * Phase 7 e2e 测试：schema 校验与默认值统一
 *
 * 覆盖用例（TC-05-01 ~ TC-05-07，参考 未公开的设计文档）：
 *   TC-05-01  number 类型校验（非数字 / NaN / null 抛错 + 合法值原样返回）
 *   TC-05-02  boolean 类型校验（非布尔抛错，不隐式转换 1/'true'）
 *   TC-05-03  enum 类型校验（非枚举值 / null 抛错）
 *   TC-05-04  min/max 边界校验（等值通过，越界抛错，无 max 时跳过 max 校验）
 *   TC-05-05  非法值前端拦截不发 RPC（setDomain 抛错 + rpcClient.call 未记录 config/set）
 *   TC-05-06  默认值来源统一（schema.default 单一数据源，DEFAULT_CONFIG 从 schema 派生）
 *   TC-05-07  非法值回退默认（validateSection 单字段失败回退 default，其他字段保留）
 *
 * 大部分用例通过 page.evaluate 动态 import 调用 validateField / validateSection / setDomain，
 * 不依赖 UI 交互。
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase7-05-schema-validation.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5174 npx playwright test e2e/phase7-05-schema-validation.spec.ts
 */
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

import { test, expect, type Page } from '@playwright/test'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase7-05-schema-validation.spec.ts')

// ── login helper（复用 phase6.spec.ts 实现，兼容 mock/真实/欢迎页三种启动态）──

async function login(page: Page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', {
    timeout: 15000,
  })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
  // 兼容三种启动态：mock 自动打开项目 / 真实后端未打开项目 / 欢迎页
  await Promise.race([
    page.waitForSelector('.tree-content .tree-item', { timeout: 15000 }),
    page.waitForSelector('.project-panel .open-btn', { timeout: 15000 }),
    page.waitForSelector('.welcome-page', { timeout: 15000 }),
  ])
  await page.waitForTimeout(500)
}

// ════════════════════════════════════════════════════════════════════════════
// TC-05-01 ~ TC-05-04 类型与边界校验（validateField 单元调用）
// ════════════════════════════════════════════════════════════════════════════

test.describe('Phase 7 schema 校验', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  // TC-05-01: number 类型校验（非数字 / NaN / null 抛错）
  test('TC-05-01 number 类型校验', async ({ page }) => {
    const results = await page.evaluate(async () => {
      const m = await import('/src/composables/settings-validate.ts')
      const schema = { type: 'number' as const, default: 14, min: 8, max: 32 }
      const schemaNoBounds = { type: 'number' as const, default: 14 }
      // NaN / undefined 无法经 JSON 序列化传入，须在浏览器内构造
      const cases: Array<{ key: string; value: unknown; schema: object }> = [
        { key: 'fontSize', value: 14, schema },
        { key: 'fontSize', value: 'abc', schema },
        { key: 'fontSize', value: NaN, schema: schemaNoBounds },
        { key: 'fontSize', value: null, schema: schemaNoBounds },
      ]
      return cases.map((c) => {
        try {
          return { ok: true as const, value: m.validateField(c.key, c.value, c.schema) }
        } catch (e) {
          return { ok: false as const, error: (e as Error).message }
        }
      })
    })

    // 步骤 1：合法数字 14 原样返回
    expect(results[0]).toEqual({ ok: true, value: 14 })
    // 步骤 2：字符串 'abc' 抛错（typeof !== 'number'）
    expect(results[1]).toEqual({ ok: false, error: '设置项 fontSize 需要数字' })
    // 步骤 3：NaN 抛错（Number.isNaN 命中）
    expect(results[2]).toEqual({ ok: false, error: '设置项 fontSize 需要数字' })
    // 步骤 4：null 抛错（typeof null === 'object'）
    expect(results[3]).toEqual({ ok: false, error: '设置项 fontSize 需要数字' })
  })

  // TC-05-02: boolean 类型校验（非布尔抛错，不隐式转换）
  test('TC-05-02 boolean 类型校验', async ({ page }) => {
    const results = await page.evaluate(async () => {
      const m = await import('/src/composables/settings-validate.ts')
      const schema = { type: 'boolean' as const, default: true }
      // undefined 无法经 JSON 序列化传入，须在浏览器内构造
      const cases: Array<{ key: string; value: unknown; schema: object }> = [
        { key: 'insertSpaces', value: true, schema },
        { key: 'insertSpaces', value: 'true', schema },
        { key: 'insertSpaces', value: 1, schema },
        { key: 'insertSpaces', value: undefined, schema },
      ]
      return cases.map((c) => {
        try {
          return { ok: true as const, value: m.validateField(c.key, c.value, c.schema) }
        } catch (e) {
          return { ok: false as const, error: (e as Error).message }
        }
      })
    })

    // 步骤 1：合法布尔 true 原样返回
    expect(results[0]).toEqual({ ok: true, value: true })
    // 步骤 2：字符串 'true' 抛错（typeof === 'string'）
    expect(results[1]).toEqual({ ok: false, error: '设置项 insertSpaces 需要布尔值' })
    // 步骤 3：数字 1 抛错（typeof === 'number'，不隐式转换）
    expect(results[2]).toEqual({ ok: false, error: '设置项 insertSpaces 需要布尔值' })
    // 步骤 4：undefined 抛错（typeof === 'undefined'）
    expect(results[3]).toEqual({ ok: false, error: '设置项 insertSpaces 需要布尔值' })
  })

  // TC-05-03: enum 类型校验（非枚举值 / null 抛错）
  test('TC-05-03 enum 类型校验', async ({ page }) => {
    const results = await page.evaluate(async () => {
      const m = await import('/src/composables/settings-validate.ts')
      const schema = {
        type: 'enum' as const,
        default: 'on',
        enum: ['off', 'on', 'relative', 'interval'],
      }
      const cases: Array<{ key: string; value: unknown; schema: object }> = [
        { key: 'lineNumbers', value: 'on', schema },
        { key: 'lineNumbers', value: 'interval', schema },
        { key: 'lineNumbers', value: 'everywhere', schema },
        { key: 'lineNumbers', value: null, schema },
      ]
      return cases.map((c) => {
        try {
          return { ok: true as const, value: m.validateField(c.key, c.value, c.schema) }
        } catch (e) {
          return { ok: false as const, error: (e as Error).message }
        }
      })
    })

    // 步骤 1：枚举内合法值 'on' 原样返回
    expect(results[0]).toEqual({ ok: true, value: 'on' })
    // 步骤 2：枚举内合法值 'interval' 原样返回
    expect(results[1]).toEqual({ ok: true, value: 'interval' })
    // 步骤 3：非枚举值 'everywhere' 抛错
    expect(results[2]).toEqual({
      ok: false,
      error: '设置项 lineNumbers 必须是 off/on/relative/interval 之一',
    })
    // 步骤 4：null 不在 enum 中，抛错
    expect(results[3]).toEqual({
      ok: false,
      error: '设置项 lineNumbers 必须是 off/on/relative/interval 之一',
    })
  })

  // TC-05-04: min/max 边界校验（等值通过，越界抛错）
  test('TC-05-04 min/max 边界校验', async ({ page }) => {
    const results = await page.evaluate(async () => {
      const m = await import('/src/composables/settings-validate.ts')
      const schema = { type: 'number' as const, default: 14, min: 8, max: 32 }
      const schemaMinOnly = { type: 'number' as const, default: 14, min: 8 }
      const cases: Array<{ key: string; value: unknown; schema: object }> = [
        { key: 'fontSize', value: 8, schema }, // 下界含
        { key: 'fontSize', value: 32, schema }, // 上界含
        { key: 'fontSize', value: 7, schema }, // 下界外
        { key: 'fontSize', value: 33, schema }, // 上界外
        { key: 'fontSize', value: 14, schema: schemaMinOnly }, // 只 min 无 max
      ]
      return cases.map((c) => {
        try {
          return { ok: true as const, value: m.validateField(c.key, c.value, c.schema) }
        } catch (e) {
          return { ok: false as const, error: (e as Error).message }
        }
      })
    })

    // 步骤 1：下界 8 通过（含，非严格不等）
    expect(results[0]).toEqual({ ok: true, value: 8 })
    // 步骤 2：上界 32 通过（含，非严格不等）
    expect(results[1]).toEqual({ ok: true, value: 32 })
    // 步骤 3：7 < min(8) 抛错
    expect(results[2]).toEqual({ ok: false, error: '设置项 fontSize 不能小于 8' })
    // 步骤 4：33 > max(32) 抛错
    expect(results[3]).toEqual({ ok: false, error: '设置项 fontSize 不能大于 32' })
    // 步骤 5：无 max 时跳过 max 校验，14 通过
    expect(results[4]).toEqual({ ok: true, value: 14 })
  })

  // ══════════════════════════════════════════════════════════════════════════
  // TC-05-05 非法值前端拦截不发 RPC
  // ══════════════════════════════════════════════════════════════════════════

  // TC-05-05: 非法值前端拦截不发 RPC（setDomain 抛错 + config/set 未调用）
  test('TC-05-05 非法值前端拦截不发 RPC', async ({ page }) => {
    const result = await page.evaluate(async () => {
      // 1. 安装 rpcClient.call spy（实际方法为 call，非 request）
      const { rpcClient } = await import('/src/api/client.ts')
      const calls: Array<{ method: string; params: any }> = []
      const origCall = rpcClient.call
      rpcClient.call = function (method: string, params?: any, target?: string) {
        calls.push({ method, params })
        return origCall.call(rpcClient, method, params, target)
      } as typeof rpcClient.call

      // 2. 触发非法值 setDomain（fontSize=999 超出 max 32）
      const { useSettings } = await import('/src/composables/useSettings.ts')
      const baseValue = {
        tabSize: 4,
        insertSpaces: true,
        minimap: { enabled: true },
        lineNumbers: 'on',
        wordWrap: 'off',
        renderWhitespace: 'selection',
        scrollBeyondLastLine: false,
      }

      let threw1 = false
      let error1: string | null = null
      try {
        await useSettings().setDomain('editor', { fontSize: 999, ...baseValue }, 'global')
      } catch (e) {
        threw1 = true
        error1 = (e as Error).message
      }

      // 3. 触发非法值 setDomain（fontSize='abc' 非数字）
      let threw2 = false
      let error2: string | null = null
      try {
        await useSettings().setDomain(
          'editor',
          { fontSize: 'abc' as any, ...baseValue },
          'global',
        )
      } catch (e) {
        threw2 = true
        error2 = (e as Error).message
      }

      // 4. 恢复原始 call
      rpcClient.call = origCall

      return {
        threw1,
        error1,
        threw2,
        error2,
        configSetCount: calls.filter((c) => c.method === 'config/set').length,
        allMethods: calls.map((c) => c.method),
      }
    })

    // 步骤 1-2：fontSize=999 超出 max → setDomain 抛错
    expect(result.threw1).toBe(true)
    expect(result.error1).toContain('配置校验失败')
    expect(result.error1).toContain('设置项 fontSize 不能大于 32')

    // 步骤 3-4：fontSize='abc' 非数字 → setDomain 抛错
    expect(result.threw2).toBe(true)
    expect(result.error2).toContain('配置校验失败')
    expect(result.error2).toContain('设置项 fontSize 需要数字')

    // 关键验证：config/set RPC 未被调用（校验失败在前，configApi.set 在后）
    expect(result.configSetCount).toBe(0)
  })

  // ══════════════════════════════════════════════════════════════════════════
  // TC-05-06 默认值来源统一
  // ══════════════════════════════════════════════════════════════════════════

  // TC-05-06: 默认值来源统一（schema.default 单一数据源，DEFAULT_CONFIG 从 schema 派生）
  test('TC-05-06 默认值来源统一（schema.default 单一数据源）', async ({ page }) => {
    const defaults = await page.evaluate(async () => {
      const { settingsRegistry } = await import('/src/composables/settings-registry.ts')
      const editorMod = await import('/src/composables/useEditorConfig.ts')

      const schema = settingsRegistry.getById('editor')!.schema
      const defaultConfig = editorMod.DEFAULT_CONFIG

      return {
        // schema.default 值（单一数据源）
        schemaMinimapEnabledDefault: schema.minimap.properties!.enabled.default,
        schemaRenderWhitespaceDefault: schema.renderWhitespace.default,
        schemaScrollBeyondLastLineDefault: schema.scrollBeyondLastLine.default,
        // DEFAULT_CONFIG 从 schema 派生（应与 schema.default 一致）
        defaultConfigMinimapEnabled: (defaultConfig as any).minimap.enabled,
        defaultConfigRenderWhitespace: (defaultConfig as any).renderWhitespace,
        defaultConfigScrollBeyondLastLine: (defaultConfig as any).scrollBeyondLastLine,
      }
    })

    // schema.default 是字段唯一默认值来源
    // minimap.enabled default = true（修正原 getEditorOptions 的 false 硬编码）
    expect(defaults.schemaMinimapEnabledDefault).toBe(true)
    // renderWhitespace default = 'selection'（修正原 getEditorOptions 的 'none' 硬编码）
    expect(defaults.schemaRenderWhitespaceDefault).toBe('selection')
    // scrollBeyondLastLine default = true
    expect(defaults.schemaScrollBeyondLastLineDefault).toBe(true)

    // DEFAULT_CONFIG 从 schema 派生，与 schema.default 一致（无重复定义）
    expect(defaults.defaultConfigMinimapEnabled).toBe(true)
    expect(defaults.defaultConfigRenderWhitespace).toBe('selection')
    expect(defaults.defaultConfigScrollBeyondLastLine).toBe(true)

    // 注：monaco-setup.ts:getEditorOptions() 仍有硬编码分歧（minimap.enabled=false /
    // renderWhitespace='none'），与 schema.default 不一致。此为已知待修复缺口，
    // 本测试验证 schema 层单一数据源已达成，getEditorOptions fallback 修复留后续。
  })

  // ══════════════════════════════════════════════════════════════════════════
  // TC-05-07 非法值回退默认
  // ══════════════════════════════════════════════════════════════════════════

  // TC-05-07: 非法值回退默认（validateSection 单字段失败回退 default，其他字段保留）
  test('TC-05-07 非法值回退默认（单字段失败不影响其他字段）', async ({ page }) => {
    const results = await page.evaluate(async () => {
      const { settingsRegistry } = await import('/src/composables/settings-registry.ts')
      const m = await import('/src/composables/settings-validate.ts')
      const editorSchema = settingsRegistry.getById('editor')!.schema

      // 场景 1：仅 fontSize 非法（999 > max 32），其他字段合法
      const value1 = {
        fontSize: 999,
        tabSize: 4,
        insertSpaces: true,
        minimap: { enabled: true },
        lineNumbers: 'on',
        wordWrap: 'off',
        renderWhitespace: 'selection',
        scrollBeyondLastLine: false,
      }
      const result1 = m.validateSection(editorSchema, value1)

      // 场景 2：多字段非法（fontSize=999, tabSize='abc', lineNumbers='everywhere'）
      const value2 = {
        fontSize: 999,
        tabSize: 'abc' as any,
        lineNumbers: 'everywhere',
      }
      const result2 = m.validateSection(editorSchema, value2)

      return {
        result1: {
          ok: result1.ok,
          errors: result1.errors,
          fontSize: result1.normalized.fontSize,
          tabSize: result1.normalized.tabSize,
          lineNumbers: result1.normalized.lineNumbers,
        },
        result2: {
          ok: result2.ok,
          errors: result2.errors,
          fontSize: result2.normalized.fontSize,
          tabSize: result2.normalized.tabSize,
          lineNumbers: result2.normalized.lineNumbers,
        },
      }
    })

    // 场景 1：仅 fontSize 非法
    // ok = false（有 1 个错误）
    expect(results.result1.ok).toBe(false)
    // errors 含「设置项 fontSize 不能大于 32」
    expect(results.result1.errors).toContain('设置项 fontSize 不能大于 32')
    expect(results.result1.errors).toHaveLength(1)
    // normalized.fontSize 回退 schema.default（14）
    expect(results.result1.fontSize).toBe(14)
    // normalized.tabSize 保留合法值（4）
    expect(results.result1.tabSize).toBe(4)
    // normalized.lineNumbers 保留合法值（'on'）
    expect(results.result1.lineNumbers).toBe('on')

    // 场景 2：多字段非法
    // ok = false（有 3 个错误）
    expect(results.result2.ok).toBe(false)
    expect(results.result2.errors).toHaveLength(3)
    // errors 含 3 条
    expect(results.result2.errors).toContain('设置项 fontSize 不能大于 32')
    expect(results.result2.errors).toContain('设置项 tabSize 需要数字')
    expect(results.result2.errors).toContain(
      '设置项 lineNumbers 必须是 off/on/relative/interval 之一',
    )
    // 每个非法字段独立回退默认，互不影响
    expect(results.result2.fontSize).toBe(14) // 回退 default
    expect(results.result2.tabSize).toBe(4) // 回退 default
    expect(results.result2.lineNumbers).toBe('on') // 回退 default
  })
})
