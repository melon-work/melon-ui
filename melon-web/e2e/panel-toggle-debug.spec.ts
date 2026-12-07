import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('panel-toggle-debug.spec.ts')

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

test('debug: bar toggle and close button', async ({ page }) => {
  await login(page)

  // 初始状态：left panel 收起（activeViews.left 启动默认 null，首屏聚焦欢迎页）
  const leftPanel = page.locator('.left-panel')
  const hasCollapsed = await leftPanel.evaluate(el => el.classList.contains('collapsed'))
  console.log('Initial left-panel collapsed:', hasCollapsed)

  // 点击项目按钮隐藏 panel
  const projectIcon = page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' })
  await projectIcon.click()
  await page.waitForTimeout(800)

  const hasCollapsedAfterToggle = await leftPanel.evaluate(el => el.classList.contains('collapsed'))
  console.log('After toggle collapsed:', hasCollapsedAfterToggle)

  // 再次点击项目按钮打开 panel
  await projectIcon.click()
  await page.waitForTimeout(800)

  const hasCollapsedAfterReopen = await leftPanel.evaluate(el => el.classList.contains('collapsed'))
  console.log('After reopen collapsed:', hasCollapsedAfterReopen)

  // 检查 left panel 内的关闭按钮
  const closeBtn = leftPanel.locator('.panel-close-btn').filter({ hasText: '×' })
  const closeBtnCount = await closeBtn.count()
  console.log('Left panel close button count:', closeBtnCount)

  if (closeBtnCount > 0) {
    await closeBtn.click()
    await page.waitForTimeout(800)

    const hasCollapsedAfterClose = await leftPanel.evaluate(el => el.classList.contains('collapsed'))
    console.log('After close collapsed:', hasCollapsedAfterClose)
  }

  // 检查 DOM 中所有 panel-close-btn 的数量（RightPanel 使用 v-show 后可能也有）
  const allCloseBtns = page.locator('.panel-close-btn')
  console.log('All close button count:', await allCloseBtns.count())
})
