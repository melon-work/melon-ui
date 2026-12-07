/**
 * 账号切换（登出换账号登录）e2e - 真实后端专用。
 *
 * 场景来源：用户报障"admin 开项目 -> 点 X 回登录页 -> 换账号登录 ->
 * 残留旧 tab 且内容为空 + WebSocket not connected + Failed to load workspace"。
 * 根因（两处前端缺陷，均已修复）：
 * 1. disconnect() 不清 savedCredentials -> 新登录时 onopen 用旧账号自动 re-authorize，
 *    与新账号 authorize 竞争 -> "连上->旧账号注册->被断开"死循环（client.ts disconnect 修复）。
 * 2. 旧 socket 的 onclose 不查身份 -> 登出后被服务端 RST 的迟到 onclose 抹掉新连接的
 *    this.ws 并 reject 全部 pending（client.ts sock 身份守卫修复）。
 *
 * 账号：tester4 -> tester5（专用账号：多文件并行 worker 下与其他套件共用账号会因
 * 同名 routing_id 互相顶替；与用户场景 admin->huangzhiwei 逻辑等价，避免占用 admin，
 * 见 e2e-mode-pitfalls 记忆"绝不用 admin 跑 e2e"）。
 */
import { test, expect } from '@playwright/test'
import * as path from 'path'
import WebSocket from 'ws'
import { deriveHex } from './helpers/kdf'

// melon-sys 根（由本规格文件位置推导）
const MELON_SYS_ROOT = path.resolve(__dirname, '../../../melon-sys')
const BACKEND_WS = 'ws://127.0.0.1:9001'
const USER_A = 'tester4'
const PASS_A = 'admin123'
const USER_B = 'tester5'
const PASS_B = 'admin123'

/** 最小裸 RPC：prepare+派生+authorize 一个账号，失败（用户不存在）返回 false */
async function probeUser(username: string, password: string): Promise<boolean> {
  return new Promise((resolve) => {
    const ws = new WebSocket(BACKEND_WS)
    const fail = () => resolve(false)
    ws.once('error', fail)
    ws.on('message', (data: Buffer) => {
      const text = data.toString('utf-8')
      // 阶段 13 新协议：先 client/prepare（id:1）取实例 salt，派生后再 authorize（id:2）
      if (text.includes('"id":1')) {
        try {
          const idx = text.indexOf('\r\n\r\n')
          const body = JSON.parse(text.slice(idx + 4))
          const salt = body?.result?.salt
          if (typeof salt !== 'string' || !salt) { resolve(false); ws.close(); return }
          const auth = Buffer.from(JSON.stringify({
            jsonrpc: '2.0', id: 2,
            method: 'client/authorize',
            params: { username, secret: deriveHex(password, salt), name: username, category: ['user'] },
          }), 'utf-8')
          ws.send(Buffer.concat([Buffer.from(`Content-Length: ${auth.length}\r\n\r\n`, 'utf-8'), auth]))
        } catch { resolve(false); ws.close() }
      } else if (text.includes('"id":2')) {
        resolve(text.includes('"result"'))
        ws.close()
      }
    })
    ws.on('open', () => {
      // client/prepare 为握手帧（无 Target 头），在 authorize 前单独发
      const body = Buffer.from(JSON.stringify({
        jsonrpc: '2.0', id: 1,
        method: 'client/prepare',
        params: { username },
      }), 'utf-8')
      ws.send(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'utf-8'), body]))
    })
    setTimeout(() => { try { ws.close() } catch {}; resolve(false) }, 8000)
  })
}

test.beforeAll(async () => {
  if ((await probeUser(USER_A, PASS_A)) && (await probeUser(USER_B, PASS_B))) return
  // 引导创建（admin 仅此一次触碰，用户持久化在 users.json）
  const ws = new WebSocket(BACKEND_WS)
  await new Promise<void>((res, rej) => { ws.once('open', res); ws.once('error', rej) })
  let id = 1
  const call = (method: string, params: any) => {
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: id++, method, params }), 'utf-8')
    // 阶段 13 + 权限体系 PR-2：useradmin/createUser 走 Router（Target #core-auth，
    // 生命周期编排迁至授权中心）；prepare/authorize 为握手帧（无 Target）——
    // 认证后取目标用户 salt 须用 user/prepare（Target #core-user；认证后无 Target 的
    // client/prepare 会被 Router 丢弃，targetless 帧不路由）
    const target = method === 'useradmin/createUser'
      ? 'Target: #core-auth\r\n'
      : method === 'user/prepare'
        ? 'Target: #core-user\r\n'
        : ''
    ws.send(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n${target}\r\n`, 'utf-8'), body]))
  }
  // prepare 响应的 salt 按响应 id 暂存（id 递增顺序可预知），供后续派生
  const salts = new Map<number, string>()
  ws.on('message', (data: Buffer) => {
    const text = data.toString('utf-8')
    const idm = text.match(/"id"\s*:\s*(\d+)/)
    const sm = text.match(/"salt"\s*:\s*"([0-9a-fA-F]+)"/)
    if (idm && sm) salts.set(Number(idm[1]), sm[1])
  })
  // 轮询等 salt：authorize 含 argon2 校验（数百 ms），其间的后续帧要等注册完成后
  // 才被路由——固定 sleep 在慢机器上必race，按 id 等到响应到达（上限 5s）
  const waitSalt = async (id: number): Promise<string> => {
    for (let i = 0; i < 50 && !salts.has(id); i++) await new Promise(r => setTimeout(r, 100))
    const salt = salts.get(id)
    if (!salt) throw new Error(`salt response #${id} not received within 5s`)
    return salt
  }
  // 阶段 13 新协议：admin 登录 = prepare → 派生 secret → authorize
  call('client/prepare', { username: 'admin' })
  const adminSalt = await waitSalt(1)
  call('client/authorize', { username: 'admin', secret: deriveHex('admin', adminSalt), name: 'admin', category: ['user'] })
  // useradmin/createUser 的 password 同样要求派生值（认证后取 salt 用 user/prepare，
  // 见上方 target 注释）
  call('user/prepare', { username: USER_A })
  const saltA = await waitSalt(3)
  call('useradmin/createUser', { username: USER_A, password: deriveHex(PASS_A, saltA), scope: ['*'] })
  call('user/prepare', { username: USER_B })
  const saltB = await waitSalt(5)
  call('useradmin/createUser', { username: USER_B, password: deriveHex(PASS_B, saltB), scope: ['*'] })
  await new Promise(r => setTimeout(r, 500))
  ws.close()
})

async function login(page: import('@playwright/test').Page, username: string, password: string) {
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await expect(page.locator('.mock-hint')).toHaveCount(0)
  await page.fill('input[placeholder="请输入用户名"]', username)
  await page.fill('input[type="password"]', password)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
}

async function openProject(page: import('@playwright/test').Page, relativePath: string) {
  const projectPath = path.join(MELON_SYS_ROOT, relativePath)
  const openBtn = page.locator('button:has-text("打开项目")').first()
  try {
    await openBtn.waitFor({ state: 'visible', timeout: 3000 })
    await openBtn.click()
  } catch {
    await page.keyboard.press('Control+Shift+O')
    await page.waitForTimeout(800)
  }
  const dialog = page.locator('.open-folder-dialog')
  await expect(dialog).toBeVisible({ timeout: 10000 })
  const pathInput = page.locator('.path-input')
  await pathInput.click()
  await pathInput.fill(projectPath)
  await pathInput.press('Enter')
  await page.waitForTimeout(1500)
  await page.waitForSelector('.file-list .file-item', { timeout: 10000 })
  const firstItem = dialog.locator('.file-list .file-item').first()
  try {
    await firstItem.waitFor({ state: 'visible', timeout: 3000 })
    await firstItem.click()
  } catch {}
  const confirmBtn = page.locator('.dialog-btn.primary').filter({ hasText: /打开/ })
  await expect(confirmBtn).toBeVisible()
  await confirmBtn.click()
  await expect(dialog).toHaveCount(0, { timeout: 10000 })
  await page.waitForTimeout(1000)
}

test.describe('switch-user: 登出换账号登录', () => {
  test('TC-Switch-01: A 开项目打开文件 -> X 登出 -> B 登录 -> 干净会话且可正常加载文件', async ({ page }) => {
    test.setTimeout(90000)
    await page.goto('/')

    // 1. tester1 登录并打开项目 + 文件
    await login(page, USER_A, PASS_A)
    await openProject(page, '.')
    const fileItem = page.locator('.tree-content .tree-item').filter({ hasText: 'Cargo.toml' }).first()
    await fileItem.dblclick()
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: 'Cargo.toml' })
    await expect(tab).toBeVisible({ timeout: 10000 })
    await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 10000 })

    // 2. 点标题栏 X -> 登出回登录页
    const closeBtn = page.locator('.win-btn.close')
    await expect(closeBtn).toBeVisible({ timeout: 5000 })
    await closeBtn.click()
    await page.waitForTimeout(1500)
    await expect(page.locator('.login-form')).toBeVisible({ timeout: 10000 })

    // 3. 换账号登录：会话状态已重置（无残留 tab，回到欢迎页），且欢迎页**可见**--
    //    含"最近打开"列表与欢迎内容（曾踩坑：MainView 用 v-show 常驻所有视图，
    //    DOM count 会数到隐藏元素假绿；tabDataMap 未重注册时主区域显示"没有打开的文档"）
    await login(page, USER_B, PASS_B)
    await page.waitForTimeout(2000)
    await expect(page.locator('.tabs-bar .tab').filter({ hasText: 'Cargo.toml' })).toHaveCount(0)
    await expect(page.locator('.tabs-bar .tab').filter({ hasText: /欢迎/ })).toBeVisible()
    await expect(page.locator('.main-view .empty')).toHaveCount(0) // 不应显示"没有打开的文档"
    await expect(page.locator('.recent-item').first()).toBeVisible({ timeout: 10000 })

    // 4. B 从欢迎页"最近打开"重开项目并打开文件：内容完整（核心断言）
    await page.locator('.tabs-bar .tab').filter({ hasText: /欢迎/ }).first().click()
    await page.waitForTimeout(500)
    await page.evaluate(() => {
      const el = document.querySelector('.recent-item') as HTMLElement | null
      if (!el) throw new Error('no .recent-item in DOM')
      el.click()
    })
    const fileItem2 = page.locator('.tree-content .tree-item').filter({ hasText: 'Cargo.toml' }).first()
    await fileItem2.waitFor({ state: 'visible', timeout: 15000 })
    await fileItem2.dblclick()
    const tab2 = page.locator('.tabs-bar .tab').filter({ hasText: 'Cargo.toml' })
    await expect(tab2).toBeVisible({ timeout: 10000 })
    const content = await page.evaluate(() => {
      const editors = (window as any).monaco?.editor?.getEditors?.() || []
      return editors[0]?.getValue?.() ?? ''
    })
    expect(String(content).length).toBeGreaterThan(0)

    // 5. 可见性断言（曾踩坑：model 有内容但编辑器渲染进登出前 detached 的旧 DOM，
    //    可见区域空白而 model/断言均正常）。直接断言 view-lines 渲染出文本。
    await page.waitForTimeout(1000)
    const visibleTextLen = await page.evaluate(() => {
      const lines = document.querySelectorAll('.monaco-editor .view-lines .view-line')
      let text = ''
      lines.forEach((l) => { text += (l.textContent || '') })
      return text.replace(/\s/g, '').length
    })
    expect(visibleTextLen).toBeGreaterThan(0)
  })
})
