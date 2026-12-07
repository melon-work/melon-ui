// 贡献点 P3 冒烟：ai-claude 纯入口样板全链路 + titleBar.areas 动态接线 + P1/P2 回归
//
// 设计依据：未公开的设计文档 §7（P3 验证记录）
//
// ── 运行前提（手动冒烟环境，非 CI）──────────────────────────────────────
// 1. 后端（WS 9109 + 静态托管 9100）：
//    cd melon-sys && cargo run -p melon-app -- --config config/melon-sys.toml --ws 127.0.0.1:9109
// 2. 前端（5199）：cd melon-ui/melon-web && npm run dev -- --port 5199 --strictPort
//    .env：VITE_WS_URL=ws://127.0.0.1:9109、VITE_USE_MOCK=false
// 3. melon-plugins/ai-claude 与 cloud-tunnel 均已 cargo build
// 4. ai-claude manifest.json 的 ui 节点即主树默认的 P3 纯入口样板（设计 §5：
//    commands + leftIconBar[AI 助手/AI 会话] + titleBar.menus.tools，视图保持内建），
//    仅 E 组 areas 验证需在 titleBar 下临时追加：
//
//    "areas": { "right": [{ "id": "extra-search", "viewId": "search-box", "order": 5 }] }
//
// 运行：node e2e/contribution-smoke-p3.mjs（登录 admin/admin；全部通过 exit 0）
// 注意：连续两轮共用 admin 登录会被会话顶替挂起（P3 冒烟记录），重跑前先停旧页面/重启后端

import { chromium } from 'playwright'

const BASE = 'http://localhost:5199'
const results = []
const pageErrors = []

function log(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ` | ${detail}` : ''}`)
}

const browser = await chromium.launch()
const page = await browser.newPage()
page.on('pageerror', (e) => pageErrors.push(String(e)))

try {
  await page.goto(BASE)
  await page.waitForSelector('.login-form', { timeout: 15000 })
  await page.fill('input[placeholder="请输入用户名"]', 'admin')
  await page.fill('input[type="password"]', 'admin')
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 20000 })
  console.log('--- 已登录，等待插件 ui 贡献应用 ---')

  // ══ D 组：P3 ai-claude 样板（纯入口贡献，视图保持内建）══
  const aiAssistantBtn = page.locator('.left-icon-bar .icon-btn[title="AI 助手"]')
  await aiAssistantBtn.waitFor({ state: 'visible', timeout: 25000 })
  log('D1 左栏出现「AI 助手」图标（leftIconBar 贡献 view:ai-assistant）', true)

  const aiSessionsBtn = page.locator('.left-icon-bar .icon-btn[title="AI 会话"]')
  await aiSessionsBtn.waitFor({ state: 'visible', timeout: 10000 })
  const allLeftTitles = await page.locator('.left-icon-bar .icon-bar-top .icon-btn').evaluateAll(
    (els) => els.map((e) => e.getAttribute('title'))
  )
  const staticCount = ['项目', '搜索', 'Water 会话', '收藏夹', '数据库', '插件', '插件系统', '用户'].filter(
    (t) => allLeftTitles.includes(t)
  ).length
  const d2 = allLeftTitles.indexOf('AI 会话') >= staticCount
  log('D2 左栏「AI 会话」来自插件贡献（内建条目已移除，位于静态条目之后）', d2, `titles=${JSON.stringify(allLeftTitles)}`)

  await aiSessionsBtn.click()
  await page.waitForTimeout(1000)
  const leftTitles = await page.locator('.left-panel .panel-title').allTextContents()
  log('D3 点击「AI 会话」→ 打开内建视图（左面板）', leftTitles.some((t) => t.includes('AI 会话')), `titles=${JSON.stringify(leftTitles)}`)

  await aiAssistantBtn.click()
  await page.waitForTimeout(1500)
  const mainTabs = await page.locator('.tabs-bar .tab .tab-title').allTextContents()
  const d4a = mainTabs.some((t) => t.includes('AI 助手'))
  const aiVisible = await page.locator('.main-view .ai-assistant-view').evaluate((el) => el.offsetParent !== null).catch(() => false)
  log('D4 点击「AI 助手」→ main 区打开内建视图', d4a && aiVisible, `tabs=${JSON.stringify(mainTabs)}, visible=${aiVisible}`)

  await page.click('.menu-toggle')
  await page.waitForSelector('.menu-overlay.expanded', { timeout: 5000 })
  await page.waitForTimeout(500)
  const labels = await page.locator('.menu-overlay .menu-label').allTextContents()
  const toolLabel = page.locator('.menu-overlay .menu-label').filter({ hasText: '工具' })
  await toolLabel.hover()
  await page.waitForSelector('.submenu-popup .submenu-item', { timeout: 5000 })
  await page.waitForTimeout(400)
  const toolItems = await page.locator('.submenu-popup .submenu-item').allTextContents()
  log('D5 工具菜单含「新建会话」（titleBar.menus 贡献）', toolItems.some((t) => t.includes('新建会话')), `items=${JSON.stringify(toolItems)}`)

  const menuItem = page.locator('.submenu-popup .submenu-item').filter({ hasText: '新建会话' })
  await menuItem.click()
  await page.waitForTimeout(1500)
  const activeTab = await page.locator('.tabs-bar .tab.active .tab-title').allTextContents().catch(() => [])
  log('D6 点击菜单「新建会话」→ 命令执行 openView 聚焦 main 区 AI 助手', activeTab.some((t) => t.includes('AI 助手')), `activeTab=${JSON.stringify(activeTab)}`)
  await page.waitForTimeout(300)
  if ((await page.locator('.menu-overlay.expanded').count()) > 0) {
    await page.click('.menu-toggle')
    await page.waitForTimeout(300)
  }

  // ══ E 组：titleBar.areas 接线（动态注册）══
  const rightSearch = await page.locator('.titlebar-right .search-box').count()
  log('E1 右区出现动态注册的搜索框（titleBar.areas 贡献）', rightSearch === 1, `count=${rightSearch}`)

  const centerSearch = await page.locator('.titlebar-center .search-box').count()
  log('E2 中区静态搜索框不受影响（静态 areas 路径）', centerSearch === 1, `count=${centerSearch}`)

  const totalSearch = await page.locator('.titlebar .search-box').count()
  log('E3 全标题栏 search-box 总数 = 2（静态 + 动态）', totalSearch === 2, `count=${totalSearch}`)

  // ══ F 组：P1/P2 回归 + 样板覆盖生效 ══
  const mobileBtn = page.locator('.right-icon-bar .icon-btn[title="移动端"]')
  await mobileBtn.waitFor({ state: 'visible', timeout: 15000 })
  log('F1 cloud-tunnel「移动端」入口在位（P2 回归）', true)

  if ((await page.locator('.menu-overlay.expanded').count()) === 0) {
    await page.click('.menu-toggle')
  }
  await page.waitForSelector('.menu-overlay.expanded', { timeout: 5000 })
  await page.waitForTimeout(400)
  const labels2 = await page.locator('.menu-overlay .menu-label').allTextContents()
  log('F2 一级菜单不含「AI Claude」（P3 样板无 topLevelMenu，样板覆盖生效）', !labels2.some((t) => t.trim() === 'AI Claude'), `labels=${JSON.stringify(labels2)}`)
  if ((await page.locator('.menu-overlay.expanded').count()) > 0) {
    await page.click('.menu-toggle')
    await page.waitForTimeout(300)
  }

  const tbBtnCount = await page.locator('.titlebar-toolbar .tb-btn[title="AI 新会话"]').count()
  log('F3 工具栏无「AI 新会话」按钮（P3 样板无 toolbar，覆盖生效）', tbBtnCount === 0, `count=${tbBtnCount}`)

  const passed = results.filter((r) => r.ok).length
  console.log(`\n===== P3 冒烟结果: ${passed}/${results.length} =====`)
  if (pageErrors.length > 0) {
    console.log(`页面错误 ${pageErrors.length} 条（前 3 条）:`)
    pageErrors.slice(0, 3).forEach((e) => console.log('  ' + e.slice(0, 300)))
  }
  await browser.close()
  process.exit(passed === results.length && pageErrors.length === 0 ? 0 : 1)
} catch (e) {
  console.error('SMOKE CRASHED:', e)
  console.log(`已完成 ${results.filter((r) => r.ok).length}/${results.length}`)
  await browser.close()
  process.exit(2)
}
