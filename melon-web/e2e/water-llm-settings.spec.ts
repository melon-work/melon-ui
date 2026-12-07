/**
 * Water LLM 配置页 e2e（P4：water-llm-settings 面板全链路）
 *
 * Mock 模式场景：
 * 1. 左图标栏 🧠（title="Water 模型"）→ water-llm-settings left 面板打开
 * 2. mock provider 行存在（mock/water.ts 种子 'mock'）
 * 3. 新建：＋ → water-provider-edit-dialog → baseUrl 非法走行内校验失败路径；
 *    合法填写（id/协议/模型 tag/API Key）→ 保存 → 新行出现
 * 4. 行内「测试」→ latencyMs 文案（credentialSet 已翻转 configured → ok 路径）
 * 5. 编辑：dialog id 只读 + 改 baseUrl → 保存
 * 6. 删除：ModalDialog 确认（.dialog-overlay .dialog-btn.primary）→ 行消失
 * 7. 全局参数：改辅助模型 + 默认模型 → 保存 → 刷新后回显（mock 的 llm/config + water/config 状态）
 *
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 *   （.env 默认 VITE_USE_MOCK=false；5173 被既有真实模式 dev server 占用时 vite 自动换端口，
 *    用 PLAYWRIGHT_BASE_URL=http://localhost:5174 指向 mock server）
 * 运行：npx playwright test e2e/water-llm-settings.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('water-llm-settings.spec.ts')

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

/** 激活左侧「Water 模型」配置面板（LeftIconBar 🧠 title="Water 模型"） */
async function openLlmSettings(page: Page) {
  await page.locator('.left-icon-bar .icon-btn[title="Water 模型"]').click()
  await page.waitForSelector('.water-llm-settings-view', { timeout: 10000 })
  await page.waitForTimeout(300)
}

test('配置页全链路：新建/测试/编辑/删除/全局参数', async ({ page }) => {
  await login(page)
  await openLlmSettings(page)

  // ── 1. mock 种子行存在 ──
  await expect(page.locator('.provider-row').filter({ hasText: 'mock' })).toBeVisible()

  // ── 2. 新建：先走校验失败路径 ──
  await page.locator('.left-panel .panel-header button').filter({ hasText: '＋' }).click()
  await page.waitForSelector('.provider-edit-dialog', { timeout: 10000 })
  await page.locator('.provider-edit-dialog input[placeholder^="如 deepseek"]').fill('e2e-provider')
  await page.locator('.provider-edit-dialog input[placeholder^="https"]').fill('bad-url')
  // 模型 tag：回车提交
  await page.locator('.provider-edit-dialog input[placeholder^="输入模型名"]').fill('e2e-model')
  await page.keyboard.press('Enter')
  await page.locator('.provider-edit-dialog .dialog-btn.primary').click()
  await expect(page.locator('.provider-edit-dialog .field-error').first()).toBeVisible()

  // ── 合法提交（含 API Key → credentialSet 翻转 configured）──
  await page.locator('.provider-edit-dialog input[placeholder^="https"]').fill('https://api.e2e.test')
  await page.locator('.provider-edit-dialog input[type="password"]').fill('sk-e2e')
  await page.locator('.provider-edit-dialog .dialog-btn.primary').click()
  await page.waitForSelector('.provider-edit-dialog', { state: 'detached', timeout: 10000 })
  const row = page.locator('.provider-row').filter({ hasText: 'e2e-provider' })
  await expect(row).toBeVisible()

  // ── 3. 行内测试 → latency 文案 ──
  await row.locator('.op-btn', { hasText: '测试' }).click()
  await expect(row.locator('.test-result')).toContainText('延迟', { timeout: 10000 })

  // ── 4. 编辑：id 只读 + 改 baseUrl 保存 ──
  await row.locator('.op-btn', { hasText: '编辑' }).click()
  await page.waitForSelector('.provider-edit-dialog', { timeout: 10000 })
  await expect(page.locator('.provider-edit-dialog .id-readonly')).toHaveText('e2e-provider')
  await expect(page.locator('.provider-edit-dialog .cred-badge')).toContainText('已配置密钥')
  // 编辑态 models 预填仅 defaultModel（新建时未填 → 空），补一个模型过校验
  await page.locator('.provider-edit-dialog input[placeholder^="输入模型名"]').fill('e2e-model-2')
  await page.keyboard.press('Enter')
  await page.locator('.provider-edit-dialog input[placeholder^="https"]').fill('https://api.e2e.test/v2')
  await page.locator('.provider-edit-dialog .dialog-btn.primary').click()
  await page.waitForSelector('.provider-edit-dialog', { state: 'detached', timeout: 10000 })

  // ── 5. 删除：ModalDialog 确认 → 行消失 ──
  await row.locator('.op-btn', { hasText: '删除' }).click()
  await page.waitForSelector('.dialog-overlay', { timeout: 5000 })
  await expect(page.locator('.dialog-overlay')).toContainText('将同时清除该实例的凭证')
  await page.locator('.dialog-overlay .dialog-btn.primary').click()
  await expect(row).toHaveCount(0, { timeout: 10000 })

  // ── 6. 全局参数：改默认模型 + 辅助模型 → 保存 → 刷新回显 ──
  const defaultModelInput = page.locator('.param-input').first()
  await defaultModelInput.fill('mock/mock-model-2')
  const auxInput = page.locator('.param-input').nth(1)
  await auxInput.fill('mock/aux-model')
  await page.locator('.save-btn').click()
  await page.waitForTimeout(600)
  // 刷新（面板 headerActions ↻）后回显 mock 持久化状态
  await page.locator('.left-panel .panel-header button').filter({ hasText: '↻' }).click()
  await page.waitForTimeout(600)
  await expect(defaultModelInput).toHaveValue('mock/mock-model-2')
  await expect(auxInput).toHaveValue('mock/aux-model')
})
