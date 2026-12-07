/**
 * Phase 7-06 e2e 测试：补齐 ensureBuiltinEditorConfig + ensureAllConfigsLoaded 门控
 *
 * 覆盖用例（TC-06-01 ~ TC-06-05，参考 未公开的设计文档）：
 *   TC-06-01  首次启动预置 DEFAULT 落盘（configApi.get 返回 null → set DEFAULT, shared）
 *   TC-06-02  已存在跳过（configApi.get 非 null 不覆盖,保留用户自定义, set 不被调用）
 *   TC-06-03  与三范式对齐（DEFAULT 由 schema 派生 + 四 ensure 函数存在 + 二次调用幂等）
 *   TC-06-04  ensureAllConfigsLoaded 聚合 promise（Promise.all 并发,所有域 ensure + load + apply）
 *   TC-06-05  时序约束（initConfigChangedDispatch 先于 ensureAllConfigsLoaded,广播可被接收）
 *
 * 实现要点：
 *   - login helper 复用 phase6.spec.ts 完全相同实现,兼容 mock/真实/欢迎页三种启动态
 *   - 通过 page.evaluate 动态 import 调用模块级 API：
 *       * /src/composables/useEditorConfig.ts → ensureBuiltinEditorConfig
 *       * /src/composables/useSettings.ts → ensureAllConfigsLoaded / initConfigChangedDispatch / useSettings
 *       * /src/api/config.ts → configApi.get/set/delete
 *       * /src/composables/settings-registry.ts → settingsRegistry.getAll
 *       * /src/composables/useKeybindings.ts、useSnippets.ts、/src/utils/monaco-setup.ts（范式对齐验证）
 *   - Mock 模式下 mockConfigStore 暴露为 window.__mockConfigStore（DEV-only），可直接 clear() 模拟首次启动
 *   - spy 通过覆盖 configApi 对象方法实现（configApi 是普通对象,可覆盖方法,ES 模块单例全局生效）
 *   - loadDomain spy 覆盖 useSettings() 单例的 loadDomain 属性（dispatch 中心与 ensureAllConfigsLoaded 均走 instance.loadDomain）
 *
 * Mock 模式（默认运行）：
 *   - configApi 已实现完整逻辑（get 返回内存值,set 写入内存 + 广播 shared,delete 删除 + 广播 shared）
 *   - mockConfigStore.clear() 模拟首次启动（所有 section 不存在,get 返回 null）
 *
 * 真实后端模式（MELON_E2E_REAL_BACKEND=1）：
 *   - 同样适用（configApi 走真实 RPC,mockConfigStore 不可用,改用 configApi.delete 清理 section）
 *   - 需后端运行在 ws://127.0.0.1:9001
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase7-06-editor-ensure-builtin.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5174 npx playwright test e2e/phase7-06-editor-ensure-builtin.spec.ts
 */
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

import { test, expect, type Page } from '@playwright/test'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase7-06-editor-ensure-builtin.spec.ts')
const REAL_BACKEND = !!process.env.MELON_E2E_REAL_BACKEND

// ── login helper（复用 phase6.spec.ts 完全相同的实现,兼容 mock/真实/欢迎页三种启动态）──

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

// ── MockConfigStore helper（Mock 模式专用,真实模式为 no-op）──

/**
 * 清空 mockConfigStore（Mock 模式专用,模拟首次启动）。
 * 真实后端模式下 window.__mockConfigStore 不存在,此函数为 no-op。
 */
async function clearMockConfigStore(page: Page) {
  await page.evaluate(() => {
    const store = (window as any).__mockConfigStore
    if (store && typeof store.clear === 'function') {
      store.clear()
    }
  })
}

/**
 * 从 mockConfigStore 读取 section 值（Mock 模式专用）。
 * 真实后端模式下返回 undefined。
 */
async function getMockConfigValue(page: Page, section: string): Promise<any> {
  return await page.evaluate(
    ({ section }) => {
      const store = (window as any).__mockConfigStore
      if (!store) return undefined
      const entry = store.get(section)
      return entry ? entry.value : undefined
    },
    { section },
  )
}

// ── configApi spy helper ──

/** configApi.set 调用记录条目 */
interface ConfigSetCall {
  section: string
  value: any
  scope: string
}

/** configApi.get 调用记录条目 */
interface ConfigGetCall {
  section: string
  scope: string
  returned: any
}

/**
 * 安装 configApi spy,记录 set/get 调用细节到 window.__configSetCalls / window.__configGetCalls。
 *
 * 注：configApi 是普通对象（非 Proxy），可直接覆盖方法。
 * ES 模块单例：所有 import '/src/api/config.ts' 共享同一 configApi 对象,
 * 覆盖方法后对全模块生效（ensureBuiltinEditorConfig / ensureAllConfigsLoaded / 分发中心均走 spy）。
 */
async function installConfigApiSpy(page: Page) {
  await page.evaluate(async () => {
    const m = await import('/src/api/config.ts')
    ;(window as any).__configSetCalls = []
    ;(window as any).__configGetCalls = []
    const origSet = m.configApi.set
    const origGet = m.configApi.get
    m.configApi.set = async function (section: string, value: any, scope: any) {
      ;(window as any).__configSetCalls.push({ section, value, scope })
      return origSet.call(this, section, value, scope)
    }
    m.configApi.get = async function (section: string, scope: any) {
      const r = await origGet.call(this, section, scope)
      ;(window as any).__configGetCalls.push({ section, scope, returned: r })
      return r
    }
  })
}

/** 读取 configApi.set 调用记录 */
async function getConfigSetCalls(page: Page): Promise<ConfigSetCall[]> {
  return await page.evaluate(() => (window as any).__configSetCalls || [])
}

/** 读取 configApi.get 调用记录 */
async function getConfigGetCalls(page: Page): Promise<ConfigGetCall[]> {
  return await page.evaluate(() => (window as any).__configGetCalls || [])
}

// ── section 删除 helper（通用,Mock/真实均适用）──

/**
 * 删除 section（通用）。
 * Mock 模式走 mockConfigStore（经 configApi.delete）,真实模式走 configApi.delete。
 * section 不存在时后端返回 -32001,此处 try-catch 忽略。
 */
async function deleteConfigSection(
  page: Page,
  section: string,
  scope: 'shared' | 'private' = 'shared',
) {
  await page.evaluate(
    async ({ section, scope }) => {
      const m = await import('/src/api/config.ts')
      try {
        await m.configApi.delete(section, scope)
      } catch {
        // section 不存在（-32001 ERR_NOT_FOUND）,忽略
      }
    },
    { section, scope },
  )
}

// ── useSettings loadDomain spy helper（TC-06-05 用）──

/**
 * 在 useSettings() 单例上安装 loadDomain spy,记录调用到 window.__loadDomainCalls。
 *
 * 注：dispatch 中心与 ensureAllConfigsLoaded 均通过 `instance.loadDomain(domain)` 调用
 * （非直接调用模块级 loadDomain 函数）,故覆盖单例属性即可拦截。
 */
async function installLoadDomainSpy(page: Page) {
  await page.evaluate(async () => {
    const m = await import('/src/composables/useSettings.ts')
    const s = m.useSettings()
    ;(window as any).__loadDomainCalls = []
    const orig = s.loadDomain
    s.loadDomain = async function (domain: string) {
      ;(window as any).__loadDomainCalls.push({ domain, t: Date.now() })
      return orig.call(this, domain)
    }
  })
}

/** 读取 loadDomain 调用记录 */
async function getLoadDomainCalls(
  page: Page,
): Promise<Array<{ domain: string; t: number }>> {
  return await page.evaluate(() => (window as any).__loadDomainCalls || [])
}

// ════════════════════════════════════════════════════════════════════════════
// TC-06 ensureBuiltinEditorConfig + ensureAllConfigsLoaded 门控
// ════════════════════════════════════════════════════════════════════════════

test.describe('Phase 7-06 ensureBuiltinEditorConfig + ensureAllConfigsLoaded', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  // ── TC-06-01: 首次启动预置 DEFAULT 落盘 ──
  test('TC-06-01 首次启动预置 DEFAULT 落盘', async ({ page }) => {
    // 前置：清空 editor section（模拟首次启动,get 返回 null）
    // 登录后 App.vue 已触发 ensureAllConfigsLoaded,editor section 已存在;
    // 删除它以模拟首次启动场景。
    await deleteConfigSection(page, 'editor', 'shared')
    if (!REAL_BACKEND) {
      // Mock 模式下双保险：直接 clear mockConfigStore 中可能残留的 editor
      await page.evaluate(() => {
        const store = (window as any).__mockConfigStore
        if (store) store.delete('editor')
      })
    }

    // 安装 spy
    await installConfigApiSpy(page)

    // 步骤：调用 ensureBuiltinEditorConfig（首次预置）
    await page.evaluate(async () => {
      const m = await import('/src/composables/useEditorConfig.ts')
      await m.ensureBuiltinEditorConfig()
    })

    // 预期 1：configApi.get('editor', 'shared') 被调用,返回 null
    const getCalls = await getConfigGetCalls(page)
    const editorGet = getCalls.find((c) => c.section === 'editor' && c.scope === 'shared')
    expect(editorGet).toBeTruthy()
    expect(editorGet!.returned).toBeNull()

    // 预期 2：configApi.set('editor', DEFAULT, 'shared') 被调用一次
    const setCalls = await getConfigSetCalls(page)
    const editorSets = setCalls.filter((c) => c.section === 'editor' && c.scope === 'shared')
    expect(editorSets.length).toBe(1)

    // 预期 3：写入值 = DEFAULT_CONFIG（由 defaultsFromSchema(schema) 派生）
    // 关键验证：minimap.enabled === true、renderWhitespace === 'selection'
    // （与 05 文档 TC-05-06 默认值统一对应,消除原 DEFAULT_CONFIG 与 getEditorOptions 的分歧）
    const written = editorSets[0].value
    expect(written.fontSize).toBe(14)
    expect(written.tabSize).toBe(4)
    expect(written.insertSpaces).toBe(true)
    expect(written.minimap).toEqual({ enabled: true })
    expect(written.lineNumbers).toBe('on')
    expect(written.wordWrap).toBe('off')
    expect(written.renderWhitespace).toBe('selection')
    expect(written.scrollBeyondLastLine).toBe(true)

    // 预期 4：ensure 函数返回 void（不抛错）—— 已隐式验证（上面 await 未抛错）

    // 预期 5：Mock 模式下 mockConfigStore 中 editor 已落盘
    if (!REAL_BACKEND) {
      const stored = await getMockConfigValue(page, 'editor')
      expect(stored).toBeTruthy()
      expect(stored.minimap.enabled).toBe(true)
      expect(stored.renderWhitespace).toBe('selection')
    }
  })

  // ── TC-06-02: 已存在跳过（保留用户自定义）──
  test('TC-06-02 已存在跳过（保留用户自定义）', async ({ page }) => {
    // 前置：预置 editor section 为用户改过的值（fontSize=18,与 DEFAULT 的 14 区分）
    const userCustom = {
      fontSize: 18,
      tabSize: 4,
      insertSpaces: true,
      minimap: { enabled: false },
      lineNumbers: 'off',
      wordWrap: 'on',
      renderWhitespace: 'all',
      scrollBeyondLastLine: true,
    }
    await page.evaluate(
      async ({ userCustom }) => {
        const m = await import('/src/api/config.ts')
        await m.configApi.set('editor', userCustom, 'shared')
      },
      { userCustom },
    )

    // 安装 spy
    await installConfigApiSpy(page)

    // 步骤：调用 ensureBuiltinEditorConfig（已存在应跳过）
    await page.evaluate(async () => {
      const m = await import('/src/composables/useEditorConfig.ts')
      await m.ensureBuiltinEditorConfig()
    })

    // 预期 1：configApi.get('editor', 'shared') 返回非 null（用户改过的值）
    const getCalls = await getConfigGetCalls(page)
    const editorGet = getCalls.find((c) => c.section === 'editor' && c.scope === 'shared')
    expect(editorGet).toBeTruthy()
    expect(editorGet!.returned).not.toBeNull()
    expect(editorGet!.returned.fontSize).toBe(18)

    // 预期 2：configApi.set 未被调用（针对 section='editor'）
    // 范式对齐 useKeybindings.ts:38 `if (existing !== null) return`
    const setCalls = await getConfigSetCalls(page)
    const editorSets = setCalls.filter((c) => c.section === 'editor')
    expect(editorSets.length).toBe(0)

    // 预期 3：mockConfigStore 中 editor 仍是用户改过的值（未被 DEFAULT 覆盖）
    if (!REAL_BACKEND) {
      const stored = await getMockConfigValue(page, 'editor')
      expect(stored).toBeTruthy()
      expect(stored.fontSize).toBe(18)
      expect(stored.minimap.enabled).toBe(false)
      expect(stored.lineNumbers).toBe('off')
    }

    // 清理：删除预置 section,避免污染后续测试
    await deleteConfigSection(page, 'editor', 'shared')
  })

  // ── TC-06-03: 与三范式对齐 + 二次调用幂等 ──
  test('TC-06-03 与三范式对齐 + 二次调用幂等', async ({ page }) => {
    // 前置：清空 editor section（模拟首次启动）
    await deleteConfigSection(page, 'editor', 'shared')
    if (!REAL_BACKEND) {
      await page.evaluate(() => {
        const store = (window as any).__mockConfigStore
        if (store) store.delete('editor')
      })
    }

    // 安装 spy
    await installConfigApiSpy(page)

    // 预期 1：四个 ensure 函数均存在（范式对齐：四 composable 都导出 ensureBuiltin*）
    // 未公开的设计文档 §4.1 统一骨架表 —— ensure 步骤在 keybindings/snippets/tokenizers/editor 四处统一
    const exists = await page.evaluate(async () => {
      const editor = await import('/src/composables/useEditorConfig.ts')
      const keybindings = await import('/src/composables/useKeybindings.ts')
      const snippets = await import('/src/composables/useSnippets.ts')
      const monaco = await import('/src/utils/monaco-setup.ts')
      return {
        editor: typeof editor.ensureBuiltinEditorConfig === 'function',
        keybindings: typeof keybindings.ensureBuiltinKeybindings === 'function',
        snippets: typeof snippets.ensureBuiltinSnippets === 'function',
        tokenizers: typeof monaco.ensureBuiltinTokenizers === 'function',
      }
    })
    expect(exists.editor).toBe(true)
    expect(exists.keybindings).toBe(true)
    expect(exists.snippets).toBe(true)
    expect(exists.tokenizers).toBe(true)

    // 步骤 1：第一次调用 ensureBuiltinEditorConfig
    // get 返回 null → set DEFAULT
    await page.evaluate(async () => {
      const m = await import('/src/composables/useEditorConfig.ts')
      await m.ensureBuiltinEditorConfig()
    })
    let setCalls = await getConfigSetCalls(page)
    let editorSets = setCalls.filter((c) => c.section === 'editor')
    expect(editorSets.length).toBe(1) // 第一次触发 set DEFAULT

    // 步骤 2：第二次调用 ensureBuiltinEditorConfig
    // get 非 null → return,不触发 set（幂等性）
    await page.evaluate(async () => {
      const m = await import('/src/composables/useEditorConfig.ts')
      await m.ensureBuiltinEditorConfig()
    })
    setCalls = await getConfigSetCalls(page)
    editorSets = setCalls.filter((c) => c.section === 'editor')
    expect(editorSets.length).toBe(1) // 仍为 1,第二次未触发 set

    // 预期 2：DEFAULT 来源为 schema 派生（非 DEFAULT_CONFIG 字面量常量）
    // 关键字段：minimap.enabled=true（修正 getEditorOptions 的 false）,
    //           renderWhitespace='selection'（修正 getEditorOptions 的 'none'）
    const written = editorSets[0].value
    expect(written.minimap).toEqual({ enabled: true })
    expect(written.renderWhitespace).toBe('selection')
    expect(written.scrollBeyondLastLine).toBe(true)
    expect(written.fontSize).toBe(14)
    expect(written.tabSize).toBe(4)
  })

  // ── TC-06-04: ensureAllConfigsLoaded 聚合 promise ──
  test('TC-06-04 ensureAllConfigsLoaded 聚合 promise', async ({ page }) => {
    // 前置：清空所有 shared section（模拟首次启动,所有域 ensure 都需 set DEFAULT）
    if (!REAL_BACKEND) {
      await clearMockConfigStore(page)
    } else {
      // 真实模式：列出所有注册域并逐一删除
      const domains = await page.evaluate(async () => {
        const m = await import('/src/composables/settings-registry.ts')
        return m.settingsRegistry.getAll().map((r) => r.id)
      })
      for (const d of domains) {
        await deleteConfigSection(page, d, 'shared')
      }
    }

    // 安装 spy
    await installConfigApiSpy(page)

    // 查询当前注册域列表（用于断言）
    const domains = await page.evaluate(async () => {
      const m = await import('/src/composables/settings-registry.ts')
      return m.settingsRegistry.getAll().map((r) => r.id)
    })
    expect(Array.isArray(domains)).toBe(true)
    expect(domains.length).toBeGreaterThan(0)
    // 内置 5 域必须存在：editor / appearance / terminal / lsp / keybindings/default
    expect(domains).toContain('editor')
    expect(domains).toContain('appearance')
    expect(domains).toContain('terminal')
    expect(domains).toContain('lsp')
    expect(domains).toContain('keybindings/default')

    // 步骤：调用 ensureAllConfigsLoaded（聚合 Promise.all）
    // 未公开的设计文档 §2.6：`await Promise.all(domains.map(async domain => {
    //   ensure + loadDomain + triggerApply
    // }))`
    await page.evaluate(async () => {
      const m = await import('/src/composables/useSettings.ts')
      await m.ensureAllConfigsLoaded()
    })

    // 等待 dispatch 中心异步处理 ensure 首次 set DEFAULT 触发的 config/changed 广播
    // （dispatch 中心 onNotification 回调用 queueMicrotask 调度,需 flush 微任务）
    await page.waitForTimeout(500)

    // 预期 1：所有注册域均触发 get('domain', 'shared')（ensure 第一步）
    const getCalls = await getConfigGetCalls(page)
    for (const domain of domains) {
      const matched = getCalls.find((c) => c.section === domain && c.scope === 'shared')
      expect(matched).toBeTruthy()
    }

    // 预期 2：所有返回 null 的域均触发 set DEFAULT（首次预置）
    const setCalls = await getConfigSetCalls(page)
    expect(setCalls.length).toBeGreaterThan(0)

    // 每个 set 调用都对应一个返回 null 的 get（即「ensure: get null → set DEFAULT」范式）
    for (const setCall of setCalls) {
      const matchingGet = getCalls.find(
        (c) => c.section === setCall.section && c.scope === setCall.scope && c.returned === null,
      )
      expect(matchingGet).toBeTruthy()
    }

    // 预期 3：所有注册域均触发 set DEFAULT（因清空后所有域 get null）
    const setSections = new Set(setCalls.map((c) => c.section))
    for (const domain of domains) {
      expect(setSections.has(domain)).toBe(true)
    }

    // 预期 4：editor 域的 set DEFAULT 值由 schema 派生
    // （minimap.enabled=true, renderWhitespace='selection',与 05 文档 TC-05-06 对应）
    const editorSet = setCalls.find((c) => c.section === 'editor')
    expect(editorSet).toBeTruthy()
    expect(editorSet!.value.minimap).toEqual({ enabled: true })
    expect(editorSet!.value.renderWhitespace).toBe('selection')

    // 预期 5：所有注册域均完成 load + apply（间接验证 triggerApply）
    // loadDomain 内部会调 configApi.get(globalSection) 读取后端值,
    // 故每域至少 2 次 get（ensure 1 次 + loadDomain 1 次）
    for (const domain of domains) {
      const domainGets = getCalls.filter((c) => c.section === domain && c.scope === 'shared')
      expect(domainGets.length).toBeGreaterThanOrEqual(2)
    }

    // 预期 6：单域失败隔离（try-catch 包裹单域,失败 console.warn 不影响其他域）
    // 此处不直接模拟失败,但通过「所有域均完成 ensure + load」间接验证聚合 promise 未因
    // 单域失败而 reject（未公开的设计文档 §2.6：「单域失败 try-catch 隔离」）
  })

  // ── TC-06-05: 时序约束（initConfigChangedDispatch 先于 ensureAllConfigsLoaded）──
  test('TC-06-05 时序约束（initConfigChangedDispatch 先于 ensureAllConfigsLoaded）', async ({ page }) => {
    // 前置：登录完成后,App.vue auth ready 分支已执行：
    //   initConfigChangedDispatch()  →  ensureAllConfigsLoaded()
    // 时序约束（未公开的设计文档 §2.6）：init 必须先于 ensure,
    //   否则 ensure 首次 set DEFAULT(shared) 触发的 config/changed 广播无人接收。
    // 注：e2e 无法 post-fact 真正验证「先于」（无法回放时序）,
    //   此处通过「dispatch 中心功能可用」间接验证 init 已被调用且先于 ensure 完成。

    // 安装 loadDomain spy（捕获 dispatch 中心收广播后的 loadDomain 调用）
    await installLoadDomainSpy(page)

    // 步骤 1：触发 configApi.set('editor', customValue, 'shared') → 广播 config/changed
    // dispatch 中心（initConfigChangedDispatch 已注册的 onNotification）应接收广播,
    // 调 loadDomain('editor') + triggerApply（只读重载,不反向 set）
    const customValue = {
      fontSize: 16,
      tabSize: 2,
      insertSpaces: false,
      minimap: { enabled: true },
      lineNumbers: 'on',
      wordWrap: 'off',
      renderWhitespace: 'selection',
      scrollBeyondLastLine: false,
    }
    await page.evaluate(
      async ({ customValue }) => {
        const m = await import('/src/api/config.ts')
        await m.configApi.set('editor', customValue, 'shared')
      },
      { customValue },
    )

    // 等待 dispatch 中心异步处理（queueMicrotask 调度）
    await page.waitForTimeout(500)

    // 预期 1：loadDomain('editor') 被调用（证明 dispatch 中心已就绪,广播被接收）
    // 说明 initConfigChangedDispatch 已先于 ensureAllConfigsLoaded 执行（否则 onNotification 未注册）
    const loadCalls1 = await getLoadDomainCalls(page)
    const editorLoad1 = loadCalls1.find((c) => c.domain === 'editor')
    expect(editorLoad1).toBeTruthy()

    // 步骤 2：验证 initConfigChangedDispatch 是模块级单例（dispatchInited 守卫,重复调用 no-op）
    // 多次调用不应重复注册 onNotification,故一次广播仍只触发一次 loadDomain
    const callsBefore = (await getLoadDomainCalls(page)).length

    await page.evaluate(async () => {
      const m = await import('/src/composables/useSettings.ts')
      m.initConfigChangedDispatch() // 重复调用,应 no-op
      m.initConfigChangedDispatch() // 再次重复
    })

    // 步骤 3：再次触发广播,验证 loadDomain 调用增量恰好为 1（无重复注册导致的多次触发）
    const customValue2 = {
      fontSize: 18,
      tabSize: 4,
      insertSpaces: true,
      minimap: { enabled: false },
      lineNumbers: 'relative',
      wordWrap: 'on',
      renderWhitespace: 'all',
      scrollBeyondLastLine: true,
    }
    await page.evaluate(
      async ({ customValue2 }) => {
        const m = await import('/src/api/config.ts')
        await m.configApi.set('editor', customValue2, 'shared')
      },
      { customValue2 },
    )
    await page.waitForTimeout(500)

    const callsAfter = (await getLoadDomainCalls(page)).length
    // 增量应恰好为 1（一次广播 → 一次 loadDomain,无重复注册）
    expect(callsAfter - callsBefore).toBe(1)

    // 预期 2：loadDomain 调用记录中 domain='editor' 出现至少 2 次（两次 set 触发两次广播）
    const loadCalls2 = await getLoadDomainCalls(page)
    const editorLoads = loadCalls2.filter((c) => c.domain === 'editor')
    expect(editorLoads.length).toBeGreaterThanOrEqual(2)

    // 清理：恢复 editor section 为 DEFAULT（避免污染后续测试）
    await deleteConfigSection(page, 'editor', 'shared')
  })
})
