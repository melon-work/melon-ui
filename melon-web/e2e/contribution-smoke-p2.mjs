// 贡献点 P2 冒烟：ui.views 三形态（component/hosted）+ iconBar 贡献 + P1 菜单/工具栏回归
//
// 设计依据：未公开的设计文档 §7（P2 验证记录）
//
// ── 运行前提（手动冒烟环境，非 CI）──────────────────────────────────────
// 1. 后端（WS 9109 + 静态托管 9100）：
//    cd melon-sys && cargo run -p melon-app -- --config config/melon-sys.toml --ws 127.0.0.1:9109
//    注意 9100 需空闲（被占则 StaticServer 起不来 → hosted 链路全挂，见 P2 冒烟记录）
// 2. 前端（5199）：cd melon-ui/melon-web && npm run dev -- --port 5199 --strictPort
//    .env：VITE_WS_URL=ws://127.0.0.1:9109、VITE_USE_MOCK=false
// 3. melon-plugins/ai-claude 与 cloud-tunnel 均已 cargo build（manifest 引用 target/debug）
// 4. ai-claude manifest.json 的 ui 节点需为「P2 冒烟版」（本脚本 B/C 组依赖 component
//    形态视图 + topLevelMenu + toolbar，主树默认为 P3 纯入口样板，需临时替换 ui 节点）：
//
//    "ui": {
//      "views": [{ "id": "assistant", "title": "AI 助手面板", "icon": "🤖",
//                  "component": "ai-assistant/AiAssistantView.vue",
//                  "defaultTarget": "right", "singleton": true, "closable": true }],
//      "commands": [{ "id": "new-session", "title": "AI: 新建会话", "category": "AI",
//                     "method": "ai/newSession", "params": {}, "openView": "ai-assistant" }],
//      "leftIconBar": { "top": [
//        { "icon": "🤖", "title": "AI 助手面板", "action": "view:#plugin-ai-claude/assistant", "order": 40 },
//        { "icon": "💬", "title": "AI 会话（内建）", "action": "view:ai-sessions", "order": 41 } ] },
//      "titleBar": {
//        "menus": { "tools": [{ "command": "new-session" }], "$self": [{ "command": "new-session" }] },
//        "topLevelMenu": { "title": "AI Claude" },
//        "toolbar": [{ "icon": "🤖", "title": "AI 新会话", "action": "cmd:new-session", "order": 50 }]
//      }
//    }
//
// 运行：node e2e/contribution-smoke-p2.mjs（登录 admin/admin；全部通过 exit 0）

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
const netLogs = []
page.on('response', (r) => {
  const u = r.url()
  if (u.includes('/plugins/')) netLogs.push(`RES ${r.status()} ${u}`)
})
page.on('requestfailed', (r) => {
  const u = r.url()
  if (u.includes('/plugins/')) netLogs.push(`FAIL ${u} -- ${r.failure()?.errorText}`)
})

try {
  // ── 登录 ──
  await page.goto(BASE)
  await page.waitForSelector('.login-form', { timeout: 15000 })
  await page.fill('input[placeholder="请输入用户名"]', 'admin')
  await page.fill('input[type="password"]', 'admin')
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 20000 })
  console.log('--- 已登录，等待插件 ui 贡献应用 ---')

  // ══ B: ai-claude leftIconBar 贡献 + component 形态视图 ══
  const aiPanelBtn = page.locator('.left-icon-bar .icon-btn[title="AI 助手面板"]')
  await aiPanelBtn.waitFor({ state: 'visible', timeout: 25000 })
  log('B1 左栏出现「AI 助手面板」图标（ui.leftIconBar 贡献）', true)

  const aiSessionsBtn = page.locator('.left-icon-bar .icon-btn[title="AI 会话（内建）"]')
  log('B2 左栏出现「AI 会话（内建）」图标（view: 内建透传）', (await aiSessionsBtn.count()) === 1)

  await aiPanelBtn.click()
  await page.waitForTimeout(1200)
  const rightTitles = await page.locator('.right-panel .panel-title').allTextContents()
  const b3 = rightTitles.some((t) => t.includes('AI 助手面板'))
  log('B3 点击打开 component 形态视图（ViewRegistry 动态注册 → 右面板）', b3, `titles=${JSON.stringify(rightTitles)}`)

  await aiSessionsBtn.click()
  await page.waitForTimeout(1200)
  const leftTitles = await page.locator('.left-panel .panel-title').allTextContents()
  const b4 = leftTitles.some((t) => t.includes('AI 会话'))
  log('B4 点击「view:ai-sessions」透传打开内建视图（左面板）', b4, `titles=${JSON.stringify(leftTitles)}`)

  // ══ A: cloud-tunnel hosted 形态 + rightIconBar 贡献 ══
  const mobileBtn = page.locator('.right-icon-bar .icon-btn[title="移动端"]')
  await mobileBtn.waitFor({ state: 'visible', timeout: 25000 })
  log('A1 右栏出现「移动端」图标（cloud-tunnel ui.rightIconBar 贡献）', true)

  await mobileBtn.click()
  await page.waitForTimeout(3500)
  const rightTitles2 = await page.locator('.right-panel .panel-title').allTextContents()
  const a2 = rightTitles2.some((t) => t.includes('移动端'))
  log('A2 点击打开 hosted 形态视图（右面板 tab「移动端」）', a2, `titles=${JSON.stringify(rightTitles2)}`)

  const hostedFrames = page.frames().filter((f) => f.url().includes('/plugins/'))
  const a3 = hostedFrames.length > 0
  log('A3 wujie 沙箱 iframe 已建立（fetch 注入模式）', a3, `frames=${hostedFrames.map((f) => f.url())}`)

  const http200 = netLogs.some((l) => l.startsWith('RES 200') && l.includes('9100/plugins/'))
  log('A4 hosted 静态资源经 find_hosted_base（ui.views[].hosted）服务 200', http200, netLogs.filter((l) => l.includes('plugins')).join(' ; '))

  const hostedText = await page.evaluate(() => {
    const host = document.querySelector('.right-panel wujie-app')
    return host?.shadowRoot?.textContent || ''
  })
  const a5 = hostedText.includes('移动端')
  log('A5 hosted 页面实际渲染出内容（wujie shadowRoot）', a5, `textLen=${hostedText.trim().length}`)

  // ══ C: P1 回归（menus/topLevelMenu/toolbar）══
  const tbBtn = page.locator('.titlebar-toolbar .tb-btn[title="AI 新会话"]')
  log('C1 工具栏出现「AI 新会话」按钮（titleBar.toolbar 贡献）', (await tbBtn.count()) === 1)

  await page.click('.menu-toggle')
  await page.waitForSelector('.menu-overlay.expanded', { timeout: 5000 })
  await page.waitForTimeout(500)
  const labels = await page.locator('.menu-overlay .menu-label').allTextContents()
  const c2 = labels.some((t) => t.trim() === 'AI Claude')
  log('C2 专属一级菜单「AI Claude」存在（topLevelMenu + $self）', c2, `labels=${JSON.stringify(labels)}`)

  const toolLabel = page.locator('.menu-overlay .menu-label').filter({ hasText: '工具' })
  await toolLabel.hover()
  await page.waitForSelector('.submenu-popup .submenu-item', { timeout: 5000 })
  await page.waitForTimeout(400)
  const toolItems = await page.locator('.submenu-popup .submenu-item').allTextContents()
  const c3 = toolItems.some((t) => t.includes('AI: 新建会话'))
  log('C3 工具菜单含「AI: 新建会话」（menus.tools 贡献）', c3, `items=${JSON.stringify(toolItems)}`)

  await page.mouse.move(800, 700)
  await page.click('.menu-toggle').catch(() => {})

  // ══ 汇总 ══
  const passed = results.filter((r) => r.ok).length
  console.log(`\n===== P2 冒烟结果: ${passed}/${results.length} =====`)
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
