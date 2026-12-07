/**
 * 阅读内容宽度切换 e2e（layout.contentWidthMode: centered ↔ full）
 *
 * Mock 模式场景（无后端依赖，layout 域落 mockConfigStore）：
 * 1. 命令面板切换闭环：water 会话 .tl-col 居中 840px → 全宽占满时间线容器
 *    （根节点 --content-max-width:none 驱动，Composer/审批条同变量）→ 切回回落
 * 2. 命令面板勾选态：full 时「切换阅读内容宽度」条目 ✓（checked 表达式求值）
 *
 * 前置：dev server mock 模式（仓库 .env 默认 VITE_USE_MOCK=false），
 * 每 test 登录前清 layout section 保证 centered 干净起点。
 * 跑法：VITE_USE_MOCK=true npm run dev -- --port 5174 后
 *       PLAYWRIGHT_BASE_URL=http://localhost:5174 npx playwright test e2e/content-width-toggle.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('content-width-toggle.spec.ts')

/** 读 mockConfigStore 中 layout 域落盘值（无则 null） */
async function mockLayout(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate(() => {
    const store = (window as any).__mockConfigStore as Map<string, unknown> | undefined
    const v = store?.get('layout')
    // mock 层按 {value, scope} 包装存储（见 src/mock/config.ts），取内层 value
    if (v && typeof v === 'object' && 'value' in (v as object)) return (v as any).value
    return (v as Record<string, unknown>) ?? null
  })
}

async function login(page: Page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  // 清 layout 域（登录前：App 启动 ensureAllConfigsLoaded 只跑一次，读到空 → centered 干净起点）
  await page.evaluate(() => {
    const store = (window as any).__mockConfigStore as Map<string, unknown> | undefined
    store?.delete('layout')
  })
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', { timeout: 15000 })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
  // 进 mock 工作区 → 打开 water 会话（照 water-chat-v2.spec 模式）
  await page.locator('.welcome-page .recent-item').first().click()
  await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
  await page.waitForTimeout(500)
  await page.locator('.left-icon-bar .icon-btn[title="Water 会话"]').click()
  await page.waitForSelector('.water-sessions-view', { timeout: 10000 })
  await page.waitForTimeout(300)
  await page.locator('.water-sessions-view .ws-new').click()
  await page.waitForSelector('.water-chat', { timeout: 10000 })
  await page.waitForTimeout(300)
}

async function openCommandPalette(page: Page) {
  await page.keyboard.press('Control+Shift+P')
  await expect(page.locator('.command-palette')).toBeVisible({ timeout: 5000 })
}

/** 执行命令面板条目（输入过滤后回车，palette 单选高亮首项） */
async function runPaletteCommand(page: Page, label: string) {
  await openCommandPalette(page)
  await page.keyboard.type(label)
  await page.waitForTimeout(300)
  await page.keyboard.press('Enter')
  await expect(page.locator('.command-palette')).toHaveCount(0, { timeout: 5000 })
}

test.describe('content-width-toggle: 阅读内容宽度切换（Mock 模式）', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await login(page)
  })

  test('命令切换闭环：会话列居中 840 → 全宽占满容器 → 切回回落', async ({ page }) => {
    const tlCol = page.locator('.water-chat .tl-col')
    await expect(tlCol).toBeVisible()

    // 起点：缺省 centered——computed max-width 840px，物理宽 ≤ 840，根无变量
    expect(await tlCol.evaluate((el) => getComputedStyle(el).maxWidth)).toBe('840px')
    expect((await tlCol.boundingBox())!.width).toBeLessThanOrEqual(840)

    // 命令面板切换 → full：根变量 none，内容列放开占满时间线容器（仅剩容器 padding）
    await runPaletteCommand(page, '切换阅读内容宽度')
    await expect
      .poll(() => tlCol.evaluate((el) => getComputedStyle(el).maxWidth))
      .toBe('none')
    const colBox = (await tlCol.boundingBox())!
    const timelineBox = (await page.locator('.water-chat .wc-timeline').boundingBox())!
    expect(colBox.width).toBeGreaterThan(840)
    // 全宽下内容列贴近容器：差值 ≤ 左 padding 12 + NavDots 避让右 padding 30
    expect(timelineBox.width - colBox.width).toBeLessThanOrEqual(42)
    // 落盘与根变量双验（useLayout apply 同步 documentElement）
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--content-max-width'))).toBe('none')
    const layout = await mockLayout(page)
    expect((layout as Record<string, unknown>)?.contentWidthMode).toBe('full')

    // 再切 → centered：变量移除，computed 回落 840px（var() fallback 生效）
    await runPaletteCommand(page, '切换阅读内容宽度')
    await expect
      .poll(() => tlCol.evaluate((el) => getComputedStyle(el).maxWidth))
      .toBe('840px')
    expect((await tlCol.boundingBox())!.width).toBeLessThanOrEqual(840)
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--content-max-width'))).toBe('')
  })

  test('命令面板勾选态：full 时条目 ✓，centered 无勾选', async ({ page }) => {
    await runPaletteCommand(page, '切换阅读内容宽度')
    await expect
      .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--content-max-width')))
      .toBe('none')

    await openCommandPalette(page)
    await page.keyboard.type('切换阅读内容宽度')
    await page.waitForTimeout(300)
    // checked: "layout.contentWidthMode == 'full'" 求值为真 → ✓ 显示
    const item = page.locator('.command-palette .palette-item', { hasText: '切换阅读内容宽度' }).first()
    await expect(item).toBeVisible()
    await expect(item.locator('.item-check')).toHaveText('✓')
    await page.keyboard.press('Escape')
  })
})
