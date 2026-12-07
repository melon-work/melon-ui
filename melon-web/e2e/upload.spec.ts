import { test, expect } from '@playwright/test'
import * as fs from 'fs'
import * as path from 'path'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('upload.spec.ts')
const TEST_PROJECT_PATH = 'F:\\\\learn\\\\rust\\\\learn2\\\\learn2'
const TEST_PROJECT_ROOT = 'learn2'
const TEST_UPLOAD_TARGET = 'src'
const TEST_FILE_NAME = 'uploaded.txt'
const TEST_FILE_CONTENT = 'hello from playwright upload test'
const OVERWRITE_CONTENT = 'overwritten content from playwright'
const LARGE_FILE_NAME = 'large-file.bin'
// 12MB：超过 11MiB 上传硬上限（base64 膨胀 4/3 后逼近传输栈单帧 16MiB 限，
// 继续传会断链，故前端硬拒绝而非弹窗确认）
const LARGE_FILE_SIZE = 12 * 1024 * 1024
const EDGE_FILE_NAME = 'edge-file.bin'
// 恰好 11MiB：等于硬上限，应正常上传（无论浏览器 WS 是否分片均低于单帧限）
const EDGE_FILE_SIZE = 11 * 1024 * 1024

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

async function openProject(page, projectPath: string) {
  // 启动默认收起面板：左面板收起时先点左侧图标栏 📁 展开（已展开则不动作，防误收起）
  if (await page.locator('.left-panel.collapsed').count()) {
    await page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' }).click()
    // 点开后面板渲染有过渡：先等离开收起态，再查 open-btn 可见性，
    // 防止紧邻的 isVisible 检查跑在渲染前误判"无打开按钮"跳过对话框（曾致等树 15s 超时）
    await page.waitForSelector('.left-panel:not(.collapsed)', { timeout: 5000 })
  }
  // 左面板终态归一：无项目=空态出 open-btn / 已恢复项目=树直出，任一就绪再分支
  await page.waitForSelector('.project-panel .open-btn, .tree-content .tree-item', { timeout: 10000 })
  const openBtn = page.locator('.project-panel .open-btn')
  if (await openBtn.count() > 0 && await openBtn.isVisible()) {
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

async function selectMenuItem(page, itemText: string) {
  // phase15 统一右键菜单服务（ContextMenuHost）：旧类名 .context-menu 已随旧
  // ContextMenu.vue 退役（DOM 恒 0），稳定钩子 = data-testid="context-menu"（不随样式类名漂移）
  const menuItem = page.locator('[data-testid="context-menu"]').getByText(itemText, { exact: true })
  await expect(menuItem).toBeVisible({ timeout: 3000 })
  await menuItem.click()
  await page.waitForTimeout(200)
}

/** 选择文件并上传；confirmAction = 'accept' 点击 IDE 内确认弹窗的确认键 / 'dismiss' 点取消 / undefined 不预期弹窗 */
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'
async function chooseFileAndUpload(page, sourcePath: string, confirmAction?: 'accept' | 'dismiss') {
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    selectMenuItem(page, '上传文件...'),
  ])
  await fileChooser.setFiles(sourcePath)
  if (confirmAction) {
    // 浏览器原生 confirm 已替换为 IDE 内通用确认弹窗（ConfirmDialogHost + ModalDialog）
    const overlay = page.locator('.dialog-overlay')
    await expect(overlay).toBeVisible({ timeout: 5000 })
    if (confirmAction === 'accept') {
      await overlay.locator('.dialog-btn.primary').click()
    } else {
      await overlay.locator('.dialog-btn:not(.primary)').click()
    }
    await expect(overlay).toHaveCount(0, { timeout: 5000 })
  }
  await page.waitForTimeout(1500)
}

/** 清理测试残留文件 */
async function cleanupTestFile(fileName: string, targetDir: string = TEST_UPLOAD_TARGET) {
  const destPath = path.join('F:', 'learn', 'rust', 'learn2', 'learn2', targetDir, fileName)
  try {
    fs.unlinkSync(destPath)
  } catch {
    // ignore
  }
}

async function cleanupAllTestFiles() {
  await cleanupTestFile(TEST_FILE_NAME, TEST_UPLOAD_TARGET)
  await cleanupTestFile(TEST_FILE_NAME, '')
  await cleanupTestFile(LARGE_FILE_NAME, TEST_UPLOAD_TARGET)
  await cleanupTestFile(LARGE_FILE_NAME, '')
  await cleanupTestFile(EDGE_FILE_NAME, TEST_UPLOAD_TARGET)
  await cleanupTestFile(EDGE_FILE_NAME, '')
}

test.describe('upload-file: 从本地复制文件到项目', () => {
  let uploadSourcePath: string
  let overwriteSourcePath: string
  let largeSourcePath: string
  let edgeSourcePath: string

  test.beforeAll(() => {
    const tmpDir = path.join('E:', 'tmp', 'melon-upload-test')
    fs.mkdirSync(tmpDir, { recursive: true })

    uploadSourcePath = path.join(tmpDir, TEST_FILE_NAME)
    fs.writeFileSync(uploadSourcePath, TEST_FILE_CONTENT, 'utf8')

    overwriteSourcePath = path.join(tmpDir, 'overwrite', TEST_FILE_NAME)
    fs.mkdirSync(path.dirname(overwriteSourcePath), { recursive: true })
    fs.writeFileSync(overwriteSourcePath, OVERWRITE_CONTENT, 'utf8')

    largeSourcePath = path.join(tmpDir, LARGE_FILE_NAME)
    const buf = Buffer.alloc(LARGE_FILE_SIZE, 0xAB)
    fs.writeFileSync(largeSourcePath, buf)

    edgeSourcePath = path.join(tmpDir, EDGE_FILE_NAME)
    fs.writeFileSync(edgeSourcePath, Buffer.alloc(EDGE_FILE_SIZE, 0xCD))
  })

  test.afterAll(() => {
    const tmpDir = path.join('E:', 'tmp', 'melon-upload-test')
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  })

  test.beforeEach(async ({ page }) => {
    await login(page)
    await page.waitForTimeout(2000)
    await openProject(page, TEST_PROJECT_PATH)
  })

  test.afterEach(async () => {
    await cleanupAllTestFiles()
  })

  test('TC-UPLOAD-01: 右键文件夹上传文件', async ({ page }) => {
    // 展开 src 文件夹
    const srcItem = getTreeItemByLabel(page, TEST_UPLOAD_TARGET)
    await srcItem.click()
    await page.waitForTimeout(500)

    await openContextMenu(page, TEST_UPLOAD_TARGET)
    await chooseFileAndUpload(page, uploadSourcePath)

    const uploadedItem = getTreeItemByLabel(page, TEST_FILE_NAME)
    await expect(uploadedItem).toBeVisible({ timeout: 5000 })

    const destPath = path.join('F:', 'learn', 'rust', 'learn2', 'learn2', TEST_UPLOAD_TARGET, TEST_FILE_NAME)
    const content = fs.readFileSync(destPath, 'utf8')
    expect(content).toBe(TEST_FILE_CONTENT)

    console.log(`✅ TC-UPLOAD-01 PASSED: 右键 ${TEST_UPLOAD_TARGET} 上传 ${TEST_FILE_NAME}`)
  })

  test('TC-UPLOAD-02: 拖拽文件到树面板', async ({ page }) => {
    const fileBytes = fs.readFileSync(uploadSourcePath)
    const base64 = fileBytes.toString('base64')

    const treeContent = page.locator('.tree-content')
    await expect(treeContent).toBeVisible()

    await treeContent.evaluate(
      (el, { b64, fileName }) => {
        const binary = atob(b64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        const file = new File([bytes], fileName, { type: 'text/plain' })
        const dt = new DataTransfer()
        dt.items.add(file)
        el.dispatchEvent(new DragEvent('dragenter', { bubbles: true, dataTransfer: dt }))
        el.dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: dt }))
        el.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: dt }))
      },
      { b64: base64, fileName: TEST_FILE_NAME },
    )

    await page.waitForTimeout(1500)

    const uploadedItem = getTreeItemByLabel(page, TEST_FILE_NAME)
    await expect(uploadedItem).toBeVisible({ timeout: 5000 })

    console.log(`✅ TC-UPLOAD-02 PASSED: 拖拽文件到树面板`)
  })

  test('TC-UPLOAD-03: 目标已存在 → 确认覆盖', async ({ page }) => {
    const srcItem = getTreeItemByLabel(page, TEST_UPLOAD_TARGET)
    await srcItem.click()
    await page.waitForTimeout(500)

    // 第一次上传基准文件
    await openContextMenu(page, TEST_UPLOAD_TARGET)
    await chooseFileAndUpload(page, uploadSourcePath)
    await expect(getTreeItemByLabel(page, TEST_FILE_NAME)).toBeVisible({ timeout: 5000 })

    const destPath = path.join('F:', 'learn', 'rust', 'learn2', 'learn2', TEST_UPLOAD_TARGET, TEST_FILE_NAME)
    expect(fs.readFileSync(destPath, 'utf8')).toBe(TEST_FILE_CONTENT)

    // 第二次上传同名但内容不同的文件，并确认覆盖
    await openContextMenu(page, TEST_UPLOAD_TARGET)
    await chooseFileAndUpload(page, overwriteSourcePath, 'accept')

    const content = fs.readFileSync(destPath, 'utf8')
    expect(content).toBe(OVERWRITE_CONTENT)

    console.log(`✅ TC-UPLOAD-03 PASSED: 同名文件确认覆盖`)
  })

  test('TC-UPLOAD-04: 目标已存在 → 取消覆盖', async ({ page }) => {
    const srcItem = getTreeItemByLabel(page, TEST_UPLOAD_TARGET)
    await srcItem.click()
    await page.waitForTimeout(500)

    // 第一次上传基准文件
    await openContextMenu(page, TEST_UPLOAD_TARGET)
    await chooseFileAndUpload(page, uploadSourcePath)
    await expect(getTreeItemByLabel(page, TEST_FILE_NAME)).toBeVisible({ timeout: 5000 })

    const destPath = path.join('F:', 'learn', 'rust', 'learn2', 'learn2', TEST_UPLOAD_TARGET, TEST_FILE_NAME)
    expect(fs.readFileSync(destPath, 'utf8')).toBe(TEST_FILE_CONTENT)

    // 第二次上传同名但内容不同的文件，并取消覆盖
    await openContextMenu(page, TEST_UPLOAD_TARGET)
    await chooseFileAndUpload(page, overwriteSourcePath, 'dismiss')

    const content = fs.readFileSync(destPath, 'utf8')
    expect(content).toBe(TEST_FILE_CONTENT)

    console.log(`✅ TC-UPLOAD-04 PASSED: 同名文件取消覆盖后内容不变`)
  })

  test('TC-UPLOAD-05: 超过 11MB 硬上限 → 拒绝上传并提示', async ({ page }) => {
    const srcItem = getTreeItemByLabel(page, TEST_UPLOAD_TARGET)
    await srcItem.click()
    await page.waitForTimeout(500)

    await openContextMenu(page, TEST_UPLOAD_TARGET)
    // 硬拒绝无确认弹窗（不传 confirmAction）
    await chooseFileAndUpload(page, largeSourcePath)

    // 错误通知带"超过上传上限"
    const toast = page.locator('.notification-toast.toast-error', { hasText: '超过上传上限' }).first()
    await expect(toast).toBeVisible({ timeout: 5000 })

    // 文件不应出现在树中，也不应写入磁盘
    const uploadedItem = getTreeItemByLabel(page, LARGE_FILE_NAME)
    await expect(uploadedItem).toHaveCount(0, { timeout: 2000 })

    const destPath = path.join('F:', 'learn', 'rust', 'learn2', 'learn2', TEST_UPLOAD_TARGET, LARGE_FILE_NAME)
    expect(fs.existsSync(destPath)).toBe(false)

    console.log(`✅ TC-UPLOAD-05 PASSED: 超限文件 (${(LARGE_FILE_SIZE / 1024 / 1024).toFixed(1)} MB) 被硬拒绝`)
  })

  test('TC-UPLOAD-06: 恰在上限内（11MB）→ 正常上传', async ({ page }) => {
    const srcItem = getTreeItemByLabel(page, TEST_UPLOAD_TARGET)
    await srcItem.click()
    await page.waitForTimeout(500)

    await openContextMenu(page, TEST_UPLOAD_TARGET)
    await chooseFileAndUpload(page, edgeSourcePath)

    const uploadedItem = getTreeItemByLabel(page, EDGE_FILE_NAME)
    await expect(uploadedItem).toBeVisible({ timeout: 10000 })

    const destPath = path.join('F:', 'learn', 'rust', 'learn2', 'learn2', TEST_UPLOAD_TARGET, EDGE_FILE_NAME)
    const stat = fs.statSync(destPath)
    expect(stat.size).toBe(EDGE_FILE_SIZE)

    console.log(`✅ TC-UPLOAD-06 PASSED: 边界文件 (${(EDGE_FILE_SIZE / 1024 / 1024).toFixed(1)} MB) 正常上传`)
  })
})
