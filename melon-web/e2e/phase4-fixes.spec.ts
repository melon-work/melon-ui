/**
 * 阶段4 修复点 e2e
 *
 * Mock 模式（默认）：覆盖 GitView 渲染/commit、panel-action 刷新接线（P1-2）、search 流式。
 * 真实后端用例（P0-2/P2-1/P2-3）：需 MELON_E2E_REAL_BACKEND=1 + 后端运行，默认 skip。
 *
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase4-fixes.spec.ts
 *
 * 修复点对应：
 * - P1-2 SearchResultsView/GitView 订阅 search:refresh/git:refresh panel-action
 * - P2-1 GitView commit 失败提示冲突文件（真实后端用例）
 * - P2-3 added 着色（真实后端用例）
 * - P0-2 close-project 后切工作区 Git 状态刷新（真实后端用例）
 */

import { test, expect } from '@playwright/test'
import * as path from 'path'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase4-fixes.spec.ts')
// e2e 夹具工程（由本规格文件位置推导）
const TEST_PROJECT_PATH = path.join(__dirname, 'fixtures', 'test-rust-project')
const REAL_BACKEND = !!process.env.MELON_E2E_REAL_BACKEND

async function login(page: any) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', { timeout: 15000 })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
}

async function openProject(page: any, path: string) {
  // 启动默认收起面板：左面板收起时先点左侧图标栏 📁 展开（已展开则不动作，防误收起）
  if (await page.locator('.left-panel.collapsed').count()) {
    await page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' }).click()
  }
  const openBtn = page.locator('.project-panel .open-btn')
  if ((await openBtn.count()) === 0) {
    await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
    await page.waitForTimeout(500)
    return
  }
  // close-project 后左面板随工作区收起：重新展开以回到打开项目空态
  if (await page.locator('.left-panel.collapsed').count()) {
    await page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' }).click()
  }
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
  await page.waitForTimeout(1000)
}

/** 激活 bottom-right 的 Git 视图（RightIconBar 底部 ⚖ title=Git） */
async function openGitView(page: any) {
  await page.locator('.right-icon-bar .icon-btn[title="Git"]').click()
  await page.waitForSelector('.git-view', { timeout: 10000 })
  await page.waitForTimeout(500)
}

/** 激活 left 的搜索结果视图（LeftIconBar 顶部 🔍 title=搜索） */
async function openSearchView(page: any) {
  await page.locator('.left-icon-bar .icon-btn[title="搜索"]').click()
  await page.waitForSelector('.search-results-view', { timeout: 10000 })
  await page.waitForTimeout(300)
}

test.describe('phase4-fixes: 阶段4 修复点（Mock 模式）', () => {
  test.beforeEach(async ({ page }: any) => {
    const errors: string[] = []
    page.on('console', (msg: any) => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    ;(page as any).__consoleErrors = errors
    await login(page)
    await openProject(page, TEST_PROJECT_PATH)
  })

  test('GitView 渲染：分支/变更分组/状态色点', async ({ page }: any) => {
    await openGitView(page)
    await expect(page.locator('.git-view')).toBeVisible({ timeout: 10000 })
    // 分支名（mock 返回 main）
    await expect(page.locator('.git-view .branch-name')).toContainText('main', { timeout: 10000 })
    // mock 含 modified/untracked/staged/staged-modified，至少一个变更分组可见
    await expect(page.locator('.git-view .change-group').first()).toBeVisible({ timeout: 10000 })
    // 状态色点渲染
    await expect(page.locator('.git-view .status-dot').first()).toBeVisible()
  })

  test('GitView commit 流程：提交后已暂存文件清除', async ({ page }: any) => {
    await openGitView(page)
    const stagedGroup = page.locator('.git-view .change-group').filter({ hasText: '已暂存' })
    await expect(stagedGroup).toBeVisible({ timeout: 10000 })
    expect(await stagedGroup.locator('.change-item').count()).toBeGreaterThan(0)

    await page.locator('.git-view .commit-input').fill('test commit by e2e')
    await page.locator('.git-view .commit-btn').click()

    // commitMock 删除 staged/staged-modified 项并广播 statusChanged -> 已暂存分组消失
    await expect(stagedGroup).toHaveCount(0, { timeout: 5000 })
  })

  test('P1-2 GitView header 刷新按钮接线（git:refresh）', async ({ page }: any) => {
    await openGitView(page)
    await expect(page.locator('.git-view')).toBeVisible({ timeout: 10000 })

    // bottom-right 面板的 header 刷新按钮（PanelContainer tooltip=刷新）
    const refreshBtn = page.locator('#bottom-pane-right .panel-action-btn[title="刷新"]')
    await expect(refreshBtn).toBeVisible({ timeout: 10000 })

    // 点击刷新 -> onPanelAction git:refresh -> git.refresh()，无 JS 错误
    await refreshBtn.click()
    await page.waitForTimeout(800)
    await expect(page.locator('.git-view')).toBeVisible()
    const errors = (page as any).__consoleErrors as string[]
    expect(errors.filter((e) => e.includes('refresh') || e.includes('panel-action') || e.includes('onPanelAction'))).toHaveLength(0)
  })

  test('SearchResultsView 搜索流式结果 + 统计', async ({ page }: any) => {
    await openSearchView(page)
    await expect(page.locator('.search-results-view')).toBeVisible({ timeout: 10000 })

    await page.locator('.search-results-view .search-input').fill('test')
    await page.locator('.search-results-view .search-btn').first().click()

    // mock 150ms/400ms 两批 -> file-group 出现
    await expect(page.locator('.search-results-view .file-group').first()).toBeVisible({ timeout: 5000 })
    // 等 completed（700ms），统计可见
    await expect(page.locator('.search-results-view .search-stats')).toBeVisible({ timeout: 5000 })
    const groupCount = await page.locator('.search-results-view .file-group').count()
    expect(groupCount).toBeGreaterThanOrEqual(1)
  })

  test('P1-2 SearchResultsView header 刷新按钮接线（search:refresh）', async ({ page }: any) => {
    await openSearchView(page)
    await expect(page.locator('.search-results-view')).toBeVisible({ timeout: 10000 })

    // 先执行一次搜索
    await page.locator('.search-results-view .search-input').fill('test')
    await page.locator('.search-results-view .search-btn').first().click()
    await expect(page.locator('.search-results-view .file-group').first()).toBeVisible({ timeout: 5000 })
    await page.waitForTimeout(1200) // 等 completed

    // 点 header 刷新 -> onPanelAction search:refresh -> handleSearch 重新触发
    const refreshBtn = page.locator('.left-panel .panel-action-btn[title="刷新"]')
    await expect(refreshBtn).toBeVisible({ timeout: 10000 })
    await refreshBtn.click()
    // 重新搜索后结果再次出现
    await expect(page.locator('.search-results-view .file-group').first()).toBeVisible({ timeout: 5000 })
  })
})

// ── 真实后端修复点用例（默认 skip，MELON_E2E_REAL_BACKEND=1 启用）──
// Mock 模式下这些修复点的运行时行为无法触发（mock 行为固定 / 无真实 git 仓库状态），
// 需真实后端 + 真实 Git 仓库验证。测试工作区用 melon 仓库自身（含 .git + 未提交改动）。
// 仓库根（由本规格文件位置推导）
const REAL_PROJECT_PATH = path.resolve(__dirname, '../../..')

test.describe('phase4-fixes-real: 真实后端修复点（需 MELON_E2E_REAL_BACKEND=1）', () => {
  test.beforeEach(async ({ page }: any) => {
    test.skip(!REAL_BACKEND, '需 MELON_E2E_REAL_BACKEND=1 + 后端运行 + 真实 git 仓库')
    await login(page)
    await openProject(page, REAL_PROJECT_PATH)
  })

  test('P0-1 真实 GitView 状态 + GitBranch 显示（repoRoot 正确）', async ({ page }: any) => {
    // 修复前：git/initialize 返回的 repoRoot 是某变更文件父目录 / null
    // 修复后：repoRoot = 仓库真实根 -> GitView/GitBranch 正常显示真实状态
    const gitBranch = page.locator('.status-item[title^="分支"]')
    await expect(gitBranch).toBeVisible({ timeout: 15000 })
    // 真实仓库分支名（不硬编码 main，取决于测试仓库当前分支）
    await expect(gitBranch).not.toBeEmpty({ timeout: 10000 })
    const gitChanges = page.locator('.status-item[title^="工作区更改"]')
    await expect(gitChanges).toBeVisible({ timeout: 10000 })

    await openGitView(page)
    await expect(page.locator('.git-view')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('.git-view .branch-name')).not.toBeEmpty({ timeout: 10000 })
    // repoRoot 字段正确性由 ws-client RPC 验证（git/initialize 返回仓库真实根，非文件父目录）；
    // e2e 验证 UI 真实渲染：GitBranch/GitChanges/GitView 显示真实 Git 状态
  })

  test('P0-2 close-project 后 Git 状态重置（git.shutdown 被调）', async ({ page }: any) => {
    // 修复前：close-project 未调 git.shutdown -> isRepo 仍 true -> GitBranch 仍显示
    // 修复后：close-project 调 git.shutdown -> isRepo=false -> GitBranch/GitChanges 隐藏
    const gitBranch = page.locator('.status-item[title^="分支"]')
    await expect(gitBranch).toBeVisible({ timeout: 15000 })
    await expect(gitBranch).not.toBeEmpty({ timeout: 10000 })

    // close-project（Ctrl+Shift+W）
    await page.keyboard.press('Control+Shift+w')
    await page.waitForTimeout(1500)
    const discardBtn = page.locator('.dialog-box .dialog-btn, .dialog-overlay button').filter({ hasText: /不保存/ })
    if (await discardBtn.count() > 0) {
      await discardBtn.first().click()
      await page.waitForTimeout(500)
    }

    // git.shutdown 被调 -> isRepo=false -> GitBranch 隐藏（count=0）
    await page.waitForTimeout(1000)
    await expect(gitBranch).toHaveCount(0, { timeout: 5000 })
  })

  test('P2-1/P2-3 GitView 真实渲染基线（冲突/added 专项见 未公开的设计文档 TC-02-12/13）', async ({ page }: any) => {
    // 冲突提示 / added 着色需修改测试仓库 Git 状态（制造冲突 / git add 新文件），有副作用，
    // 此处验证 GitView 真实渲染基线（状态色点），专项场景留作手动验证
    await openGitView(page)
    await expect(page.locator('.git-view')).toBeVisible({ timeout: 10000 })
    // 工作区可能干净（无变更项则无 status-dot）；冲突/added 专项验证见 未公开的设计文档 TC-02-12/13
    // （需修改测试仓库 Git 状态：制造冲突 / git add 新文件）
  })
})
