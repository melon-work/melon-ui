// phase15 统一右键菜单 e2e（真实后端模式）
//
// 设计依据：未公开的设计文档 §7
// 四场景：
//   1. 右键文件夹 vs 文件菜单差异（when: resourceIsFolder 生效）
//   2. tab 单个 vs 多个差异（when: tabCount > 1 生效）
//   3. 插件贡献出现（ai-claude 样板：view/ai-sessions/item/context → 新建会话）
//   4. Monaco 编辑区右键不受框架菜单干扰（claim 规则，REGRESSION 级）

import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase15-contextmenu.spec.ts')
const TEST_PROJECT_PATH = 'F:\\learn\\rust\\learn1'

async function login(page: import('@playwright/test').Page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', { timeout: 15000 })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
}

async function openProject(page: import('@playwright/test').Page) {
  // 启动默认收起面板：左面板收起时先点左侧图标栏 📁 展开（已展开则不动作，防误收起）
  if (await page.locator('.left-panel.collapsed').count()) {
    await page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' }).click()
  }
  const openBtn = page.locator('.project-panel .open-btn')
  await expect(openBtn).toBeVisible({ timeout: 10000 })
  await openBtn.click()
  const dialog = page.locator('.open-folder-dialog')
  await expect(dialog).toBeVisible({ timeout: 10000 })
  await page.locator('.path-input').fill(TEST_PROJECT_PATH)
  await page.locator('.path-input').press('Enter')
  await page.waitForSelector('.file-list .file-item', { timeout: 10000 })
  await page.locator('.dialog-btn.primary').filter({ hasText: /打开/ }).click()
  await expect(dialog).toHaveCount(0, { timeout: 10000 })
  await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
}

/** 统一菜单项文案列表（浮层 Teleport 到 body） */
async function menuLabels(page: import('@playwright/test').Page): Promise<string[]> {
  await expect(page.locator('.ctx-host-menu')).toBeVisible({ timeout: 5000 })
  return page.locator('.ctx-host-menu .ctx-item-label').allTextContents()
}

async function closeMenu(page: import('@playwright/test').Page) {
  await page.keyboard.press('Escape')
  await expect(page.locator('.ctx-host-menu')).toHaveCount(0, { timeout: 5000 })
}

function treeItem(page: import('@playwright/test').Page, label: string) {
  return page.locator(`.project-panel .tree-content .tree-item:has(.tree-label:text-is("${label}"))`)
}

test.describe('phase15 统一右键菜单', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await openProject(page)
  })

  test('右键文件夹 vs 文件：菜单项随 resourceIsFolder 差异化', async ({ page }) => {
    // 文件（Cargo.toml）：打开/复制路径/重命名/删除——无新建/展开
    await treeItem(page, 'Cargo.toml').click({ button: 'right' })
    expect(await menuLabels(page)).toEqual(['打开', '复制路径', '重命名', '删除'])
    await closeMenu(page)

    // 文件夹（src）：展开/复制路径/新建×3/重命名/删除；真实后端预取成功时
    // 追加动态项「从监听中排除/取消排除」（同步读本地集合，互斥二选一）
    await treeItem(page, 'src').click({ button: 'right' })
    const folderLabels = await menuLabels(page)
    expect(folderLabels.slice(0, 7)).toEqual([
      '展开', '复制路径', '新建文件...', '新建文件夹...', '上传文件...', '重命名', '删除',
    ])
    expect(folderLabels.slice(7)).toEqual([
      expect.stringMatching(/^(从监听中排除|取消排除)$/),
    ])
    await closeMenu(page)

    // 工作区根节点：重命名/删除隐藏（!resourceIsRoot）且无监听排除项
    const rootNode = page.locator('.project-panel .tree-content .tree-item').first()
    await rootNode.click({ button: 'right' })
    const labels = await menuLabels(page)
    expect(labels).toEqual(['展开', '复制路径', '新建文件...', '新建文件夹...', '上传文件...'])
    await closeMenu(page)

    // 空白区：新建×3
    await page.locator('.project-panel .tree-content').click({ button: 'right', position: { x: 200, y: 300 } })
    expect(await menuLabels(page)).toEqual(['新建文件...', '新建文件夹...', '上传文件...'])
    await closeMenu(page)
  })

  test('右键文件「打开」等价存量：在编辑器打开', async ({ page }) => {
    await treeItem(page, 'Cargo.toml').click({ button: 'right' })
    await page.locator('.ctx-host-menu .ctx-item', { hasText: '打开' }).click()
    // editor tab 出现（resolveViewId → editor）
    await expect(page.locator('.tabs-bar .tab', { hasText: 'Cargo.toml' })).toBeVisible({ timeout: 10000 })
  })

  test('tab 单/多差异：tabCount > 1 时出现关闭其他/关闭右侧', async ({ page }) => {
    // 仅欢迎页 tab（tabCount=1）
    await page.locator('.tabs-bar .tab').first().click({ button: 'right' })
    expect(await menuLabels(page)).toEqual(['关闭标签页', '复制标签页文件路径'])
    await closeMenu(page)

    // 打开两个顶层文件 → tabCount=3（main.rs 在 src/ 子目录，用 Cargo.lock）
    await treeItem(page, 'Cargo.toml').dblclick()
    await treeItem(page, 'Cargo.lock').dblclick()
    await expect(page.locator('.tabs-bar .tab')).toHaveCount(3, { timeout: 10000 })

    await page.locator('.tabs-bar .tab').nth(1).click({ button: 'right' })
    expect(await menuLabels(page)).toEqual([
      '关闭标签页', '关闭其他标签页', '关闭右侧标签页', '复制标签页文件路径',
    ])

    // 执行「关闭右侧」：Cargo.lock tab 关闭（关闭类命令 args 契约生效）
    await page.locator('.ctx-host-menu .ctx-item', { hasText: '关闭右侧标签页' }).click()
    await expect(page.locator('.tabs-bar .tab')).toHaveCount(2, { timeout: 10000 })
  })

  test('Monaco 编辑区右键不受框架菜单干扰（claim 规则，REGRESSION 级）', async ({ page }) => {
    await treeItem(page, 'Cargo.toml').dblclick()
    await expect(page.locator('.tabs-bar .tab', { hasText: 'Cargo.toml' })).toBeVisible({ timeout: 10000 })

    // 编辑区右键：Monaco 自带菜单（.monaco-menu）出现，统一菜单不出现
    await page.locator('.tab-content .monaco-editor .view-lines').click({ button: 'right' })
    await expect(page.locator('.context-view .monaco-menu')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('.ctx-host-menu')).toHaveCount(0)
    await page.keyboard.press('Escape')
  })

  test('插件贡献：ai-claude 会话右键出现「新建会话」（声明→合并→命令链路）', async ({ page }) => {
    // ai-claude 未加载（无 💬 图标）则跳过：样板场景依赖真实插件环境
    const aiIcon = page.locator('.left-icon-bar .icon-btn', { hasText: '💬' })
    test.skip((await aiIcon.count()) === 0, 'ai-claude 插件未加载（无 💬 图标），跳过')

    await aiIcon.first().click()
    const list = page.locator('.ai-sessions-view .session-item')
    if ((await list.count()) === 0) {
      // 无会话：点头部 ➕ 新建一个（PanelContainer headerActions → ai/newSession）
      await page.locator('.panel-header .panel-action-btn', { hasText: '➕' }).first().click()
      await expect(list.first()).toBeVisible({ timeout: 20000 })
    }

    await list.first().click({ button: 'right' })
    const labels = await menuLabels(page)
    // 内建静态项 + 插件贡献项（contextMenus 声明，9_plugin 沉底）
    expect(labels).toContain('编辑会话（重命名）')
    expect(labels).toContain('新建会话')
    expect(labels[labels.length - 1]).toBe('新建会话')
    await closeMenu(page)
    // Unloaded 注销语义由 vitest（usePluginManager.spec 生命周期用例）覆盖，
    // e2e 不做破坏性插件卸载
  })
})
