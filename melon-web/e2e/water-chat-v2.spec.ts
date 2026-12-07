/**
 * Water 会话界面 v2 e2e（Task 7：v2 总装三场景）
 *
 * Mock 模式场景：
 * 1. 导航圆点：两条用户消息后出现（.nav-dots .nd ×2），点击第 1 点 →
 *    目标 .user-msg 获 .nav-flash 闪烁 + boundingBox 进入 .wc-timeline 视口
 * 2. 审批悬浮条：.approval-float 与内联 .approval-card 并存（同一 pending 双渲染），
 *    点悬浮条「允许 1」（data-k="allow"）→ 工具卡 ✔ 完成
 * 3. 姿态 pill：[data-pill="posture"] 下拉选 [data-opt="editAll"] → pill 文案变 Edit-All
 *
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/water-chat-v2.spec.ts
 *
 * v2 界面事实（Task 1-6 总装结果，本 spec 断言依据）：
 * - 无 .wc-header；NavDots 绝对定位于 .water-chat 右侧（.nav-dots .nd，当前点 .nd.cur，
 *   点击 scrollTo 平滑跳转并给 TimelineItem 根打 .nav-flash 1.4s）
 * - ApprovalFloat 在时间线与 Composer 之间（.approval-float，四键 data-k=
 *   allow|allowForSession|always|deny）；内联审批卡 .approval-card 并存不互斥
 * - 姿态/模型 pill（PillDropdown）：按钮 [data-pill="posture|model"]，下拉项 [data-opt="{id}"]
 * - mock 剧本（src/mock/water.ts）：turn/start 50ms 起流 → 150ms 节奏三段 text →
 *   600ms write 工具卡 + onApprovalRequested（turn 暂停待决）→ decide 200ms 续跑
 *   （工具完成 + checkpoint + 「任务完成 ✅」+ onTurnCompleted 合成 usage 尾标）
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

// 与 playwright.config 的 baseURL 同一 env 覆盖口（5173 被占用时可 --port 5174 起 dev 后指定）
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('water-chat-v2.spec.ts')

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

/** 发消息 → 审批「允许」→ 等 turn 完成（发送键恢复） */
async function sendAndApprove(page: Page, text: string) {
  const textarea = page.locator('.water-chat .composer textarea')
  await expect(textarea).toBeVisible({ timeout: 5000 })
  await textarea.fill(text)
  await textarea.press('Enter')

  const approval = page.locator('.water-chat .approval-card')
  await expect(approval).toBeVisible({ timeout: 8000 })
  await approval.getByRole('button', { name: '允许', exact: true }).click()

  const timeline = page.locator('.water-chat .wc-timeline')
  await expect(timeline).toContainText('任务完成 ✅', { timeout: 8000 })
  await expect(page.locator('.water-chat .composer .send-btn')).toBeVisible({ timeout: 8000 })
}

// ════════════════════════════════════════════════════════════════════════════
// Mock 模式用例
// ════════════════════════════════════════════════════════════════════════════

test.describe('water-chat-v2: 会话界面 v2 三场景（Mock 模式）', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await openWaterSessions(page)
    await newSession(page)
  })

  test('导航圆点：两条用户消息后出现，点击定位', async ({ page }) => {
    // 第一条消息走完审批闭环（mock 每次 turn/start 都走流式+审批剧本）
    await sendAndApprove(page, '第一条消息')

    // 第二条消息：turn 2 进入生成中即出现第二个 .user-msg（本地乐观插入）
    const textarea = page.locator('.water-chat .composer textarea')
    await textarea.fill('第二条消息')
    await textarea.press('Enter')
    const userMsgs = page.locator('.water-chat .user-msg')
    await expect(userMsgs).toHaveCount(2, { timeout: 5000 })

    // ≥2 条用户消息后渲染导航圆点：恰好 2 点，scroll-spy 当前点 .nd.cur 存在
    const dots = page.locator('.water-chat .nav-dots .nd')
    await expect(dots).toHaveCount(2, { timeout: 5000 })
    await expect(page.locator('.water-chat .nav-dots .nd.cur')).toHaveCount(1)

    // 等 turn 2 暂停待决（时间线停止新增条目），避免 stick-bottom 与跳转滚动竞争
    await expect(page.locator('.water-chat .approval-card')).toBeVisible({ timeout: 8000 })

    // 点第 1 点 → 第一条用户消息 TimelineItem 根获 .nav-flash（1.4s 闪烁）
    await dots.first().click()
    const firstItem = page.locator('.water-chat .timeline-item.ti-user').first()
    await expect(firstItem).toHaveClass(/nav-flash/, { timeout: 5000 })

    // 第一条 .user-msg boundingBox 进入 .wc-timeline 视口（平滑滚动后收敛）
    const timeline = page.locator('.water-chat .wc-timeline')
    await expect.poll(
      async () => {
        const box = await timeline.boundingBox()
        const ub = await userMsgs.first().boundingBox()
        if (!box || !ub) return false
        return ub.y >= box.y && ub.y + ub.height <= box.y + box.height
      },
      { timeout: 8000 },
    ).toBe(true)
  })

  test('审批悬浮条：出现时可见，与内联卡并存，点「允许 1」工具完成', async ({ page }) => {
    const textarea = page.locator('.water-chat .composer textarea')
    await expect(textarea).toBeVisible({ timeout: 5000 })
    await textarea.fill('帮我写一个文件')
    await textarea.press('Enter')

    // 悬浮审批条出现（v-if pendingOfSession，与内联卡同一数据源双渲染）
    const float = page.locator('.water-chat .approval-float')
    await expect(float).toBeVisible({ timeout: 8000 })
    await expect(float).toContainText('等待审批')
    await expect(float).toContainText('write')
    await expect(float.locator('.af-risk')).toContainText('风险 B')
    // 四级决策键齐全（数字键 1/2/3/4 快捷键面）
    for (const k of ['allow', 'allowForSession', 'always', 'deny']) {
      await expect(float.locator(`button[data-k="${k}"]`)).toHaveCount(1)
    }

    // 与内联审批卡并存（时间线内 TimelineItem 渲染的 .approval-card 不消失）
    const inline = page.locator('.water-chat .approval-card')
    await expect(inline).toBeVisible()
    await expect(inline).toContainText('等待审批 · write')

    // 点悬浮条「允许 1」（带数字键快捷键提示的按钮文案）
    await float.locator('button[data-k="allow"]').click()

    // 决议后双渲染同时退场 + 工具卡完成态 ✔
    await expect(float).toHaveCount(0, { timeout: 8000 })
    await expect(page.locator('.water-chat .approval-card')).toHaveCount(0, { timeout: 8000 })
    // 定位到被批的 write 卡（mock 首轮还登记 todo_write 卡——.tool-card 非唯一，按路径摘要收窄）
    const toolCard = page.locator('.water-chat .tool-card').filter({ hasText: 'src/out.txt' })
    await expect(toolCard.locator('.tc-icon')).toContainText('✔', { timeout: 8000 })
    await expect(toolCard.locator('.tc-state')).toContainText('完成')
  })

  test('姿态 pill：下拉选 Edit-All 生效（pill 文案变化）', async ({ page }) => {
    // 新会话默认姿态 agent（mock session/new posture 缺省 'agent'）
    const pill = page.locator('.water-chat [data-pill="posture"]')
    await expect(pill).toBeVisible({ timeout: 5000 })
    await expect(pill).toContainText('Agent')

    // 打开下拉 → 选 Edit-All（mock session/update 落 posture，本地 sessions 同步补丁）
    await pill.click()
    await page.locator('.water-chat [data-opt="editAll"]').click()

    // pill 文案变化 + 色点修饰类切到 p-edit（POSTURE_PILL_CLASS 映射）
    // 注意：工具行首个 pill 是 dir（目录）pill，须 :has 锁定姿态 pill 本身
    await expect(pill).toContainText('Edit-All')
    await expect(
      page.locator('.water-chat .pill-dd:has([data-pill="posture"])'),
    ).toHaveClass(/p-edit/)
  })

  test('悬浮 Composer：底座绝对定位，完成会话后最后一条内容不被遮挡', async ({ page }) => {
    await sendAndApprove(page, '验证悬浮输入区')

    const dock = page.locator('.water-chat .wc-floating-dock')
    await expect(dock).toBeVisible()
    await expect(dock.locator('.composer')).toBeVisible()
    expect(await dock.evaluate((el) => getComputedStyle(el).position)).toBe('absolute')

    const composerBox = await dock.locator('.composer').boundingBox()
    expect(composerBox).not.toBeNull()
    expect(composerBox!.width).toBeLessThanOrEqual(840)

    const lastItem = page.locator('.water-chat .tl-col > *').last()
    await expect(lastItem).toBeVisible()
    const dockBox = await dock.boundingBox()
    const lastBox = await lastItem.boundingBox()
    expect(dockBox).not.toBeNull()
    expect(lastBox).not.toBeNull()
    expect(lastBox!.y + lastBox!.height).toBeLessThanOrEqual(dockBox!.y)
  })
})

// ════════════════════════════════════════════════════════════════════════════
// 终审补充：窄面板与 reduced-motion 回归（真实浏览器证据）
// ════════════════════════════════════════════════════════════════════════════

test.describe('water-chat-v2: 窄面板与减少动画回归（Mock 模式）', () => {
  test.describe('窄面板（viewport 480px）', () => {
    // 窄视口整段生效：登录/开面板/新建会话均在 480px 下完成
    test.use({ viewport: { width: 480, height: 800 } })

    test.beforeEach(async ({ page }) => {
      await login(page)
      await openWaterSessions(page)
      await newSession(page)
    })

    test('窄面板：Composer 不超出 .water-chat，最后一条内容位于悬浮底座上方', async ({ page }) => {
      await sendAndApprove(page, '窄面板消息')

      const chat = page.locator('.water-chat')
      const dock = chat.locator('.wc-floating-dock')
      await expect(dock).toBeVisible()
      await expect(dock.locator('.composer')).toBeVisible()

      // Composer（含圆角阴影卡片）整体不超出 .water-chat 容器
      const chatBox = await chat.boundingBox()
      const composerBox = await dock.locator('.composer').boundingBox()
      expect(chatBox).not.toBeNull()
      expect(composerBox).not.toBeNull()
      expect(composerBox!.x).toBeGreaterThanOrEqual(chatBox!.x - 0.5)
      expect(composerBox!.x + composerBox!.width).toBeLessThanOrEqual(
        chatBox!.x + chatBox!.width + 0.5,
      )

      // 最后一条时间线内容仍完整位于悬浮底座上方（不被遮挡）
      const lastItem = chat.locator('.tl-col > *').last()
      await expect(lastItem).toBeVisible()
      const dockBox = await dock.boundingBox()
      const lastBox = await lastItem.boundingBox()
      expect(dockBox).not.toBeNull()
      expect(lastBox).not.toBeNull()
      expect(lastBox!.y + lastBox!.height).toBeLessThanOrEqual(dockBox!.y + 0.5)
    })
  })

  test.describe('减少动画（prefers-reduced-motion: reduce）', () => {
    test.beforeEach(async ({ page }) => {
      await login(page)
      await openWaterSessions(page)
      await newSession(page)
    })

    test('减少动画：分组过渡时长为 0s，折叠/展开功能不变', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })

      // 经面板标题栏 panel-action 控件切到「全部会话」拿到项目组（沿用现有 DOM，无新按钮）
      await page.locator('.panel-actions .panel-action-btn[title^="全部会话"]').click()
      const items = page.locator('.water-sessions-view .sgroup-items')
      await expect(items.first()).toBeVisible({ timeout: 5000 })

      // reduced-motion 媒体查询下过渡被移除，计算 transition-duration 为 0s
      const duration = await items
        .first()
        .evaluate((el) => getComputedStyle(el).transitionDuration)
      expect(duration).toBe('0s')

      // 实际折叠/展开一次，确认功能不变（状态类 + ARIA 同步切换）
      const head = page.locator('.water-sessions-view .sgroup-head').first()
      await head.click()
      await expect(items.first()).toHaveClass(/collapsed/)
      await expect(items.first()).toHaveAttribute('aria-hidden', 'true')
      await head.click()
      await expect(items.first()).not.toHaveClass(/collapsed/)
      await expect(items.first()).toHaveAttribute('aria-hidden', 'false')
    })
  })
})
