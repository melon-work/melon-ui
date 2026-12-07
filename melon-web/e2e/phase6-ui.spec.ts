import { test, expect } from '@playwright/test'

/**
 * 阶段6 真实后端 UI e2e
 * 覆盖：命令面板（Ctrl+Shift+P / 搜索 / Enter 执行 / Esc 关闭）+ 通知 Bell/Center（渲染/弹出/空态/按钮/Esc 关闭）
 * 设计依据：未公开的设计文档 §3.1 / §3.5
 * 运行：PLAYWRIGHT_BASE_URL=http://localhost:5176 MELON_E2E_REAL_BACKEND=1 npx playwright test e2e/phase6-ui.spec.ts
 */
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5176'
const SPEC_USER = getSpecAccount('phase6-ui.spec.ts')

async function login(page: import('@playwright/test').Page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 15000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', { timeout: 15000 })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
  await page.waitForTimeout(800) // 等 ensureBuiltinKeybindings / 通知订阅就绪
}

test.describe('phase6-ui: 命令面板 + 通知系统（真实后端）', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.log(`[console error] ${msg.text()}`)
    })
    await login(page)
  })

  // TC-01-01: Ctrl+Shift+P 打开命令面板 + Esc 关闭
  test('TC-01-01 命令面板 Ctrl+Shift+P 打开 + Esc 关闭', async ({ page }) => {
    // 触发命令面板
    await page.keyboard.press('Control+Shift+KeyP')
    await expect(page.locator('.command-palette')).toBeVisible({ timeout: 3000 })
    await expect(page.locator('.palette-input')).toBeVisible()
    // 空查询应列出全部命令（按 category 分组）
    expect(await page.locator('.palette-item').count()).toBeGreaterThan(0)
    expect(await page.locator('.palette-category').count()).toBeGreaterThan(0)

    // 确保焦点在搜索框（onMounted setTimeout(0) focus 可能与时序竞争），再按 Esc
    await page.locator('.palette-input').click()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
    await expect(page.locator('.command-palette')).toHaveCount(0)
    console.log('✅ TC-01-01 PASSED')
  })

  // TC-01-02: 按 label 子串搜索过滤
  test('TC-01-02 命令面板搜索过滤（label 子串）', async ({ page }) => {
    await page.keyboard.press('Control+Shift+KeyP')
    await expect(page.locator('.palette-input')).toBeVisible({ timeout: 3000 })

    const beforeCnt = await page.locator('.palette-item').count()
    await page.locator('.palette-input').fill('保存')
    await page.waitForTimeout(300)

    const afterCnt = await page.locator('.palette-item').count()
    // 过滤后项数应 <= 全量，且至少含一条 label 含「保存」
    expect(afterCnt).toBeLessThanOrEqual(beforeCnt)
    expect(afterCnt).toBeGreaterThan(0)
    const labels = await page.locator('.palette-item .item-label').allTextContents()
    expect(labels.some((l) => l.includes('保存'))).toBe(true)
    console.log(`✅ TC-01-02 PASSED（${beforeCnt} -> ${afterCnt} 项含「保存」）`)
  })

  // TC-01-08: 无结果空态
  test('TC-01-08 命令面板无结果空态', async ({ page }) => {
    await page.keyboard.press('Control+Shift+KeyP')
    await expect(page.locator('.palette-input')).toBeVisible({ timeout: 3000 })
    await page.locator('.palette-input').fill('zzzznoexist')
    await page.waitForTimeout(300)

    await expect(page.locator('.palette-empty')).toBeVisible()
    expect(await page.locator('.palette-item').count()).toBe(0)
    console.log('✅ TC-01-08 PASSED')
  })

  // TC-01-05: Enter 执行命令（新建终端）
  test('TC-01-05 命令面板 Enter 执行（新建终端）', async ({ page }) => {
    await page.keyboard.press('Control+Shift+KeyP')
    await expect(page.locator('.palette-input')).toBeVisible({ timeout: 3000 })
    await page.locator('.palette-input').fill('新建终端')
    await page.waitForTimeout(300)

    // 选中第一项 + Enter 执行
    expect(await page.locator('.palette-item').count()).toBeGreaterThan(0)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(1000)

    // 命令面板关闭 + 终端视图出现（terminal.new 打开 bottom-left 终端）
    await expect(page.locator('.command-palette')).toHaveCount(0)
    const terminal = page.locator('[data-view-id="terminal"], .terminal-view')
    await expect(terminal.first()).toBeVisible({ timeout: 5000 })
    console.log('✅ TC-01-05 PASSED')
  })

  // TC-05-01: NotificationBell 在状态栏渲染
  test('TC-05-01 NotificationBell 渲染', async ({ page }) => {
    const bell = page.locator('.notification-bell')
    await expect(bell).toBeVisible({ timeout: 5000 })
    await expect(bell.locator('.bell-icon')).toBeVisible()
    // 初始无未读 -> 无徽章
    expect(await bell.locator('.bell-badge').count()).toBe(0)
    console.log('✅ TC-05-01 PASSED')
  })

  // TC-05-02 / TC-05-03 / TC-05-06: 点击 Bell 弹通知中心 + 空态 + Esc 关闭
  test('TC-05-02/03/06 通知中心弹出 + 空态 + Esc 关闭', async ({ page }) => {
    const bell = page.locator('.notification-bell')
    await expect(bell).toBeVisible({ timeout: 5000 })

    // 点击 Bell 弹出浮层（非 dialog，Bell 内嵌 popover）
    await bell.click()
    await page.waitForTimeout(400)
    await expect(page.locator('.notification-bell-popover')).toBeVisible({ timeout: 3000 })
    await expect(page.locator('.notification-center')).toBeVisible()
    await expect(page.locator('.nc-title')).toHaveText('通知中心')

    // 空态 + 按钮存在
    await expect(page.locator('.nc-empty')).toHaveText(/暂无通知/)
    await expect(page.locator('.nc-btn[title="全部已读"]')).toBeVisible()
    await expect(page.locator('.nc-btn[title="清空所有通知"]')).toBeVisible()

    // Esc 关闭浮层（Bell.handleKeydown 监听 Esc）
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
    await expect(page.locator('.notification-bell-popover')).toHaveCount(0)
    console.log('✅ TC-05-02/03/06 PASSED')
  })

  // TC-05-05: 全部已读 / 清空按钮可点击无错误
  test('TC-05-05 通知中心按钮点击无 JS 错误', async ({ page }) => {
    const errors: string[] = []
    const handler = (msg: import('@playwright/test').ConsoleMessage) => {
      if (msg.type() === 'error') errors.push(msg.text())
    }
    page.on('console', handler)

    await page.locator('.notification-bell').click()
    await expect(page.locator('.notification-center')).toBeVisible({ timeout: 3000 })

    // 点击全部已读 + 清空（空列表下也应无错）
    await page.locator('.nc-btn[title="全部已读"]').click()
    await page.waitForTimeout(200)
    await page.locator('.nc-btn[title="清空所有通知"]').click()
    await page.waitForTimeout(200)

    // 过滤掉无关的网络/跨域错误，只看与通知系统相关的
    const relevant = errors.filter((e) => /notification|nc-|useNotifications/i.test(e))
    expect(relevant).toHaveLength(0)
    console.log('✅ TC-05-05 PASSED')
  })
})
