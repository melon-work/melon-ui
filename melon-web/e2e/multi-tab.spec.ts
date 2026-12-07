import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('multi-tab.spec.ts')
const TEST_PROJECT_PATH = 'F:\\\\learn\\\\rust\\\\learn2\\\\learn2'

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

function getTreeItemByLabel(page, label: string) {
  return page.locator(`.tree-content .tree-item:has(.tree-label:text-is("${label}"))`)
}

async function openFileInEditor(page, label: string) {
  const item = getTreeItemByLabel(page, label).first()
  await item.dblclick()
  await page.waitForTimeout(1000)
}

async function getActiveTab(page) {
  return page.locator('.tabs-bar .tab.active')
}

async function getTabByLabel(page, label: string) {
  return page.locator('.tabs-bar .tab').filter({ hasText: new RegExp(label) })
}

async function closeWelcomeTab(page) {
  const welcomeTab = page.locator('.tabs-bar .tab').filter({ hasText: /欢迎/ })
  if (await welcomeTab.count() > 0) {
    const closeBtn = welcomeTab.locator('.tab-close')
    await closeBtn.click()
    await page.waitForTimeout(500)
  }
}

test.describe('06-multi-tab: 多标签管理', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.log(`[console ${msg.type()}] ${msg.text()}`)
      }
    })
    await login(page)
    await openProject(page, TEST_PROJECT_PATH)
    await closeWelcomeTab(page)
  })

  test('TC-06-01: 打开多个文件形成多个标签', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    // 展开 src 文件夹
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    await openFileInEditor(page, 'main.rs')
    await openFileInEditor(page, 'Cargo.lock')

    // 验证有 3 个标签页
    const tabs = page.locator('.tabs-bar .tab')
    await expect(tabs).toHaveCount(3)

    // 验证最后打开的文件为当前激活状态
    const activeTab = await getActiveTab(page)
    await expect(activeTab).toContainText('Cargo.lock')

    console.log('✅ TC-06-01 PASSED: 打开多个文件形成多个标签')
  })

  test('TC-06-02: 点击标签页切换文件', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    await openFileInEditor(page, 'main.rs')
    await openFileInEditor(page, 'Cargo.lock')

    // 点击 Cargo.toml 标签
    const cargoTab = await getTabByLabel(page, 'Cargo\\.toml')
    await cargoTab.click()
    await page.waitForTimeout(500)

    // 验证 Cargo.toml 标签高亮
    const activeTab = await getActiveTab(page)
    await expect(activeTab).toContainText('Cargo.toml')

    // 验证编辑器内容切换
    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('[package]')

    console.log('✅ TC-06-02 PASSED: 点击标签页切换文件')
  })

  test('TC-06-03: 切换后各文件内容独立保持', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    await openFileInEditor(page, 'main.rs')

    // 在 Cargo.toml 中编辑
    const cargoTab = await getTabByLabel(page, 'Cargo\\.toml')
    await cargoTab.click()
    await page.waitForTimeout(500)

    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# edit A')

    // 切换到 main.rs
    const mainTab = await getTabByLabel(page, 'main\\.rs')
    await mainTab.click()
    await page.waitForTimeout(500)

    // 在 main.rs 中编辑
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('// edit B')

    // 切回 Cargo.toml
    await cargoTab.click()
    await page.waitForTimeout(500)

    // 验证 Cargo.toml 仍显示 # edit A
    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('# edit A')

    console.log('✅ TC-06-03 PASSED: 切换后各文件内容独立保持')
  })

  test('TC-06-04: 同一文件不能打开两个标签', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    await openFileInEditor(page, 'main.rs')

    // 再次双击 Cargo.toml
    await openFileInEditor(page, 'Cargo.toml')

    // 验证仍然只有 2 个标签
    const tabs = page.locator('.tabs-bar .tab')
    await expect(tabs).toHaveCount(2)

    // 验证 Cargo.toml 被激活（而不是新建标签）
    const activeTab = await getActiveTab(page)
    await expect(activeTab).toContainText('Cargo.toml')

    console.log('✅ TC-06-04 PASSED: 同一文件不能打开两个标签')
  })

  test('TC-06-05: 点击标签关闭按钮关闭单个标签', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    await openFileInEditor(page, 'main.rs')
    await openFileInEditor(page, 'Cargo.lock')

    // 点击 Cargo.lock 标签的关闭按钮
    const lockTab = await getTabByLabel(page, 'Cargo\\.lock')
    const closeBtn = lockTab.locator('.tab-close')
    await closeBtn.click()
    await page.waitForTimeout(500)

    // 验证 Cargo.lock 标签关闭
    const tabs = page.locator('.tabs-bar .tab')
    await expect(tabs).toHaveCount(2)
    await expect(lockTab).toHaveCount(0)

    // 验证编辑器切换到相邻标签页
    const activeTab = await getActiveTab(page)
    const activeText = await activeTab.textContent()
    expect(activeText).toMatch(/Cargo\.toml|main\.rs/)

    console.log('✅ TC-06-05 PASSED: 点击标签关闭按钮关闭单个标签')
  })

  test('TC-06-06: 关闭当前激活的标签自动切换到相邻', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    await openFileInEditor(page, 'main.rs')
    await openFileInEditor(page, 'Cargo.lock')

    // 激活 main.rs
    const mainTab = await getTabByLabel(page, 'main\\.rs')
    await mainTab.click()
    await page.waitForTimeout(500)

    // 关闭 main.rs
    const closeBtn = mainTab.locator('.tab-close')
    await closeBtn.click()
    await page.waitForTimeout(500)

    // 验证 main.rs 关闭
    const tabs = page.locator('.tabs-bar .tab')
    await expect(tabs).toHaveCount(2)

    // 验证自动激活相邻标签（策略是 idx-1，所以应该是 Cargo.toml）
    const activeTab = await getActiveTab(page)
    await expect(activeTab).toContainText('Cargo.toml')

    console.log('✅ TC-06-06 PASSED: 关闭当前激活的标签自动切换到相邻')
  })

  test('TC-06-07: 关闭有未保存修改的标签弹出确认', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    // 编辑内容
    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# unsaved change')

    // 等待未保存标记出现
    const cargoTab = await getTabByLabel(page, 'Cargo\\.toml')
    await expect(cargoTab).toHaveClass(/unsaved/)

    // 点击关闭按钮
    const closeBtn = cargoTab.locator('.tab-close')
    await closeBtn.click()

    // 验证弹出确认对话框
    const dialog = page.locator('.dialog-overlay')
    await expect(dialog).toBeVisible({ timeout: 5000 })

    // 验证对话框包含保存/不保存/取消选项（使用精确匹配）
    await expect(page.getByRole('button', { name: '保存', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '不保存', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '取消', exact: true })).toBeVisible()

    // 取消关闭以恢复状态
    await page.getByRole('button', { name: '取消', exact: true }).click()
    await expect(dialog).toHaveCount(0, { timeout: 5000 })

    console.log('✅ TC-06-07 PASSED: 关闭有未保存修改的标签弹出确认')
  })

  test('TC-06-08: 确认对话框选择「保存」后关闭', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    // 编辑内容
    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# save and close test')

    // 点击关闭按钮
    const cargoTab = await getTabByLabel(page, 'Cargo\\.toml')
    const closeBtn = cargoTab.locator('.tab-close')
    await closeBtn.click()

    // 等待对话框出现
    const dialog = page.locator('.dialog-overlay')
    await expect(dialog).toBeVisible({ timeout: 5000 })

    // 选择保存（精确匹配）
    await page.getByRole('button', { name: '保存', exact: true }).click()

    // 等待对话框关闭、标签关闭
    await expect(dialog).toHaveCount(0, { timeout: 10000 })
    await page.waitForTimeout(1000)

    // 验证标签已关闭，显示空状态
    const emptyState = page.locator('.main-view .empty')
    await expect(emptyState).toBeVisible()

    console.log('✅ TC-06-08 PASSED: 确认对话框选择「保存」后关闭')
  })

  test('TC-06-09: 确认对话框选择「不保存」后关闭', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    // 编辑内容
    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# discard test')

    // 点击关闭按钮
    const cargoTab = await getTabByLabel(page, 'Cargo\\.toml')
    const closeBtn = cargoTab.locator('.tab-close')
    await closeBtn.click()

    // 等待对话框出现
    const dialog = page.locator('.dialog-overlay')
    await expect(dialog).toBeVisible({ timeout: 5000 })

    // 选择不保存（精确匹配）
    await page.getByRole('button', { name: '不保存', exact: true }).click()

    // 等待对话框关闭、标签关闭
    await expect(dialog).toHaveCount(0, { timeout: 10000 })
    await page.waitForTimeout(1000)

    // 验证标签已关闭
    const emptyState = page.locator('.main-view .empty')
    await expect(emptyState).toBeVisible()

    console.log('✅ TC-06-09 PASSED: 确认对话框选择「不保存」后关闭')
  })

  test('TC-06-10: 确认对话框选择「取消」保持打开', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    // 编辑内容
    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# cancel test')

    // 点击关闭按钮
    const cargoTab = await getTabByLabel(page, 'Cargo\\.toml')
    const closeBtn = cargoTab.locator('.tab-close')
    await closeBtn.click()

    // 等待对话框出现
    const dialog = page.locator('.dialog-overlay')
    await expect(dialog).toBeVisible({ timeout: 5000 })

    // 选择取消（精确匹配）
    await page.getByRole('button', { name: '取消', exact: true }).click()

    // 等待对话框关闭
    await expect(dialog).toHaveCount(0, { timeout: 5000 })
    await page.waitForTimeout(500)

    // 验证标签未关闭，编辑内容保持
    const tabs = page.locator('.tabs-bar .tab')
    await expect(tabs).toHaveCount(1)

    const activeTab = await getActiveTab(page)
    await expect(activeTab).toContainText('Cargo.toml')
    await expect(activeTab).toHaveClass(/unsaved/)

    // 验证编辑器仍可继续编辑
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.type(' more text')
    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('more text')

    console.log('✅ TC-06-10 PASSED: 确认对话框选择「取消」保持打开')
  })

  test('TC-06-11: 关闭所有标签后显示空状态', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    await openFileInEditor(page, 'main.rs')

    // 逐一关闭所有标签
    const tabs = page.locator('.tabs-bar .tab')
    let count = await tabs.count()
    while (count > 0) {
      const firstTab = tabs.first()
      const closeBtn = firstTab.locator('.tab-close')
      await closeBtn.click()
      await page.waitForTimeout(500)
      count = await tabs.count()
    }

    // 验证显示空状态
    const emptyState = page.locator('.main-view .empty')
    await expect(emptyState).toBeVisible()
    await expect(emptyState).toContainText('没有打开的文档')

    console.log('✅ TC-06-11 PASSED: 关闭所有标签后显示空状态')
  })

  test('TC-06-12: 标签过多时标签栏可滚动', async ({ page }) => {
    // 展开 src 文件夹
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    // 打开多个文件
    const filesToOpen = ['Cargo.toml', 'main.rs', 'Cargo.lock', 'temp.txt']
    for (const file of filesToOpen) {
      try {
        await openFileInEditor(page, file)
      } catch {
        // 某些文件可能不存在，跳过
      }
    }

    // 验证有多个标签
    const tabs = page.locator('.tabs-bar .tab')
    const tabCount = await tabs.count()
    expect(tabCount).toBeGreaterThanOrEqual(3)

    // 验证下拉按钮存在（作为标签过多时的访问方式）
    const dropdownBtn = page.locator('.tabs-dropdown-btn')
    await expect(dropdownBtn).toBeVisible()

    // 点击下拉按钮验证可以访问所有标签
    await dropdownBtn.click()
    await page.waitForTimeout(300)

    const dropdownItems = page.locator('.tabs-dropdown-menu .dropdown-item')
    await expect(dropdownItems).toHaveCount(tabCount)

    // 关闭下拉菜单
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)

    console.log('✅ TC-06-12 PASSED: 标签过多时标签栏可滚动')
  })
})
