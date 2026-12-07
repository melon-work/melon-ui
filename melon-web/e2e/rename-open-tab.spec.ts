import { test, expect } from '@playwright/test'
import * as path from 'path'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('rename-open-tab.spec.ts')
// e2e 夹具工程（由本规格文件位置推导）
const TEST_PROJECT_PATH = path.join(__dirname, 'fixtures', 'test-rust-project')

const FILE_OLD = 'rename_demo.txt'
const FILE_NEW = 'rename_demo_v2.txt'
const FILE_CONTENT = 'Hello rename test 12345'

async function login(page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  // 等 WS 连接就绪（未连接时 connection-status 无 status-warn/ok class，连上后才出现）
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', { timeout: 25000 })
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 20000 })
}

async function openProject(page, path: string) {
  // 后端会保持工作区打开，登录后前端会自动恢复项目树。
  // 恢复前会短暂显示空状态（open-btn），不能用作判据。
  // 先等左面板的项目视图挂载，再轮询文件树节点（恢复可能较慢）。
  await page.waitForSelector('.project-panel', { timeout: 20000 })
  // 轮询等待文件树节点出现（恢复完成），最多 30s
  try {
    await page.waitForSelector('.tree-content .tree-item', { timeout: 30000 })
    await page.waitForTimeout(800)
    return
  } catch {
    // 树未恢复，走手动打开流程
  }
  // 启动默认收起面板：左面板收起时先点左侧图标栏 📁 展开（已展开则不动作，防误收起）
  if (await page.locator('.left-panel.collapsed').count()) {
    await page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' }).click()
  }
  const openBtn = page.locator('.project-panel .open-btn')
  await expect(openBtn).toBeVisible({ timeout: 10000 })
  await openBtn.click()
  const dialog = page.locator('.open-folder-dialog')
  await expect(dialog).toBeVisible({ timeout: 10000 })
  await page.locator('.path-input').fill(path)
  await page.locator('.path-input').press('Enter')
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

async function openContextMenu(page, label: string) {
  const item = getTreeItemByLabel(page, label)
  await item.click({ button: 'right' })
  await page.waitForTimeout(200)
}

async function openBlankContextMenu(page) {
  const treeContent = page.locator('.tree-content')
  const box = await treeContent.boundingBox()
  if (!box) throw new Error('tree-content not found')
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
  const refreshBtn = page.locator('.left-panel .panel-header button').filter({ hasText: '↻' })
  if (await refreshBtn.count() > 0) {
    await refreshBtn.first().click()
    await page.waitForTimeout(1200)
  }
}

async function openFileInEditor(page, label: string) {
  const item = getTreeItemByLabel(page, label)
  await item.dblclick()
  await page.waitForTimeout(1000)
}

async function getEditorContent(page): Promise<string> {
  return (await page.locator('.monaco-editor .view-lines').textContent()) || ''
}

// 通过 Monaco 模型 API 读取真实内容（不受软换行/视口截断影响）
async function getModelValue(page): Promise<string> {
  return await page.evaluate(() => {
    const editors = (window as any).monaco?.editor?.getEditors?.() || []
    for (const ed of editors) {
      const model = ed.getModel?.()
      if (model) return model.getValue()
    }
    return ''
  })
}

test.describe.serial('rename-open-tab: 重命名已打开文件与标签联动', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.log(`[console ${msg.type()}] ${msg.text()}`)
      }
    })
    await login(page)
    await openProject(page, TEST_PROJECT_PATH)
  })

  /** 删除确认：浏览器原生 confirm 已替换为 IDE 内通用确认弹窗，点击确认键 */
  async function confirmDeleteDialog(page) {
    const overlay = page.locator('.dialog-overlay')
    await expect(overlay).toBeVisible({ timeout: 5000 })
    await overlay.locator('.dialog-btn.primary').click()
    await expect(overlay).toHaveCount(0, { timeout: 5000 })
  }

  test('重命名已打开文件：标签标题更新 + 内容保留 + 无重复标签', async ({ page }) => {
    // —— 准备：关闭可能从上次会话恢复的遗留标签（指向已删除文件，会导致重复）——
    async function closeStaleTabs() {
      for (const name of [FILE_OLD, FILE_NEW]) {
        const tab = page.locator('.tabs-bar .tab').filter({ hasText: name }).first()
        while (await tab.count() > 0) {
          await tab.locator('.tab-close').click()
          await page.waitForTimeout(300)
          const unsavedDialog = page.locator('.modal-dialog').filter({ hasText: '未保存' })
          if (await unsavedDialog.count() > 0) {
            await unsavedDialog.getByRole('button', { name: '不保存' }).click()
            await page.waitForTimeout(300)
          }
        }
      }
    }
    await closeStaleTabs()

    // —— 准备：清理可能残留的旧文件 ——
    for (const name of [FILE_OLD, FILE_NEW]) {
      const item = getTreeItemByLabel(page, name)
      if (await item.count() > 0) {
        await openContextMenu(page, name)
        await selectMenuItem(page, '删除')
        await confirmDeleteDialog(page)
        await page.waitForTimeout(800)
      }
    }
    await refreshProjectPanel(page)

    // —— 1. 新建临时文件 ——
    await openBlankContextMenu(page)
    await selectMenuItem(page, '新建文件...')
    await fillInputDialog(page, FILE_OLD)
    await confirmInputDialog(page)
    await page.waitForTimeout(1500)
    await refreshProjectPanel(page)
    await expect(getTreeItemByLabel(page, FILE_OLD)).toBeVisible({ timeout: 5000 })
    console.log('✓ 步骤1: 新建文件', FILE_OLD)

    // —— 2. 打开文件并写入内容保存 ——
    await openFileInEditor(page, FILE_OLD)
    await expect(page.locator('.monaco-editor')).toBeVisible()

    const editor = page.locator('.monaco-editor')
    await editor.click()
    await page.keyboard.type(FILE_CONTENT)
    await page.keyboard.press('Control+s')
    await page.waitForTimeout(800)

    // 验证标签标题正确且为激活
    const oldTab = page.locator('.tabs-bar .tab').filter({ hasText: FILE_OLD })
    await expect(oldTab).toBeVisible()
    await expect(oldTab).toHaveClass(/active/)

    // 记录重命名前内容
    const contentBefore = await getEditorContent(page)
    console.log('✓ 步骤2: 已打开并保存，标签="' + FILE_OLD + '"，内容长度=' + contentBefore.length)
    expect(contentBefore.replace(/\s/g, ''), '内容应包含写入的文本').toContain('Hellorenametest')

    await page.screenshot({ path: 'e2e/screenshots/rename-before.png' })

    // —— 3. 重命名文件 ——
    await openContextMenu(page, FILE_OLD)
    await selectMenuItem(page, '重命名')
    await fillInputDialog(page, FILE_NEW)
    await confirmInputDialog(page)
    await page.waitForTimeout(2000) // 等待 fsWatch rename 事件 + UI 联动

    console.log('✓ 步骤3: 触发重命名', FILE_OLD, '→', FILE_NEW)

    // —— 4. 验证标签标题更新 ——
    await expect(page.locator('.tabs-bar .tab').filter({ hasText: FILE_OLD })).toHaveCount(0)
    const newTab = page.locator('.tabs-bar .tab').filter({ hasText: FILE_NEW })
    await expect(newTab).toBeVisible({ timeout: 5000 })
    await expect(newTab).toHaveClass(/active/)
    console.log('✓ 步骤4: 标签标题已更新为', FILE_NEW, '且为激活态')

    // —— 5. 验证内容保留（非空）——
    await page.waitForTimeout(500)
    const contentAfter = await getEditorContent(page)
    console.log('✓ 步骤5: 重命名后内容长度=' + contentAfter.length)
    expect(contentAfter.length, '编辑器内容不应为空').toBeGreaterThan(0)
    expect(contentAfter.replace(/\s/g, ''), '内容应保留').toContain('Hellorenametest')

    await page.screenshot({ path: 'e2e/screenshots/rename-after.png' })

    // —— 6. 验证文件树更新 ——
    await refreshProjectPanel(page)
    await expect(getTreeItemByLabel(page, FILE_NEW)).toBeVisible({ timeout: 5000 })
    await expect(getTreeItemByLabel(page, FILE_OLD)).toHaveCount(0)
    console.log('✓ 步骤6: 文件树已更新')

    // —— 🔍 探测：从文件树再次点击新文件，不应创建重复标签 ——
    const tabCountBefore = await page.locator('.tabs-bar .tab').count()
    await openFileInEditor(page, FILE_NEW)
    await page.waitForTimeout(1000)
    const tabCountAfter = await page.locator('.tabs-bar .tab').count()
    console.log('🔍 探测: 重命名后再次打开，标签数 ' + tabCountBefore + ' → ' + tabCountAfter)
    expect(tabCountAfter, '不应创建重复标签').toBe(tabCountBefore)

    // —— 🔍 探测：编辑器仍可正常编辑（重命名后模型可用）——
    // 记录编辑前 view-lines 内容长度
    const beforeEditLen = (await getEditorContent(page)).replace(/\s/g, '').length
    await editor.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type(' appended')
    await page.waitForTimeout(300)
    const afterEditLen = (await getEditorContent(page)).replace(/\s/g, '').length
    expect(afterEditLen, '重命名后编辑器仍可接受输入').toBeGreaterThan(beforeEditLen)
    console.log('🔍 探测: 重命名后编辑器仍可正常编辑，内容长度 ' + beforeEditLen + ' → ' + afterEditLen)
    await page.keyboard.press('Control+s')
    await page.waitForTimeout(500)

    // —— 清理：先关闭标签（触发 documentClosed 清理后端文档，避免遗留状态污染下次会话），再删文件 ——
    // 关闭标签可能触发"未保存修改"对话框，需点"不保存"
    const cleanupTab = page.locator('.tabs-bar .tab').filter({ hasText: FILE_NEW }).first()
    while (await cleanupTab.count() > 0) {
      await cleanupTab.locator('.tab-close').click()
      await page.waitForTimeout(300)
      // 处理可能弹出的未保存对话框
      const unsavedDialog = page.locator('.modal-dialog').filter({ hasText: '未保存' })
      if (await unsavedDialog.count() > 0) {
        await unsavedDialog.getByRole('button', { name: '不保存' }).click()
        await page.waitForTimeout(300)
      }
    }
    await refreshProjectPanel(page)
    const cleanupItem = getTreeItemByLabel(page, FILE_NEW)
    if (await cleanupItem.count() > 0) {
      await openContextMenu(page, FILE_NEW)
      await selectMenuItem(page, '删除')
      await confirmDeleteDialog(page)
      await page.waitForTimeout(1000)
      console.log('✓ 清理: 已删除临时文件')
    } else {
      console.log('✓ 清理: 树中未找到临时文件，跳过')
    }

    console.log('✅ 全部验证通过')
  })

  test('重命名 markdown 预览标签：标题更新 + 无重复（覆盖非 editor 视图）', async ({ page }) => {
    // 本用例针对"去 editor: 硬编码"修复：.md 文件经 intent 路由解析为 markdown-preview 视图，
    // tabId 为 markdown-preview:${path}。旧实现硬编码 editor: 前缀，匹配不到，预览标签永不更新。
    const MD_OLD = 'rename_md.md'
    const MD_NEW = 'rename_md_v2.md'

    // —— 关闭遗留标签 ——
    for (const name of [MD_OLD, MD_NEW]) {
      const tab = page.locator('.tabs-bar .tab').filter({ hasText: name }).first()
      while (await tab.count() > 0) {
        await tab.locator('.tab-close').click()
        await page.waitForTimeout(300)
        const unsavedDialog = page.locator('.modal-dialog').filter({ hasText: '未保存' })
        if (await unsavedDialog.count() > 0) {
          await unsavedDialog.getByRole('button', { name: '不保存' }).click()
          await page.waitForTimeout(300)
        }
      }
    }
    // —— 清理残留文件 ——
    for (const name of [MD_OLD, MD_NEW]) {
      if (await getTreeItemByLabel(page, name).count() > 0) {
        await openContextMenu(page, name)
        await selectMenuItem(page, '删除')
        await confirmDeleteDialog(page)
        await page.waitForTimeout(800)
      }
    }
    await refreshProjectPanel(page)

    // —— 1. 新建 md 文件 ——
    await openBlankContextMenu(page)
    await selectMenuItem(page, '新建文件...')
    await fillInputDialog(page, MD_OLD)
    await confirmInputDialog(page)
    await page.waitForTimeout(1500)
    await refreshProjectPanel(page)
    await expect(getTreeItemByLabel(page, MD_OLD)).toBeVisible({ timeout: 5000 })

    // —— 2. 双击打开（走 resolveViewId 路由 → markdown-preview 视图）——
    await openFileInEditor(page, MD_OLD)
    await page.waitForTimeout(1000)
    const oldTab = page.locator('.tabs-bar .tab').filter({ hasText: MD_OLD })
    await expect(oldTab).toBeVisible()
    await expect(oldTab).toHaveClass(/active/)
    console.log('✓ md 步骤2: 已打开 markdown-preview 标签', MD_OLD)

    // —— 3. 重命名 ——
    await openContextMenu(page, MD_OLD)
    await selectMenuItem(page, '重命名')
    await fillInputDialog(page, MD_NEW)
    await confirmInputDialog(page)
    await page.waitForTimeout(2000)
    console.log('✓ md 步骤3: 触发重命名', MD_OLD, '→', MD_NEW)

    // —— 4. 验证标签标题更新（硬编码 bug 的直接验证点）——
    await expect(page.locator('.tabs-bar .tab').filter({ hasText: MD_OLD })).toHaveCount(0)
    const newTab = page.locator('.tabs-bar .tab').filter({ hasText: MD_NEW })
    await expect(newTab).toBeVisible({ timeout: 5000 })
    await expect(newTab).toHaveClass(/active/)
    await expect(page.locator('.tabs-bar .tab').filter({ hasText: MD_NEW })).toHaveCount(1)
    console.log('✓ md 步骤4: 标签标题已更新为', MD_NEW, '且唯一、激活')

    await page.screenshot({ path: 'e2e/screenshots/rename-md-after.png' })

    // —— 5. 文件树更新 ——
    await refreshProjectPanel(page)
    await expect(getTreeItemByLabel(page, MD_NEW)).toBeVisible({ timeout: 5000 })
    await expect(getTreeItemByLabel(page, MD_OLD)).toHaveCount(0)

    // —— 🔍 探测：从树再次双击，不应创建重复标签 ——
    const tabCountBefore = await page.locator('.tabs-bar .tab').count()
    await openFileInEditor(page, MD_NEW)
    await page.waitForTimeout(1000)
    const tabCountAfter = await page.locator('.tabs-bar .tab').count()
    expect(tabCountAfter, '不应创建重复标签').toBe(tabCountBefore)
    console.log('🔍 md 探测: 再次打开标签数', tabCountBefore, '→', tabCountAfter)

    // —— 清理 ——
    const cleanupTab = page.locator('.tabs-bar .tab').filter({ hasText: MD_NEW }).first()
    while (await cleanupTab.count() > 0) {
      await cleanupTab.locator('.tab-close').click()
      await page.waitForTimeout(300)
    }
    await refreshProjectPanel(page)
    if (await getTreeItemByLabel(page, MD_NEW).count() > 0) {
      await openContextMenu(page, MD_NEW)
      await selectMenuItem(page, '删除')
      await confirmDeleteDialog(page)
      await page.waitForTimeout(1000)
    }
    console.log('✅ markdown 用例验证通过')
  })
})
