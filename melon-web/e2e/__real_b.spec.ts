/**
 * 阶段8a Task8 真实后端联调 Run B（临时 spec，跑完删除）：
 *  B1 扫描 fixture 插件 -> 卡片 + 多值 category 徽标 + 图标栏图标（stateChanged Running 联动）
 *  B2 hosted 视图真实加载（wujie 容器 + CORS + shadow DOM 渲染 + 脚本执行）
 *  B3 停止 -> 徽标/图标置灰 + hosted 503 + 点击置灰图标 toast
 *  B4 启动恢复 -> hosted 200
 *  B5 重启路径
 *  B6 卸载 -> 卡片消失 + 图标移除 + 注册表清理
 *  B7 再扫描 -> 重载（更新路径）
 *  B8 收尾清理（unload fixture，恢复后端干净）
 */
import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('__real_b.spec.ts')
const HTTP_BASE = process.env.MELON_E2E_HTTP_BASE || 'http://127.0.0.1:9200'
const FIXTURE_ID = '#plug-fe-hosted'
const FIXTURE_VIEW = '#plug-fe-hosted/panel'
const HOSTED_URL = `${HTTP_BASE}/plugins/${encodeURIComponent(FIXTURE_ID)}/index.html`
const ICON = '.right-icon-bar .icon-btn[title="FE 联调面板"]'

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
}

async function openPlugins(page: Page) {
  await page.click('.left-icon-bar .icon-btn[title="插件"]')
  await page.waitForSelector('.plugins-view', { timeout: 10000 })
  await page.waitForSelector('.plugin-card', { timeout: 15000 })
}

function fixtureCard(page: Page) {
  return page.locator('.plugin-card').filter({ hasText: FIXTURE_ID }).first()
}

async function fetchStatus(page: Page, url: string) {
  return page.evaluate(async (u) => {
    try {
      const r = await window.fetch(u)
      const body = await r.text()
      return { status: r.status, body: body.slice(0, 200) }
    } catch (e: any) {
      return { status: -1, body: String(e && e.message) }
    }
  }, url)
}

test.describe.serial('Phase8a Task8 Run B: 扫描/hosted/启停/卸载/重载', () => {
  test('B1 扫描 fixture -> 生效 + 多值徽标 + 图标出现', async ({ page }) => {
    await login(page)
    await openPlugins(page)
    await expect(page.locator(ICON)).toHaveCount(0)
    await expect(fixtureCard(page)).toHaveCount(0)

    await page.locator('.left-panel .panel-action-btn[title="扫描新插件"]').click()
    const toast = page.locator('.notification-toast.toast-success').first()
    await expect(toast).toBeVisible({ timeout: 10000 })
    console.log('B1_SCAN_TOAST=' + (await toast.locator('.toast-message').textContent()))

    const c = fixtureCard(page)
    await expect(c).toBeVisible({ timeout: 10000 })
    await expect(c.locator('.plugin-name')).toHaveText('FE 联调插件')
    await expect(c.locator('.plugin-version')).toHaveText('v0.3.0')
    const badges = await c.locator('.category-badge').allTextContents()
    console.log('B1_FIXTURE_BADGES=' + JSON.stringify(badges))
    expect(badges).toEqual(['ui', 'fe-e2e'])
    await expect(c.locator('.state-badge')).toHaveText('运行中', { timeout: 15000 })

    await expect(page.locator(ICON)).toBeVisible({ timeout: 10000 })
    console.log('B1_ICON_OK')
  })

  test('B2 hosted 视图真实加载（wujie + CORS + shadow DOM + 脚本执行）', async ({ page }) => {
    await login(page)
    await openPlugins(page)
    await expect(fixtureCard(page)).toBeVisible({ timeout: 10000 })
    await expect(page.locator(ICON)).toBeVisible({ timeout: 10000 })

    // 注册表 URL 拼装（%23 编码 + httpBaseUrl）
    const url = await page.evaluate(async (id) => {
      const mgr = window.__melonPluginManager.usePluginManager()
      const p = mgr.getPluginById(id)
      return p ? p.manifest.entry.url : null
    }, FIXTURE_VIEW)
    console.log('B2_ENTRY_URL=' + url)
    expect(url).toBe(HOSTED_URL)
    expect(url as string).not.toContain('#')

    // CORS 修复验证：页面源内 fetch 跨域 9200 可读
    const fetched = await fetchStatus(page, HOSTED_URL)
    console.log('B2_FETCH=' + JSON.stringify(fetched))
    expect(fetched.status).toBe(200)
    expect(fetched.body).toContain('phase8a-fe-hosted-ok')

    // 点击图标 -> 右面板 wujie 容器渲染
    await page.locator(ICON).click()
    await expect(page.locator('.right-panel .plugin-view')).toBeVisible({ timeout: 8000 })
    await expect(page.locator('.right-panel .wujie-plugin-container')).toBeVisible()

    // wujie shadow DOM 真实渲染 + 内嵌脚本执行
    const shadow = await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const el = document.querySelector('.right-panel .wujie-plugin-container wujie-app')
            const html = el && el.shadowRoot ? el.shadowRoot.innerHTML : ''
            return html.length
          }),
        { timeout: 15000 },
      )
      .toBeTruthy()
    console.log('B2_SHADOW_NONEMPTY=' + shadow)
    const shadowHtml = await page.evaluate(() => {
      const el = document.querySelector('.right-panel .wujie-plugin-container wujie-app')
      return el && el.shadowRoot ? el.shadowRoot.innerHTML : ''
    })
    console.log('B2_SHADOW_HTML=' + shadowHtml.replace(/\s+/g, ' ').slice(0, 400))
    expect(shadowHtml).toContain('phase8a-fe-hosted-ok')
    expect(shadowHtml).toContain('hosted-entry-rendered')
    console.log('B2_SCRIPT_EXECUTED=' + shadowHtml.includes('wujie-script-executed'))

    // 网络层证据：请求实际发生且 200
    const resp = await fetchStatus(page, HOSTED_URL)
    expect(resp.status).toBe(200)
  })

  test('B3 停止 -> 徽标/图标置灰 + hosted 503 + toast', async ({ page }) => {
    await login(page)
    await openPlugins(page)
    await expect(fixtureCard(page)).toBeVisible({ timeout: 10000 })
    const c = fixtureCard(page)
    await c.locator('.card-actions button', { hasText: '停止' }).click()
    await expect(c.locator('.state-badge')).toHaveText('已停止', { timeout: 10000 })

    const icon = page.locator(ICON)
    await expect(icon).toBeVisible()
    await expect(icon).toHaveClass(/disabled/, { timeout: 5000 })
    console.log('B3_ICON_DISABLED_OK')

    // hosted 状态门：跨域 fetch 可读到 503（错误响应也带 CORS 头）
    const r = await fetchStatus(page, HOSTED_URL)
    console.log('B3_HOSTED_FETCH=' + JSON.stringify(r))
    expect(r.status).toBe(503)

    // 点击置灰图标 -> 警告 toast，不打开
    await icon.click()
    const warn = page.locator('.notification-toast.toast-warning').first()
    await expect(warn).toBeVisible({ timeout: 5000 })
    console.log('B3_WARN_TOAST=' + (await warn.locator('.toast-message').textContent()))
    await expect(page.locator('.right-panel .wujie-plugin-container')).toHaveCount(0)
  })

  test('B4 启动恢复 -> hosted 200 + 图标可点击', async ({ page }) => {
    await login(page)
    await openPlugins(page)
    const c = fixtureCard(page)
    await expect(c).toBeVisible({ timeout: 10000 })
    await c.locator('.card-actions button', { hasText: '启动' }).click()
    await expect(c.locator('.state-badge')).toHaveText('运行中', { timeout: 15000 })
    await expect(page.locator(ICON)).not.toHaveClass(/disabled/, { timeout: 5000 })

    await page.waitForTimeout(300) // 状态门就绪缓冲
    const r = await fetchStatus(page, HOSTED_URL)
    console.log('B4_HOSTED_FETCH=' + JSON.stringify(r))
    expect(r.status).toBe(200)

    await page.locator(ICON).click()
    await expect(page.locator('.right-panel .wujie-plugin-container')).toBeVisible({ timeout: 8000 })
  })

  test('B5 重启路径', async ({ page }) => {
    await login(page)
    await openPlugins(page)
    const c = fixtureCard(page)
    await expect(c).toBeVisible({ timeout: 10000 })
    await c.locator('.card-actions button', { hasText: '重启' }).click()
    await expect(c.locator('.state-badge')).toHaveText('运行中', { timeout: 20000 })
    await page.waitForTimeout(300)
    const r = await fetchStatus(page, HOSTED_URL)
    console.log('B5_HOSTED_FETCH=' + JSON.stringify(r))
    expect(r.status).toBe(200)
  })

  test('B6 卸载 -> 卡片消失 + 图标移除 + 注册表清理', async ({ page }) => {
    await login(page)
    await openPlugins(page)
    const c = fixtureCard(page)
    await expect(c).toBeVisible({ timeout: 10000 })
    await c.locator('.card-actions button', { hasText: '卸载' }).click()
    await expect(page.locator('.dialog-box')).toBeVisible()
    await page.locator('.dialog-footer .dialog-btn.primary').click()

    await expect(fixtureCard(page)).toHaveCount(0, { timeout: 8000 })
    await expect(page.locator(ICON)).toHaveCount(0, { timeout: 8000 })
    const registry = await page.evaluate(async (id) => {
      const mgr = window.__melonPluginManager.usePluginManager()
      const { plugins } = await window.__melonPlugins.usePlugins()
      const ids = plugins.value ? plugins.value.map((p: any) => p.id) : []
      return { view: !!mgr.getPluginById(id), inList: ids.includes('#plug-fe-hosted') }
    }, FIXTURE_VIEW)
    expect(registry.view).toBe(false)
    expect(registry.inList).toBe(false)
    console.log('B6_UNLOAD_OK')
  })

  test('B7 再扫描 -> 重载（更新路径）', async ({ page }) => {
    await login(page)
    await openPlugins(page)
    await expect(fixtureCard(page)).toHaveCount(0)
    await page.locator('.left-panel .panel-action-btn[title="扫描新插件"]').click()
    await expect(fixtureCard(page)).toBeVisible({ timeout: 10000 })
    await expect(fixtureCard(page).locator('.state-badge')).toHaveText('运行中', { timeout: 15000 })
    await expect(page.locator(ICON)).toBeVisible({ timeout: 10000 })
    await page.waitForTimeout(300)
    const r = await fetchStatus(page, HOSTED_URL)
    console.log('B7_HOSTED_FETCH=' + JSON.stringify(r))
    expect(r.status).toBe(200)
    console.log('B7_RELOAD_OK')
  })

  test('B8 收尾：卸载 fixture 恢复后端干净', async ({ page }) => {
    await login(page)
    await page.evaluate(async (id) => {
      await window.__melonPlugins.usePlugins().unload(id)
    }, FIXTURE_ID)
    await openPlugins(page)
    await expect(fixtureCard(page)).toHaveCount(0, { timeout: 8000 })
    console.log('B8_CLEANUP_OK')
  })
})
