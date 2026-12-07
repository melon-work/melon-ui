/**
 * 面板分割条双击恢复默认宽度（回归：双击曾永久失效）
 *
 * 根因（已修复）：HtmlPreview.vue scoped 样式 `:global(.panel-resizing) .html-preview-frame`
 * 被编译成裸 `.panel-resizing { pointer-events: none; }`，拖拽开始（body 挂上
 * panel-resizing）后整页 pointer-events 失效，mousedown 后的 mouseup/click 穿透到
 * <html>，浏览器永不合成 dblclick → @dblclick → resetToDefault 链路死亡。
 *
 * 设计依据：未公开的设计文档 —— 面板按 槽位:视图 记忆
 * 用户手调尺寸（localStorage），双击分割条回预设（无 panelSize 声明时回默认值 260）。
 */
import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('panel-splitter-reset.spec.ts')
const STORAGE_KEY = 'melon:panelSize:v1:left:project-panel'
const LEFT_DEFAULT = 260

async function login(page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', { timeout: 15000 })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  // 冷启动后端 argon2 校验 + 插件初始化可能超过 15s（实测 ~30s 边界），放宽到 45s
  await page.waitForSelector('.app', { timeout: 45000 })
}

async function leftPanelWidth(page): Promise<number> {
  const box = await page.locator('.left-panel').boundingBox()
  if (!box) throw new Error('left-panel not measurable')
  return box.width
}

test('双击左面板分割条恢复默认宽度并清除 localStorage 记忆', async ({ page }) => {
  test.setTimeout(90000)
  await login(page)

  const hit = page.locator('.splitter-handle.splitter-vertical .splitter-hit-area').first()
  await expect(hit).toBeVisible({ timeout: 10000 })

  // 初始为默认宽度（全新浏览器上下文，无记忆）
  expect(await leftPanelWidth(page)).toBe(LEFT_DEFAULT)

  // 拖拽 +120px（真实 mouse 事件链：down → move ×N → up）
  const box = await hit.boundingBox()
  if (!box) throw new Error('splitter hit-area not measurable')
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx + 120, cy, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(300)

  // 拖拽生效且落盘 localStorage
  expect(Math.abs((await leftPanelWidth(page)) - (LEFT_DEFAULT + 120))).toBeLessThanOrEqual(4)
  const stored = await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY)
  expect(stored).not.toBeNull()
  expect(Math.abs(Number(stored) - (LEFT_DEFAULT + 120))).toBeLessThanOrEqual(4)

  // 双击分割条 → 回默认宽度 + 清除记忆
  await hit.dblclick()
  await page.waitForTimeout(300)

  expect(await leftPanelWidth(page)).toBe(LEFT_DEFAULT)
  expect(await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY)).toBeNull()

  console.log('✅ PASSED: 双击分割条恢复默认宽度并清除记忆')
})

test('双击底部分割条恢复默认高度并清除 localStorage 记忆', async ({ page }) => {
  test.setTimeout(90000)
  await login(page)

  const BOTTOM_KEY = 'melon:panelSize:v1:bottom:terminal'
  const BOTTOM_DEFAULT = 220
  const bottomPanel = page.locator('.bottom-panel')
  const hit = page.locator('.splitter-handle.splitter-horizontal .splitter-hit-area').first()
  await expect(hit).toBeVisible({ timeout: 10000 })

  const heightOf = async () => {
    const box = await bottomPanel.boundingBox()
    if (!box) throw new Error('bottom-panel not measurable')
    return box.height
  }
  expect(await heightOf()).toBe(BOTTOM_DEFAULT)

  // 向上拖 100px（底部面板向上拖增高）
  const box = await hit.boundingBox()
  if (!box) throw new Error('bottom splitter hit-area not measurable')
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx, cy - 100, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(300)

  expect(Math.abs((await heightOf()) - (BOTTOM_DEFAULT + 100))).toBeLessThanOrEqual(4)
  const stored = await page.evaluate((k) => localStorage.getItem(k), BOTTOM_KEY)
  expect(stored).not.toBeNull()

  await hit.dblclick()
  await page.waitForTimeout(300)

  expect(await heightOf()).toBe(BOTTOM_DEFAULT)
  expect(await page.evaluate((k) => localStorage.getItem(k), BOTTOM_KEY)).toBeNull()

  console.log('✅ PASSED: 双击底部分割条恢复默认高度并清除记忆')
})
