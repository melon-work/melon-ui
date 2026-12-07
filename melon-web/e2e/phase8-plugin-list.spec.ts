/**
 * Phase 8a e2e 测试：插件列表渲染（PluginsView）
 *
 * 覆盖用例（TC-01-01 ~ TC-01-07，参考 未公开的设计文档）：
 *   TC-01-01  左侧图标栏 🧩 入口打开 PluginsView（toggle 语义 + headerActions）
 *   TC-01-02  列表渲染元数据（名称/版本/描述/category 徽标，8c 后 Mock 基线 2 外部插件）
 *   TC-01-03  状态徽标（Running 绿 / Stopped 灰 + 文案；Error/中间态见注释）
 *   TC-01-04  外部插件操作列（8c 收窄后管理页仅外部插件）
 *   TC-01-05  搜索过滤（name/id/description/category 四字段，大小写不敏感）
 *   TC-01-06  空列表（搜索无匹配 + 列表全空兜底）
 *   TC-01-07  命令面板 open-plugins 打开插件面板
 *
 * 实现校正（测试文档建议选择器 vs 实际实现，以实现为准）：
 *   - 卡片选择器为 .plugin-card（无 .plugin-item / [data-plugin-id] 属性），按 .plugin-id 文本定位单卡片
 *   - 状态徽标选择器为 .state-badge.running/.stopped/.error/.transitioning（非 .plugin-state-badge.state-*）
 *   - 不渲染独立的「类型徽标」：内部/外部区分仅体现在操作列差异（pluginType 驱动按钮渲染）
 *   - TC-01-03 的 Error 红 / Starting·Restarting 黄中间态在 Mock 下不可产生
 *     （mock/plugin.ts 的 start/stop/restart 直接翻转最终态，基线无 Error 插件）→ 真实后端覆盖，
 *     本 spec 仅断言 Running/Stopped 两态 + class/文案；颜色断言用 toHaveCSS 锁 theme 语义色
 *   - TC-01-05「集成」关键字按 Mock 实际 description 调整为「助手」（命中 #plugin-ai-claude 描述）；
 *     category 字段独立命中用 page.evaluate 直调 usePlugins().matches 验证（Mock 数据 category
 *     与 id/name 存在子串重合，UI 层无法单独隔离 category 命中）
 *   - TC-01-06「列表全空」用 page.evaluate 置空 plugins ref 模拟（Mock listInstalled 固定返回基线 4 插件）
 *
 * Mock 模式（默认运行）：
 *   - Mock 基线（src/mock/plugin.ts）：#core-config/#core-user（internal/Running/core）
 *     + #plugin-ai-claude（stdio/Running/ai）+ #plugin-demo-stopped（stdio/Stopped/demo）
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase8-plugin-list.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5190 npx playwright test e2e/phase8-plugin-list.spec.ts
 */

import { test, expect, type Page, type Locator } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase8-plugin-list.spec.ts')

// ── login helper（复用 phase7-settings-entry.spec.ts 实现，兼容 mock/真实/欢迎页三种启动态）──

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

// ── PluginsView helper ──

/** 按 plugin id 定位插件卡片（.plugin-card 无 data 属性，经 .plugin-id 文本过滤） */
function card(page: Page, pluginId: string): Locator {
  return page.locator('.plugin-card').filter({
    has: page.locator('.plugin-id', { hasText: pluginId }),
  })
}

/** 点击左侧图标栏 🧩 打开/折叠插件面板（toggle 语义） */
async function clickPluginsIcon(page: Page) {
  await page.locator('.left-icon-bar .icon-btn[title="插件"]').click()
}

test.describe('Phase 8a 插件列表渲染', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    // 打开插件面板（TC-01-01 入口），等待列表加载完成
    await clickPluginsIcon(page)
    await page.waitForSelector('.plugins-view', { timeout: 10000 })
    // Mock 延迟 100-300ms：等待基线 2 插件渲染
    await expect(page.locator('.plugin-card')).toHaveCount(2, { timeout: 10000 })
  })

  // ── TC-01-01: 左侧图标栏插件入口打开 PluginsView ──
  test('TC-01-01 左侧图标栏插件入口打开 PluginsView', async ({ page }) => {
    // 验证：🧩 图标渲染在左侧图标栏（left-icon-bar.json 注册，viewId plugins）
    const icon = page.locator('.left-icon-bar .icon-btn[title="插件"]')
    await expect(icon).toBeVisible()

    // 验证：点击后左面板切换为 PluginsView（beforeEach 已点击）
    await expect(page.locator('.left-panel .plugins-view')).toBeVisible()

    // 验证：面板顶部含搜索框 + headerActions（views.json：扫描新插件 ⇊ / 刷新 ↻）
    await expect(page.locator('.plugins-view .search-input')).toBeVisible()
    await expect(page.locator('.left-panel .panel-action-btn[title="扫描新插件"]')).toBeVisible()
    await expect(page.locator('.left-panel .panel-action-btn[title="刷新"]')).toBeVisible()

    // 验证：图标高亮（选中态 active class）
    await expect(icon).toHaveClass(/active/)

    // 验证：再次点击图标折叠左面板（toggle 语义，与既有视图行为一致）
    await clickPluginsIcon(page)
    await expect(page.locator('.plugins-view')).not.toBeVisible({ timeout: 5000 })
    await expect(icon).not.toHaveClass(/active/)

    // 验证：第三次点击重新展开
    await clickPluginsIcon(page)
    await expect(page.locator('.plugins-view')).toBeVisible({ timeout: 5000 })
  })

  // ── TC-01-02: 列表渲染元数据 ──
  test('TC-01-02 列表渲染元数据（名称/版本/描述/category 徽标）', async ({ page }) => {
    // 8c 收窄：管理页仅外部插件（Mock 基线 2 = #plugin-ai-claude + #plugin-demo-stopped；
    // 内部插件/host 由插件系统页 entity/list 覆盖，见 system-entities.spec.ts）
    await expect(page.locator('.plugin-card')).toHaveCount(2)

    // 验证：#plugin-ai-claude 条目（名称/版本/id/描述/category 徽标）
    const ai = card(page, '#plugin-ai-claude')
    await expect(ai).toBeVisible()
    await expect(ai.locator('.plugin-name')).toHaveText('AI Claude')
    await expect(ai.locator('.plugin-version')).toHaveText('v0.2.0')
    await expect(ai.locator('.plugin-id')).toHaveText('#plugin-ai-claude')
    await expect(ai.locator('.plugin-desc')).toContainText('Claude Code')
    await expect(ai.locator('.category-badge')).toHaveText(['ai'])

    // 验证：#plugin-demo-stopped 也在列表（基线完整性）；内部插件不在管理页（8c 收窄）
    await expect(card(page, '#plugin-demo-stopped')).toBeVisible()
    await expect(card(page, '#core-config')).toHaveCount(0)
    await expect(card(page, '#core-user')).toHaveCount(0)

    // 注：实现不渲染独立「类型徽标」（stdio/internal），类型区分仅体现在操作列（见 TC-01-04）；
    //     category 多值徽标 Mock 基线均为单值（多值渲染由 v-for 保证，真实后端覆盖）
  })

  // ── TC-01-03: 状态徽标 ──
  test('TC-01-03 状态徽标（Running 绿 / Stopped 灰 + 文案）', async ({ page }) => {
    // 验证：Running → 绿色徽标（stateClass=running，theme 语义色 #4ec9b0）
    const runningBadge = card(page, '#plugin-ai-claude').locator('.state-badge')
    await expect(runningBadge).toHaveClass(/running/)
    await expect(runningBadge).toHaveText('运行中')
    await expect(runningBadge).toHaveCSS('color', 'rgb(78, 201, 176)')

    // 验证：Stopped → 灰色徽标（stateClass=stopped，theme --text-secondary 语义色）
    const stoppedBadge = card(page, '#plugin-demo-stopped').locator('.state-badge')
    await expect(stoppedBadge).toHaveClass(/stopped/)
    await expect(stoppedBadge).toHaveText('已停止')
    // 灰色 = --text-secondary（与 Running 绿不同色即可锁定语义区分）
    const stoppedColor = await stoppedBadge.evaluate((el) => getComputedStyle(el).color)
    expect(stoppedColor).not.toBe('rgb(78, 201, 176)')

    // 注：Error 红（.error）/ Starting·Restarting 黄（.transitioning）在 Mock 下不可产生
    //     （mock start/stop/restart 直接翻转最终态，基线无 Error 插件）→ 真实后端覆盖（未公开的设计文档）
  })

  // ── TC-01-04: 外部插件操作列（8c 收窄后管理页仅外部插件） ──
  test('TC-01-04 外部插件操作列（Running: 停止/重启/卸载）', async ({ page }) => {
    // 验证：外部插件 Running 条目：停止/重启/卸载（无启动）
    const ai = card(page, '#plugin-ai-claude')
    await expect(ai.locator('.card-actions button', { hasText: '停止' })).toHaveCount(1)
    await expect(ai.locator('.card-actions button', { hasText: '重启' })).toHaveCount(1)
    await expect(ai.locator('.card-actions button', { hasText: '卸载' })).toHaveCount(1)
    await expect(ai.locator('.card-actions button', { hasText: '启动' })).toHaveCount(0)

    // 验证：外部插件 Stopped 条目：启动/重启/卸载（「停止」不适用，隐藏）
    const demo = card(page, '#plugin-demo-stopped')
    await expect(demo.locator('.card-actions button', { hasText: '启动' })).toHaveCount(1)
    await expect(demo.locator('.card-actions button', { hasText: '重启' })).toHaveCount(1)
    await expect(demo.locator('.card-actions button', { hasText: '卸载' })).toHaveCount(1)
    await expect(demo.locator('.card-actions button', { hasText: '停止' })).toHaveCount(0)

    // 注：区分依据为 pluginType 字段（internal vs stdio/tcp），非 id 前缀（未公开的设计文档 §3.9）；
    //     后端拒绝（-32001）的权威保障在 02/04 文档用例覆盖
  })

  // ── TC-01-05: 搜索过滤 ──
  test('TC-01-05 搜索框按 name/id/description/category 过滤', async ({ page }) => {
    const input = page.locator('.plugins-view .search-input')

    // name 子串：claude 命中 'AI Claude'
    await input.fill('claude')
    await expect(page.locator('.plugin-card')).toHaveCount(1)
    await expect(card(page, '#plugin-ai-claude')).toBeVisible()

    // id 子串：stopped 命中 #plugin-demo-stopped（8c 后内部插件不在管理页）
    await input.fill('stopped')
    await expect(page.locator('.plugin-card')).toHaveCount(1)

    // description 子串：助手 命中 'Claude Code AI 助手（外部 stdio 插件）'
    await input.fill('助手')
    await expect(page.locator('.plugin-card')).toHaveCount(1)
    await expect(card(page, '#plugin-ai-claude')).toBeVisible()

    // category 子串：ai 命中 category ["ai"]（同时 name/id 亦含 ai，结果一致）
    await input.fill('ai')
    await expect(page.locator('.plugin-card')).toHaveCount(1)
    await expect(card(page, '#plugin-ai-claude')).toBeVisible()

    // category 子串：demo 命中 #plugin-demo-stopped（8c 后内部插件不在管理页，改用 demo）
    await input.fill('demo')
    await expect(page.locator('.plugin-card')).toHaveCount(1)

    // 大小写不敏感：CLAUDE 等价 claude
    await input.fill('CLAUDE')
    await expect(page.locator('.plugin-card')).toHaveCount(1)

    // 清空后恢复 2 插件全量（8c 基线）
    await input.fill('')
    await expect(page.locator('.plugin-card')).toHaveCount(2)

    // category 字段独立命中验证（Mock 数据 category 与 id/name 子串重合，UI 层无法隔离；
    // 经 page.evaluate 直调 usePlugins().matches 用合成对象单独验证 category 分支）
    // 注意：evaluate 回调为纯 JS（无 TS 语法），合成对象仅含 matches 用到的字段
    const categoryMatch = await page.evaluate(async () => {
      const m = await import('/src/composables/usePlugins.ts')
      const { matches } = m.usePlugins()
      const p = { name: 'Name', id: '#some-id', description: 'desc', category: ['K8s', 'Lsp'] }
      return {
        hit: matches(p, 'k8s'), // category 数组任一元素命中（大小写不敏感）
        hit2: matches(p, 'LSP'), // 第二个元素命中
        miss: matches(p, 'zzz'), // 无命中
      }
    })
    expect(categoryMatch.hit).toBe(true)
    expect(categoryMatch.hit2).toBe(true)
    expect(categoryMatch.miss).toBe(false)
  })

  // ── TC-01-06: 空列表 ──
  test('TC-01-06 空列表（搜索无匹配 + 列表全空兜底）', async ({ page }) => {
    // 搜索无匹配 → 空态提示「没有匹配的插件」，不报错不白屏
    await page.locator('.plugins-view .search-input').fill('zzz-no-match-zzz')
    await expect(page.locator('.plugins-empty')).toBeVisible()
    await expect(page.locator('.plugins-empty .empty-title')).toHaveText('没有匹配的插件')

    // 清空搜索后列表恢复
    await page.locator('.plugins-view .search-input').fill('')
    await expect(page.locator('.plugin-card')).toHaveCount(2)

    // 列表全空兜底：置空 plugins ref（Mock listInstalled 固定返回基线，模拟空仓库）
    // （经 DEV 钩子取与 app 同源实例；直接 import 会命中 HMR 分裂的另一模块实例）
    await page.evaluate(async () => {
      window.__melonPlugins.usePlugins().plugins.value = []
    })
    await expect(page.locator('.plugins-empty')).toBeVisible()
    await expect(page.locator('.plugins-empty .empty-title')).toHaveText('暂无已安装插件')

    // 空态下 headerActions（扫描/刷新）仍可用
    const scanBtn = page.locator('.left-panel .panel-action-btn[title="扫描新插件"]')
    const refreshBtn = page.locator('.left-panel .panel-action-btn[title="刷新"]')
    await expect(scanBtn).toBeVisible()
    await expect(refreshBtn).toBeEnabled()
    // 点击刷新 → 重新拉取 listInstalled，基线 2 插件恢复（loading 态与空态区分）
    await refreshBtn.click()
    await expect(page.locator('.plugin-card')).toHaveCount(2, { timeout: 10000 })
  })

  // ── TC-01-07: 命令面板 open-plugins ──
  test('TC-01-07 命令面板 open-plugins', async ({ page }) => {
    // 先折叠左面板（beforeEach 已打开），验证命令面板入口能重新打开
    await clickPluginsIcon(page)
    await expect(page.locator('.plugins-view')).not.toBeVisible()

    // Ctrl+Shift+P 打开命令面板，搜索「打开插件」（label 子串）
    await page.keyboard.press('Control+Shift+P')
    await expect(page.locator('.command-palette')).toBeVisible({ timeout: 5000 })
    await page.locator('.palette-input').fill('打开插件')
    await page.waitForTimeout(300)

    // 命令面板可搜到 open-plugins（label「打开插件」）
    const item = page.locator('.palette-results .palette-item').filter({ hasText: '打开插件' }).first()
    await expect(item).toBeVisible()
    await expect(item.locator('.item-label')).toHaveText('打开插件')
    // 命令无默认快捷键（未公开的设计文档 §5：不设默认快捷键）；item-shortcut 仅在有快捷键时渲染
    // （open-plugins 无快捷键 -> 元素不存在；textContent 对不存在元素会等满超时，故先 count 判断）
    const shortcutEl = item.locator('.item-shortcut')
    if ((await shortcutEl.count()) > 0) {
      const shortcut = (await shortcutEl.innerText()) || ''
      expect(shortcut).not.toContain('Ctrl')
    }

    // Enter 执行 → 左面板打开 PluginsView（与 TC-01-01 殊途同归）
    await page.keyboard.press('Enter')
    await expect(page.locator('.command-palette')).toHaveCount(0, { timeout: 3000 })
    await expect(page.locator('.left-panel .plugins-view')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('.plugin-card')).toHaveCount(2, { timeout: 10000 })
  })
})
