/**
 * 守卫授权面板 e2e（M4 复评波次二——审批即授权撤销面，view=#water-guard/guard-rules）
 *
 * Mock 模式场景：
 * 1. 左图标栏 🛡（title="守卫授权"）→ GuardRulesView left 面板打开
 * 2. 双层清单：用户规则 2（mcp 工具级空 pattern + bash cargo *）/项目规则 1（只读）
 * 3. 撤销用户规则 → 行消失；项目规则无撤销按钮
 *
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/water-guard-rules.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('water-guard-rules.spec.ts')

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

async function openGuardRulesPanel(page: Page) {
  const btn = page.locator('.left-icon-bar .icon-btn[title="守卫授权"]')
  if (await btn.isVisible()) {
    await btn.click()
  } else {
    await page.locator('[data-testid="icon-bar-overflow-top"]').click()
    await page.locator('.ctx-item').filter({ hasText: '守卫授权' }).click()
  }
  await page.waitForSelector('.guard-rules-view', { timeout: 10000 })
  await page.waitForTimeout(300)
}

test.describe('守卫授权面板', () => {
  test('双层清单 + 工具级空 pattern 展示', async ({ page }) => {
    await login(page)
    await openGuardRulesPanel(page)

    await expect(page.locator('.chip').first()).toHaveText(/用户规则 2/)

    const userGroup = page.locator('.rule-group').first()
    // 工具级空 pattern 文案（审批即授权对注入类工具的形态）
    await expect(userGroup.locator('.rule-pattern', { hasText: '工具级' })).toBeVisible()
    // bash 前缀族 pattern
    await expect(userGroup.locator('.rule-pattern', { hasText: 'cargo *' })).toBeVisible()
    // 项目规则只读：无撤销按钮
    const projectGroup = page.locator('.rule-group').nth(1)
    await expect(projectGroup.locator('.del-btn')).toHaveCount(0)
  })

  test('撤销用户规则 → 行消失', async ({ page }) => {
    await login(page)
    await openGuardRulesPanel(page)

    const row = page.locator('.rule-row', { hasText: 'mcp_zhipu_web_search' })
    await expect(row).toBeVisible()
    await row.locator('.del-btn').click()
    await expect(page.locator('.rule-row', { hasText: 'mcp_zhipu_web_search' })).toHaveCount(0, {
      timeout: 5000,
    })
    await expect(page.locator('.chip').first()).toHaveText(/用户规则 1/)
  })
})
