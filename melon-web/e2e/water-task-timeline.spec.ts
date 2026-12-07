/**
 * Water 任务清单退场 + 任务时间线 e2e（Mock 模式）
 *
 * 场景（mock 剧本：会话首轮 turn 注入 todo_write 卡 + todos 推送，审批通过后推
 * 全完成终态；次轮起不再推送——退场可确定性断言）：
 * 1. 退场：首轮走完审批闭环 → TodoBar「✓ 任务完成 3/3」（完成态保持展示）；
 *    发起新对话（次轮 turn started，无新 todo_write）→ TodoBar 整条退场
 * 2. 任务时间线：Composer ☑ → 弹层列每 turn 快照（末次写入=3/3 终态）；
 *    组头点击 → 时间线 todo_write 工具卡 .nav-flash 闪烁定位
 * 3. 退场后历史仍在：次轮进行中弹层仍可翻查首轮快照
 *
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/water-task-timeline.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('water-task-timeline.spec.ts')

async function login(page: Page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', { timeout: 15000 })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
  await page.locator('.welcome-page .recent-item').first().click()
  await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
  await page.waitForTimeout(500)
}

async function sendAndApprove(page: Page, text: string) {
  const textarea = page.locator('.water-chat .composer textarea')
  await expect(textarea).toBeVisible({ timeout: 5000 })
  await textarea.fill(text)
  await textarea.press('Enter')
  const approval = page.locator('.water-chat .approval-card')
  await expect(approval).toBeVisible({ timeout: 8000 })
  await approval.getByRole('button', { name: '允许', exact: true }).click()
  await expect(page.locator('.water-chat .wc-timeline')).toContainText('任务完成 ✅', { timeout: 8000 })
  await expect(page.locator('.water-chat .composer .send-btn')).toBeVisible({ timeout: 8000 })
}

test.describe('water 任务清单退场与任务时间线（Mock 模式）', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await page.locator('.left-icon-bar .icon-btn[title="Water 会话"]').click()
    await page.waitForSelector('.water-sessions-view', { timeout: 10000 })
    await page.locator('.water-sessions-view .ws-new').click()
    await page.waitForSelector('.water-chat', { timeout: 10000 })
    await page.waitForTimeout(300)
  })

  test('首轮完成态保持展示；新对话后 TodoBar 退场；任务时间线仍可翻查并定位', async ({ page }) => {
    // 首轮：todo 镜像到达 → 进行中；审批通过后终态「✓ 任务完成 3/3」保持展示
    const textarea = page.locator('.water-chat .composer textarea')
    await textarea.fill('首轮任务')
    await textarea.press('Enter')
    const bar = page.locator('.water-chat .todo-bar')
    await expect(bar).toBeVisible({ timeout: 8000 })
    await expect(bar).toContainText('任务清单')
    const approval = page.locator('.water-chat .approval-card')
    await expect(approval).toBeVisible({ timeout: 8000 })
    await approval.getByRole('button', { name: '允许', exact: true }).click()
    await expect(page.locator('.water-chat .wc-timeline')).toContainText('任务完成 ✅', { timeout: 8000 })
    await expect(page.locator('.water-chat .composer .send-btn')).toBeVisible({ timeout: 8000 })
    await expect(bar).toContainText('✓ 任务完成')
    await expect(bar).toContainText('3/3')

    // 新对话（次轮 turn started，无新 todo_write）→ TodoBar 整条退场
    await textarea.fill('换个话题')
    await textarea.press('Enter')
    await expect(page.locator('.water-chat .composer .st-chip.gen')).toBeVisible({ timeout: 5000 })
    await expect(bar).toHaveCount(0, { timeout: 3000 })

    // 退场不丢历史：☑ 弹层仍列首轮快照（末次写入=3/3 终态）
    await page.locator('.water-chat .composer [data-tool="tasks"]').click()
    const pop = page.locator('[data-test="task-popover"]')
    await expect(pop).toBeVisible({ timeout: 5000 })
    const groups = pop.locator('[data-test="task-group"]')
    await expect(groups).toHaveCount(1)
    await expect(groups.first()).toContainText('3/3')
    await expect(groups.first()).toContainText('分析根因')

    // 组头点击 → 时间线定位 todo_write 工具卡（nav-flash 闪烁）
    await groups.first().locator('.tt-head').click()
    await expect(page.locator('.water-chat .nav-flash').first()).toBeAttached({ timeout: 3000 })
  })
})
