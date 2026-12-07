/**
 * Water 技能目录 + Water Agent 注册表面板 e2e（#water-skills / #water-agent）
 *
 * Mock 模式场景（清单+开关留面板、详情进 main 改造后）：
 * 1. 左图标栏 ⚡（title="Water 技能"）→ water-skills-view left 面板打开
 * 2. 统计行：三级来源 chips（项目 1 / 用户 2 / 贡献 2）+ catalog 估算 token（超 500 警示色）
 * 3. 技能列表：mock 种子 5 条；code-review（contributed）被 user 同名遮蔽 → 置灰 + "被 用户 遮蔽"角标
 * 4. recentEvents 流：3 条（时间/kind/skill/source/caller，caller 去 # 前缀）
 * 5. 按名禁用开关：debug-trace 初始已禁用（off + 恢复 switch）；恢复/禁用往返；
 *    开关点击不打开详情 tab（ToggleSwitch click.stop）
 * 6. 行点击 → main 区技能详情页（#water-skills/skill-detail）：元信息 + skills/load 全文 pre；
 *    禁用技能（debug-trace）→ -32153 专用提示；面板 description 不再展开全文
 * 7. 左图标栏 🤖（title="Water Agent"）→ water-agent-view；六 agent 卡片
 *    （orchestrator/code/plan/explore/review/office）
 * 8. 卡片点击 → main 区 Agent 详情页（#water-agent/agent-detail）：五维度分区
 *    （persona 空=身份由 context 承担 / context preset / tools 空=全量 /
 *    loop maxTurns 50 + handoff ×0.8 / 其他 spawn+ledger）；切换 explore →
 *    context.params 关 skills/memory（"关"）+ tools 白名单与 deny 列表；
 *    不同 agent 各自独立 tab（detailId 去重键）
 *
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 *   （.env 默认 VITE_USE_MOCK=false；5173 被既有真实模式 dev server 占用时 vite 自动换端口，
 *    用 PLAYWRIGHT_BASE_URL=http://localhost:5174 指向 mock server）
 * 运行：npx playwright test e2e/water-skills-agent.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('water-skills-agent.spec.ts')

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
  await page.locator('.welcome-page .recent-item').first().click()
  await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
  await page.waitForTimeout(500)
}

/** 图标栏容量不足时入口收进「更多视图」；两条路径都兼容。 */
async function openLeftPanel(page: Page, title: string, viewSelector: string) {
  const btn = page.locator(`.left-icon-bar .icon-btn[title="${title}"]`)
  if (await btn.isVisible()) {
    await btn.click()
  } else {
    await page.locator('[data-testid="icon-bar-overflow-top"]').click()
    await page.locator('.ctx-item').filter({ hasText: title }).click()
  }
  await page.waitForSelector(viewSelector, { timeout: 10000 })
  await page.waitForTimeout(300)
}

/** 激活左侧「Water 技能」面板（LeftIconBar ⚡ title="Water 技能"） */
async function openSkillsPanel(page: Page) {
  await openLeftPanel(page, 'Water 技能', '.water-skills-view')
}

/** 激活左侧「Water Agent」面板（LeftIconBar 🤖 title="Water Agent"） */
async function openAgentPanel(page: Page) {
  await openLeftPanel(page, 'Water Agent', '.water-agent-view')
}

test('技能目录面板：统计/列表/遮蔽角标/事件流/禁用开关/行点击进 main 详情', async ({ page }) => {
  await login(page)
  await openSkillsPanel(page)

  // ── 1. 统计行：三级来源 chips（mock 种子 project 1 / user 2 / contributed 2） ──
  await expect(page.locator('.source-chip.chip-project')).toContainText('项目 1')
  await expect(page.locator('.source-chip.chip-user')).toContainText('用户 2')
  await expect(page.locator('.source-chip.chip-contributed')).toContainText('贡献 2')

  // catalog 估算 token：mock 612 > 预算 500 → 警示色
  const tokenEstimate = page.locator('.token-estimate')
  await expect(tokenEstimate).toContainText('612')
  await expect(tokenEstimate).toHaveClass(/warn/)

  // ── 2. 技能列表：5 条种子（water-port / commit-style / code-review×2 / debug-trace） ──
  await expect(page.locator('.skill-row')).toHaveCount(5)
  await expect(page.locator('.skill-row').filter({ hasText: 'water-port' })).toBeVisible()
  await expect(page.locator('.skill-row').filter({ hasText: 'commit-style' })).toBeVisible()
  await expect(page.locator('.skill-row').filter({ hasText: 'debug-trace' })).toBeVisible()
  // source 徽标三色各至少一条
  await expect(page.locator('.source-badge.src-project').first()).toBeVisible()
  await expect(page.locator('.source-badge.src-user').first()).toBeVisible()
  await expect(page.locator('.source-badge.src-contributed').first()).toBeVisible()

  // ── 3. 遮蔽：contributed code-review 置灰 + "被 用户 遮蔽"角标 ──
  const shadowedRow = page.locator('.skill-row.shadowed')
  await expect(shadowedRow).toHaveCount(1)
  await expect(shadowedRow).toContainText('code-review')
  await expect(shadowedRow.locator('.shadow-badge')).toContainText('被 用户 遮蔽')

  // ── 4. recentEvents 流：3 条（kind/skill/source/caller 去 # 前缀） ──
  await expect(page.locator('.events-section')).toContainText('最近使用')
  await expect(page.locator('.event-row')).toHaveCount(3)
  // 最新一条（列表首行）：load code-review user，caller 去掉 # → water-agent
  const firstEvent = page.locator('.event-row').first()
  await expect(firstEvent).toContainText('load')
  await expect(firstEvent).toContainText('code-review')
  await expect(firstEvent).toContainText('water-agent')
  await expect(firstEvent).not.toContainText('#water-agent')

  // ── 5. 按名禁用开关：debug-trace 初始已禁用（off + 恢复 switch）→ 恢复 ──
  const debugRow = page.locator('.skill-row').filter({ hasText: 'debug-trace' })
  await expect(debugRow).toHaveClass(/off/)
  const debugRestore = debugRow.getByRole('switch', { name: '恢复技能 debug-trace' })
  await expect(debugRestore).not.toBeChecked()
  await debugRestore.click()
  const debugDisable = debugRow.getByRole('switch', { name: '禁用技能 debug-trace' })
  await expect(debugDisable).toBeChecked()
  await expect(debugRow).not.toHaveClass(/off/)

  // water-port 禁用往返（启用 → 禁用 → 恢复），同时验证状态样式与开关语义
  const portRow = page.locator('.skill-row').filter({ hasText: 'water-port' })
  const portDisable = portRow.getByRole('switch', { name: '禁用技能 water-port' })
  await expect(portDisable).toBeChecked()
  await portDisable.click()
  const portRestore = portRow.getByRole('switch', { name: '恢复技能 water-port' })
  await expect(portRestore).not.toBeChecked()
  await expect(portRow).toHaveClass(/off/)
  await portRestore.click()
  await expect(portRow.getByRole('switch', { name: '禁用技能 water-port' })).toBeChecked()
  await expect(portRow).not.toHaveClass(/off/)

  // ── 6. 行点击 → main 区技能详情页：元信息 + skills/load 全文 pre ──
  await page.locator('.skill-row').filter({ hasText: 'commit-style' }).click()
  const skillDetail = page.locator('.main-area .water-skill-detail-view')
  await expect(skillDetail).toBeVisible()
  // main tab 标题 = 技能名（params.title）
  await expect(page.locator('.main-area .tab').filter({ hasText: 'commit-style' })).toBeVisible()
  // 元信息：目录来源 user + 启用态
  await expect(skillDetail.locator('.detail-name')).toContainText('commit-style')
  await expect(skillDetail.locator('.source-badge')).toContainText('用户')
  // 全文 pre：mock skills/load 种子（markdown 源文本保真展示）
  await expect(skillDetail.locator('pre.skill-content')).toContainText('# commit-style')
  await expect(skillDetail.locator('pre.skill-content')).toContainText('提交信息风格约定')
  // 面板不再展开全文（详情已迁 main 区）
  const commitDesc = page.locator('.skill-row').filter({ hasText: 'commit-style' }).locator('.skill-desc')
  await expect(commitDesc).not.toHaveClass(/expanded/)

  // 禁用技能行点击 → 详情页 -32153 专用提示（skills/load 拒绝读取全文）；
  // 前面恢复流程已启用 debug-trace，先切回禁用态再点行
  const debugRow2 = page.locator('.skill-row').filter({ hasText: 'debug-trace' })
  await debugRow2.getByRole('switch', { name: '禁用技能 debug-trace' }).click()
  await expect(debugRow2).toHaveClass(/off/)
  await debugRow2.click()
  await expect(page.locator('.main-area .water-skill-detail-view .load-error')).toContainText('已禁用')
  await expect(page.locator('.main-area .water-skill-detail-view pre.skill-content')).toHaveCount(0)
})

test('Agent 注册表面板：六卡片 + 点击进 main 五维度详情（只读，无操作按钮）', async ({ page }) => {
  await login(page)
  await openAgentPanel(page)

  // ── 1. 六 agent 卡片：出厂协调/编码/计划/探索/审查/办公 ──
  await expect(page.locator('.agent-card')).toHaveCount(6)
  const orchestratorCard = page.locator('.agent-card').filter({ hasText: 'water-agent:orchestrator' })
  const codeCard = page.locator('.agent-card').filter({ hasText: 'water-agent:code' })
  const planCard = page.locator('.agent-card').filter({ hasText: 'water-agent:plan' })
  const exploreCard = page.locator('.agent-card').filter({ hasText: 'water-agent:explore' })
  const reviewCard = page.locator('.agent-card').filter({ hasText: 'water-agent:review' })
  const officeCard = page.locator('.agent-card').filter({ hasText: 'water-agent:office' })
  await expect(orchestratorCard).toBeVisible()
  await expect(codeCard).toBeVisible()
  await expect(planCard).toBeVisible()
  await expect(exploreCard).toBeVisible()
  await expect(reviewCard).toBeVisible()
  await expect(officeCard).toBeVisible()
  await expect(codeCard.locator('.visibility-badge')).toContainText('主会话')
  await expect(exploreCard.locator('.visibility-badge')).toContainText('子代理')

  // ── 2. 点击 code → main 区详情页：五维度分区字段渲染 ──
  await codeCard.click()
  const agentDetail = page.locator('.main-area .water-agent-detail-view')
  await expect(agentDetail).toBeVisible()
  // main tab 标题 = agent 名（params.title）
  await expect(page.locator('.main-area .tab').filter({ hasText: 'code' })).toBeVisible()
  // 头部：name/version/注册表键
  await expect(agentDetail.locator('.detail-name')).toContainText('code')
  await expect(agentDetail.locator('.detail-id')).toContainText('water-agent:code')
  // 五维度分区（描述 + persona + context + tools + loop + 其他）
  await expect(agentDetail.locator('.detail-section')).toHaveCount(6)
  // persona 空 → 身份由 context 承担
  await expect(agentDetail.locator('.persona-text')).toContainText('（身份由 context 承担）')
  const detailText = agentDetail.locator('.detail-body')
  // context：preset=code、无覆盖参数提示
  await expect(detailText).toContainText('（无覆盖参数')
  // tools：allow 空 = 全量可用；deny 无
  await expect(detailText).toContainText('全量可用')
  await expect(detailText).toContainText('（无）')
  // loop：agentic / maxTurns 50 / handoff ×0.8
  await expect(detailText).toContainText('agentic')
  await expect(detailText).toContainText('×0.8')
  // 其他：approval auto / defaultModel 继承全局 / spawn 两子代理 / ledger shared
  await expect(detailText).toContainText('（继承全局）')
  await expect(detailText).toContainText('explore')
  await expect(detailText).toContainText('review')
  await expect(detailText).toContainText('shared')
  // 只读：详情页无任何操作按钮
  await expect(agentDetail.locator('button')).toHaveCount(0)

  // ── 3. 点击 explore → 新独立 tab，详情切换：context.params 关 skills/memory ──
  await exploreCard.click()
  await expect(page.locator('.main-area .tab').filter({ hasText: 'explore' })).toBeVisible()
  // 两个详情 tab 并存（detailId 去重：不同 agent 各自 tab）
  await expect(page.locator('.main-area .tab').filter({ hasText: 'code' })).toBeVisible()
  await expect(agentDetail.locator('.detail-name')).toContainText('explore')
  const exploreText = agentDetail.locator('.detail-body')
  await expect(exploreText).toContainText('subagent')
  await expect(exploreText).toContainText('skills')
  await expect(exploreText).toContainText('关')
  await expect(exploreText).toContainText('memory')
  // tools：白名单 + deny 列表
  await expect(exploreText).toContainText('read')
  await expect(exploreText).toContainText('grep')
  await expect(exploreText).toContainText('glob')
  await expect(exploreText).toContainText('write')
  // 面板卡片不再展开五维度详情（详情已迁 main 区）
  await expect(page.locator('.agent-card .detail-group')).toHaveCount(0)
  // review：面板 description 单行截断保留
  await expect(reviewCard.locator('.agent-desc')).toBeVisible()
})
