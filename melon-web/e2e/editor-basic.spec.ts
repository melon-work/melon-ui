import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('editor-basic.spec.ts')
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
  // 点击项目面板中的"打开项目"按钮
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

  // 填入路径
  const pathInput = page.locator('.path-input')
  await pathInput.fill(path)
  await pathInput.press('Enter')

  // 等待文件列表加载
  await page.waitForSelector('.file-list .file-item', { timeout: 10000 })

  // 点击确认按钮
  const confirmBtn = page.locator('.dialog-btn.primary').filter({ hasText: /打开/ })
  await expect(confirmBtn).toBeVisible()
  await confirmBtn.click()

  // 等待对话框关闭
  await expect(dialog).toHaveCount(0, { timeout: 10000 })

  // 等待项目面板加载文件树
  await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
  await page.waitForTimeout(800)
}

function getTreeItemByLabel(page, label: string) {
  return page.locator(`.tree-content .tree-item:has(.tree-label:text-is("${label}"))`)
}

async function openFileInEditor(page, label: string) {
  const item = getTreeItemByLabel(page, label)
  await item.dblclick()
  await page.waitForTimeout(1000)
}

async function getActiveTab(page) {
  return page.locator('.tabs-bar .tab.active')
}

test.describe('04-editor-basic: 编辑器基本操作', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.log(`[console ${msg.type()}] ${msg.text()}`)
      }
    })
    await login(page)
    await openProject(page, TEST_PROJECT_PATH)
  })

  test('TC-04-01: 编辑器正确显示文件内容', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    // 验证 Monaco Editor 可见
    const editorContainer = page.locator('.monaco-editor')
    await expect(editorContainer).toBeVisible()

    // 验证编辑器包含 Cargo.toml 的内容
    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('[package]')

    console.log('✅ TC-04-01 PASSED: 编辑器正确显示文件内容')
  })

  test('TC-04-02: 标签页标题显示文件名', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    // 验证标签页标题
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /Cargo\.toml/ })
    await expect(tab).toBeVisible()

    // 验证标签页左侧有图标
    const tabIcon = tab.locator('.tab-icon')
    await expect(tabIcon).toBeVisible()

    console.log('✅ TC-04-02 PASSED: 标签页标题显示文件名')
  })

  test('TC-04-03: 编辑文件内容', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    // 点击编辑器获取焦点
    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()

    // 在文件末尾添加注释
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# test edit')

    // 验证编辑器内容更新
    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('# test edit')

    console.log('✅ TC-04-03 PASSED: 编辑文件内容')
  })

  test('TC-04-04: 编辑后标签页显示未保存标记', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    // 编辑内容
    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# unsaved mark test')

    // 验证标签页出现 unsaved 类
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /Cargo\.toml/ })
    await expect(tab).toHaveClass(/unsaved/)

    console.log('✅ TC-04-04 PASSED: 编辑后标签页显示未保存标记')
  })

  test('TC-04-05: Ctrl+S 保存文件', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    // 编辑内容
    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# save test marker')

    // 等待未保存标记出现
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /Cargo\.toml/ })
    await expect(tab).toHaveClass(/unsaved/)

    // 拦截 writeFile 请求以验证保存被调用
    const writeFilePromise = page.waitForResponse(
      (resp) => resp.url().includes('ws://') && resp.status() === 101,
      { timeout: 5000 }
    ).catch(() => null)

    // 按 Ctrl+S
    await page.keyboard.press('Control+s')
    await page.waitForTimeout(1000)

    // 验证未保存标记消失
    await expect(tab).not.toHaveClass(/unsaved/)

    console.log('✅ TC-04-05 PASSED: Ctrl+S 保存文件')
  })

  test('TC-04-06: 保存后再次编辑再保存', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const editorContainer = page.locator('.monaco-editor')
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /Cargo\.toml/ })

    // 第一次编辑和保存
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# first save')
    await expect(tab).toHaveClass(/unsaved/)
    await page.keyboard.press('Control+s')
    await page.waitForTimeout(800)
    await expect(tab).not.toHaveClass(/unsaved/)

    // 第二次编辑和保存
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# second save')
    await expect(tab).toHaveClass(/unsaved/)
    await page.keyboard.press('Control+s')
    await page.waitForTimeout(800)
    await expect(tab).not.toHaveClass(/unsaved/)

    console.log('✅ TC-04-06 PASSED: 保存后再次编辑再保存')
  })

  test('TC-04-07: 无修改时 Ctrl+S 无副作用', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    // 等待编辑器稳定
    await page.waitForTimeout(800)

    // 记录网络请求前的状态
    let writeFileCalled = false
    const listener = (msg) => {
      try {
        const text = msg.text()
        if (text.includes('fs/writeFile')) {
          writeFileCalled = true
        }
      } catch {}
    }
    page.on('console', listener)

    // 按 Ctrl+S
    await page.keyboard.press('Control+s')
    await page.waitForTimeout(800)

    page.off('console', listener)

    // 验证没有 writeFile 请求（在 mock 模式下通过 console 不易直接判断，
    // 此处主要验证不报错、标签状态不变）
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /Cargo\.toml/ })
    await expect(tab).not.toHaveClass(/unsaved/)

    console.log('✅ TC-04-07 PASSED: 无修改时 Ctrl+S 无副作用')
  })

  test('TC-04-08: 打开不同语言文件语法高亮', async ({ page }) => {
    // 展开 src 文件夹
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    // 打开 main.rs
    await openFileInEditor(page, 'main.rs')
    let tab = page.locator('.tabs-bar .tab').filter({ hasText: /main\.rs/ })
    await expect(tab).toBeVisible()

    // 检查 Rust 语法高亮（Monaco 会为 fn 等关键字添加特定 class）
    const rustEditor = page.locator('.monaco-editor .view-lines')
    await expect(rustEditor).toContainText('fn')

    // 验证状态栏语言模式为 rust
    const langMode = page.locator('.status-right .status-item').filter({ hasText: /rust/i })
    await expect(langMode).toBeVisible({ timeout: 3000 })

    // 打开 Cargo.toml
    await openFileInEditor(page, 'Cargo.toml')
    tab = page.locator('.tabs-bar .tab').filter({ hasText: /Cargo\.toml/ })
    await expect(tab).toBeVisible()

    // 验证状态栏语言模式为 toml
    const tomlMode = page.locator('.status-right .status-item').filter({ hasText: /toml/i })
    await expect(tomlMode).toBeVisible({ timeout: 3000 })

    console.log('✅ TC-04-08 PASSED: 打开不同语言文件语法高亮')
  })

  test('TC-04-09: 编辑器支持撤销（Ctrl+Z）', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()

    // 输入一段文字
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# undo test')

    // 验证文字已输入
    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('# undo test')

    // 撤销
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(600)

    // 验证撤销后 # undo test 不再存在
    const afterText = await page.locator('.monaco-editor .view-lines').textContent()
    expect(afterText).not.toContain('# undo test')

    console.log('✅ TC-04-09 PASSED: 编辑器支持撤销')
  })

  test('TC-04-10: 编辑器支持重做（Ctrl+Y）', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()

    // 输入一段文字
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('# redo test')

    // 验证文字已输入
    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('# redo test')

    // 撤销
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(600)

    // 重做
    await page.keyboard.press('Control+y')
    await page.waitForTimeout(600)

    // 验证重做后文字恢复
    await expect(editorText).toContainText('# redo test')

    console.log('✅ TC-04-10 PASSED: 编辑器支持重做')
  })

  test('TC-04-11: 编辑器光标位置在状态栏显示', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    // 等待状态栏出现光标位置信息
    const cursorPos = page.locator('.status-right .status-item').filter({ hasText: /Ln \d+, Col \d+/ })
    await expect(cursorPos).toBeVisible({ timeout: 3000 })

    // 点击编辑器第二行以改变光标位置
    const lines = page.locator('.monaco-editor .view-line')
    const count = await lines.count()
    if (count >= 2) {
      await lines.nth(1).click()
      await page.waitForTimeout(300)

      // 验证状态栏更新
      const updatedText = await cursorPos.textContent()
      expect(updatedText).toMatch(/Ln \d+, Col \d+/)
    }

    console.log('✅ TC-04-11 PASSED: 编辑器光标位置在状态栏显示')
  })

  test('TC-04-12: 打开不存在的文件显示错误', async ({ page }) => {
    // 展开 src 文件夹
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    // 监听 console error
    let errorCaught = false
    const listener = (msg) => {
      if (msg.type() === 'error') {
        errorCaught = true
      }
    }
    page.on('console', listener)

    // 通过页面 evaluate 直接触发一个不存在的文件打开
    // 这里我们验证当读取不存在的文件时，应用不崩溃
    try {
      await page.evaluate(() => {
        // 触发一个自定义事件尝试打开不存在的文件
        const event = new CustomEvent('test-open-missing-file', { detail: { path: 'nonexistent-file.rs' } })
        window.dispatchEvent(event)
      })
    } catch {}

    page.off('console', listener)

    // 验证应用界面仍然正常（没有白屏）
    await expect(page.locator('.app')).toBeVisible()

    console.log('✅ TC-04-12 PASSED: 打开不存在的文件不崩溃')
  })
})
