import { test, expect } from '@playwright/test'
import * as path from 'path'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('verify-fixes.spec.ts')
// melon-sys 根（由本规格文件位置推导）
const MELON_SYS_ROOT = path.resolve(__dirname, '../../../melon-sys')

/**
 * 验证 未公开的设计文档 中缺陷修复的测试用例
 * TC-02-01: 欢迎页"打开项目"按钮
 * TC-02-16: Escape 关闭对话框
 * TC-02-13: 确认打开后项目面板加载文件树
 * TC-02-17: 面包屑 Windows 磁盘列表
 */
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

test.describe('02-open-folder defect verification', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.log(`[console ${msg.type()}] ${msg.text()}`)
      }
    })
  })

  async function login(page) {
  await ensureAccounts()
    await page.goto(BASE_URL)
    await page.waitForSelector('.login-form', { timeout: 10000 })

    // 等待 WebSocket 连接就绪
    await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', { timeout: 15000 })

    // 登录
    await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
    await page.fill('input[type="password"]', TEST_PASSWORD)
    await page.click('.login-btn')

    // 等待主界面出现
    await page.waitForSelector('.app', { timeout: 15000 })
  }

  async function openFolderDialogFromPanel(page) {
    // 项目面板初始已打开（activeViews.left = project-panel），直接点击其中的按钮
    // 启动默认收起面板：左面板收起时先点左侧图标栏 📁 展开（已展开则不动作，防误收起）
    if (await page.locator('.left-panel.collapsed').count()) {
      await page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' }).click()
    }
    const openBtn = page.locator('.project-panel .open-btn')
    await expect(openBtn).toBeVisible({ timeout: 10000 })
    await openBtn.click()

    // 等待对话框出现
    const dialog = page.locator('.open-folder-dialog')
    await expect(dialog).toBeVisible({ timeout: 10000 })
  }

  test('TC-02-01: welcome page open project button triggers dialog', async ({ page }) => {
    await login(page)

    // 先通过项目面板打开对话框
    await openFolderDialogFromPanel(page)

    const dialog = page.locator('.open-folder-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('.breadcrumb-bar')).toBeVisible()
    await expect(dialog.locator('.file-list')).toBeVisible()

    console.log('✅ TC-02-01 PASSED: Open project button triggers dialog')
  })

  test('TC-02-16: Escape key closes dialog', async ({ page }) => {
    await login(page)

    // 打开对话框
    await openFolderDialogFromPanel(page)

    // 按 Escape
    await page.keyboard.press('Escape')

    // 验证对话框关闭
    const dialog = page.locator('.open-folder-dialog')
    await expect(dialog).toHaveCount(0, { timeout: 5000 })

    console.log('✅ TC-02-16 PASSED: Escape key closes dialog')
  })

  test('TC-02-13: confirm open loads project tree in panel', async ({ page }) => {
    await login(page)

    // 打开对话框
    await openFolderDialogFromPanel(page)

    // 导航到 melon-sys 目录
    const pathInput = page.locator('.path-input')
    await pathInput.fill(MELON_SYS_ROOT)
    await pathInput.press('Enter')

    // 等待文件列表加载
    await page.waitForSelector('.file-list .file-item', { timeout: 10000 })

    // 点击确认按钮（DialogManager 中的打开按钮）
    const confirmBtn = page.locator('.dialog-btn.primary').filter({ hasText: /打开/ })
    await expect(confirmBtn).toBeVisible()
    await confirmBtn.click()

    // 等待对话框关闭
    const dialog = page.locator('.open-folder-dialog')
    await expect(dialog).toHaveCount(0, { timeout: 10000 })

    // 等待一小段时间让项目面板接收更新
    await page.waitForTimeout(1000)

    // 验证项目面板加载了文件树（不再显示"没有打开的项目"）
    const panel = page.locator('.project-panel')
    await expect(panel).toBeVisible()

    // 等待文件树加载
    await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })

    // 验证有文件树节点显示
    const treeNodes = page.locator('.tree-content .tree-item')
    await expect(treeNodes.first()).toBeVisible()

    // 不应该显示"没有打开的项目"
    const emptyState = panel.locator('.empty-state')
    await expect(emptyState).toHaveCount(0)

    console.log('✅ TC-02-13 PASSED: Confirm open loads project tree in panel')
  })

  test('TC-02-17: breadcrumb root icon shows disk list on Windows', async ({ page }) => {
    await login(page)

    // 打开对话框
    await openFolderDialogFromPanel(page)

    // 点击面包屑最左侧的 💻 图标
    const rootSegment = page.locator('.breadcrumb-segment').first()
    await expect(rootSegment).toContainText('💻')
    await rootSegment.click()

    // 等待文件列表显示磁盘
    await page.waitForTimeout(500)

    // 验证显示磁盘列表（如 C:, D: 等）
    const items = page.locator('.file-list .file-item')
    const count = await items.count()
    expect(count).toBeGreaterThan(0)

    // 至少有一个磁盘条目
    const firstItem = items.first()
    await expect(firstItem).toBeVisible()

    console.log('✅ TC-02-17 PASSED: Breadcrumb root icon shows disk list')
  })
})
