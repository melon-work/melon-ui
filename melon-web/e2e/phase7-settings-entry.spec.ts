/**
 * Phase 7 e2e 测试：设置入口补全（Ctrl+, + 命令面板 + 齿轮 + 上次定位）
 *
 * 覆盖用例（TC-08-01 ~ TC-08-05，参考 未公开的设计文档）：
 *   TC-08-01  Ctrl+, 打开设置到 main（键盘快捷键 → matchShortcut → executeCommand → emitViewAction）
 *   TC-08-02  命令面板搜 open-settings 可搜到 + Enter 执行
 *   TC-08-03  齿轮入口保留（right-icon-bar.json 齿轮 action: view:settings:main，target=main）
 *   TC-08-04  设置打开定位上次分组（localStorage 'melon:settings:lastDomain' 跨会话恢复）
 *   TC-08-05  open-workspace-settings（可选增强，未实现 → test.skip）
 *
 * 实现校正（测试文档与实现的不一致，已在测试中校正）：
 *   - open-settings 命令 handlerType='action'（非文档预期的 'intent'），handler 在 App.vue 注册
 *     直接 emitViewAction({ viewId: 'settings', action: 'open', target: 'main' })
 *   - MainArea 标签页选择器为 .tab / .tab-title / .tab-close（无 .main-tab[data-view-id] 属性）
 *   - 齿轮按钮选择器为 .right-icon-bar .icon-btn[title="设置"]（无 data-action 属性）
 *   - 区分 "打开到 main" vs "打开到 right"：.main-area .settings-view 可见 / .right-panel .settings-view 不存在
 *   - TC-08-05：commands.json 未注册 open-workspace-settings，按 未公开的设计文档 §9 标注的「可选增强（MVP 可不做）」跳过
 *
 * Mock 模式（默认运行）：
 *   - 入口链路纯前端编排（快捷键匹配 + 命令路由 + 视图打开），Mock 模式等价于真实后端
 *   - localStorage 持久化通过 page.evaluate 读取/写入验证
 *
 * 真实后端模式（MELON_E2E_REAL_BACKEND=1）：
 *   - 同样适用（入口无后端依赖），TC-08-01 真实变体（用户覆盖 Ctrl+,）由 phase7-09 快捷键面板测试覆盖
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase7-settings-entry.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5174 npx playwright test e2e/phase7-settings-entry.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase7-settings-entry.spec.ts')

/** localStorage key（与 SettingsView.vue 内部常量保持一致） */
const LAST_DOMAIN_STORAGE_KEY = 'melon:settings:lastDomain'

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

// ── 设置入口 helper ──

/** 通过 Ctrl+, 快捷键打开设置（经 matchShortcut → executeCommand → emitViewAction） */
async function openSettingsViaShortcut(page: Page) {
  // Playwright 键码：Ctrl+, 对应 'Control+Comma'（注意是 Comma 而非 ,）
  await page.keyboard.press('Control+Comma')
  await page.waitForSelector('.settings-view', { timeout: 10000 })
  await page.waitForTimeout(500)
}

/** 通过命令面板打开设置（Ctrl+Shift+P → 输入查询 → 点击「打开设置」项） */
async function openSettingsViaPalette(page: Page, query: string) {
  await page.keyboard.press('Control+Shift+P')
  await expect(page.locator('.command-palette')).toBeVisible({ timeout: 5000 })
  await page.locator('.palette-input').fill(query)
  // 等待过滤结果稳定
  await page.waitForTimeout(300)
}

/** 通过右侧图标栏齿轮按钮打开设置（三段式 action: view:settings:main） */
async function openSettingsViaGear(page: Page) {
  await page.locator('.right-icon-bar .icon-btn[title="设置"]').click()
  await page.waitForSelector('.settings-view', { timeout: 10000 })
  await page.waitForTimeout(500)
}

/**
 * 关闭设置标签页（点击 main-area 中「设置」tab 的 × 按钮）。
 *
 * 注意：MainView 用 v-show（非 v-if）渲染所有 main 视图，关闭 tab 不会销毁 SettingsView
 * 组件，只是 display:none 隐藏。断言用 not.toBeVisible（检查 display:none），
 * 不能用 toHaveCount(0)（元素仍在 DOM 中）。tab 标签页本身会从 DOM 移除。
 */
async function closeSettingsTab(page: Page) {
  const settingsTab = page
    .locator('.main-area .tab')
    .filter({ has: page.locator('.tab-title', { hasText: '设置' }) })
    .first()
  await settingsTab.locator('.tab-close').click()
  // settings 视图 v-show=false（display:none），但元素仍在 DOM 中
  await expect(page.locator('.settings-view')).not.toBeVisible({ timeout: 5000 })
}

/** 读取 localStorage 中的 lastDomain */
async function getLastDomain(page: Page): Promise<string | null> {
  return await page.evaluate((key) => localStorage.getItem(key), LAST_DOMAIN_STORAGE_KEY)
}

/** 设置 localStorage 中的 lastDomain（用于测试未注册域回退场景） */
async function setLastDomain(page: Page, value: string) {
  await page.evaluate(
    ({ key, value }) => localStorage.setItem(key, value),
    { key: LAST_DOMAIN_STORAGE_KEY, value },
  )
}

// ════════════════════════════════════════════════════════════════════════════
// TC-08 设置入口（Ctrl+, + 命令面板 + 齿轮 + 上次定位）
// ════════════════════════════════════════════════════════════════════════════

test.describe('Phase 7 设置入口', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    // 清除 localStorage 避免用例间相互影响（TC-08-04 在测试内部自行设置）
    await page.evaluate((key) => localStorage.removeItem(key), LAST_DOMAIN_STORAGE_KEY)
  })

  // ── TC-08-01: Ctrl+, 打开设置到 main ──
  test('TC-08-01 Ctrl+, 打开设置到 main', async ({ page }) => {
    // 焦点不在任何 view-context 视图（focusedViewId=null），走全局 matchShortcut
    await openSettingsViaShortcut(page)

    // 验证：main 区域出现「设置」标签页
    const settingsTab = page
      .locator('.main-area .tab')
      .filter({ has: page.locator('.tab-title', { hasText: '设置' }) })
    await expect(settingsTab).toBeVisible()

    // 验证：SettingsView 渲染完成（左侧树 + 右侧表单 + 顶部搜索框就绪）
    await expect(page.locator('.settings-view')).toBeVisible()
    await expect(page.locator('.settings-view__search-input')).toBeVisible()
    await expect(page.locator('.settings-tree').first()).toBeVisible()
    await expect(page.locator('.settings-view__form-title')).toBeVisible()

    // 验证：设置打开到 main（非 right），.main-area 内有 .settings-view，.right-panel 内无
    await expect(page.locator('.main-area .settings-view')).toBeVisible()
    await expect(page.locator('.right-panel .settings-view')).toHaveCount(0)

    // 关闭设置标签页，验证标签页消失
    await closeSettingsTab(page)
    await expect(
      page.locator('.main-area .tab').filter({ has: page.locator('.tab-title', { hasText: '设置' }) }),
    ).toHaveCount(0)
  })

  // ── TC-08-02: 命令面板搜 open-settings 可搜到 ──
  test('TC-08-02 命令面板搜 open-settings 可搜到', async ({ page }) => {
    // 用「打开设置」精确匹配 label（避免「设置」子串匹配多义性）
    await openSettingsViaPalette(page, '打开设置')

    // 验证：命令面板结果中含 open-settings 命令
    const items = page.locator('.palette-results .palette-item')
    await expect(items.first()).toBeVisible({ timeout: 5000 })

    // 至少有一项 label 为「打开设置」
    const openSettingsItem = items.filter({ hasText: '打开设置' }).first()
    await expect(openSettingsItem).toBeVisible()

    // 验证：列表项显示 label + shortcut「Ctrl+,」（.item-shortcut）
    await expect(openSettingsItem.locator('.item-label')).toHaveText('打开设置')
    const shortcutText = await openSettingsItem.locator('.item-shortcut').textContent()
    expect(shortcutText).toContain('Ctrl+,')

    // 用 id 子串「open-settings」再搜一次，验证 id 完全匹配也能命中
    await page.locator('.palette-input').fill('open-settings')
    await page.waitForTimeout(300)
    const idMatchItem = page
      .locator('.palette-results .palette-item')
      .filter({ hasText: '打开设置' })
      .first()
    await expect(idMatchItem).toBeVisible()

    // Enter 执行 → 设置面板打开到 main，命令面板关闭
    await page.keyboard.press('Enter')
    await expect(page.locator('.command-palette')).toHaveCount(0, { timeout: 3000 })
    await expect(page.locator('.settings-view')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('.main-area .settings-view')).toBeVisible()
  })

  // ── TC-08-03: 齿轮入口保留（target=main）──
  test('TC-08-03 齿轮入口保留（target=main）', async ({ page }) => {
    // 验证：齿轮按钮渲染在右侧图标栏 bottom 区
    const gearBtn = page.locator('.right-icon-bar .icon-btn[title="设置"]')
    await expect(gearBtn).toBeVisible()
    // 齿轮位于 .icon-bar-bottom（与 Ctrl+, 入口殊途同归，target=main）
    await expect(page.locator('.right-icon-bar .icon-bar-bottom .icon-btn[title="设置"]')).toBeVisible()

    // 点击齿轮按钮（三段式 action: view:settings:main 解析为 target=main）
    await gearBtn.click()
    await expect(page.locator('.settings-view')).toBeVisible({ timeout: 10000 })

    // 验证：设置打开到 main（非 right），与 Ctrl+, 入口行为一致
    await expect(page.locator('.main-area .settings-view')).toBeVisible()
    await expect(page.locator('.right-panel .settings-view')).toHaveCount(0)

    // 验证：main 区域出现「设置」标签页
    const settingsTab = page
      .locator('.main-area .tab')
      .filter({ has: page.locator('.tab-title', { hasText: '设置' }) })
    await expect(settingsTab).toBeVisible()
  })

  // ── TC-08-04: 设置打开定位上次分组（localStorage 持久化）──
  test('TC-08-04 设置打开定位上次分组', async ({ page }) => {
    // 步骤 1：打开设置（localStorage 已在 beforeEach 清空，应回退首项）
    await openSettingsViaShortcut(page)

    // 步骤 2：在左侧分组树点击「终端」分组，切换 selectedDomain 到 'terminal'
    const terminalItem = page
      .locator('.settings-tree__item')
      .filter({ hasText: '终端' })
    await terminalItem.click()
    await page.waitForTimeout(500)

    // 验证：「终端」分组被选中（.settings-tree__item--active）
    await expect(terminalItem).toHaveClass(/settings-tree__item--active/)

    // 验证：右侧表单标题为「终端」
    await expect(page.locator('.settings-view__form-title')).toHaveText('终端')

    // 验证：localStorage 已持久化 selectedDomain='terminal'
    expect(await getLastDomain(page)).toBe('terminal')

    // 步骤 3：关闭设置标签页
    await closeSettingsTab(page)

    // 步骤 4：重新打开设置（Ctrl+,），验证左侧树默认选中「终端」（非首项「外观」）
    await openSettingsViaShortcut(page)

    // 验证：「终端」节点为 active（localStorage 恢复生效）
    const activeItem = page.locator('.settings-tree__item--active')
    await expect(activeItem).toBeVisible()
    const activeLabel = await activeItem.locator('.settings-tree__item-label').textContent()
    expect(activeLabel).toBe('终端')

    // 验证：右侧表单也同步切换到「终端」域
    await expect(page.locator('.settings-view__form-title')).toHaveText('终端')

    // ── 跨会话稳定验证：刷新页面后仍记得 ──
    // 关闭设置标签页 → 刷新页面 → 重新登录（reload 会重置 session）→ 重新打开设置 → 验证仍恢复「终端」
    await closeSettingsTab(page)
    await page.reload()
    // reload 后需重新登录（Mock 模式 session 不跨刷新保留）
    await login(page)
    await page.waitForTimeout(500)

    // 刷新后 localStorage 仍保留（跨会话持久化，localStorage 不随 session 重置）
    expect(await getLastDomain(page)).toBe('terminal')

    await openSettingsViaShortcut(page)
    const activeAfterReload = page.locator('.settings-tree__item--active')
    await expect(activeAfterReload).toBeVisible()
    const activeLabelAfterReload = await activeAfterReload
      .locator('.settings-tree__item-label')
      .textContent()
    expect(activeLabelAfterReload).toBe('终端')

    // ── 未注册域回退验证：localStorage 残留无效值时回退首项 ──
    // 注入未注册的 lastDomain（模拟旧版本残留）
    await setLastDomain(page, 'e2e-not-registered-domain')
    // reload 页面 + 重新登录，强制 SettingsView 重新挂载触发 loadInitialDomain
    // （MainView 用 v-show，普通 close+open 不会重新 onMounted，selectedDomain 保留旧值）
    await page.reload()
    await login(page)
    await page.waitForTimeout(500)
    // reload 后 localStorage 仍有无效值
    expect(await getLastDomain(page)).toBe('e2e-not-registered-domain')
    await openSettingsViaShortcut(page)

    // 验证：回退到注册表首项（loadInitialDomain 检测未注册 → fallback getAll()[0]）
    // 先查询 getAll()[0] 对应的 label（注册顺序由 import 顺序决定，不硬编码）
    const firstLabel = await page.evaluate(async () => {
      const m = await import('/src/composables/settings-registry.ts')
      const all = m.settingsRegistry.getAll()
      return all.length > 0 ? all[0].label : null
    })
    expect(firstLabel).toBeTruthy()

    const fallbackItem = page.locator('.settings-tree__item--active')
    await expect(fallbackItem).toBeVisible()
    const fallbackLabel = await fallbackItem.locator('.settings-tree__item-label').textContent()
    expect(fallbackLabel).toBe(firstLabel)
  })

  // ── TC-08-05: open-workspace-settings 命令（可选增强，未实现 → 跳过）──
  test('TC-08-05 open-workspace-settings 命令（可选增强，未实现）', async ({ page }) => {
    // commands.json 未注册 open-workspace-settings 命令，未公开的设计文档 §9 明确标注为
    // 「可选增强命令（MVP 可不做）」。本用例标注跳过，不影响阶段 7 主线验收。
    test.skip(true, 'commands.json 未注册 open-workspace-settings，phase7 未公开的设计文档 §9 标为可选增强（MVP 可不做）')

    // 以下为命令注册后的预期行为（保留作为实现后的验收参考）：
    // 1. 按 Ctrl+K 然后 Ctrl+S（chord 快捷键）触发 open-workspace-settings
    // 2. 设置面板打开到 main（同 TC-08-01）
    // 3. 顶部 User/Workspace tab 自动切换到 Workspace（.settings-view__tab--active 文本为 Workspace）
    // 4. 命令面板搜「工作区设置」可搜到（label 子串匹配）
    await page.waitForTimeout(0) // 占位，跳过后不会执行
  })
})
