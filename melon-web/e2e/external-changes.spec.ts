import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'
import * as fs from 'fs'
import * as path from 'path'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('external-changes.spec.ts')
const TEST_PROJECT_PATH = 'F:\\learn\\rust\\learn2\\learn2'
const TEST_SRC_DIR = path.join(TEST_PROJECT_PATH, 'src')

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

async function openProject(page, projectPath: string) {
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
  await pathInput.fill(projectPath)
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
  return page.locator(`.project-panel .tree-content .tree-item:has(.tree-label:text-is("${label}"))`)
}

async function openFileInEditor(page, label: string) {
  const item = getTreeItemByLabel(page, label).first()
  await item.dblclick()
  await page.waitForTimeout(1000)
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

// ── 辅助：外部文件操作 ──

function externalCreateFile(filePath: string, content = '// external test file\n') {
  fs.writeFileSync(filePath, content, 'utf-8')
}

function externalCreateDir(dirPath: string) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true })
  }
}

function externalDeleteFile(filePath: string) {
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath)
  }
}

function externalDeleteDir(dirPath: string) {
  if (fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true })
  }
}

function externalRenameFile(oldPath: string, newPath: string) {
  fs.renameSync(oldPath, newPath)
}

function externalModifyFile(filePath: string, content: string) {
  fs.writeFileSync(filePath, content, 'utf-8')
}

// ── 清理函数 ──

function cleanupExternalArtifacts() {
  const artifacts = [
    path.join(TEST_SRC_DIR, 'external_test.rs'),
    path.join(TEST_PROJECT_PATH, 'external_dir'),
    path.join(TEST_PROJECT_PATH, 'old_name.txt'),
    path.join(TEST_PROJECT_PATH, 'new_name.txt'),
  ]
  for (const p of artifacts) {
    if (fs.existsSync(p)) {
      const stat = fs.statSync(p)
      if (stat.isDirectory()) {
        fs.rmSync(p, { recursive: true, force: true })
      } else {
        fs.unlinkSync(p)
      }
    }
  }
}

test.describe('07-external-changes: 外部文件变更检测', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.log(`[console ${msg.type()}] ${msg.text()}`)
      }
    })
    cleanupExternalArtifacts()
    await login(page)
    await openProject(page, TEST_PROJECT_PATH.replace(/\\/g, '\\\\'))
    await closeWelcomeTab(page)
  })

  test.afterEach(async () => {
    // 每个测试后清理外部创建的文件
    cleanupExternalArtifacts()
  })

  test('TC-07-01: 外部新建文件 → 文件树自动更新', async ({ page }) => {
    // 确保 src 目录已展开
    const srcItem = getTreeItemByLabel(page, 'src')
    if (await srcItem.count() > 0) {
      await srcItem.click()
      await page.waitForTimeout(800)
    }

    // 记录创建前的 src 子节点数
    const srcChildrenBefore = await page.locator('.tree-content .tree-item').count()

    // 外部创建文件
    const testFilePath = path.join(TEST_SRC_DIR, 'external_test.rs')
    externalCreateFile(testFilePath)

    // 等待后端推送变更事件（首次事件可能较慢，watcher 初始化需要时间）
    await page.waitForTimeout(8000)

    // 验证文件树出现 external_test.rs 节点
    const newNode = getTreeItemByLabel(page, 'external_test.rs')
    await expect(newNode).toBeVisible({ timeout: 5000 })

    console.log('✅ TC-07-01 PASSED: 外部新建文件 → 文件树自动更新')
  })

  test('TC-07-02: 外部新建文件夹 → 文件树自动更新', async ({ page }) => {
    // 外部创建文件夹
    const testDirPath = path.join(TEST_PROJECT_PATH, 'external_dir')
    externalCreateDir(testDirPath)

    // 等待后端推送变更事件
    await page.waitForTimeout(4000)

    // 验证文件树出现 external_dir 节点
    const newNode = getTreeItemByLabel(page, 'external_dir')
    await expect(newNode).toBeVisible({ timeout: 5000 })

    console.log('✅ TC-07-02 PASSED: 外部新建文件夹 → 文件树自动更新')
  })

  test('TC-07-03: 外部删除文件 → 文件树自动移除节点', async ({ page }) => {
    // 先创建文件
    const testFilePath = path.join(TEST_SRC_DIR, 'external_test.rs')
    externalCreateFile(testFilePath)

    // 确保 src 目录展开
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    // 等待文件树显示
    await page.waitForTimeout(4000)
    const node = getTreeItemByLabel(page, 'external_test.rs')
    // 可能需要等待创建事件到达
    await expect(node).toBeVisible({ timeout: 5000 })

    // 外部删除该文件
    externalDeleteFile(testFilePath)

    // 等待删除事件
    await page.waitForTimeout(4000)

    // 验证节点消失
    await expect(node).toHaveCount(0, { timeout: 5000 })

    console.log('✅ TC-07-03 PASSED: 外部删除文件 → 文件树自动移除节点')
  })

  test('TC-07-04: 外部重命名文件 → 文件树更新节点名称', async ({ page }) => {
    // 在 src 目录下创建文件（避免根路径匹配问题）
    const oldFilePath = path.join(TEST_SRC_DIR, 'old_name.txt')
    const newFilePath = path.join(TEST_SRC_DIR, 'new_name.txt')
    externalCreateFile(oldFilePath, 'test content\n')

    // 确保 src 目录展开
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    // 等待文件树显示
    await page.waitForTimeout(4000)
    const oldNode = getTreeItemByLabel(page, 'old_name.txt')
    await expect(oldNode).toBeVisible({ timeout: 5000 })

    // 外部重命名
    externalRenameFile(oldFilePath, newFilePath)

    // 等待重命名事件（Windows 可能需要更长时间，有时表现为 delete + create）
    await page.waitForTimeout(10000)

    // 验证旧节点消失，新节点出现
    await expect(oldNode).toHaveCount(0, { timeout: 5000 })
    const newNode = getTreeItemByLabel(page, 'new_name.txt')
    await expect(newNode).toBeVisible({ timeout: 5000 })

    console.log('✅ TC-07-04 PASSED: 外部重命名文件 → 文件树更新节点名称')
  })

  test('TC-07-05: 外部修改已打开且已保存的文件 → 编辑器静默重载', async ({ page }) => {
    // 打开 Cargo.toml
    await openFileInEditor(page, 'Cargo.toml')
    await page.waitForTimeout(1000)

    // 获取当前编辑器内容作为基线
    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('[package]')

    // 读取原始内容（用于恢复）
    const cargoTomlPath = path.join(TEST_PROJECT_PATH, 'Cargo.toml')
    const originalContent = fs.readFileSync(cargoTomlPath, 'utf-8')

    // 外部修改文件（追加一行注释）
    const modifiedContent = originalContent + '\n# external modify test\n'
    externalModifyFile(cargoTomlPath, modifiedContent)

    // 等待编辑器静默重载
    await page.waitForTimeout(4000)

    // 验证编辑器内容更新为磁盘最新版本
    await expect(editorText).toContainText('external modify test', { timeout: 5000 })

    // 恢复文件
    externalModifyFile(cargoTomlPath, originalContent)
    await page.waitForTimeout(3000)

    console.log('✅ TC-07-05 PASSED: 外部修改已打开且已保存的文件 → 编辑器静默重载')
  })

  test('TC-07-06: 外部修改已打开且有未保存修改的文件 → 弹出确认', async ({ page }) => {
    // 打开 Cargo.toml
    await openFileInEditor(page, 'Cargo.toml')
    await page.waitForTimeout(1000)

    // 读取原始内容
    const cargoTomlPath = path.join(TEST_PROJECT_PATH, 'Cargo.toml')
    const originalContent = fs.readFileSync(cargoTomlPath, 'utf-8')

    // 在编辑器中做修改（不保存）
    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# local unsaved edit')

    // 等待未保存标记
    const cargoTab = await getTabByLabel(page, 'Cargo\\.toml')
    await expect(cargoTab).toHaveClass(/unsaved/, { timeout: 3000 })

    // 外部修改同一文件
    const modifiedContent = originalContent + '\n# external conflict edit\n'
    externalModifyFile(cargoTomlPath, modifiedContent)

    // 等待弹出确认对话框
    const dialog = page.locator('.dialog-overlay')
    await expect(dialog).toBeVisible({ timeout: 8000 })

    // 验证对话框标题和按钮
    await expect(dialog).toContainText('文件已被外部修改')
    await expect(page.getByRole('button', { name: '重新加载', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '保留当前', exact: true })).toBeVisible()

    // 点击保留当前，不重新加载
    await page.getByRole('button', { name: '保留当前', exact: true }).click()
    await expect(dialog).toHaveCount(0, { timeout: 5000 })

    // 恢复文件
    externalModifyFile(cargoTomlPath, originalContent)
    await page.waitForTimeout(3000)

    console.log('✅ TC-07-06 PASSED: 外部修改已打开且有未保存修改的文件 → 弹出确认')
  })

  test('TC-07-07: 外部变更确认 — 选择「重新加载」', async ({ page }) => {
    // 打开 Cargo.toml
    await openFileInEditor(page, 'Cargo.toml')
    await page.waitForTimeout(1000)

    const cargoTomlPath = path.join(TEST_PROJECT_PATH, 'Cargo.toml')
    const originalContent = fs.readFileSync(cargoTomlPath, 'utf-8')

    // 在编辑器中做修改（不保存）
    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# local edit to be overwritten')

    // 等待未保存标记
    const cargoTab = await getTabByLabel(page, 'Cargo\\.toml')
    await expect(cargoTab).toHaveClass(/unsaved/, { timeout: 3000 })

    // 外部修改
    const modifiedContent = originalContent + '\n# reload test content\n'
    externalModifyFile(cargoTomlPath, modifiedContent)

    // 等待对话框
    const dialog = page.locator('.dialog-overlay')
    await expect(dialog).toBeVisible({ timeout: 8000 })

    // 选择「重新加载」
    await page.getByRole('button', { name: '重新加载', exact: true }).click()
    await expect(dialog).toHaveCount(0, { timeout: 5000 })

    // 等待重载完成
    await page.waitForTimeout(2000)

    // 验证编辑器内容更新为磁盘版本
    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('reload test content', { timeout: 5000 })

    // 验证本地未保存修改被覆盖（不应存在 local edit to be overwritten）
    await expect(editorText).not.toContainText('local edit to be overwritten')

    // 恢复文件
    externalModifyFile(cargoTomlPath, originalContent)
    await page.waitForTimeout(3000)

    console.log('✅ TC-07-07 PASSED: 外部变更确认 — 选择「重新加载」')
  })

  test('TC-07-08: 外部变更确认 — 选择「保留当前」', async ({ page }) => {
    // 打开 Cargo.toml
    await openFileInEditor(page, 'Cargo.toml')
    await page.waitForTimeout(1000)

    const cargoTomlPath = path.join(TEST_PROJECT_PATH, 'Cargo.toml')
    const originalContent = fs.readFileSync(cargoTomlPath, 'utf-8')

    // 在编辑器中做修改（不保存）
    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# keep local edit')

    // 等待未保存标记
    const cargoTab = await getTabByLabel(page, 'Cargo\\.toml')
    await expect(cargoTab).toHaveClass(/unsaved/, { timeout: 3000 })

    // 外部修改
    const modifiedContent = originalContent + '\n# should be ignored\n'
    externalModifyFile(cargoTomlPath, modifiedContent)

    // 等待对话框
    const dialog = page.locator('.dialog-overlay')
    await expect(dialog).toBeVisible({ timeout: 8000 })

    // 选择「保留当前」
    await page.getByRole('button', { name: '保留当前', exact: true }).click()
    await expect(dialog).toHaveCount(0, { timeout: 5000 })

    await page.waitForTimeout(1000)

    // 验证编辑器保持当前内容
    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('keep local edit')

    // 验证未保存标记保持
    await expect(cargoTab).toHaveClass(/unsaved/)

    // 恢复文件
    externalModifyFile(cargoTomlPath, originalContent)
    await page.waitForTimeout(3000)

    console.log('✅ TC-07-08 PASSED: 外部变更确认 — 选择「保留当前」')
  })

  test('TC-07-09: 外部修改未打开的文件不影响编辑器', async ({ page }) => {
    // 打开 Cargo.toml
    await openFileInEditor(page, 'Cargo.toml')
    await page.waitForTimeout(1000)

    // 记录当前编辑器内容关键词
    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('[package]')

    // 修改未在编辑器中打开的 README.md
    const readmePath = path.join(TEST_PROJECT_PATH, 'README.md')
    let originalReadme = ''
    if (fs.existsSync(readmePath)) {
      originalReadme = fs.readFileSync(readmePath, 'utf-8')
      externalModifyFile(readmePath, originalReadme + '\n# test external change\n')
    } else {
      externalCreateFile(readmePath, '# Test README\n')
    }

    // 等待
    await page.waitForTimeout(4000)

    // 验证当前编辑器内容不受影响
    await expect(editorText).toContainText('[package]')

    // 恢复
    if (originalReadme) {
      externalModifyFile(readmePath, originalReadme)
    } else if (fs.existsSync(readmePath)) {
      externalDeleteFile(readmePath)
    }

    console.log('✅ TC-07-09 PASSED: 外部修改未打开的文件不影响编辑器')
  })

  test('TC-07-10: 外部删除已打开的文件 → 标签不自动关闭', async ({ page }) => {
    // 确保 src 目录已展开
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    // 使用 temp.txt（测试项目中存在）
    const tempFilePath = path.join(TEST_SRC_DIR, 'temp.txt')
    if (!fs.existsSync(tempFilePath)) {
      externalCreateFile(tempFilePath, '// temp test file\n')
      await page.waitForTimeout(3000)
    }

    // 打开 temp.txt
    await openFileInEditor(page, 'temp.txt')
    await page.waitForTimeout(1000)

    // 验证标签存在
    const tempTab = await getTabByLabel(page, 'temp\\.txt')
    await expect(tempTab).toBeVisible()

    // 读取原始内容以便恢复
    const originalContent = fs.readFileSync(tempFilePath, 'utf-8')

    // 外部删除 temp.txt
    externalDeleteFile(tempFilePath)

    // 等待删除事件
    await page.waitForTimeout(4000)

    // 验证文件树中 temp.txt 节点消失
    const tempTreeItem = getTreeItemByLabel(page, 'temp.txt')
    await expect(tempTreeItem).toHaveCount(0, { timeout: 5000 })

    // 验证编辑器标签页仍存在
    await expect(tempTab).toBeVisible()

    // 恢复文件
    externalCreateFile(tempFilePath, originalContent)
    await page.waitForTimeout(3000)

    console.log('✅ TC-07-10 PASSED: 外部删除已打开的文件 → 标签不自动关闭')
  })

  test('TC-07-11: 清理 — 恢复测试环境', async ({ page }) => {
    // 此测试确保清理完成
    cleanupExternalArtifacts()

    // 验证项目目录恢复到测试前状态
    const artifacts = [
      path.join(TEST_SRC_DIR, 'external_test.rs'),
      path.join(TEST_PROJECT_PATH, 'external_dir'),
      path.join(TEST_PROJECT_PATH, 'old_name.txt'),
      path.join(TEST_PROJECT_PATH, 'new_name.txt'),
    ]

    for (const p of artifacts) {
      expect(fs.existsSync(p)).toBe(false)
    }

    // 确保 Cargo.toml 没有测试残留内容
    const cargoTomlPath = path.join(TEST_PROJECT_PATH, 'Cargo.toml')
    const content = fs.readFileSync(cargoTomlPath, 'utf-8')
    expect(content).not.toContain('external modify test')
    expect(content).not.toContain('external conflict edit')

    console.log('✅ TC-07-11 PASSED: 清理 — 恢复测试环境')
  })

  test('TC-07-12: 折叠后外部新建文件 → 再展开显示最新内容', async ({ page }) => {
    // 展开 src → 折叠（重置加载缓存）→ 外部建文件 → 再展开
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click() // 展开
    await page.waitForTimeout(800)
    await srcItem.click() // 折叠
    await page.waitForTimeout(300)

    const testFilePath = path.join(TEST_SRC_DIR, 'external_test.rs')
    externalCreateFile(testFilePath)

    // 再展开：应强制重新 readDir，即使 watch 事件丢失也能看到新文件
    await srcItem.click()
    const newNode = getTreeItemByLabel(page, 'external_test.rs')
    await expect(newNode).toBeVisible({ timeout: 5000 })

    console.log('✅ TC-07-12 PASSED: 折叠后外部新建文件 → 再展开显示最新内容')
  })
})
