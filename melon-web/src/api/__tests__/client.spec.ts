// 未公开的设计文档 §4：client.ts 改造单测。
// 覆盖：登录方法拆分（mock 分支 secret/token 透传 + token 消费）、-32003 清 salt 缓存、
// registerLocal 桌面桥路径、connect(url) 目标覆盖守卫、setUrl、断线重连 token re-authorize、
// 重连 re-auth 失败（-32111）落登录页、被顶替（close 4001）不重连不清 token、
// logout 调 sessionRevokeSelf 并清落盘 token。
//
// 真实路径用最小 FakeWebSocket 桩（jsdom 无 WebSocket 实现）按 LSP 帧协议回帧。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  /** mock 模式开关（client.ts 经 '@/mock/index' 读取） */
  mockEnabled: false,
  mockCall: vi.fn(),
}))

vi.mock('@/mock/index', () => ({
  isMockEnabled: () => h.mockEnabled,
  mockCall: h.mockCall,
  initMockNotificationBridge: vi.fn(),
}))

vi.mock('@/api/passwordKdf', () => ({
  // 派生本身在 passwordKdf.spec 用 golden vector 锁定，此处隔离为固定派生值
  prepareAndDerive: vi.fn(async (username: string, _password: string) => `secret-${username}`),
}))

import { rpcClient, authState, resolveWsCandidates, WEB_CLIENT_REQUIRES } from '@/api/client'
import { PROTOCOL_VERSION } from '@/version'
import { getActiveId, getToken, setToken } from '@/api/profiles'

/** 最小 WebSocket 桩：实例登记 + 帧收发 + 握手/服务端关闭模拟 */
class FakeWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static instances: FakeWebSocket[] = []
  /** true 时新实例在处理器挂好后立即自动 onerror（模拟端口拒绝的快速失败） */
  static autoError = false
  readyState = 0
  onopen: (() => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  sent: Uint8Array[] = []
  constructor(public url: string) {
    FakeWebSocket.instances.push(this)
    // 微任务延迟：client 在构造后同步挂好 onerror 才触发
    if (FakeWebSocket.autoError) queueMicrotask(() => this.onerror?.(new Event('error')))
  }
  send(data: unknown) {
    this.sent.push(data as Uint8Array)
  }
  close() {
    this.readyState = 3
  }
  /** 测试辅助：模拟握手完成 */
  simulateOpen() {
    this.readyState = 1
    this.onopen?.()
  }
  /** 测试辅助：模拟服务端关闭（code 1006=普通断线 / 4001=被顶替） */
  simulateServerClose(code: number) {
    this.readyState = 3
    this.onclose?.({ code })
  }
}

const encoder = new TextEncoder()

function lastWs(): FakeWebSocket {
  return FakeWebSocket.instances[FakeWebSocket.instances.length - 1]
}

/** 解析 client 发出的帧（Content-Length 头 + 可选 Target/Route-Id 头 + \r\n\r\n + JSON 体） */
function parseFrame(bytes: Uint8Array): { id: string; method: string; params: any; target: string | null; routeId: string | null } {
  const text = new TextDecoder().decode(bytes)
  const targetMatch = text.match(/\r\nTarget: ([^\r\n]+)\r\n/)
  const routeIdMatch = text.match(/\r\nRoute-Id: ([^\r\n]+)\r\n/)
  const body = text.slice(text.indexOf('\r\n\r\n') + 4)
  return {
    ...JSON.parse(body),
    target: targetMatch ? targetMatch[1] : null,
    routeId: routeIdMatch ? routeIdMatch[1] : null,
  }
}

/**
 * 构造 LSP 帧文本（Content-Length 头 + 可选 Route-Id + \r\n\r\n + JSON 体）。
 * 以 string 形态喂给 onmessage：client 的 onmessage 显式支持 string 帧（文本帧兼容），
 * 且 jsdom 环境下 ArrayBuffer 跨 realm 会导致 `instanceof ArrayBuffer` 判定失败。
 */
function frameText(body: string, routeId?: string): string {
  const routeHeader = routeId ? `Route-Id: ${routeId}\r\n` : ''
  return `Content-Length: ${encoder.encode(body).length}\r\n${routeHeader}\r\n${body}`
}

/** 模拟后端按帧回成功响应；数字 id 仅用于旧 Router 兼容向量。 */
function respond(ws: FakeWebSocket, id: string | number, result: unknown) {
  ws.onmessage?.({ data: frameText(JSON.stringify({ jsonrpc: '2.0', id, result })) })
}

/** 模拟后端按帧回错误响应（JSON-RPC error 形状） */
function respondError(ws: FakeWebSocket, id: string | number, code: number, message: string) {
  ws.onmessage?.({ data: frameText(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })) })
}

/** 连接并完成握手 */
async function openConnection(url?: string): Promise<FakeWebSocket> {
  const p = rpcClient.connect(url)
  const ws = lastWs()
  ws.simulateOpen()
  await p
  return ws
}

/** 在已打开的连接上完成一次 token 登录 */
async function loginTokenOn(ws: FakeWebSocket, username: string, token: string): Promise<void> {
  const login = rpcClient.loginWithToken(username, token)
  const frame = parseFrame(ws.sent[ws.sent.length - 1])
  expect(frame.method).toBe('client/authorize')
  respond(ws, frame.id, { routingId: username, services: { http: 'mock://hosted' }, token })
  await login
}

/** 刷新微任务链（响应派发/异常传播均为 microtask 级） */
async function flush(times = 8) {
  for (let i = 0; i < times; i++) await Promise.resolve()
}

describe('client 登录方法拆分（mock 分支，§9 透传）', () => {
  beforeEach(() => {
    h.mockEnabled = true
    h.mockCall.mockReset()
    rpcClient.disconnect()
    rpcClient.clearSaltCache()
    authState.lastError = undefined
    localStorage.clear()
    delete (window as any).melon
  })

  afterEach(() => {
    delete (window as any).melon
  })

  it('loginWithPassword：派生 → authorize {secret}（无 password 字段）→ 消费 token 与状态', async () => {
    await rpcClient.connect() // mock 模拟连接
    h.mockCall.mockResolvedValueOnce({
      routingId: 'admin',
      services: { http: 'mock://hosted' },
      token: 'mock-token-x',
    })
    const result = await rpcClient.loginWithPassword('admin', 'pw123')
    expect(h.mockCall).toHaveBeenCalledWith(
      'client/authorize',
      expect.objectContaining({ username: 'admin', secret: 'secret-admin' }),
    )
    const params = h.mockCall.mock.calls[0][1]
    expect(params.password).toBeUndefined()
    // 既有自我声明字段保留（8c 形态，name 保留）。version 是构建注入的版本号，
    // protocolVersion 随握手自报（未公开的设计文档 §5.2）
    expect(params).toMatchObject({
      name: 'admin',
      version: expect.any(String),
      protocolVersion: PROTOCOL_VERSION,
      category: ['user'],
      attributes: {},
      provides: { requests: [], notifications: [] },
      requires: WEB_CLIENT_REQUIRES,
    })
    // 响应 token 由返回值携带（落盘与否由调用方决定）
    expect(result.token).toBe('mock-token-x')
    expect(authState.isAuthenticated).toBe(true)
    expect(authState.isReady).toBe(true)
    expect(rpcClient.target).toBe('admin')
  })

  it('loginWithToken：authorize {token} 形态透传（无 secret/password）', async () => {
    await rpcClient.connect()
    h.mockCall.mockResolvedValueOnce({ routingId: 'admin', token: 'tok-2' })
    await rpcClient.loginWithToken('admin', 'tok-1')
    expect(h.mockCall).toHaveBeenCalledWith(
      'client/authorize',
      expect.objectContaining({ username: 'admin', token: 'tok-1' }),
    )
    const params = h.mockCall.mock.calls[0][1]
    expect(params.secret).toBeUndefined()
    expect(params.password).toBeUndefined()
  })

  it('authorize 失败 -32003：清空 salt 缓存（防 instance_secret 重置后复用旧 salt）', async () => {
    await rpcClient.connect()
    rpcClient.cacheSalt('admin', 'aabbcc')
    expect(rpcClient.getCachedSalt('admin')).toBe('aabbcc')
    const err: any = Object.assign(new Error('auth failed'), { code: -32003 })
    h.mockCall.mockRejectedValueOnce(err)
    await expect(rpcClient.loginWithToken('admin', 't')).rejects.toMatchObject({ code: -32003 })
    expect(rpcClient.getCachedSalt('admin')).toBeUndefined()
  })

  it('registerLocal：skipAuth 桌面桥直接置位（不发 authorize，旧 register 语义）', async () => {
    ;(window as any).melon = { skipAuth: true, httpBase: 'http://127.0.0.1:9100' }
    const result = await rpcClient.registerLocal('本地')
    expect(result.routingId).toBe('本地')
    expect(rpcClient.target).toBe('本地')
    expect(rpcClient.httpBaseUrl).toBe('http://127.0.0.1:9100')
    expect(authState.isAuthenticated).toBe(true)
    expect(h.mockCall).not.toHaveBeenCalled()
  })

  it('registerLocal 在非 skipAuth 环境拒绝', async () => {
    await expect(rpcClient.registerLocal()).rejects.toThrow('skipAuth')
  })
})

describe('client 真实路径（FakeWebSocket + LSP 帧）', () => {
  beforeEach(() => {
    vi.stubGlobal('WebSocket', FakeWebSocket)
    FakeWebSocket.instances = []
    FakeWebSocket.autoError = false
    h.mockEnabled = false
    h.mockCall.mockReset()
    // .env 的 VITE_WS_URL 会使候选链多一候选、拉长超时类用例时序；默认置空恢复
    // 单候选（同源 /ws）行为，D3 候选链用例按需覆盖（vi.stubEnv 可覆盖）
    vi.stubEnv('VITE_WS_URL', '')
    rpcClient.disconnect()
    rpcClient.clearSaltCache()
    // 复位显式目标/sticky（单例跨用例残留：上一用例 connect(url) 的显式目标
    // 不应影响本用例的候选链行为）
    rpcClient.resetTarget()
    authState.lastError = undefined
    localStorage.clear()
    delete (window as any).melon
  })

  afterEach(() => {
    rpcClient.disconnect()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.useRealTimers()
    delete (window as any).melon
  })

  it('connect(url)：未认证时一次性目标覆盖；已认证时拒绝（切换须走 setActive + reload）', async () => {
    const ws = await openConnection('ws://remote-a:9001')
    expect(ws.url).toBe('ws://remote-a:9001')
    await loginTokenOn(ws, 'admin', 'tok-1')
    expect(authState.isAuthenticated).toBe(true)
    // 已认证：拒绝带 url 的 connect（守卫，§4）
    await expect(rpcClient.connect('ws://remote-b:9001')).rejects.toThrow(/已认证/)
    // 未带 url 的 connect 在已连接时幂等返回，不换目标
    await rpcClient.connect()
    expect(FakeWebSocket.instances.length).toBe(1)
  })

  it('setUrl：连接中拒绝；断开后设置并清 salt 缓存，后续 connect 生效', async () => {
    await openConnection()
    rpcClient.cacheSalt('admin', 'aabb')
    expect(() => rpcClient.setUrl('ws://x:9002')).toThrow(/断开/)
    rpcClient.disconnect()
    rpcClient.setUrl('ws://x:9002')
    // salt 缓存随目标清空（实例隔离）
    expect(rpcClient.getCachedSalt('admin')).toBeUndefined()
    const ws2 = await openConnection()
    expect(ws2.url).toBe('ws://x:9002')
  })

  it('断线重连：savedAuth token 自动 re-authorize（authorize 携带 token 而非密码/派生值）', async () => {
    vi.useFakeTimers()
    const ws1 = await openConnection()
    await loginTokenOn(ws1, 'admin', 'tok-1')

    ws1.simulateServerClose(1006) // 普通断线 → 自动重连
    await vi.advanceTimersByTimeAsync(1100) // 退避 1s
    const ws2 = lastWs()
    expect(ws2).not.toBe(ws1)
    ws2.simulateOpen()
    await flush()

    const frame2 = parseFrame(ws2.sent[ws2.sent.length - 1])
    expect(frame2.method).toBe('client/authorize')
    expect(frame2.params).toMatchObject({ username: 'admin', token: 'tok-1' })
    expect(frame2.params.password).toBeUndefined()
    expect(frame2.params.secret).toBeUndefined()
    respond(ws2, frame2.id, { routingId: 'admin', token: 'tok-1' })
    await flush()
    expect(authState.isReady).toBe(true)
    expect(authState.isAuthenticated).toBe(true)
  })

  it('重连 re-authorize 失败（-32111）：回未认证态并置「登录已过期」（UI 消费落登录页）', async () => {
    vi.useFakeTimers()
    const ws1 = await openConnection()
    await loginTokenOn(ws1, 'admin', 'tok-1')
    ws1.simulateServerClose(1006)
    await vi.advanceTimersByTimeAsync(1100)
    const ws2 = lastWs()
    ws2.simulateOpen()
    await flush()
    const frame2 = parseFrame(ws2.sent[ws2.sent.length - 1])
    respondError(ws2, frame2.id, -32111, 'token invalid')
    await flush()
    expect(authState.isAuthenticated).toBe(false)
    expect(authState.lastError).toContain('登录已过期')
  })

  it('桌面 skipAuth 桥断线重连：重放本地注册恢复认证态，不落登录页（隔夜睡眠唤醒回归）', async () => {
    vi.useFakeTimers()
    ;(window as any).melon = { skipAuth: true, httpBase: 'http://127.0.0.1:9100' }
    const ws1 = await openConnection()
    await rpcClient.registerLocal('本地')
    expect(authState.isAuthenticated).toBe(true)

    // 隔夜睡眠唤醒的等价路径：心跳超时判死/服务端断开 → 自动重连（桥健在，一次成功）
    ws1.simulateServerClose(1006)
    await vi.advanceTimersByTimeAsync(1100)
    const ws2 = lastWs()
    expect(ws2).not.toBe(ws1)
    ws2.simulateOpen()
    await flush()

    // 修复前：savedAuth=null + isAuthenticated=true 命中「已认证无凭据」最后防线
    // → 落登录页且 stdio 通道无账号体系可登录，用户无法自救
    expect(authState.isAuthenticated).toBe(true)
    expect(authState.isReady).toBe(true)
    expect(authState.lastError ?? '').not.toContain('登录状态已失效')
    // 不发 token re-authorize（registerLocal 从不发 authorize）
    const authFrames = ws2.sent.map(parseFrame).filter(f => f.method === 'client/authorize')
    expect(authFrames).toHaveLength(0)
  })

  it('桥模式标志生命周期：disconnect → setUrl 换显式目标后，重连/连接不误重放本地注册', async () => {
    vi.useFakeTimers()
    ;(window as any).melon = { skipAuth: true }
    await openConnection()
    await rpcClient.registerLocal('本地')
    // 登录页连远程实例的时序：未认证态 connect(url) 内部 disconnect → setUrl
    // （localBridge 须随之清零，否则 remote 连接被误标记为本地桥）
    rpcClient.disconnect()
    rpcClient.setUrl('ws://remote-a:9001')
    delete (window as any).melon // 登录页语义：不再处于桌面桥注入环境

    const ws2 = await openConnection()
    // onopen 不重放本地注册：保持未认证，等用户真实 login
    // （rpcClient.target 保留 '本地' 是 disconnect 既有语义——身份残留无害，此处不断言）
    expect(authState.isAuthenticated).toBe(false)
    expect(authState.isReady).toBe(false)
    const authFrames = ws2.sent.map(parseFrame).filter(f => f.method === 'client/authorize')
    expect(authFrames).toHaveLength(0)
  })

  it('未认证且无凭据断线：不调度重连（防「连上→30s 被踢→重连」无限裸奔循环）', async () => {
    vi.useFakeTimers()
    const ws1 = await openConnection() // 仅连接未登录（登录页/静默登录失败后的形态）
    expect(authState.isAuthenticated).toBe(false)
    ws1.simulateServerClose(1006)
    // 无 savedAuth 且未认证：不排重连定时器——否则无凭据连接等 30s 被服务端
    // auth timeout 踢出后陷入 31s 循环（2026-11-05 定论，与 melon-mobile 同构修复）
    await vi.advanceTimersByTimeAsync(35000)
    expect(FakeWebSocket.instances.length).toBe(1)
  })

  it('被顶替（close 4001，D9）：不自动重连、回未认证、不清 localStorage token', async () => {
    vi.useFakeTimers()
    const ws1 = await openConnection()
    await loginTokenOn(ws1, 'admin', 'tok-1')
    const activeId = getActiveId()!
    setToken(activeId, { username: 'admin', token: 'tok-1' })

    ws1.simulateServerClose(4001)
    expect(authState.isConnected).toBe(false)
    expect(authState.isAuthenticated).toBe(false)
    expect(authState.isReady).toBe(false)
    expect(authState.lastError).toBe('该账号已在其它设备登录')
    // 不自动重连：推进超过最大退避时长（30s），无新连接产生
    await vi.advanceTimersByTimeAsync(35000)
    expect(FakeWebSocket.instances.length).toBe(1)
    // localStorage token 保留（主动刷新回来 = 用户主动顶替对方）
    expect(getToken(activeId)).toEqual({ username: 'admin', token: 'tok-1' })
  })

  it('logout：先吊销（user/sessionRevokeSelf {token}）再断开，清当前 profile 落盘 token', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-9')
    const activeId = getActiveId()!
    setToken(activeId, { username: 'admin', token: 'tok-9' })

    const p = rpcClient.logout()
    // 吊销帧在断开前发出（此时 ws 仍在）
    const frame = parseFrame(ws.sent[ws.sent.length - 1])
    expect(frame.method).toBe('user/sessionRevokeSelf')
    expect(frame.params).toEqual({ token: 'tok-9' })
    respond(ws, frame.id, { ok: true })
    await p

    expect(authState.isConnected).toBe(false)
    expect(authState.isAuthenticated).toBe(false)
    expect(getToken(activeId)).toBeNull()
  })

  it('logout：吊销失败不阻塞本地登出（本地凭据照清）', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-bad')
    const activeId = getActiveId()!
    setToken(activeId, { username: 'admin', token: 'tok-bad' })

    const p = rpcClient.logout()
    const frame = parseFrame(ws.sent[ws.sent.length - 1])
    expect(frame.method).toBe('user/sessionRevokeSelf')
    respondError(ws, frame.id, -32001, 'session not found')
    await p
    expect(authState.isConnected).toBe(false)
    expect(getToken(activeId)).toBeNull()
  })

  it('A5：call 与 callBinary 出站 JSON-RPC id 均为字符串', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-1')

    const normal = rpcClient.call('#core-fs', 'fs/stat', { path: 'a' })
    const normalFrame = parseFrame(ws.sent[ws.sent.length - 1])
    expect(normalFrame.id).toEqual(expect.any(String))
    expect(normalFrame.routeId).toBe(`web-${normalFrame.id}`)
    respond(ws, normalFrame.id, { size: 1 })
    await expect(normal).resolves.toEqual({ size: 1 })

    const binary = rpcClient.callBinary('#core-fs', 'fs/readChunk', { offset: 0, length: 0 })
    const binaryFrame = parseFrame(ws.sent[ws.sent.length - 1])
    expect(binaryFrame.id).toEqual(expect.any(String))
    expect(binaryFrame.id).not.toBe(normalFrame.id)
    expect(binaryFrame.routeId).toBe(`web-${binaryFrame.id}`)
    respond(ws, binaryFrame.id, { length: 0, eof: true })
    await expect(binary).resolves.toEqual({ result: { length: 0, eof: true }, binary: undefined })
  })

  it('A5：同一客户端连接重建后不重置或复用 JSON-RPC id', async () => {
    const ws1 = await openConnection()
    const first = rpcClient.call('#core-info', 'health/ping')
    const firstFrame = parseFrame(ws1.sent[ws1.sent.length - 1])
    respond(ws1, firstFrame.id, { ok: true })
    await first

    rpcClient.disconnect()
    const ws2 = await openConnection()
    const second = rpcClient.call('#core-info', 'health/ping')
    const secondFrame = parseFrame(ws2.sent[ws2.sent.length - 1])
    expect(secondFrame.id).toEqual(expect.any(String))
    expect(Number(secondFrame.id)).toBeGreaterThan(Number(firstFrame.id))
    respond(ws2, secondFrame.id, { ok: true })
    await second
  })

  it('D7：请求携带 raw，新 Router 的 id:null 框架错误按 Route-Id 关联', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-1')
    const p = rpcClient.call('#missing', 'fs/stat', { path: 'a' })
    const frame = parseFrame(ws.sent[ws.sent.length - 1])
    expect(frame.routeId).toBe(`web-${frame.id}`)

    const rejected = expect(p).rejects.toMatchObject({ code: -32001, message: 'Target not found' })
    ws.onmessage?.({
      data: frameText(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Target not found' } }),
        frame.routeId!,
      ),
    })
    await rejected
  })

  it('D7/A5：无 Route-Id 的旧 Router 数字 id 回包仍由兼容层关联', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-1')
    const p = rpcClient.call('#core-fs', 'fs/stat', { path: 'a' })
    const frame = parseFrame(ws.sent[ws.sent.length - 1])
    expect(frame.id).toEqual(expect.any(String))
    respond(ws, Number(frame.id), { size: 1 })
    await expect(p).resolves.toEqual({ size: 1 })
  })

  it('D7：携带未识别 raw 时不按 id 误关联，后续合法回包仍可收敛', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-1')
    const p = rpcClient.call('#core-fs', 'fs/stat', { path: 'a' })
    const frame = parseFrame(ws.sent[ws.sent.length - 1])
    ws.onmessage?.({
      data: frameText(JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: { size: 9 } }), 'web-other'),
    })
    respond(ws, frame.id, { size: 1 })
    await expect(p).resolves.toEqual({ size: 1 })
  })

  it('D7：raw 命中但 Response id 不匹配时收敛当前调用为本地 decode', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-1')
    const p = rpcClient.call('#core-fs', 'fs/stat', { path: 'a' })
    const frame = parseFrame(ws.sent[ws.sent.length - 1])
    const rejected = expect(p).rejects.toMatchObject({ code: -32700, message: `Response id mismatch: expected ${frame.id}` })
    ws.onmessage?.({
      data: frameText(JSON.stringify({ jsonrpc: '2.0', id: `${frame.id}-mismatch`, result: { size: 9 } }), frame.routeId!),
    })
    await rejected
  })

  it('authorize 自我声明：requires 为真实依赖的 RequiresDecl（target 主键）数组', async () => {
    const ws = await openConnection()
    const login = rpcClient.loginWithToken('admin', 'tok-1')
    const frame = parseFrame(ws.sent[ws.sent.length - 1])
    expect(frame.method).toBe('client/authorize')
    // 版本号是构建注入的版本号（形如 0.1.1281，数值随提交变化），协议版本随握手自报
    // （未公开的设计文档 §5.2、§6.1）
    expect(frame.params.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(frame.params.protocolVersion).toBe(PROTOCOL_VERSION)
    // 未公开的设计文档 §4.3/§4.6：requires = RequiresDecl[]（{target, methods?,
    // description?}），内容为客户端真实依赖（声明对账用，服务端不物化）
    expect(frame.params.requires).toEqual(WEB_CLIENT_REQUIRES)
    expect(frame.params.requires.length).toBeGreaterThan(0)
    for (const r of frame.params.requires) {
      expect(typeof r.target).toBe('string')
      expect(r.target.startsWith('#')).toBe(true)
    }
    respond(ws, frame.id, { routingId: 'admin', token: 'tok-1' })
    await login
  })

  it('心跳：登录后每 10s 发 health/ping（#core-info 信息面门面），有响应保持连接不重连', async () => {
    vi.useFakeTimers()
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-1')

    await vi.advanceTimersByTimeAsync(10000)
    const ping1 = parseFrame(ws.sent[ws.sent.length - 1])
    expect(ping1.method).toBe('health/ping')
    // 权限体系 §5.2：心跳 retarget 到 #core-info（普通用户 scope 不含 #host）
    expect(ping1.target).toBe('#core-info')
    respond(ws, ping1.id, { ok: true })

    await vi.advanceTimersByTimeAsync(10000)
    const ping2 = parseFrame(ws.sent[ws.sent.length - 1])
    expect(ping2.method).toBe('health/ping')
    expect(ping2.target).toBe('#core-info')
    expect(ping2.id).not.toBe(ping1.id)

    // 连接保持，未产生新 socket
    expect(authState.isConnected).toBe(true)
    expect(FakeWebSocket.instances.length).toBe(1)
  })

  it('心跳超时：判定半开连接死亡，主动断线并自动重连 re-authorize', async () => {
    vi.useFakeTimers()
    const ws1 = await openConnection()
    await loginTokenOn(ws1, 'admin', 'tok-1')

    // 心跳发出但无任何响应（模拟半开连接：onclose 不触发）
    await vi.advanceTimersByTimeAsync(10000)
    const ping = parseFrame(ws1.sent[ws1.sent.length - 1])
    expect(ping.method).toBe('health/ping')
    expect(ping.target).toBe('#core-info')

    // 30s 入站空闲阈值 + 5s 双确认窗：t=40s tick 超龄只发探活 ping 不立即判死
    // （10/20/30s tick 尚未越限，期间每拍继续发探测 ping——判死只看"有没有任何字节进来"）
    await vi.advanceTimersByTimeAsync(30000)
    expect(authState.isConnected).toBe(true) // 双确认窗口进行中
    const probe = parseFrame(ws1.sent[ws1.sent.length - 1])
    expect(probe.method).toBe('health/ping')
    // t=45s 确认回调：探活窗口内仍零入站（半开连接，pong 不回来）→ 真判死
    await vi.advanceTimersByTimeAsync(5000)
    expect(authState.isConnected).toBe(false)
    expect(authState.isAuthenticated).toBe(true) // 保留登录态静默重连

    await vi.advanceTimersByTimeAsync(1100) // 退避 1s 后重连
    const ws2 = lastWs()
    expect(ws2).not.toBe(ws1)
    ws2.simulateOpen()
    await flush()
    const auth = parseFrame(ws2.sent[ws2.sent.length - 1])
    expect(auth.method).toBe('client/authorize')
    expect(auth.params).toMatchObject({ username: 'admin', token: 'tok-1' })
    respond(ws2, auth.id, { routingId: 'admin', token: 'tok-1' })
    await flush()
    expect(authState.isReady).toBe(true)
  })

  it('大流量期间不误杀不发探测 ping（恢复风暴回归：业务帧本身就是活性证明）', async () => {
    vi.useFakeTimers()
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-1')
    const sentBefore = ws.sent.length

    // 模拟 8h 闲置后首波恢复风暴：每 5s 持续喂业务帧（通知/响应皆可），远超 30s 判死阈值。
    // 旧判据（单次 ping 8s 必须回包）下 ping 排在业务帧队尾必超窗误杀（2026-11-18 实测事故）
    for (let t = 0; t < 12; t++) {
      await vi.advanceTimersByTimeAsync(5000)
      ws.onmessage?.({ data: frameText(JSON.stringify({ jsonrpc: '2.0', method: 'workspace/changed', params: {} })) })
      await flush()
    }
    // 60s 持续流量：连接保持、无判死、无重连
    expect(authState.isConnected).toBe(true)
    expect(FakeWebSocket.instances.length).toBe(1)
    // 业务流量活跃期间不发探测 ping（有入站数据即活性证明，ping 只服务空闲期）
    const pings = ws.sent.slice(sentBefore).map(parseFrame).filter(f => f.method === 'health/ping')
    expect(pings).toHaveLength(0)

    // 流量停止后：30s 入站空闲 + 5s 双确认（探活无响应）才判死
    await vi.advanceTimersByTimeAsync(41000)
    await vi.advanceTimersByTimeAsync(5000)
    expect(authState.isConnected).toBe(false)
  })

  it('后台定时器节流恢复不误杀：超龄 tick 先探活，窗口内 pong 即免死（2026-11-18 桌面端事故回归）', async () => {
    vi.useFakeTimers()
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-1')
    expect(authState.isConnected).toBe(true)

    // 后台节流的事故形态（窗口后台化 → tick 停摆 → 任务静默零推送 → 恢复时首拍
    // idle 已超 30s 阈值）：等价路径 = 空闲推进至超龄拍。旧实现该拍直接判死
    //（实测 34.8s 误杀断连）；新实现只发探活 ping 进入 5s 双确认窗口
    await vi.advanceTimersByTimeAsync(40_000) // t=40s 拍超龄（30s 内各拍只发保活 ping）
    expect(authState.isConnected).toBe(true) // 双确认窗口进行中，未判死
    const probe = parseFrame(ws.sent[ws.sent.length - 1])
    expect(probe.method).toBe('health/ping')

    // 链路实际健康：pong 在窗口内回来（onmessage 事件不受定时器节流）
    respond(ws, probe.id, { ok: true })
    await flush()

    // t=45s 确认回调裁决：探活期间 lastReadAt 已刷新（快照不等）→ 免死，
    // 连接保持、无重连；t=50s 拍恢复正常保活节奏
    await vi.advanceTimersByTimeAsync(10_000)
    expect(authState.isConnected).toBe(true)
    expect(FakeWebSocket.instances.length).toBe(1)
  })

  it('token 重连响应未重签 token：凭据保留，再次断连仍能自动 re-authorize（2026-10-20 契约修正）', async () => {
    vi.useFakeTimers()
    const ws1 = await openConnection()
    // token 重连：响应 routingId 有效但无 token 字段（后端旧契约形态）
    const login = rpcClient.loginWithToken('admin', 'tok-1')
    const frame = parseFrame(ws1.sent[ws1.sent.length - 1])
    expect(frame.method).toBe('client/authorize')
    respond(ws1, frame.id, { routingId: 'admin' })
    await login
    expect(authState.isReady).toBe(true)

    // 断连 → 自动重连：onopen 必须仍以 tok-1 发出 re-authorize（凭据未被清空）
    ws1.simulateServerClose(1006)
    await vi.advanceTimersByTimeAsync(1100)
    const ws2 = lastWs()
    expect(ws2).not.toBe(ws1)
    ws2.simulateOpen()
    await flush()
    const auth = parseFrame(ws2.sent[ws2.sent.length - 1])
    expect(auth.method).toBe('client/authorize')
    expect(auth.params).toMatchObject({ username: 'admin', token: 'tok-1' })
    respond(ws2, auth.id, { routingId: 'admin' })
    await flush()
    expect(authState.isReady).toBe(true)
  })

  it('已认证但无重连凭据：重连 onopen 落登录页，不再裸奔死循环（2026-10-20 兜底）', async () => {
    vi.useFakeTimers()
    const ws1 = await openConnection()
    await loginTokenOn(ws1, 'admin', 'tok-1')
    expect(authState.isAuthenticated).toBe(true)

    // 人为构造「已认证但凭据丢失」现场（历史契约缺口的效果）
    ;(rpcClient as any).savedAuth = null

    ws1.simulateServerClose(1006)
    await vi.advanceTimersByTimeAsync(1100)
    const ws2 = lastWs()
    ws2.simulateOpen()
    await flush()

    // 不发任何帧（无 authorize、无心跳）；立即回未认证态并给出原因（而非等 30s 被服务端踢）
    expect(ws2.sent).toHaveLength(0)
    expect(authState.isAuthenticated).toBe(false)
    expect(authState.lastError).toBe('登录状态已失效，请重新登录')
  })

  it('连续重连失败达上限（6 次）：放弃重连、回未认证落登录页并提示原因', async () => {
    vi.useFakeTimers()
    const ws1 = await openConnection()
    await loginTokenOn(ws1, 'admin', 'tok-1')
    FakeWebSocket.autoError = true // 后续每次 connect 立即失败（端口拒绝场景）
    try {
      ws1.simulateServerClose(1006) // 普通断线 → 开始自动重连
      // 失败即时（onerror 判负）。D3 自愈：3 败（t≈7s）清 sticky 复位后退避重跑，
      // 再 6 败 giveUp——失败时刻约 t≈1/3/7s + 8/10/14/22/38/68s
      await vi.advanceTimersByTimeAsync(90000)

      expect(authState.isAuthenticated).toBe(false)
      expect(authState.isConnecting).toBe(false)
      expect(authState.lastError).toContain('无法连接')
      // 不再调度新的重连
      const count = FakeWebSocket.instances.length
      await vi.advanceTimersByTimeAsync(60000)
      expect(FakeWebSocket.instances.length).toBe(count)
    } finally {
      FakeWebSocket.autoError = false
    }
  })

  it('连接超时：WS 握手 5s 未完成（对端黑洞）主动判负，不卡 Already connecting', async () => {
    vi.useFakeTimers()
    const p = rpcClient.connect()
    const ws = lastWs()
    // 永不 simulateOpen：模拟黑洞端口（TCP 接受但握手挂起，onerror/onclose 均不触发）
    const assertion = expect(p).rejects.toThrow('连接超时')
    await vi.advanceTimersByTimeAsync(5000)
    await assertion
    expect(authState.isConnecting).toBe(false)
    expect(authState.lastError).toBe('连接超时')
    expect(ws.readyState).toBe(3) // 已主动 close 僵尸 socket
    // 可立即重试（不被 'Already connecting' 阻挡）
    const p2 = rpcClient.connect()
    const ws2 = lastWs()
    expect(ws2).not.toBe(ws)
    ws2.simulateOpen()
    await p2
    expect(authState.isConnected).toBe(true)
  })

  it('回归：陈旧 socket 的迟到 onclose 不得吞掉新连接的握手超时定时器', async () => {
    vi.useFakeTimers()
    const ws1 = await openConnection() // 健康旧连接（如 boot 自动连的默认实例）
    // 登录页换目标到黑洞端口：disconnect → setUrl → 新 socket（永不 open）
    const p = rpcClient.connect('ws://blackhole:9001')
    const ws2 = lastWs()
    expect(ws2).not.toBe(ws1)
    ws1.simulateServerClose(1006) // 旧 socket 的迟到 onclose（不得清掉 ws2 的 connectTimer）
    const assertion = expect(p).rejects.toThrow('连接超时')
    await vi.advanceTimersByTimeAsync(5000)
    await assertion
    expect(authState.isConnecting).toBe(false)
    expect(authState.lastError).toBe('连接超时')
  })

  it('回归：被超时判负的 socket 迟到 onopen 不得污染当前状态', async () => {
    vi.useFakeTimers()
    const p = rpcClient.connect()
    const ws1 = lastWs()
    const assertion = expect(p).rejects.toThrow('连接超时')
    await vi.advanceTimersByTimeAsync(5000) // ws1 被判负中止
    await assertion
    // 重试成功建立新连接
    const p2 = rpcClient.connect()
    const ws2 = lastWs()
    ws2.simulateOpen()
    await p2
    expect(authState.isConnected).toBe(true)
    // ws1（僵尸）迟到完成握手：不得复位状态、不得发出 re-authorize
    ws1.simulateOpen()
    await flush()
    expect(authState.isConnected).toBe(true)
    expect(ws1.sent.length).toBe(0) // 僵尸连接上不得发出任何帧
    expect(ws1.readyState).toBe(3) // 且被主动关闭
  })

  it('重连遇黑洞端口（握手挂起）：每轮 5s 超时计失败，重跑链后至上限放弃落登录页', async () => {
    vi.useFakeTimers()
    const ws1 = await openConnection()
    await loginTokenOn(ws1, 'admin', 'tok-1')

    ws1.simulateServerClose(1006) // 普通断线 → 开始自动重连
    // 每轮重连的新 socket 都永不 open（黑洞）：connect 5s 超时判负 → 计入失败。
    // D3 自愈：sticky 连续 3 败（t≈22s）清 sticky 复位计数退避后重跑链，再 6 败 giveUp
    // —— 失败时刻约 t≈6/13/22s（3 败自愈）+ 28/41/60/83/114/159s（再 6 败）
    await vi.advanceTimersByTimeAsync(170000)

    expect(authState.isAuthenticated).toBe(false)
    expect(authState.isConnecting).toBe(false)
    expect(authState.lastError).toContain('无法连接')
    // 不再调度新的重连
    const count = FakeWebSocket.instances.length
    await vi.advanceTimersByTimeAsync(60000)
    expect(FakeWebSocket.instances.length).toBe(count)
  })

  // ── 桌面壳证书确认（wss 首连 TOFU）：dialog 事件放宽握手超时 ──

  it('桌面证书确认：dialog 事件放宽握手超时，信任放行同一条挂起握手（无需重启重连）', async () => {
    vi.useFakeTimers()
    const p = rpcClient.connect('wss://remote-cert:9001')
    const ws = lastWs()
    // 主进程确认弹窗弹出（cert:event 经 preload → useBoot 转发到 client）
    rpcClient.handleDesktopCertEvent({ type: 'dialog', host: 'remote-cert' })
    // 原 5s 超时点不判负：socket 未被销毁，握手仍挂起等待用户确认
    await vi.advanceTimersByTimeAsync(5000)
    expect(authState.isConnecting).toBe(true)
    expect(ws.readyState).toBe(0)
    // 用户核对指纹（远超 5s）后点「信任」：主进程 callback(0) 放行同一条握手
    ws.simulateOpen()
    await p
    expect(authState.isConnected).toBe(true)
    expect(FakeWebSocket.instances.length).toBe(1) // 全程未销毁重连
  })

  it('桌面证书确认：放宽后始终无结果，按放宽上限判负（不无限挂起）', async () => {
    vi.useFakeTimers()
    const p = rpcClient.connect('wss://remote-cert:9001')
    rpcClient.handleDesktopCertEvent({ type: 'dialog', host: 'remote-cert' })
    // 5s 原超时点不判负
    await vi.advanceTimersByTimeAsync(5000)
    expect(authState.isConnecting).toBe(true)
    const assertion = expect(p).rejects.toThrow('连接超时')
    await vi.advanceTimersByTimeAsync(300_000)
    await assertion
    expect(authState.isConnecting).toBe(false)
    expect(authState.lastError).toBe('连接超时')
  })

  it('桌面证书确认：dialog 事件 host 与当前目标不符时不放宽（5s 判负照常）', async () => {
    vi.useFakeTimers()
    const p = rpcClient.connect('wss://remote-cert:9001')
    rpcClient.handleDesktopCertEvent({ type: 'dialog', host: 'other-host' })
    const assertion = expect(p).rejects.toThrow('连接超时')
    await vi.advanceTimersByTimeAsync(5000)
    await assertion
  })

  it('桌面证书确认：非 dialog 事件（trusted/rejected）不影响握手计时', async () => {
    vi.useFakeTimers()
    const p = rpcClient.connect('wss://remote-cert:9001')
    rpcClient.handleDesktopCertEvent({ type: 'trusted', host: 'remote-cert' })
    rpcClient.handleDesktopCertEvent({ type: 'rejected', host: 'remote-cert' })
    const assertion = expect(p).rejects.toThrow('连接超时')
    await vi.advanceTimersByTimeAsync(5000)
    await assertion
  })

  // ── D3 候选链 + D6 同源化 ──

  it('D3：候选链三优先级解析——注入 > VITE_WS_URL > 同源 /ws', () => {
    const soUrl = `ws://${location.host}/ws`
    delete (window as any).melon
    vi.stubEnv('VITE_WS_URL', '')
    expect(resolveWsCandidates()).toEqual([soUrl])
    vi.stubEnv('VITE_WS_URL', 'ws://vite:9001')
    expect(resolveWsCandidates()).toEqual(['ws://vite:9001', soUrl])
    ;(window as any).melon = { wsUrl: 'ws://inj:7000' }
    expect(resolveWsCandidates()).toEqual(['ws://inj:7000', 'ws://vite:9001', soUrl])
  })

  it('D3：握手失败逐候选回退，成功候选本会话 sticky（重连优先复用）', async () => {
    vi.useFakeTimers()
    const soUrl = `ws://${location.host}/ws`
    vi.stubEnv('VITE_WS_URL', 'ws://vite:9001')
    delete (window as any).melon

    const p = rpcClient.connect()
    const ws1 = lastWs()
    expect(ws1.url).toBe('ws://vite:9001')
    ws1.onerror?.(new Event('error')) // 候选 1 握手失败（端口拒绝）
    await flush()
    const ws2 = lastWs()
    expect(ws2.url).toBe(soUrl) // 回退同源 /ws（melon-http 反代路径）
    ws2.simulateOpen()
    await p
    expect(authState.isConnected).toBe(true)
    // 登录后再断线：未认证无凭据的断线已不自动重连（防连上→被踢风暴），
    // 候选链复用需在已认证状态下验证
    await loginTokenOn(ws2, 'admin', 'tok-1')

    // 断线重连：sticky（同源候选）优先
    ws2.simulateServerClose(1006)
    await vi.advanceTimersByTimeAsync(1100)
    const ws3 = lastWs()
    expect(ws3).not.toBe(ws2)
    expect(ws3.url).toBe(soUrl)
  })

  it('D3：显式目标（connect(url)/setUrl）不进候选链，失败不静默回退', async () => {
    vi.useFakeTimers()
    vi.stubEnv('VITE_WS_URL', 'ws://vite:9001')
    const p = rpcClient.connect('ws://explicit:9001')
    const ws1 = lastWs()
    expect(ws1.url).toBe('ws://explicit:9001')
    ws1.onerror?.(new Event('error'))
    const assertion = expect(p).rejects.toBeTruthy()
    await flush()
    await assertion
    // 单候选即链耗尽：不得回退到 VITE_WS_URL / 同源候选
    expect(FakeWebSocket.instances.length).toBe(1)
  })

  it('D3：sticky 连续 3 次重连失败 → 清 sticky、复位计数、重跑完整链（先于 6 次 giveUp）', async () => {
    vi.useFakeTimers()
    const viteUrl = 'ws://vite:9001'
    const soUrl = `ws://${location.host}/ws`
    vi.stubEnv('VITE_WS_URL', viteUrl)
    delete (window as any).melon

    // 建连：vite 失败 → 同源成功（sticky = 同源）
    const p0 = rpcClient.connect()
    lastWs().onerror?.(new Event('error'))
    await flush()
    const ws2 = lastWs()
    expect(ws2.url).toBe(soUrl)
    ws2.simulateOpen()
    await p0
    // 登录后再断线（未认证无凭据的断线不自动重连，见上方守卫用例）
    await loginTokenOn(ws2, 'admin', 'tok-1')

    const startIdx = FakeWebSocket.instances.length
    FakeWebSocket.autoError = true // 此后每个新 socket 立即握手失败
    try {
      ws2.simulateServerClose(1006)
      // 每轮重连走完整链（sticky + vite 均即时失败）计 1 次失败；
      // 第 3 败（约 t≈3s）触发自愈：清 sticky、复位计数与退避 → 第 3 轮起
      // 链头回到 vite（sticky 已清）；随后继续累计至 6 败 giveUp
      await vi.advanceTimersByTimeAsync(80000)

      const urls = FakeWebSocket.instances.slice(startIdx).map((s) => s.url)
      expect(urls[0]).toBe(soUrl) // 第 1 轮：sticky 优先
      expect(urls[2]).toBe(soUrl) // 第 2 轮：仍 sticky 优先
      expect(urls[4]).toBe(soUrl) // 第 3 轮启动时 sticky 尚在（清除发生在该轮失败后）
      expect(urls[6]).toBe(viteUrl) // 第 4 轮：sticky 已清，回到候选链头
      expect(authState.lastError).toContain('无法连接') // 再 6 败后 giveUp（自愈先于放弃）
    } finally {
      FakeWebSocket.autoError = false
    }
  })

  it('D6：真实形态 authorize 不再消费 services.http（hosted 视图同源相对路径）', async () => {
    const ws = await openConnection()
    const login = rpcClient.loginWithToken('admin', 't1')
    const frame = parseFrame(ws.sent[ws.sent.length - 1])
    // 后端仍下发 services.http（协议字段保留），前端真实形态不再消费
    respond(ws, frame.id, {
      routingId: 'admin',
      services: { http: 'http://127.0.0.1:9100' },
      token: 't1',
    })
    await login
    expect(rpcClient.httpBaseUrl).toBe('')
  })

  it('D6：mock 分支保留 services.http 消费（mock://hosted 标记自有用途）', async () => {
    h.mockEnabled = true
    h.mockCall.mockReset()
    rpcClient.disconnect()
    await rpcClient.connect()
    h.mockCall.mockResolvedValueOnce({
      routingId: 'admin',
      services: { http: 'mock://hosted' },
      token: 'mt',
    })
    await rpcClient.loginWithToken('admin', 'mt')
    expect(rpcClient.httpBaseUrl).toBe('mock://hosted')
  })
})

// ── 二进制帧 codec（未公开的设计文档 §4：Binary-Length + callBinary）──

/** 构造带帧尾裸数据的响应帧（Uint8Array 形态；jsdom 同 realm 无跨域坑） */
function binaryFrame(body: string, binary: Uint8Array): Uint8Array {
  const bodyBytes = encoder.encode(body)
  const header = `Content-Length: ${bodyBytes.length}\r\nBinary-Length: ${binary.length}\r\n\r\n`
  const head = encoder.encode(header)
  const out = new Uint8Array(head.length + bodyBytes.length + binary.length)
  out.set(head, 0)
  out.set(bodyBytes, head.length)
  out.set(binary, head.length + bodyBytes.length)
  return out
}


/** 解析含帧尾裸数据的帧：按 Content-Length 精确切 JSON，再按 Binary-Length 切裸段 */
function parseBinaryFrame(raw: Uint8Array): { id: string; method: string; params: any; binary: Uint8Array } {
  const headText = new TextDecoder().decode(raw.slice(0, 200))
  const contentLength = parseInt(headText.match(/Content-Length: (\d+)/)![1])
  const blMatch = headText.match(/Binary-Length: (\d+)/)
  const binaryLength = blMatch ? parseInt(blMatch[1]) : 0
  const sepIdx = raw.findIndex((_, i) =>
    raw[i] === 13 && raw[i + 1] === 10 && raw[i + 2] === 13 && raw[i + 3] === 10,
  )
  const bodyStart = sepIdx + 4
  const body = new TextDecoder().decode(raw.slice(bodyStart, bodyStart + contentLength))
  const binary = raw.slice(bodyStart + contentLength, bodyStart + contentLength + binaryLength)
  return { ...JSON.parse(body), binary }
}

describe('client 二进制帧（Binary-Length codec，未公开的设计文档 §4）', () => {
  beforeEach(() => {
    vi.stubGlobal('WebSocket', FakeWebSocket)
    h.mockEnabled = false
    h.mockCall.mockReset()
    vi.stubEnv('VITE_WS_URL', '')
    rpcClient.disconnect()
    rpcClient.clearSaltCache()
    rpcClient.resetTarget()
    authState.lastError = undefined
    localStorage.clear()
    delete (window as any).melon
    FakeWebSocket.instances = []
    FakeWebSocket.autoError = false
  })
  afterEach(() => {
    rpcClient.disconnect()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('callBinary 请求帧携带 Binary-Length 头与帧尾字节', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'alice', 'tok-1')

    const payload = new Uint8Array([0, 255, 7, 8])
    const p = rpcClient.callBinary('#core-fs', 'fs/uploadChunk', { n: 1 }, payload)
    const raw = ws.sent[ws.sent.length - 1]
    const text = new TextDecoder().decode(raw.slice(0, 80))
    expect(text).toContain('Binary-Length: 4\r\n')
    // 帧尾 4 字节恰为 payload
    expect(Array.from(raw.slice(raw.length - 4))).toEqual([0, 255, 7, 8])
    // JSON 头解析正常（method/params 不受 binary 影响）
    const frame = parseBinaryFrame(raw)
    expect(frame.method).toBe('fs/uploadChunk')
    expect(frame.params.n).toBe(1)
    expect(frame.binary.length).toBe(4)
    expect(text).toContain(`Route-Id: web-${frame.id}\r\n`)

    respond(ws, frame.id, { ok: true })
    const r = await p
    expect(r.result).toEqual({ ok: true })
    expect(r.binary).toBeUndefined()
  })

  it('Binary-Length 响应帧解析：callBinary 交付 {result, binary}，普通 call 丢弃 binary 不炸', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'alice', 'tok-1')

    // callBinary：响应带裸数据
    const p1 = rpcClient.callBinary('#core-fs', 'fs/readChunk', { offset: 0, length: 4 })
    const id1 = parseFrame(ws.sent[ws.sent.length - 1]).id
    const fileBytes = new Uint8Array([10, 11, 12, 13])
    ws.onmessage?.({
      data: binaryFrame(
        JSON.stringify({ jsonrpc: '2.0', id: id1, result: { offset: 0, length: 4, eof: false } }),
        fileBytes,
      ).buffer,
    })
    const r1 = await p1
    expect(r1.result.length).toBe(4)
    expect(Array.from(r1.binary!)).toEqual([10, 11, 12, 13])

    // 普通 call 收到带 binary 的响应：resolve 裸 result，binary 静默丢弃
    const p2 = rpcClient.call('#core-fs', 'fs/stat', { path: 'a' })
    const id2 = parseFrame(ws.sent[ws.sent.length - 1]).id
    ws.onmessage?.({
      data: binaryFrame(JSON.stringify({ jsonrpc: '2.0', id: id2, result: { size: 9 } }), fileBytes).buffer,
    })
    await expect(p2).resolves.toEqual({ size: 9 })
  })

  it('binary 帧与后续普通帧连续到达：边界切分正确', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'alice', 'tok-1')

    const p1 = rpcClient.callBinary('#core-fs', 'fs/readChunk', { offset: 0, length: 3 })
    const id1 = parseFrame(ws.sent[ws.sent.length - 1]).id
    const p2 = rpcClient.call('#core-fs', 'fs/readChunk', { offset: 3, length: 2 })
    const id2 = parseFrame(ws.sent[ws.sent.length - 1]).id

    // 两条响应拼成一次 onmessage 到达（流式缓冲边界）
    const f1 = binaryFrame(
      JSON.stringify({ jsonrpc: '2.0', id: id1, result: { length: 3 } }),
      new Uint8Array([1, 2, 3]),
    )
    const f2Body = JSON.stringify({ jsonrpc: '2.0', id: id2, result: { length: 2 } })
    const f2 = encoder.encode(
      `Content-Length: ${encoder.encode(f2Body).length}\r\n\r\n${f2Body}`,
    )
    const merged = new Uint8Array(f1.length + f2.length)
    merged.set(f1, 0)
    merged.set(f2, f1.length)
    ws.onmessage?.({ data: merged.buffer })

    const r1 = await p1
    expect(Array.from(r1.binary!)).toEqual([1, 2, 3])
    await expect(p2).resolves.toEqual({ length: 2 })
  })

  it('Binary-Length 缺省响应（无裸数据）等价普通帧', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'alice', 'tok-1')
    const p = rpcClient.callBinary('#core-fs', 'fs/readChunk', { offset: 0, length: 0 })
    const id = parseFrame(ws.sent[ws.sent.length - 1]).id
    respond(ws, id, { length: 0, eof: true })
    const r = await p
    expect(r.result.eof).toBe(true)
    expect(r.binary).toBeUndefined()
  })
})

// ── 调用核心为 @melon-work/rpc：Mode 分诊、协议错误回包、在途调用的收敛文案 ──

/** 构造带任意附加帧头的入站帧文本（Content-Length 自动计算；string 形态喂给 onmessage） */
function framed(body: string, extraHeaders: string = ''): string {
  return `Content-Length: ${encoder.encode(body).length}\r\n${extraHeaders}\r\n${body}`
}

describe('client 调用核心为 @melon-work/rpc（Mode 分诊 / 协议错误 / 收敛文案）', () => {
  beforeEach(() => {
    vi.stubGlobal('WebSocket', FakeWebSocket)
    FakeWebSocket.instances = []
    FakeWebSocket.autoError = false
    h.mockEnabled = false
    h.mockCall.mockReset()
    vi.stubEnv('VITE_WS_URL', '')
    rpcClient.disconnect()
    rpcClient.clearSaltCache()
    rpcClient.resetTarget()
    authState.lastError = undefined
    localStorage.clear()
    delete (window as any).melon
  })

  afterEach(() => {
    rpcClient.disconnect()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    delete (window as any).melon
  })

  it('Mode 先于 body（M-1）：Response 形状的 progress 帧不终结调用，终态到达后才收敛', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-1')
    const p = rpcClient.call('#core-fs', 'fs/readFile', { path: 'a' })
    const frame = parseFrame(ws.sent[ws.sent.length - 1])
    // 旧实现没有 Mode 分诊：这样一帧会被当成终态，调用以 { partial: true } 提前结束
    ws.onmessage?.({
      data: framed(
        JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: { partial: true } }),
        `Route-Id: ${frame.routeId}\r\nMode: progress\r\n`,
      ),
    })
    let settled = false
    void p.then(
      () => { settled = true },
      () => { settled = true },
    )
    await flush()
    expect(settled).toBe(false)

    respond(ws, frame.id, { content: 'done' })
    await expect(p).resolves.toEqual({ content: 'done' })
  })

  it('Mode: notify 的通知照常派发：带 Route-Id 也不会被当成回包，帧头以小写键透出', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-1')
    const seen: { params: any; headers: Record<string, string> }[] = []
    const off = rpcClient.onNotification('workspace/changed', (params, headers) => seen.push({ params, headers }))

    ws.onmessage?.({
      data: framed(
        JSON.stringify({ jsonrpc: '2.0', method: 'workspace/changed', params: { root: 'x' } }),
        'Route-Id: sys:u1\r\nMode: notify\r\n',
      ),
    })
    await flush()
    off()

    expect(seen).toHaveLength(1)
    expect(seen[0].params).toEqual({ root: 'x' })
    expect(seen[0].headers).toMatchObject({ 'route-id': 'sys:u1', mode: 'notify' })
  })

  it('入站 body 不是 JSON：回 -32700 协议错误（RE-10），连接不受影响', async () => {
    const ws = await openConnection()
    // 旧实现只记一条 warn 然后跳过：发起方只能等到超时
    ws.onmessage?.({ data: framed('xyz', 'Route-Id: host:abc\r\n') })
    await flush()

    const reply = parseFrame(ws.sent[ws.sent.length - 1]) as { id: unknown; routeId: string | null; error?: unknown }
    expect(reply.routeId).toBe('host:abc')
    expect(reply.id).toBeNull()
    expect(reply.error).toMatchObject({ code: -32700, message: 'parse error' })

    const p = rpcClient.call('#core-info', 'health/ping')
    respond(ws, parseFrame(ws.sent[ws.sent.length - 1]).id, { ok: true })
    await expect(p).resolves.toEqual({ ok: true })
  })

  it('入站 cancel 帧：客户端没有可中止的本地处理，静默忽略、不回帧', async () => {
    const ws = await openConnection()
    const sent = ws.sent.length
    ws.onmessage?.({ data: framed('{}', 'Route-Id: host:abc\r\nMode: cancel\r\n') })
    await flush()
    expect(ws.sent.length).toBe(sent)
    expect(authState.isConnected).toBe(true)
  })

  it('入站请求的回复帧带显式 Mode: final（RE-3），Route-Id 原样回环', async () => {
    const ws = await openConnection()
    rpcClient.registerMethod('flow', 'ping', () => ({ pong: true }))
    ws.onmessage?.({
      data: framed(
        JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'flow/ping', params: {} }),
        'Route-Id: #core-flow:r9\r\n',
      ),
    })
    await flush()

    const raw = ws.sent[ws.sent.length - 1]
    const text = new TextDecoder().decode(raw)
    expect(text).toContain('\r\nRoute-Id: #core-flow:r9\r\n')
    expect(text).toContain('\r\nMode: final\r\n')
    expect(parseFrame(raw)).toMatchObject({ id: 7, result: { pong: true } })
  })

  it('未连接时调用以 WebSocket not connected 收敛', async () => {
    rpcClient.disconnect()
    await expect(rpcClient.call('#core-fs', 'fs/stat', { path: 'a' })).rejects.toThrow('WebSocket not connected')
    await expect(rpcClient.callBinary('#core-fs', 'fs/readChunk', {})).rejects.toThrow('WebSocket not connected')
  })

  it('回包带着本端不认识的 Route-Id：不按 id 关联，并以 warn 亮出来便于排查（规范 M-11）', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-1')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'debug').mockImplementation(() => {})
    const p = rpcClient.call('#core-fs', 'fs/stat', { path: 'a' })
    const frame = parseFrame(ws.sent[ws.sent.length - 1])

    // 带本端不认识的 Route-Id 的回包（本文件的 respond() 不带 Route-Id，这里直接构造）
    ws.onmessage?.({
      data: frameText(JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: { size: 9 } }), 'web-other'),
    })
    await flush()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain('没有关联到本端任何在途调用')
    expect(warn.mock.calls[0][1]).toMatchObject({ routeId: 'web-other', id: frame.id })

    // 与本端无关的通知不算回包：不告警
    ws.onmessage?.({
      data: framed(
        JSON.stringify({ jsonrpc: '2.0', method: 'workspace/changed', params: {} }),
        'Route-Id: sys:u9\r\nMode: notify\r\n',
      ),
    })
    await flush()
    expect(warn).toHaveBeenCalledTimes(1)

    vi.restoreAllMocks()
    respond(ws, frame.id, { size: 1 })
    await expect(p).resolves.toEqual({ size: 1 })
  })

  it('断线：在途调用以 Connection closed 收敛', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-1')
    const p = rpcClient.call('#core-fs', 'fs/stat', { path: 'a' })
    const rejected = expect(p).rejects.toThrow('Connection closed')
    ws.simulateServerClose(1006)
    await rejected
  })

  it('被顶替（close 4001）：在途调用以「该账号已在其它设备登录」收敛，而不是 Connection closed', async () => {
    const ws = await openConnection()
    await loginTokenOn(ws, 'admin', 'tok-1')
    const p = rpcClient.call('#core-fs', 'fs/stat', { path: 'a' })
    const rejected = expect(p).rejects.toThrow('该账号已在其它设备登录')
    ws.simulateServerClose(4001)
    await rejected
  })
})
