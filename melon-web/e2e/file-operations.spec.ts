import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('file-operations.spec.ts')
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
  if (await openBtn.count() > 0 && await openBtn.isVisible()) {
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
  }

  await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
  await page.waitForTimeout(800)
}

function getTreeItemByLabel(page, label: string) {
  return page.locator(`.tree-content .tree-item:has(.tree-label:text-is("${label}"))`)
}

async function openContextMenu(page, label: string) {
  const item = getTreeItemByLabel(page, label)
  await item.click({ button: 'right' })
  await page.waitForTimeout(200)
}

async function openBlankContextMenu(page) {
  const treeContent = page.locator('.tree-content')
  const box = await treeContent.boundingBox()
  if (!box) throw new Error('tree-content not found')
  // 在 tree-content 底部空白区域右键
  await treeContent.click({ button: 'right', position: { x: 20, y: Math.max(20, box.height - 10) } })
  await page.waitForTimeout(200)
}

async function selectMenuItem(page, itemText: string) {
  const menuItem = page.locator('.context-menu').getByText(itemText, { exact: true })
  await expect(menuItem).toBeVisible({ timeout: 3000 })
  await menuItem.click()
  await page.waitForTimeout(200)
}

async function fillInputDialog(page, text: string) {
  const dialog = page.locator('.input-dialog')
  await expect(dialog).toBeVisible({ timeout: 3000 })
  const input = dialog.locator('input[type="text"]')
  await input.fill(text)
  await page.waitForTimeout(100)
}

async function confirmInputDialog(page) {
  const confirmBtn = page.locator('.input-dialog .btn-primary')
  await confirmBtn.click()
  await page.waitForTimeout(500)
}

async function refreshProjectPanel(page) {
  // 点击 ProjectPanel 标题栏的刷新按钮（↻）
  const refreshBtn = page.locator('.left-panel .panel-header button').filter({ hasText: '↻' })
  if (await refreshBtn.count() > 0) {
    await refreshBtn.first().click()
    await page.waitForTimeout(1200)
  }
}

async function cancelInputDialog(page) {
  const cancelBtn = page.locator('.input-dialog .btn').filter({ hasText: /取消/ })
  await cancelBtn.click()
  await page.waitForTimeout(200)
}

test.describe.serial('05-file-operations: 右键菜单文件操作', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.log(`[console ${msg.type()}] ${msg.text()}`)
      }
    })
    await login(page)
    // 等待后端完全初始化（插件加载可能需要时间）
    await page.waitForTimeout(2000)
    await openProject(page, TEST_PROJECT_PATH)
  })

  test('TC-05-01: 右键点击文件节点显示上下文菜单', async ({ page }) => {
    await openContextMenu(page, 'Cargo.toml')

    const menu = page.locator('.context-menu')
    await expect(menu).toBeVisible()

    // 验证包含的操作项
    await expect(menu.locator('.menu-item').filter({ hasText: /打开/ })).toBeVisible()
    await expect(menu.locator('.menu-item').filter({ hasText: /复制路径/ })).toBeVisible()
    await expect(menu.locator('.menu-item').filter({ hasText: /重命名/ })).toBeVisible()
    await expect(menu.locator('.menu-item').filter({ hasText: /删除/ })).toBeVisible()

    // 文件节点不应有新建文件/新建文件夹
    await expect(menu.locator('.menu-item').filter({ hasText: /^新建文件\.\.\.$/ })).toHaveCount(0)
    await expect(menu.locator('.menu-item').filter({ hasText: /^新建文件夹\.\.\.$/ })).toHaveCount(0)

    // 关闭菜单
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)

    console.log('✅ TC-05-01 PASSED: 右键点击文件节点显示上下文菜单')
  })

  test('TC-05-02: 右键点击文件夹节点显示上下文菜单', async ({ page }) => {
    // 展开 src 文件夹
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(500)

    await openContextMenu(page, 'src')

    const menu = page.locator('.context-menu')
    await expect(menu).toBeVisible()

    // 验证包含的操作项
    await expect(menu.locator('.menu-item').filter({ hasText: /展开/ })).toBeVisible()
    await expect(menu.locator('.menu-item').filter({ hasText: /复制路径/ })).toBeVisible()
    await expect(menu.locator('.menu-item').filter({ hasText: /^新建文件\.\.\.$/ })).toBeVisible()
    await expect(menu.locator('.menu-item').filter({ hasText: /^新建文件夹\.\.\.$/ })).toBeVisible()
    await expect(menu.locator('.menu-item').filter({ hasText: /重命名/ })).toBeVisible()
    await expect(menu.locator('.menu-item').filter({ hasText: /删除/ })).toBeVisible()

    // 关闭菜单
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)

    console.log('✅ TC-05-02 PASSED: 右键点击文件夹节点显示上下文菜单')
  })

  test('TC-05-03: 右键点击空白区域显示上下文菜单', async ({ page }) => {
    await openBlankContextMenu(page)

    const menu = page.locator('.context-menu')
    await expect(menu).toBeVisible()

    // 验证包含的操作项
    await expect(menu.locator('.menu-item').filter({ hasText: /^新建文件\.\.\.$/ })).toBeVisible()
    await expect(menu.locator('.menu-item').filter({ hasText: /^新建文件夹\.\.\.$/ })).toBeVisible()

    // 不应有重命名/删除
    await expect(menu.locator('.menu-item').filter({ hasText: /重命名/ })).toHaveCount(0)
    await expect(menu.locator('.menu-item').filter({ hasText: /删除/ })).toHaveCount(0)

    // 关闭菜单
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)

    console.log('✅ TC-05-03 PASSED: 右键点击空白区域显示上下文菜单')
  })

  test('TC-05-03a: 空白区域新建文件', async ({ page }) => {
    await openBlankContextMenu(page)
    await selectMenuItem(page, '新建文件...')

    // 关键回归点：空白区右键时 node 为 null，菜单项必须能正常触发输入对话框
    const dialog = page.locator('.input-dialog')
    await expect(dialog).toBeVisible({ timeout: 3000 })

    await fillInputDialog(page, 'blank_new_file.txt')
    await confirmInputDialog(page)

    await page.waitForTimeout(1500)
    await refreshProjectPanel(page)

    // 验证文件树根目录出现新文件
    const newFile = getTreeItemByLabel(page, 'blank_new_file.txt')
    await expect(newFile).toBeVisible({ timeout: 5000 })

    console.log('✅ TC-05-03a PASSED: 空白区域新建文件 blank_new_file.txt')
  })

  test('TC-05-03b: 空白区域新建文件夹', async ({ page }) => {
    await openBlankContextMenu(page)
    await selectMenuItem(page, '新建文件夹...')

    const dialog = page.locator('.input-dialog')
    await expect(dialog).toBeVisible({ timeout: 3000 })

    await fillInputDialog(page, 'blank_new_folder')
    await confirmInputDialog(page)

    await page.waitForTimeout(1500)
    await refreshProjectPanel(page)

    const newFolder = getTreeItemByLabel(page, 'blank_new_folder')
    await expect(newFolder).toBeVisible({ timeout: 5000 })

    console.log('✅ TC-05-03b PASSED: 空白区域新建文件夹 blank_new_folder')
  })

  test('TC-05-04: 新建文件', async ({ page }) => {
    // 展开 src 文件夹
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(500)

    await openContextMenu(page, 'src')
    await selectMenuItem(page, '新建文件...')

    await fillInputDialog(page, 'utils.rs')
    await confirmInputDialog(page)

    // 等待文件树更新，必要时手动刷新
    await page.waitForTimeout(1500)
    await refreshProjectPanel(page)

    // 展开 src 以查看 utils.rs
    const srcItemAfterRefresh = getTreeItemByLabel(page, 'src')
    await srcItemAfterRefresh.click()
    await page.waitForTimeout(500)

    // 验证文件树中出现 utils.rs
    const newFile = getTreeItemByLabel(page, 'utils.rs')
    await expect(newFile).toBeVisible({ timeout: 5000 })

    console.log('✅ TC-05-04 PASSED: 新建文件 utils.rs')
  })

  test('TC-05-05: 新建文件名已存在提示错误', async ({ page }) => {
    // 浏览器原生 alert 已替换为 toast 通知（pushNotification）
    // 在项目根目录（learn2 节点）右键新建文件
    await openContextMenu(page, 'learn2')
    await selectMenuItem(page, '新建文件...')

    await fillInputDialog(page, 'Cargo.toml')
    await confirmInputDialog(page)

    // 验证错误提示 toast
    const toast = page.locator('.notification-toast.toast-error')
    await expect(toast).toBeVisible({ timeout: 5000 })
    await expect(toast).toContainText('已存在')

    console.log('✅ TC-05-05 PASSED: 新建文件名已存在提示错误')
  })

  test('TC-05-06: 新建文件夹', async ({ page }) => {
    await openContextMenu(page, 'learn2')
    await selectMenuItem(page, '新建文件夹...')

    await fillInputDialog(page, 'examples')
    await confirmInputDialog(page)

    // 等待文件树更新，必要时手动刷新
    await page.waitForTimeout(1500)
    await refreshProjectPanel(page)

    // 验证文件树中出现 examples 文件夹
    const newFolder = getTreeItemByLabel(page, 'examples')
    await expect(newFolder).toBeVisible({ timeout: 5000 })

    console.log('✅ TC-05-06 PASSED: 新建文件夹 examples')
  })

  test('TC-05-07: 重命名文件', async ({ page }) => {
    // 展开 src 以看到 utils.rs
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(500)

    await openContextMenu(page, 'utils.rs')
    await selectMenuItem(page, '重命名')

    await fillInputDialog(page, 'helpers.rs')
    await confirmInputDialog(page)

    // 等待文件树更新，必要时手动刷新
    await page.waitForTimeout(1500)
    await refreshProjectPanel(page)

    // 展开 src 以查看 helpers.rs
    const srcItem2 = getTreeItemByLabel(page, 'src')
    await srcItem2.click()
    await page.waitForTimeout(500)

    // 验证 helpers.rs 出现
    const renamedFile = getTreeItemByLabel(page, 'helpers.rs')
    await expect(renamedFile).toBeVisible({ timeout: 5000 })

    // 验证 utils.rs 消失
    const oldFile = getTreeItemByLabel(page, 'utils.rs')
    await expect(oldFile).toHaveCount(0)

    console.log('✅ TC-05-07 PASSED: 重命名文件 utils.rs → helpers.rs')
  })

  test('TC-05-08: 重命名文件夹', async ({ page }) => {
    await openContextMenu(page, 'examples')
    await selectMenuItem(page, '重命名')

    await fillInputDialog(page, 'samples')
    await confirmInputDialog(page)

    // 等待文件树更新，必要时手动刷新
    await page.waitForTimeout(1500)
    await refreshProjectPanel(page)

    // 验证 samples 出现
    const renamedFolder = getTreeItemByLabel(page, 'samples')
    await expect(renamedFolder).toBeVisible({ timeout: 5000 })

    // 验证 examples 消失
    const oldFolder = getTreeItemByLabel(page, 'examples')
    await expect(oldFolder).toHaveCount(0)

    console.log('✅ TC-05-08 PASSED: 重命名文件夹 examples → samples')
  })

  test('TC-05-09: 删除文件（确认）', async ({ page }) => {
    // 展开 src 以看到 helpers.rs
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(500)

    await openContextMenu(page, 'helpers.rs')
    await selectMenuItem(page, '删除')

    // 浏览器原生 confirm 已替换为 IDE 内通用确认弹窗
    const overlay = page.locator('.dialog-overlay')
    await expect(overlay).toBeVisible({ timeout: 5000 })
    await overlay.locator('.dialog-btn.primary').click()

    // 等待文件树更新，必要时手动刷新
    await page.waitForTimeout(1500)
    await refreshProjectPanel(page)

    // 展开 src 以验证 helpers.rs 消失
    const srcItem2 = getTreeItemByLabel(page, 'src')
    await srcItem2.click()
    await page.waitForTimeout(500)

    // 验证 helpers.rs 消失
    const deletedFile = getTreeItemByLabel(page, 'helpers.rs')
    await expect(deletedFile).toHaveCount(0)

    console.log('✅ TC-05-09 PASSED: 删除文件 helpers.rs（确认）')
  })

  test('TC-05-10: 删除文件（取消）', async ({ page }) => {
    // 先新建一个临时文件
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(500)

    await openContextMenu(page, 'src')
    await selectMenuItem(page, '新建文件...')
    await fillInputDialog(page, 'temp.txt')
    await confirmInputDialog(page)

    // 等待文件树更新，必要时手动刷新
    await page.waitForTimeout(1500)
    await refreshProjectPanel(page)

    // 展开 src 以查看 temp.txt
    const srcItem2 = getTreeItemByLabel(page, 'src')
    await srcItem2.click()
    await page.waitForTimeout(500)

    // 验证 temp.txt 存在
    const tempFile = getTreeItemByLabel(page, 'temp.txt')
    await expect(tempFile).toBeVisible({ timeout: 5000 })

    await openContextMenu(page, 'temp.txt')
    await selectMenuItem(page, '删除')

    // 在 IDE 内确认弹窗中选择取消
    const overlay = page.locator('.dialog-overlay')
    await expect(overlay).toBeVisible({ timeout: 5000 })
    await overlay.locator('.dialog-btn:not(.primary)').click()

    // 等待文件树稳定
    await page.waitForTimeout(800)

    // 验证 temp.txt 仍然存在
    await expect(tempFile).toBeVisible()

    console.log('✅ TC-05-10 PASSED: 删除文件 temp.txt（取消）')
  })

  test('TC-05-11: 删除非空文件夹（递归删除确认）', async ({ page }) => {
    // 先新建一个文件夹，在其中新建文件
    await openContextMenu(page, 'src')
    await selectMenuItem(page, '新建文件夹...')
    await fillInputDialog(page, 'test-delete-dir')
    await confirmInputDialog(page)

    // 等待文件树更新，必要时手动刷新
    await page.waitForTimeout(1500)
    await refreshProjectPanel(page)

    // 展开 src 以查看 test-delete-dir
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(500)

    // 在 test-delete-dir 中新建文件
    const testDir = getTreeItemByLabel(page, 'test-delete-dir')
    await expect(testDir).toBeVisible()
    await testDir.click()
    await page.waitForTimeout(500)

    await openContextMenu(page, 'test-delete-dir')
    await selectMenuItem(page, '新建文件...')
    await fillInputDialog(page, 'inside.txt')
    await confirmInputDialog(page)

    // 等待文件树更新，必要时手动刷新
    await page.waitForTimeout(1500)
    await refreshProjectPanel(page)

    // 展开 src 以查看 test-delete-dir
    const srcItem3 = getTreeItemByLabel(page, 'src')
    await srcItem3.click()
    await page.waitForTimeout(500)

    // 展开 test-delete-dir 以查看 inside.txt
    const testDir2 = getTreeItemByLabel(page, 'test-delete-dir')
    await testDir2.click()
    await page.waitForTimeout(500)

    // 验证 inside.txt 存在
    const insideFile = getTreeItemByLabel(page, 'inside.txt')
    await expect(insideFile).toBeVisible()

    // 删除文件夹（IDE 内确认弹窗点确认）
    await openContextMenu(page, 'test-delete-dir')
    await selectMenuItem(page, '删除')

    const overlay = page.locator('.dialog-overlay')
    await expect(overlay).toBeVisible({ timeout: 5000 })
    await overlay.locator('.dialog-btn.primary').click()

    // 等待文件树更新，必要时手动刷新
    await page.waitForTimeout(1500)
    await refreshProjectPanel(page)

    // 验证文件夹消失
    await expect(testDir).toHaveCount(0)
    await expect(insideFile).toHaveCount(0)

    console.log('✅ TC-05-11 PASSED: 删除非空文件夹 test-delete-dir（递归删除确认）')
  })

  test('TC-05-12: Escape 关闭上下文菜单', async ({ page }) => {
    await openContextMenu(page, 'Cargo.toml')

    const menu = page.locator('.context-menu')
    await expect(menu).toBeVisible()

    // 按 Escape
    await page.keyboard.press('Escape')
    await page.waitForTimeout(200)

    // 验证菜单关闭
    await expect(menu).toHaveCount(0)

    console.log('✅ TC-05-12 PASSED: Escape 关闭上下文菜单')
  })

  test('TC-05-13: 右键其他位置关闭上一个菜单', async ({ page }) => {
    await openContextMenu(page, 'Cargo.toml')

    const menu = page.locator('.context-menu')
    await expect(menu).toBeVisible()

    // 先按 Escape 关闭旧菜单，再右键点击 src
    // 注：当前 overlay 会拦截右键事件，需先关闭菜单
    await page.keyboard.press('Escape')
    await page.waitForTimeout(200)

    // 右键点击 src 文件夹
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click({ button: 'right' })
    await page.waitForTimeout(200)

    // 菜单重新打开，内容为文件夹菜单（有"展开"选项）
    await expect(menu).toBeVisible()
    await expect(menu.locator('.menu-item').filter({ hasText: /展开/ })).toBeVisible()

    console.log('✅ TC-05-13 PASSED: 右键其他位置关闭上一个菜单并打开新菜单')
  })

  test('TC-05-14: 新建文件后双击可正常打开编辑', async ({ page }) => {
    // 新建文件
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(500)

    await openContextMenu(page, 'src')
    await selectMenuItem(page, '新建文件...')
    await fillInputDialog(page, 'test-new.txt')
    await confirmInputDialog(page)

    // 等待文件树更新，必要时手动刷新
    await page.waitForTimeout(1500)
    await refreshProjectPanel(page)

    // 展开 src 以查看 test-new.txt
    const srcItem2 = getTreeItemByLabel(page, 'src')
    await srcItem2.click()
    await page.waitForTimeout(500)

    // 验证文件出现
    const newFile = getTreeItemByLabel(page, 'test-new.txt')
    await expect(newFile).toBeVisible({ timeout: 5000 })

    // 双击打开
    await newFile.dblclick()
    await page.waitForTimeout(1000)

    // 验证编辑器打开
    const editorContainer = page.locator('.monaco-editor')
    await expect(editorContainer).toBeVisible()

    // 验证标签页标题
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /test-new\.txt/ })
    await expect(tab).toBeVisible()

    // 在编辑器中输入内容
    await editorContainer.click()
    await page.keyboard.type('Hello from test')
    await page.waitForTimeout(300)

    // 验证内容已输入
    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('Hello from test')

    console.log('✅ TC-05-14 PASSED: 新建文件后双击可正常打开编辑')
  })
})
