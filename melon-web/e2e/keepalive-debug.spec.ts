import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('keepalive-debug.spec.ts')
const TEST_PROJECT_PATH = 'F:\\\\learn\\\\rust\\\\learn2\\\\learn2'

async function login(page: any) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', { timeout: 15000 })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
}

async function openProject(page: any, path: string) {
  // 启动默认收起面板：左面板收起时先点左侧图标栏 📁 展开（已展开则不动作，防误收起）
  if (await page.locator('.left-panel.collapsed').count()) {
    await page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' }).click()
  }
  const openBtn = page.locator('.project-panel .open-btn')
  await expect(openBtn).toBeVisible({ timeout: 10000 })
  await openBtn.click()
  const dialog = page.locator('.open-folder-dialog')
  await expect(dialog).toBeVisible({ timeout: 10000 })
  const pathInput = page.locator('.path-input')
  await pathInput.fill(path)
  await pathInput.press('Enter')
  await page.waitForSelector('.file-list .file-item', { timeout: 10000 })
  const confirmBtn = page.locator('.dialog-btn.primary').filter({ hasText: /打开/ })
  await expect(confirmBtn).toBeVisible()
  await confirmBtn.click()
  await expect(dialog).toHaveCount(0, { timeout: 10000 })
  await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
  await page.waitForTimeout(800)
}

test('debug: keepalive lifecycle', async ({ page }) => {
  const logs: string[] = []
  page.on('console', (msg: any) => {
    const text = `[${msg.type()}] ${msg.text()}`
    logs.push(text)
    console.log(text)
  })

  await login(page)
  await openProject(page, TEST_PROJECT_PATH)

  // 展开 src
  const srcNode = page.locator('.tree-content .tree-item').filter({ hasText: /^src$/ })
  await srcNode.click()
  await page.waitForTimeout(800)
  await expect(page.locator('.tree-content .tree-label').filter({ hasText: /^main\.rs$/ })).toBeVisible()

  console.log('--- BEFORE TOGGLE ---')

  // 点击项目按钮隐藏 left panel
  const projectIcon = page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' })
  await projectIcon.click()
  await page.waitForTimeout(1000)

  console.log('--- AFTER HIDE ---')
  logs.filter((l: string) => l.includes('ProjectPanel')).forEach((l: string) => console.log('HIDE LOG:', l))

  // 再次点击项目按钮打开 left panel
  await projectIcon.click()
  await page.waitForTimeout(1000)

  console.log('--- AFTER SHOW ---')
  logs.filter((l: string) => l.includes('ProjectPanel')).forEach((l: string) => console.log('SHOW LOG:', l))

  // 验证 src 是否仍然展开
  const mainRsAfter = page.locator('.tree-content .tree-label').filter({ hasText: /^main\.rs$/ })
  const isVisible = await mainRsAfter.isVisible().catch(() => false)
  console.log('main.rs visible after reopen:', isVisible)

  // 输出所有相关日志
  console.log('\n=== ALL PROJECTPANEL LOGS ===')
  logs.filter((l: string) => l.includes('ProjectPanel')).forEach((l: string) => console.log(l))
})
