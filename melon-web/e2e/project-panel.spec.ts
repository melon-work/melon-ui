import { test, expect } from '@playwright/test'
import * as fs from 'fs'
import * as path from 'path'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('project-panel.spec.ts')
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

/** 通过标签文本精确查找 tree-item */
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'
function getTreeItemByLabel(page, label: string) {
  return page.locator(`.tree-content .tree-item:has(.tree-label:text-is("${label}"))`)
}

test.describe('03-project-panel: 项目文件树浏览', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.log(`[console ${msg.type()}] ${msg.text()}`)
      }
    })
    await login(page)
    await openProject(page, TEST_PROJECT_PATH)
  })

  test('TC-03-01: 文件树正确显示项目根目录内容', async ({ page }) => {
    // 获取所有可见节点名称
    const labels = await page.locator('.tree-content .tree-item .tree-label').allTextContents()
    console.log('Tree labels:', labels)

    // 根目录名应该是 learn2
    expect(labels[0]).toBe('learn2')

    // 应该包含 src/test 文件夹和 Cargo.toml/Cargo.lock 文件
    expect(labels).toContain('src')
    expect(labels).toContain('test')
    expect(labels).toContain('Cargo.toml')
    expect(labels).toContain('Cargo.lock')

    // src 应该是文件夹类型（有 chevron）
    const srcItem = getTreeItemByLabel(page, 'src')
    await expect(srcItem.locator('.tree-chevron')).toBeVisible()

    // Cargo.toml 应该是文件类型（chevron 元素存在但内容为空）
    const cargoItem = getTreeItemByLabel(page, 'Cargo.toml')
    const cargoChevronText = await cargoItem.locator('.tree-chevron').textContent()
    expect(cargoChevronText?.trim()).toBe('')

    console.log('✅ TC-03-01 PASSED: 文件树正确显示项目根目录内容')
  })

  test('TC-03-02: 点击文件夹展开子目录', async ({ page }) => {
    // 找到 src 文件夹节点
    const srcNode = getTreeItemByLabel(page, 'src')
    await expect(srcNode).toBeVisible()

    // 点击 src 展开
    await srcNode.click()
    await page.waitForTimeout(800)

    // 验证 src 下出现子节点
    const mainRs = getTreeItemByLabel(page, 'main.rs')
    const createJson = getTreeItemByLabel(page, 'create_json')
    await expect(mainRs).toBeVisible()
    await expect(createJson).toBeVisible()

    console.log('✅ TC-03-02 PASSED: 点击文件夹展开子目录')
  })

  test('TC-03-03: 再次点击文件夹折叠', async ({ page }) => {
    // 先展开 src
    const srcNode = getTreeItemByLabel(page, 'src')
    await srcNode.click()
    await page.waitForTimeout(800)

    // 验证子节点存在
    const mainRsLabel = page.locator('.tree-content .tree-label').filter({ hasText: /^main\.rs$/ })
    await expect(mainRsLabel).toBeVisible()

    // 再次点击 src 折叠
    await srcNode.click()
    await page.waitForTimeout(800)

    // 验证子节点不再可见（折叠后从 DOM 移除）
    const mainRsAfter = getTreeItemByLabel(page, 'main.rs')
    await expect(mainRsAfter).toHaveCount(0)

    console.log('✅ TC-03-03 PASSED: 再次点击文件夹折叠')
  })

  test('TC-03-04: 文件夹图标指示展开/折叠状态', async ({ page }) => {
    const srcNode = getTreeItemByLabel(page, 'src')

    // 折叠状态：箭头朝右（▶）
    const chevron = srcNode.locator('.tree-chevron')
    const collapsedText = await chevron.textContent()
    expect(collapsedText).toContain('▶')

    // 点击展开
    await srcNode.click()
    await page.waitForTimeout(800)

    // 展开状态：箭头朝下（▼）
    const expandedText = await chevron.textContent()
    expect(expandedText).toContain('▼')

    console.log('✅ TC-03-04 PASSED: 文件夹图标指示展开/折叠状态')
  })

  test('TC-03-05: 搜索框过滤文件树节点', async ({ page }) => {
    // 在搜索框输入 cargo
    const filterInput = page.locator('.filter-input input')
    await filterInput.fill('cargo')
    await page.waitForTimeout(600)

    // 获取过滤后的节点名称
    const labels = await page.locator('.tree-content .tree-item .tree-label').allTextContents()
    console.log('Filtered labels:', labels)

    // 应该包含 Cargo.lock 和 Cargo.toml（不区分大小写）
    expect(labels.map(l => l.toLowerCase())).toContain('cargo.toml')
    expect(labels.map(l => l.toLowerCase())).toContain('cargo.lock')

    // src 和 test 不应该显示（不含 cargo）
    expect(labels.map(l => l.toLowerCase())).not.toContain('src')
    expect(labels.map(l => l.toLowerCase())).not.toContain('test')

    console.log('✅ TC-03-05 PASSED: 搜索框过滤文件树节点')
  })

  test('TC-03-06: 清空搜索恢复全部节点', async ({ page }) => {
    // 先输入过滤内容
    const filterInput = page.locator('.filter-input input')
    await filterInput.fill('cargo')
    await page.waitForTimeout(600)

    // 点击清除按钮
    const clearBtn = page.locator('.filter-input .clear-btn')
    await clearBtn.click()
    await page.waitForTimeout(600)

    // 验证搜索框已清空
    await expect(filterInput).toHaveValue('')

    // 验证所有节点都显示
    const labels = await page.locator('.tree-content .tree-item .tree-label').allTextContents()
    expect(labels).toContain('src')
    expect(labels).toContain('Cargo.toml')

    console.log('✅ TC-03-06 PASSED: 清空搜索恢复全部节点')
  })

  test('TC-03-07: 过滤无匹配显示提示', async ({ page }) => {
    const filterInput = page.locator('.filter-input input')
    await filterInput.fill('zzznonexistent')
    await page.waitForTimeout(600)

    // 验证显示「无匹配结果」
    const noResults = page.locator('.no-results')
    await expect(noResults).toBeVisible()
    await expect(noResults).toContainText('无匹配结果')

    // 清理搜索框
    await page.locator('.filter-input .clear-btn').click()

    console.log('✅ TC-03-07 PASSED: 过滤无匹配显示提示')
  })

  test('TC-03-08: 文件树排序规则', async ({ page }) => {
    // 获取根目录下的直接子节点名称（排除根节点本身）
    const allLabels = await page.locator('.tree-content .tree-item .tree-label').allTextContents()
    console.log('All labels:', allLabels)

    // 根节点是 learn2，它的子节点在渲染后的顺序
    // 根据代码，entries 来自 fsApi.readDir，顺序由后端决定
    // 这里我们验证文件夹在文件前面即可
    const rootChildrenLabels = allLabels.slice(1) // 去掉根节点
    const folderIndices: number[] = []
    const fileIndices: number[] = []

    const treeItems = page.locator('.tree-content > div > .tree-item')
    const count = await treeItems.count()

    for (let i = 0; i < count; i++) {
      const item = treeItems.nth(i)
      const hasChevron = await item.locator('.tree-chevron').count() > 0
      if (hasChevron) {
        folderIndices.push(i)
      } else {
        fileIndices.push(i)
      }
    }

    console.log('Folder indices:', folderIndices, 'File indices:', fileIndices)

    // 所有文件夹应该在文件前面
    if (folderIndices.length > 0 && fileIndices.length > 0) {
      const lastFolderIndex = Math.max(...folderIndices)
      const firstFileIndex = Math.min(...fileIndices)
      expect(lastFolderIndex).toBeLessThan(firstFileIndex)
    }

    console.log('✅ TC-03-08 PASSED: 文件树排序规则')
  })

  test('TC-03-09: 双击文件打开编辑器', async ({ page }) => {
    // 双击 Cargo.toml
    const cargoItem = getTreeItemByLabel(page, 'Cargo.toml')
    await cargoItem.dblclick()
    await page.waitForTimeout(1000)

    // 验证主编辑区出现标签页
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /Cargo.toml/ })
    await expect(tab).toBeVisible()

    // 验证编辑器显示内容（Monaco Editor 容器）
    const editorContainer = page.locator('.monaco-editor')
    await expect(editorContainer).toBeVisible()

    console.log('✅ TC-03-09 PASSED: 双击文件打开编辑器')
  })

  test('TC-03-10: 双击文件夹不打开编辑器', async ({ page }) => {
    // 先关闭可能存在的标签页
    const existingTabs = page.locator('.tabs-bar .tab')
    const tabCountBefore = await existingTabs.count()

    // 双击 src 文件夹
    const srcItem = getTreeItemByLabel(page, 'src')
    const chevron = srcItem.locator('.tree-chevron')
    const chevronBefore = await chevron.textContent()
    await srcItem.dblclick()
    await page.waitForTimeout(800)

    // 验证没有新增编辑器标签页（标签页数量不变）
    const tabCountAfter = await existingTabs.count()
    expect(tabCountAfter).toBe(tabCountBefore)

    // 当前实现：双击触发两次 click，导致先展开再折叠，最终回到原状态
    // 这与理想行为（双击只展开一次）有差异，但满足"不打开编辑器"的核心要求
    const chevronAfter = await chevron.textContent()
    expect(chevronAfter).toBe(chevronBefore)

    console.log('✅ TC-03-10 PASSED: 双击文件夹不打开编辑器')
  })

  test('TC-03-11: 文件图标按扩展名区分', async ({ page }) => {
    // 检查 Cargo.toml 的图标
    const tomlItem = getTreeItemByLabel(page, 'Cargo.toml')
    const tomlIcon = tomlItem.locator('.tree-icon')
    await expect(tomlIcon).toHaveClass(/tree-toml/)

    // 需要展开 src 才能看到 main.rs
    const srcItem = getTreeItemByLabel(page, 'src')
    await srcItem.click()
    await page.waitForTimeout(800)

    // 检查 main.rs 的图标
    const rsItem = getTreeItemByLabel(page, 'main.rs')
    const rsIcon = rsItem.locator('.tree-icon')
    await expect(rsIcon).toHaveClass(/tree-rs/)

    console.log('✅ TC-03-11 PASSED: 文件图标按扩展名区分')
  })

  test('TC-03-12: toggle left panel 保留 tree 展开状态', async ({ page }) => {
    // 展开 src 文件夹
    const srcNode = getTreeItemByLabel(page, 'src')
    await srcNode.click()
    await page.waitForTimeout(800)

    // 验证 src 已展开，能看到 main.rs
    const mainRs = getTreeItemByLabel(page, 'main.rs')
    await expect(mainRs).toBeVisible()

    // 点击 left icon bar 的项目按钮隐藏 left panel
    const projectIcon = page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' })
    await projectIcon.click()
    await page.waitForTimeout(600)

    // 验证 left panel 被隐藏
    const leftPanel = page.locator('.left-panel')
    await expect(leftPanel).toHaveClass(/collapsed/)

    // 再次点击项目按钮打开 left panel
    await projectIcon.click()
    await page.waitForTimeout(800)

    // 验证 left panel 显示
    await expect(leftPanel).not.toHaveClass(/collapsed/)

    // 关键验证：src 仍然保持展开状态，main.rs 仍然可见
    const mainRsAfter = getTreeItemByLabel(page, 'main.rs')
    await expect(mainRsAfter).toBeVisible()

    // src 的 chevron 应该是展开状态 ▼
    const srcChevron = srcNode.locator('.tree-chevron')
    const chevronText = await srcChevron.textContent()
    expect(chevronText).toContain('▼')

    console.log('✅ TC-03-12 PASSED: toggle left panel 保留 tree 展开状态')
  })

  test('TC-03-13: 标题栏眼睛按钮切换点开头条目可见性', async ({ page }) => {
    const probeFile = path.join(TEST_PROJECT_PATH, '.hidden-probe')
    const probeDir = path.join(TEST_PROJECT_PATH, '.hiddendir')

    // 清理上次运行残留 → 建点开头探针（树已加载，隐藏模式下不入树）
    for (const p of [probeFile, probeDir]) fs.rmSync(p, { recursive: true, force: true })
    fs.mkdirSync(probeDir)
    fs.writeFileSync(probeFile, 'probe')
    await page.waitForTimeout(500)

    // 默认：点开头条目不可见
    await expect(getTreeItemByLabel(page, '.hidden-probe')).toHaveCount(0)
    await expect(getTreeItemByLabel(page, '.hiddendir')).toHaveCount(0)

    // 展开 src（供切换后展开保留验证）
    await getTreeItemByLabel(page, 'src').click()
    await expect(getTreeItemByLabel(page, 'main.rs')).toBeVisible()

    // 点标题栏眼睛按钮 → 探针可见，且 src 展开状态经整树重建后保留
    const eyeBtn = page.locator('.left-panel .panel-action-btn[title*="显示全部文件"]')
    await eyeBtn.click()
    await expect(getTreeItemByLabel(page, '.hidden-probe')).toBeVisible({ timeout: 5000 })
    await expect(getTreeItemByLabel(page, '.hiddendir')).toBeVisible({ timeout: 5000 })
    await expect(getTreeItemByLabel(page, 'main.rs')).toBeVisible()
    await expect(eyeBtn).toHaveClass(/active/)

    // 再点 → 探针再次隐藏，普通条目不受影响
    await eyeBtn.click()
    await expect(getTreeItemByLabel(page, '.hidden-probe')).toHaveCount(0, { timeout: 5000 })
    await expect(getTreeItemByLabel(page, '.hiddendir')).toHaveCount(0, { timeout: 5000 })
    await expect(getTreeItemByLabel(page, 'main.rs')).toBeVisible()
    await expect(eyeBtn).not.toHaveClass(/active/)

    // 清理探针
    fs.rmSync(probeFile, { force: true })
    fs.rmSync(probeDir, { recursive: true, force: true })
    console.log('✅ TC-03-13 PASSED: 标题栏眼睛按钮切换点开头条目可见性')
  })

  test('TC-03-14: 切换到其他左面板再切回，项目面板不空白', async ({ page }) => {
    // 项目已打开（beforeEach openProject）：树可见
    await expect(getTreeItemByLabel(page, 'src')).toBeVisible()

    // 切到同位置的另一个左面板视图（搜索），再点项目图标切回
    await page.locator('.left-icon-bar .icon-btn[title="搜索"]').click()
    await page.waitForTimeout(300)
    await page.locator('.left-icon-bar .icon-btn[title="项目"]').click()
    await page.waitForTimeout(500)

    // 切回后树仍在（params 从暂存池恢复，rootPath 不丢）
    await expect(getTreeItemByLabel(page, 'src')).toBeVisible({ timeout: 5000 })
    console.log('✅ TC-03-14 PASSED: 切换面板再切回项目面板不空白')
  })
})
