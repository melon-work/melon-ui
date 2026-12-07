import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../client', () => ({
  rpcClient: {
    call: vi.fn(async (_t: string, m: string, p: any) => ({ ok: true, method: m, params: p })),
    onNotification: vi.fn((_m: string, _h: any) => () => {}),
  },
}))

import { rpcClient } from '../client'
import { waterApi, onWaterNotification } from '../water'
import type { ProviderInput } from '../water'

describe('api/water facade target 分流', () => {
  beforeEach(() => vi.clearAllMocks())

  it('session 门面域方法走 #water-session（未公开的设计文档 §C 切换后契约）', async () => {
    await waterApi.sessionNew({ model: 'mock/mock-model' })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/new', { model: 'mock/mock-model' })
    await waterApi.turnStart('s1', 'hi')
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/submit', { sessionId: 's1', text: 'hi' })
    await waterApi.approvalDecide('a1', 'allow')
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/approval/decide', { approvalId: 'a1', decision: 'allow' })
    await waterApi.checkpointList('s1')
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/checkpoint/list', { sessionId: 's1' })
    // 队列移除（chat-gaps 新增）
    await waterApi.turnQueueRemove('s1', 1)
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/turn/queueRemove', { sessionId: 's1', index: 1 })
  })

  it('turn 契约扩展（14D 前置）：submit callId 透传 + turnStatus 二选一键（经 session 门面）', async () => {
    // 无 opts 时参数形状不变（向后兼容）
    await waterApi.turnStart('s1', 'hi')
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/submit', { sessionId: 's1', text: 'hi' })
    // callId 请求携带式关联（流程引擎对账键，应答回传 + 终态查询携带）
    await waterApi.turnStart('s1', 'hi', { callId: 'flowrun-x:agent' })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/submit', {
      sessionId: 's1', text: 'hi', callId: 'flowrun-x:agent',
    })
    // turn 状态查询：turnId 直查
    await waterApi.turnStatus('s1', { turnId: 't1' })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/turn/status', { sessionId: 's1', turnId: 't1' })
    // callId 反查（重连/对账恢复场景）
    await waterApi.turnStatus('s1', { callId: 'flowrun-x:agent' })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/turn/status', {
      sessionId: 's1', callId: 'flowrun-x:agent',
    })
  })

  it('统一时间线 getTimeline 走 #water-session（尾页/向前翻页/增量恢复游标透传）', async () => {
    // 尾页：无游标
    await waterApi.getTimeline('s1')
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/getTimeline', { sessionId: 's1' })
    // 向前翻页：beforeEventSeq
    await waterApi.getTimeline('s1', { beforeEventSeq: 300, limit: 100 })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/getTimeline', {
      sessionId: 's1', beforeEventSeq: 300, limit: 100,
    })
    // 增量恢复：afterEventSeq
    await waterApi.getTimeline('s1', { afterEventSeq: 120, limit: 100 })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/getTimeline', {
      sessionId: 's1', afterEventSeq: 120, limit: 100,
    })
  })

  it('前端时间线不再有 getEntries/getMessages 双轨路径', () => {
    expect((waterApi as any).getMessages).toBeUndefined()
    expect((waterApi as any).getTrace).toBeUndefined()
    expect((waterApi as any).getEntries).toBeUndefined()
  })

  // ── 会话订阅门面（未公开的设计文档 §5）：session/list|detail/subscribe 族 + taskIndex ──
  it('会话订阅族方法走 #water-session 且参数形状正确（rootPath 三态/句柄携带）', async () => {
    // 列表订阅：rootPath 缺省 = 全部（不携键）；'' = 仅无目录；非空 = 该 root
    await waterApi.sessionListSubscribe({ viewKey: 'water-sessions', subscriptionId: 42 })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/list/subscribe', {
      viewKey: 'water-sessions', subscriptionId: 42,
    })
    await waterApi.sessionListSubscribe({ viewKey: 'water-sessions', subscriptionId: 43, rootPath: '' })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/list/subscribe', {
      viewKey: 'water-sessions', subscriptionId: 43, rootPath: '',
    })
    await waterApi.sessionListSubscribe({ viewKey: 'water-sessions', subscriptionId: 44, rootPath: 'D:\\p' })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/list/subscribe', {
      viewKey: 'water-sessions', subscriptionId: 44, rootPath: 'D:\\p',
    })
    // 快照/审批/退订：viewKey + subscriptionId 句柄对
    await waterApi.sessionListSnapshot({ viewKey: 'water-sessions', subscriptionId: 44 })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/list/snapshot', {
      viewKey: 'water-sessions', subscriptionId: 44,
    })
    await waterApi.sessionListApprovals({ viewKey: 'water-sessions', subscriptionId: 44 })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/list/approvals', {
      viewKey: 'water-sessions', subscriptionId: 44,
    })
    await waterApi.sessionListUnsubscribe({ viewKey: 'water-sessions', subscriptionId: 44 })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/list/unsubscribe', {
      viewKey: 'water-sessions', subscriptionId: 44,
    })
    // 详情集合订阅：完整 sessionIds 整体替换（空=清空）
    await waterApi.sessionDetailSubscribe({ subscriptionId: 7, sessionIds: ['s1', 's2'] })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/detail/subscribe', {
      subscriptionId: 7, sessionIds: ['s1', 's2'],
    })
    // getTimeline 可选 subscriptionId 携带（缺省不携键）
    await waterApi.getTimeline('s1', { limit: 100 }, 7)
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/getTimeline', {
      sessionId: 's1', limit: 100, subscriptionId: 7,
    })
    // 任务身份索引（冷刷新恢复）
    await waterApi.sessionTaskIndex('s1')
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/taskIndex', { sessionId: 's1' })
  })

  it('旧 workspace/watchSession 链路已删（后端不再投递，前端无调用点）', () => {
    expect((waterApi as any).watchSession).toBeUndefined()
    expect((waterApi as any).unwatchSession).toBeUndefined()
  })

  it('llm 域方法走 #water-llm', async () => {
    await waterApi.listProviders()
    expect(rpcClient.call).toHaveBeenCalledWith('#water-llm', 'llm/listProviders', {})
    await waterApi.listModels('mock')
    expect(rpcClient.call).toHaveBeenCalledWith('#water-llm', 'llm/listModels', { providerId: 'mock' })
  })

  it('llm 配置域新方法走 #water-llm 且参数形状正确', async () => {
    await waterApi.llmConfigGet()
    expect(rpcClient.call).toHaveBeenCalledWith('#water-llm', 'llm/config/get', {})
    await waterApi.llmConfigSet({ auxiliaryModel: 'mock/aux', timeouts: { firstByteMs: 30000, idleMs: 60000 } })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-llm', 'llm/config/set', {
      auxiliaryModel: 'mock/aux', timeouts: { firstByteMs: 30000, idleMs: 60000 },
    })
    const input: ProviderInput = {
      id: 'p1', protocol: 'anthropic', baseUrl: 'https://api.example.com',
      models: ['m1', 'm2'], defaultModel: 'm1',
    }
    await waterApi.providerAdd(input)
    expect(rpcClient.call).toHaveBeenCalledWith('#water-llm', 'llm/provider/add', input)
    await waterApi.providerUpdate(input)
    expect(rpcClient.call).toHaveBeenCalledWith('#water-llm', 'llm/provider/update', input)
    await waterApi.providerRemove('p1')
    expect(rpcClient.call).toHaveBeenCalledWith('#water-llm', 'llm/provider/remove', { id: 'p1' })
    await waterApi.credentialDelete('p1')
    expect(rpcClient.call).toHaveBeenCalledWith('#water-llm', 'llm/credential/delete', { providerId: 'p1' })
    await waterApi.credentialTest('p1')
    expect(rpcClient.call).toHaveBeenCalledWith('#water-llm', 'llm/credential/test', { providerId: 'p1' })
  })

  it('凭证只写不读：不存在 credentialGet 等读回 apiKey 的方法', () => {
    expect((waterApi as any).credentialGet).toBeUndefined()
    expect((waterApi as any).credentialList).toBeUndefined()
    // credential 面暴露的方法恰为 set/delete/test 三个（全部不返回 apiKey）
    expect(Object.keys(waterApi).filter((k) => k.toLowerCase().includes('credential'))).toEqual([
      'credentialSet', 'credentialDelete', 'credentialTest',
    ])
  })

  it('通知订阅辅助按方法注册并返回退订', () => {
    const h = vi.fn()
    const off = onWaterNotification('water/onItemDelta', h)
    expect(rpcClient.onNotification).toHaveBeenCalledWith('water/onItemDelta', expect.any(Function))
    expect(typeof off).toBe('function')
  })
})
