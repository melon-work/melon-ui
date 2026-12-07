/**
 * Water 前端 e2e 测试（审查闭环 + 会话上下文摘要 + Context 能力目录）
 *
 * Mock 模式场景：
 * 1. 新建会话 → 发消息 → 审批 allow → turn 完成（checkpoint 产生）
 * 2. Composer 🔍 → water-review-dialog 打开（DialogManager/ModalDialog 渲染，标题「审查改动」）
 * 3. 断言：文件列表 2 项（src/out.txt、src/second.rs）；默认选中首项；Monaco diff 容器存在
 * 4. 切换第二个文件 → diff 容器仍在
 * 5. 点「回滚到此 checkpoint」→ dialog 关闭（mock restore 返 ok）
 * 6. Composer 悬停卡显示会话消息数/压缩历史；🧩 面板显示 preset 与注册组装块
 *
 * mock fs 说明：water 会话 rootPath 为 D:\mock，fs mock 无该路径文件 → 新侧 readFile
 * 降级为单侧对照（diff 容器存在即可，内容不要求双侧）。
 *
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/water-review.spec.ts
 *
 * 视图源码参考：
 * - src/views/water/WaterReviewDialog.vue    审查 dialog（.water-review / .wr-file / .wr-btn）
 * - src/views/water/components/WaterDiffEditor.vue  Monaco DiffEditor（.water-diff-editor）
 * - src/views/water/WaterContextView.vue     能力目录（.context-catalog / .preset-card / .section-card）
 * - src/components/DialogManager.vue         dialog 渲染（ModalDialog .dialog-overlay/.dialog-box）
 * - src/mock/water.ts                        mock：checkpoint/diff 两文件 + fileContent + context/status + context/capabilities
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

// 与 playwright.config 的 baseURL 同一 env 覆盖口（5173 被占用时可 --port 5174 起 dev 后指定）
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('water-review.spec.ts')

// ── helpers（照 water-approval.spec.ts 模式）──

async function login(page: Page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', {
    timeout: 15000,
  })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
  // 从欢迎页「最近打开」点第一项打开 mock 工作区（触发 workspace/opened → water.setRootPath）
  await page.locator('.welcome-page .recent-item').first().click()
  await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
  await page.waitForTimeout(500)
}

/** 激活左侧「Water 会话」面板（LeftIconBar 💧 title="Water 会话"） */
async function openWaterSessions(page: Page) {
  await page.locator('.left-icon-bar .icon-btn[title="Water 会话"]').click()
  await page.waitForSelector('.water-sessions-view', { timeout: 10000 })
  await page.waitForTimeout(300)
}

/** 点侧栏「＋ 新建会话」按钮，打开 main 区 water-chat tab */
async function newSession(page: Page) {
  await page.locator('.water-sessions-view .ws-new').click()
  await page.waitForSelector('.water-chat', { timeout: 10000 })
  await page.waitForTimeout(300)
}

/** 发消息 → 审批「允许」→ 等 turn 完成（checkpoint 产生） */
async function runApprovedTurn(page: Page) {
  const textarea = page.locator('.water-chat .composer textarea')
  await expect(textarea).toBeVisible({ timeout: 5000 })
  await textarea.fill('帮我写一个文件')
  await textarea.press('Enter')

  const approval = page.locator('.water-chat .approval-card')
  await expect(approval).toBeVisible({ timeout: 8000 })
  await approval.getByRole('button', { name: '允许', exact: true }).click()

  // turn 完成：发送键恢复 + 「任务完成 ✅」
  const timeline = page.locator('.water-chat .wc-timeline')
  await expect(timeline).toContainText('任务完成 ✅', { timeout: 8000 })
  await expect(page.locator('.water-chat .composer .send-btn')).toBeVisible({ timeout: 8000 })
}

// ════════════════════════════════════════════════════════════════════════════
// Mock 模式用例
// ════════════════════════════════════════════════════════════════════════════

test.describe('water-review: Water 审查闭环（Mock 模式）', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await openWaterSessions(page)
    await newSession(page)
    await runApprovedTurn(page)
  })

  test('审查 dialog：文件列表 → Monaco diff → 切换文件 → 回滚关闭', async ({ page }) => {
    // Composer 工具行 🔍 打开最新 checkpoint 审查 dialog
    await page.locator('.water-chat .c-icon[data-tool="review"]').click()
    const dialog = page.locator('.dialog-overlay .dialog-box')
    await expect(dialog).toBeVisible({ timeout: 5000 })
    await expect(dialog.locator('.dialog-title')).toContainText('审查改动')

    // 文件列表 2 项，默认选中首项
    const files = dialog.locator('.wr-file')
    await expect(files).toHaveCount(2, { timeout: 5000 })
    await expect(files.nth(0)).toContainText('src/out.txt')
    await expect(files.nth(1)).toContainText('src/second.rs')
    await expect(files.nth(0)).toHaveClass(/active/)

    // Monaco diff 容器存在（加载较慢，web-first 断言放宽到 10s）
    await expect(
      dialog.locator('.water-diff-editor .monaco-editor').first()
    ).toBeVisible({ timeout: 10000 })

    // 切换第二个文件 → diff 容器仍在
    await files.nth(1).click()
    await expect(files.nth(1)).toHaveClass(/active/)
    await expect(
      dialog.locator('.water-diff-editor .monaco-editor').first()
    ).toBeVisible({ timeout: 10000 })

    // 点「回滚到此 checkpoint」→ mock restore 返 ok → dialog 关闭
    await dialog.getByRole('button', { name: '回滚到此 checkpoint' }).click()
    await expect(page.locator('.dialog-overlay')).toHaveCount(0, { timeout: 5000 })
  })

  test('⚑ 审查入口 + 会话上下文摘要 + 🧩 Context 组装能力目录', async ({ page }) => {
    // ⚑ checkpoints 面板 → 「审查」按钮打开 dialog
    // v2：⚑ 收进 Composer 工具行（.c-icon[data-tool]），弹层为 .cp-popover（点击后才渲染）
    await page.locator('.water-chat .c-icon[data-tool="checkpoints"]').click()
    const cpPanel = page.locator('.water-chat .cp-popover')
    await expect(cpPanel).toBeVisible({ timeout: 5000 })
    await cpPanel.getByRole('button', { name: '审查' }).first().click()
    const dialog = page.locator('.dialog-overlay .dialog-box')
    await expect(dialog).toBeVisible({ timeout: 5000 })
    await expect(dialog.locator('.wr-file')).toHaveCount(2, { timeout: 5000 })
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(page.locator('.dialog-overlay')).toHaveCount(0, { timeout: 5000 })

    // 会话状态并入 Composer 悬停卡，不再依赖独立状态面板
    const budgetTip = page.locator('.water-chat .budget-tip')
    await expect(budgetTip).toContainText('消息数')
    await expect(budgetTip).toContainText('4')
    await expect(budgetTip).toContainText('压缩历史')

    // 原入口改为 Context 能力目录：preset → 组装块
    await page.locator('.right-icon-bar .icon-btn[title="Context 组装能力"]').click()
    const ctx = page.locator('.right-panel .water-context')
    await expect(ctx).toBeVisible({ timeout: 10000 })
    await expect(ctx.locator('.preset-card')).toContainText('code')
    await expect(ctx.locator('.preset-card')).toContainText('3500 tokens')
    await ctx.getByRole('tab', { name: /组装块/ }).click()
    await expect(ctx.locator('.section-card')).toHaveCount(6)
    await expect(ctx.locator('.section-card').first()).toContainText('agent:identity')
  })
})
