/**
 * LSP 初始化 e2e 测试 — 未公开的设计文档 §8.1 验证方案
 *
 * 运行环境：Mock 模式（VITE_USE_MOCK=true），无需真实 rust-analyzer。
 * 启动方式：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 访问：http://localhost:5173，默认账号 admin / admin
 *
 * 覆盖用例：
 * - TC-01-01: 登录后打开工作区 → LspStatus 显示"就绪"
 * - TC-01-02: LspStatus 在状态栏可见
 * - TC-01-03: 工作区关闭后重新打开 → LSP 重新初始化
 *
 * LspStatus 选择器说明（来自 src/views/statusbar/LspStatus.vue）：
 *   - LspStatus 渲染为 .status-item，文本形如 "rust-analyzer: 就绪"
 *   - 指示圆点 .status-indicator 带 .ind-ready / .ind-indexing 等 class
 *   - 状态栏有多个 .status-item，需用文本 "rust-analyzer" 过滤
 *
 * Mock 行为（src/mock/lsp.ts initializeMock）：
 *   - initialize 立即推送 indexing，1.5s 后推送 ready
 */

import { test, expect } from '@playwright/test'
import * as path from 'path'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('lsp-initialization.spec.ts')
// e2e 夹具工程（由本规格文件位置推导）
const TEST_PROJECT_PATH = path.join(__dirname, 'fixtures', 'test-rust-project')

// 真实后端测试用例：仅当 MELON_E2E_REAL_BACKEND=1 时启用
const REAL_BACKEND = !!process.env.MELON_E2E_REAL_BACKEND

async function login(page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })

  // 等待 WebSocket 连接就绪
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', { timeout: 15000 })

  // 登录
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')

  // 等待主界面出现
  await page.waitForSelector('.app', { timeout: 15000 })
}

function normalizePath(p: string): string {
  return (p || '').replace(/[\\/]+/g, '/').toLowerCase()
}

/**
 * 校验当前已打开的工作区是否就是目标项目。
 * 读取文件树根节点的 title 属性（TreeNode.vue 将 node.path 暴露为原生 tooltip），
 * 规范化（小写 + 统一正斜杠）后与目标路径比对。
 * 不再仅以 Cargo.toml 文件名为判据，避免历史残留工作区（同样含 Cargo.toml）被误判。
 */
async function isCurrentWorkspace(page, expectedPath: string): Promise<boolean> {
  const rootItem = page.locator('.tree-content .tree-item').first()
  if ((await rootItem.count()) === 0) return false
  const title = await rootItem.getAttribute('title')
  if (!title) return false
  const expected = normalizePath(expectedPath)
  const current = normalizePath(title)
  return current === expected || current.endsWith(expected) || expected.endsWith(current)
}

async function openProject(page, path: string) {
  // 启动默认收起面板：左面板收起时先点左侧图标栏 📁 展开（已展开则不动作，防误收起）
  if (await page.locator('.left-panel.collapsed').count()) {
    await page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' }).click()
  }
  const openBtn = page.locator('.project-panel .open-btn')

  // 如果工作区已打开，先校验是否是目标项目；若不是则关闭后重新打开
  if (await openBtn.count() === 0) {
    await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
    await page.waitForTimeout(500)

    // 校验当前工作区是否就是目标项目（按完整路径，而非 Cargo.toml 文件名）
    const isTarget = await isCurrentWorkspace(page, path)
    if (isTarget) {
      return
    }

    // 关闭当前项目
    await page.keyboard.press('Control+Shift+w')
    await page.waitForTimeout(1000)

    // 处理可能的未保存确认对话框
    const discardBtn = page.locator('.dialog-box .dialog-btn').filter({ hasText: /不保存/ })
    if (await discardBtn.count() > 0) {
      await discardBtn.click()
      await page.waitForTimeout(500)
    }
  }

  // 等待打开按钮出现
  // close-project 后左面板随工作区收起：重新展开以回到打开项目空态
  if (await page.locator('.left-panel.collapsed').count()) {
    await page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' }).click()
  }
  await expect(openBtn).toBeVisible({ timeout: 10000 })
  await openBtn.click()

  const dialog = page.locator('.open-folder-dialog')
  await expect(dialog).toBeVisible({ timeout: 10000 })

  const pathInput = page.locator('.path-input')
  await pathInput.fill(path)
  await pathInput.press('Enter')

  await page.waitForSelector('.file-list .file-item', { timeout: 10000 })

  const confirmBtn = page.locator('.dialog-btn.primary').filter({ hasText: /打开/ })
  await expect(confirmBtn).toBeVisible()
  await confirmBtn.click()

  await expect(dialog).toHaveCount(0, { timeout: 10000 })
  await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
  await page.waitForTimeout(800)
}

/**
 * 获取 LspStatus 元素。
 * 状态栏可能包含多个 .status-item（光标位置、语言模式、LSP 状态等），
 * 用文本 "rust-analyzer" 过滤定位 LspStatus。
 */
function getLspStatus(page) {
  return page.locator('.status-item').filter({ hasText: /rust-analyzer/ }).first()
}

// ── 故障注入辅助（真实后端用） ──

/**
 * 在页面加载前注入 WS 实例捕获：patch WebSocket 构造函数，把每个新创建的 ws 实例
 * 推入 window.__wsInstances，供 killRaViaWs 主动 send 帧使用。
 * 必须在 login（page.goto）之前调用，以捕获前端 RpcClient 创建的 ws 实例。
 */
async function installWsCapture(page) {
  await page.addInitScript(() => {
    const w = window as any
    if (w.__wsPatched) return
    w.__wsPatched = true
    w.__wsInstances = []
    const Original = window.WebSocket
    function Patched(this: any, ...args: any[]) {
      const ws = new Original(...args)
      w.__wsInstances.push(ws)
      return ws
    }
    Patched.prototype = Original.prototype
    Patched.CONNECTING = Original.CONNECTING
    Patched.OPEN = Original.OPEN
    Patched.CLOSING = Original.CLOSING
    Patched.CLOSED = Original.CLOSED
    w.WebSocket = Patched
  })
}

/**
 * 通过前端已建立的 WS 连接，直接发送 lsp/shutdown 帧到后端 #core-lsp。
 * 后端 handle_lsp_shutdown 会 kill RA 子进程并广播 lsp/statusChanged{crashed}。
 * 使用 id=999999（不与前端 idCounter 冲突），响应会被前端 dispatchMessage 忽略
 * （仅产生一条 console.warn 日志，不影响测试）。
 */
async function killRaViaWs(page) {
  const result = await page.evaluate(() => {
    const w = window as any
    const instances: WebSocket[] = w.__wsInstances || []
    // 用最后一个 OPEN 实例（最新的活跃连接）。
    // 重连场景下 __wsInstances 可能含旧的孤儿 ws（readyState 仍为 1 但后端已替换 handle），
    // 旧 ws 发送的帧后端 recv_loop 可能已退出，导致帧丢失。最新 ws 是当前活跃连接。
    const openInstances = instances.filter((s) => s.readyState === 1)
    const ws = openInstances[openInstances.length - 1]
    if (!ws) {
      return { ok: false, error: 'no open ws', count: instances.length, states: instances.map((s) => s.readyState) }
    }
    // 与 client.ts 帧格式一致：Content-Length + Target + \r\n\r\n + JSON body
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 999999,
      method: 'lsp/shutdown',
      params: {},
    })
    const bodyBytes = new TextEncoder().encode(body)
    const header = `Content-Length: ${bodyBytes.length}\r\nTarget: #core-lsp\r\n\r\n`
    const headerBytes = new TextEncoder().encode(header)
    const frame = new Uint8Array(headerBytes.length + bodyBytes.length)
    frame.set(headerBytes, 0)
    frame.set(bodyBytes, headerBytes.length)
    ws.send(frame)
    return { ok: true, count: instances.length, openCount: openInstances.length, usedIndex: openInstances.length - 1, bodyLen: bodyBytes.length }
  })
  console.log('[killRaViaWs] result:', JSON.stringify(result))
}

/** 在文件树中按标签查找 tree-item（复用自 lsp-features.spec.ts） */
function getTreeItemByLabel(page, label: string) {
  return page.locator(`.tree-content .tree-item:has(.tree-label:text-is("${label}"))`)
}

/** 在编辑器中打开指定标签的文件（复用自 lsp-features.spec.ts） */
async function openFileInEditor(page, label: string) {
  const existingTab = page.locator('.tabs-bar .tab').filter({ hasText: new RegExp(label) })
  if (await existingTab.count() > 0) {
    await existingTab.click()
    await page.waitForTimeout(500)
    return
  }
  const item = getTreeItemByLabel(page, label)
  await item.dblclick()
  const tab = page.locator('.tabs-bar .tab').filter({ hasText: new RegExp(label) })
  await expect(tab).toBeVisible({ timeout: 3000 })
  await page.waitForTimeout(800)
}

/** 打开 src/main.rs（确保 didOpen 已发送到 RA） */
async function openMainRs(page) {
  const srcItem = getTreeItemByLabel(page, 'src')
  await srcItem.click()
  await page.waitForTimeout(800)
  await openFileInEditor(page, 'main.rs')
}

test.describe('11-lsp-initialization: LSP 初始化（Mock 模式）', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.log(`[console ${msg.type()}] ${msg.text()}`)
      }
    })
    await login(page)
    await openProject(page, TEST_PROJECT_PATH)
  })

  test('TC-01-01: 登录后打开工作区 → LspStatus 显示"就绪"', async ({ page }) => {
    // Mock initialize 后立即 indexing，1.5s 后 ready。预留充裕等待时间。
    const lspStatus = getLspStatus(page)
    await expect(lspStatus).toBeVisible({ timeout: 15000 })

    // 等待状态变为"就绪"（Mock 1.5s 后推送 ready）
    await expect(lspStatus).toContainText('就绪', { timeout: 10000 })

    console.log('✅ TC-01-01 PASSED: LspStatus 显示就绪')
  })

  test('TC-01-02: LspStatus 在状态栏可见', async ({ page }) => {
    const lspStatus = getLspStatus(page)
    await expect(lspStatus).toBeVisible({ timeout: 15000 })

    // 验证状态指示圆点存在
    const indicator = lspStatus.locator('.status-indicator')
    await expect(indicator).toBeVisible()

    // 等待 ready 后验证指示器为就绪色（.ind-ready）
    await expect(lspStatus).toContainText('就绪', { timeout: 10000 })
    await expect(indicator).toHaveClass(/ind-ready/)

    console.log('✅ TC-01-02 PASSED: LspStatus 状态栏可见且指示器为就绪色')
  })

  test('TC-01-03: 工作区关闭后重新打开 → LSP 重新初始化', async ({ page }) => {
    // 先等待 LSP 就绪
    const lspStatus = getLspStatus(page)
    await expect(lspStatus).toContainText('就绪', { timeout: 10000 })

    // 关闭工作区（Ctrl+Shift+W）
    await page.keyboard.press('Control+Shift+w')
    await page.waitForTimeout(1500)

    // 处理可能的未保存确认对话框
    const discardBtn = page.locator('.dialog-box .dialog-btn, .dialog-overlay button').filter({ hasText: /不保存/ })
    if (await discardBtn.count() > 0) {
      await discardBtn.first().click()
      await page.waitForTimeout(500)
    }

    // 重新打开工作区
    await openProject(page, TEST_PROJECT_PATH)

    // 重新初始化后应再次显示就绪（lsp/initialize 重新握手 → Mock 重新发 indexing→ready）
    const lspStatus2 = getLspStatus(page)
    await expect(lspStatus2).toBeVisible({ timeout: 15000 })
    await expect(lspStatus2).toContainText('就绪', { timeout: 12000 })

    console.log('✅ TC-01-03 PASSED: 工作区重新打开后 LSP 重新初始化')
  })

  // 真实后端验证用例（需 rust-analyzer + MELON_E2E_REAL_BACKEND=1）
  test('TC-01-REAL: 真实后端 LSP 初始化索引流程（索引中→就绪）', async ({ page }) => {
    test.skip(!REAL_BACKEND, '真实后端用例：需 MELON_E2E_REAL_BACKEND=1 + rust-analyzer + 后端运行')
    test.setTimeout(240000) // 真实后端索引慢，单测 4 分钟
    // 真实 rust-analyzer 首次索引耗时较长，应先显示"索引中"再变"就绪"
    const lspStatus = getLspStatus(page)
    await expect(lspStatus).toBeVisible({ timeout: 30000 })
    // 等待 ready（首次索引可能 1-3 分钟）
    await expect(lspStatus).toContainText('就绪', { timeout: 200000 })
    console.log('✅ TC-01-REAL PASSED: 真实后端 LSP 完成索引')
  })
})

// ── TC-01-04/05/06-REAL: LSP 故障注入（真实后端） ──
// 覆盖场景：
// - TC-01-04: rust-analyzer 未安装 → not_installed（手动测试，自动化跳过）
// - TC-01-05: RA 进程崩溃 → crashed（通过 lsp/shutdown kill RA）
// - TC-01-06: WS 重连后 reinitialize（pendingDocuments 重放）
//
// LspStatus.vue 状态文案对照（src/views/statusbar/LspStatus.vue statusLabel）：
//   idle          → 'rust-analyzer: 未启动'
//   indexing      → 'rust-analyzer: 索引中...'
//   ready         → 'rust-analyzer: 就绪'
//   crashed       → 'rust-analyzer: 已崩溃'
//   not_installed → 'rust-analyzer: 未安装'
//
// 后端 handle_lsp_shutdown 流程（melon-sys/inner-plugins/plugin-lsp/src/lib.rs）：
//   1. call_ra_request("shutdown") 等 RA 响应
//   2. 发送 exit 通知
//   3. start_kill() 强制 kill RA 子进程
//   4. 广播 lsp/statusChanged{status: 'not_installed', message: 'LSP 已关闭'}
//   随后 RA 进程退出 → stdout EOF → handle_ra_exit 广播 lsp/statusChanged{status: 'crashed'}
//   最终前端 LspStatus 显示 "已崩溃"。
test.describe('11b-lsp-fault-injection: LSP 故障注入（真实后端）', () => {
  test.beforeEach(async ({ page }) => {
    // 真实后端索引慢，beforeEach 需更长超时（test body 内的 setTimeout 对 beforeEach 无效）
    if (REAL_BACKEND) {
      test.setTimeout(300000)
    }
    page.on('console', (msg) => {
      const text = msg.text()
      if (msg.type() === 'error' || text.includes('LSP') || text.includes('WS') || text.includes('rust-analyzer')) {
        console.log(`[console ${msg.type()}] ${text}`)
      }
    })
    // 注入 WS 实例捕获（必须在 page.goto 之前，login 内部调用 page.goto）
    await installWsCapture(page)
    await login(page)
    await openProject(page, TEST_PROJECT_PATH)
    // 等待 LSP 就绪（真实后端索引慢，需长超时；Mock 1.5s）
    const lspReadyTimeout = REAL_BACKEND ? 180000 : 12000
    await expect(getLspStatus(page)).toContainText('就绪', { timeout: lspReadyTimeout })
  })

  test('TC-01-04-REAL: rust-analyzer 未安装 → not_installed 状态', async ({ page }) => {
    test.skip(!REAL_BACKEND, '真实后端用例：需 MELON_E2E_REAL_BACKEND=1 + rust-analyzer + 后端运行')
    // 此用例需手动测试：
    // 1. 设置 MELON_RUST_ANALYZER 环境变量指向不存在的路径（或修改 PATH 移除 rust-analyzer）
    // 2. 重启后端 → lsp/initialize 返回 -32050 BinaryNotFound
    // 3. 后端应广播 lsp/statusChanged{status: 'not_installed'}
    // 4. LspStatus 应显示 "rust-analyzer: 未安装"
    // 自动化难度高（需重启后端 + 修改环境变量），跳过
    // 注：后端 discover_rust_analyzer 按 MELON_RUST_ANALYZER > config > PATH 顺序查找，
    //     任一环节失败均返回 LspError::BinaryNotFound(-32050)。
    test.skip(true, '需手动测试：设置 MELON_RUST_ANALYZER 指向不存在路径后重启后端')
  })

  test('TC-01-05-REAL: RA 进程崩溃 → crashed 状态', async ({ page }) => {
    test.skip(!REAL_BACKEND, '真实后端用例：需 MELON_E2E_REAL_BACKEND=1 + rust-analyzer + 后端运行')
    test.setTimeout(300000)

    // 1. 通过 WS 调用 lsp/shutdown（kill RA 进程）
    //    后端 handle_lsp_shutdown 会：
    //    a. call_ra_request shutdown（等 RA 响应）
    //    b. 发送 exit 通知
    //    c. start_kill() 强制 kill RA 子进程
    //    d. 广播 lsp/statusChanged{status: 'not_installed'}
    //    随后 RA 进程退出 → handle_ra_exit 广播 lsp/statusChanged{status: 'crashed'}
    await killRaViaWs(page)

    // 2. 等待 LspStatus 显示 "已崩溃"（最终状态为 crashed）
    //    中间可能先显示 "未安装"（来自 shutdown 广播），最终变为 "已崩溃"
    //    RA 进程退出 + stdout EOF 触发 handle_ra_exit 广播 crashed，约 2-5s
    await expect(getLspStatus(page)).toContainText('已崩溃', { timeout: 30000 })

    console.log('✅ TC-01-05-REAL PASSED: RA 崩溃后 LspStatus 显示 crashed')
  })

  test('TC-01-06-REAL: WS 重连后 reinitialize（pendingDocuments 重放）', async ({ page }) => {
    test.skip(!REAL_BACKEND, '真实后端用例：需 MELON_E2E_REAL_BACKEND=1 + rust-analyzer + 后端运行')
    test.setTimeout(300000)

    // 1. 打开 main.rs（确保 didOpen 已发送到 RA，modelManager.modelPool 有 rust 文档）
    await openMainRs(page)
    await page.waitForTimeout(2000)

    // 2. 模拟 WS 断线：page.context().setOffline(true) 会触发 ws.onclose
    //    前端 client.ts onclose → scheduleReconnect（1s 后重连，但 offline 期间会失败）
    //    App.vue watch ready=false → lspClient.shutdown() 重置本地 LSP 状态
    await page.context().setOffline(true)
    await page.waitForTimeout(2000)

    // 3. 恢复网络，触发自动重连
    //    前端 scheduleReconnect 在 1s 后尝试重连，onopen 后用缓存凭据 re-authorize
    //    App.vue watch ready=true → lspClient.reinitialize()
    //    reinitialize 重置 initialized=false，把 modelPool 中的 rust 文档重新入 pendingDocuments
    //    调用 lspApi.initialize() → 后端 handle_lsp_initialize 命中幂等路径（servers.rust 已存在）
    //    广播 lsp/statusChanged{ready} → LspStatus 显示 "就绪"
    await page.context().setOffline(false)

    // 4. 等待 WS 重连 + re-authorize + reinitialize 完成
    //    重连 + re-authorize 约 2-5s，reinitialize + 后端幂等响应约 1-2s
    //    但首次重连可能失败（reconnectDelay 退避），给 60s 充裕超时
    await expect(getLspStatus(page)).toContainText('就绪', { timeout: 60000 })

    console.log('✅ TC-01-06-REAL PASSED: WS 重连后 reinitialize')
  })
})
