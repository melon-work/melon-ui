import { test, expect } from '@playwright/test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

// 与 playwright.config.ts 的 baseURL 同源：可用 PLAYWRIGHT_BASE_URL 指到别的端口的开发服务器
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('markdown-preview.spec.ts')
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

    const marker = page.locator(`.tree-content .tree-item:has(.tree-label:text-is("test_image.png"))`)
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

test.describe('10-markdown-preview: Markdown 预览与编辑', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.log(`[console ${msg.type()}] ${msg.text()}`)
      }
    })
    await login(page)
    await openProject(page, TEST_PROJECT_PATH)
  })

  test('TC-10-01: 双击 .md 文件打开 Markdown 预览', async ({ page }) => {
    await openFileInEditor(page, 'README.md')

    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /README\.md/ })
    await expect(tab).toBeVisible()

    const mdPreview = page.locator('.markdown-preview .markdown-body')
    await expect(mdPreview).toBeVisible({ timeout: 5000 })
    await expect(mdPreview).toContainText('Learn2')

    console.log('✅ TC-10-01 PASSED: Markdown 预览视图可见')
  })

  test('TC-10-02: 预览模式显示目录导航', async ({ page }) => {
    await openFileInEditor(page, 'README.md')

    const outline = page.locator('.markdown-outline')
    await expect(outline).toBeVisible({ timeout: 5000 })

    const items = outline.locator('.outline-item')
    await expect(items.first()).toBeVisible()

    console.log('✅ TC-10-02 PASSED: 目录导航可见')
  })

  test('TC-10-04/05: 显示/隐藏目录导航按钮', async ({ page }) => {
    await openFileInEditor(page, 'README.md')

    const toggleBtn = page.locator('.outline-toggle')
    await expect(toggleBtn).toBeVisible({ timeout: 5000 })
    await expect(toggleBtn).toHaveText('隐藏目录')

    const outline = page.locator('.markdown-outline')
    await expect(outline).toBeVisible()

    await toggleBtn.click()
    await page.waitForTimeout(300)
    await expect(outline).not.toBeVisible()
    await expect(toggleBtn).toHaveText('显示目录')

    await toggleBtn.click()
    await page.waitForTimeout(300)
    await expect(outline).toBeVisible()
    await expect(toggleBtn).toHaveText('隐藏目录')

    console.log('✅ TC-10-04/05 PASSED: 目录显示/隐藏切换正常')
  })

  test('TC-10-06/07: 切换到编辑模式并显示文本内容', async ({ page }) => {
    await openFileInEditor(page, 'README.md')

    const editBtn = page.locator('.markdown-mode-toggle button[title="编辑"]')
    await expect(editBtn).toBeVisible()
    await editBtn.click()
    await page.waitForTimeout(800)

    const editor = page.locator('.markdown-preview .monaco-editor')
    await expect(editor).toBeVisible({ timeout: 5000 })

    const editorText = page.locator('.markdown-preview .monaco-editor .view-lines')
    await expect(editorText).toContainText('Learn2', { timeout: 5000 })

    console.log('✅ TC-10-06/07 PASSED: 编辑模式显示 Markdown 原文')
  })

  test('TC-10-08: 编辑后切换回预览内容同步', async ({ page }) => {
    await openFileInEditor(page, 'README.md')

    await page.locator('.markdown-mode-toggle button[title="编辑"]').click()
    await page.waitForTimeout(800)

    const editorContainer = page.locator('.markdown-preview .monaco-editor')
    await editorContainer.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('__e2e-test-content__')

    await page.locator('.markdown-mode-toggle button[title="预览"]').click()
    await page.waitForTimeout(500)

    const mdPreview = page.locator('.markdown-preview .markdown-body')
    await expect(mdPreview).toContainText('e2e-test-content')

    console.log('✅ TC-10-08 PASSED: 编辑后预览内容同步')
  })

  // 辅助：右键新建空文件
  async function newEmptyFile(page, name: string) {
    // 右键根项目节点（learn2）
    const rootNode = page.locator(`.tree-content .tree-item:has(.tree-label:text-is("learn2"))`)
    await rootNode.click({ button: 'right' })
    await page.waitForTimeout(300)
    const newItem = page.locator('.context-menu').getByText('新建文件...', { exact: true })
    await expect(newItem).toBeVisible({ timeout: 3000 })
    await newItem.click()
    await page.waitForTimeout(400)
    const dialog = page.locator('.input-dialog')
    await expect(dialog).toBeVisible({ timeout: 3000 })
    await dialog.locator('input[type="text"]').fill(name)
    await page.waitForTimeout(100)
    await page.locator('.input-dialog .btn-primary').click()
    await page.waitForTimeout(800)
    // 刷新文件树
    const refreshBtn = page.locator('.left-panel .panel-header button').filter({ hasText: '↻' })
    if (await refreshBtn.count() > 0) {
      await refreshBtn.first().click()
      await page.waitForTimeout(1200)
    }
  }

  test('TC-10-13: 新建空 md 文件写入内容后导航目录动态显示', async ({ page }) => {
    const fileName = 'empty_outline_tc13.md'

    // 清理：若已存在先删除（忽略失败）
    const existing = getTreeItemByLabel(page, fileName)
    if ((await existing.count()) > 0) {
      await existing.click({ button: 'right' })
      await page.waitForTimeout(300)
      const delItem = page.locator('.context-menu').getByText('删除', { exact: true })
      if (await delItem.isVisible().catch(() => false)) {
        await delItem.click()
        await page.waitForTimeout(300)
        const ok = page.locator('.dialog-btn').filter({ hasText: /确认/ }).first()
        if (await ok.isVisible().catch(() => false)) {
          await ok.click()
          await page.waitForTimeout(400)
        }
      }
    }

    await newEmptyFile(page, fileName)

    // 1. 双击打开空 md
    await getTreeItemByLabel(page, fileName).dblclick()
    await page.waitForTimeout(1200)

    // 空文件：不应有目录面板、不应有目录按钮
    await expect(page.locator('.markdown-outline')).toHaveCount(0)
    await expect(page.locator('.outline-toggle')).toHaveCount(0)

    // 2. 切到编辑模式并输入 H2/H3 标题
    await page.locator('.markdown-mode-toggle button[title="编辑"]').click()
    await page.waitForTimeout(800)
    await page.locator('.markdown-preview .monaco-editor').click()
    await page.waitForTimeout(300)
    await page.keyboard.type('## 标题A')
    await page.keyboard.press('Enter')
    await page.keyboard.type('### 标题B')
    await page.waitForTimeout(600)

    // 编辑模式：目录应显示两个标题
    const outlineEdit = page.locator('.markdown-outline')
    await expect(outlineEdit).toBeVisible({ timeout: 3000 })
    const editItems = outlineEdit.locator('.outline-item')
    await expect(editItems).toHaveCount(2)
    await expect(editItems.nth(0)).toContainText('标题A')
    await expect(editItems.nth(1)).toContainText('标题B')

    // 3. 切回预览模式，目录仍应显示两个标题
    await page.locator('.markdown-mode-toggle button[title="预览"]').click()
    await page.waitForTimeout(700)
    const previewItems = page.locator('.markdown-outline .outline-item')
    await expect(previewItems).toHaveCount(2)
    await expect(previewItems.nth(0)).toContainText('标题A')
    await expect(previewItems.nth(1)).toContainText('标题B')

    console.log('✅ TC-10-13 PASSED: 空 md 写入标题后导航目录动态显示全部标题')
  })
  // ── 回归：所有 md 标签页共用同一个 MarkdownPreview 实例（MainView 每个 viewId 只渲染一份），
  //    模式、草稿、浏览位置须按标签页独立。旧实现把它们放在实例 ref 上：一个文件切到编辑，
  //    其余 md 标签页全都跟着变；切走再切回会重读磁盘，未保存的修改直接丢失。 ──
  test('TC-10-14: 编辑/预览模式按标签页独立，切走再切回不丢未保存修改', async ({ page }) => {
    const readmeTab = page.locator('.tabs-bar .tab').filter({ hasText: /README\.md/ })
    await openFileInEditor(page, 'README.md')
    await page.locator('.markdown-mode-toggle button[title="编辑"]').click()
    await expect(page.locator('.markdown-preview .monaco-editor')).toBeVisible({ timeout: 5000 })
    await page.waitForTimeout(800)

    // 在 README.md 末尾输入一段（不保存）
    await page.locator('.markdown-preview .monaco-editor').click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type('TC10-14-DRAFT')
    await expect(readmeTab).toHaveClass(/unsaved/, { timeout: 3000 })

    // 打开另一个 md：仍是预览模式，不受 README.md 的编辑模式影响
    await openFileInEditor(page, 'test1.md')
    await expect(page.locator('.markdown-preview .markdown-body')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('.markdown-preview .monaco-editor')).toHaveCount(0)

    // 切回 README.md：仍是编辑模式，未保存的内容还在
    await readmeTab.click()
    await expect(page.locator('.markdown-preview .monaco-editor')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('.markdown-preview .monaco-editor .view-lines')).toContainText('TC10-14-DRAFT')

    // 「不保存」关闭后重新打开：是干净的全新标签页，磁盘内容未被改动
    await readmeTab.locator('.tab-close').click()
    const discard = page.locator('.dialog-box .dialog-btn').filter({ hasText: /不保存/ })
    await expect(discard.first()).toBeVisible({ timeout: 5000 })
    await discard.first().click()
    await expect(readmeTab).toHaveCount(0)
    await openFileInEditor(page, 'README.md')
    await expect(page.locator('.markdown-preview .markdown-body')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('.markdown-preview .monaco-editor')).toHaveCount(0)
    expect(readFileSync(join(TEST_PROJECT_PATH, 'README.md'), 'utf8')).not.toContain('TC10-14-DRAFT')

    console.log('✅ TC-10-14 PASSED: 模式/草稿按标签页独立')
  })

  // 回归：App.vue 的 .app 全局 user-select:none（IDE chrome 防误选）没有被预览正文覆盖，
  //    预览里的文字选不中、复制不了。
  test('TC-10-15: 预览正文可用鼠标拖拽选择', async ({ page }) => {
    await openFileInEditor(page, 'README.md')
    const para = page.locator('.markdown-preview .markdown-body p').first()
    await expect(para).toBeVisible({ timeout: 5000 })

    // 按真实字形取点：段落首个文本节点的前 6 个字符（按元素盒子取点会落进行间缝隙）
    const pts = await para.evaluate((el) => {
      const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode() as Text
      const end = Math.min(6, node.data.length)
      const range = document.createRange()
      range.setStart(node, 0)
      range.setEnd(node, end)
      const rect = range.getClientRects()[0]
      return { x1: rect.left + 1, x2: rect.right - 1, y: rect.top + rect.height / 2, expected: node.data.slice(0, end) }
    })
    await page.mouse.move(pts.x1, pts.y)
    await page.mouse.down()
    await page.mouse.move(pts.x2, pts.y, { steps: 8 })
    await page.mouse.up()
    expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe(pts.expected)

    console.log('✅ TC-10-15 PASSED: 预览正文可拖拽选择')
  })

  // 回归：工具栏原本独占顶部一行；编辑模式不换行且没有开关。
  test('TC-10-16: 工具栏悬浮在内容区右上角，编辑模式提供自动换行开关', async ({ page }) => {
    await openFileInEditor(page, 'README.md')
    await expect(page.locator('.markdown-preview .markdown-body')).toBeVisible({ timeout: 5000 })

    // 不再占独立一行：贴在内容区右上角
    await expect(page.locator('.markdown-header')).toHaveCount(0)
    const toolbar = page.locator('.markdown-preview .markdown-toolbar')
    await expect(toolbar).toBeVisible()
    const [t, m] = await Promise.all([
      toolbar.boundingBox(),
      page.locator('.markdown-preview .markdown-main').boundingBox(),
    ])
    expect(t!.y - m!.y).toBeLessThanOrEqual(16)
    expect(m!.x + m!.width - (t!.x + t!.width)).toBeLessThanOrEqual(24)

    // 预览模式没有换行开关；编辑模式有，点击后 Monaco 进入/退出视口换行
    await expect(page.locator('.markdown-preview .wrap-toggle')).toHaveCount(0)
    await page.locator('.markdown-mode-toggle button[title="编辑"]').click()
    const wrap = page.locator('.markdown-preview .wrap-toggle')
    await expect(wrap).toBeVisible({ timeout: 5000 })
    const isWrapped = () =>
      page.evaluate(() => {
        const monaco = (window as any).monaco
        const ed = monaco.editor.getEditors().find((e: any) => e.getDomNode()?.closest('.markdown-preview'))
        return !!ed?.getOption(monaco.editor.EditorOption.wrappingInfo).isViewportWrapping
      })
    await page.waitForTimeout(600)
    const before = await isWrapped()
    await wrap.click()
    await page.waitForTimeout(500)
    expect(await isWrapped()).toBe(!before)
    if (!before) await expect(wrap).toHaveClass(/active/)
    else await expect(wrap).not.toHaveClass(/active/)

    // 不改动运行环境的本地偏好
    await page.evaluate(() => localStorage.removeItem('melon.markdown.wordWrap'))

    console.log('✅ TC-10-16 PASSED: 工具栏悬浮 + 自动换行开关')
  })

  // 回归：预览切到编辑后文档总是从头显示。
  test('TC-10-17: 预览与编辑切换时保持浏览位置', async ({ page }) => {
    // 矮窗口保证预览可滚动
    await page.setViewportSize({ width: 1280, height: 600 })
    await openFileInEditor(page, 'README.md')
    await expect(page.locator('.markdown-preview .markdown-body')).toBeVisible({ timeout: 5000 })

    // 把一个二级标题滚到预览视口顶部
    const content = page.locator('.markdown-preview .markdown-content')
    const headingLine = await content.evaluate((c) => {
      const heads = [...document.querySelectorAll('.markdown-preview .markdown-body h2')]
      const block = (heads[1] ?? heads[0]).closest('.md-block') as HTMLElement
      c.scrollTop = block.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop
      return Number(block.dataset.line)
    })
    const scrollTop0 = await content.evaluate((el) => el.scrollTop)
    expect(scrollTop0).toBeGreaterThan(0)

    // 预览 → 编辑：编辑器顶行就是该标题的源码行
    await page.locator('.markdown-mode-toggle button[title="编辑"]').click()
    await expect(page.locator('.markdown-preview .monaco-editor')).toBeVisible({ timeout: 5000 })
    const topLine = () =>
      page.evaluate(() => {
        const monaco = (window as any).monaco
        const ed = monaco.editor.getEditors().find((e: any) => e.getDomNode()?.closest('.markdown-preview'))
        const top = ed.getScrollTop()
        const model = ed.getModel()
        let lo = 1
        let hi = model.getLineCount()
        while (lo < hi) {
          const mid = Math.floor((lo + hi + 1) / 2)
          if (ed.getTopForLineNumber(mid) <= top) lo = mid
          else hi = mid - 1
        }
        return { line: lo, text: model.getLineContent(lo) as string }
      })
    await page.waitForTimeout(600)
    const edited = await topLine()
    expect(Math.abs(edited.line - headingLine)).toBeLessThanOrEqual(1)

    // 编辑 → 预览：回到原阅读位置（误差不超过一行文字）
    await page.locator('.markdown-mode-toggle button[title="预览"]').click()
    await page.waitForTimeout(500)
    const scrollTop1 = await content.evaluate((el) => el.scrollTop)
    expect(Math.abs(scrollTop1 - scrollTop0)).toBeLessThanOrEqual(24)

    console.log(`✅ TC-10-17 PASSED: 位置保持（预览顶部行 ${headingLine} → 编辑器顶行 ${edited.line}：${edited.text}）`)
  })
  // 回归：从非 md 标签页直接切到另一个 md 标签页时，md 预览视图整体处于隐藏态，
  //    此刻读到的滚动位置是 0，会把上一个标签页记好的位置冲掉。
  test('TC-10-18: 经由非 md 标签页切换后，md 标签页仍记得各自的预览滚动位置', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 500 })
    await openFileInEditor(page, 'test1.md')
    await expect(page.locator('.markdown-preview .markdown-body')).toBeVisible({ timeout: 5000 })
    await openFileInEditor(page, 'README.md')
    const content = page.locator('.markdown-preview .markdown-content')
    await expect(content).toBeVisible({ timeout: 5000 })
    await content.evaluate((el) => { el.scrollTop = 200 })
    await page.waitForTimeout(400)
    expect(await content.evaluate((el) => el.scrollTop)).toBe(200)

    // 切到代码文件标签页（md 视图隐藏）→ 另一个 md 标签页 → 切回 README.md
    await openFileInEditor(page, 'Cargo.toml')
    await expect(page.locator('.editor-view .monaco-editor')).toBeVisible({ timeout: 5000 })
    await page.locator('.tabs-bar .tab').filter({ hasText: /test1\.md/ }).click()
    await expect(page.locator('.markdown-preview .markdown-body')).toBeVisible({ timeout: 5000 })
    await page.locator('.tabs-bar .tab').filter({ hasText: /README\.md/ }).click()
    await expect(page.locator('.markdown-preview .markdown-body')).toBeVisible({ timeout: 5000 })

    expect(Math.abs((await content.evaluate((el) => el.scrollTop)) - 200)).toBeLessThanOrEqual(2)
  })
})
