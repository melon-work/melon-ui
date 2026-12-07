/**
 * Water 会话页面交互增强 E2E 测试（Mock 模式）：
 * 1. 全量提问导航圆点（28 轮超单页 100 事件上限）、Kimi 风格悬停完整目录、默认左侧 + 一键左右切换、跨页跳转
 * 2. 每轮结束展示 YYYY-MM-DD HH:mm 日期时间
 * 3. 会话历史搜索（Ctrl+F、跨页检索未加载早期内容、自动展开折叠思考块、命中列表与高亮）
 * 4. 排队发送列表编辑按钮（移出队列并回填输入框编辑，支持空输入与已有草稿换行合并）
 */
import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('water-chat-ux.spec.ts')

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
  await page.waitForTimeout(400)
}

async function openWaterSessions(page: Page) {
  await page.locator('.left-icon-bar .icon-btn[title="Water 会话"]').click()
  await page.waitForSelector('.water-sessions-view', { timeout: 10000 })
  await page.waitForTimeout(300)
}

async function newSession(page: Page) {
  await page.locator('.water-sessions-view .ws-new').click()
  await page.waitForSelector('.water-chat', { timeout: 10000 })
  await page.waitForTimeout(250)
}

/** 构造 28 轮（140 事件 > 单页 100 上限）长历史会话，并经草稿切换重开以确保初始仅载尾页 100 条 + 全量 28 条提问索引 */
async function createAndReopenLongSession(page: Page) {
  await newSession(page)
  const ta = page.locator('.water-chat .composer textarea')
  await expect(ta).toBeVisible({ timeout: 5000 })
  await ta.fill('__seed_long_history__')
  await ta.press('Enter')
  // 等待草稿落地为真实会话并完成 28 轮历史写入
  await expect(page.locator('.water-sessions-view .session-item:not(.ws-draft)')).toHaveCount(1, { timeout: 10000 })
  await page.waitForTimeout(800)

  // 切到新建草稿 tab（使 sessionId 变为 draft），再点左侧真实会话切回，稳定触发完整首载（limit=100 + getTimelinePrompts 全量 28 条）
  await newSession(page)
  await page.waitForTimeout(300)
  await page.locator('.water-sessions-view .session-item:not(.ws-draft)').first().click()
  await page.waitForSelector('.water-chat .wc-timeline .ti-user', { timeout: 10000 })
  await page.waitForTimeout(400)
}

test.describe('water-chat-ux: 提问导航 / 历史搜索 / 队列编辑 / 轮次结束时间', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await openWaterSessions(page)
  })

  test('全量提问导航默认左侧、悬停展示全部 28 条目录、支持左右切换、跨页跳转与每轮结束日期时间', async ({ page }) => {
    await createAndReopenLongSession(page)

    const nav = page.locator('.water-chat .nav-dots')
    await expect(nav).toBeVisible({ timeout: 5000 })
    // 默认停靠在左侧
    await expect(nav).toHaveClass(/side-left/)
    // 即使首载只拉了最近 100 条事件（约 20 轮），圆点仍显示全部 28 轮历史提问
    await expect(nav.locator('.nd')).toHaveCount(28, { timeout: 5000 })

    // 悬停轨道 → 展开 Kimi 风格完整目录浮层（一次性列出全部 28 条）
    await nav.hover()
    const popover = nav.locator('.nav-popover')
    await expect(popover).toBeVisible({ timeout: 3000 })
    await expect(popover.locator('.np-item')).toHaveCount(28)
    const firstRow = popover.locator('.np-item').first()
    await expect(firstRow).toContainText('Q1')
    await expect(firstRow).toContainText('早期锚点ALPHA')
    await expect(firstRow).toContainText('早期')

    // 一键切换停靠右侧并再次切回左侧
    await popover.locator('[data-test="nav-toggle-side"]').click()
    await expect(nav).toHaveClass(/side-right/)
    await nav.hover()
    await popover.locator('[data-test="nav-toggle-side"]').click()
    await expect(nav).toHaveClass(/side-left/)

    // 点击 Q1（尚未加载的最早期提问）→ 自动跨页加载并定位到正文
    await nav.hover()
    await expect(popover).toBeVisible()
    await firstRow.click()
    await expect(page.locator('.water-chat .wc-timeline')).toContainText('第 1 轮：请核查早期锚点ALPHA配置', { timeout: 8000 })

    // 每轮结束 usage 尾标展示 YYYY-MM-DD HH:mm 日期时间
    const turnTime = page.locator('.water-chat .usage-mark .turn-time').first()
    await expect(turnTime).toBeVisible()
    await expect(turnTime).toHaveText(/·\s*\d{4}-\d{2}-\d{2} \d{2}:\d{2}/)
  })

  test('会话历史搜索：Ctrl+F 跨页检索早期未加载内容、自动展开折叠思考块、命中列表展示', async ({ page }) => {
    await createAndReopenLongSession(page)

    // 先点击时间线获取视图焦点，再按 Ctrl+F 唤起搜索栏
    await page.locator('.water-chat .wc-timeline').click()
    await page.keyboard.press('Control+f')
    const searchInput = page.locator('[data-test="chat-search-input"]')
    await expect(searchInput).toBeVisible({ timeout: 5000 })

    // 搜索仅存在于未加载第 1 轮的关键词
    await searchInput.fill('早期锚点ALPHA')
    await expect(page.locator('[data-test="chat-search-count"]')).toHaveText('1 / 2', { timeout: 6000 })
    await expect(page.locator('.water-chat .wc-timeline')).toContainText('第 1 轮：请核查早期锚点ALPHA配置', { timeout: 6000 })

    // 展开命中列表，校验高亮片段
    await page.locator('[data-test="chat-search-toggle-list"]').click()
    const results = page.locator('[data-test="chat-search-results"]')
    await expect(results).toBeVisible()
    await expect(results.locator('.sr-item')).toHaveCount(2)
    await expect(results.locator('.sr-mark').first()).toHaveText('早期锚点ALPHA')

    // 搜索隐藏在第 2 轮默认折叠 thinking 块中的关键词 → 自动展开思考块
    await searchInput.fill('隐藏思考线索BETA')
    await expect(page.locator('[data-test="chat-search-count"]')).toHaveText('1 / 1', { timeout: 6000 })
    await expect(page.locator('.water-chat .think-body')).toContainText('隐藏思考线索BETA', { timeout: 6000 })

    // Esc 关闭搜索栏
    await searchInput.press('Escape')
    await expect(searchInput).toHaveCount(0)
  })

  test('排队发送列表编辑按钮：移出队列并回到输入框编辑（支持已有草稿换行合并）', async ({ page }) => {
    await newSession(page)
    const ta = page.locator('.water-chat .composer textarea')
    await expect(ta).toBeVisible({ timeout: 5000 })

    // 发起第一轮进入生成中
    await ta.fill('启动一个任务')
    await ta.press('Enter')
    await expect(page.locator('.water-chat .composer .stop-btn')).toBeVisible({ timeout: 5000 })

    // 排队两条消息
    await ta.fill('排队消息一')
    await ta.press('Enter')
    await ta.fill('排队消息二')
    await ta.press('Enter')
    const chips = page.locator('.water-chat .queue-chip')
    await expect(chips).toHaveCount(2, { timeout: 5000 })

    // 输入框已有草稿时点击第 2 条编辑 → 移除队列第 2 项并换行合并
    await ta.fill('当前草稿')
    await chips.nth(1).locator('.q-edit').click()
    await expect(chips).toHaveCount(1, { timeout: 5000 })
    await expect(ta).toHaveValue('当前草稿\n排队消息二')
    await expect(ta).toBeFocused()

    // 清空输入框后点击第 1 条编辑 → 队列清空、内容回填输入框
    await ta.fill('')
    await chips.first().locator('.q-edit').click()
    await expect(chips).toHaveCount(0, { timeout: 5000 })
    await expect(ta).toHaveValue('排队消息一')
    await expect(ta).toBeFocused()
  })
})
