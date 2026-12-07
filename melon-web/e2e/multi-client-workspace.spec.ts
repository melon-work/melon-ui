/**
 * 多客户端工作区（per-rootPath 多实例）e2e - 真实后端专用。
 *
 * 前置：melon-sys 已以 WS 模式运行于 127.0.0.1:9001，前端 dev server 5173 且 VITE_USE_MOCK=false。
 * 覆盖设计 未公开的设计文档 §10：
 *   TC-MC-01 不同项目互不顶替（旧实现 B 开新项目会 teardown A 的 watcher）
 *   TC-MC-02 同一项目共享 watcher、双方均收 fsWatchEvent
 *   TC-MC-03 一方 close 后（refcount 未归零）另一方 watcher 仍存活
 *
 * 双账号说明：连接层 routing_id=username，同账号双连接会互相顶替（ClientManager 实例闸门），
 * 多客户端用例必须用两个不同账号。第二个账号 tester2 由 beforeAll 经裸 RPC 创建。
 */
import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test'
import * as fs from 'fs'
import * as path from 'path'
import WebSocket from 'ws'
import { deriveHex } from './helpers/kdf'
import { ensureAccounts } from './helpers/test-accounts'

const BACKEND_WS = 'ws://127.0.0.1:9001'
// melon-sys 根（由本规格文件位置推导）
const MELON_SYS_ROOT = path.resolve(__dirname, '../../../melon-sys')
/** 专用测试账号：绝不用 admin 跑 e2e——admin 常是用户真实打开页面的账号，
 *  同名 routing_id 连接会互相顶替，把用户页面拖入断连重载风暴（实测教训）。 */
const USER_A = 'tester1'
const PASS_A = 'admin123'
const USER_B = 'tester2'
const PASS_B = 'admin123'

// ── Node 侧裸 RPC 客户端（Content-Length 分帧 + JSON-RPC，与前端 client.ts 同构）──

class RawRpc {
  private ws!: WebSocket
  private buf: Buffer = Buffer.alloc(0)
  private pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  private nextId = 1

  async connect(url: string): Promise<void> {
    this.ws = new WebSocket(url)
    await new Promise<void>((resolve, reject) => {
      this.ws.once('open', () => resolve())
      this.ws.once('error', (e) => reject(e))
    })
    this.ws.on('message', (data: Buffer) => this.onData(data))
  }

  private onData(data: Buffer): void {
    this.buf = Buffer.concat([this.buf, data])
    while (true) {
      const idx = this.buf.indexOf('\r\n\r\n')
      if (idx === -1) return
      const header = this.buf.slice(0, idx).toString('utf-8')
      const m = /Content-Length: (\d+)/.exec(header)
      if (!m) {
        this.buf = this.buf.slice(idx + 4)
        continue
      }
      const len = parseInt(m[1], 10)
      if (this.buf.length < idx + 4 + len) return
      const body = this.buf.slice(idx + 4, idx + 4 + len)
      this.buf = this.buf.slice(idx + 4 + len)
      try {
        const msg = JSON.parse(body.toString('utf-8'))
        if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
          const p = this.pending.get(String(msg.id))
          if (p) {
            this.pending.delete(String(msg.id))
            if (msg.error) p.reject(new Error(`${msg.error.code}: ${msg.error.message}`))
            else p.resolve(msg.result)
          }
        }
      } catch {
        // 非 JSON/通知帧，忽略
      }
    }
  }

  call(method: string, params: any, target?: string): Promise<any> {
    const id = String(this.nextId++)
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id, method, params }), 'utf-8')
      let header = `Content-Length: ${body.length}\r\n`
      if (target) header += `Target: ${target}\r\n`
      header += '\r\n'
      this.ws.send(Buffer.concat([Buffer.from(header, 'utf-8'), body]))
    })
  }

  close(): void {
    this.ws.close()
  }
}

// ── UI 辅助（与 09-workspace-lifecycle.spec.ts 同构）──

async function login(page: Page, username: string, password: string) {
  await page.goto('/')
  await page.waitForSelector('.login-form', { timeout: 10000 })
  // Mock 模式守卫：本套件只对真实后端有意义
  await expect(page.locator('.mock-hint')).toHaveCount(0)
  await page.fill('input[placeholder="请输入用户名"]', username)
  await page.fill('input[type="password"]', password)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
}

async function openProject(page: Page, relativePath: string) {
  const projectPath = path.isAbsolute(relativePath)
    ? relativePath
    : path.join(MELON_SYS_ROOT, relativePath)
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

async function closeProjectViaMenu(page: Page) {
  await page.evaluate(() => {
    const event = new KeyboardEvent('keydown', { ctrlKey: true, shiftKey: true, key: 'W', bubbles: true })
    window.dispatchEvent(event)
  })
  await page.waitForTimeout(2000)
}

/** 在 melon-sys 根目录创建临时文件（外部变更源），返回文件名 */
function touchExternalFile(name: string): string {
  const p = path.join(MELON_SYS_ROOT, name)
  fs.writeFileSync(p, `multi-client e2e ${name}\n`)
  return name
}

function removeExternalFile(name: string) {
  try {
    fs.unlinkSync(path.join(MELON_SYS_ROOT, name))
  } catch {}
}

async function expectTreeHas(page: Page, text: string) {
  const item = page.locator('.tree-content .tree-item').filter({ hasText: text }).first()
  await expect(item).toBeVisible({ timeout: 10000 })
}

// ── 套件 ──

let browser: Awaited<ReturnType<typeof chromium['launch']>>

test.describe('multi-client-workspace: 多客户端工作区 per-rootPath 多实例', () => {
  test.beforeAll(async () => {
    // 账号池经共享 helper 幂等供给（tester1..8 全量就绪；本 spec 历史自举只探
    // tester1——池半建状态下 tester2 缺号导致登录死循环，权限体系 PR-2 迁移时收口）
    await ensureAccounts()
    browser = await chromium.launch()
  })

  test.afterAll(async () => {
    await browser?.close()
  })

  /** 两个独立 context = 两个独立客户端（不同账号 -> 不同 routing_id） */
  async function newClient(username: string, password: string): Promise<{ context: BrowserContext; page: Page }> {
    const context = await browser.newContext()
    const page = await context.newPage()
    await login(page, username, password)
    return { context, page }
  }

  test('TC-MC-01: A/B 开不同项目互不顶替，A 的 watcher 存活', async () => {
    const a = await newClient(USER_A, PASS_A)
    const b = await newClient(USER_B, PASS_B)
    try {
      // A 打开 melon-sys 根目录
      await openProject(a.page, '.')
      await expectTreeHas(a.page, 'Cargo.toml')

      // B 打开 config 子目录（旧单例实现：B 的 open 会 teardown A 的 watcher）
      await openProject(b.page, 'config')
      await expectTreeHas(b.page, 'melon-sys.toml')

      // A 的树仍在且其 watcher 存活：根目录外部新建文件 -> A 树出现，B 树不出现
      const marker = touchExternalFile('mc-e2e-diff-projects.txt')
      await expectTreeHas(a.page, marker)
      const bTree = b.page.locator('.tree-content .tree-item').filter({ hasText: marker })
      await expect(bTree).toHaveCount(0)
      removeExternalFile(marker)
    } finally {
      await a.context.close()
      await b.context.close()
    }
  })

  test('TC-MC-02: A/B 开同一项目，双方均收到文件变动（共享 watcher）', async () => {
    const a = await newClient(USER_A, PASS_A)
    const b = await newClient(USER_B, PASS_B)
    try {
      await openProject(a.page, '.')
      await openProject(b.page, '.')
      await expectTreeHas(a.page, 'Cargo.toml')
      await expectTreeHas(b.page, 'Cargo.toml')

      // 外部新建文件：两端的树都应出现（fsWatchEvent 定向投递给该 rootPath 全部订阅者）
      const marker = touchExternalFile('mc-e2e-same-project.txt')
      await expectTreeHas(a.page, marker)
      await expectTreeHas(b.page, marker)
      removeExternalFile(marker)
    } finally {
      await a.context.close()
      await b.context.close()
    }
  })

  test('TC-MC-03: B close 后（refcount 未归零）A 的 watcher 仍存活；A close 后 teardown', async () => {
    const a = await newClient(USER_A, PASS_A)
    const b = await newClient(USER_B, PASS_B)
    try {
      await openProject(a.page, '.')
      await openProject(b.page, '.')
      await expectTreeHas(a.page, 'Cargo.toml')

      // B 关闭工作区：refcount 2->1，不 teardown
      await closeProjectViaMenu(b.page)
      await expect(b.page.locator('.empty-state:has-text("没有打开的项目")')).toBeVisible({ timeout: 10000 })

      // A 仍能收到文件变动
      const marker = touchExternalFile('mc-e2e-after-b-close.txt')
      await expectTreeHas(a.page, marker)
      removeExternalFile(marker)

      // A 也关闭：refcount 1->0，teardown（此后 watcher 释放，行为由后端日志确认；
      // UI 侧仅验证 A 回到空状态）
      await closeProjectViaMenu(a.page)
      await expect(a.page.locator('.empty-state:has-text("没有打开的项目")')).toBeVisible({ timeout: 10000 })
    } finally {
      await a.context.close()
      await b.context.close()
    }
  })
})
