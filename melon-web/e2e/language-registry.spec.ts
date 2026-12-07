/**
 * language-registry e2e 测试（Mock 模式）：加语言零代码
 *
 * 覆盖用例（未公开的设计文档）：
 *   TC-06-01 语言推断动态化：configApi.set 写 languages/go → config/changed 前缀路由
 *            → inferLanguageFromPath('main.go') 由 plaintext 变为 go（无需刷新页面）
 *   TC-06-02 C++ 注册表接入：infer('main.c')='cpp'、needsLsp('cpp')=true、
 *            normalize('cpp')='cpp'（高亮/LSP 断言在真实联调 04 覆盖）
 *   TC-06-03 SettingsView 语言列表：注册表派生（含 C/C++ 条目）
 *   TC-06-04 mock 初始数据：languages/* 预置与 DEFAULT_LANGUAGES 同源
 *
 * ★ 断言经 window.__melonLanguageRegistry DEV 钩子（useLanguageRegistry 模块注册），
 *   避免 page.evaluate 动态 import 撞上 HMR 分裂实例（phase8 P3 先例）。
 * ★ Mock 基线：mockConfigStore 初始为空 → loadLanguageRegistry 的 ensureBuiltinLanguages
 *   预置 DEFAULT_LANGUAGES 全量（App.vue ready 流程触发）。
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/language-registry.spec.ts --reporter=line
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('language-registry.spec.ts')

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
  await Promise.race([
    page.waitForSelector('.tree-content .tree-item', { timeout: 15000 }),
    page.waitForSelector('.project-panel .open-btn', { timeout: 15000 }),
    page.waitForSelector('.welcome-page', { timeout: 15000 }),
  ])
  await page.waitForTimeout(500)
}

/** 等待注册表加载完成（App.vue ready 流程的 loadLanguageRegistry 结束） */
async function waitForRegistry(page: Page) {
  await page.waitForFunction(
    () => {
      const reg = (window as any).__melonLanguageRegistry
      return reg && reg.serverLanguages().includes('rust')
    },
    undefined,
    { timeout: 15000 },
  )
}

test.describe('language-registry（Mock）', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await waitForRegistry(page)
  })

  test('TC-06-02 C++ 注册表接入（推断/needsLsp/归一）', async ({ page }) => {
    const cpp = await page.evaluate(() => {
      const reg = (window as any).__melonLanguageRegistry
      return {
        c: reg.infer('main.c'),
        cpp: reg.infer('util.cpp'),
        hpp: reg.infer('header.hpp'),
        needs: reg.needsLsp('cpp'),
        normalized: reg.normalize('cpp'),
      }
    })
    expect(cpp.c).toBe('cpp')
    expect(cpp.cpp).toBe('cpp')
    expect(cpp.hpp).toBe('cpp')
    expect(cpp.needs).toBe(true)
    expect(cpp.normalized).toBe('cpp')

    // 阶段5 语义回归：js 归一 typescript；toml 不走 LSP
    const legacy = await page.evaluate(() => {
      const reg = (window as any).__melonLanguageRegistry
      return {
        js: reg.infer('a.js'),
        jsNorm: reg.normalize('javascript'),
        tomlNeeds: reg.needsLsp('toml'),
        tomlInfer: reg.infer('x.toml'),
      }
    })
    expect(legacy.js).toBe('javascript')
    expect(legacy.jsNorm).toBe('typescript')
    expect(legacy.tomlNeeds).toBe(false)
    expect(legacy.tomlInfer).toBe('toml')
  })

  test('TC-06-01 加语言零代码：写 languages/go → 推断即时生效', async ({ page }) => {
    // 前置：go 仅有内置纯高亮条目（extensions 命中但无 lsp）
    const before = await page.evaluate(() => {
      const reg = (window as any).__melonLanguageRegistry
      return { infer: reg.infer('main.go'), needs: reg.needsLsp('go') }
    })
    expect(before.infer).toBe('go')
    expect(before.needs).toBe(false)

    // 写一份带 lsp 声明的 go 配置（configApi.set → Mock 广播 config/changed → 前缀路由热刷新）
    await page.evaluate(async () => {
      const { configApi } = await import('/src/api/config.ts')
      await configApi.set(
        'languages/go',
        {
          extensions: ['go'],
          lsp: {
            serverName: 'gopls',
            pathBin: 'gopls',
            spawnArgs: [],
            handles: ['go'],
            readyStrategy: 'initializeDone',
            binaryPath: '',
            enabled: true,
          },
        },
        'shared',
      )
    })
    // config/changed 异步派发 + 前缀路由 reload
    await page.waitForFunction(
      () => (window as any).__melonLanguageRegistry.needsLsp('go') === true,
      undefined,
      { timeout: 10000 },
    )
    const after = await page.evaluate(() => {
      const reg = (window as any).__melonLanguageRegistry
      return { infer: reg.infer('main.go'), needs: reg.needsLsp('go'), norm: reg.normalize('go') }
    })
    expect(after.infer).toBe('go')
    expect(after.needs).toBe(true)
    expect(after.norm).toBe('go')
  })

  test('TC-06-04 mock 初始数据：languages/* 预置内置默认', async ({ page }) => {
    const store = await page.evaluate(() => {
      const store = (window as any).__mockConfigStore as Map<string, unknown>
      return Array.from(store.keys()).filter((k) => k.startsWith('languages/')).sort()
    })
    // 内置 9 LSP 条目 + 4 纯高亮条目（DEFAULT_LANGUAGES 全量 ensure）
    const expected = [
      'languages/cpp',
      'languages/css',
      'languages/go',
      'languages/html',
      'languages/javascript',
      'languages/json',
      'languages/markdown',
      'languages/python',
      'languages/rust',
      'languages/toml',
      'languages/typescript',
      'languages/vue',
      'languages/yaml',
    ]
    expect(store).toEqual(expected)

    // rust 条目形状：extensions + lsp（binaryPath/enabled 补默认）
    const rust = await page.evaluate(() => {
      const store = (window as any).__mockConfigStore as Map<string, any>
      return store.get('languages/rust')?.value
    })
    expect(rust.extensions).toEqual(['rs'])
    expect(rust.lsp.serverName).toBe('rust-analyzer')
    expect(rust.lsp.binaryPath).toBe('')
    expect(rust.lsp.enabled).toBe(true)
    expect(rust.lsp.readyStrategy).toBe('rustAnalyzer')
  })

  test('TC-06-03 SettingsView 语言服务入口（每语言一域，useLanguageSettingsDomains 动态注册）', async ({
    page,
  }) => {
    // 命令面板打开设置视图
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('.command-palette', { timeout: 5000 })
    await page.fill('.command-palette input', '打开设置')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.settings-view', { timeout: 10000 })

    // 左侧树定位「语言服务」分组（settingsRegistry category=lsp，动态域自动进树）
    const treeNode = page.locator('.settings-view').locator('text=语言服务').first()
    await expect(treeNode).toBeVisible({ timeout: 5000 })

    // 分组下按语言出域节点（域 label = languageId）；rust 表单入口可直接编辑 lsp.binaryPath
    const rustItem = page.locator('.settings-view .settings-tree__item', { hasText: /^rust$/ })
    await expect(rustItem).toBeVisible({ timeout: 5000 })
    await rustItem.click()
    await expect(page.locator('.settings-view .setting-field__label', { hasText: 'binaryPath' })).toBeVisible()

    // 语言清单断言（注册表派生，与后端 reloadLanguages.loaded 对称）：7 内置 + cpp
    const langs = await page.evaluate(
      () => (window as any).__melonLanguageRegistry.serverLanguages().sort(),
    )
    expect(langs).toEqual([
      'cpp',
      'css',
      'html',
      'json',
      'python',
      'rust',
      'typescript',
      'vue',
    ])
  })
})
