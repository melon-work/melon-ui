/**
 * Water 前端 e2e 测试（M1 Task 10：审批闭环回归）
 *
 * Mock 模式主用例：流式 → 审批卡 → 允许 → 工具完成 → turn 完成。
 * 真实后端场景为 P1（内部计划 Task 11 手工冒烟）。
 *
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/water-approval.spec.ts
 *
 * 视图源码参考：
 * - src/views/water/WaterSessionsView.vue   侧栏（.water-sessions-view / .ws-new / .session-item）
 * - src/views/water/WaterChatView.vue       会话主视图（.water-chat / .wc-timeline / Composer）
 * - src/views/water/components/ToolCard.vue     工具卡（.tool-card / .tc-state / .tc-checkpoint）
 * - src/views/water/components/ApprovalCard.vue 审批卡（.approval-card / 四级按钮）
 * - src/views/water/components/Composer.vue     输入区（.composer / .send-btn / .stop-btn）
 * - src/views/statusbar/WaterStatus.vue     StatusBar 段（.water-status / .ws-pending）
 * - src/mock/water.ts                       mock 流程：turn/start 流式四段（50ms onTurnStarted
 *   → text 三段式 150ms 节奏 → 600ms write 工具卡 + onApprovalRequested），approval/decide
 *   200ms 续跑（工具完成带 checkpoint + "任务完成 ✅" + onTurnCompleted）
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

// 与 playwright.config 的 baseURL 同一 env 覆盖口（5173 被占用时可 --port 5174 起 dev 后指定）
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('water-approval.spec.ts')

// ── helpers（照 ai-assistant.spec.ts 模式）──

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

// ════════════════════════════════════════════════════════════════════════════
// Mock 模式用例
// ════════════════════════════════════════════════════════════════════════════

test.describe('water-approval: Water 审批闭环（Mock 模式）', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await openWaterSessions(page)
    await newSession(page)
  })

  test('流式 → 审批卡 → 允许 → 工具完成 → turn 完成', async ({ page }) => {
    // 输入消息发送（Enter）
    const textarea = page.locator('.water-chat .composer textarea')
    await expect(textarea).toBeVisible({ timeout: 5000 })
    await textarea.fill('帮我写一个文件')
    await textarea.press('Enter')

    // 用户消息气泡（本地乐观条目）
    await expect(page.locator('.water-chat .user-bubble')).toContainText('帮我写一个文件', {
      timeout: 5000,
    })

    // 流式文本（mock 三段 delta → completed 全量权威覆盖）
    const timeline = page.locator('.water-chat .wc-timeline')
    await expect(timeline).toContainText('好的，我先读取文件', { timeout: 5000 })
    await expect(timeline).toContainText('并执行命令验证。', { timeout: 5000 })

    // 生成中：Composer 显示停止键
    await expect(page.locator('.water-chat .composer .stop-btn')).toBeVisible({ timeout: 5000 })

    // 审批卡出现：「等待审批 · write」+ 风险徽标 + 四级决策按钮
    const approval = page.locator('.water-chat .approval-card')
    await expect(approval).toBeVisible({ timeout: 8000 })
    await expect(approval).toContainText('等待审批 · write')
    await expect(approval.locator('.ac-risk')).toContainText('风险 B')
    await expect(approval.getByRole('button', { name: '允许', exact: true })).toBeVisible()
    await expect(approval.getByRole('button', { name: '本会话允许', exact: true })).toBeVisible()
    await expect(approval.getByRole('button', { name: '总是 ▾', exact: true })).toBeVisible()
    await expect(approval.getByRole('button', { name: '拒绝', exact: true })).toBeVisible()

    // 关联工具卡呈等待审批态（⏸ + awaiting 样式）。按路径摘要锁定 write 卡：
    // mock 首轮 turn 还登记 todo_write 卡（任务清单数据源），.tool-card 非唯一
    const toolCard = page.locator('.water-chat .tool-card').filter({ hasText: 'src/out.txt' })
    await expect(toolCard).toHaveClass(/awaiting/)
    await expect(toolCard.locator('.tc-state')).toContainText('等待审批')

    // 附加断言：审批期间 StatusBar「⚠ 等待审批 (1)」
    await expect(page.locator('.water-status .ws-pending')).toContainText('⚠ 等待审批 (1)', {
      timeout: 5000,
    })

    // 点「允许」→ water/approval/decide（mock 200ms 续跑）
    await approval.getByRole('button', { name: '允许', exact: true }).click()

    // 审批卡消失 + 工具卡完成态（✔ + 完成 + checkpoint 标记 + 摘要）
    await expect(page.locator('.water-chat .approval-card')).toHaveCount(0, { timeout: 8000 })
    await expect(toolCard.locator('.tc-icon')).toContainText('✔', { timeout: 8000 })
    await expect(toolCard.locator('.tc-state')).toContainText('完成')
    await expect(toolCard).not.toHaveClass(/awaiting/)
    await expect(toolCard.locator('.tc-checkpoint')).toBeVisible()
    // 完成卡默认收起一行：点击头部展开后断言输出区（v2.2 移除 <details> 摘要行——
    // 参数/输出并入展开体 .tc-extra；旧 .tc-summary 断言自 v2.2 起在 main 即失败）
    await toolCard.locator('.tc-head').click()
    await expect(toolCard.locator('.tc-extra')).toBeVisible()
    await expect(toolCard.locator('.tc-result')).toContainText('write src/out.txt')

    // 「任务完成 ✅」文本 item
    await expect(timeline).toContainText('任务完成 ✅', { timeout: 8000 })

    // turn 完成：发送键恢复（停止键消失）
    await expect(page.locator('.water-chat .composer .send-btn')).toBeVisible({ timeout: 8000 })
    await expect(page.locator('.water-chat .composer .stop-btn')).toHaveCount(0)

    // StatusBar 恢复（无待审批，water 段整体隐藏）
    await expect(page.locator('.water-status .ws-pending')).toHaveCount(0, { timeout: 5000 })
  })
})
