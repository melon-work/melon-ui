/**
 * Water 会话面 agentTarget 切换器 e2e（决策 11：换 agent 如换模型）
 *
 * Mock 模式场景（单用例全链路）：
 * 1. Composer 第三个 pill（[data-pill="agent"]，posture 与 model 之间）：
 *    选项含「默认」+ code + review（agent/list 种子 code/review=visibility session；
 *    explore=spawned 不入）；mock 新会话 agentTarget 缺省 water-agent:code → pill 显示 code
 * 2. 切 review：pill 显示 review；会话行 .s-agent 徽标显示 review
 * 3. mock 状态断言：Water 面板关开（toggle）→ WaterSessionsView 重挂载重拉 session/list
 *    → 徽标仍 review（mock 状态真实落变，非仅本地乐观补丁）
 * 4. 切回「默认」（[data-opt=""]）：显式清除为出厂调度目标 #water-agent；
 *    面板重拉后当前会话仍在，默认 agent 不显示徽标，pill 保持「默认」
 *
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/water-session-agent.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

// 与 playwright.config 的 baseURL 同一 env 覆盖口（5173 被占用时可 --port 5174 起 dev 后指定）
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('water-session-agent.spec.ts')

// ── helpers（照 water-chat-v2.spec.ts 模式）──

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

/** 激活左侧「Water 会话」面板（LeftIconBar 💧 title="Water 会话"）；再点一次=toggle 关闭 */
function waterIcon(page: Page) {
  return page.locator('.left-icon-bar .icon-btn[title="Water 会话"]')
}

/** 面板关开：WaterSessionsView 重挂载 → onMounted refreshSessions → 从 mock 状态重读 */
async function reopenWaterPanel(page: Page) {
  await waterIcon(page).click() // toggle 关
  await page.waitForTimeout(200)
  await waterIcon(page).click() // 重开 → 重挂载重拉 session/list
  await page.waitForSelector('.water-sessions-view', { timeout: 10000 })
}

// ════════════════════════════════════════════════════════════════════════════
// Mock 模式用例
// ════════════════════════════════════════════════════════════════════════════

test.describe('water-session-agent: 会话面 agentTarget 切换器（Mock 模式）', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await waterIcon(page).click()
    await page.waitForSelector('.water-sessions-view', { timeout: 10000 })
    await page.waitForTimeout(300)
    // 新建会话：mock session/new agentTarget 缺省 water-agent:code；main 区打开 water-chat tab
    await page.locator('.water-sessions-view .ws-new').click()
    await page.waitForSelector('.water-chat', { timeout: 10000 })
    await page.waitForTimeout(300)
  })

  test('agent pill：选项含 默认/code/review，切 review 与回默认全链路', async ({ page }) => {
    const pill = page.locator('.water-chat [data-pill="agent"]')
    await expect(pill).toBeVisible({ timeout: 5000 })
    // 新会话缺省 water-agent:code → pill 短名 code（与 posture/model pill 同排）
    await expect(pill).toContainText('code')

    // 打开下拉：选项 = 默认 + code + review（均含 description 副文本；explore=spawned 不入）
    await pill.click()
    await expect(page.locator('.water-chat .pd-item[data-opt=""]')).toContainText('默认')
    await expect(page.locator('.water-chat .pd-item[data-opt="water-agent:code"]')).toContainText('code')
    await expect(page.locator('.water-chat .pd-item[data-opt="water-agent:review"]')).toContainText('review')
    await expect(page.locator('.water-chat .pd-item[data-opt="water-agent:explore"]')).toHaveCount(0)

    // 切 review → pill 文案变化
    await page.locator('.water-chat [data-opt="water-agent:review"]').click()
    await expect(pill).toContainText('review')

    // 会话行（当前活跃会话）agent 短名徽标显示 review
    const badge = page.locator('.water-sessions-view .session-item.current .s-agent')
    await expect(badge).toBeVisible({ timeout: 5000 })
    await expect(badge).toContainText('review')

    // mock 状态断言：面板关开重拉 session/list → 徽标仍 review（真实落变，非本地乐观补丁）
    await reopenWaterPanel(page)
    await expect(page.locator('.water-sessions-view .session-item.current .s-agent')).toContainText('review')
    await expect(pill).toContainText('review')

    // 切回「默认」：空串清回默认 → 本地 pill 显示 默认
    await pill.click()
    await page.locator('.water-chat [data-opt=""]').click()
    await expect(pill).toContainText('默认')

    // 面板重拉 → 显式清除后为出厂调度目标 #water-agent；默认 agent 不显示徽标
    await reopenWaterPanel(page)
    const defaultSession = page.locator('.water-sessions-view .session-item.current')
    await expect(defaultSession).toBeVisible()
    await expect(defaultSession.locator('.s-agent')).toHaveCount(0)
    await expect(pill).toContainText('默认')
  })
})
