/**
 * e2e 专用测试账号（方案 b：spec 级稳定账号分配，替代 admin/admin）。
 *
 * 背景（e2e-mode-pitfalls 记忆 + 实测复现）：连接层 routing_id=username，
 * 同账号多连接互相顶替（ClientManager 单 endpoint/routing_id）。多个 spec 文件
 * 并行运行时若共用 admin 登录，后连页面会偷走先连页面的 RPC 响应（对话框
 * 永不关闭、文件列表不加载），且会干扰用户真实打开的 admin 页面。
 *
 * 机制：
 * - 账号池 tester1..tester8（admin123），由 ensureAccounts() 经裸 RPC 探测，
 *   不存在时经 admin 一次性引导创建（users.json 持久化，此后不再触碰 admin）。
 * - getSpecAccount(specFile) 按 spec 文件名稳定 hash 分配池中账号：
 *   同一 spec 文件内（串行执行）必得同一账号；不同 spec 文件大概率不同账号。
 *   本地并行 worker ≤3 << 池大小 8，并行冲突可忽略；即便两个 spec 偶然同账号，
 *   实例闸门保证顶替仅重连不误杀。
 * - Mock 模式：src/mock/auth.ts 同步注册 tester1..8，ensureAccounts() 连不上
 *   后端（mock-only 运行）时静默跳过，不阻塞。
 */
import WebSocket from 'ws'
import { deriveHex } from './kdf'

const BACKEND_WS = 'ws://127.0.0.1:9001'

/** 账号池：数量须明显大于并行 worker 数（本地 4 核默认 ~3 workers） */
export const TEST_ACCOUNTS = [
  'tester1', 'tester2', 'tester3', 'tester4',
  'tester5', 'tester6', 'tester7', 'tester8',
] as const
export const TEST_PASSWORD = 'admin123'

/**
 * 按 spec 文件名稳定分配账号。
 * @param specFile 传 import.meta.url 或 __filename 均可（只取文件名参与 hash）
 */
export function getSpecAccount(specFile: string): string {
  const name = specFile.replace(/\\/g, '/').split('/').pop() || 'tester1'
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  }
  return TEST_ACCOUNTS[hash % TEST_ACCOUNTS.length]
}

/** 最小裸 RPC 探测：prepare+派生+authorize 成功返回 true，失败/超时返回 false */
function probeUser(username: string, password: string): Promise<boolean> {
  return new Promise((resolve) => {
    let ws: WebSocket
    try {
      ws = new WebSocket(BACKEND_WS)
    } catch {
      resolve(false)
      return
    }
    const done = (ok: boolean) => {
      try { ws.close() } catch {}
      resolve(ok)
    }
    ws.once('error', () => resolve(false))
    ws.on('message', (data: Buffer) => {
      const text = data.toString('utf-8')
      // 阶段 13 新协议：先 client/prepare（id:1）取实例 salt，派生后再 authorize（id:2）
      if (text.includes('"id":1')) {
        try {
          const idx = text.indexOf('\r\n\r\n')
          const body = JSON.parse(text.slice(idx + 4))
          const salt = body?.result?.salt
          if (typeof salt !== 'string' || !salt) { done(false); return }
          const auth = Buffer.from(JSON.stringify({
            jsonrpc: '2.0', id: 2,
            method: 'client/authorize',
            params: {
              username, secret: deriveHex(password, salt), name: username,
              category: ['user'],
            },
          }), 'utf-8')
          ws.send(Buffer.concat([Buffer.from(`Content-Length: ${auth.length}\r\n\r\n`, 'utf-8'), auth]))
        } catch {
          done(false)
        }
      } else if (text.includes('"id":2')) {
        done(text.includes('"result"'))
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
    setTimeout(() => done(false), 5000)
  })
}

/** 裸 RPC 调用（引导创建账号用） */
function rawCall(ws: WebSocket, state: { id: number }, method: string, params: any): Promise<any> {
  return new Promise((resolve, reject) => {
    const id = state.id++
    const onMessage = (data: Buffer) => {
      const text = data.toString('utf-8')
      if (!text.includes(`"id":${id}`)) return
      try {
        const idx = text.indexOf('\r\n\r\n')
        const body = JSON.parse(text.slice(idx + 4))
        if (body.error) reject(new Error(`${body.error.code}: ${body.error.message}`))
        else resolve(body.result)
      } catch (e: any) {
        reject(e)
      }
      ws.off('message', onMessage)
    }
    ws.on('message', onMessage)
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id, method, params }), 'utf-8')
    // 阶段 13：client/prepare 与 client/authorize 均为握手帧（无 Target），其余走 Router。
    // 权限体系 PR-2：用户生命周期编排迁至 #core-auth（useradmin/*），#core-user 纯身份化
    const target =
      method === 'client/authorize' || method === 'client/prepare'
        ? ''
        : method.startsWith('useradmin/')
          ? 'Target: #core-auth\r\n'
          : 'Target: #core-user\r\n'
    ws.send(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n${target}\r\n`, 'utf-8'), body]))
    setTimeout(() => reject(new Error('timeout')), 5000)
  })
}

let ensured = false

/**
 * 确保账号池在真实后端就绪（探测 + 必要时 admin 一次性引导创建）。
 * Mock 模式 / 后端不可达时静默跳过（mock 层已注册 tester 账号）。
 * 在 spec 的 beforeAll 或 login 里 await 一次即可。
 */
export async function ensureAccounts(): Promise<void> {
  if (ensured) return

  // 逐账号并行探测（池可能半建：历史 bootstrap 中途失败/数据目录重置后只存在
  // 部分账号——只探 tester1 会在半建池上误判就绪，权限体系 PR-2 联调实测踩中），
  // 只补缺失的
  const probes = await Promise.all(TEST_ACCOUNTS.map((u) => probeUser(u, TEST_PASSWORD)))
  const missing = TEST_ACCOUNTS.filter((_, i) => !probes[i])
  if (missing.length === 0) {
    ensured = true
    return
  }

  // admin 引导创建（仅此一次触碰 admin；users.json 持久化后永不再来）
  const ws = new WebSocket(BACKEND_WS)
  try {
    await new Promise<void>((res, rej) => {
      ws.once('open', res)
      ws.once('error', rej)
      setTimeout(() => rej(new Error('backend unreachable')), 8000)
    })
  } catch {
    // 后端不可达 = Mock 模式运行，跳过（标记已确保，避免每次登录都白等连接超时）
    try { ws.close() } catch {}
    ensured = true
    return
  }

  try {
    // 阶段 13 新协议：prepare 取实例 salt → PBKDF2 派生 → authorize {secret}
    const state = { id: 1 }
    const adminSalt = (await rawCall(ws, state, 'client/prepare', { username: 'admin' })).salt
    await rawCall(ws, state, 'client/authorize', {
      username: 'admin', secret: deriveHex('admin', adminSalt), name: 'admin',
      category: ['user'],
    })
    for (const username of missing) {
      try {
        // 目标用户的 prepare 须走 #core-user user/prepare（认证后 RPC）——
        // 认证后再发无 Target 的 client/prepare 会被 Router 丢弃（targetless 帧不路由），
        // 只有 #core-user user/prepare 与 Target:#host 的 client/prepare 可达；
        // password 要求派生值（先按目标用户名 prepare 取 salt）
        const salt = (await rawCall(ws, state, 'user/prepare', { username })).salt
        await rawCall(ws, state, 'useradmin/createUser', { username, password: deriveHex(TEST_PASSWORD, salt), scope: ['*'] })
      } catch (e: any) {
        if (!/already exists/i.test(String(e?.message))) throw e
      }
    }
    ensured = true
  } catch (e) {
    // 引导失败（如 admin 密码已改/后端刚启动未就绪）：不标记 ensured，
    // 下次 ensureAccounts 重试；登录步骤会给出明确失败
    console.warn(`[test-accounts] bootstrap failed (will retry): ${e}`)
  } finally {
    try { ws.close() } catch {}
  }
}
