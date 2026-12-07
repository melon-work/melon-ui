// phase14 14B：客户端方法处理者契约测试（全仓库首次启用——评审终审 T2：
// mock WS 层注入入站 Request → 断言 handler 执行 + ACK 回环携 Route-Id）
//
// 覆盖：
// 1. registerMethod('flow','requestInput') → 入站帧（帧层 processBuffer 路径）→
//    handler 执行 + ACK 响应帧 {displayed:true} + Route-Id 原样回环
// 2. requestApproval 同构（载荷透传：formSchema/approverConstraint）
// 3. 未注册方法 → -32601 错误响应帧（服务端据此走 -32601 退避剧本）
// 4. useFlows 集成：requestInput handler → pendingInputs 卡片（去重）；
//    resolveInput 成功摘卡 / -32082 幂等摘卡

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  mockEnabled: false,
  mockCall: vi.fn(),
}))

vi.mock('@/mock/index', () => ({
  isMockEnabled: () => h.mockEnabled,
  mockCall: h.mockCall,
  initMockNotificationBridge: vi.fn(),
}))

import { rpcClient } from '@/api/client'

class FakeWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static instances: FakeWebSocket[] = []
  readyState = 0
  onopen: (() => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  sent: Uint8Array[] = []
  constructor(public url: string) {
    FakeWebSocket.instances.push(this)
  }
  send(data: unknown) {
    this.sent.push(data as Uint8Array)
  }
  close() {
    this.readyState = 3
  }
  simulateOpen() {
    this.readyState = 1
    this.onopen?.()
  }
}

const encoder = new TextEncoder()

function lastWs(): FakeWebSocket {
  return FakeWebSocket.instances[FakeWebSocket.instances.length - 1]
}

/** 解析 client 发出的响应帧：Route-Id 头 + JSON-RPC result/error */
function parseResponseFrame(bytes: Uint8Array): {
  routeId: string | null
  body: { jsonrpc: string; id: number; result?: unknown; error?: { code: number; message: string } }
} {
  const text = new TextDecoder().decode(bytes)
  const routeMatch = text.match(/\r\nRoute-Id: ([^\r\n]+)\r\n/)
  const body = text.slice(text.indexOf('\r\n\r\n') + 4)
  return { routeId: routeMatch ? routeMatch[1] : null, body: JSON.parse(body) }
}

/** 构造入站 Request 帧（含 Route-Id 头——服务端→客户端定向调用的回环凭据） */
function inboundRequestFrame(body: string, routeId: string): string {
  const bodyBytes = encoder.encode(body).length
  return `Content-Length: ${bodyBytes}\r\nRoute-Id: ${routeId}\r\n\r\n${body}`
}

async function flush(times = 10) {
  for (let i = 0; i < times; i++) await Promise.resolve()
}

async function openConnection(): Promise<FakeWebSocket> {
  const p = rpcClient.connect(undefined as unknown as string)
  const ws = lastWs()
  ws.simulateOpen()
  await p
  return ws
}

describe('14B 客户端方法处理者契约（入站 Request → ACK 回环）', () => {
  let unsub: (() => void)[] = []

  beforeEach(() => {
    h.mockEnabled = false
    ;(globalThis as any).WebSocket = FakeWebSocket
    rpcClient.disconnect()
    FakeWebSocket.instances = []
    unsub = []
  })

  afterEach(() => {
    unsub.forEach((u) => u())
    rpcClient.disconnect()
    delete (globalThis as any).WebSocket
  })

  it('requestInput：入站帧 → handler 执行 → ACK {displayed:true} 携 Route-Id 回环', async () => {
    const ws = await openConnection()
    const seen: any[] = []
    unsub.push(
      rpcClient.registerMethod('flow', 'requestInput', (params: any) => {
        seen.push(params)
        // handler 同步返回 ACK 载荷（秒级送达确认——不等人的决定）
        return { displayed: true }
      }),
    )

    const reqId = 9001
    const payload = {
      flowRunId: 'flowrun-x1',
      nodeId: 'gather',
      label: '收集参数',
      message: '请填写发布参数',
      formSchema: { branch: { type: 'enum', values: ['main', 'dev'], required: true } },
    }
    ws.onmessage?.({
      data: inboundRequestFrame(
        JSON.stringify({ jsonrpc: '2.0', id: reqId, method: 'flow/requestInput', params: payload }),
        'route-abc-123',
      ),
    })
    await flush()

    // handler 执行且载荷原样（formSchema 完整透传）
    expect(seen).toHaveLength(1)
    expect(seen[0].formSchema.branch.type).toBe('enum')

    // ACK 响应帧：结果 {displayed:true}、id 匹配、Route-Id 原样回环（Router 据此路由回发起方）
    expect(ws.sent.length).toBe(1)
    const frame = parseResponseFrame(ws.sent[0])
    expect(frame.routeId).toBe('route-abc-123')
    expect(frame.body.id).toBe(reqId)
    expect(frame.body.result).toEqual({ displayed: true })
  })

  it('requestApproval：同构（approverConstraint 透传 + 独立 Route-Id）', async () => {
    const ws = await openConnection()
    const seen: any[] = []
    unsub.push(
      rpcClient.registerMethod('flow', 'requestApproval', (params: any) => {
        seen.push(params)
        return { displayed: true }
      }),
    )
    ws.onmessage?.({
      data: inboundRequestFrame(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 9002,
          method: 'flow/requestApproval',
          params: { flowRunId: 'fr', nodeId: 'gate', label: '发布门', message: '允许？', approverConstraint: 'user' },
        }),
        'route-xyz',
      ),
    })
    await flush()
    expect(seen[0].approverConstraint).toBe('user')
    const frame = parseResponseFrame(ws.sent[0])
    expect(frame.routeId).toBe('route-xyz')
    expect(frame.body.result).toEqual({ displayed: true })
  })

  it('未注册 handler → -32601 错误响应帧（服务端退避剧本依据）', async () => {
    const ws = await openConnection()
    ws.onmessage?.({
      data: inboundRequestFrame(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 9003,
          method: 'flow/requestInput',
          params: { flowRunId: 'fr', nodeId: 'n' },
        }),
        'route-unreg',
      ),
    })
    await flush()
    const frame = parseResponseFrame(ws.sent[0])
    expect(frame.routeId).toBe('route-unreg')
    expect(frame.body.error?.code).toBe(-32601)
    expect(frame.body.error?.message).toContain('flow/requestInput')
  })

  it('dispatchRequest（mock 注入路径）：命中 handler 返回 ACK；未注册抛 -32601', async () => {
    unsub.push(
      rpcClient.registerMethod('flow', 'requestInput', () => ({ displayed: true })),
    )
    const ack = await rpcClient.dispatchRequest('flow/requestInput', { flowRunId: 'fr' })
    expect(ack).toEqual({ displayed: true })
    await expect(rpcClient.dispatchRequest('flow/requestNotExist', {})).rejects.toMatchObject({
      code: -32601,
    })
  })
})

describe('14B useFlows 人通道卡片（requestInput handler → pendingInputs）', () => {
  it('handler 上卡片去重 + resolveInput 成功/-32082 摘卡', async () => {
    vi.resetModules()
    const flowApiMod = await import('@/api/flow')
    const useFlowsMod = await import('@/composables/useFlows')
    const rpcMod = await import('@/api/client')
    const flows = useFlowsMod.useFlows()
    flows.state.pendingInputs = []

    // 未订阅前 dispatchRequest → -32601；订阅后 handler 就位
    await expect(rpcMod.rpcClient.dispatchRequest('flow/requestInput', { flowRunId: 'a' })).rejects.toMatchObject({ code: -32601 })
    flows.subscribe()

    const payload = {
      flowRunId: 'flowrun-i1',
      nodeId: 'gather',
      label: '收集参数',
      message: '请填写',
      formSchema: { branch: { type: 'enum', values: ['main'], required: true } },
    }
    const ack1 = await rpcMod.rpcClient.dispatchRequest('flow/requestInput', payload)
    expect(ack1).toEqual({ displayed: true })
    // 重投（对账轮询剧本）→ 幂等去重
    await rpcMod.rpcClient.dispatchRequest('flow/requestInput', payload)
    expect(flows.state.pendingInputs).toHaveLength(1)
    expect(flows.state.pendingInputs[0].formSchema.branch.type).toBe('enum')

    // resolveInput 成功 → 摘卡
    vi.spyOn(flowApiMod.flowApi, 'resolveInput').mockResolvedValue(undefined as never)
    const err = await flows.resolveInput('flowrun-i1', 'gather', { branch: 'main' })
    expect(err).toBeNull()
    expect(flows.state.pendingInputs).toHaveLength(0)

    // -32082（已被其他客户端处理）→ 幂等摘卡不报错
    flows.state.pendingInputs.push({
      flowRunId: 'flowrun-i2', nodeId: 'n', label: 'l', message: 'm', formSchema: {},
    })
    vi.spyOn(flowApiMod.flowApi, 'resolveInput').mockRejectedValue({ code: -32082, message: '-32082: 不在挂起状态' } as never)
    const err2 = await flows.resolveInput('flowrun-i2', 'n', {})
    expect(err2).toBeNull()
    expect(flows.state.pendingInputs).toHaveLength(0)
  })
})
