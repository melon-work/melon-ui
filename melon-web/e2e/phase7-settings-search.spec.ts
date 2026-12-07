/**
 * Phase 7 e2e 测试：设置搜索（模糊匹配四字段加权）
 *
 * 覆盖用例（TC-02-01 ~ TC-02-06，参考 未公开的设计文档）：
 *   TC-02-01  空查询不显示结果列表（searchHits 返回 null，区别于无结果的空数组）
 *   TC-02-02  description 子串匹配（"字体" → editor.fontSize / appearance.fontFamily）
 *   TC-02-03  key 子串匹配（"tab" → editor.tabSize key 前缀 + insertSpaces 描述）
 *   TC-02-04  description 子串匹配（"缩进"，原任务建议"保存"无设置匹配，适配为"缩进"）
 *   TC-02-05  key/label/字符序列 模糊匹配（"fontSize" / "外观" / "fts"）
 *   TC-02-06  点击命中跳转到对应域（MVP 无高亮/展开/滚动，仅切换 domain + 清空查询）
 *   附加      无结果提示（.settings-view__search-empty 显示）
 *
 * 选择器（BEM 风格，与 SettingsView.vue 实际实现一致）：
 *   .settings-view__search-input       搜索输入框 <input>
 *   .settings-view__search-results     结果列表容器（v-if searchHits?.length > 0）
 *   .settings-view__search-hit         单条结果项 <button>
 *   .settings-view__search-hit-label   结果标签（域级=reg.label，字段级="域 > key"）
 *   .settings-view__search-hit-domain  结果域 id（如 editor / appearance）
 *   .settings-view__search-empty       无结果提示（v-else-if searchHits?.length === 0）
 *   .settings-view__form-title         右侧表单标题（当前域 label）
 *
 * 实现差异说明（相对测试文档 未公开的设计文档）：
 *   1. 实际加权：域级(label/category) *2，字段级(key/description) 原值；
 *      非文档描述的 label 4x / key 3x / category 2x / description 1x。
 *   2. MVP 未实现命中高亮（无 <mark>）、树自动展开（SettingsTree 平铺无收起）、字段滚动；
 *      点击命中仅切换 selectedDomain + 清空 searchQuery。TC-02-06 据此适配。
 *   3. fuzzy-search.ts 的 matchScore 未导出，TC-02-05 通过 UI 验证字符序列匹配生效。
 *   4. "保存"是命令面板关键词，设置注册表无匹配项，TC-02-04 适配为"缩进"。
 *
 * Mock 模式（默认运行）：
 *   cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 *   npx playwright test e2e/phase7-settings-search.spec.ts --reporter=line
 * 指定端口：
 *   MELON_E2E_BASE_URL=http://localhost:5174 npx playwright test e2e/phase7-settings-search.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase7-settings-search.spec.ts')

// ── login helper（复用 phase6.spec.ts 实现，兼容 mock/真实/欢迎页三种启动态）──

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
  // 兼容三种启动态：mock 自动打开项目 / 真实后端未打开项目 / 欢迎页
  await Promise.race([
    page.waitForSelector('.tree-content .tree-item', { timeout: 15000 }),
    page.waitForSelector('.project-panel .open-btn', { timeout: 15000 }),
    page.waitForSelector('.welcome-page', { timeout: 15000 }),
  ])
  await page.waitForTimeout(500)
}

// ── 搜索 helper ──

/** 聚焦搜索框并输入查询（fill 会触发 v-model 更新，searchHits 计算属性同步重算） */
async function searchSettings(page: Page, query: string) {
  await page.locator('.settings-view__search-input').fill(query)
}

test.describe('Phase 7 设置搜索', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    // 打开设置（Ctrl+, 入口，测试文档建议方式）
    await page.keyboard.press('Control+Comma')
    await page.waitForSelector('.settings-view')
  })

  // TC-02-01: 空查询不显示结果列表（null vs 空数组）
  test('TC-02-01 空查询不显示结果列表', async ({ page }) => {
    const input = page.locator('.settings-view__search-input')
    const results = page.locator('.settings-view__search-results')
    const empty = page.locator('.settings-view__search-empty')

    // 聚焦搜索框但不输入：searchHits 为 null，既不渲染结果列表也不渲染无结果提示
    await input.click()
    await expect(results).toHaveCount(0)
    await expect(empty).toHaveCount(0)

    // 输入查询后结果列表出现
    await input.fill('字体')
    await expect(results).toBeVisible({ timeout: 5000 })

    // 清空查询后结果列表再次消失（响应式跟随 query.value.trim()）
    await input.fill('')
    await expect(results).toHaveCount(0)
    await expect(empty).toHaveCount(0)
  })

  // TC-02-02: description 子串匹配（"字体"）
  // "字体" 匹配 editor.fontSize 描述"编辑器字体大小" + appearance.fontFamily 描述"编辑器与界面字体族"
  test('TC-02-02 description 子串匹配（字体）', async ({ page }) => {
    await searchSettings(page, '字体')

    await expect(page.locator('.settings-view__search-results')).toBeVisible({ timeout: 5000 })

    const hits = page.locator('.settings-view__search-hit')
    await expect(hits).toHaveCount(2, { timeout: 5000 })

    // 验证命中标签含字段路径（"域 > fieldKey" 格式）
    const labels = await page.locator('.settings-view__search-hit-label').allTextContents()
    expect(labels.some((l) => l.includes('fontSize'))).toBeTruthy()
    expect(labels.some((l) => l.includes('fontFamily'))).toBeTruthy()

    // 两条命中分别属于 editor 与 appearance 域
    const domains = await page.locator('.settings-view__search-hit-domain').allTextContents()
    expect(domains).toContain('editor')
    expect(domains).toContain('appearance')
  })

  // TC-02-03: key 子串匹配（"tab"）
  // "tab" 匹配 editor.tabSize key（前缀子串，score=80）+ editor.insertSpaces 描述（含 "Tab"，子串 score=53）
  test('TC-02-03 key 子串匹配（tab）', async ({ page }) => {
    await searchSettings(page, 'tab')

    await expect(page.locator('.settings-view__search-results')).toBeVisible({ timeout: 5000 })

    const hits = page.locator('.settings-view__search-hit')
    await expect(hits).toHaveCount(2, { timeout: 5000 })

    // tabSize key 前缀匹配 score=80 > insertSpaces 描述子串 score=53，应排首位
    const firstLabel = await hits.first().locator('.settings-view__search-hit-label').textContent()
    expect(firstLabel).toContain('tabSize')

    // 两条命中均属于 editor 域
    const domains = await page.locator('.settings-view__search-hit-domain').allTextContents()
    expect(domains.every((d) => d === 'editor')).toBeTruthy()
  })

  // TC-02-04: description 子串匹配（"缩进"）
  // 原任务建议"保存"无设置匹配（保存是命令面板关键词，非设置项），适配为"缩进"。
  // "缩进" 匹配 editor.tabSize 描述"缩进空格数"（前缀 score=80）+ insertSpaces 描述"使用空格而非 Tab 缩进"（子串 score=49）
  test('TC-02-04 description 子串匹配（缩进）', async ({ page }) => {
    await searchSettings(page, '缩进')

    await expect(page.locator('.settings-view__search-results')).toBeVisible({ timeout: 5000 })

    const hits = page.locator('.settings-view__search-hit')
    await expect(hits).toHaveCount(2, { timeout: 5000 })

    // tabSize 描述前缀匹配 score=80 > insertSpaces 描述中间子串，应排首位
    const firstLabel = await hits.first().locator('.settings-view__search-hit-label').textContent()
    expect(firstLabel).toContain('tabSize')

    // 两条命中均含"缩进"相关字段
    const labels = await page.locator('.settings-view__search-hit-label').allTextContents()
    expect(labels.some((l) => l.includes('tabSize'))).toBeTruthy()
    expect(labels.some((l) => l.includes('insertSpaces'))).toBeTruthy()
  })

  // TC-02-05: key/label/字符序列 模糊匹配
  // 验证 key 完全匹配、域 label 完全匹配（域级 *2 加权）、字符序列匹配（非连续按序）
  test('TC-02-05 key/label/字符序列 模糊匹配', async ({ page }) => {
    // 1. key 完全匹配："fontSize" 命中 editor/appearance/terminal 三域的 fontSize 字段
    await searchSettings(page, 'fontSize')
    await expect(page.locator('.settings-view__search-results')).toBeVisible({ timeout: 5000 })
    let hits = page.locator('.settings-view__search-hit')
    await expect(hits).toHaveCount(3, { timeout: 5000 })
    let domains = await page.locator('.settings-view__search-hit-domain').allTextContents()
    expect(domains).toContain('editor')
    expect(domains).toContain('appearance')
    expect(domains).toContain('terminal')

    // 2. 域 label 完全匹配："外观" 命中 appearance 域（域级 score=100 *2=200，唯一命中）
    await searchSettings(page, '外观')
    await expect(page.locator('.settings-view__search-results')).toBeVisible({ timeout: 5000 })
    hits = page.locator('.settings-view__search-hit')
    await expect(hits).toHaveCount(1, { timeout: 5000 })
    const label = await hits.first().locator('.settings-view__search-hit-label').textContent()
    expect(label).toBe('外观')
    const domain = await hits.first().locator('.settings-view__search-hit-domain').textContent()
    expect(domain).toBe('appearance')

    // 3. 字符序列匹配："fts" 按序匹配 fontSize key（f..t..s 非连续按序）
    //    匹配 editor.fontSize / appearance.fontSize / terminal.fontSize（+ terminal.defaultShell）
    await searchSettings(page, 'fts')
    await expect(page.locator('.settings-view__search-results')).toBeVisible({ timeout: 5000 })
    hits = page.locator('.settings-view__search-hit')
    await expect(hits.first()).toBeVisible({ timeout: 5000 })
    const seqCount = await hits.count()
    expect(seqCount).toBeGreaterThanOrEqual(3)
    const seqLabels = await page.locator('.settings-view__search-hit-label').allTextContents()
    expect(seqLabels.some((l) => l.includes('fontSize'))).toBeTruthy()
  })

  // TC-02-06: 点击命中跳转到对应域
  // 注：MVP 实现仅切换 selectedDomain + 清空查询，未实现命中高亮/树自动展开/字段滚动。
  // SettingsView.vue 注释明确："不做: 字段级搜索命中高亮滚动(MVP 简化:仅切换 domain)"。
  // 本用例适配为验证：点击命中 → 表单切换到目标域 + 搜索查询清空 + 结果列表消失。
  test('TC-02-06 点击命中跳转到对应域', async ({ page }) => {
    const formTitle = page.locator('.settings-view__form-title')
    await expect(formTitle).toBeVisible()
    const titleBefore = await formTitle.textContent()

    // 搜索"外观"→ 1 条域级命中（appearance 域，label="外观"）
    await searchSettings(page, '外观')
    await expect(page.locator('.settings-view__search-hit')).toHaveCount(1, { timeout: 5000 })

    // 点击命中项（@mousedown.prevent 触发 onSearchHitClick）
    await page.locator('.settings-view__search-hit').first().click()

    // 表单标题切换为 appearance 域 label "外观"
    await expect(formTitle).toHaveText('外观', { timeout: 5000 })
    expect(titleBefore).not.toBe('外观')

    // 搜索查询已清空 → searchHits 回到 null，结果列表消失
    await expect(page.locator('.settings-view__search-input')).toHaveValue('')
    await expect(page.locator('.settings-view__search-results')).toHaveCount(0)
    await expect(page.locator('.settings-view__search-empty')).toHaveCount(0)
  })

  // 附加: 无结果提示显示
  // searchHits 为空数组（非 null），渲染 .settings-view__search-empty 空态
  test('附加 无结果提示显示', async ({ page }) => {
    await searchSettings(page, 'zzzznoexist')

    // 无结果时显示空态提示（query 非空 → searchHits=[] → v-else-if 渲染）
    await expect(page.locator('.settings-view__search-empty')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('.settings-view__search-empty')).toHaveText('未匹配到设置')
    // 无结果项
    await expect(page.locator('.settings-view__search-hit')).toHaveCount(0)
    // 结果列表容器不渲染（v-if length>0 为 false）
    await expect(page.locator('.settings-view__search-results')).toHaveCount(0)

    // 按 Enter 无反应（无选中项可执行，不崩溃）
    await page.keyboard.press('Enter')
    await expect(page.locator('.settings-view')).toBeVisible()
  })
})
