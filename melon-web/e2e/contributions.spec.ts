/**
 * 贡献点统一管理面板 e2e（M4 复评拍板 #4——开关面统一面，view id=contributions）
 *
 * Mock 模式场景：
 * 1. 左图标栏 🎛（title="贡献点"）→ contributions left 面板打开；统计 chips（扩展点 5）
 * 2. 按类型视图：五扩展点分组（组头 owner 小字）；按插件视图：贡献者分组 + 行内扩展点徽标
 * 3. 行内容：entry id 等宽 + 贡献者小字 + 状态徽标 + 展开（条目原文 JSON）
 * 4. 框架根源开关：禁用条目 → 行获"已禁用"角标（供给滤除、禁用清单合并出关闭态行）；
 *    恢复 → 角标消失；mock 种子已禁用一条（#water-memory/tools/memory_save）可恢复往返
 *
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/contributions.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('contributions.spec.ts')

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

async function openContribPanel(page: Page) {
  const btn = page.locator('.left-icon-bar .icon-btn[title="贡献点"]')
  if (await btn.isVisible()) {
    await btn.click()
  } else {
    await page.locator('[data-testid="icon-bar-overflow-top"]').click()
    await page.locator('.ctx-item').filter({ hasText: '贡献点' }).click()
  }
  await page.waitForSelector('.contributions-view', { timeout: 10000 })
  await page.waitForTimeout(300)
}

function group(page: Page, title: string) {
  return page.locator('.contrib-group').filter({
    has: page.locator('.group-title', { hasText: title }),
  })
}

test.describe('贡献点统一管理面板', () => {
  test('按类型分组 + 统计 + 展开原文', async ({ page }) => {
    await login(page)
    await openContribPanel(page)

    // 统计 chips：五扩展点（mock 种子）
    await expect(page.locator('.chip').first()).toHaveText(/扩展点 5/)

    // 按类型：tools 组（含 owner 小字）与条目
    const tools = group(page, 'tools')
    await expect(tools.locator('.group-sub')).toContainText('#water-tools')
    await expect(tools.locator('.entry-name', { hasText: 'bash' })).toBeVisible()

    // 展开条目：条目原文 JSON 块
    await tools.locator('.contrib-row', { hasText: 'bash' }).click()
    await expect(tools.locator('.schema-block')).toBeVisible()
  })

  test('两视图转置：按插件分组 + 扩展点徽标', async ({ page }) => {
    await login(page)
    await openContribPanel(page)

    await page.locator('.view-toggle button', { hasText: '按插件' }).click()
    const wt = group(page, '#water-tools')
    await expect(wt.locator('.entry-name', { hasText: 'read' })).toBeVisible()
    // 行内扩展点徽标
    await expect(wt.locator('.ext-badge').first()).toHaveText('tools')
  })

  test('框架根源开关：种子禁用行恢复往返 + 禁用新条目', async ({ page }) => {
    await login(page)
    await openContribPanel(page)

    // 种子禁用行（#water-memory/tools/memory_save）：已禁用角标 + 恢复按钮
    const memRow = page.locator('.contrib-row', { hasText: 'memory_save' })
    await expect(memRow.locator('.disabled-badge')).toBeVisible()

    // 恢复 → 角标消失
    await memRow.locator('.switch-btn').click()
    await expect(memRow.locator('.disabled-badge')).toHaveCount(0)
    await expect(memRow.locator('.switch-btn')).toHaveText(/禁用/)

    // 再禁用 → 角标回归（恢复种子态，幂等往返）
    await memRow.locator('.switch-btn').click()
    await expect(memRow.locator('.disabled-badge')).toBeVisible()

    // 禁用另一条目：bash 行禁用 → 角标出现 → 恢复
    const bashRow = page.locator('.contrib-row', { hasText: 'bash' })
    await bashRow.locator('.switch-btn').click()
    await expect(bashRow.locator('.disabled-badge')).toBeVisible()
    await bashRow.locator('.switch-btn').click()
    await expect(bashRow.locator('.disabled-badge')).toHaveCount(0)
  })
})
