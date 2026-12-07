/**
 * Phase 7 e2e 测试：工作区配置（per-user per-workspace，private scope + 三层合并）
 *
 * 覆盖用例（TC-03-01 ~ TC-03-09，参考 未公开的设计文档）：
 *   TC-03-01  User/Workspace tab 切换（UI）
 *   TC-03-02  三层合并 deepMerge（对象递归 / 数组标量整体覆盖）
 *   TC-03-03  工作区覆盖全局值
 *   TC-03-04  工作区退化（未设字段显示全局值 + 继承徽章）
 *   TC-03-05  DEFAULT 兜底（无全局无工作区时用 schema.default）
 *   TC-03-06  工作区切换重载（currentRootPath 变化触发重载）
 *   TC-03-07  section 命名 + private scope 落盘（真实后端 only）
 *   TC-03-08  private 不广播（真实后端 only）
 *   TC-03-09  resetDomain 恢复默认
 *
 * 实现校正（测试文档与实现的不一致，已在测试中校正）：
 *   - CSS 选择器使用 BEM 风格：.settings-view__tab / .settings-view__tab--active /
 *     .settings-view__form-scope / .settings-btn / .settings-btn--primary
 *     （非测试文档预期的 .settings-tab-user / .settings-tab-workspace / .inherited-badge）
 *   - 继承徽章使用 .setting-field__badge（非 .inherited-badge），文本为「继承」
 *   - 「恢复默认」按钮使用 .settings-btn（非 .settings-reset-btn），仅 workspace scope 下显示
 *   - boolean 控件用 toggle 按钮（.setting-field__toggle + --on），非 checkbox
 *   - SettingsTree 无 data-category 属性，用 .settings-tree__group-title 文本定位分组
 *
 * Mock 模式（默认运行）：
 *   - 覆盖 TC-03-01 ~ TC-03-06、TC-03-09（7 用例）
 *   - 三层合并通过 page.evaluate 动态 import useSettings 调用 loadDomain 验证返回值
 *   - 工作区配置通过 configApi.set('workspace/{hash}/editor', ..., 'private') 预置
 *   - Mock 已对齐后端广播逻辑：shared 广播 {section, scope}，private 静默不广播
 *
 * 真实后端模式（MELON_E2E_REAL_BACKEND=1）：
 *   - 额外覆盖 TC-03-07/08（private scope 落盘 + 不广播）
 *   - 需后端运行在 ws://127.0.0.1:9001
 *   - TC-03-07 通过 Node fs 读取 data/config/private/admin/workspace/{hash}/editor.json 验证落盘
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase7-workspace-config.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5174 npx playwright test e2e/phase7-workspace-config.spec.ts
 * 真实后端：MELON_E2E_REAL_BACKEND=1 npx playwright test e2e/phase7-workspace-config.spec.ts
 */
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

import { test, expect, type Page } from '@playwright/test'
import * as fs from 'fs'
import * as path from 'path'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase7-workspace-config.spec.ts')
const REAL_BACKEND = !!process.env.MELON_E2E_REAL_BACKEND
// 仓库根（由本规格文件位置推导）
const REPO_ROOT = path.resolve(__dirname, '../../..')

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

// ── 设置视图 helper ──

/**
 * 打开设置视图。
 * 优先尝试 Ctrl+, 快捷键（commands.json 中 open-settings 的 shortcut），失败回退到点击齿轮图标。
 */
async function openSettings(page: Page) {
  await page.keyboard.press('Control+Comma')
  try {
    await page.waitForSelector('.settings-view', { timeout: 3000 })
  } catch {
    await page.locator('.right-icon-bar .icon-btn[title="设置"]').click()
    await page.waitForSelector('.settings-view', { timeout: 10000 })
  }
  await page.waitForTimeout(500)
}

/**
 * 确保当前工作区已打开（Mock 模式下可能未自动打开，手动设置 currentRootPath）。
 * Workspace tab 的启用前置：canWorkspace = reg.scope==='workspace' && !!currentRootPath
 */
async function ensureWorkspace(page: Page, rootPath = REPO_ROOT) {
  await page.evaluate(
    async ({ rootPath }) => {
      const m = await import('/src/composables/useSettings.ts')
      m.useSettings().currentRootPath.value = rootPath
    },
    { rootPath },
  )
}

// ── 配置 helper（通过 Vite 动态 import 调用模块级单例 API）──

/** 计算 workspaceKey（djb2 哈希，8 位 hex） */
async function getWorkspaceKey(page: Page, rootPath: string): Promise<string> {
  return await page.evaluate(
    async ({ rootPath }) => {
      const m = await import('/src/api/config.ts')
      return m.workspaceKey(rootPath)
    },
    { rootPath },
  )
}

/** 读取某域合并后的值（三层合并：DEFAULT < 全局 shared < 工作区 private） */
async function loadDomain(page: Page, domain: string): Promise<Record<string, unknown>> {
  return await page.evaluate(
    async ({ domain }) => {
      const m = await import('/src/composables/useSettings.ts')
      return await m.useSettings().loadDomain(domain)
    },
    { domain },
  )
}

/** 写入某域某 scope（经 schema 校验 + 整体覆盖 + set 后 loadDomain + triggerApply） */
async function setDomain(
  page: Page,
  domain: string,
  value: Record<string, unknown>,
  scope: 'global' | 'workspace',
): Promise<void> {
  return await page.evaluate(
    async ({ domain, value, scope }) => {
      const m = await import('/src/composables/useSettings.ts')
      await m.useSettings().setDomain(domain, value, scope)
    },
    { domain, value, scope },
  )
}

/** 删除某域工作区覆盖（恢复到全局，先 get 判 null 避免 -32001） */
async function resetDomain(page: Page, domain: string): Promise<void> {
  return await page.evaluate(
    async ({ domain }) => {
      const m = await import('/src/composables/useSettings.ts')
      await m.useSettings().resetDomain(domain)
    },
    { domain },
  )
}

/** 直接通过 configApi 写入 section（绕过 schema 校验，用于预置测试数据） */
async function configSet(
  page: Page,
  section: string,
  value: Record<string, unknown>,
  scope: 'shared' | 'private',
): Promise<void> {
  return await page.evaluate(
    async ({ section, value, scope }) => {
      const m = await import('/src/api/config.ts')
      await m.configApi.set(section, value, scope)
    },
    { section, value, scope },
  )
}

/** 直接通过 configApi 读取 section（不存在返回 null） */
async function configGet(
  page: Page,
  section: string,
  scope: 'shared' | 'private',
): Promise<Record<string, unknown> | null> {
  return await page.evaluate(
    async ({ section, scope }) => {
      const m = await import('/src/api/config.ts')
      return await m.configApi.get(section, scope)
    },
    { section, scope },
  )
}

/** 直接通过 configApi 删除 section */
async function configDelete(
  page: Page,
  section: string,
  scope: 'shared' | 'private',
): Promise<void> {
  return await page.evaluate(
    async ({ section, scope }) => {
      const m = await import('/src/api/config.ts')
      // 清空场景：section 可能不存在（首次启动 / 已清空），Mock 层会抛 -32001
      // 真实后端语义：不存在时也返回 -32001 ERR_NOT_FOUND
      // 忽略 -32001（用于清理 helper），其他错误仍抛出
      try {
        await m.configApi.delete(section, scope)
      } catch (e: any) {
        if (e.code !== -32001) throw e
      }
    },
    { section, scope },
  )
}

/** 读取当前 currentRootPath */
async function getCurrentRootPath(page: Page): Promise<string | null> {
  return await page.evaluate(async () => {
    const m = await import('/src/composables/useSettings.ts')
    return m.useSettings().currentRootPath.value
  })
}

/** 设置当前 currentRootPath（模拟工作区切换） */
async function setCurrentRootPath(page: Page, rootPath: string | null): Promise<void> {
  await page.evaluate(
    async ({ rootPath }) => {
      const m = await import('/src/composables/useSettings.ts')
      m.useSettings().currentRootPath.value = rootPath
    },
    { rootPath },
  )
}

/** 读取 schema DEFAULT 值（从 settings-registry 取 editor 域 schema 生成） */
async function getEditorDefaults(page: Page): Promise<Record<string, unknown>> {
  return await page.evaluate(async () => {
    const reg = await import('/src/composables/settings-registry.ts')
    const editorReg = reg.settingsRegistry.getById('editor')
    if (!editorReg) return {}
    const d: Record<string, unknown> = {}
    for (const [k, s] of Object.entries(editorReg.schema)) {
      const schema = s as { type: string; default: unknown; properties?: Record<string, unknown> }
      if (schema.type === 'object' && schema.properties) {
        const nested: Record<string, unknown> = {}
        for (const [ck, cs] of Object.entries(schema.properties)) {
          nested[ck] = (cs as { default: unknown }).default
        }
        d[k] = nested
      } else {
        d[k] = schema.default
      }
    }
    return d
  })
}

// ════════════════════════════════════════════════════════════════════════════
// TC-03-01 ~ TC-03-06, TC-03-09 通用（Mock + 真实后端）
// ════════════════════════════════════════════════════════════════════════════

test.describe('Phase 7 工作区配置 - 通用', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await ensureWorkspace(page)
    await openSettings(page)
  })

  // TC-03-01: User/Workspace tab 切换（UI）
  test('TC-03-01 User/Workspace tab 切换', async ({ page }) => {
    // 选中编辑器域（scope=workspace 的域，启用 Workspace tab）
    await page.locator('.settings-tree__item').filter({ hasText: '编辑器' }).click()
    await page.waitForTimeout(500)

    // 验证顶部 tab 存在：User / Workspace
    const tabs = page.locator('.settings-view__tab')
    await expect(tabs).toHaveCount(2)
    await expect(tabs.nth(0)).toHaveText('User')
    await expect(tabs.nth(1)).toHaveText('Workspace')

    // Workspace tab 应可用（currentRootPath 已设置 + editor scope=workspace）
    await expect(tabs.nth(1)).not.toBeDisabled()

    // 初始 User tab 高亮
    await expect(tabs.nth(0)).toHaveClass(/settings-view__tab--active/)
    await expect(tabs.nth(1)).not.toHaveClass(/settings-view__tab--active/)

    // 表单 scope 徽章显示「全局」
    await expect(page.locator('.settings-view__form-scope')).toHaveText('全局')

    // 点击 Workspace tab
    await tabs.nth(1).click()
    await page.waitForTimeout(500)

    // Workspace tab 高亮，User tab 取消高亮
    await expect(tabs.nth(1)).toHaveClass(/settings-view__tab--active/)
    await expect(tabs.nth(0)).not.toHaveClass(/settings-view__tab--active/)

    // 表单 scope 徽章显示「工作区」
    await expect(page.locator('.settings-view__form-scope')).toHaveText('工作区')

    // 切回 User tab
    await tabs.nth(0).click()
    await page.waitForTimeout(500)

    // User tab 高亮恢复，scope 徽章恢复「全局」
    await expect(tabs.nth(0)).toHaveClass(/settings-view__tab--active/)
    await expect(tabs.nth(1)).not.toHaveClass(/settings-view__tab--active/)
    await expect(page.locator('.settings-view__form-scope')).toHaveText('全局')
  })

  // TC-03-02: 三层合并 deepMerge（对象递归 / 数组标量整体覆盖）
  test('TC-03-02 三层合并 deepMerge', async ({ page }) => {
    const rootPath = REPO_ROOT
    const wsKey = await getWorkspaceKey(page, rootPath)

    // 预置全局 editor（shared）：含 minimap 嵌套对象
    await configSet(page, 'editor', {
      fontSize: 14,
      tabSize: 4,
      minimap: { enabled: true, renderCharacters: false },
      lineNumbers: 'on',
    }, 'shared')

    // 预置工作区 editor（private）：tabSize 覆盖 + minimap.enabled 字段级覆盖
    await configSet(page, `workspace/${wsKey}/editor`, {
      tabSize: 2,
      minimap: { enabled: false },
    }, 'private')

    // 调用 loadDomain 验证三层合并结果
    const merged = await loadDomain(page, 'editor')

    // 工作区覆盖全局：tabSize=2
    expect(merged.tabSize).toBe(2)
    // 工作区未设，退化为全局：fontSize=14
    expect(merged.fontSize).toBe(14)
    // 工作区覆盖全局（minimap 对象内字段级覆盖）：minimap.enabled=false
    expect((merged.minimap as Record<string, unknown>).enabled).toBe(false)
    // 工作区 minimap 对象未含此字段，递归合并保留全局值：minimap.renderCharacters=false
    expect((merged.minimap as Record<string, unknown>).renderCharacters).toBe(false)
    // 工作区未设，退化为全局：lineNumbers='on'
    expect(merged.lineNumbers).toBe('on')

    // 清理
    await configDelete(page, 'editor', 'shared')
    await configDelete(page, `workspace/${wsKey}/editor`, 'private')
  })

  // TC-03-03: 工作区覆盖全局值
  test('TC-03-03 工作区覆盖全局值', async ({ page }) => {
    const rootPath = REPO_ROOT
    const wsKey = await getWorkspaceKey(page, rootPath)

    // 预置全局 editor.tabSize=4
    await configSet(page, 'editor', { tabSize: 4 }, 'shared')
    // 预置工作区 editor.tabSize=2（覆盖全局）
    await configSet(page, `workspace/${wsKey}/editor`, { tabSize: 2 }, 'private')

    // loadDomain 返回工作区覆盖值（三层合并后 tabSize=2）
    const merged = await loadDomain(page, 'editor')
    expect(merged.tabSize).toBe(2)

    // 选中编辑器域，触发 SettingsView loadCurrentDomain
    await page.locator('.settings-tree__item').filter({ hasText: '编辑器' }).click()
    await page.waitForTimeout(500)

    // User tab 下 tabSize 显示全局值 4
    const tabSizeField = page.locator('.setting-field', {
      has: page.locator('.setting-field__label', { hasText: 'tabSize' }),
    })
    await expect(tabSizeField.locator('.setting-field__input--number')).toHaveValue('4')

    // 切到 Workspace tab，tabSize 显示工作区值 2，无继承徽章（已覆盖）
    await page.locator('.settings-view__tab').nth(1).click()
    await page.waitForTimeout(500)
    await expect(tabSizeField.locator('.setting-field__input--number')).toHaveValue('2')
    await expect(tabSizeField.locator('.setting-field__badge')).toHaveCount(0)

    // 切回 User tab，tabSize 仍显示全局值 4
    await page.locator('.settings-view__tab').nth(0).click()
    await page.waitForTimeout(500)
    await expect(tabSizeField.locator('.setting-field__input--number')).toHaveValue('4')

    // 清理
    await configDelete(page, 'editor', 'shared')
    await configDelete(page, `workspace/${wsKey}/editor`, 'private')
  })

  // TC-03-04: 工作区退化（未设字段显示全局值 + 继承徽章）
  test('TC-03-04 工作区退化（继承徽章）', async ({ page }) => {
    const rootPath = REPO_ROOT
    const wsKey = await getWorkspaceKey(page, rootPath)

    // 预置全局 editor.fontSize=16
    await configSet(page, 'editor', { fontSize: 16 }, 'shared')
    // 工作区 editor 不含 fontSize（仅设 tabSize=2）
    await configSet(page, `workspace/${wsKey}/editor`, { tabSize: 2 }, 'private')

    // 选中编辑器域，切到 Workspace tab
    await page.locator('.settings-tree__item').filter({ hasText: '编辑器' }).click()
    await page.waitForTimeout(500)
    await page.locator('.settings-view__tab').nth(1).click()
    await page.waitForTimeout(500)

    // fontSize 字段显示全局值 16（非 DEFAULT 14，退化为全局而非 DEFAULT）
    const fontSizeField = page.locator('.setting-field', {
      has: page.locator('.setting-field__label', { hasText: 'fontSize' }),
    })
    await expect(fontSizeField.locator('.setting-field__input--number')).toHaveValue('16')

    // 字段右侧显示「继承」徽章（workspace tab 下未覆盖字段）
    await expect(fontSizeField.locator('.setting-field__badge')).toHaveText('继承')

    // 验证 loadDomain 返回 fontSize=16（全局值，非 DEFAULT 14）
    const merged = await loadDomain(page, 'editor')
    expect(merged.fontSize).toBe(16)

    // 清理
    await configDelete(page, 'editor', 'shared')
    await configDelete(page, `workspace/${wsKey}/editor`, 'private')
  })

  // TC-03-05: DEFAULT 兜底（无全局无工作区时用 schema.default）
  test('TC-03-05 DEFAULT 兜底', async ({ page }) => {
    const rootPath = REPO_ROOT
    const wsKey = await getWorkspaceKey(page, rootPath)

    // 清空全局与工作区 editor section（模拟首次启动未预置）
    await configDelete(page, 'editor', 'shared')
    await configDelete(page, `workspace/${wsKey}/editor`, 'private')

    // 调用 loadDomain，返回 DEFAULT 值（从 schema.default 生成）
    const merged = await loadDomain(page, 'editor')

    // 读取 schema DEFAULT 值用于对比
    const defaults = await getEditorDefaults(page)

    // 验证 merged 字段值 = schema.default（DEFAULT 兜底）
    // editor schema 默认值：fontSize=14, tabSize=4, insertSpaces=true
    expect(merged.fontSize).toBe(defaults.fontSize)
    expect(merged.tabSize).toBe(defaults.tabSize)
    expect(merged.insertSpaces).toBe(defaults.insertSpaces)

    // 验证具体 DEFAULT 值（editor schema 已知默认值）
    expect(merged.fontSize).toBe(14)
    expect(merged.tabSize).toBe(4)
    expect(merged.insertSpaces).toBe(true)
  })

  // TC-03-06: 工作区切换重载（currentRootPath 变化触发重载）
  test('TC-03-06 工作区切换重载', async ({ page }) => {
    const rootPathA = 'E:/ws/projectA'
    const rootPathB = 'E:/ws/projectB'
    const wsKeyA = await getWorkspaceKey(page, rootPathA)
    const wsKeyB = await getWorkspaceKey(page, rootPathB)

    // 预置全局 editor.tabSize=4（兜底）
    await configSet(page, 'editor', { tabSize: 4 }, 'shared')
    // 预置工作区 A editor.tabSize=2
    await configSet(page, `workspace/${wsKeyA}/editor`, { tabSize: 2 }, 'private')
    // 预置工作区 B editor.tabSize=4
    await configSet(page, `workspace/${wsKeyB}/editor`, { tabSize: 4 }, 'private')

    // 切到工作区 A，loadDomain 返回 tabSize=2（工作区 A 覆盖）
    await setCurrentRootPath(page, rootPathA)
    let merged = await loadDomain(page, 'editor')
    expect(merged.tabSize).toBe(2)

    // 切到工作区 B，loadDomain 返回 tabSize=4（工作区 B 覆盖）
    await setCurrentRootPath(page, rootPathB)
    merged = await loadDomain(page, 'editor')
    expect(merged.tabSize).toBe(4)

    // 验证 currentRootPath 已变化
    expect(await getCurrentRootPath(page)).toBe(rootPathB)

    // 验证 global-scope 域（appearance）不受工作区切换影响
    // appearance scope=global，loadDomain 不读 workspace section，切换 rootPath 后值不变
    await configSet(page, 'appearance', { theme: 'dark' }, 'shared')
    const appearanceBefore = await loadDomain(page, 'appearance')
    await setCurrentRootPath(page, rootPathA)
    const appearanceAfter = await loadDomain(page, 'appearance')
    expect(appearanceAfter.theme).toBe(appearanceBefore.theme)

    // 清理
    await configDelete(page, `workspace/${wsKeyA}/editor`, 'private')
    await configDelete(page, `workspace/${wsKeyB}/editor`, 'private')
    await configDelete(page, 'editor', 'shared')
    await configDelete(page, 'appearance', 'shared')
  })

  // TC-03-09: resetDomain 恢复默认
  test('TC-03-09 resetDomain 恢复默认', async ({ page }) => {
    const rootPath = REPO_ROOT
    const wsKey = await getWorkspaceKey(page, rootPath)

    // 预置全局 editor.tabSize=4
    await configSet(page, 'editor', { tabSize: 4 }, 'shared')
    // 预置工作区 editor.tabSize=2（覆盖）
    await configSet(page, `workspace/${wsKey}/editor`, { tabSize: 2 }, 'private')

    // 验证覆盖存在：loadDomain 返回 tabSize=2
    let merged = await loadDomain(page, 'editor')
    expect(merged.tabSize).toBe(2)

    // 验证工作区 section 存在
    let wsVal = await configGet(page, `workspace/${wsKey}/editor`, 'private')
    expect(wsVal).not.toBeNull()

    // 调用 resetDomain 删除工作区覆盖
    await resetDomain(page, 'editor')

    // loadDomain 退化为 DEFAULT + 全局：tabSize=4（全局值）
    merged = await loadDomain(page, 'editor')
    expect(merged.tabSize).toBe(4)

    // 验证工作区 section 已删除
    wsVal = await configGet(page, `workspace/${wsKey}/editor`, 'private')
    expect(wsVal).toBeNull()

    // 再次调用 resetDomain：get 返回 null，提前 return，不报错（避免 -32001）
    await expect(resetDomain(page, 'editor')).resolves.toBeUndefined()

    // 清理
    await configDelete(page, 'editor', 'shared')
  })
})

// ════════════════════════════════════════════════════════════════════════════
// TC-03-07/08 真实后端 only（gate：MELON_E2E_REAL_BACKEND=1）
// ════════════════════════════════════════════════════════════════════════════

test.describe('Phase 7 工作区配置 - 真实后端 only', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!REAL_BACKEND, '需 MELON_E2E_REAL_BACKEND=1 + 后端运行在 ws://127.0.0.1:9001')
    test.setTimeout(120000)
    await login(page)
    await ensureWorkspace(page)
    await openSettings(page)
  })

  // TC-03-07: section 命名 + private scope 落盘
  test('TC-03-07 section 命名 + private scope 落盘', async ({ page }) => {
    const rootPath = REPO_ROOT
    const wsKey = await getWorkspaceKey(page, rootPath)

    // 验证 workspaceKey 为 8 位 hex（djb2 哈希输出）
    expect(wsKey).toMatch(/^[0-9a-f]{8}$/)

    // 通过 setDomain 写入工作区配置（workspace scope -> private）
    // setDomain 内部：workspaceSection('editor', rootPath) = 'workspace/{wsKey}/editor'
    //                 resolveConfigScope('workspace') = 'private'
    await setDomain(page, 'editor', { tabSize: 3, fontSize: 14 }, 'workspace')

    // 通过 configApi.get 验证写入成功（section = workspace/{wsKey}/editor, scope=private）
    const val = await configGet(page, `workspace/${wsKey}/editor`, 'private')
    expect(val).toBeTruthy()
    expect(val!.tabSize).toBe(3)

    // 验证落盘文件存在：data/config/private/{username}/workspace/{wsKey}/editor.json
    // username=登录用户 由后端 source 注入到路径，不进 section
    const backendDataDir = path.resolve(__dirname, '../../../melon-sys/data')
    const filePath = path.join(
      backendDataDir,
      'config',
      'private',
      SPEC_USER,
      'workspace',
      wsKey,
      'editor.json',
    )
    expect(fs.existsSync(filePath)).toBe(true)

    // 验证文件内容（整体覆盖语义）
    const fileContent = JSON.parse(fs.readFileSync(filePath, 'utf-8'))
    expect(fileContent.tabSize).toBe(3)

    // section 不含 username（workspace/{wsKey}/editor，username 由后端 source 注入）
    // 验证 section 路径安全：wsKey 8 位 hex + domain 纯字母，通过 section_to_rel_path 校验

    // 清理
    await configDelete(page, `workspace/${wsKey}/editor`, 'private')
  })

  // TC-03-08: private 不广播（setDomain(workspace) 后本地立即 apply，不依赖 config/changed）
  test('TC-03-08 private 不广播', async ({ page }) => {
    const rootPath = REPO_ROOT
    const wsKey = await getWorkspaceKey(page, rootPath)
    const section = `workspace/${wsKey}/editor`

    // 监听 config/changed 通知，写 private scope 后观察是否收到广播
    const received = await page.evaluate(
      async ({ section }) => {
        const notifPromise = new Promise((resolve) => {
          const handler = (params: { section: string; scope: string }) => {
            if (params?.section === section) {
              resolve(params)
            }
          }
          ;(window as any).__rpcClient?.onNotification('config/changed', handler)
          // 5s 超时：private 静默不广播，超时后 resolve(null)
          setTimeout(() => resolve(null), 5000)
        })
        const configApi = await import('/src/api/config.ts')
        // 直接通过 configApi.set 写 private scope（后端 if scope=='shared' 守卫跳过广播）
        await configApi.configApi.set(section, { tabSize: 5 }, 'private')
        return notifPromise
      },
      { section },
    )

    // private scope 不应广播 config/changed
    expect(received).toBeNull()

    // 清理
    await configDelete(page, section, 'private')
  })
})
