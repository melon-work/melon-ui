/**
 * 顶栏随处搜索框 e2e：Double Shift 双击手势聚焦（utils/doubleShift.ts + App.vue 接线）。
 * 真实后端模式（需 ws://127.0.0.1:9001 + MELON_E2E_BASE_URL 指向的 vite 实例）。
 */
import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('titlebar-search.spec.ts')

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
}

test.describe.serial('顶栏随处搜索：Double Shift 聚焦', () => {
  test('连按两次 Shift 聚焦搜索框，输入直达；单次/夹键不触发', async ({ page }) => {
    await login(page)
    const search = page.locator('.search-input')
    await expect(search).toBeVisible()

    // 前置：单次 Shift 不聚焦
    await page.keyboard.press('Shift')
    await expect(search).not.toBeFocused()
    await page.keyboard.press('a') // 清手势计时，避免与下一段的 Shift 跨段配对

    // 夹键打断：Shift → a → Shift 不触发
    await page.keyboard.press('Shift')
    await page.keyboard.press('a')
    await page.keyboard.press('Shift')
    await expect(search).not.toBeFocused()
    await page.keyboard.press('a') // 清手势计时

    // 正式用例：连按两次 Shift → 聚焦
    await page.keyboard.press('Shift')
    await page.keyboard.press('Shift')
    await expect(search).toBeFocused()

    // 聚焦后键盘输入直达搜索框
    await page.keyboard.type('melon')
    await expect(search).toHaveValue('melon')

    // 双击再次触发 → 全选已有内容，重新输入直接覆盖
    await page.keyboard.press('Shift')
    await page.keyboard.press('Shift')
    await expect(search).toBeFocused()
    await page.keyboard.type('rs')
    await expect(search).toHaveValue('rs')
  })
})
