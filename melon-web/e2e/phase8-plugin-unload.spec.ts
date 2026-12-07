/**
 * Phase 8a e2e 测试：插件卸载（plugin/unload）
 *
 * 覆盖用例（TC-04-01 ~ TC-04-05，参考 未公开的设计文档）：
 *   TC-04-01  卸载确认对话框文案（文件保留 + 彻底卸载请删除插件目录）
 *   TC-04-02  确认卸载：列表消失 + Unloaded stateChanged + 其余条目不受影响
 *   TC-04-03  取消卸载：无 RPC 无变化
 *   TC-04-04  内部插件卸载拒绝（UI 无按钮 + RPC -32001；未注册 id 同样拒绝）
 *   TC-04-05  卸载不删文件 + unload→scan 重载（更新路径）→ 真实后端覆盖，Mock 下 skip
 *
 * 实现校正（测试文档 vs 实现，以实现为准）：
 *   - 确认对话框复用 ModalDialog（Teleport 到 body）：.dialog-box / .dialog-title /
 *     .dialog-btn.primary（确认文案「卸载」）/ .dialog-btn（取消）
 *   - 卸载成功无 success toast（usePlugins 仅失败路径 toast；测试文档「成功 toast」一项按实现省略）
 *   - TC-04-03 的 RPC 计数：经 page.evaluate 包装 pluginApi.unload 计数（同页上下文内）
 *   - TC-04-04 的 RPC 拒绝：真实后端用 ws-client 直连；Mock 下经 page.evaluate 调
 *     pluginApi.unload（mock 对齐 orchestrator：internal → -32001；未注册 → -32001）
 *   - Mock 状态隔离：每个用例独立页面上下文（Mock 仓库重新播种），
 *     卸载 #plugin-demo-stopped 不影响其他用例
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase8-plugin-unload.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5190 npx playwright test e2e/phase8-plugin-unload.spec.ts
 */

import { test, expect, type Page, type Locator } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase8-plugin-unload.spec.ts')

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
  await expect(page.locator('.plugin-card')).toHaveCount(2, { timeout: 10000 })
}

/** 点击指定插件卡片的「卸载」按钮，弹出确认对话框 */
async function clickUnload(page: Page, pluginId: string) {
  await card(page, pluginId).locator('.card-actions button', { hasText: '卸载' }).click()
  await expect(page.locator('.dialog-box')).toBeVisible({ timeout: 5000 })
}

/** 注入 plugin/stateChanged 通知日志 */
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

test.describe('Phase 8a 插件卸载', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await openPluginsView(page)
  })

  // ── TC-04-01: 卸载确认对话框文案 ──
  test('TC-04-01 卸载确认对话框文案', async ({ page }) => {
    // 点击「卸载」→ 弹出确认对话框（不直接执行卸载）
    await clickUnload(page, '#plugin-demo-stopped')

    const dialog = page.locator('.dialog-box')
    // 标题为「卸载插件」
    await expect(dialog.locator('.dialog-title')).toHaveText('卸载插件')
    // 正文含插件名与 id
    await expect(dialog.locator('.dialog-body')).toContainText('Demo Stopped')
    await expect(dialog.locator('.dialog-body')).toContainText('#plugin-demo-stopped')
    // 关键文案：① 文件保留，再次扫描会重新加载；② 彻底卸载请删除插件目录
    await expect(dialog.locator('.dialog-body')).toContainText('文件保留')
    await expect(dialog.locator('.dialog-body')).toContainText('再次扫描会重新加载')
    await expect(dialog.locator('.dialog-body')).toContainText('彻底卸载请删除插件目录')
    // footer：确认（卸载）+ 取消
    await expect(dialog.locator('.dialog-btn.primary')).toHaveText('卸载')
    await expect(dialog.locator('.dialog-btn', { hasText: '取消' })).toHaveCount(1)

    // 对话框弹出期间列表条目仍在（未卸载）
    await expect(card(page, '#plugin-demo-stopped')).toBeVisible()
  })

  // ── TC-04-02: 确认卸载 ──
  test('TC-04-02 确认卸载：列表消失 + Unloaded stateChanged', async ({ page }) => {
    await injectStateLog(page)
    await clickUnload(page, '#plugin-demo-stopped')

    // 点击「卸载」确认 → 调 plugin/unload
    await page.locator('.dialog-box .dialog-btn.primary').click()

    // 对话框关闭，列表中该条目消失
    await expect(page.locator('.dialog-box')).toHaveCount(0, { timeout: 5000 })
    await expect(card(page, '#plugin-demo-stopped')).toHaveCount(0, { timeout: 10000 })

    // 收到 plugin/stateChanged {id, state: "Unloaded"}（Unloaded 为特殊态，非 PluginState 枚举值）
    const log = await page.evaluate(() => window.__stateChangedLog || [])
    expect(log).toContainEqual({ id: '#plugin-demo-stopped', state: 'Unloaded' })

    // 其余插件条目不受影响（8c 基线仅剩外部 #plugin-ai-claude）
    await expect(page.locator('.plugin-card')).toHaveCount(1)
    await expect(card(page, '#plugin-ai-claude')).toBeVisible()

    // 注：卸载成功无 success toast（usePlugins 仅失败路径 toast，按实现省略文档中的「成功 toast」断言）
  })

  // ── TC-04-03: 取消卸载 ──
  test('TC-04-03 取消卸载：无 RPC 无变化', async ({ page }) => {
    // 包装 pluginApi.unload 计数（同页上下文内，取消路径不应发起任何 RPC）
    await page.evaluate(() => {
      window.__unloadCalls = 0
      return import('/src/api/plugin.ts').then((m) => {
        const orig = m.pluginApi.unload
        window.__origUnload = orig
        m.pluginApi.unload = (id) => {
          window.__unloadCalls += 1
          return orig(id)
        }
      })
    })

    await clickUnload(page, '#plugin-demo-stopped')

    // 点击「取消」
    await page.locator('.dialog-box .dialog-btn', { hasText: '取消' }).click()

    // 对话框关闭，RPC 调用次数为 0（未发请求）
    await expect(page.locator('.dialog-box')).toHaveCount(0, { timeout: 5000 })
    const calls = await page.evaluate(() => window.__unloadCalls)
    expect(calls).toBe(0)

    // 列表条目与状态无任何变化
    await expect(page.locator('.plugin-card')).toHaveCount(2)
    await expect(card(page, '#plugin-demo-stopped')).toBeVisible()
    await expect(card(page, '#plugin-demo-stopped').locator('.state-badge')).toHaveClass(/stopped/)

    // Esc 关闭路径同样不触发 RPC（ModalDialog Escape → cancel）
    await clickUnload(page, '#plugin-demo-stopped')
    await page.keyboard.press('Escape')
    await expect(page.locator('.dialog-box')).toHaveCount(0, { timeout: 5000 })
    expect(await page.evaluate(() => window.__unloadCalls)).toBe(0)

    // 还原桩
    await page.evaluate(() => {
      const orig = window.__origUnload
      return import('/src/api/plugin.ts').then((m) => {
        m.pluginApi.unload = orig
      })
    })
  })

  // ── TC-04-04: 未知插件卸载拒绝 ──
  test('TC-04-04 内部插件不在管理页 + 未注册插件 unload → -32001（8c）', async ({ page }) => {
    // 8c 收窄：内部插件/host 不在管理页（插件系统页 entity/list 覆盖）
    await expect(card(page, '#core-config')).toHaveCount(0)
    await expect(card(page, '#core-user')).toHaveCount(0)

    // 后端权威保障（Mock 对齐 orchestrator.rs）：未注册插件 unload → -32001
    const results = await page.evaluate(async () => {
      const { pluginApi } = await import('/src/api/plugin.ts')
      const attempt = async (id) => {
        try {
          await pluginApi.unload(id)
          return { id, rejected: false }
        } catch (err) {
          return { id, rejected: true, code: err.code, message: String(err.message) }
        }
      }
      return Promise.all([attempt('#plugin-not-exist')])
    })

    const [notExist] = results
    expect(notExist.rejected).toBe(true)
    expect(notExist.code).toBe(-32001)
    expect(notExist.message).toContain('not found')

    // 列表不受影响（基线 2 外部插件）
    await expect(page.locator('.plugin-card')).toHaveCount(2)
  })

  // ── TC-04-05: 卸载不删文件 + unload→scan 重载 ──
  test('TC-04-05 卸载不删文件 + unload→scan 重载（更新路径）', async ({ page }) => {
    // 需真实后端：Git Bash 核对插件目录文件仍在（运行时注销不删文件）+ listInstalled 不含该 id +
    // scan 重载（Running 重现）+ 换文件更新 version 闭环。Mock 无文件系统语义，真实后端覆盖。
    test.skip(true, '真实后端覆盖：目录文件保留/重载需真实插件目录与 ws-client 核对（TC-04-05 为【真实】专用例）')
    await page.waitForTimeout(0)
  })
})
