/**
 * 阶段8a Task8 真实后端联调 Run A（临时 spec，跑完删除）：
 *  A1 列表元数据 + category 徽标（entity 归一化修复后）+ 11 插件
 *  A2 内部插件保护（仅重启）/ 外部插件四操作
 *  A3 内部插件 stop -> 错误 toast（后端 -32001）
 *  A4 ai-claude 真实启停/重启 + stateChanged 驱动徽标
 *  A5 双标签页 stateChanged 一致性（TC-05-03）
 *  A6 搜索过滤 + 空态（真实模式子集）
 */
import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('__real_a.spec.ts')

async function login(page: Page, username: string = SPEC_USER, password: string = TEST_PASSWORD) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', {
    timeout: 15000,
  })
  await page.fill('input[placeholder="请输入用户名"]', username)
  await page.fill('input[type="password"]', password)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
}

async function openPlugins(page: Page) {
  await page.click('.left-icon-bar .icon-btn[title="插件"]')
  await page.waitForSelector('.plugins-view', { timeout: 10000 })
  await page.waitForSelector('.plugin-card', { timeout: 15000 })
}

function card(page: Page, id: string) {
  return page.locator('.plugin-card').filter({ hasText: id }).first()
}

test.describe.serial('Phase8a Task8 Run A: 列表/保护/启停/双标签页', () => {
  test('A1 列表元数据 + category 徽标（11 插件）', async ({ page }) => {
    await login(page)
    await openPlugins(page)
    const n = await page.locator('.plugin-card').count()
    console.log('A1_CARD_COUNT=' + n)
    expect(n).toBe(11)

    const core = card(page, '#core-config')
    await expect(core).toBeVisible()
    const coreBadges = core.locator('.category-badge')
    console.log('A1_CORE_BADGES=' + JSON.stringify(await coreBadges.allTextContents()))
    await expect(coreBadges).toHaveCount(1)
    await expect(coreBadges.first()).toHaveText('core')
    await expect(core.locator('.state-badge')).toHaveClass(/running/)
    await expect(core.locator('.state-badge')).toHaveText('运行中')

    const ai = card(page, '#plugin-ai-claude')
    await expect(ai.locator('.plugin-name')).toHaveText('Claude Code AI')
    await expect(ai.locator('.plugin-version')).toHaveText('v0.2.0')
    await expect(ai.locator('.plugin-desc')).toContainText('Claude Code CLI integration')
    await expect(ai.locator('.plugin-id')).toHaveText('#plugin-ai-claude')
    console.log('A1_AI_BADGES=' + JSON.stringify(await ai.locator('.category-badge').allTextContents()))

    // 每卡都有状态徽标
    expect(await page.locator('.plugin-card .state-badge').count()).toBe(n)
  })

  test('A2 内部插件仅重启 / 外部插件四操作', async ({ page }) => {
    await login(page)
    await openPlugins(page)
    const coreBtns = card(page, '#core-config').locator('.card-actions button')
    expect(await coreBtns.allTextContents()).toEqual(['重启'])
    const aiBtns = await card(page, '#plugin-ai-claude')
      .locator('.card-actions button')
      .allTextContents()
    const trimmed = aiBtns.map((t) => t.trim())
    console.log('A2_AI_BUTTONS=' + JSON.stringify(trimmed))
    expect(trimmed).toEqual(expect.arrayContaining(['停止', '重启', '卸载']))
  })

  test('A3 内部插件 stop -> 错误 toast', async ({ page }) => {
    await login(page)
    await openPlugins(page)
    await page.evaluate(async () => {
      await window.__melonPlugins.usePlugins().stop('#core-config')
    })
    const err = page.locator('.notification-toast.toast-error').first()
    await expect(err).toBeVisible({ timeout: 8000 })
    console.log('A3_TOAST=' + (await err.locator('.toast-message').textContent()))
    // 列表状态不受影响（后端拒绝，未发生状态迁移）
    await expect(card(page, '#core-config').locator('.state-badge')).toHaveText('运行中')
  })

  test('A4 ai-claude 真实启停/重启 + stateChanged 驱动徽标', async ({ page }) => {
    await login(page)
    await openPlugins(page)
    const ai = card(page, '#plugin-ai-claude')
    const badge = ai.locator('.state-badge')

    await ai.locator('.card-actions button', { hasText: '停止' }).click()
    await expect(badge).toHaveText('已停止', { timeout: 10000 })
    await expect(badge).toHaveClass(/stopped/)
    console.log('A4_STOP_OK')

    await ai.locator('.card-actions button', { hasText: '启动' }).click()
    await expect(badge).toHaveText('运行中', { timeout: 15000 })
    await expect(badge).toHaveClass(/running/)
    console.log('A4_START_OK')

    await ai.locator('.card-actions button', { hasText: '重启' }).click()
    await expect(badge).toHaveText('运行中', { timeout: 20000 })
    console.log('A4_RESTART_OK')
  })

  test('A5 双标签页 stateChanged 一致性（TC-05-03，双用户适配）', async ({ page }) => {
    // 注：后端 ClientManager.register 对同名 routing_id 原子替换旧连接（old.stop(true)），
    // 同账号双标签页会互踢（新登录杀旧连接+前端自动重连循环）--
    // 文档场景「两标签页均登录 admin」在该语义下不可行，改用双用户验证广播一致性。
    const page2 = await page.context().newPage()
    await login(page)
    await openPlugins(page)
    await login(page2, 'e2e-tab-b', 'e2e-pass-8a')
    await openPlugins(page2)

    const ai = card(page, '#plugin-ai-claude')
    await ai.locator('.card-actions button', { hasText: '停止' }).click()
    // pageB 不做任何操作，徽标经广播自动翻转
    await expect(card(page2, '#plugin-ai-claude').locator('.state-badge')).toHaveText('已停止', {
      timeout: 10000,
    })
    console.log('A5_DUAL_TAB_STOP_OK')
    await ai.locator('.card-actions button', { hasText: '启动' }).click()
    await expect(card(page2, '#plugin-ai-claude').locator('.state-badge')).toHaveText('运行中', {
      timeout: 15000,
    })
    console.log('A5_DUAL_TAB_START_OK')
    await page2.close()
  })

  test('A6 搜索过滤 + 空态（真实子集）', async ({ page }) => {
    await login(page)
    await openPlugins(page)
    const input = page.locator('.plugins-view .search-input')
    await input.fill('claude')
    await expect(page.locator('.plugin-card')).toHaveCount(1)
    await input.fill('core')
    const coreN = await page.locator('.plugin-card').count()
    console.log('A6_CORE_SEARCH_COUNT=' + coreN)
    expect(coreN).toBe(10)
    await input.fill('zzz-no-match')
    await expect(page.locator('.plugins-empty')).toBeVisible()
    console.log('A6_EMPTY_TEXT=' + (await page.locator('.empty-title').textContent()))
    await input.fill('')
    await expect(page.locator('.plugin-card')).toHaveCount(11)
  })
})
