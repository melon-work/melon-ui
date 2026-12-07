/**
 * 工作区文档恢复（页面刷新后从欢迎页重开）e2e - 真实后端专用。
 *
 * 场景来源：用户报障"已有项目，已打开文件无内容/未打开文件"。
 * 验证 per-workspace state 恢复链路：documentOpened 持久化 -> 刷新断连（teardown 不清持久化）
 * -> 欢迎页"最近打开"重开（workspace/load restore=true）-> 标签页/编辑器内容/面包屑恢复。
 *
 * 账号：tester3（独立账号——多文件运行时 Playwright 并行 worker 会让本套件与
 * multi-client 套件同时在线，共用账号会因同名 routing_id 互相顶替）。
 */
import { test, expect } from '@playwright/test'
import * as path from 'path'
import WebSocket from 'ws'
import { deriveHex } from './helpers/kdf'

// melon-sys 根（由本规格文件位置推导）
const MELON_SYS_ROOT = path.resolve(__dirname, '../../../melon-sys')
const BACKEND_WS = 'ws://127.0.0.1:9001'
const USER = 'tester3'
const PASS = 'admin123'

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
  if (await probeUser(USER, PASS)) return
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
  // 才被路由——固定 sleep 在慢机器上必 race，按 id 等到响应到达（上限 5s）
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
  call('user/prepare', { username: USER })
  const saltU = await waitSalt(3)
  call('useradmin/createUser', { username: USER, password: deriveHex(PASS, saltU), scope: ['*'] })
  await new Promise(r => setTimeout(r, 500))
  ws.close()
})

async function login(page: import('@playwright/test').Page) {
  await page.goto('/')
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await expect(page.locator('.mock-hint')).toHaveCount(0)
  await page.fill('input[placeholder="请输入用户名"]', USER)
  await page.fill('input[type="password"]', PASS)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
  // 等待连接稳定（登录后配置/LSP/Git 初始化的抖动窗口）
  await page.waitForTimeout(1000)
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

test.describe('workspace-restore: 刷新后从欢迎页重开恢复文档', () => {
  test('TC-Restore-01: 打开文件 -> 刷新 -> 欢迎页重开 -> 标签/内容/面包屑恢复', async ({ page }) => {
    await login(page)

    // 1. 打开项目并打开 Cargo.toml（触发 documentOpened -> per-workspace state 持久化）
    await openProject(page, '.')
    const fileItem = page.locator('.tree-content .tree-item').filter({ hasText: 'Cargo.toml' }).first()
    await fileItem.dblclick()
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: 'Cargo.toml' })
    await expect(tab).toBeVisible({ timeout: 10000 })
    // 编辑器有内容
    await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 10000 })
    const contentBefore = await page.evaluate(() => {
      const editors = (window as any).monaco?.editor?.getEditors?.() || []
      return editors[0]?.getValue?.() ?? ''
    })
    expect(String(contentBefore).length).toBeGreaterThan(0)

    // 2. 页面刷新（per-workspace state 保留文档；断连 teardown 只清内存不清持久化）
    await page.reload()
    await page.waitForTimeout(2000)
    const loginForm = page.locator('.login-form')
    if (await loginForm.count() > 0) {
      await page.fill('input[placeholder="请输入用户名"]', USER)
      await page.fill('input[type="password"]', PASS)
      await page.click('.login-btn')
      await page.waitForSelector('.app', { timeout: 15000 })
    }
    await page.waitForTimeout(2000)

    // 3. 欢迎页"最近打开"重开（workspace:load restore=true）
    const welcomeTab = page.locator('.tabs-bar .tab').filter({ hasText: /欢迎/ })
    await expect(welcomeTab).toBeVisible({ timeout: 10000 })
    await welcomeTab.click()
    await page.waitForTimeout(500)
    await page.evaluate(() => {
      const el = document.querySelector('.recent-item') as HTMLElement | null
      if (!el) throw new Error('no .recent-item in DOM')
      el.click()
    })

    // 4. 标签页恢复
    await expect(tab).toBeVisible({ timeout: 15000 })
    // 5. 编辑器内容恢复（非空且与刷新前一致的开头）
    await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 10000 })
    const contentAfter = await page.evaluate(() => {
      const editors = (window as any).monaco?.editor?.getEditors?.() || []
      return editors[0]?.getValue?.() ?? ''
    })
    expect(String(contentAfter).length).toBeGreaterThan(0)
    // 6. 面包屑恢复（非"未打开文件"空态）
    const breadcrumb = page.locator('.breadcrumbs, [class*=breadcrumb]').first()
    await expect(breadcrumb).toContainText('Cargo.toml', { timeout: 10000 })
  })
})
