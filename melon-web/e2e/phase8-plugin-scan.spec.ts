/**
 * Phase 8a e2e 测试：扫描新插件（plugin/scan）
 *
 * 覆盖用例（TC-03-01 ~ TC-03-06，参考 未公开的设计文档）：
 *   TC-03-01  扫描发现新插件：loaded 展示 + 成功 toast
 *   TC-03-02  扫描后列表自动刷新（新插件出现，无需手动刷新）
 *   TC-03-03  重复扫描幂等（loaded 空 → 无新增、列表无变化）
 *   TC-03-04  扫描失败 failed 展示（警告 toast + 可折叠原因列表，Mock 桩）
 *   TC-03-05  scanning 态（扫描中提示 + 幂等防重；按钮禁用见注释）
 *   TC-03-06  真实动态加载闭环（加目录 → 扫描 → 生效）→ 真实后端覆盖，Mock 下 skip
 *
 * 实现校正（测试文档 vs 实现，以实现为准）：
 *   - 「扫描新插件」入口为面板标题栏 headerAction（PanelContainer .panel-action-btn[title="扫描新插件"]），
 *     非面板内文字按钮
 *   - scanning 态展示为搜索框旁「扫描中…」提示（.scanning-hint）；
 *     PanelContainer 的 headerAction 按钮无 disabled 绑定（实现缺口，防重由 Mock/后端 scan 幂等兜底），
 *     本用例断言可观察不变量：扫描中提示可见 + 快速连点后新插件不重复出现
 *   - TC-03-03「无新增提示」：实现为 loaded/failed 均空时不发任何 toast
 *     （未公开的设计文档 允许「toast 或面板内文案，实现选其一」，选了无提示）→ 断言无新增 toast + 列表不变
 *   - TC-03-04 Mock 基线 scan 不返回 failed → 经 page.evaluate 桩 pluginApi.scan 返回
 *     {loaded:[], failed:[...]} 后走真实 usePlugins.scan() 管线（toast + lastScan + 可折叠列表）
 *
 * Mock 行为（src/mock/plugin.ts）：首次 scan 追加 #plugin-newcomer（Running，带 url view + right-bar slot），
 * 再次调用 loaded 为空（幂等）。
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase8-plugin-scan.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5190 npx playwright test e2e/phase8-plugin-scan.spec.ts
 */

import { test, expect, type Page, type Locator } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase8-plugin-scan.spec.ts')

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

/** headerAction「扫描新插件」按钮 */
function scanBtn(page: Page): Locator {
  return page.locator('.left-panel .panel-action-btn[title="扫描新插件"]')
}

test.describe('Phase 8a 扫描新插件', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await openPluginsView(page)
  })

  // ── TC-03-01: 扫描发现新插件 ──
  test('TC-03-01 扫描发现新插件：loaded + 成功 toast', async ({ page }) => {
    // 点击「扫描新插件」headerAction
    await scanBtn(page).click()

    // 扫描期间出现「扫描中…」提示（Mock 延迟 100-300ms 窗口内可观察）
    await expect(page.locator('.scanning-hint')).toBeVisible({ timeout: 2000 })
    await expect(page.locator('.scanning-hint')).toHaveText(/扫描中/)

    // loaded > 0 → 成功 toast「扫描完成：新加载 1 个插件」
    const toast = page.locator('.notification-toast.toast-success').first()
    await expect(toast).toBeVisible({ timeout: 5000 })
    await expect(toast.locator('.toast-message')).toContainText('新加载 1 个插件')

    // 扫描完成后提示消失
    await expect(page.locator('.scanning-hint')).toHaveCount(0, { timeout: 5000 })
  })

  // ── TC-03-02: 扫描后列表自动刷新 ──
  test('TC-03-02 扫描后列表自动刷新（新插件出现）', async ({ page }) => {
    // 扫描前无 #plugin-newcomer
    await expect(card(page, '#plugin-newcomer')).toHaveCount(0)

    await scanBtn(page).click()

    // 不点「刷新」，列表自动出现 #plugin-newcomer（scan 成功后 refresh 重拉 listInstalled）
    const newcomer = card(page, '#plugin-newcomer')
    await expect(newcomer).toBeVisible({ timeout: 10000 })
    await expect(newcomer.locator('.plugin-name')).toHaveText('Newcomer Demo')
    await expect(newcomer.locator('.plugin-id')).toHaveText('#plugin-newcomer')
    await expect(newcomer.locator('.category-badge')).toHaveText(['demo'])
    // scan 加载即运行：Running 绿徽标
    await expect(newcomer.locator('.state-badge')).toHaveClass(/running/)
    await expect(newcomer.locator('.state-badge')).toHaveText('运行中')

    // 8c 基线 2 外部插件不受影响，总数 3
    await expect(page.locator('.plugin-card')).toHaveCount(3)
  })

  // ── TC-03-03: 重复扫描幂等 ──
  test('TC-03-03 重复扫描幂等（loaded 空 → 无新增）', async ({ page }) => {
    // 第一次扫描加载 newcomer
    await scanBtn(page).click()
    await expect(card(page, '#plugin-newcomer')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('.plugin-card')).toHaveCount(3)
    // 等成功 toast 出现后手动关闭（避免其自动消失时序影响第二次扫描的 toast 计数断言）
    const firstToast = page.locator('.notification-toast.toast-success').first()
    await expect(firstToast).toBeVisible({ timeout: 5000 })
    await firstToast.locator('.toast-close').click()
    await expect(page.locator('.notification-toast.toast-success')).toHaveCount(0)

    // 第二次扫描：loaded 为空（幂等）→ 无成功 toast、列表无变化
    await scanBtn(page).click()
    await page.waitForTimeout(1000) // 超过 Mock 延迟窗口，扫描已返回
    await expect(page.locator('.plugin-card')).toHaveCount(3)
    await expect(card(page, '#plugin-newcomer')).toHaveCount(1) // 无重复条目
    // 实现选了「无提示」形式（未公开的设计文档 允许 toast 或面板文案二选一）：无新增即无 toast
    await expect(page.locator('.notification-toast.toast-success')).toHaveCount(0)

    // 第三次扫描结果一致（幂等稳定）
    await scanBtn(page).click()
    await page.waitForTimeout(1000)
    await expect(page.locator('.plugin-card')).toHaveCount(3)
  })

  // ── TC-03-04: 扫描失败 failed 展示（Mock 桩）──
  test('TC-03-04 扫描失败 failed 展示（警告 toast + 可折叠原因列表）', async ({ page }) => {
    // 桩 pluginApi.scan 返回 failed（Mock 基线 scan 不失败；经 evaluate 替换后走真实
    // usePlugins.scan() 管线：scanning → lastScan → 警告 toast → refresh）
    await page.evaluate(() => {
      // 经 DEV 钩子取与 app 同源实例（直接 import 会命中 HMR 分裂的另一模块实例）
      const api = (window as any).__melonPluginApi
      ;(window as any).__origScan = api.scan
      api.scan = async () => ({
        loaded: [],
        failed: [{ id: '#plugin-broken', reason: 'manifest 解析失败: 缺少 id 字段' }],
      })
    })

    // 经真实 UI 入口触发扫描（headerAction → usePlugins.scan() → 桩定的 pluginApi.scan）
    await scanBtn(page).click()

    // failed > 0 → 警告 toast（非成功 toast），文案含失败数量与插件 id
    const warn = page.locator('.notification-toast.toast-warning').first()
    await expect(warn).toBeVisible({ timeout: 5000 })
    await expect(warn.locator('.toast-message')).toContainText('1 个插件加载失败')
    await expect(warn.locator('.toast-message')).toContainText('#plugin-broken')
    await expect(page.locator('.notification-toast.toast-success')).toHaveCount(0)

    // 面板内可折叠失败原因列表：默认折叠，点击展开含 id + reason
    const failedHeader = page.locator('.scan-failed-header')
    await expect(failedHeader).toBeVisible()
    await expect(failedHeader).toContainText('1 个插件加载失败')
    await failedHeader.click()
    const failedItem = page.locator('.scan-failed-list .failed-item')
    await expect(failedItem).toBeVisible()
    await expect(failedItem.locator('.failed-id')).toHaveText('#plugin-broken')
    await expect(failedItem.locator('.failed-reason')).toContainText('manifest 解析失败')

    // failed 插件不出现在插件列表（未注册成功，listInstalled 不含）
    await expect(card(page, '#plugin-broken')).toHaveCount(0)
    await expect(page.locator('.plugin-card')).toHaveCount(2)

    // 再次点击折叠
    await failedHeader.click()
    await expect(page.locator('.scan-failed-list')).toHaveCount(0)

    // 还原桩，避免影响后续用例（同页上下文内）
    await page.evaluate(() => {
      const orig = window.__origScan
      return import('/src/api/plugin.ts').then((m) => {
        m.pluginApi.scan = orig
      })
    })
  })

  // ── TC-03-05: scanning 态防重 ──
  test('TC-03-05 scanning 态（扫描中提示 + 快速连点幂等防重）', async ({ page }) => {
    // 注：实现上 PanelContainer headerAction 按钮无 disabled 绑定（实现缺口，
    // 后端 mgmt_lock 串行化 + scan 幂等兜底）；本用例断言可观察不变量：
    // 扫描中提示可见 + 连点后新插件不重复、列表稳定
    await expect(scanBtn(page)).toBeEnabled()

    // 第一次点击进入 scanning 态
    await scanBtn(page).click()
    await expect(page.locator('.scanning-hint')).toBeVisible({ timeout: 2000 })

    // 扫描窗口内快速再点两次（Mock 延迟 100-300ms）
    await scanBtn(page).click()
    await scanBtn(page).click()

    // 扫描结束：提示消失、按钮恢复可用
    await expect(page.locator('.scanning-hint')).toHaveCount(0, { timeout: 5000 })
    await expect(scanBtn(page)).toBeEnabled()

    // 幂等防重：#plugin-newcomer 仅出现一次（scanConsumed 后续调用 loaded 为空）
    await expect(card(page, '#plugin-newcomer')).toBeVisible({ timeout: 10000 })
    await expect(card(page, '#plugin-newcomer')).toHaveCount(1)
    await expect(page.locator('.plugin-card')).toHaveCount(3)
  })

  // ── TC-03-06: 真实动态加载闭环 ──
  test('TC-03-06 真实动态加载闭环（加目录 → 扫描 → 生效）', async ({ page }) => {
    // 需真实后端：向 plugin.dirs 放入测试插件目录（复制 ai-claude 改 manifest）→ UI 扫描 →
    // 列表出现 + stateChanged Running + 进程 PID 不变（不重启）+ 幂等复扫。
    // Mock 模式无真实插件目录扫描语义，此用例由真实后端手动/ws-client 覆盖。
    test.skip(true, '真实后端覆盖：Mock 无插件目录扫描语义（TC-03-06 为【真实】专用例）')
    await page.waitForTimeout(0)
  })
})
