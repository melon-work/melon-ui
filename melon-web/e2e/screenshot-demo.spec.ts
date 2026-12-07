import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const SPEC_USER = getSpecAccount('screenshot-demo.spec.ts')
test('screenshot login page', async ({ page }) => {
  await page.goto('http://localhost:5173/')
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.screenshot({ path: 'e2e/screenshots/01-login.png', fullPage: false })
})

test('screenshot main page with open folder dialog', async ({ page }) => {
  await page.goto('http://localhost:5173/')
  await ensureAccounts()
  await page.waitForSelector('.login-form', { timeout: 10000 })

  // 阶段 13 登录表单：地址输入在用户名之前，不可再用 inputs[0]/inputs[1] 索引
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.center-column', { timeout: 15000 })

  await page.screenshot({ path: 'e2e/screenshots/02-main.png', fullPage: false })

  // 打开文件夹对话框
  await page.click('button:has-text("打开项目")')
  await page.waitForSelector('.open-folder-dialog', { timeout: 10000 })
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'e2e/screenshots/03-open-folder-home.png', fullPage: false })

  // 点击根面包屑进入磁盘列表
  await page.click('.breadcrumb-segment:first-child')
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'e2e/screenshots/04-drive-list.png', fullPage: false })

  // 双击 C: 盘
  const cDrive = page.locator('.file-item').filter({ hasText: 'C:' })
  await cDrive.dblclick()
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'e2e/screenshots/05-c-drive.png', fullPage: false })
})
