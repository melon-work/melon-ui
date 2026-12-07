import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('view-display-strategy.spec.ts')

async function login(page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', { timeout: 15000 })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
}

test.describe('view 显示策略配置化', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  test('右栏设置齿轮 → 设置在 main 打开（open 语义，再点不关闭）', async ({ page }) => {
    await page.click('.right-icon-bar .icon-btn[title="设置"]')
    await expect(page.locator('.tabs-bar .tab:has-text("设置")')).toBeVisible({ timeout: 5000 })
    // 再点一次：open 语义聚焦而非 toggle 关闭
    await page.click('.right-icon-bar .icon-btn[title="设置"]')
    await expect(page.locator('.tabs-bar .tab:has-text("设置")')).toBeVisible()
  })

  test('Ctrl+, 打开设置跟随 views.json defaultTarget（main）', async ({ page }) => {
    await page.keyboard.press('Control+,')
    await expect(page.locator('.tabs-bar .tab:has-text("设置")')).toBeVisible({ timeout: 5000 })
  })

  test('关于 dialog 无框架 footer 按钮', async ({ page }) => {
    await page.click('.menu-toggle')
    await page.hover('.menu-label:has-text("帮助")')
    await page.click('.submenu-item:has-text("关于 Melon Work")')
    const box = page.locator('.dialog-box')
    await expect(box).toBeVisible({ timeout: 5000 })
    await expect(box.locator('.dialog-footer')).toHaveCount(0)
    await expect(box.locator('.dialog-btn')).toHaveCount(0)
  })

  test('open-folder dialog 自带按钮且宽度来自 views.json（640px）', async ({ page }) => {
    await page.click('.welcome-btn:has-text("打开文件夹")')
    const dialog = page.locator('.open-folder-dialog')
    await expect(dialog).toBeVisible({ timeout: 10000 })
    // 自带确认按钮（组件内，非框架 footer）
    await expect(dialog.locator('.dialog-btn.primary')).toHaveText('打开')
    await expect(dialog.locator('.dialog-btn').nth(1)).toHaveText('取消')
    // 宽度来自 views.json dialog.width
    const boxStyle = await page.locator('.dialog-box').first().getAttribute('style')
    expect(boxStyle).toContain('width: 640px')
    // 取消自关闭
    await dialog.locator('.dialog-btn').nth(1).click()
    await expect(dialog).toHaveCount(0)
  })
})
