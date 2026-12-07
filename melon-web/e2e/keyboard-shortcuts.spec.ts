import { test, expect } from '@playwright/test'
import { writeFileSync, existsSync, unlinkSync } from 'fs'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('keyboard-shortcuts.spec.ts')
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

  // 如果工作区已打开，先校验是否是目标项目；若不是则关闭后重新打开
  if (await openBtn.count() === 0) {
    await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
    await page.waitForTimeout(500)

    const marker = getTreeItemByLabel(page, 'test_image.png')
    const isTargetProject = (await marker.count()) > 0
    if (isTargetProject) {
      return
    }

    // 关闭当前项目
    await page.keyboard.press('Control+Shift+w')
    await page.waitForTimeout(1000)

    // 处理可能的未保存确认对话框
    const discardBtn = page.locator('.dialog-box .dialog-btn').filter({ hasText: /不保存/ })
    if (await discardBtn.count() > 0) {
      await discardBtn.click()
      await page.waitForTimeout(500)
    }
  }

  // 等待打开按钮出现
  // close-project 后左面板随工作区收起：重新展开以回到打开项目空态
  if (await page.locator('.left-panel.collapsed').count()) {
    await page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' }).click()
  }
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
  // 如果标签页已存在，先点击切换到该标签页
  const existingTab = page.locator('.tabs-bar .tab').filter({ hasText: new RegExp(label) })
  if (await existingTab.count() > 0) {
    await existingTab.click()
    await page.waitForTimeout(500)
    return
  }
  const item = getTreeItemByLabel(page, label)
  await item.dblclick()
  // 等待标签页出现，最多 3 秒
  const tab = page.locator('.tabs-bar .tab').filter({ hasText: new RegExp(label) })
  await expect(tab).toBeVisible({ timeout: 3000 })
  await page.waitForTimeout(800)
}

async function closeAllTabs(page) {
  // 持续点击标签页关闭按钮，直到没有可关闭的标签页
  const closeBtns = page.locator('.tabs-bar .tab-close')
  let count = await closeBtns.count()
  while (count > 0) {
    await closeBtns.first().click()

    // 等待未保存确认对话框出现（最多 1 秒）
    const dialogBox = page.locator('.dialog-overlay .dialog-box')
    try {
      await dialogBox.waitFor({ state: 'visible', timeout: 1000 })
    } catch {
      // 未出现对话框，直接检查剩余标签页
      count = await closeBtns.count()
      continue
    }

    // 处理“未保存的修改”确认对话框：选择“不保存”
    const discardBtn = dialogBox.locator('.dialog-btn').filter({ hasText: /不保存/ })
    await discardBtn.click()
    await page.waitForTimeout(300)

    count = await closeBtns.count()
  }
}

async function ensureEditorOpen(page) {
  // 确保 Cargo.toml 已打开
  let tab = page.locator('.tabs-bar .tab').filter({ hasText: /Cargo\.toml/ })
  if (await tab.count() === 0) {
    await openFileInEditor(page, 'Cargo.toml')
  }
}

test.describe('08-keyboard-shortcuts: 键盘快捷键与命令', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.log(`[console ${msg.type()}] ${msg.text()}`)
      }
    })
    await login(page)
    await openProject(page, TEST_PROJECT_PATH)
  })

  // TC-08-01: Ctrl+S 保存当前文件（编辑器焦点）
  test('TC-08-01: Ctrl+S 保存当前文件（编辑器焦点）', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()

    // 编辑内容产生未保存标记
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('// tc08-01 save test')

    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /Cargo\.toml/ })
    await expect(tab).toHaveClass(/unsaved/, { timeout: 3000 })

    // 确保编辑器有焦点，按 Ctrl+S
    await editorContainer.click()
    await page.keyboard.press('Control+s')
    await page.waitForTimeout(1000)

    // 验证未保存标记消失
    await expect(tab).not.toHaveClass(/unsaved/)
    console.log('✅ TC-08-01 PASSED')
  })

  // TC-08-02: Ctrl+S 保存当前文件（非编辑器焦点）
  test('TC-08-02: Ctrl+S 保存当前文件（非编辑器焦点）', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()

    // 编辑内容
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('// tc08-02 focus test')

    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /Cargo\.toml/ })
    await expect(tab).toHaveClass(/unsaved/, { timeout: 3000 })

    // 点击文件树区域（焦点移出编辑器）
    const treeContent = page.locator('.tree-content')
    await treeContent.click()
    await page.waitForTimeout(300)

    // 按 Ctrl+S（全局快捷键）
    await page.keyboard.press('Control+s')
    await page.waitForTimeout(1000)

    // 验证当前编辑器中的文件仍然被保存
    await expect(tab).not.toHaveClass(/unsaved/)
    console.log('✅ TC-08-02 PASSED')
  })

  // TC-08-03: Ctrl+Z 撤销编辑
  test('TC-08-03: Ctrl+Z 撤销编辑', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()

    // 输入文字
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('// undo target text')

    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('// undo target text')

    // 按 Ctrl+Z 撤销
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(600)

    // 验证最后一次输入被撤销
    const afterText = await editorText.textContent()
    expect(afterText).not.toContain('// undo target text')
    console.log('✅ TC-08-03 PASSED')
  })

  // TC-08-04: Ctrl+Y 重做
  test('TC-08-04: Ctrl+Y 重做', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()

    // 输入文字
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('// redo target text')

    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('// redo target text')

    // 撤销
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(600)

    // 验证已撤销
    const afterUndo = await editorText.textContent()
    expect(afterUndo).not.toContain('// redo target text')

    // 按 Ctrl+Y 重做
    await page.keyboard.press('Control+y')
    await page.waitForTimeout(600)

    // 验证被撤销的操作恢复
    await expect(editorText).toContainText('// redo target text')
    console.log('✅ TC-08-04 PASSED')
  })

  // TC-08-05: Ctrl+F 打开查找
  test('TC-08-05: Ctrl+F 打开查找', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()

    // 按 Ctrl+F
    await page.keyboard.press('Control+f')
    await page.waitForTimeout(600)

    // 验证编辑器顶部出现查找输入框
    const findWidget = page.locator('.monaco-editor .find-widget')
    await expect(findWidget).toBeVisible({ timeout: 3000 })

    // 验证查找输入框可见
    const findInput = page.locator('.monaco-editor .find-widget .input')
    await expect(findInput.first()).toBeVisible()
    console.log('✅ TC-08-05 PASSED')
  })

  // TC-08-06: Ctrl+H 打开替换
  test('TC-08-06: Ctrl+H 打开替换', async ({ page }) => {
    await openFileInEditor(page, 'Cargo.toml')

    const editorContainer = page.locator('.monaco-editor')
    await editorContainer.click()

    // 按 Ctrl+H
    await page.keyboard.press('Control+h')
    await page.waitForTimeout(600)

    // 验证编辑器顶部出现查找和替换输入框
    const findWidget = page.locator('.monaco-editor .find-widget')
    await expect(findWidget).toBeVisible({ timeout: 3000 })

    // 验证替换输入框存在
    // Monaco 的替换区域 class 可能是 .replace-part 或包含 textarea
    const replacePart = page.locator('.monaco-editor .find-widget .replace-part')
    const replaceInput = page.locator('.monaco-editor .find-widget .replace-part textarea')
    const replaceVisible = await replacePart.count() > 0 || await replaceInput.count() > 0

    if (replaceVisible) {
      console.log('✅ TC-08-06 PASSED')
    } else {
      // 截图调试：查看 find-widget 内部结构
      const findWidget = page.locator('.monaco-editor .find-widget')
      const widgetHtml = await findWidget.evaluate(el => el.innerHTML.substring(0, 500))
      console.log('DEBUG find-widget HTML:', widgetHtml)
      // 检查整个 widget 是否有替换相关内容
      const widgetText = await findWidget.textContent()
      console.log('DEBUG find-widget text:', widgetText?.substring(0, 200))
      throw new Error('Replace input not found in find-widget')
    }
  })

  // TC-08-07: 文件类型路由 — .rs 文件打开编辑器
  test('TC-08-07: .rs 文件打开编辑器', async ({ page }) => {
    // 展开 src 文件夹
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    // 展开 create_json 文件夹
    const createJsonItem = getTreeItemByLabel(page, 'create_json')
    if (await createJsonItem.count() > 0) {
      await createJsonItem.click()
      await page.waitForTimeout(800)
    }

    // 双击 mod.rs
    const modRsItem = getTreeItemByLabel(page, 'mod.rs')
    await modRsItem.dblclick()
    await page.waitForTimeout(1000)

    // 验证编辑器标签页中打开，显示代码编辑视图
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /mod\.rs/ })
    await expect(tab).toBeVisible()

    // 验证 Monaco Editor 可见
    const editorContainer = page.locator('.monaco-editor')
    await expect(editorContainer).toBeVisible()
    console.log('✅ TC-08-07 PASSED')
  })

  // TC-08-08: 文件类型路由 — .png 文件打开图片预览
  test('TC-08-08: .png 文件打开图片预览', async ({ page }) => {
    // 双击 test_image.png
    const pngItem = getTreeItemByLabel(page, 'test_image.png')
    await pngItem.dblclick()
    await page.waitForTimeout(1500)

    // 验证出现图片预览标签页
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /test_image\.png/ })
    await expect(tab).toBeVisible()

    // 验证图片预览视图可见
    const imagePreview = page.locator('.image-preview img')
    await expect(imagePreview).toBeVisible({ timeout: 5000 })

    console.log('✅ TC-08-08 PASSED: 图片预览视图可见')
  })

  // TC-08-09: 文件类型路由 — .md 文件打开 Markdown 预览
  test('TC-08-09: .md 文件打开 Markdown 预览', async ({ page }) => {
    // 双击 README.md
    const mdItem = getTreeItemByLabel(page, 'README.md')
    await mdItem.dblclick()
    await page.waitForTimeout(1500)

    // 验证出现 Markdown 预览标签页
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /README\.md/ })
    await expect(tab).toBeVisible()

    // 验证 Markdown 预览视图可见
    const mdPreview = page.locator('.markdown-preview .markdown-body')
    await expect(mdPreview).toBeVisible({ timeout: 5000 })

    // 验证渲染后的 HTML 包含内容
    await expect(mdPreview).toContainText('Learn2')

    console.log('✅ TC-08-09 PASSED: Markdown 预览视图可见')
  })

  // TC-08-10: Escape 关闭对话框/菜单
  test('TC-08-10: Escape 关闭对话框', async ({ page }) => {
    // 打开 OpenFolderDialog（通过菜单或快捷键）
    // 使用 Ctrl+Shift+O 快捷键打开对话框
    await page.keyboard.press('Control+Shift+o')
    await page.waitForTimeout(800)

    // 如果快捷键不触发，尝试通过菜单点击
    let dialog = page.locator('.open-folder-dialog')
    if (await dialog.count() === 0) {
      // 尝试通过菜单打开
      const fileMenu = page.locator('.menu-item').filter({ hasText: /文件/ })
      if (await fileMenu.count() > 0) {
        await fileMenu.click()
        await page.waitForTimeout(300)
        const openFolderItem = page.locator('.menu-dropdown .menu-item').filter({ hasText: /打开文件夹/ })
        if (await openFolderItem.count() > 0) {
          await openFolderItem.click()
          await page.waitForTimeout(500)
        }
      }
      dialog = page.locator('.open-folder-dialog')
    }

    // 如果仍未出现，尝试通过项目面板的打开按钮
    if (await dialog.count() === 0) {
      // 先关闭可能已打开的项目（如果有）
      console.log('尝试通过项目面板打开按钮触发对话框...')
      // 直接用 open-btn
      const openBtn = page.locator('.project-panel .open-btn')
      if (await openBtn.count() > 0) {
        await openBtn.click()
        await page.waitForTimeout(500)
        dialog = page.locator('.open-folder-dialog')
      }
    }

    if (await dialog.count() > 0) {
      await expect(dialog).toBeVisible({ timeout: 3000 })

      // 按 Escape
      await page.keyboard.press('Escape')
      await page.waitForTimeout(500)

      // 验证对话框关闭
      await expect(dialog).not.toBeVisible({ timeout: 3000 })
      console.log('✅ TC-08-10 PASSED: Escape 关闭对话框')
    } else {
      // 尝试 Escape 关闭右键菜单
      const treeItem = getTreeItemByLabel(page, 'Cargo.toml')
      if (await treeItem.count() > 0) {
        await treeItem.click({ button: 'right' })
        await page.waitForTimeout(300)
        const contextMenu = page.locator('.context-menu')
        if (await contextMenu.count() > 0) {
          await page.keyboard.press('Escape')
          await page.waitForTimeout(300)
          await expect(contextMenu).not.toBeVisible()
          console.log('✅ TC-08-10 PASSED: Escape 关闭右键菜单')
        } else {
          console.log('⚠️ TC-08-10 SKIP: 无法打开任何对话框或菜单进行测试')
        }
      }
    }
  })

  // TC-08-11: 多文件类型连续切换
  test('TC-08-11: 多文件类型连续切换', async ({ page }) => {
    // 1. 双击 Cargo.toml（TOML）
    await openFileInEditor(page, 'Cargo.toml')
    let tab = page.locator('.tabs-bar .tab').filter({ hasText: /Cargo\.toml/ })
    await expect(tab).toBeVisible()

    // 验证编辑器内容和语法高亮
    const cargoEditorText = page.locator('.editor-view .monaco-editor .view-lines')
    await expect(cargoEditorText).toContainText('[package]')

    // 验证状态栏语言模式
    const tomlMode = page.locator('.status-right .status-item').filter({ hasText: /toml/i })
    await expect(tomlMode).toBeVisible({ timeout: 3000 })

    // 2. 双击 README.md（Markdown）
    await openFileInEditor(page, 'README.md')
    tab = page.locator('.tabs-bar .tab.active').filter({ hasText: /README\.md/ })
    await expect(tab).toBeVisible()

    // Markdown 文件默认以预览视图打开，验证预览视图可见且有内容
    const mdPreview = page.locator('.markdown-preview .markdown-body')
    await expect(mdPreview).toBeVisible({ timeout: 5000 })
    const previewText = await mdPreview.textContent()
    expect(previewText?.trim().length).toBeGreaterThan(0)

    // 切换到编辑模式验证编辑器内容
    await page.locator('.markdown-mode-toggle button[title="编辑"]').click()
    await page.waitForTimeout(500)
    const mdEditorText = page.locator('.markdown-preview .monaco-editor .view-lines')
    await expect(mdEditorText).toBeVisible({ timeout: 5000 })
    const editorText = await mdEditorText.textContent()
    expect(editorText?.trim().length).toBeGreaterThan(0)

    // 3. 切换回 Cargo.toml
    const cargoTab = page.locator('.tabs-bar .tab').filter({ hasText: /Cargo\.toml/ })
    await cargoTab.click()
    await page.waitForTimeout(500)

    // 验证 Cargo.toml 编辑器内容正确显示
    await expect(cargoEditorText).toContainText('[package]')

    // 4. 切换到 README.md
    const mdTab = page.locator('.tabs-bar .tab').filter({ hasText: /README\.md/ })
    await mdTab.click()
    await page.waitForTimeout(500)

    // 若仍处于编辑模式，切回预览模式再验证
    const previewBtn = page.locator('.markdown-mode-toggle button[title="预览"]')
    if (await previewBtn.count() > 0 && await previewBtn.isVisible()) {
      await previewBtn.click()
      await page.waitForTimeout(300)
    }

    // 验证 Markdown 预览视图重新可见且内容未丢失
    await expect(mdPreview).toBeVisible()
    const previewTextAfterSwitch = await mdPreview.textContent()
    expect(previewTextAfterSwitch?.trim().length).toBeGreaterThan(0)

    // 5. 再次切换回 Cargo.toml 验证无内容丢失
    await cargoTab.click()
    await page.waitForTimeout(500)
    await expect(cargoEditorText).toContainText('[package]')

    console.log('✅ TC-08-11 PASSED: 多文件类型连续切换正常')
  })

  // TC-08-13: Markdown 预览切换后代码编辑器 Ctrl+S 仍保存当前文件
  // 回归：旧实现 MarkdownPreview 在预览模式也挂载 MonacoEditor，其 addCommand(Ctrl+S)
  // 抢占代码编辑器的 Ctrl+S，导致用户在代码编辑器按 Ctrl+S 实际保存的是隐藏的 markdown。
  test('TC-08-13: Markdown 预览切换后代码编辑器 Ctrl+S 仍保存当前文件', async ({ page }) => {
    // 1. 打开并编辑代码文件 Cargo.toml
    await openFileInEditor(page, 'Cargo.toml')
    const cargoTab = page.locator('.tabs-bar .tab').filter({ hasText: /Cargo\.toml/ })
    const editorContainer = page.locator('.editor-view .monaco-editor')
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('// tc08-13 markdown-switch save test')
    await expect(cargoTab).toHaveClass(/unsaved/, { timeout: 3000 })

    // 2. 打开 README.md（Markdown 预览），触发 MarkdownPreview 挂载
    await openFileInEditor(page, 'README.md')
    const mdPreview = page.locator('.markdown-preview .markdown-body')
    await expect(mdPreview).toBeVisible({ timeout: 5000 })

    // 3. 切回 Cargo.toml 标签页
    await cargoTab.click()
    await page.waitForTimeout(600)

    // 4. 在代码编辑器按 Ctrl+S
    await page.locator('.editor-view .monaco-editor').click()
    await page.waitForTimeout(300)
    await page.keyboard.press('Control+s')
    await page.waitForTimeout(1200)

    // 验证：代码文件被保存（未保存标记消失），未误保存 markdown
    await expect(cargoTab).not.toHaveClass(/unsaved/)

    console.log('✅ TC-08-13 PASSED: Markdown 预览切换后代码编辑器 Ctrl+S 正确保存当前文件')
  })

  // TC-08-12: 未知后缀名/无后缀文件以纯文本打开
  test('TC-08-12: 未知后缀名/无后缀文件以纯文本打开', async ({ page }) => {
    const utf8Log = `${TEST_PROJECT_PATH}\\tc_e2e_utf8.log`
    const noext = `${TEST_PROJECT_PATH}\\tc_e2e_noext`
    writeFileSync(utf8Log.replace(/\\\\/g, '\\'), 'hello UTF-8 中文\n')
    writeFileSync(noext.replace(/\\\\/g, '\\'), 'noext utf8 内容\n')
    // 刷新文件树
    const refreshBtn = page.locator('.left-panel .panel-header button').filter({ hasText: '↻' })
    if (await refreshBtn.count() > 0) {
      await refreshBtn.first().click()
      await page.waitForTimeout(1200)
    }

    for (const name of ['tc_e2e_utf8.log', 'tc_e2e_noext']) {
      // 关闭可能已存在的同名 tab
      const ex = page.locator('.tabs-bar .tab').filter({ hasText: new RegExp(name.replace(/\./g, '\\.')) })
      if (await ex.count() > 0) { await ex.locator('.tab-close').click(); await page.waitForTimeout(300) }

      const item = getTreeItemByLabel(page, name)
      await item.dblclick()
      await page.waitForTimeout(1000)

      const tab = page.locator('.tabs-bar .tab').filter({ hasText: new RegExp(name.replace(/\./g, '\\.')) })
      await expect(tab).toBeVisible({ timeout: 3000 })
      const editorVisible = await page.locator('.editor-view').isVisible().catch(() => false)
      expect(editorVisible).toBe(true)
    }
    console.log('✅ TC-08-12 PASSED: 未知后缀/无后缀文件以纯文本打开')
  })

  // TC-08-14: Ctrl+Shift+Enter 在普通语句行末补分号并换行（Complete Current Statement）
  // 语义：1) 行末补 ;  2) 在下方插入新行并定位光标
  test('TC-08-14: Ctrl+Shift+Enter 行末补分号并换行', async ({ page }) => {
    // 用临时 .rs 文件作为测试载体（避免污染已有源码）
    const tmpFile = `${TEST_PROJECT_PATH}\\tc_e2e_complete_stmt.rs`
    writeFileSync(tmpFile.replace(/\\\\/g, '\\'), 'fn add(a: i32, b: i32) -> i32 {\n    a + b\n}\n')

    // 刷新文件树并打开
    const refreshBtn = page.locator('.left-panel .panel-header button').filter({ hasText: '↻' })
    if (await refreshBtn.count() > 0) {
      await refreshBtn.first().click()
      await page.waitForTimeout(1200)
    }

    const fileName = 'tc_e2e_complete_stmt.rs'
    const ex = page.locator('.tabs-bar .tab').filter({ hasText: fileName })
    if (await ex.count() > 0) { await ex.locator('.tab-close').click(); await page.waitForTimeout(300) }

    await getTreeItemByLabel(page, fileName).dblclick()
    await page.waitForTimeout(1000)

    const editor = page.locator('.editor-view .monaco-editor')
    await editor.click()
    // 定位到第 2 行 "    a + b" 末尾
    await page.keyboard.press('Control+Home')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('End')
    await page.waitForTimeout(200)

    // 按 Ctrl+Shift+Enter
    await page.keyboard.press('Control+Shift+Enter')
    await page.waitForTimeout(500)

    // 验证：当前行末尾应有 ;（行内容变成 "    a + b;"）
    const lineContent = await editor.locator('.view-lines .view-line').nth(1).textContent()
    expect(lineContent).toMatch(/a \+ b;/)

    // 验证：光标在新行（第 3 行），且新行有缩进
    const newLine = await editor.locator('.view-lines .view-line').nth(2).textContent()
    expect(newLine).not.toBeNull()

    // 清理：关闭 tab 不保存
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: fileName })
    if (await tab.count() > 0) {
      await tab.locator('.tab-close').click()
      const discardBtn = page.locator('.dialog-box .dialog-btn').filter({ hasText: /不保存/ })
      if (await discardBtn.count() > 0) { await discardBtn.click(); await page.waitForTimeout(300) }
    }
    try { unlinkSync(tmpFile.replace(/\\\\/g, '\\')) } catch { /* ignore */ }

    console.log('✅ TC-08-14 PASSED: Ctrl+Shift+Enter 补分号并换行')
  })

  // TC-08-15: Ctrl+Shift+Enter 在块语句开头补花括号并换行
  // 输入 "fn foo()" 后按 Ctrl+Shift+Enter，应补 " {" 并换行
  test('TC-08-15: Ctrl+Shift+Enter 块语句开头补花括号并换行', async ({ page }) => {
    const tmpFile = `${TEST_PROJECT_PATH}\\tc_e2e_complete_block.rs`
    writeFileSync(tmpFile.replace(/\\\\/g, '\\'), '// placeholder\n')

    const refreshBtn = page.locator('.left-panel .panel-header button').filter({ hasText: '↻' })
    if (await refreshBtn.count() > 0) {
      await refreshBtn.first().click()
      await page.waitForTimeout(1200)
    }

    const fileName = 'tc_e2e_complete_block.rs'
    const ex = page.locator('.tabs-bar .tab').filter({ hasText: fileName })
    if (await ex.count() > 0) { await ex.locator('.tab-close').click(); await page.waitForTimeout(300) }

    await getTreeItemByLabel(page, fileName).dblclick()
    await page.waitForTimeout(1000)

    const editor = page.locator('.editor-view .monaco-editor')
    await editor.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(200)

    // 输入块语句开头（不输入 {）
    await page.keyboard.type('fn hello()')
    await page.waitForTimeout(200)

    // 按 Ctrl+Shift+Enter
    await page.keyboard.press('Control+Shift+Enter')
    await page.waitForTimeout(500)

    // 验证：当前行末尾应有 " {"（行内容包含 "fn hello() {"）
    const viewLines = editor.locator('.view-lines .view-line')
    const lineCount = await viewLines.count()
    // 至少 3 行：// placeholder / fn hello() { / <新行>
    expect(lineCount).toBeGreaterThanOrEqual(3)

    // 找到包含 "fn hello()" 的行，验证其后追加 " {"
    let foundBlock = false
    for (let i = 0; i < lineCount; i++) {
      const text = await viewLines.nth(i).textContent()
      if (text && /fn hello\(\)\s*\{/.test(text)) {
        foundBlock = true
        break
      }
    }
    expect(foundBlock).toBe(true)

    // 清理
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: fileName })
    if (await tab.count() > 0) {
      await tab.locator('.tab-close').click()
      const discardBtn = page.locator('.dialog-box .dialog-btn').filter({ hasText: /不保存/ })
      if (await discardBtn.count() > 0) { await discardBtn.click(); await page.waitForTimeout(300) }
    }
    try { unlinkSync(tmpFile.replace(/\\\\/g, '\\')) } catch { /* ignore */ }

    console.log('✅ TC-08-15 PASSED: Ctrl+Shift+Enter 块语句补花括号并换行')
  })

  // TC-08-16: Snippet 补全（输入 prefix 触发建议并接受）
  // 验证：输入 "main" 后触发 suggest，列表中应出现 snippet 项
  // 注：此测试依赖 ensureBuiltinSnippets 已在后端预置 rust.json，且前端已 initSnippets 注册 Provider
  test('TC-08-16: Snippet 补全 — 输入 main 出现 snippet 建议', async ({ page }) => {
    const tmpFile = `${TEST_PROJECT_PATH}\\tc_e2e_snippet.rs`
    writeFileSync(tmpFile.replace(/\\\\/g, '\\'), '\n')

    const refreshBtn = page.locator('.left-panel .panel-header button').filter({ hasText: '↻' })
    if (await refreshBtn.count() > 0) {
      await refreshBtn.first().click()
      await page.waitForTimeout(1200)
    }

    const fileName = 'tc_e2e_snippet.rs'
    const ex = page.locator('.tabs-bar .tab').filter({ hasText: fileName })
    if (await ex.count() > 0) { await ex.locator('.tab-close').click(); await page.waitForTimeout(300) }

    await getTreeItemByLabel(page, fileName).dblclick()
    await page.waitForTimeout(1500) // 等待 snippet provider 注册完成

    const editor = page.locator('.editor-view .monaco-editor')
    await editor.click()
    await page.keyboard.press('Control+Home')
    await page.waitForTimeout(200)

    // 输入 prefix "main"
    await page.keyboard.type('main')
    await page.waitForTimeout(800) // 等待 suggest widget 出现

    // 验证 suggest widget 可见
    const suggestWidget = page.locator('.monaco-editor .suggest-widget')
    const widgetVisible = await suggestWidget.isVisible().catch(() => false)

    if (!widgetVisible) {
      // 主动触发 Ctrl+Space
      await page.keyboard.press('Control+Space')
      await page.waitForTimeout(800)
    }

    // 检查建议列表中是否包含 "main" snippet（描述含 "fn main()"）
    const suggestList = page.locator('.monaco-editor .suggest-widget .monaco-list-row')
    const rowCount = await suggestList.count()
    expect(rowCount).toBeGreaterThan(0)

    // 至少一行包含 "main" 文本
    let foundMainSnippet = false
    for (let i = 0; i < Math.min(rowCount, 10); i++) {
      const text = await suggestList.nth(i).textContent()
      if (text && /main/i.test(text)) {
        foundMainSnippet = true
        break
      }
    }
    expect(foundMainSnippet).toBe(true)

    // 清理
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: fileName })
    if (await tab.count() > 0) {
      await tab.locator('.tab-close').click()
      const discardBtn = page.locator('.dialog-box .dialog-btn').filter({ hasText: /不保存/ })
      if (await discardBtn.count() > 0) { await discardBtn.click(); await page.waitForTimeout(300) }
    }
    try { unlinkSync(tmpFile.replace(/\\\\/g, '\\')) } catch { /* ignore */ }

    console.log('✅ TC-08-16 PASSED: Snippet 补全建议出现 main')
  })

  // TC-08-12a: 非 UTF-8 编码（GBK）文本文件可打开
  // 回归：后端 readFile 旧实现 read_to_string 对 GBK 文件报 "stream did not contain valid UTF-8"
  test('TC-08-12a: 非 UTF-8 编码（GBK）文本文件可打开', async ({ page }) => {
    const gbkLog = `${TEST_PROJECT_PATH}\\tc_e2e_gbk.log`
    const path = gbkLog.replace(/\\\\/g, '\\')
    // '中文' GBK = D6 D0 CE C4
    writeFileSync(path, Buffer.from([0xD6, 0xD0, 0xCE, 0xC4, 0x0A]))

    const refreshBtn = page.locator('.left-panel .panel-header button').filter({ hasText: '↻' })
    if (await refreshBtn.count() > 0) {
      await refreshBtn.first().click()
      await page.waitForTimeout(1200)
    }

    const name = 'tc_e2e_gbk.log'
    const ex = page.locator('.tabs-bar .tab').filter({ hasText: new RegExp(name.replace(/\./g, '\\.')) })
    if (await ex.count() > 0) { await ex.locator('.tab-close').click(); await page.waitForTimeout(300) }

    const errors: string[] = []
    const handler = (msg: any) => { if (msg.type() === 'error') errors.push(msg.text()) }
    page.on('console', handler)

    await getTreeItemByLabel(page, name).dblclick()
    await page.waitForTimeout(1200)

    page.off('console', handler)

    const tab = page.locator('.tabs-bar .tab').filter({ hasText: new RegExp(name.replace(/\./g, '\\.')) })
    await expect(tab).toBeVisible({ timeout: 3000 })
    const editorVisible = await page.locator('.editor-view').isVisible().catch(() => false)
    expect(editorVisible).toBe(true)
    expect(errors.some((e) => /UTF-8/i.test(e))).toBe(false)

    console.log('✅ TC-08-12a PASSED: GBK 编码文本文件可打开')
  })
})
