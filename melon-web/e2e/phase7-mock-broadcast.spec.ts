/**
 * Phase 7 e2e 测试：Mock 层补齐广播（仅 Mock 模式）
 *
 * 覆盖用例（TC-07-01 ~ TC-07-06，参考 未公开的设计文档）：
 *   TC-07-01  configSetMock 去 editor 特判（所有 shared section 广播，params={section, scope}）
 *   TC-07-02  configSetMock private 静默（scope='private' 不广播，与后端一致）
 *   TC-07-03  configDeleteMock 新建（shared 广播 + private 静默 + 不存在 -32001）
 *   TC-07-04  Mock 模式下四 composable 订阅均生效（editor/keybindings/snippets/tokenizers 经分发中心）
 *   TC-07-05  Mock 模式下 A 类 + B 类双路由验证
 *   TC-07-06  config/list mock 新建（按 scope 过滤返回 section 数组）
 *
 * Mock 模式 gate：真实后端模式（MELON_E2E_REAL_BACKEND=1）整体 skip
 *
 * 关键 API：
 *   - configApi.set/delete/get/list（'/src/api/config.ts'）：触发 Mock 层 configSetMock/configDeleteMock
 *   - rpcClient.onNotification('config/changed', handler)（'/src/api/client.ts'）：订阅广播
 *   - useSettings().registerApply / registerPrefixRoute（'/src/composables/useSettings.ts'）：分发中心路由验证
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase7-mock-broadcast.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5174 npx playwright test e2e/phase7-mock-broadcast.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase7-mock-broadcast.spec.ts')
const REAL_BACKEND = !!process.env.MELON_E2E_REAL_BACKEND

// ── login helper（复用 phase6.spec.ts 完全相同的实现，兼容 mock/真实/欢迎页三种启动态）──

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
// Phase 7 Mock 层补齐广播（TC-07-01 ~ TC-07-06，仅 Mock 模式）
// ════════════════════════════════════════════════════════════════════════════

test.describe('Phase 7 Mock 层补齐广播', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(REAL_BACKEND, '此 spec 仅 Mock 模式运行')
    await login(page)
  })

  // ── TC-07-01: configSetMock 去 editor 特判（所有 shared section 广播，对齐后端行为）──
  // 验证点：
  //   - 4 个不同 shared section 均广播 config/changed（不限于 editor）
  //   - 广播 params = {section, scope}（非旧的 {section, value}，对齐后端 lib.rs:267-273）
  //   - mockConfigStore 通用 Map 存储（替代 mockEditorConfig 单一变量）
  test('TC-07-01 configSetMock 去 editor 特判（所有 shared section 广播）', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { rpcClient } = await import('/src/api/client.ts')
      const { configApi } = await import('/src/api/config.ts')

      // 订阅 config/changed 通知
      const received: Array<{ section: string; scope: string; value?: unknown }> = []
      const unsub = rpcClient.onNotification('config/changed', (params: any) => {
        received.push({ section: params.section, scope: params.scope, value: params.value })
      })

      // 等待 App init 残留通知排空，再清空（确保后续 set 的通知干净）
      await new Promise((r) => setTimeout(r, 300))
      received.length = 0

      // 4 个不同 section（含原特判对象 editor + 非特判对象 keybindings/appearance/snippets）
      await configApi.set('test-phase7-tc07-01-editor', { fontSize: 16 }, 'shared')
      await configApi.set('test-phase7-tc07-01-keybindings', { overrides: {} }, 'shared')
      await configApi.set('test-phase7-tc07-01-appearance', { theme: 'light' }, 'shared')
      await configApi.set('test-phase7-tc07-01-snippets', { test: true }, 'shared')

      // 等待 4 次 mockCall（100-300ms 每次）+ broadcast microtask 派发
      await new Promise((r) => setTimeout(r, 1000))

      unsub()
      return received
    })

    // 4 条 config/changed 通知
    expect(result).toHaveLength(4)

    // params 字段对齐后端：{section, scope}（非 {section, value}）
    const sections = result.map((n) => n.section)
    expect(sections).toEqual([
      'test-phase7-tc07-01-editor',
      'test-phase7-tc07-01-keybindings',
      'test-phase7-tc07-01-appearance',
      'test-phase7-tc07-01-snippets',
    ])
    for (const n of result) {
      expect(n.scope).toBe('shared')
      expect(n.value).toBeUndefined() // 旧的 {section, value} 已废弃
    }
  })

  // ── TC-07-02: configSetMock private 静默（scope='private' 不广播，与后端一致）──
  // 验证点：
  //   - private scope set 不广播 config/changed
  //   - mockConfigStore 仍写入（private section 可通过 get 读回）
  //   - 与后端 lib.rs:377-380 `if scope == "shared"` 守卫对齐
  test('TC-07-02 configSetMock private 静默不广播', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { rpcClient } = await import('/src/api/client.ts')
      const { configApi } = await import('/src/api/config.ts')

      const received: Array<{ section: string; scope: string }> = []
      const unsub = rpcClient.onNotification('config/changed', (params: any) => {
        received.push({ section: params.section, scope: params.scope })
      })

      // 排空 init 残留
      await new Promise((r) => setTimeout(r, 300))
      received.length = 0

      // 2 次 private set（工作区 private + 任意 private）
      await configApi.set('workspace/a1b2c3d4/editor', { tabSize: 2 }, 'private')
      await configApi.set('test-phase7-tc07-02-private', { foo: 'bar' }, 'private')

      await new Promise((r) => setTimeout(r, 1000))

      // 验证 private set 可读回
      const gotWorkspace = await configApi.get('workspace/a1b2c3d4/editor', 'private')
      const gotTest = await configApi.get('test-phase7-tc07-02-private', 'private')

      unsub()
      return { received, gotWorkspace, gotTest }
    })

    // private scope 静默：无 config/changed 通知
    expect(result.received).toEqual([])

    // private section 写入成功，可读回
    expect(result.gotWorkspace).toEqual({ tabSize: 2 })
    expect(result.gotTest).toEqual({ foo: 'bar' })
  })

  // ── TC-07-03: configDeleteMock 新建（shared 广播 + private 静默 + 不存在 -32001）──
  // 验证点：
  //   - configDeleteMock 已新建（mockHandlers['config/delete'] 注册）
  //   - shared delete 广播 config/changed {section, scope}
  //   - private delete 静默
  //   - section 不存在返回 -32001 ERR_NOT_FOUND（对齐后端 lib.rs:17-20）
  //   - 删除后 get 返回 null
  test('TC-07-03 configDeleteMock 新建（shared 广播 + private 静默 + -32001）', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { rpcClient } = await import('/src/api/client.ts')
      const { configApi } = await import('/src/api/config.ts')

      // 1. 先 set 一个 shared section + 一个 private section（确保存在）
      await configApi.set('test-phase7-tc07-03-shared', { foo: 'bar' }, 'shared')
      await configApi.set('test-phase7-tc07-03-private', { foo: 'baz' }, 'private')
      await new Promise((r) => setTimeout(r, 500))

      // 2. 订阅 config/changed
      const received: Array<{ section: string; scope: string }> = []
      const unsub = rpcClient.onNotification('config/changed', (params: any) => {
        received.push({ section: params.section, scope: params.scope })
      })
      await new Promise((r) => setTimeout(r, 300))
      received.length = 0

      // 3. delete shared -> 应广播
      let deleteSharedResult: unknown
      try {
        deleteSharedResult = await configApi.delete('test-phase7-tc07-03-shared', 'shared')
      } catch (e: any) {
        deleteSharedResult = { error: e.message, code: e.code }
      }
      await new Promise((r) => setTimeout(r, 600))
      const afterDeleteShared = [...received]

      // 4. get 验证已删除
      const getAfterDelete = await configApi.get('test-phase7-tc07-03-shared', 'shared')

      // 5. delete private -> 应静默
      received.length = 0
      let deletePrivateResult: unknown
      try {
        deletePrivateResult = await configApi.delete('test-phase7-tc07-03-private', 'private')
      } catch (e: any) {
        deletePrivateResult = { error: e.message, code: e.code }
      }
      await new Promise((r) => setTimeout(r, 600))
      const afterDeletePrivate = [...received]

      // 6. delete 不存在 section -> 应抛 -32001
      let deleteNonExistResult: any
      try {
        await configApi.delete('test-phase7-tc07-03-nonexist', 'shared')
        deleteNonExistResult = { ok: true }
      } catch (e: any) {
        deleteNonExistResult = { error: e.message, code: e.code }
      }

      unsub()
      return {
        deleteSharedResult,
        afterDeleteShared,
        getAfterDelete,
        deletePrivateResult,
        afterDeletePrivate,
        deleteNonExistResult,
      }
    })

    // 1. shared delete 返回 void（configApi.delete: Promise<void>）+ 广播 1 条 {section, scope}
    expect(result.deleteSharedResult).toBeUndefined()
    expect(result.afterDeleteShared).toHaveLength(1)
    expect(result.afterDeleteShared[0].section).toBe('test-phase7-tc07-03-shared')
    expect(result.afterDeleteShared[0].scope).toBe('shared')

    // 2. get 返回 null（已删除）
    expect(result.getAfterDelete).toBeNull()

    // 3. private delete 返回 void + 静默（无广播）
    expect(result.deletePrivateResult).toBeUndefined()
    expect(result.afterDeletePrivate).toEqual([])

    // 4. delete 不存在 section 抛 -32001 ERR_NOT_FOUND（对齐后端）
    expect(result.deleteNonExistResult.code).toBe(-32001)
  })

  // ── TC-07-04: Mock 模式下四 composable 订阅均生效（editor/keybindings/snippets/tokenizers 经分发中心）──
  // 验证点：
  //   - Mock 广播补齐后，分发中心在 Mock 下可测
  //   - A 类域（editor/keybindings/default）走 parseDomainFromSection -> loadDomain + triggerApply
  //   - B 类域（snippets/{lang}、tokenizers/{lang}）走 prefixRoutes -> onLoad
  test('TC-07-04 四 composable 订阅均生效（editor/keybindings/snippets/tokenizers）', async ({
    page,
  }) => {
    const result = await page.evaluate(async () => {
      const { configApi } = await import('/src/api/config.ts')
      const { useSettings } = await import('/src/composables/useSettings.ts')
      const snippetsModule = await import('/src/composables/useSnippets.ts')

      // 等待 App init（ensureAllConfigsLoaded）的广播排空，避免其触发测试 apply handler 干扰计数
      await new Promise((r) => setTimeout(r, 1200))

      // 1. 注册测试 apply handler（A 类域）
      const applyCalls: Array<{ domain: string }> = []
      useSettings().registerApply('editor', () => applyCalls.push({ domain: 'editor' }))
      useSettings().registerApply('keybindings/default', () =>
        applyCalls.push({ domain: 'keybindings/default' }),
      )

      // 2. set editor -> A 类路由 -> triggerApply('editor')
      await configApi.set('editor', { fontSize: 18 }, 'shared')
      await new Promise((r) => setTimeout(r, 900))

      // 3. set keybindings/default -> A 类路由 -> triggerApply('keybindings/default')
      await configApi.set(
        'keybindings/default',
        { overrides: { save: 'Ctrl+Alt+S' } },
        'shared',
      )
      await new Promise((r) => setTimeout(r, 900))

      const applyCallsAfterA = [...applyCalls]

      // 4. set snippets/rust -> B 类路由 -> loadSnippets('rust') + snippetCache 更新
      await configApi.set(
        'snippets/rust',
        {
          testSnippetPhase704: {
            prefix: 'tst704',
            body: 'test body 704',
            description: 'phase7 tc-07-04 test snippet',
          },
        },
        'shared',
      )
      await new Promise((r) => setTimeout(r, 1000))
      const cachedSnippets = snippetsModule._getCachedSnippets('rust')
      const hasTestSnippet = (cachedSnippets ?? []).some((s) => s.prefix === 'tst704')

      // 5. set tokenizers/vue -> B 类路由 -> registerTokenizer('vue')
      const { DEFAULT_TOKENIZERS } = await import('/src/config/default-tokenizers.ts')
      await configApi.set('tokenizers/vue', DEFAULT_TOKENIZERS.vue, 'shared')
      await new Promise((r) => setTimeout(r, 1000))
      const monacoRef = (globalThis as { monaco?: unknown }).monaco

      return {
        applyCallsAfterA,
        cachedSnippetsLength: cachedSnippets?.length ?? 0,
        hasTestSnippet,
        monacoReady: !!monacoRef,
      }
    })

    // A 类域 apply 被调用（editor + keybindings/default）
    expect(result.applyCallsAfterA.some((c) => c.domain === 'editor')).toBe(true)
    expect(result.applyCallsAfterA.some((c) => c.domain === 'keybindings/default')).toBe(true)

    // B 类 snippets 缓存更新（loadSnippets 被触发）
    expect(result.cachedSnippetsLength).toBeGreaterThan(0)
    expect(result.hasTestSnippet).toBe(true)

    // B 类 tokenizers monaco 仍可用（onLoad 未导致模块崩溃）
    expect(result.monacoReady).toBe(true)
  })

  // ── TC-07-05: Mock 模式下 A 类 + B 类双路由验证 ──
  // 验证点：
  //   - A 类先查 parseDomainFromSection（editor/appearance 等注册表域）
  //   - B 类再查 prefixRoutes（snippets/、tokenizers/ 等动态前缀）
  //   - 未知 section 无路由（A 类 + B 类均未匹配，分发中心 warn 或静默）
  //   - 分发时先查 A 类、再查 B 类（A 类匹配则不进 B 类）
  test('TC-07-05 A 类 + B 类双路由验证', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { configApi } = await import('/src/api/config.ts')
      const { useSettings, registerPrefixRoute } = await import(
        '/src/composables/useSettings.ts'
      )

      // 等待 App init 广播排空（避免触发测试 handler 干扰计数）
      await new Promise((r) => setTimeout(r, 1200))

      // 1. 注册测试 apply handler（A 类：editor + appearance）
      const aClassCalls: Array<{ domain: string }> = []
      useSettings().registerApply('editor', () => aClassCalls.push({ domain: 'editor' }))
      useSettings().registerApply('appearance', () => aClassCalls.push({ domain: 'appearance' }))

      // 2. 注册测试 prefix route（B 类）
      const bClassCalls: Array<{ rest: string; section: string }> = []
      registerPrefixRoute('test-prefix-07-05/', async (rest, section) => {
        bClassCalls.push({ rest, section })
      })

      // 3. set editor -> A 类路由（editor apply 调用，B 类未触发）
      await configApi.set('editor', { fontSize: 20 }, 'shared')
      await new Promise((r) => setTimeout(r, 900))
      const aAfterEditor = [...aClassCalls]
      const bAfterEditor = [...bClassCalls]

      // 4. set test-prefix-07-05/foo -> B 类路由（rest='foo'，A 类未增加）
      await configApi.set('test-prefix-07-05/foo', { foo: 'bar' }, 'shared')
      await new Promise((r) => setTimeout(r, 900))
      const aAfterB1 = [...aClassCalls]
      const bAfterB1 = [...bClassCalls]

      // 5. set appearance -> A 类路由（appearance apply 调用）
      await configApi.set('appearance', { theme: 'light' }, 'shared')
      await new Promise((r) => setTimeout(r, 900))
      const aAfterAppearance = [...aClassCalls]

      // 6. set test-prefix-07-05/bar -> B 类路由（rest='bar'）
      await configApi.set('test-prefix-07-05/bar', { foo: 'baz' }, 'shared')
      await new Promise((r) => setTimeout(r, 900))
      const bAfterB2 = [...bClassCalls]

      // 7. set unknown-section -> 无路由（A 类 + B 类均未增加，单域失败隔离）
      await configApi.set('test-phase7-tc07-05-unknown', { foo: 'bar' }, 'shared')
      await new Promise((r) => setTimeout(r, 900))
      const aAfterUnknown = [...aClassCalls]
      const bAfterUnknown = [...bClassCalls]

      return {
        aAfterEditor,
        bAfterEditor,
        aAfterB1,
        bAfterB1,
        aAfterAppearance,
        bAfterB2,
        aAfterUnknown,
        bAfterUnknown,
      }
    })

    // 1. set editor -> A 类路由（editor apply 调用，B 类未触发）
    expect(result.aAfterEditor.some((c) => c.domain === 'editor')).toBe(true)
    expect(result.bAfterEditor).toEqual([])

    // 2. set test-prefix-07-05/foo -> B 类路由（rest='foo'，A 类未增加）
    expect(
      result.bAfterB1.some(
        (c) => c.section === 'test-prefix-07-05/foo' && c.rest === 'foo',
      ),
    ).toBe(true)
    expect(result.aAfterB1.length).toBe(result.aAfterEditor.length)

    // 3. set appearance -> A 类路由（appearance apply 调用）
    expect(result.aAfterAppearance.some((c) => c.domain === 'appearance')).toBe(true)

    // 4. set test-prefix-07-05/bar -> B 类路由（rest='bar'）
    expect(
      result.bAfterB2.some(
        (c) => c.section === 'test-prefix-07-05/bar' && c.rest === 'bar',
      ),
    ).toBe(true)

    // 5. set unknown-section -> 无路由（A 类 + B 类均未增加，单域失败隔离）
    expect(result.aAfterUnknown.length).toBe(result.aAfterAppearance.length)
    expect(result.bAfterUnknown.length).toBe(result.bAfterB2.length)
  })

  // ── TC-07-06: config/list mock 新建（按 scope 过滤返回 section 数组）──
  // 验证点：
  //   - configListMock 已新建（mockHandlers['config/list'] 注册）
  //   - list('shared') 返回所有 shared section（含完整路径如 snippets/rust）
  //   - list('private') 返回 private section 数组
  //   - scope 过滤正确（shared list 不含 private section，反之亦然）
  test('TC-07-06 config/list mock 新建（按 scope 过滤）', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { configApi } = await import('/src/api/config.ts')

      // 写入测试 section（shared + private，含子路径）
      await configApi.set('test-phase7-tc07-06-shared-1', { foo: 1 }, 'shared')
      await configApi.set('test-phase7-tc07-06-shared-2', { foo: 2 }, 'shared')
      await configApi.set('test-phase7-tc07-06-shared-3/sub', { foo: 3 }, 'shared')
      await configApi.set('test-phase7-tc07-06-private-1', { foo: 4 }, 'private')

      await new Promise((r) => setTimeout(r, 800))

      // list 按 scope 过滤
      const sharedList = await configApi.list('shared')
      const privateList = await configApi.list('private')

      return { sharedList, privateList }
    })

    // 返回值为数组
    expect(Array.isArray(result.sharedList)).toBe(true)
    expect(Array.isArray(result.privateList)).toBe(true)

    // shared list 含测试 shared section（含完整路径，如 snippets/rust 同构）
    expect(result.sharedList).toContain('test-phase7-tc07-06-shared-1')
    expect(result.sharedList).toContain('test-phase7-tc07-06-shared-2')
    expect(result.sharedList).toContain('test-phase7-tc07-06-shared-3/sub')

    // private list 含测试 private section
    expect(result.privateList).toContain('test-phase7-tc07-06-private-1')

    // scope 过滤正确：shared 不含 private，private 不含 shared
    expect(result.sharedList).not.toContain('test-phase7-tc07-06-private-1')
    expect(result.privateList).not.toContain('test-phase7-tc07-06-shared-1')
  })
})
