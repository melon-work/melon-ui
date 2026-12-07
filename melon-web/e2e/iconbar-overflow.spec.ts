// 图标栏溢出 e2e —— 矮窗口下上/下组收进 ⋯ 菜单、激活态透传（ActivityIconBar）
//
// 前置：dev server（mock 模式即可，无项目依赖）。选择器沿用既有约定：
//   .left-icon-bar / .right-icon-bar 根类名 + .icon-btn[title]；菜单 [data-testid="context-menu"]。
// mock 模式插件 slot 追加后：左栏 14+5=19 项、右栏 7+4=11 项（写入断言校准依据）。
// 视口 1280x900：栏高约 840 → 容量约 24 > 19，两侧均不溢出。
// 视口 1280x340：栏高约 284 → 容量 7：左栏上组可见 1、右栏上组可见 2，其余收进 ⋯。

import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('iconbar-overflow.spec.ts')

async function login(page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', { timeout: 15000 })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
}

test('足够高度：图标全部展示，无溢出按钮', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await login(page)
  await expect(page.locator('.left-icon-bar .overflow-btn')).toHaveCount(0)
  await expect(page.locator('.right-icon-bar .overflow-btn')).toHaveCount(0)
  await expect(page.locator('.left-icon-bar .icon-btn[title="用户"]')).toBeVisible()
  await expect(page.locator('.right-icon-bar .icon-btn[title="设置"]')).toBeVisible()
})

test.describe('矮窗口溢出', () => {
  test.use({ viewport: { width: 1280, height: 340 } })

  test('左栏上组收进 ⋯，下组保全，菜单可打开隐藏视图且激活态透传', async ({ page }) => {
    await login(page)

    const overflowBtn = page.locator('.left-icon-bar .icon-bar-top .overflow-btn')
    await expect(overflowBtn).toBeVisible()

    // 下组（Bottom Panel 工具项）优先保全
    await expect(page.locator('.left-icon-bar .icon-btn[title="终端"]')).toBeVisible()
    await expect(page.locator('.left-icon-bar .icon-bar-bottom .overflow-btn')).toHaveCount(0)

    // 上组被收起的项不再直接可见
    await expect(page.locator('.left-icon-bar .icon-btn[title="用户"]')).toHaveCount(0)

    // ⋯ → 菜单列出收起项
    await overflowBtn.click()
    const menu = page.locator('[data-testid="context-menu"]')
    await expect(menu).toBeVisible()
    await expect(menu.locator('.ctx-item', { hasText: '用户' })).toBeVisible()

    // 点击收起项 → 激活对应视图；⋯ 透传激活态（指示条落在 ⋯ 上）
    await menu.locator('.ctx-item', { hasText: '用户' }).click()
    await expect(menu).toHaveCount(0)
    await expect(page.locator('.left-panel')).toBeVisible()
    await expect(overflowBtn).toHaveClass(/active/)
  })

  test('右栏镜像溢出 + Esc 关闭菜单', async ({ page }) => {
    await login(page)

    const overflowBtn = page.locator('.right-icon-bar .icon-bar-top .overflow-btn')
    await expect(overflowBtn).toBeVisible()
    await expect(page.locator('.right-icon-bar .icon-btn[title="设置"]')).toBeVisible() // 下组保全

    await overflowBtn.click()
    const menu = page.locator('[data-testid="context-menu"]')
    await expect(menu).toBeVisible()
    await expect(menu.locator('.ctx-item', { hasText: '流程' })).toBeVisible()
    await expect(menu.locator('.ctx-item', { hasText: '结构' })).toHaveCount(0) // 上组前两项保外

    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
  })
})
