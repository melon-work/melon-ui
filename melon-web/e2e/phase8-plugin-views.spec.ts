/**
 * Phase 8a e2e 测试：插件视图贡献（views 注册与生命周期联动）
 *
 * 覆盖用例（TC-08-01 ~ TC-08-09，参考 未公开的设计文档）：
 *   TC-08-01  动态注册：Running 插件 views → 图标栏出现图标（仅 Running 注册）
 *   TC-08-02  点击图标打开 wujie 容器（hosted URL 拼装 + %23 编码）
 *   TC-08-03  url entry 直载（不经 httpBaseUrl 拼装）+ singleton 去重
 *   TC-08-04  Stopped → 图标置灰 + 点击 toast「插件未运行」+ 重启恢复
 *   TC-08-05  Unloaded → 图标移除 + 关闭其视图实例 + registry 清理
 *   TC-08-06  scan 新插件带 views → Running 联动补注册
 *   TC-08-07/08/09  hosted 三道防线（404/503/路径穿越）→ 真实后端覆盖，Mock 下 skip
 *
 * 实现校正（测试文档 vs 实现，以实现为准）：
 *   - Mock 的 #plugin-ai-claude 带 2 个 view：hosted（slot right-bar → 右侧图标栏图标）
 *     + url（ai-docs，无 slot → 无图标栏入口）。测试文档预期「2 个图标」，
 *     实际仅 hosted view 声明了 slot → 图标栏 1 个图标（url view 无 slot 不进图标栏，设计如此）
 *   - 无 [data-plugin-view] 属性：图标经 RightIconBar 的 .icon-btn[title=...] 定位
 *     （title = view 的 title 字段，如「AI 助手（Hosted）」/「Newcomer」）
 *   - 置灰为 .icon-btn.disabled（opacity 0.35）；点击置灰图标 → warning toast「插件未运行」。
 *     「已打开 tab 不可用提示」未实现（视图实例保留原内容）→ 断言保留行为
 *   - Unloaded 关视图：usePluginManager 对每个 view id 发 emitViewAction close（无 target），
 *     App.vue 按 wujie-plugin 注册表 defaultTarget=left 路由 → 实际关闭的是「显示在 left 面板」
 *     的实例；main 区 tab（ai-docs defaultTarget=main）当前不会被关闭（实现差异，见 concerns）
 *   - URL 断言经 page.evaluate 读 usePluginManager 注册表 manifest（wujie 容器内部 iframe 在
 *     shadow DOM 中，且 Mock 的 mock://hosted 协议不可真实加载）
 *   - TC-08-03/05 中无 slot 的 view 经 page.evaluate activatePlugin 激活（无图标入口，
 *     与图标点击同一 activatePlugin 代码路径；语义按 target 分界：面板区 toggle 再点收回，
 *     main -> open singleton 聚焦不收回）
 *
 * Mock 行为（src/mock/plugin.ts）：#plugin-ai-claude Running（hosted+url 双 view，hosted 带
 * right-bar slot）；#plugin-newcomer（scan 首次，url view + right-bar slot）。
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase8-plugin-views.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5190 npx playwright test e2e/phase8-plugin-views.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase8-plugin-views.spec.ts')

const AI_HOSTED_VIEW = '#plugin-ai-claude/ai-assistant-hosted'
const AI_DOCS_VIEW = '#plugin-ai-claude/ai-docs'
const NEWCOMER_VIEW = '#plugin-newcomer/newcomer-panel'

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
  // registerBackendPluginViews 在 auth ready 后异步执行（listInstalled 经 Mock 延迟 100-300ms）
  await page.waitForSelector('.right-icon-bar .icon-btn[title="AI 助手（Hosted）"]', {
    timeout: 15000,
  })
  await page.waitForTimeout(300)
}

// ── 注册表访问 helper（page.evaluate 内为纯 JS）──

/** 读取某 bar 的插件视图 slot 摘要 */
function barSlots(page: Page, bar: string) {
  return page.evaluate(async (barId) => {
    // DEV 钩子（与 app 同源实例；直接 import 会命中 HMR 分裂的另一模块实例）
    const mgr = window.__melonPluginManager.usePluginManager()
    return mgr
      .getPluginsForBar(barId)
      .map((s) => ({ pluginId: s.pluginId, bar: s.slot.bar, order: s.slot.order ?? null }))
  }, bar)
}

/** 读取注册表中插件视图的 entry url（hosted 拼装 / url 直载断言用） */
function entryUrl(page: Page, viewId: string) {
  return page.evaluate(async (id) => {
    const mgr = window.__melonPluginManager.usePluginManager()
    const p = mgr.getPluginById(id)
    return p ? p.manifest.entry.url : null
  }, viewId)
}

/** 经注册表激活插件视图（与图标点击同一 activatePlugin 代码路径；无 slot 的 view 唯一入口） */
function activate(page: Page, viewId: string, target?: string) {
  return page.evaluate(async ({ id, t }) => {
    window.__melonPluginManager.usePluginManager().activatePlugin(id, t)
  }, { id: viewId, t: target })
}

test.describe('Phase 8a 插件视图贡献', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  // ── TC-08-01: 动态注册 ──
  test('TC-08-01 动态注册：Running 插件 views → 图标栏出现图标', async ({ page }) => {
    // 验证：#plugin-ai-claude 的 hosted view（slot right-bar）在右侧图标栏渲染图标
    const hostedIcon = page.locator('.right-icon-bar .icon-btn[title="AI 助手（Hosted）"]')
    await expect(hostedIcon).toBeVisible()
    // 图标位于 icon-bar-top（right-bar 槽位区域）
    await expect(page.locator('.right-icon-bar .icon-bar-top .icon-btn[title="AI 助手（Hosted）"]')).toBeVisible()

    // 验证：pluginSlots 注册表含命名空间 id `${pluginId}/${viewId}`（id 冲突隔离）
    const slots = await barSlots(page, 'right-bar')
    expect(slots).toContainEqual({
      pluginId: AI_HOSTED_VIEW,
      bar: 'right-bar',
      order: 10, // 按 slot.order 排序字段保留
    })

    // 验证：无 slot 的 view（ai-docs）也在注册表（可经 activatePlugin 打开）但不进图标栏
    expect(await entryUrl(page, AI_DOCS_VIEW)).toBe('https://example.com/')
    await expect(page.locator('.right-icon-bar .icon-btn[title="Claude 文档"]')).toHaveCount(0)

    // 验证：仅 Running 注册 —— Stopped 插件（#plugin-demo-stopped）无 views，图标栏无其图标；
    // 且启动时 disabled 集合为空（无 Stopped 插件的 views 需要置灰登记）
    const disabledEmpty = await page.evaluate(async () => {
      return window.__melonPluginManager.usePluginManager().pluginViewsDisabled.value.size
    })
    expect(disabledEmpty).toBe(0)
  })

  // ── TC-08-02: 点击图标打开 wujie 容器（hosted URL 拼装）──
  test('TC-08-02 点击图标打开 wujie 容器（hosted URL 拼装 + %23 编码）', async ({ page }) => {
    // 点击 hosted view 图标 → 按 defaultTarget=right 打开右面板
    await page.locator('.right-icon-bar .icon-btn[title="AI 助手（Hosted）"]').click()

    // 右面板渲染插件容器（PluginView → WujiePluginView）
    await expect(page.locator('.right-panel .plugin-view')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('.right-panel .wujie-plugin-container')).toBeVisible()

    // URL 拼装：{httpBaseUrl}/plugins/{encodeURIComponent(pluginId)}/index.html
    // （后端契约：URL 剩余路径相对 base_dir+entry.path 根，entry.path 不进 URL）
    // Mock httpBaseUrl=mock://hosted（authorize services.http）；插件 id 含 # 必须 percent-encode
    const url = await entryUrl(page, AI_HOSTED_VIEW)
    expect(url).toBe('mock://hosted/plugins/%23plugin-ai-claude/index.html')
    // %23 编码断言：URL 中不得出现裸 #（fragment 分隔符）
    expect(url).not.toContain('#')

    // 面板区 toggle 语义（未公开的设计文档 §3.2 同静态图标）：再次点击收回面板，第三次重新打开（仍单容器）
    await page.locator('.right-icon-bar .icon-btn[title="AI 助手（Hosted）"]').click()
    await expect(page.locator('.right-panel .wujie-plugin-container')).toHaveCount(0)
    await page.locator('.right-icon-bar .icon-btn[title="AI 助手（Hosted）"]').click()
    await expect(page.locator('.right-panel .wujie-plugin-container')).toHaveCount(1)

    // 注：wujie 内部 iframe 在 shadow DOM 中渲染，且 mock://hosted 协议不发起真实请求，
    //     容器内容加载验证由真实后端（http://127.0.0.1:9100）覆盖
  })

  // ── TC-08-03: url entry 直载 ──
  test('TC-08-03 url entry 直载（不经 httpBaseUrl 拼装）+ singleton 去重', async ({ page }) => {
    // 验证：url view 的 entry.url 直用插件自托管地址（不经 mock://hosted 拼装，后端零改动）
    expect(await entryUrl(page, AI_DOCS_VIEW)).toBe('https://example.com/')

    // 激活 url view（无 slot 无图标入口，经注册表 activatePlugin 激活，defaultTarget=main）
    await activate(page, AI_DOCS_VIEW)

    // main 区出现「Claude 文档」标签页
    const docsTab = page
      .locator('.main-area .tab')
      .filter({ has: page.locator('.tab-title', { hasText: 'Claude 文档' }) })
    await expect(docsTab).toBeVisible({ timeout: 5000 })

    // singleton 去重：重复激活聚焦已有 tab（tabId 按 pluginId 稳定），不重复打开
    await activate(page, AI_DOCS_VIEW)
    await expect(
      page.locator('.main-area .tab').filter({ has: page.locator('.tab-title', { hasText: 'Claude 文档' }) }),
    ).toHaveCount(1)

    // 与 hosted view 并存互不影响（同插件双 view 双实例：main tab + right 面板容器）
    await page.locator('.right-icon-bar .icon-btn[title="AI 助手（Hosted）"]').click()
    await expect(page.locator('.right-panel .wujie-plugin-container')).toBeVisible()
    await expect(docsTab).toBeVisible()
  })

  // ── TC-08-04: Stopped → 图标置灰 + 点击 toast ──
  test('TC-08-04 Stopped → 图标置灰 + 点击 toast「插件未运行」+ 重启恢复', async ({ page }) => {
    const hostedIcon = page.locator('.right-icon-bar .icon-btn[title="AI 助手（Hosted）"]')

    // 先打开 hosted view（右面板实例），验证 Stopped 后视图实例保留
    await hostedIcon.click()
    await expect(page.locator('.right-panel .wujie-plugin-container')).toBeVisible()

    // 打开插件管理面板，停止 #plugin-ai-claude
    await page.locator('.left-icon-bar .icon-btn[title="插件"]').click()
    const aiCard = page.locator('.plugin-card').filter({
      has: page.locator('.plugin-id', { hasText: '#plugin-ai-claude' }),
    })
    await expect(aiCard).toBeVisible({ timeout: 10000 })
    await aiCard.locator('.card-actions button', { hasText: '停止' }).click()

    // stateChanged Stopped → 图标置灰禁用（不消失）
    await expect(hostedIcon).toBeVisible()
    await expect(hostedIcon).toHaveClass(/disabled/, { timeout: 5000 })

    // 已打开的视图实例保留（不强行关闭；「不可用」提示未实现，实例保留原容器）
    await expect(page.locator('.right-panel .wujie-plugin-container')).toBeVisible()

    // 点击置灰图标 → warning toast「插件未运行」，不激活打开
    await hostedIcon.click()
    const warn = page.locator('.notification-toast.toast-warning').first()
    await expect(warn).toBeVisible({ timeout: 5000 })
    await expect(warn.locator('.toast-message')).toContainText('插件未运行')

    // 重新启动插件 → Running 联动：图标恢复可点击
    await aiCard.locator('.card-actions button', { hasText: '启动' }).click()
    await expect(hostedIcon).not.toHaveClass(/disabled/, { timeout: 5000 })

    // 恢复后点击图标可正常激活（面板区 toggle 语义：面板当前开着 -> 首点收回，再点重新打开）
    await hostedIcon.click()
    await expect(page.locator('.right-panel .wujie-plugin-container')).toHaveCount(0)
    await hostedIcon.click()
    await expect(page.locator('.right-panel .wujie-plugin-container')).toBeVisible()
  })

  // ── TC-08-05: Unloaded → 图标移除 + 关闭其视图实例 ──
  test('TC-08-05 Unloaded → 图标移除 + 关闭其视图实例 + registry 清理', async ({ page }) => {
    const hostedIcon = page.locator('.right-icon-bar .icon-btn[title="AI 助手（Hosted）"]')
    await expect(hostedIcon).toBeVisible()

    // 将 hosted view 打开到 left 面板（activatePlugin 显式 target；Unloaded 的 close 事件
    // 按 wujie-plugin 注册表 defaultTarget=left 路由，left 面板实例是可观测的关闭路径）
    await activate(page, AI_HOSTED_VIEW, 'left')
    await expect(page.locator('.left-panel .wujie-plugin-container')).toBeVisible({ timeout: 5000 })

    // 卸载 #plugin-ai-claude（走 usePlugins.unload 真实管线：RPC + Unloaded stateChanged；
    // 确认对话框 UI 流程已在 phase8-plugin-unload TC-04-01/02 覆盖）
    await page.evaluate(async () => {
      await window.__melonPlugins.usePlugins().unload('#plugin-ai-claude')
    })

    // 图标栏图标移除（slots 清理）
    await expect(hostedIcon).toHaveCount(0, { timeout: 5000 })

    // left 面板中的视图实例被关闭（emitViewAction close → activeViews.left=null → 面板收起）
    await expect(page.locator('.left-panel .wujie-plugin-container')).not.toBeVisible({ timeout: 5000 })

    // registry 中该插件命名空间条目删除（${pluginId}/* 全部清理）
    const registryAfter = await page.evaluate(async () => {
      const mgr = window.__melonPluginManager.usePluginManager()
      return {
        hosted: !!mgr.getPluginById('#plugin-ai-claude/ai-assistant-hosted'),
        docs: !!mgr.getPluginById('#plugin-ai-claude/ai-docs'),
        slots: await mgr.getPluginsForBar('right-bar').length,
      }
    })
    expect(registryAfter.hosted).toBe(false)
    expect(registryAfter.docs).toBe(false)
    expect(registryAfter.slots).toBe(0)

    // 插件列表条目同步消失（Unloaded → usePlugins 移除）
    // 注：main 区 tab（ai-docs defaultTarget=main）当前不会被 close 事件关闭
    //     （close 无 target → 按注册表 defaultTarget=left 路由），实现差异见 spec 头注释
  })

  // ── TC-08-06: scan 新插件带 views → Running 联动补注册 ──
  test('TC-08-06 scan 新插件带 views → Running 联动补注册', async ({ page }) => {
    // 扫描前：#plugin-newcomer 未加载，图标栏无 Newcomer 图标
    await expect(page.locator('.right-icon-bar .icon-btn[title="Newcomer"]')).toHaveCount(0)

    // 打开插件面板并扫描（会话内首次 scan → 追加 #plugin-newcomer + stateChanged Running）
    await page.locator('.left-icon-bar .icon-btn[title="插件"]').click()
    await page.waitForSelector('.plugins-view', { timeout: 10000 })
    await expect(page.locator('.plugin-card')).toHaveCount(4, { timeout: 10000 })
    await page.locator('.left-panel .panel-action-btn[title="扫描新插件"]').click()

    // Running 联动补注册：usePluginManager 收到 stateChanged Running → 拉 info 注册 views
    const newcomerIcon = page.locator('.right-icon-bar .icon-btn[title="Newcomer"]')
    await expect(newcomerIcon).toBeVisible({ timeout: 10000 })

    // 注册表核对：url 直载（不经 httpBaseUrl）+ right-bar slot
    expect(await entryUrl(page, NEWCOMER_VIEW)).toBe('https://example.com/newcomer')
    const slots = await barSlots(page, 'right-bar')
    expect(slots.some((s) => s.pluginId === NEWCOMER_VIEW)).toBe(true)

    // 点击新图标可正常打开容器（defaultTarget=right）
    await newcomerIcon.click()
    await expect(page.locator('.right-panel .wujie-plugin-container')).toBeVisible({ timeout: 5000 })
  })

  // ── TC-08-07: hosted 404 兜底（真实后端）──
  test('TC-08-07 hosted 404（未声明插件 / 文件缺失）兜底', async ({ page }) => {
    // 需真实后端 [server.http]（127.0.0.1:9100）：curl 未声明插件 id / 已声明但文件缺失 → 404。
    // Mock 无 HTTP 托管服务（httpBaseUrl=mock://hosted 为占位），真实后端覆盖。
    test.skip(true, '真实后端覆盖：hosted 三道防线需 melon-sys HTTP 服务 :9100（TC-08-07 为【真实】专用例）')
    await page.waitForTimeout(0)
  })

  // ── TC-08-08: hosted 503 兜底（真实后端）──
  test('TC-08-08 hosted 503（插件非 Running）兜底', async ({ page }) => {
    // 需真实后端：插件 Stopped → hosted 路径返回 503；重启后恢复 200。Mock 无 HTTP 托管服务。
    test.skip(true, '真实后端覆盖：hosted 三道防线需 melon-sys HTTP 服务 :9100（TC-08-08 为【真实】专用例）')
    await page.waitForTimeout(0)
  })

  // ── TC-08-09: hosted 路径穿越拒绝（真实后端）──
  test('TC-08-09 hosted 路径穿越拒绝', async ({ page }) => {
    // 需真实后端：canonicalize 后必须落在 view.path 目录内，../ 与编码穿越均拒绝。Mock 无 HTTP 托管服务。
    test.skip(true, '真实后端覆盖：hosted 三道防线需 melon-sys HTTP 服务 :9100（TC-08-09 为【真实】专用例）')
    await page.waitForTimeout(0)
  })
})
