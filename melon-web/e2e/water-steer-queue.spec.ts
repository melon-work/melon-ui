/**
 * Water 前端 e2e 测试（M2 Task 8：steer/queue 双通道场景）
 *
 * Mock 模式用例：
 * 1. 生成中 Enter → 入队（「队列:1」提示）→ 审批 allow → 首 turn 完成 →
 *    queued 接力自动开始（时间线出现「排队任务完成」文本）→ 队列提示消失
 * 2. 生成中 Ctrl+Enter → steer（「已注入当前轮」浮标）
 *
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/water-steer-queue.spec.ts
 *
 * mock 时序参考（src/mock/water.ts）：
 * - turn/start 慢速流：50ms onTurnStarted → text 三段 delta（150ms 节奏）
 *   → 600ms write 工具卡 + onApprovalRequested（turn 暂停待决，仍属生成中）
 * - approval/decide：200ms 工具完成 + 「任务完成 ✅」+ onTurnCompleted
 *   → 完成序列尾部挂接力：+400ms onTurnStarted{source:"queued"}（队首出队）
 *   → +300ms 文本「排队任务完成：{text}」+ onTurnCompleted
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

// 与 playwright.config 的 baseURL 同一 env 覆盖口（5173 被占用时可 --port 5174 起 dev 后指定）
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('water-steer-queue.spec.ts')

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

// ════════════════════════════════════════════════════════════════════════════
// Mock 模式用例
// ════════════════════════════════════════════════════════════════════════════

test.describe('water-steer-queue: steer/queue 双通道（Mock 模式）', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await openWaterSessions(page)
    await newSession(page)
  })

  test('生成中 Enter 入队 → 审批 allow → 首 turn 完成 → queued 接力自动开始', async ({ page }) => {
    const textarea = page.locator('.water-chat .composer textarea')
    const timeline = page.locator('.water-chat .wc-timeline')

    // 发第一条消息（进入生成中：慢速流 → 审批暂停）
    await expect(textarea).toBeVisible({ timeout: 5000 })
    await textarea.fill('帮我写一个文件')
    await textarea.press('Enter')
    await expect(page.locator('.water-chat .composer .stop-btn')).toBeVisible({ timeout: 5000 })

    // 生成中输入第二条按 Enter → 入队 → 「队列:1」提示
    await textarea.fill('第二个任务')
    await textarea.press('Enter')
    // v2：.queue-hint/.steer-flash 移至 .composer-wrap（.composer 兄弟节点），断言不再下穿 .composer
    const queueHint = page.locator('.water-chat .queue-hint')
    await expect(queueHint).toBeVisible({ timeout: 5000 })
    await expect(queueHint).toContainText('队列：1')

    // 审批 allow → 首 turn 完成（decide 200ms 续跑）
    const approval = page.locator('.water-chat .approval-card')
    await expect(approval).toBeVisible({ timeout: 8000 })
    await approval.getByRole('button', { name: '允许', exact: true }).click()
    await expect(timeline).toContainText('任务完成 ✅', { timeout: 8000 })

    // queued 接力自动开始：时间线出现「排队任务完成：第二个任务」（完成 +400ms 接力 +300ms 文本）
    await expect(timeline).toContainText('排队任务完成：第二个任务', { timeout: 8000 })

    // 队首出队 → 队列提示消失；接力 turn 完成 → 发送键恢复
    await expect(queueHint).toHaveCount(0, { timeout: 8000 })
    await expect(page.locator('.water-chat .composer .send-btn')).toBeVisible({ timeout: 8000 })
    await expect(page.locator('.water-chat .composer .stop-btn')).toHaveCount(0)
  })

  test('生成中 Ctrl+Enter → steer「已注入当前轮」浮标', async ({ page }) => {
    const textarea = page.locator('.water-chat .composer textarea')

    // 发消息进入生成中
    await expect(textarea).toBeVisible({ timeout: 5000 })
    await textarea.fill('帮我写一个文件')
    await textarea.press('Enter')
    await expect(page.locator('.water-chat .composer .stop-btn')).toBeVisible({ timeout: 5000 })

    // 生成中 Ctrl+Enter → steer → 「已注入当前轮」浮标（2s 自动消失）
    await textarea.fill('顺便改成 hello world')
    await textarea.press('Control+Enter')
    const flash = page.locator('.water-chat .steer-flash')
    await expect(flash).toBeVisible({ timeout: 5000 })
    await expect(flash).toContainText('已注入当前轮')

    // steer 不入队：无队列提示
    await expect(page.locator('.water-chat .queue-hint')).toHaveCount(0)
    // 浮标 2s 后消失
    await expect(flash).toHaveCount(0, { timeout: 5000 })
  })
})
