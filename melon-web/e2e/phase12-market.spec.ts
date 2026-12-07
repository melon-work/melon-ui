/**
 * Phase 12 e2e 测试：插件市场（MarketPanel + 详情 Dialog + 已安装 Tab 联动，仅 Mock 模式）
 *
 * 覆盖用例（TC-12-01 ~ TC-12-16，参考 未公开的设计文档 §8；
 * 编号为本文件自拟，与 未公开的设计文档 §8 的 1–16 一一对应）：
 *   TC-12-01  市场列表：4 张独立卡片 + 套件卡片渲染、分类过滤、搜索命中（含 zh-CN i18n 描述）、随主程序分发徽标
 *   TC-12-02  安装剧本：安装 → 进度阶段推进 → done → 已安装 Tab 出现卡片 + Running
 *   TC-12-03  安装失败：错误剧本条目 → Toast 含错误信息、卡片还原（进度消失）
 *   TC-12-04  更新：更新按钮文案（v→v'）→ 完成 → 已安装版本变化 + 市场托管徽标
 *   TC-12-05  不兼容：安装按钮禁用 + title 提示 + 详情内版本行不兼容徽标/禁装
 *   TC-12-06  卸载：市场托管插件弹窗勾选清配置（断言 mock 收到 purgeConfig=true）；非托管（bundled）弹窗维持现状文案（回归）
 *   TC-12-07  遮蔽提示：setMockShadowed 注入 → 提示条与清理按钮 → 清理发出卸载调用（purgeConfig=false）→ 提示条消失
 *   TC-12-08  多版本与回滚：详情里对旧版本点【安装此版本】后已装版本变化
 *   TC-12-09  更新确认：Running 插件更新前弹确认，取消后插件不受影响
 *   TC-12-10  全部更新：多个可更新条目经一次计划确认后一次调用完成（（1/2）（2/2）并行进度）
 *   TC-12-11  索引信息行：索引名/时间/来源地址常显
 *   TC-12-12  套件卡片：成员收纳、展开后成员可单独操作、搜索命中自动展开高亮、卸载成员后变部分安装
 *   TC-12-13  计划确认：单插件无依赖不弹；有依赖带入时弹，取消后什么都不发
 *             （Running 将重启的确认场景在 TC-12-09 覆盖，二者合看即 §8 第 13 条全貌）
 *   TC-12-14  套件卸载：卸载被依赖成员时列出依赖方 → 一并卸载 → 请求 targets 含依赖方
 *   TC-12-15  停用与启用（已安装 Tab）：停用运行中先确认；停用后显示已停用、启动换启用；启用后恢复
 *   TC-12-16  无法装载（已安装 Tab）：Unsatisfied 条目显示原因、没有启停按钮
 *             （mock 已装基线无 Unsatisfied 条目，经既有 DEV 钩子 __melonPlugins 注入合成条目，
 *              与 phase8 TC-01-06 置空 plugins ref 同款手法，仅注入视图层列表、不改产品代码）
 *
 * Mock 模式 gate：真实后端模式（MELON_E2E_REAL_BACKEND=1）整体 skip。
 * mock 状态是页面内存态：每个用例前 login(page) 重新 goto 即重置。
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase12-market.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5193 npx playwright test e2e/phase12-market.spec.ts
 *          （dev server 另起：VITE_USE_MOCK=true npx vite --port 5193 --strictPort；vite 只监听 [::1]，用 localhost 不要用 127.0.0.1）
 * 注意：依赖预构建缓存失效时（刚装依赖 / 刚变基），Vite 首次加载会整页重载，冷启动直接跑会让
 *      第一条用例撞上 10s 导航超时（2026-12-04 实证，其余 15 条照过）——先用浏览器或 curl 访问一次首页再跑。
 */

import { test, expect, type Page, type Locator } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase12-market.spec.ts')
const REAL_BACKEND = !!process.env.MELON_E2E_REAL_BACKEND

// ── login helper（照抄 phase8-plugin-list.spec.ts 实现，兼容 mock/真实/欢迎页三种启动态）──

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
  // 兼容三种启动态：mock 自动打开项目 / 真实后端未打开项目 / 欢迎页
  await Promise.race([
    page.waitForSelector('.tree-content .tree-item', { timeout: 15000 }),
    page.waitForSelector('.project-panel .open-btn', { timeout: 15000 }),
    page.waitForSelector('.welcome-page', { timeout: 15000 }),
  ])
  await page.waitForTimeout(500)
}

// ── 定位 helper ──

/** 按 id 定位市场独立卡片（.market-card 无 data 属性，经 .card-id 文本过滤） */
function marketCard(page: Page, id: string): Locator {
  return page.locator('.market-card').filter({ has: page.locator('.card-id', { hasText: id }) })
}

/** 按 id 定位套件成员行 */
function memberRow(page: Page, id: string): Locator {
  return page.locator('[data-test="bundle-member-row"]').filter({ hasText: id })
}

/** 按 id 定位已安装 Tab 插件卡片 */
function installedCard(page: Page, id: string): Locator {
  return page.locator('.plugin-card').filter({ has: page.locator('.plugin-id', { hasText: id }) })
}

/** 按标题定位 ModalDialog 弹窗（Teleport 到 body 的 .dialog-overlay） */
function dialogByTitle(page: Page, title: string | RegExp): Locator {
  return page
    .locator('.dialog-overlay')
    .filter({ has: page.locator('.dialog-title', { hasText: title }) })
}

/** 切换插件面板双 Tab */
async function switchTab(page: Page, name: '已安装' | '市场') {
  await page.locator('.plugins-view .tab-bar .tab-btn', { hasText: name }).click()
}

/** 进市场 Tab 并等待基线渲染完成（4 独立卡片 + 1 套件卡片） */
async function openMarket(page: Page) {
  await switchTab(page, '市场')
  await page.waitForSelector('.market-panel', { timeout: 10000 })
  await expect(page.locator('.market-card')).toHaveCount(4, { timeout: 10000 })
  await expect(page.locator('.bundle-card')).toHaveCount(1)
}

test.describe('Phase 12 插件市场', () => {
  test.describe.configure({ retries: 0 })
  test.setTimeout(60000)

  test.beforeEach(async ({ page }) => {
    test.skip(REAL_BACKEND, '此 spec 仅 Mock 模式运行')
    await login(page)
    // 打开插件面板（默认已安装 Tab），等待基线列表加载：
    // mock/plugin.ts 基线 11 个外部插件 + 1 条 Conflict = 12 张卡片
    await page.locator('.left-icon-bar .icon-btn[title="插件"]').click()
    await page.waitForSelector('.plugins-view', { timeout: 10000 })
    await expect(page.locator('.plugin-card')).toHaveCount(12, { timeout: 10000 })
  })

  // ── TC-12-01: 市场列表 ──
  test('TC-12-01 市场列表渲染（独立卡片/套件卡片/分类过滤/搜索/随主程序分发徽标）', async ({
    page,
  }) => {
    await openMarket(page)

    // 4 张独立卡片齐全（套件 3 成员收纳进套件，不在顶层）
    for (const id of [
      '#plugin-ai-claude',
      '#plugin-market-demo',
      '#plugin-market-fail',
      '#plugin-market-incompat',
    ]) {
      await expect(marketCard(page, id)).toHaveCount(1)
    }
    for (const id of ['#water-mcp', '#water-tools', '#water-assistant-demo']) {
      await expect(marketCard(page, id)).toHaveCount(0)
    }

    // 套件卡片：标签/汇总/可更新徽标
    await expect(page.locator('.bundle-card .card-name')).toHaveText('Water 助手套件')
    await expect(page.locator('.bundle-tag')).toHaveText('套件 · 3 个插件')
    await expect(page.locator('[data-test="bundle-summary"]')).toHaveText('已安装 2 / 3')
    await expect(page.locator('.bundle-card .update-badge')).toHaveText('有可用更新')

    // #plugin-ai-claude 卡片元数据 + 已装徽标（bundled 来源 + 可更新 + 更新按钮文案）
    const ai = marketCard(page, '#plugin-ai-claude')
    await expect(ai.locator('.card-name')).toHaveText('AI Claude')
    await expect(ai.locator('.card-versions')).toHaveText('v0.3.0')
    await expect(ai.locator('.category-badge')).toHaveText(['ai'])
    await expect(ai.locator('.source-badge.source-bundled')).toHaveText('📦 随主程序分发 v0.2.0')
    await expect(ai.locator('.update-badge')).toHaveText('有可用更新')
    await expect(ai.locator('[data-test="market-update"]')).toHaveText('更新 v0.2.0 → v0.3.0')
    // bundled 来源不可经市场卸载
    await expect(ai.locator('[data-test="market-uninstall"]')).toHaveCount(0)

    // 未安装卡片安装按钮可用；bundled 已装卡片带「已安装」字样
    await expect(marketCard(page, '#plugin-market-demo').locator('[data-test="market-install"]')).toBeEnabled()
    await expect(ai.locator('.installed-badge')).toHaveText('已安装')

    // 分类过滤：ai → 仅 ai-claude；water → 仅套件；全部 → 恢复
    await page.locator('[data-test="market-category-chip"]', { hasText: 'ai' }).click()
    await expect(page.locator('.market-card')).toHaveCount(1)
    await expect(page.locator('.bundle-card')).toHaveCount(0)
    await page.locator('[data-test="market-category-chip"]', { hasText: 'water' }).click()
    await expect(page.locator('.market-card')).toHaveCount(0)
    await expect(page.locator('.bundle-card')).toHaveCount(1)
    await page.locator('[data-test="market-category-chip"]', { hasText: '全部' }).click()
    await expect(page.locator('.market-card')).toHaveCount(4)
    await expect(page.locator('.bundle-card')).toHaveCount(1)

    // 搜索命中名称：claude → 仅 AI Claude
    await page.locator('[data-test="market-search"]').fill('claude')
    await expect(page.locator('.market-card')).toHaveCount(1)
    await expect(marketCard(page, '#plugin-ai-claude')).toBeVisible()
    await expect(page.locator('.bundle-card')).toHaveCount(0)

    // zh-CN i18n 描述命中：#plugin-market-demo 的 description_i18n["zh-CN"]，
    // 其名称/描述/ID/关键字均不含「一键装好」，命中只能来自 i18n 字段
    await page.locator('[data-test="market-search"]').fill('一键装好')
    await expect(page.locator('.market-card')).toHaveCount(1)
    await expect(marketCard(page, '#plugin-market-demo')).toBeVisible()
    await expect(page.locator('.bundle-card')).toHaveCount(0)

    // 搜索命中套件成员：套件自动展开并高亮成员行
    await page.locator('[data-test="market-search"]').fill('water mcp')
    await expect(page.locator('[data-test="bundle-members"]')).toBeVisible()
    await expect(memberRow(page, '#water-mcp')).toHaveClass(/member-highlight/)

    // 清空恢复全量 + 套件收回
    await page.locator('[data-test="market-search"]').fill('')
    await expect(page.locator('.market-card')).toHaveCount(4)
    await expect(page.locator('.bundle-card')).toHaveCount(1)
    await expect(page.locator('[data-test="bundle-members"]')).toHaveCount(0)
  })

  // ── TC-12-02: 安装剧本 ──
  test('TC-12-02 安装剧本：进度阶段推进 → done → 已安装 Tab 出现卡片 + Running', async ({
    page,
  }) => {
    await openMarket(page)
    const demo = marketCard(page, '#plugin-market-demo')

    // 未装 + 无依赖 → 计划直发不弹窗，进度直接出现（TC-12-13 专查弹窗语义）
    await demo.locator('[data-test="market-install"]').click()
    const phase = demo.locator('.progress-phase')
    await expect(phase).toBeVisible({ timeout: 5000 })

    // 阶段推进：下载中 → 校验中/解压中/安装中（mock 步长 200ms/拍）
    await expect(phase).toHaveText(/校验中|解压中|安装中/, { timeout: 3000 })

    // done：进度消失 + 卡片变为市场托管已装 + 成功 Toast
    await expect(
      page
        .locator('.notification-toast.toast-success')
        .filter({ hasText: '插件安装完成：#plugin-market-demo v1.2.0' }),
    ).toBeVisible({ timeout: 8000 })
    await expect(demo.locator('.install-progress')).toHaveCount(0, { timeout: 4000 })
    await expect(demo.locator('.source-badge.source-market')).toHaveText('市场安装 v1.2.0')
    await expect(demo.locator('.managed-badge')).toHaveText('市场托管')
    await expect(demo.locator('[data-test="market-uninstall"]')).toBeVisible()
    await expect(demo.locator('[data-test="market-install"]')).toHaveCount(0)

    // 已安装 Tab 出现卡片 + Running
    await switchTab(page, '已安装')
    const card = installedCard(page, '#plugin-market-demo')
    await expect(card).toBeVisible({ timeout: 8000 })
    await expect(card.locator('.plugin-name')).toHaveText('Market Demo')
    await expect(card.locator('.plugin-version')).toHaveText('v1.2.0')
    await expect(card.locator('.state-badge.running')).toHaveText('运行中')
  })

  // ── TC-12-03: 安装失败 ──
  test('TC-12-03 安装失败：Toast 含错误信息、卡片还原（进度消失）', async ({ page }) => {
    await openMarket(page)
    const fail = marketCard(page, '#plugin-market-fail')

    // fail 剧本：首个 downloading 拍后转 error -32074 ChecksumMismatch
    await fail.locator('[data-test="market-install"]').click()
    await expect(
      page
        .locator('.notification-toast.toast-error')
        .filter({
          hasText: '插件 #plugin-market-fail 安装失败: ChecksumMismatch: 工件 sha256 校验失败（fail 剧本）',
        }),
    ).toBeVisible({ timeout: 8000 })

    // 卡片还原：进度消失、安装按钮回来（error toast 不自动消失，无需赶在消失前断言）
    await expect(fail.locator('.install-progress')).toHaveCount(0, { timeout: 4000 })
    await expect(fail.locator('[data-test="market-install"]')).toBeVisible()
    await expect(fail.locator('.source-badge')).toHaveCount(0)
  })

  // ── TC-12-04: 更新 ──
  test('TC-12-04 更新：按钮文案 v→v′ → 完成 → 已安装版本变化 + 市场托管', async ({ page }) => {
    await openMarket(page)
    const ai = marketCard(page, '#plugin-ai-claude')
    const updateBtn = ai.locator('[data-test="market-update"]')
    await expect(updateBtn).toHaveText('更新 v0.2.0 → v0.3.0')

    // Running 插件更新须先确认（TC-12-09 专查取消分支）
    await updateBtn.click()
    const dlg = dialogByTitle(page, '确认更新计划')
    await expect(dlg).toBeVisible({ timeout: 5000 })
    await dlg.locator('.dialog-footer .dialog-btn.primary').click()

    // 剧本推进 → done
    await expect(ai.locator('.progress-phase')).toBeVisible({ timeout: 5000 })
    await expect(
      page
        .locator('.notification-toast.toast-success')
        .filter({ hasText: '插件安装完成：#plugin-ai-claude v0.3.0' }),
    ).toBeVisible({ timeout: 8000 })
    await expect(ai.locator('.install-progress')).toHaveCount(0, { timeout: 4000 })

    // 卡片更新：来源变市场托管、更新按钮消失、出现卸载
    await expect(ai.locator('.source-badge.source-market')).toHaveText('市场安装 v0.3.0')
    await expect(ai.locator('.managed-badge')).toHaveText('市场托管')
    await expect(updateBtn).toHaveCount(0, { timeout: 4000 })
    await expect(ai.locator('[data-test="market-uninstall"]')).toBeVisible()

    // 已安装 Tab 版本变化
    await switchTab(page, '已安装')
    const card = installedCard(page, '#plugin-ai-claude')
    await expect(card.locator('.plugin-version')).toHaveText('v0.3.0', { timeout: 8000 })
    await expect(card.locator('.state-badge.running')).toHaveText('运行中')
  })

  // ── TC-12-05: 不兼容 ──
  test('TC-12-05 不兼容：安装按钮禁用 + title 提示 + 详情版本行禁装', async ({ page }) => {
    await openMarket(page)
    const inc = marketCard(page, '#plugin-market-incompat')

    // 卡片：原因提示 + 安装按钮禁用 + title
    await expect(inc.locator('.card-incompat')).toHaveText(
      '⛔ 不兼容：requires >=999.0.0, host 0.1.0',
    )
    const installBtn = inc.locator('[data-test="market-install"]')
    await expect(installBtn).toBeDisabled()
    await expect(installBtn).toHaveAttribute('title', /requires >=999\.0\.0, host 0\.1\.0/)

    // 详情 Dialog：requires/provides 区块 + 版本行不兼容徽标 + 安装此版本禁用
    await inc.locator('[data-test="market-detail"]').click()
    const dlg = dialogByTitle(page, '插件详情 · Incompatible Demo')
    await expect(dlg).toBeVisible({ timeout: 5000 })
    await expect(dlg.locator('[data-test="market-detail-requires"]')).toContainText(
      '无外部能力依赖声明',
    )
    await expect(dlg.locator('[data-test="market-detail-provides"]')).toContainText('无提供接口声明')
    const row = dlg.locator('[data-test="market-version-row"]')
    await expect(row).toHaveCount(1)
    await expect(row.locator('.version-num')).toHaveText('v9.9.9')
    await expect(row.locator('.ver-badge.incompat')).toHaveText('不兼容')
    const verBtn = row.locator('[data-test="market-install-version"]')
    await expect(verBtn).toBeDisabled()
    await expect(verBtn).toHaveAttribute('title', /requires >=999\.0\.0/)
    await expect(row.locator('.artifact-chip')).toContainText('win-x64')

    await dlg.locator('[data-test="market-detail-close"]').click()
    await expect(dlg).toHaveCount(0)
  })

  // ── TC-12-06: 卸载 ──
  test('TC-12-06 卸载：托管插件弹窗勾选清配置；非托管弹窗维持现状文案（回归）', async ({
    page,
  }) => {
    await openMarket(page)

    // 1) 市场托管：先装 #plugin-market-demo（直发），再经市场卸载
    const demo = marketCard(page, '#plugin-market-demo')
    await demo.locator('[data-test="market-install"]').click()
    await expect(demo.locator('[data-test="market-uninstall"]')).toBeVisible({ timeout: 10000 })
    await demo.locator('[data-test="market-uninstall"]').click()

    const dlg = dialogByTitle(page, '确认卸载插件')
    await expect(dlg).toBeVisible({ timeout: 5000 })
    await expect(dlg.locator('[data-test="plan-item"]')).toHaveCount(1)
    await expect(dlg.locator('[data-test="plan-item"] .plan-item-id')).toHaveText(
      '#plugin-market-demo',
    )
    // 勾选「同时清除插件配置」后确认（§8 第 6 条：purgeConfig 传递）
    const purge = dlg.locator('[data-test="plan-purge-config"]')
    await purge.check()
    await expect(purge).toBeChecked()
    await expect(dlg.locator('.dialog-footer .dialog-btn.primary')).toHaveText('确认卸载')
    await dlg.locator('.dialog-footer .dialog-btn.primary').click()

    // 卸载完成：Toast + 卡片还原为未安装
    await expect(
      page
        .locator('.notification-toast.toast-success')
        .filter({ hasText: '插件卸载完成：#plugin-market-demo' }),
    ).toBeVisible({ timeout: 5000 })

    // mock 收到的卸载调用：targets 正确且 purgeConfig=true（勾选传递，read 经同实例模块导入）
    const calls = await page.evaluate(async () => {
      const m = await import('/src/mock/market.ts')
      return m.getMockUninstallCalls()
    })
    expect(calls).toHaveLength(1)
    expect(calls[0].targets).toEqual([{ id: '#plugin-market-demo' }])
    expect(calls[0].purgeConfig).toBe(true)

    await expect(demo.locator('[data-test="market-install"]')).toBeVisible({ timeout: 8000 })
    await expect(demo.locator('.source-badge')).toHaveCount(0)

    // 2) 非托管（bundled）回归：已安装 Tab 卸载 #plugin-ai-claude，弹窗维持 phase12 前文案
    await switchTab(page, '已安装')
    const ai = installedCard(page, '#plugin-ai-claude')
    await expect(ai).toBeVisible()
    await ai.locator('.card-actions button', { hasText: '卸载' }).click()
    const dlg2 = dialogByTitle(page, /^卸载插件$/)
    await expect(dlg2).toBeVisible({ timeout: 5000 })
    await expect(dlg2).toContainText('文件保留，再次扫描会重新加载；彻底卸载请删除插件目录。')
    await expect(dlg2.locator('[data-test="unload-purge-config"]')).toHaveCount(0) // 非托管不提供清配置
    await expect(dlg2.locator('.dialog-footer .dialog-btn.primary')).toHaveText('卸载')
    await dlg2.locator('.dialog-footer .dialog-btn.primary').click()
    await expect(installedCard(page, '#plugin-ai-claude')).toHaveCount(0, { timeout: 8000 })
  })

  // ── TC-12-07: 遮蔽提示 ──
  test('TC-12-07 遮蔽提示：提示条与清理按钮出现 → 清理发出卸载调用 → 提示条消失', async ({
    page,
  }) => {
    // 经 setMockShadowed 注入剧本值（未公开的设计文档 §8 第 7 条「剧本注入 shadowed」；
    // 干净加载的页面里 /src/mock/market.ts 与 app 是同一模块实例，phase7 对 /src/api/client.ts
    // 同款手法）。缺省 []：不注入时无提示条。
    await page.evaluate(async () => {
      const m = await import('/src/mock/market.ts')
      m.setMockShadowed([
        { id: '#plugin-market-demo', userVersion: '0.9.0', effectiveVersion: '1.2.0' },
      ])
    })

    // 首拉 market/list 带出注入的 shadowed → 提示条 + 清理按钮渲染
    await openMarket(page)
    const banner = page.locator('[data-test="market-shadowed-banner"]')
    await expect(banner).toBeVisible()
    await expect(banner).toContainText(
      '#plugin-market-demo 的用户安装副本（v0.9.0）已被内置版本（v1.2.0）取代，可清理',
    )
    await expect(page.locator('[data-test="market-cleanup-shadowed"]')).toBeVisible()

    // 点「清理用户副本」→ 直接发 market/uninstall([{ id }], false)（无计划确认弹窗）
    await page.locator('[data-test="market-cleanup-shadowed"]').click()
    await expect(page.locator('.dialog-overlay')).toHaveCount(0)
    await expect(
      page
        .locator('.notification-toast.toast-success')
        .filter({ hasText: '插件卸载完成：#plugin-market-demo' }),
    ).toBeVisible({ timeout: 5000 })

    // mock 收到的卸载调用：targets=该条目、purgeConfig=false（调用处形态 uninstall([{ id }], false)）
    const calls = await page.evaluate(async () => {
      const m = await import('/src/mock/market.ts')
      return m.getMockUninstallCalls()
    })
    expect(calls).toHaveLength(1)
    expect(calls[0].targets).toEqual([{ id: '#plugin-market-demo' }])
    expect(calls[0].purgeConfig).toBe(false)

    // 卸载成功 → mock 移除该 shadowed 条目 → refresh 后提示条消失
    await expect(page.locator('[data-test="market-shadowed-banner"]')).toHaveCount(0, {
      timeout: 8000,
    })
  })

  // ── TC-12-08: 多版本与回滚 ──
  test('TC-12-08 多版本与回滚：详情对旧版本点【安装此版本】后已装版本变化', async ({ page }) => {
    await openMarket(page)
    const demo = marketCard(page, '#plugin-market-demo')

    // 先安装最新 1.2.0（直发不弹窗）
    await demo.locator('[data-test="market-install"]').click()
    await expect(demo.locator('[data-test="market-uninstall"]')).toBeVisible({ timeout: 10000 })

    // 详情：1.2.0 当前版本；1.0.0 兼容可回滚
    await demo.locator('[data-test="market-detail"]').click()
    const dlg = dialogByTitle(page, '插件详情 · Market Demo')
    await expect(dlg).toBeVisible({ timeout: 5000 })
    const rows = dlg.locator('[data-test="market-version-row"]')
    await expect(rows).toHaveCount(2)
    const cur = rows.filter({ hasText: 'v1.2.0' })
    const old = rows.filter({ hasText: 'v1.0.0' })
    await expect(cur.locator('.ver-badge.current')).toHaveText('当前版本')
    await expect(cur).toContainText('已安装')
    await expect(old.locator('.ver-badge.compat')).toHaveText('兼容')
    const rollbackBtn = old.locator('[data-test="market-install-version"]')
    await expect(rollbackBtn).toHaveAttribute('title', '切换/回滚到 v1.0.0')

    // 点【安装此版本】→ 详情关闭；已装 1.2.0 Running → 走计划弹窗（action=update + running 标签）
    await rollbackBtn.click()
    await expect(dlg).toHaveCount(0)
    const plan = dialogByTitle(page, '确认安装计划')
    await expect(plan).toBeVisible({ timeout: 5000 })
    await expect(plan.locator('[data-test="plan-item"]')).toHaveCount(1)
    await expect(plan.locator('.plan-tag.action-update')).toHaveText('更新')
    await expect(plan.locator('.plan-tag.running')).toHaveText('运行中将重启')
    await plan.locator('.dialog-footer .dialog-btn.primary').click()

    // 回滚完成：已安装版本 1.2.0 → 1.0.0
    await switchTab(page, '已安装')
    const card = installedCard(page, '#plugin-market-demo')
    await expect(card.locator('.plugin-version')).toHaveText('v1.0.0', { timeout: 10000 })
    await expect(card.locator('.state-badge.running')).toHaveText('运行中')
  })

  // ── TC-12-09: 更新确认 ──
  test('TC-12-09 更新确认：Running 插件更新前弹确认，取消后插件不受影响', async ({ page }) => {
    await openMarket(page)
    const ai = marketCard(page, '#plugin-ai-claude')

    await ai.locator('[data-test="market-update"]').click()
    const dlg = dialogByTitle(page, '确认更新计划')
    await expect(dlg).toBeVisible({ timeout: 5000 })

    // 计划内容：运行中将重启警告 + 条目标签
    await expect(dlg.locator('.plan-warning')).toContainText('以下运行中的插件将被停止并重启')
    await expect(dlg.locator('.plan-warning')).toContainText('#plugin-ai-claude')
    const item = dlg.locator('[data-test="plan-item"]').filter({ hasText: '#plugin-ai-claude' })
    await expect(item.locator('.plan-tag.action-update')).toHaveText('更新')
    await expect(item.locator('.plan-tag.running')).toHaveText('运行中将重启')

    // 取消 → 计划窗关闭，什么都不发（无进度、无成功 Toast、卡片与版本不变）
    await dlg.locator('.dialog-footer .dialog-btn', { hasText: '取消' }).click()
    await expect(dlg).toHaveCount(0)
    await expect(page.locator('.install-progress')).toHaveCount(0, { timeout: 2500 })
    await expect(page.locator('.notification-toast.toast-success')).toHaveCount(0, { timeout: 2500 })
    await expect(ai.locator('.source-badge.source-bundled')).toHaveText('📦 随主程序分发 v0.2.0')
    await expect(ai.locator('[data-test="market-update"]')).toHaveText('更新 v0.2.0 → v0.3.0')
  })

  // ── TC-12-10: 全部更新 ──
  test('TC-12-10 全部更新：一次计划确认后一次调用完成（（1/2）（2/2）并行进度）', async ({
    page,
  }) => {
    await openMarket(page)

    // 基线可更新：#plugin-ai-claude（独立）+ #water-tools（套件成员）= 2
    const allBtn = page.locator('[data-test="market-update-all"]')
    await expect(allBtn).toHaveText('全部更新（2）')
    await allBtn.click()

    // 一次计划确认（两插件均 Running，弹更新计划）
    const dlg = dialogByTitle(page, '确认更新计划')
    await expect(dlg).toBeVisible({ timeout: 5000 })
    await expect(dlg.locator('[data-test="plan-item"]')).toHaveCount(2)
    await dlg.locator('.dialog-footer .dialog-btn.primary').click()

    // 一次调用：两插件进度并行（（1/2）与（2/2））→ 展开套件查看成员进度
    await page.locator('[data-test="bundle-toggle"]').click()
    const ai = marketCard(page, '#plugin-ai-claude')
    const tools = memberRow(page, '#water-tools')
    await expect(ai.locator('.progress-phase')).toHaveText(/（1\/2）/, { timeout: 5000 })
    await expect(tools.locator('.progress-phase')).toHaveText(/（2\/2）/, { timeout: 5000 })

    // done：一条完成 Toast 含两个版本；进度全部消失
    await expect(
      page
        .locator('.notification-toast.toast-success')
        .filter({ hasText: '#plugin-ai-claude v0.3.0' })
        .filter({ hasText: '#water-tools v0.2.0' }),
    ).toBeVisible({ timeout: 8000 })
    await expect(ai.locator('.install-progress')).toHaveCount(0, { timeout: 4000 })
    await expect(tools.locator('.install-progress')).toHaveCount(0)

    // 两处均已更新为市场托管；「全部更新」入口消失
    await expect(ai.locator('.source-badge.source-market')).toHaveText('市场安装 v0.3.0')
    await expect(tools.locator('.source-badge.source-market')).toHaveText('市场安装 v0.2.0')
    await expect(allBtn).toHaveCount(0, { timeout: 8000 })
  })

  // ── TC-12-11: 索引信息行 ──
  test('TC-12-11 索引信息行：索引名/时间/来源地址常显', async ({ page }) => {
    await openMarket(page)
    await expect(page.locator('.index-bar .index-name')).toHaveText('melon-official-mock-index')
    await expect(page.locator('.index-bar .index-updated')).toHaveText(
      '索引更新：2026-12-01T08:00:00Z',
    )
    await expect(page.locator('.index-bar .index-url')).toHaveText(
      'http://127.0.0.1:8080/market/index.json',
    )
  })

  // ── TC-12-12: 套件卡片 ──
  test('TC-12-12 套件卡片：成员收纳/展开单操作/搜索自动展开高亮/卸载成员变部分安装', async ({
    page,
  }) => {
    await openMarket(page)

    // 成员收纳在套件里，顶层不重复出现；默认收起
    for (const id of ['#water-mcp', '#water-tools', '#water-assistant-demo']) {
      await expect(marketCard(page, id)).toHaveCount(0)
    }
    await expect(page.locator('[data-test="bundle-members"]')).toHaveCount(0)

    // 展开 → 3 个成员行，可单独操作（详情/更新/安装；bundled 成员无市场卸载）
    await page.locator('[data-test="bundle-toggle"]').click()
    await expect(page.locator('[data-test="bundle-members"]')).toBeVisible()
    await expect(page.locator('[data-test="bundle-member-row"]')).toHaveCount(3)
    const mcp = memberRow(page, '#water-mcp')
    await expect(mcp.locator('.source-badge.source-bundled')).toContainText('随主程序分发')
    await expect(mcp.locator('[data-test="market-uninstall"]')).toHaveCount(0)
    await expect(memberRow(page, '#water-tools').locator('[data-test="market-update"]')).toBeVisible()
    await expect(
      memberRow(page, '#water-assistant-demo').locator('[data-test="market-install"]'),
    ).toBeVisible()

    // 收起
    await page.locator('[data-test="bundle-toggle"]').click()
    await expect(page.locator('[data-test="bundle-members"]')).toHaveCount(0)

    // 搜索命中成员 → 套件自动展开并高亮命中行
    await page.locator('[data-test="market-search"]').fill('mcp')
    await expect(page.locator('[data-test="bundle-members"]')).toBeVisible()
    await expect(memberRow(page, '#water-mcp')).toHaveClass(/member-highlight/)
    await page.locator('[data-test="market-search"]').fill('')

    // 卸载一个成员 → 先装未装成员到全套（依赖 #water-tools 已装 → 直发），再卸载回部分安装
    await page.locator('[data-test="bundle-toggle"]').click()
    const assistant = memberRow(page, '#water-assistant-demo')
    await assistant.locator('[data-test="market-install"]').click()
    await expect(page.locator('[data-test="bundle-summary"]')).toHaveText('已安装 3 / 3', {
      timeout: 10000,
    })
    await expect(assistant.locator('[data-test="market-uninstall"]')).toBeVisible({ timeout: 5000 })

    // 卸载该成员：计划窗无依赖方 → 确认 → 套件回到部分安装 2/3
    await assistant.locator('[data-test="market-uninstall"]').click()
    const dlg = dialogByTitle(page, '确认卸载插件')
    await expect(dlg).toBeVisible({ timeout: 5000 })
    await expect(dlg.locator('[data-test="plan-dependents"]')).toHaveCount(0)
    await dlg.locator('.dialog-footer .dialog-btn.primary').click()
    await expect(page.locator('[data-test="bundle-summary"]')).toHaveText('已安装 2 / 3', {
      timeout: 8000,
    })
    await expect(assistant.locator('[data-test="market-install"]')).toBeVisible({ timeout: 5000 })
  })

  // ── TC-12-13: 计划确认 ──
  test('TC-12-13 计划确认：单插件无依赖不弹；有依赖带入时弹，取消后什么都不发', async ({
    page,
  }) => {
    await openMarket(page)

    // A) 单个未装插件、无依赖 → 计划直发不弹窗（进度出现即证明走了直发路径）
    const demo = marketCard(page, '#plugin-market-demo')
    await demo.locator('[data-test="market-install"]').click()
    await expect(demo.locator('.progress-phase')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('.dialog-overlay')).toHaveCount(0)
    await expect(demo.locator('.install-progress')).toHaveCount(0, { timeout: 8000 }) // done

    // B) 有依赖带入 → 弹窗；取消后什么都不发
    //    先在已安装 Tab 卸载 bundled 的 #water-tools，制造「依赖未装」场景
    await switchTab(page, '已安装')
    const toolsCard = installedCard(page, '#water-tools')
    await toolsCard.locator('.card-actions button', { hasText: '卸载' }).click()
    const unloadDlg = dialogByTitle(page, /^卸载插件$/)
    await expect(unloadDlg).toBeVisible({ timeout: 5000 })
    await unloadDlg.locator('.dialog-footer .dialog-btn.primary').click()
    await expect(toolsCard).toHaveCount(0, { timeout: 8000 })

    // 回市场 Tab，安装依赖 #water-tools 的 #water-assistant-demo → 计划窗含依赖带入
    await switchTab(page, '市场')
    await expect(page.locator('.market-panel')).toBeVisible()
    await expect(page.locator('.bundle-card')).toHaveCount(1, { timeout: 10000 })
    await page.locator('[data-test="bundle-toggle"]').click()
    const assistant = memberRow(page, '#water-assistant-demo')
    await assistant.locator('[data-test="market-install"]').click()
    const dlg = dialogByTitle(page, '确认安装计划')
    await expect(dlg).toBeVisible({ timeout: 5000 })
    const items = dlg.locator('[data-test="plan-item"]')
    await expect(items).toHaveCount(2)
    await expect(items.filter({ hasText: '#water-tools' }).locator('.plan-tag.dep')).toHaveText(
      '依赖带入',
    )
    await expect(dlg.locator('.plan-warning')).toHaveCount(0) // 无运行中重启警告

    // 取消 → 计划窗关闭、无安装请求（进度不出现、目标行不变）
    await dlg.locator('.dialog-footer .dialog-btn', { hasText: '取消' }).click()
    await expect(dlg).toHaveCount(0)
    await expect(page.locator('.install-progress')).toHaveCount(0, { timeout: 2500 })
    await expect(assistant.locator('[data-test="market-install"]')).toBeVisible()
  })

  // ── TC-12-14: 套件卸载（依赖方列出 → 一并卸载）──
  test('TC-12-14 套件卸载：列出依赖方 → 一并卸载 → 请求 targets 含依赖方', async ({ page }) => {
    // 说明：mock 索引中唯一声明 dependencies 的插件 #water-assistant-demo 本身是套件成员，
    // 「套件外依赖方」无法用现有 mock 数据构造；本用例经套件成员行卸载被依赖的 #water-tools，
    // 依赖方列出（planMock 的 uninstall 模式支持返回 dependents）/确认禁用/并入/请求包含的
    // 机制验证与 §8 第 14 条一致。
    await openMarket(page)
    await page.locator('[data-test="bundle-toggle"]').click()

    // 1) 更新 #water-tools（0.1.0 → 0.2.0）：更新后 installSource=market 才可经市场卸载
    const tools = memberRow(page, '#water-tools')
    await tools.locator('[data-test="market-update"]').click()
    const updDlg = dialogByTitle(page, '确认更新计划')
    await expect(updDlg).toBeVisible({ timeout: 5000 })
    await updDlg.locator('.dialog-footer .dialog-btn.primary').click()
    await expect(tools.locator('.source-badge.source-market')).toHaveText('市场安装 v0.2.0', {
      timeout: 10000,
    })

    // 2) 安装依赖方 #water-assistant-demo（依赖已装 → 直发不弹窗）
    const assistant = memberRow(page, '#water-assistant-demo')
    await assistant.locator('[data-test="market-install"]').click()
    await expect(page.locator('[data-test="bundle-summary"]')).toHaveText('已安装 3 / 3', {
      timeout: 10000,
    })
    await expect(assistant.locator('[data-test="market-uninstall"]')).toBeVisible({ timeout: 5000 })

    // 3) 卸载 #water-tools → 计划窗列出依赖方、确认禁用 → 一并卸载 → Toast targets 含两者
    await tools.locator('[data-test="market-uninstall"]').click()
    const dlg = dialogByTitle(page, '确认卸载插件')
    await expect(dlg).toBeVisible({ timeout: 5000 })
    const deps = dlg.locator('[data-test="plan-dependents"]')
    await expect(deps).toBeVisible()
    await expect(deps).toContainText('以下插件依赖本次卸载目标')
    await expect(deps).toContainText('#water-assistant-demo')
    await expect(deps).toContainText('依赖 #water-tools')
    await expect(dlg.locator('.dialog-footer .dialog-btn.primary')).toBeDisabled()

    await dlg.locator('[data-test="plan-include-dependents"]').click()
    await expect(deps).toHaveCount(0) // 依赖方并入后提示消失
    await expect(dlg.locator('[data-test="plan-item"]')).toHaveCount(2)
    await expect(dlg.locator('.dialog-footer .dialog-btn.primary')).toBeEnabled()
    await dlg.locator('.dialog-footer .dialog-btn.primary').click()

    await expect(
      page
        .locator('.notification-toast.toast-success')
        .filter({ hasText: '插件卸载完成：#water-tools、#water-assistant-demo' }),
    ).toBeVisible({ timeout: 5000 })

    // 对照断言：并入依赖方后的请求 targets 含两者，且未勾选清配置 → purgeConfig=false
    const calls = await page.evaluate(async () => {
      const m = await import('/src/mock/market.ts')
      return m.getMockUninstallCalls()
    })
    expect(calls).toHaveLength(1)
    expect(calls[0].targets).toEqual([{ id: '#water-tools' }, { id: '#water-assistant-demo' }])
    expect(calls[0].purgeConfig).toBe(false)

    // 套件只剩 bundled 的 #water-mcp
    await expect(page.locator('[data-test="bundle-summary"]')).toHaveText('已安装 1 / 3', {
      timeout: 8000,
    })
  })

  // ── TC-12-15: 停用与启用（已安装 Tab）──
  test('TC-12-15 停用与启用：停用运行中先确认；停用后显示已停用；启用后恢复运行', async ({
    page,
  }) => {
    const ai = installedCard(page, '#plugin-ai-claude')
    await expect(ai.locator('.state-badge.running')).toHaveText('运行中')

    // 停用运行中的插件先确认
    await ai.locator('[data-test="plugin-disable"]').click()
    const dlg = dialogByTitle(page, '停用插件')
    await expect(dlg).toBeVisible({ timeout: 5000 })
    await expect(dlg).toContainText('确定停用正在运行的插件 AI Claude')
    await expect(dlg).toContainText('停用状态跨重启生效')
    await dlg.locator('.dialog-footer .dialog-btn.primary').click()

    // 停用后：已停止 + 「已停用」徽标；停止/停用消失，启动位换成「启用」
    await expect(ai.locator('.state-badge.stopped')).toHaveText('已停止', { timeout: 5000 })
    await expect(ai.locator('[data-test="plugin-disabled-badge"]')).toHaveText('已停用')
    await expect(ai.locator('[data-test="plugin-enable"]')).toHaveText('启用')
    await expect(ai.locator('[data-test="plugin-disable"]')).toHaveCount(0)
    await expect(ai.locator('.card-actions button', { hasText: '停止' })).toHaveCount(0)

    // 启用 → 恢复运行
    await ai.locator('[data-test="plugin-enable"]').click()
    await expect(ai.locator('.state-badge.running')).toHaveText('运行中', { timeout: 5000 })
    await expect(ai.locator('[data-test="plugin-disabled-badge"]')).toHaveCount(0)
    await expect(ai.locator('[data-test="plugin-disable"]')).toHaveText('停用')
    await expect(ai.locator('.card-actions button', { hasText: '停止' })).toHaveCount(1)
  })

  // ── TC-12-16: 无法装载 ──
  test('TC-12-16 无法装载：Unsatisfied 条目显示原因、没有启停按钮', async ({ page }) => {
    // mock 已装基线无 Unsatisfied 条目（11 外部 + 1 Conflict，状态只有 Running/Stopped/Conflict），
    // 经既有 DEV 钩子 __melonPlugins 注入合成条目到视图层列表（与 phase8 TC-01-06 置空
    // plugins ref 同款手法，不改产品代码、不动 mock 仓库）
    await page.evaluate(() => {
      window.__melonPlugins.usePlugins().plugins.value.push({
        id: '#demo-unsatisfied',
        state: 'Unsatisfied',
        name: 'Unsatisfied Demo',
        version: '1.0.0',
        description: '无法装载演示插件',
        type: 'plugin-stdio',
        enabled: true,
        category: ['demo'],
        attributes: {},
        provides: { requests: [], notifications: [] },
        requires: [],
        reason: '缺少依赖 #demo-dep（需要 >=1.0.0）',
      })
    })
    const card = installedCard(page, '#demo-unsatisfied')
    await expect(card).toBeVisible()

    // 原因随卡片展示 + 状态徽标「无法装载」（error 红）
    await expect(card.locator('.card-reason')).toHaveText('缺少依赖 #demo-dep（需要 >=1.0.0）')
    await expect(card.locator('.state-badge')).toHaveText('无法装载')
    await expect(card.locator('.state-badge')).toHaveClass(/error/)

    // 未装载条目无操作面：整个操作列不渲染（启/停/停用/重启/卸载均无）
    await expect(card.locator('.card-actions')).toHaveCount(0)
    await expect(card.locator('[data-test="plugin-disable"]')).toHaveCount(0)
    await expect(card.locator('[data-test="plugin-enable"]')).toHaveCount(0)
    await expect(card.locator('[data-test="plugin-disabled-badge"]')).toHaveCount(0)
  })
})
