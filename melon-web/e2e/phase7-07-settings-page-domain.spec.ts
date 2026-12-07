/**
 * Phase 7-07 e2e 测试：设置页 page 型域渲染（未公开的设计文档 §5 验收 1：
 * 「插件设置域在设置页的渲染」——现状为零，本 spec 补齐 mock 可覆盖面）
 *
 * 覆盖用例：
 *   TC-07-01  设置树出现插件 page 型域条目（mock 两个样例域：
 *             #plugin-ai-claude/assistant-page「AI 助手页面」hosted 形态 +
 *             #water-llm/llm-page「Water 模型页面」component 形态，label 以
 *             src/mock/plugin.ts 实际声明为准）
 *   TC-07-02  点击 component 型 page 域：右栏经 viewRegistry 渲染
 *             WaterLlmSettingsView 实际组件（非占位）；page 域无「应用/恢复默认」
 *             按钮（.settings-view__actions 不渲染）；来源标识「由 … 提供」出现
 *   TC-07-03  搜索 keywords 命中 page 型域（「助手页面」→ AI 助手页面域），
 *             点击命中可切换到该域
 *
 * 选择器（与 SettingsView.vue / SettingsTree.vue 实际实现一致）：
 *   .settings-view__search-input / __search-hit / __search-hit-label / __search-hit-domain
 *   .settings-tree__item / .settings-tree__item-label
 *   .settings-view__form-title / .settings-view__form-source / .settings-view__actions
 *   .settings-view__page / .water-llm-settings-view（被引组件根类）/ .global-section
 *
 * Mock 限制（设计 §5.11）：wujie 形态（hosted/url）mock 覆盖不到（无 static server，
 * hosted 页加载 404 会被 wujie 挂起），故 hosted 样例域只断言树条目与搜索/切换，
 * 不断言页面内容；wujie 形态须 worktree 起真后端冒烟。
 *
 * Mock 模式（默认运行）：
 *   cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev -- --port 5174 --strictPort
 *   npx playwright test e2e/phase7-07-settings-page-domain.spec.ts --workers=1 \
 *     --reporter=line          （另开终端；MELON_E2E_BASE_URL=http://localhost:5174）
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase7-07-settings-page-domain.spec.ts')

/** mock/plugin.ts 两个 page 型样例域（label 以 mock 实际声明为准） */
const AI_PAGE = { id: '#plugin-ai-claude/assistant-page', label: 'AI 助手页面', keyword: '助手页面' }
const LLM_PAGE = { id: '#water-llm/llm-page', label: 'Water 模型页面', keyword: '模型页面' }
const LLM_PLUGIN_NAME = 'Water LLM Service' // mock #water-llm 的 name（category 回退源）

// ── login helper（复用 phase7-settings-entry.spec.ts 实现，兼容 mock/真实/欢迎页）──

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
  await Promise.race([
    page.waitForSelector('.tree-content .tree-item', { timeout: 15000 }),
    page.waitForSelector('.project-panel .open-btn', { timeout: 15000 }),
    page.waitForSelector('.welcome-page', { timeout: 15000 }),
  ])
  await page.waitForTimeout(500)
}

/** 通过右侧图标栏齿轮打开设置（复用 phase7-settings-entry 的 openSettingsViaGear） */
async function openSettingsViaGear(page: Page) {
  await page.locator('.right-icon-bar .icon-btn[title="设置"]').click()
  await page.waitForSelector('.settings-view', { timeout: 10000 })
  await page.waitForTimeout(500)
}

/** 定位设置树中指定 label 的条目（.settings-tree__item 含 icon + label 两级 span） */
function treeItem(page: Page, label: string) {
  return page.locator('.settings-tree__item').filter({
    has: page.locator('.settings-tree__item-label', { hasText: label }),
  })
}

test.describe('Phase 7-07 设置页 page 型域渲染', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await openSettingsViaGear(page)
  })

  // ── TC-07-01: 设置树出现两个 mock page 型域条目 ──
  test('TC-07-01 设置树出现插件 page 型域（hosted + component）', async ({ page }) => {
    // hosted 形态样例域（#plugin-ai-claude，category='AI Claude' 显式分组）
    const aiItem = treeItem(page, AI_PAGE.label).first()
    await expect(aiItem).toBeVisible({ timeout: 10000 })
    // component 形态样例域（#water-llm，category 缺省回退插件名 Water LLM Service）
    const llmItem = treeItem(page, LLM_PAGE.label).first()
    await expect(llmItem).toBeVisible({ timeout: 10000 })

    // 两个插件域各归各自分组（分组标题 = category；llm-page 未声明 category → 插件名）
    const llmGroup = page
      .locator('.settings-tree__group-title')
      .filter({ hasText: LLM_PLUGIN_NAME })
      .first()
    await expect(llmGroup).toBeVisible()

    // 树条目非置灰（两插件 mock 状态均为 Running）
    await expect(aiItem).not.toHaveClass(/settings-tree__item--disabled/)
    await expect(llmItem).not.toHaveClass(/settings-tree__item--disabled/)
  })

  // ── TC-07-02: 点击 component 型 page 域 → 右栏渲染被引组件 ──
  test('TC-07-02 component 型 page 域渲染 WaterLlmSettingsView', async ({ page }) => {
    // 点击 water-llm 的 component 型 page 域（view=#water-llm/llm-settings）
    await treeItem(page, LLM_PAGE.label).first().click()

    // 右栏域标题切换 + 来源标识（未公开的设计文档 §3.3：所有插件域一致显示）
    await expect(page.locator('.settings-view__form-title')).toHaveText(LLM_PAGE.label, {
      timeout: 5000,
    })
    const source = page.locator('.settings-view__form-source')
    await expect(source).toBeVisible()
    await expect(source).toContainText(`由 ${LLM_PLUGIN_NAME} 提供`)

    // page 分支渲染：设置页激活后组件实际挂载（WaterLlmSettingsView 根类），
    // 全局参数区是其特征元素（provider 列表 mock 下可能为空态，但全局参数区恒渲染）
    const pageContent = page.locator('.settings-view__page .water-llm-settings-view')
    await expect(pageContent).toBeVisible({ timeout: 10000 })
    await expect(pageContent.locator('.global-section .section-title')).toHaveText('全局参数')

    // page 域旁路：无「应用/恢复默认」按钮（数据面插件自管，不走统一保存链路）
    await expect(page.locator('.settings-view__actions')).toHaveCount(0)
    // page 域无 scope 概念：scope 徽标隐藏 + User/Workspace 切换禁用（非隐藏）
    await expect(page.locator('.settings-view__form-scope')).toHaveCount(0)
    const userTab = page.locator('.settings-view__tab', { hasText: 'User' })
    await expect(userTab).toBeDisabled()
  })

  // ── TC-07-03: 搜索 keywords 命中 page 型域 + 点击切换 ──
  test('TC-07-03 搜索 keyword 命中 page 型域并可切换', async ({ page }) => {
    // 输入「助手页面」：label「AI 助手页面」与 keyword「助手页面」均命中该域
    await page.locator('.settings-view__search-input').fill(AI_PAGE.keyword)
    await expect(page.locator('.settings-view__search-results')).toBeVisible({ timeout: 5000 })

    // 命中项含 AI 助手页面域（domain span 显示注册全名 id）
    const aiHit = page
      .locator('.settings-view__search-hit')
      .filter({ hasText: AI_PAGE.label })
      .first()
    await expect(aiHit).toBeVisible()
    await expect(aiHit.locator('.settings-view__search-hit-domain')).toHaveText(AI_PAGE.id)

    // 点击命中 → 切换到该域（标题切换 + 查询清空 + 结果列表消失）
    await aiHit.click()
    await expect(page.locator('.settings-view__form-title')).toHaveText(AI_PAGE.label, {
      timeout: 5000,
    })
    await expect(page.locator('.settings-view__search-input')).toHaveValue('')
    await expect(page.locator('.settings-view__search-results')).toHaveCount(0)

    // 再以「模型页面」keyword 命中 water-llm page 域并切换回来（component 域可再切换）
    await page.locator('.settings-view__search-input').fill(LLM_PAGE.keyword)
    const llmHit = page
      .locator('.settings-view__search-hit')
      .filter({ hasText: LLM_PAGE.label })
      .first()
    await expect(llmHit).toBeVisible()
    await expect(llmHit.locator('.settings-view__search-hit-domain')).toHaveText(LLM_PAGE.id)
    await llmHit.click()
    await expect(page.locator('.settings-view__form-title')).toHaveText(LLM_PAGE.label, {
      timeout: 5000,
    })
  })
})
