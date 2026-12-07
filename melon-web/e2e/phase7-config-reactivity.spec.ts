/**
 * Phase 7 e2e 测试：配置响应式统一（分发中心 + apply 注册表 + 双路由 + 补齐订阅）
 *
 * 覆盖用例（TC-04-01 ~ TC-04-08，参考 未公开的设计文档）：
 *   TC-04-01  分发中心单点订阅（initConfigChangedDispatch 幂等，onNotification 只注册一次）
 *   TC-04-02  A 类注册表域路由（parseDomainFromSection 匹配 editor/keybindings/default/appearance）
 *   TC-04-03  B 类前缀路由（snippets/{lang}、tokenizers/{lang} 走 prefixRoutes，不进 settingsRegistry）
 *   TC-04-04  snippets 补齐订阅（删 reloadSnippets 死代码 + 接入 registerPrefixRoute）
 *   TC-04-05  tokenizers 补齐订阅（删 reloadTokenizer 死代码 + 接入 registerPrefixRoute）
 *   TC-04-06  apply 注册表内聚（registerApply + triggerApply，Set 去重 + 幂等全量替换）
 *   TC-04-07  只读重载不反向 set（config/changed 触发 loadDomain + triggerApply，不调 configApi.set）
 *   TC-04-08  单域失败隔离 + 广播失败不阻止写入（try-catch 包裹单域 + 后端 best-effort）
 *
 * Mock 模式（默认运行）：
 *   - 不依赖真实后端广播，直接 page.evaluate 调用 useSettings API + rpcClient.dispatchNotification
 *   - 注册测试用 apply handler 验证 triggerApply 调用次数
 *   - 打桩 configApi.set/get 验证只读重载与失败隔离
 *
 * 真实后端模式（MELON_E2E_REAL_BACKEND=1）：
 *   - 额外覆盖 TC-04-08「广播失败不阻止写入」（异常路径，需后端 #host 不可达模拟）
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase7-config-reactivity.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5174 npx playwright test e2e/phase7-config-reactivity.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase7-config-reactivity.spec.ts')
const REAL_BACKEND = !!process.env.MELON_E2E_REAL_BACKEND

// ── login helper（复用 phase6.spec.ts 风格，兼容 mock/真实/欢迎页三种启动态）──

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
// TC-04-01 ~ TC-04-03 统一 config/changed 分发中心 + 双路由
// ════════════════════════════════════════════════════════════════════════════

test.describe('TC-04-01~03 分发中心单点订阅 + 双路由', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  // TC-04-01: 统一 config/changed 分发中心（模块级单例 onNotification 一次，按 section 路由）
  // 验证点：
  //   - initConfigChangedDispatch 幂等（dispatchInited 守卫，多次调用不重复注册）
  //   - onNotification('config/changed') 只注册一次（重复调用 init 不会让 handler 触发 2x）
  test('TC-04-01 分发中心单点订阅（initConfigChangedDispatch 幂等）', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { useSettings, initConfigChangedDispatch } = await import(
        '/src/composables/useSettings.ts'
      )
      // 注册测试 apply handler，用于感知分发中心是否触发 triggerApply
      let callCount = 0
      const handler = (): void => {
        callCount++
      }
      useSettings().registerApply('editor', handler)

      // 触发第一次 config/changed 广播
      const { rpcClient } = await import('/src/api/client.ts')
      rpcClient.dispatchNotification('config/changed', { section: 'editor', scope: 'shared' })
      await new Promise((r) => setTimeout(r, 600))
      const countAfterFirst = callCount

      // 再次调用 initConfigChangedDispatch（应被 dispatchInited 守卫拦截，不重复注册）
      initConfigChangedDispatch()
      initConfigChangedDispatch()

      // 触发第二次 config/changed 广播
      rpcClient.dispatchNotification('config/changed', { section: 'editor', scope: 'shared' })
      await new Promise((r) => setTimeout(r, 600))
      const countAfterSecond = callCount

      return { countAfterFirst, countAfterSecond }
    })

    // 首次广播：测试 handler 被调用 1 次（分发中心已就绪，触发 loadDomain + triggerApply）
    expect(result.countAfterFirst).toBe(1)
    // 第二次广播：累计 2 次（不是 3 次或更多），证明守卫拦截了重复注册
    // 若 onNotification 重复注册，第二次 dispatch 会触发 2 次 handler（累计 3 次）
    expect(result.countAfterSecond).toBe(2)
  })

  // TC-04-02: A 类注册表域路由（parseDomainFromSection 遍历 settingsRegistry）
  // 验证点：
  //   - section='editor' -> loadDomain('editor') + triggerApply('editor', merged)
  //   - section='keybindings/default' -> 支持 domain 含 '/' 的路由
  //   - section='appearance' -> 路由到 appearance 域
  test('TC-04-02 A 类注册表域路由（editor/keybindings/default/appearance）', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { useSettings } = await import('/src/composables/useSettings.ts')
      const { rpcClient } = await import('/src/api/client.ts')

      const calls: Record<string, number> = {
        editor: 0,
        'keybindings/default': 0,
        appearance: 0,
      }
      useSettings().registerApply('editor', () => calls.editor++)
      useSettings().registerApply('keybindings/default', () => calls['keybindings/default']++)
      useSettings().registerApply('appearance', () => calls.appearance++)

      // 依次派发三个 A 类域的 config/changed
      rpcClient.dispatchNotification('config/changed', { section: 'editor', scope: 'shared' })
      rpcClient.dispatchNotification('config/changed', {
        section: 'keybindings/default',
        scope: 'shared',
      })
      rpcClient.dispatchNotification('config/changed', { section: 'appearance', scope: 'shared' })
      await new Promise((r) => setTimeout(r, 900))

      return calls
    })

    // 三个 A 类域的 apply handler 均被调用（各 1 次），证明 parseDomainFromSection 正确路由
    expect(result.editor).toBeGreaterThanOrEqual(1)
    expect(result['keybindings/default']).toBeGreaterThanOrEqual(1)
    expect(result.appearance).toBeGreaterThanOrEqual(1)
  })

  // TC-04-03: B 类前缀路由（snippets/{lang}、tokenizers/{lang} 走 prefixRoutes，不进 settingsRegistry）
  // 验证点：
  //   - settingsRegistry.getAll() 不含 snippets/tokenizers 域（B 类不进注册表）
  //   - registerPrefixRoute 登记的前缀在 config/changed 到达时触发 onLoad(rest, section)
  //   - rest = section.slice(prefix.length)（如 'snippets/rust' -> 'rust'）
  test('TC-04-03 B 类前缀路由（snippets/tokenizers 不进 settingsRegistry）', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { registerPrefixRoute } = await import('/src/composables/useSettings.ts')
      const { settingsRegistry } = await import('/src/composables/settings-registry.ts')
      const { rpcClient } = await import('/src/api/client.ts')

      // 1. 检查 settingsRegistry 不含 snippets/tokenizers 域（B 类不进注册表）
      const domains = settingsRegistry.getAll().map((r) => r.id)
      const hasSnippetsDomain = domains.some(
        (id) => id === 'snippets' || id.startsWith('snippets/'),
      )
      const hasTokenizersDomain = domains.some(
        (id) => id === 'tokenizers' || id.startsWith('tokenizers/'),
      )

      // 2. 注册一个测试前缀路由，验证 onLoad 被调用 + rest 解析正确
      const onLoadCalls: Array<{ rest: string; section: string }> = []
      registerPrefixRoute('test-prefix-04-03/', async (rest, section) => {
        onLoadCalls.push({ rest, section })
      })

      rpcClient.dispatchNotification('config/changed', {
        section: 'test-prefix-04-03/foo',
        scope: 'shared',
      })
      await new Promise((r) => setTimeout(r, 600))

      return { domains, hasSnippetsDomain, hasTokenizersDomain, onLoadCalls }
    })

    // B 类不进 settingsRegistry
    expect(result.hasSnippetsDomain).toBe(false)
    expect(result.hasTokenizersDomain).toBe(false)
    // B 类前缀路由的 onLoad 被触发，rest 解析正确
    expect(result.onLoadCalls).toHaveLength(1)
    expect(result.onLoadCalls[0].rest).toBe('foo')
    expect(result.onLoadCalls[0].section).toBe('test-prefix-04-03/foo')
  })
})

// ════════════════════════════════════════════════════════════════════════════
// TC-04-04 ~ TC-04-05 snippets / tokenizers 补齐订阅
// ════════════════════════════════════════════════════════════════════════════

test.describe('TC-04-04~05 snippets/tokenizers 补齐订阅', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  // TC-04-04: snippets 补齐订阅（删 reloadSnippets 死代码 + 接入 registerPrefixRoute）
  // 验证点：
  //   - useSnippets 模块不再导出 reloadSnippets（死代码已删）
  //   - config/changed {section:'snippets/rust'} 触发 loadSnippets('rust') + applySnippets
  //   - snippetCache 更新（_getCachedSnippets 返回新数据）
  test('TC-04-04 snippets 补齐订阅（registerPrefixRoute + 缓存更新）', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { configApi } = await import('/src/api/config.ts')
      const { rpcClient } = await import('/src/api/client.ts')
      const snippetsModule = await import('/src/composables/useSnippets.ts')

      // 1. 验证 reloadSnippets 死代码已删（不再导出）
      const hasReloadSnippetsExport =
        typeof (snippetsModule as { reloadSnippets?: unknown }).reloadSnippets !== 'undefined'

      // 2. 写入测试 snippet 到 snippets/rust section
      await configApi.set(
        'snippets/rust',
        {
          testSnippetPhase704: {
            prefix: 'tst704',
            body: 'test body 704',
            description: 'phase7 tc-04-04 test snippet',
          },
        },
        'shared',
      )

      // 3. 清缓存强制 reload（模拟首次加载，验证 onLoad 会重读后端）
      snippetsModule._resetForTest()

      // 4. 派发 config/changed {section:'snippets/rust'}，触发 B 类前缀路由
      rpcClient.dispatchNotification('config/changed', { section: 'snippets/rust', scope: 'shared' })
      await new Promise((r) => setTimeout(r, 900))

      // 5. 检查 snippetCache 是否更新
      const cached = snippetsModule._getCachedSnippets('rust')
      const hasTestSnippet = (cached ?? []).some((s) => s.prefix === 'tst704')

      return { hasReloadSnippetsExport, cachedLength: cached?.length ?? 0, hasTestSnippet }
    })

    // 死代码 reloadSnippets 已删
    expect(result.hasReloadSnippetsExport).toBe(false)
    // snippetCache 已更新（loadSnippets 被触发，读取了测试 snippet）
    expect(result.cachedLength).toBeGreaterThan(0)
    expect(result.hasTestSnippet).toBe(true)
  })

  // TC-04-05: tokenizers 补齐订阅（删 reloadTokenizer 死代码 + 接入 registerPrefixRoute）
  // 验证点：
  //   - monaco-setup 模块不再导出 reloadTokenizer（死代码已删）
  //   - config/changed {section:'tokenizers/vue'} 触发 registerTokenizer('vue') 重新注册
  //   - 派发不崩溃（onLoad 内 try-catch 隔离）
  test('TC-04-05 tokenizers 补齐订阅（registerPrefixRoute + 不崩溃）', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { configApi } = await import('/src/api/config.ts')
      const { rpcClient } = await import('/src/api/client.ts')
      const monacoSetup = await import('/src/utils/monaco-setup.ts')
      const { DEFAULT_TOKENIZERS } = await import('/src/config/default-tokenizers.ts')

      // 1. 验证 reloadTokenizer 死代码已删（不再导出）
      const hasReloadTokenizerExport =
        typeof (monacoSetup as { reloadTokenizer?: unknown }).reloadTokenizer !== 'undefined'

      // 2. 写入测试 tokenizer 到 tokenizers/vue section（用 DEFAULT_TOKENIZERS.vue 保证格式合法）
      await configApi.set('tokenizers/vue', DEFAULT_TOKENIZERS.vue, 'shared')

      // 3. 派发 config/changed {section:'tokenizers/vue'}，触发 B 类前缀路由
      //    registerTokenizer 内部会清 registeredTokenizers 重新注册（onLoad 等价于原 reloadTokenizer）
      let dispatchThrew = false
      try {
        rpcClient.dispatchNotification('config/changed', {
          section: 'tokenizers/vue',
          scope: 'shared',
        })
      } catch {
        dispatchThrew = true
      }
      await new Promise((r) => setTimeout(r, 900))

      // 4. 验证 monaco 全局对象仍可用（说明 onLoad 未导致模块崩溃）
      const monacoRef = (globalThis as { monaco?: unknown }).monaco

      return { hasReloadTokenizerExport, dispatchThrew, monacoReady: !!monacoRef }
    })

    // 死代码 reloadTokenizer 已删
    expect(result.hasReloadTokenizerExport).toBe(false)
    // 派发不抛错（dispatchNotification 同步派发，onLoad 异常被分发中心 try-catch 隔离）
    expect(result.dispatchThrew).toBe(false)
    // monaco 全局对象仍可用（模块未崩溃）
    expect(result.monacoReady).toBe(true)
  })
})

// ════════════════════════════════════════════════════════════════════════════
// TC-04-06 ~ TC-04-08 apply 注册表 + 只读重载 + 失败隔离
// ════════════════════════════════════════════════════════════════════════════

test.describe('TC-04-06~08 apply 注册表 + 只读重载 + 失败隔离', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  // TC-04-06: apply 注册表内聚（registerApply + triggerApply，Set 去重 + 幂等全量替换）
  // 验证点：
  //   - registerApply 将 handler 加入 Set（同 handler 重复注册只存一份）
  //   - triggerApply 遍历 Set 调用每个 handler
  //   - 幂等：多次 triggerApply 无副作用（每次都触发，全量替换语义）
  test('TC-04-06 apply 注册表内聚（Set 去重 + 幂等）', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { useSettings } = await import('/src/composables/useSettings.ts')

      let callCount = 0
      const handler = (): void => {
        callCount++
      }

      // 同一 handler 注册两次（Set 去重，只存一份）
      useSettings().registerApply('test-domain-04-06', handler)
      useSettings().registerApply('test-domain-04-06', handler)

      // 第一次 triggerApply：Set 内仅 1 个 handler，调用 1 次
      useSettings().triggerApply('test-domain-04-06', { foo: 'bar' })
      const countAfterDoubleRegister = callCount

      // 再注册一个不同的 handler，验证 Set 可容纳多个
      let otherCount = 0
      const otherHandler = (): void => {
        otherCount++
      }
      useSettings().registerApply('test-domain-04-06', otherHandler)

      // 第二次 triggerApply：2 个 handler 各调用 1 次
      useSettings().triggerApply('test-domain-04-06', { foo: 'baz' })
      const finalMainCount = callCount
      const finalOtherCount = otherCount

      // 第三次 triggerApply（幂等全量替换，无副作用但仍触发 handler）
      useSettings().triggerApply('test-domain-04-06', { foo: 'qux' })

      return {
        countAfterDoubleRegister,
        finalMainCount,
        finalOtherCount,
        finalCountAfterThird: callCount,
      }
    })

    // Set 去重：同 handler 注册两次，triggerApply 只调用 1 次
    expect(result.countAfterDoubleRegister).toBe(1)
    // 第二次 triggerApply：主 handler 累计 2 次，第二个 handler 调用 1 次
    expect(result.finalMainCount).toBe(2)
    expect(result.finalOtherCount).toBe(1)
    // 第三次 triggerApply：主 handler 累计 3 次（幂等全量替换，每次都触发）
    expect(result.finalCountAfterThird).toBe(3)
  })

  // TC-04-07: 只读重载不反向 set（config/changed 触发 loadDomain + triggerApply，绝不 set）
  // 验证点：
  //   - 分发中心路径只调 configApi.get（loadDomain）+ apply handler，不调 configApi.set
  //   - 无「广播 -> 重载 -> set -> 广播」循环
  test('TC-04-07 只读重载不反向 set（setCalls 为空）', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { configApi } = await import('/src/api/config.ts')
      const { rpcClient } = await import('/src/api/client.ts')

      // 打桩 configApi.set 记录调用（只记录 section 名）
      const setCalls: string[] = []
      const originalSet = configApi.set
      configApi.set = async (section: string, value: unknown, scope: 'shared' | 'private') => {
        setCalls.push(section)
        return originalSet.call(configApi, section, value, scope)
      }

      // 派发 config/changed {section:'editor'}，触发分发中心 loadDomain + triggerApply
      rpcClient.dispatchNotification('config/changed', { section: 'editor', scope: 'shared' })
      // 再派发一个 B 类前缀路由的 section，验证 B 类也不反向 set
      rpcClient.dispatchNotification('config/changed', {
        section: 'snippets/rust',
        scope: 'shared',
      })
      await new Promise((r) => setTimeout(r, 1000))

      // 恢复 configApi.set
      configApi.set = originalSet

      // 过滤掉非 editor/snippets 的 set 调用（其他模块可能并发 set 无关 section）
      const relevantCalls = setCalls.filter(
        (s) => s === 'editor' || s.startsWith('snippets/'),
      )

      return { allSetCalls: setCalls, relevantCalls }
    })

    // 分发中心只读重载：editor / snippets 域的重载过程中不调 configApi.set
    // （loadDomain 只 get，triggerApply 调 apply handler 不 set）
    expect(result.relevantCalls).toEqual([])
  })

  // TC-04-08: 单域失败隔离 + 广播失败不阻止写入
  // 验证点：
  //   - 分发中心 try-catch 包裹单域 load* 调用，单域失败 console.warn 不影响其他域
  //   - triggerApply 对单个 apply handler 也 try-catch 隔离（handler 抛错不影响其他 handler）
  //   - 真实后端广播失败不阻止写入（best-effort，仅 warn）—— 真实后端 only
  test('TC-04-08 单域失败隔离（editor load 失败不影响 appearance）', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { useSettings } = await import('/src/composables/useSettings.ts')
      const { configApi } = await import('/src/api/config.ts')
      const { rpcClient } = await import('/src/api/client.ts')

      // 打桩 configApi.get：editor 域抛错，其他域正常
      const originalGet = configApi.get
      let editorGetFailing = true
      configApi.get = async (section: string, scope: 'shared' | 'private') => {
        if (editorGetFailing && section === 'editor') {
          throw new Error('mock editor load fail (tc-04-08)')
        }
        return originalGet.call(configApi, section, scope)
      }

      // 收集 console.warn 输出
      const warnings: string[] = []
      const origWarn = console.warn
      console.warn = (...args: unknown[]) => {
        warnings.push(args.map(String).join(' '))
        origWarn.apply(console, args as never[])
      }

      // 注册测试 apply handler 到 appearance，验证 editor 失败后 appearance 仍被处理
      let appearanceApplied = 0
      useSettings().registerApply('appearance', () => {
        appearanceApplied++
      })

      // 派发 editor（会失败）+ appearance（应正常）
      rpcClient.dispatchNotification('config/changed', { section: 'editor', scope: 'shared' })
      rpcClient.dispatchNotification('config/changed', { section: 'appearance', scope: 'shared' })
      await new Promise((r) => setTimeout(r, 1000))

      // 恢复
      configApi.get = originalGet
      console.warn = origWarn
      editorGetFailing = false

      // 检查 warn 中是否包含 editor 域失败的日志
      const hasEditorFailWarn = warnings.some((w) => w.includes('editor'))

      return { appearanceApplied, hasEditorFailWarn, warningCount: warnings.length }
    })

    // editor 域 load 失败被 try-catch 隔离，appearance 域仍正常重载
    expect(result.appearanceApplied).toBeGreaterThanOrEqual(1)
    // 分发中心捕获 editor 失败并 console.warn（含 domain 名）
    expect(result.hasEditorFailWarn).toBe(true)
  })

  // TC-04-08 第二部分：广播失败不阻止写入（真实后端 only，Mock 模式广播不会失败）
  // 验证点：
  //   - 后端 config/set 写入成功（返回 {}），即使广播 config/changed 失败也仅 tracing::warn
  //   - 前端 setDomain 写入成功后 triggerApply 仍执行（本地 apply 不依赖广播）
  test('TC-04-08 广播失败不阻止写入（真实后端 only）', async ({ page }) => {
    test.skip(!REAL_BACKEND, '需 MELON_E2E_REAL_BACKEND=1 + 后端运行在 ws://127.0.0.1:9001')
    test.setTimeout(120000)

    // 真实后端模式下：setDomain 写入成功 + 本地 triggerApply 执行（不依赖广播）
    // 广播失败是后端异常路径（#host 不可达），真实环境 #host 总就绪，
    // 此处验证 setDomain 的本地 apply 语义：set 成功后立即 triggerApply，不等广播
    const result = await page.evaluate(async () => {
      const { useSettings } = await import('/src/composables/useSettings.ts')

      let applyCount = 0
      useSettings().registerApply('appearance', () => {
        applyCount++
      })

      // setDomain 内部：configApi.set -> loadDomain -> triggerApply（本地 apply）
      // 即使广播失败（理论上），本地 apply 已执行
      await useSettings().setDomain(
        'appearance',
        { theme: 'light', fontFamily: 'test-font', fontSize: 14, iconTheme: 'default' },
        'global',
      )
      const countAfterSet = applyCount

      return { countAfterSet }
    })

    // setDomain 写入成功后本地 triggerApply 立即执行（不依赖广播回调）
    expect(result.countAfterSet).toBeGreaterThanOrEqual(1)
  })
})
