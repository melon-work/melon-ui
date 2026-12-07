import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('panel-toggle-state.spec.ts')
const TEST_PROJECT_PATH = 'F:\\\\learn\\\\rust\\\\learn2\\\\learn2'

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

async function openProject(page, path: string) {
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

test('toggle left panel preserves project state', async ({ page }) => {
  await login(page)
  await openProject(page, TEST_PROJECT_PATH)

  // 验证项目已打开，文件树显示
  const treeLabels = await page.locator('.tree-content .tree-item .tree-label').allTextContents()
  expect(treeLabels).toContain('src')
  expect(treeLabels).toContain('Cargo.toml')

  // 点击 left icon bar 的项目按钮（📁 图标）隐藏 left panel
  const projectIcon = page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' })
  await projectIcon.click()
  await page.waitForTimeout(500)

  // 验证 left panel 被隐藏（PanelContainer 不可见）
  const leftPanel = page.locator('.left-panel')
  await expect(leftPanel).toHaveClass(/collapsed/)

  // 再次点击项目按钮打开 left panel
  await projectIcon.click()
  await page.waitForTimeout(800)

  // 验证 left panel 显示
  await expect(leftPanel).not.toHaveClass(/collapsed/)

  // 关键验证：项目状态保留，文件树仍然显示
  const treeLabelsAfter = await page.locator('.tree-content .tree-item .tree-label').allTextContents()
  expect(treeLabelsAfter).toContain('src')
  expect(treeLabelsAfter).toContain('Cargo.toml')

  // 不应该显示"没有打开的项目"
  const emptyState = page.locator('.project-panel .empty-state')
  await expect(emptyState).toHaveCount(0)

  console.log('✅ PASSED: toggle left panel preserves project state')
})
