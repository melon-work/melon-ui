import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('debug-restore-hang.spec.ts')

test('debug restore documentOpened hang', async ({ page }) => {
  const logs: string[] = []
  page.on('console', (m) => {
    const text = `[${m.type()}] ${m.text()}`
    logs.push(text)
    console.log(text)
  })
  page.on('pageerror', (e) => logs.push(`PAGEERROR: ${e.message}`))

  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await ensureAccounts()
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')

  // 等待主界面或错误
  await page.waitForSelector('.app, .login-error', { timeout: 15000 })
  await page.waitForTimeout(3000)

  const tabs = await page.locator('.tabs-bar .tab').allTextContents()
  const activeTab = await page.locator('.tabs-bar .tab.active .tab-title').textContent().catch(() => null)
  const editorVisible = await page.locator('.editor-view').isVisible().catch(() => false)
  const emptyVisible = await page.locator('.main-view .empty').isVisible().catch(() => false)
  console.log('TABS:', tabs, 'ACTIVE:', activeTab, 'EDITOR:', editorVisible, 'EMPTY:', emptyVisible)
})
