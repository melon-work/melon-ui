/**
 * Phase 8a e2e 测试：插件生命周期操作（启动/停止/重启）
 *
 * 覆盖用例（TC-02-01 ~ TC-02-06，参考 未公开的设计文档）：
 *   TC-02-01  停止运行中插件（Running → Stopped，按钮切换）
 *   TC-02-02  启动停止插件（Stopped → Running，按钮切换）
 *   TC-02-03  重启（最终收敛 Running，列表项不消失）
 *   TC-02-04  操作后 stateChanged 驱动收敛（不点「刷新」徽标自动变化 + 通知日志）
 *   TC-02-05  内部插件保护（UI 无停止/卸载按钮 + stop RPC 拒绝 -32001 + restart 允许）
 *   TC-02-06  操作失败 toast（stop 已停止插件 → -32001 → error toast，状态不被乐观改坏）
 *
 * 实现校正（测试文档 vs 实现，以实现为准）：
 *   - Mock 的 start/stop/restart 延迟（100-300ms）后直接翻转最终态，不产生
 *     Starting/Restarting 中间态（测试文档 TC-02-02/03 的黄色中间态在 Mock 下不可观察）
 *     → 按 未公开的设计文档 §3.1「等 stateChanged 收敛」断言最终态（真实后端覆盖中间态）
 *   - Mock 的 restart 仅推一次 Running（对齐后端 orchestrator 内部插件 restart 语义）
 *   - TC-02-05 的 RPC 拒绝验证：真实后端用 ws-client 直连；Mock 下经 page.evaluate 调
 *     pluginApi.stop/restart（同一 mockCall → -32001 错误路径）
 *   - TC-02-06 的失败触发：UI 对 Stopped 插件隐藏「停止」按钮（TC-01-04），
 *     无法经按钮触达失败路径 → 经 page.evaluate 调 usePlugins().stop('#plugin-demo-stopped')
 *     （走 runOp → 失败 toast 的真实管线，Mock stopMock 对已停止插件返回 -32001）
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase8-plugin-lifecycle.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5190 npx playwright test e2e/phase8-plugin-lifecycle.spec.ts
 */

import { test, expect, type Page, type Locator } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase8-plugin-lifecycle.spec.ts')

// ── login helper（复用 phase7-settings-entry.spec.ts 实现）──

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

// ── PluginsView helper ──

function card(page: Page, pluginId: string): Locator {
  return page.locator('.plugin-card').filter({
    has: page.locator('.plugin-id', { hasText: pluginId }),
  })
}

async function openPluginsView(page: Page) {
  await page.locator('.left-icon-bar .icon-btn[title="插件"]').click()
  await page.waitForSelector('.plugins-view', { timeout: 10000 })
  await expect(page.locator('.plugin-card')).toHaveCount(4, { timeout: 10000 })
}

/** 注入 plugin/stateChanged 通知日志（经 rpcClient.onNotification 打桩，与真实通知同派发路径） */
async function injectStateLog(page: Page) {
  await page.evaluate(() => {
    window.__stateChangedLog = []
    return import('/src/api/client.ts').then(({ rpcClient }) => {
      rpcClient.onNotification('plugin/stateChanged', (params) => {
        window.__stateChangedLog.push(params)
      })
    })
  })
}

function stateLog(page: Page): Promise<Array<{ id: string; state: string }>> {
  return page.evaluate(() => window.__stateChangedLog || [])
}

test.describe('Phase 8a 插件生命周期操作', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await openPluginsView(page)
  })

  // ── TC-02-01: 停止运行中插件 ──
  test('TC-02-01 停止运行中插件（Running → Stopped）', async ({ page }) => {
    const ai = card(page, '#plugin-ai-claude')

    // 前置：Running 绿徽标 + 停止按钮存在
    await expect(ai.locator('.state-badge')).toHaveClass(/running/)

    // 点击「停止」
    await ai.locator('.card-actions button', { hasText: '停止' }).click()

    // stateChanged Stopped 收敛后：徽标变灰（Stopped），列表项不消失
    await expect(ai.locator('.state-badge')).toHaveClass(/stopped/)
    await expect(ai.locator('.state-badge')).toHaveText('已停止')

    // 操作按钮切换：「停止」消失、「启动」出现，「重启」「卸载」保留
    await expect(ai.locator('.card-actions button', { hasText: '停止' })).toHaveCount(0)
    await expect(ai.locator('.card-actions button', { hasText: '启动' })).toHaveCount(1)
    await expect(ai.locator('.card-actions button', { hasText: '重启' })).toHaveCount(1)
    await expect(ai.locator('.card-actions button', { hasText: '卸载' })).toHaveCount(1)
    await expect(page.locator('.plugin-card')).toHaveCount(2)
  })

  // ── TC-02-02: 启动停止插件 ──
  test('TC-02-02 启动停止插件（Stopped → Running）', async ({ page }) => {
    const demo = card(page, '#plugin-demo-stopped')
    await expect(demo.locator('.state-badge')).toHaveClass(/stopped/)

    // 点击「启动」（Starting 黄色中间态在 Mock 延迟翻转下不可观察，断言最终 Running）
    await demo.locator('.card-actions button', { hasText: '启动' }).click()

    // stateChanged Running 收敛：徽标变绿
    await expect(demo.locator('.state-badge')).toHaveClass(/running/)
    await expect(demo.locator('.state-badge')).toHaveText('运行中')

    // 操作按钮切换为「停止」「重启」「卸载」，「启动」消失
    await expect(demo.locator('.card-actions button', { hasText: '启动' })).toHaveCount(0)
    await expect(demo.locator('.card-actions button', { hasText: '停止' })).toHaveCount(1)
    await expect(demo.locator('.card-actions button', { hasText: '重启' })).toHaveCount(1)
    await expect(demo.locator('.card-actions button', { hasText: '卸载' })).toHaveCount(1)
  })

  // ── TC-02-03: 重启 ──
  test('TC-02-03 重启（最终收敛 Running，列表项不消失）', async ({ page }) => {
    const ai = card(page, '#plugin-ai-claude')
    await expect(ai.locator('.state-badge')).toHaveClass(/running/)

    // 点击「重启」（Mock restart 仅推一次 Running，无 Restarting 中间态 → 断言最终态）
    await ai.locator('.card-actions button', { hasText: '重启' }).click()

    // 收敛 Running：徽标保持绿（Running → … → Running），列表项全程不消失
    await expect(ai.locator('.state-badge')).toHaveClass(/running/)
    await expect(ai.locator('.state-badge')).toHaveText('运行中')
    await expect(page.locator('.plugin-card')).toHaveCount(2)

    // 重启完成后操作按钮不变（仍 停止/重启/卸载）
    await expect(ai.locator('.card-actions button', { hasText: '停止' })).toHaveCount(1)
    await expect(ai.locator('.card-actions button', { hasText: '重启' })).toHaveCount(1)
    await expect(ai.locator('.card-actions button', { hasText: '卸载' })).toHaveCount(1)

    // 无失败 toast（重启成功静默收敛）
    await expect(page.locator('.notification-toast.toast-error')).toHaveCount(0)
  })

  // ── TC-02-04: stateChanged 驱动收敛 ──
  test('TC-02-04 操作后 stateChanged 驱动收敛（不依赖手动刷新）', async ({ page }) => {
    await injectStateLog(page)
    const ai = card(page, '#plugin-ai-claude')

    // 点击「停止」后不点「刷新」，徽标自动变灰
    await ai.locator('.card-actions button', { hasText: '停止' }).click()
    await expect(ai.locator('.state-badge')).toHaveClass(/stopped/)

    // 通知日志含 {id, state: "Stopped"}（与真实后端通知格式一致）
    let log = await stateLog(page)
    expect(log).toContainEqual({ id: '#plugin-ai-claude', state: 'Stopped' })

    // 点击「启动」恢复：徽标自动变绿，日志含 Running
    await ai.locator('.card-actions button', { hasText: '启动' }).click()
    await expect(ai.locator('.state-badge')).toHaveClass(/running/)
    log = await stateLog(page)
    expect(log).toContainEqual({ id: '#plugin-ai-claude', state: 'Running' })

    // 全程仅 2 条通知（stop/start 各一条，无多余中间态）
    expect(log.length).toBe(2)
  })

  // ── TC-02-05: 内部插件保护（8c 收窄后管理页不可见，RPC 层验证） ──
  test('TC-02-05 内部插件保护（不在管理页 + RPC 拒绝）', async ({ page }) => {
    // 8c 收窄：内部插件不在管理页（插件系统页 entity/list 覆盖）
    await expect(card(page, '#core-config')).toHaveCount(0)

    // 后端权威保障（Mock 对齐 orchestrator.rs）：plugin/stop 直调返回 -32001
    const stopRejected = await page.evaluate(async () => {
      const { pluginApi } = await import('/src/api/plugin.ts')
      try {
        await pluginApi.stop('#core-config')
        return { rejected: false }
      } catch (err) {
        return { rejected: true, code: err.code, message: err.message }
      }
    })
    expect(stopRejected.rejected).toBe(true)
    expect(stopRejected.code).toBe(-32001)
    expect(String(stopRejected.message)).toContain('not found')
  })

  // ── TC-02-06: 操作失败 toast ──
  test('TC-02-06 操作失败 toast（stop 已停止插件 → -32001）', async ({ page }) => {
    await injectStateLog(page)
    const demo = card(page, '#plugin-demo-stopped')
    await expect(demo.locator('.state-badge')).toHaveClass(/stopped/)

    // 触发失败：stop 已 Stopped 的插件（Mock 对齐后端返回 -32001 "plugin already stopped"）。
    // UI 对 Stopped 插件隐藏「停止」按钮（TC-01-04），故经 usePlugins().stop 触发真实
    // runOp → 失败 toast 管线（与按钮点击同一代码路径）
    // 经 DEV 钩子取与 app 同源实例（直接 import 会命中 HMR 分裂的另一模块实例）
    await page.evaluate(async () => {
      await window.__melonPlugins.usePlugins().stop('#plugin-demo-stopped')
    })

    // 错误 toast：文案含操作名（停止插件）与失败原因（already stopped）
    const toast = page.locator('.notification-toast.toast-error').first()
    await expect(toast).toBeVisible({ timeout: 5000 })
    await expect(toast.locator('.toast-message')).toContainText('停止插件 #plugin-demo-stopped')
    await expect(toast.locator('.toast-message')).toContainText('失败')
    await expect(toast.locator('.toast-message')).toContainText('already stopped')

    // 状态未被乐观改坏：徽标保持 已停止，无 Stopped/Running stateChanged（失败不伪造通知）
    await expect(demo.locator('.state-badge')).toHaveClass(/stopped/)
    const log = await stateLog(page)
    expect(log.filter((e) => e.id === '#plugin-demo-stopped')).toHaveLength(0)

    // toast 可关闭；关闭后不影响后续（重启按钮仍可用）
    await toast.locator('.toast-close').click()
    await expect(page.locator('.notification-toast.toast-error')).toHaveCount(0)
    await expect(demo.locator('.card-actions button', { hasText: '重启' })).toBeEnabled()
  })
})
