import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'

const notificationHandlers = new Map<string, (p: any) => void>()
vi.mock('../useNotifications', () => ({ pushNotification: vi.fn() }))
// 草稿目录候选补充源（workspace/getRecent best-effort；单测打桩免真实 RPC）
vi.mock('../../api/workspace', () => ({
  workspaceApi: { getRecent: vi.fn(async () => ({ projects: [{ path: 'D:\\recent', name: 'recent', lastOpened: 1 }] })) },
}))
vi.mock('../../api/water', () => ({
  waterApi: {
    sessionList: vi.fn(async () => ({ sessions: [] })),
    // ── 会话订阅（M3）：默认成功形状（各用例按需 mockResolvedValueOnce/RejectedValueOnce）──
    sessionListSubscribe: vi.fn(async (p: any) => ({ viewKey: p.viewKey, subscriptionId: p.subscriptionId, epoch: 'e1' })),
    sessionListSnapshot: vi.fn(async (p: any) => ({ viewKey: p.viewKey, subscriptionId: p.subscriptionId, epoch: 'e1', snapshotSeq: 0, sessions: [] })),
    sessionListUnsubscribe: vi.fn(async () => ({ ok: true })),
    sessionListApprovals: vi.fn(async () => ({ pending: [] })),
    sessionDetailSubscribe: vi.fn(async (p: any) => ({ subscriptionId: p.subscriptionId, sessionIds: p.sessionIds, epoch: 'e1' })),
    sessionTaskIndex: vi.fn(async () => ({ tasks: [] })),
    sessionGetEntries: vi.fn(async () => ({ entries: [] })),
    sessionNew: vi.fn(async () => ({ sessionId: 's1' })),
    sessionGet: vi.fn(async () => ({ session: { sessionId: 's1' }, lastSeq: 0 })),
    getTimeline: vi.fn(async () => ({ entries: [], snapshotSeq: 0, hasMore: false })),
    getTimelinePrompts: vi.fn(async () => ({ prompts: [] })),
    searchTimeline: vi.fn(async () => ({ matches: [], totalMatches: 0 })),
    turnStatus: vi.fn(async () => ({ status: 'idle' })),
    turnStart: vi.fn(async () => ({ turnId: 't1' })),
    turnInterrupt: vi.fn(async () => ({ ok: true })),
    turnSteer: vi.fn(async () => ({ ok: true })),
    turnQueue: vi.fn(async () => ({ queued: 1 })),
    turnQueueRemove: vi.fn(async () => ({ ok: true, removed: 'x' })),
    sessionFork: vi.fn(async () => ({ newSessionId: 's2' })),
    sessionRename: vi.fn(async () => ({ ok: true })),
    sessionDelete: vi.fn(async () => ({ ok: true })),
    sessionUpdate: vi.fn(async () => ({ ok: true })),
    approvalDecide: vi.fn(async () => ({ ok: true })),
    approvalListPending: vi.fn(async () => ({ items: [] })),
    checkpointList: vi.fn(async () => ({ items: [] })),
    checkpointRestore: vi.fn(async () => ({ ok: true })),
    contextStatus: vi.fn(async () => ({ budget: {} })),
    agentTaskStatus: vi.fn(async () => null),
  },
  onWaterNotification: vi.fn((m: string, h: any) => {
    notificationHandlers.set(m, h)
    return () => notificationHandlers.delete(m)
  }),
}))

import { useWater } from '../useWater'
import { waterApi } from '../../api/water'
import { pushNotification } from '../useNotifications'

function dispatch(method: string, params: any) {
  notificationHandlers.get(method)?.(params)
}

// ── 统一 envelope 夹具（TimelineEvent；payload={status, content}，turn 事件除外）──

function itemEvent(sessionId: string, eventSeq: number, kind: string, content: any, opts: {
  turnId?: string; phase?: string; revision?: number; status?: string; ts?: number
} = {}) {
  return {
    sessionId, eventSeq, kind,
    ...(opts.turnId != null ? { turnId: opts.turnId } : {}),
    phase: opts.phase ?? 'completed',
    revision: opts.revision ?? 0,
    payload: { status: opts.status ?? 'completed', content },
    ts: opts.ts ?? 1,
  }
}

function turnEvent(sessionId: string, eventSeq: number, turnId: string, phase: 'started' | 'completed', payload: any) {
  return {
    sessionId, eventSeq, turnId, kind: 'turn', phase, revision: phase === 'started' ? 0 : 1,
    payload, ts: 1,
  }
}

function page(entries: any[], snapshotSeq: number, hasMore = false) {
  return { entries: entries.map((e) => ({ ...e, phase: 'snapshot' })), snapshotSeq, hasMore }
}

describe('useWater 统一时间线消费', () => {
  beforeAll(async () => {
    // 模块级 rootPath 首次设置（触发一次列表订阅链）+ 通知注册；此后各用例
    // resetState 清控制器（setRootPath 同值 no-op，不再隐式发订阅）
    const w = useWater()
    w.ensureSubscribed()
    w.setRootPath('D:\\proj')
    await new Promise((r) => setTimeout(r, 0))
  })

  beforeEach(async () => {
    vi.clearAllMocks() // mock.calls 跨用例累积（vitest 未开 clearMocks）——逐用例清零
    localStorage.removeItem('water:subIdNext') // 订阅 ID 计数器逐用例重置（确定性发号）
    const w = useWater()
    w.resetState()
    w.ensureSubscribed()
    await new Promise((r) => setTimeout(r, 0))
  })

  it('turn 生命周期（envelope）驱动 generating', () => {
    const w = useWater()
    dispatch('water/onTurnStarted', turnEvent('s1', 1, 't1', 'started', { source: 'user' }))
    expect(w.generatingOf('s1')).toBe(true)
    dispatch('water/onTurnCompleted', turnEvent('s1', 5, 't1', 'completed', { status: 'completed', stopReason: 'end_turn' }))
    expect(w.generatingOf('s1')).toBe(false)
  })

  it('todos 事件更新清单镜像（全量覆写；空数组清空；未推送会话空清单）', () => {
    const w = useWater()
    dispatch('water/onSessionEvent', { sessionId: 's1', kind: 'todos', todos: [
      { content: '探索代码', status: 'completed', priority: 'high' },
      { content: '实现工具', status: 'in_progress', priority: 'medium' },
      { content: '验证', status: 'pending', priority: 'low' },
    ] })
    expect(w.todosOf('s1')).toHaveLength(3)
    expect(w.todosOf('s1')[0].status).toBe('completed')
    expect(w.todosOf('s9')).toEqual([])
    dispatch('water/onSessionEvent', { sessionId: 's1', kind: 'todos', todos: [] })
    expect(w.todosOf('s1')).toEqual([])
  })

  it('bashJobDone 实时驱动后台 bash 卡；jobId 重复事件只投影/通知一次', () => {
    const w = useWater()
    dispatch('water/onItemCompleted', itemEvent('s1', 7, 'toolCall', {
      toolUseId: 'tu-bash', tool: 'bash', args: { command: 'npm test', background: true },
      result: { isOk: true, summary: 'bash 后台启动 ✓' },
    }, { turnId: 't1', ts: 100 }))
    expect(w.bashJobsOf('s1')[0]).toMatchObject({ status: 'running', callId: 'wa-s1-tu-bash' })

    const event = {
      sessionId: 's1', kind: 'bashJobDone', jobId: 'job-1', turnId: 't1',
      callId: 'wa-s1-tu-bash', status: 'timeout', exitCode: null, next: 42, ts: 200,
    }
    dispatch('water/onSessionEvent', event)
    dispatch('water/onSessionEvent', { ...event, status: 'succeeded', exitCode: 0 })
    const jobs = w.bashJobsOf('s1')
    expect(jobs).toHaveLength(1)
    expect(jobs[0]).toMatchObject({ jobId: 'job-1', status: 'timeout', next: 42, seq: 7 })
    expect(vi.mocked(pushNotification)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(pushNotification).mock.calls[0][1]).toContain('超时')
  })

  it('软等待 promotion 实时投影不依赖 background，doneByCall 原位关联同一工具卡', () => {
    const w = useWater()
    dispatch('water/onItemCompleted', itemEvent('s1', 8, 'toolCall', {
      toolUseId: 'tu-soft', tool: 'bash', args: { command: 'npm test', foregroundWaitSecs: 1 },
      result: { isOk: true, summary: 'bash ✓（0）', running: true, jobId: 'job-soft' },
    }, { turnId: 't1', ts: 100 }))
    expect(w.bashJobsOf('s1')[0]).toMatchObject({
      status: 'running', jobId: 'job-soft', callId: 'wa-s1-tu-soft', seq: 8,
    })

    dispatch('water/onSessionEvent', {
      sessionId: 's1', kind: 'bashJobDone', jobId: 'job-soft', turnId: 't1',
      callId: 'wa-s1-tu-soft', status: 'succeeded', exitCode: 0, next: 42, ts: 200,
    })
    expect(w.bashJobsOf('s1')).toHaveLength(1)
    expect(w.bashJobsOf('s1')[0]).toMatchObject({
      status: 'succeeded', jobId: 'job-soft', callId: 'wa-s1-tu-soft', seq: 8,
    })
  })

  it('冷启动从 bashJobDone 持久 trace 对账并接续软等待卡，不为历史事件重复弹通知', async () => {
    const w = useWater()
    vi.mocked(waterApi.sessionGetEntries).mockResolvedValueOnce({ entries: [{
      op: 'bashJobDone', jobId: 'job-cold', sessionId: 's1', turnId: 't1',
      callId: 'wa-s1-tu-cold', status: 'stopped', exitCode: null, next: 9, ts: 200,
    }] } as any)
    await w.openSession('s1')
    expect(w.bashJobsOf('s1')[0]).toMatchObject({ jobId: 'job-cold', status: 'stopped' })
    dispatch('water/onItemCompleted', itemEvent('s1', 8, 'toolCall', {
      toolUseId: 'tu-cold', tool: 'bash', args: { command: 'cargo test', foregroundWaitSecs: 1 },
      result: { isOk: true, summary: 'bash 后台启动 ✓' },
    }, { turnId: 't1', ts: 100 }))
    expect(w.bashJobsOf('s1')[0]).toMatchObject({ jobId: 'job-cold', status: 'stopped', seq: 8 })
    expect(vi.mocked(pushNotification)).not.toHaveBeenCalled()
  })

  it('排队接力起跑：队列镜像出队首；user 条目由时间线登记（带 turnId）', async () => {
    const w = useWater()
    dispatch('water/onItemStarted', itemEvent('s1', 1, 'text', { text: '首轮' }, { turnId: 't0' }))
    await w.queue('s1', '排队消息 A')
    await w.queue('s1', '排队消息 B')
    expect(w.queueOf('s1')).toEqual(['排队消息 A', '排队消息 B'])
    // relay 语义：user 条目（时间线登记）→ turn started(source=queued)
    dispatch('water/onItemCompleted', itemEvent('s1', 10, 'user', { text: '排队消息 A' }, { turnId: 't9' }))
    dispatch('water/onTurnStarted', turnEvent('s1', 11, 't9', 'started', { source: 'queued' }))
    expect(w.queueOf('s1')).toEqual(['排队消息 B']) // 出队首
    const u = w.itemsOf('s1').find((i) => i.type === 'user')
    expect(u?.content.text).toBe('排队消息 A')
    expect(u?.turnId).toBe('t9')
  })

  it('removeQueued：乐观移除 + 镜像同步；后端失败回滚', async () => {
    const w = useWater()
    await w.queue('s1', 'A')
    await w.queue('s1', 'B')
    await w.queue('s1', 'C')
    await w.removeQueued('s1', 1)
    expect(waterApi.turnQueueRemove).toHaveBeenCalledWith('s1', 1)
    expect(w.queueOf('s1')).toEqual(['A', 'C'])
    // 失败回滚
    ;(waterApi.turnQueueRemove as any).mockRejectedValueOnce(new Error('down'))
    await expect(w.removeQueued('s1', 0)).rejects.toThrow('down')
    expect(w.queueOf('s1')).toEqual(['A', 'C'])
    // 越界 no-op
    await w.removeQueued('s1', 9)
    expect(w.queueOf('s1')).toEqual(['A', 'C'])
  })

  it('text 三段式（envelope）：started→delta 全量替换→completed 权威（同 eventSeq 按 revision）', () => {
    const w = useWater()
    dispatch('water/onItemStarted', itemEvent('s1', 2, 'text', { text: '' }, { turnId: 't1', phase: 'started', status: 'streaming' }))
    dispatch('water/onItemDelta', itemEvent('s1', 2, 'text', { text: '你好' }, { turnId: 't1', phase: 'delta', status: 'streaming', revision: 1 }))
    dispatch('water/onItemDelta', itemEvent('s1', 2, 'text', { text: '你好世界' }, { turnId: 't1', phase: 'delta', status: 'streaming', revision: 2 }))
    let items = w.itemsOf('s1')
    expect(items).toHaveLength(1)
    expect(items[0].content.text).toBe('你好世界') // delta 携当前完整载荷
    expect(items[0].status).toBe('streaming')
    dispatch('water/onItemCompleted', itemEvent('s1', 2, 'text', { text: '你好世界！' }, { turnId: 't1', revision: 3 }))
    items = w.itemsOf('s1')
    expect(items[0].status).toBe('completed')
    expect(items[0].content.text).toBe('你好世界！') // completed 全量权威覆盖
    expect(items[0].itemId).toBe('ev-2')
  })

  it('approvalRequested 进 pending，decide 后出 pending', async () => {
    const w = useWater()
    dispatch('water/onApprovalRequested', { sessionId: 's1', approvalId: 'a1', tool: 'write', argsSummary: '{"path":"a.rs"}', risk: 'b' })
    expect(w.pendingApprovals.value).toHaveLength(1)
    expect(w.pendingApprovals.value[0].approvalId).toBe('a1')
    await w.decide('a1', 'allow')
    expect(w.pendingApprovals.value).toHaveLength(0)
  })

  // M3 复核 #4：decide AlreadyResolved（对齐 mobile）
  it('decide AlreadyResolved（-32102/门面包装形态）：移卡 + 非阻断提示 + 立即刷审批快照', async () => {
    const w = useWater()
    await w.reconcile() // 建立订阅控制器（审批快照通道）
    dispatch('water/onApprovalRequested', { sessionId: 's1', approvalId: 'a1', tool: 'write', argsSummary: '{}', risk: 'b' })
    expect(w.pendingApprovals.value).toHaveLength(1)
    // 门面转发后 code 可能包成 -32119、-32102 只内嵌 message——两种形态都识别
    vi.mocked(waterApi.approvalDecide).mockRejectedValueOnce(
      Object.assign(new Error('internal: -32102: approval already resolved: {"decision":"deny"}'), { code: -32119 }))
    vi.mocked(waterApi.sessionListApprovals).mockClear()
    await expect(w.decide('a1', 'allow')).resolves.toBeUndefined() // 非阻断：不抛出
    expect(w.pendingApprovals.value).toHaveLength(0) // 移卡
    expect(pushNotification).toHaveBeenCalledWith('info', '该审批已被处理（其他端/超时已决议）', expect.anything())
    await vi.waitFor(() => expect(waterApi.sessionListApprovals).toHaveBeenCalled()) // 立即刷审批快照
  })

  it('decide 在途去重：同 approvalId 并发只发一次 RPC（终审 Important#1）', async () => {
    const w = useWater()
    vi.mocked(waterApi.approvalDecide).mockClear() // 前序用例已累积调用计数，清零后再断言本用例
    dispatch('water/onApprovalRequested', { sessionId: 's1', approvalId: 'a1', tool: 'write', argsSummary: '{}', risk: 'b' })
    // 挂起第一个 RPC 决策面，模拟 ApprovalCard/ApprovalFloat 并存期间的并发第二次 decide
    let resolveFirst!: (v: unknown) => void
    const first = new Promise((r) => { resolveFirst = r })
    vi.mocked(waterApi.approvalDecide).mockImplementationOnce(() => first)
    const p1 = w.decide('a1', 'allow')
    const p2 = w.decide('a1', 'deny') // 并发重复（连按/双击/双决策面）：应被在途去重
    expect(waterApi.approvalDecide).toHaveBeenCalledTimes(1)
    resolveFirst({ ok: true })
    await p1
    await p2
    expect(waterApi.approvalDecide).toHaveBeenCalledTimes(1) // 去重生效，仍只一次
    expect(w.pendingApprovals.value).toHaveLength(0)
  })

  it('他端已决：toolCall completed（envelope）带 approval 时清 pending + 聚合工具时间线', () => {
    const w = useWater()
    dispatch('water/onApprovalRequested', { sessionId: 's1', approvalId: 'a1', tool: 'write', argsSummary: '{}', risk: 'b' })
    dispatch('water/onItemCompleted', itemEvent('s1', 3, 'toolCall', {
      tool: 'write', args: {}, risk: 'b',
      approval: { approvalId: 'a1', decision: 'allow' },
      result: { isOk: true, summary: 'ok', truncated: false },
    }, { turnId: 't1' }))
    expect(w.pendingApprovals.value).toHaveLength(0)
    expect(w.toolEvents.value[w.toolEvents.value.length - 1]?.tool).toBe('write')
  })

  it('user_cancel 清空队列镜像', async () => {
    const w = useWater()
    await w.queue('s1', '任务一')
    dispatch('water/onTurnCompleted', turnEvent('s1', 2, 't1', 'completed', { status: 'interrupted', stopReason: 'user_cancel' }))
    expect(w.queueOf('s1')).toEqual([])
  })

  it('onSessionEvent：titleChanged 改标题、sessionClosed 移除', () => {
    const w = useWater()
    w.sessions.value = [
      { sessionId: 's1', rootPath: 'D:\\proj', title: '旧', posture: 'agent', model: 'm', createdAt: 1, lastActiveAt: 1, state: 'active', isSubagent: false },
    ] as any
    dispatch('water/onSessionEvent', { sessionId: 's1', kind: 'titleChanged', title: '新标题' })
    expect(w.sessions.value[0].title).toBe('新标题')
    dispatch('water/onSessionEvent', { sessionId: 's1', kind: 'sessionClosed' })
    expect(w.sessions.value).toHaveLength(0)
  })

  it('退役的 rootChanged 不再改写会话目录或附加目录', () => {
    const w = useWater()
    w.sessions.value = [
      { sessionId: 's1', rootPath: 'D:\\proj', additionalRoots: ['D:\\shared'], title: '会话', posture: 'agent', model: 'm', createdAt: 1, lastActiveAt: 1, state: 'active', isSubagent: false },
    ] as any
    dispatch('session/onSessionEvent', { sessionId: 's1', kind: 'rootChanged', rootPath: 'D:\\other' })
    expect(w.sessions.value[0]).toMatchObject({ rootPath: 'D:\\proj', additionalRoots: ['D:\\shared'] })
  })

  it('usage 事件入时间线（turn 终态事件融合 stopReason/durationMs）', async () => {
    const w = useWater()
    dispatch('water/onItemStarted', itemEvent('s1', 1, 'text', { text: '' }, { turnId: 't1', phase: 'started', status: 'streaming' }))
    dispatch('water/onTurnStarted', turnEvent('s1', 2, 't1', 'started', { source: 'user' }))
    await new Promise((r) => setTimeout(r, 20))
    dispatch('water/onItemCompleted', itemEvent('s1', 3, 'usage', { inputTokens: 1204, outputTokens: 3412 }, { turnId: 't1', ts: Date.now() }))
    dispatch('water/onTurnCompleted', turnEvent('s1', 4, 't1', 'completed', { status: 'completed', stopReason: 'end_turn', usage: { inputTokens: 1204, outputTokens: 3412 } }))
    const items = w.itemsOf('s1')
    const usage = items[items.length - 1]
    expect(usage.type).toBe('usage')
    expect(usage.itemId).toBe('ev-3')
    expect(usage.status).toBe('completed')
    expect(usage.content.inputTokens).toBe(1204)
    expect(usage.content.outputTokens).toBe(3412)
    expect(usage.content.stopReason).toBe('end_turn')
    expect(usage.content.durationMs).toBeGreaterThan(0)
  })

  it('compaction 事件入时间线（kind=compaction；不再本地合成）', () => {
    const w = useWater()
    dispatch('water/onItemStarted', itemEvent('s1', 1, 'text', { text: 'x' }, { turnId: 't1' }))
    dispatch('water/onItemCompleted', itemEvent('s1', 2, 'compaction', { droppedMessages: 14, hasSummary: true }, { turnId: 't1' }))
    const comp = w.itemsOf('s1').find((i) => i.type === 'compaction')
    expect(comp).toBeTruthy()
    expect(comp!.content.dropped).toBe(14)
    expect(comp!.status).toBe('completed')
  })

  // ② 持久化/降级映射：persisted 透传（自动）；manual 恒视为已生效；降级 error 透传
  it('compaction 映射 persisted/error（② 自动压缩持久化）', () => {
    const w = useWater()
    dispatch('water/onItemCompleted', itemEvent('s1', 1, 'compaction',
      { droppedMessages: 5, hasSummary: true, persisted: true }, { turnId: 't1' }))
    dispatch('water/onItemCompleted', itemEvent('s1', 2, 'compaction',
      { droppedMessages: 0, hasSummary: false, persisted: false, error: '摘要失败（含重试）: x' }, { turnId: 't1' }))
    dispatch('water/onItemCompleted', itemEvent('s1', 3, 'compaction',
      { droppedMessages: 3, hasSummary: true, manual: true }, { turnId: 't1' }))
    const items = w.itemsOf('s1').filter((i) => i.type === 'compaction')
    expect(items[0].content.persisted).toBe(true)
    expect(items[1].content.persisted).toBe(false)
    expect(items[1].content.error).toContain('摘要失败')
    // manual 恒视为已生效
    expect(items[2].content.persisted).toBe(true)
  })

  it('notice(llmRetry) 事件投影为 retry 提示条；未装载会话静默忽略旧 onSessionEvent 合成路径', () => {
    const w = useWater()
    dispatch('water/onItemStarted', itemEvent('s1', 1, 'text', { text: 'x' }, { turnId: 't1' }))
    dispatch('water/onItemCompleted', itemEvent('s1', 2, 'notice', {
      noticeKind: 'llmRetry', attempt: 1, maxAttempts: 2, code: -32085, message: 'stream interrupted: HTTP 503', delayMs: 1000,
    }, { turnId: 't1' }))
    const retry = w.itemsOf('s1').find((i) => i.type === 'retry')
    expect(retry).toBeTruthy()
    expect(retry!.content.attempt).toBe(1)
    expect(retry!.content.maxAttempts).toBe(2)
    expect(retry!.content.code).toBe(-32085)
    expect(retry!.content.delayMs).toBe(1000)
    expect(retry!.status).toBe('completed')
  })

  it('agentLost turn 终态投影中断标记（对齐旧 trace 融合语义）', () => {
    const w = useWater()
    dispatch('water/onItemStarted', itemEvent('s1', 1, 'text', { text: '答到一半' }, { turnId: 't1' }))
    dispatch('water/onItemCompleted', itemEvent('s1', 2, 'turn', {}, { turnId: 't1' })) // 占位（无 started 的终态）
    dispatch('water/onTurnCompleted', turnEvent('s1', 2, 't1', 'completed', { status: 'agentLost' }))
    const items = w.itemsOf('s1')
    expect(items[items.length - 1].type).toBe('interrupted')
    expect(items[items.length - 1].content.reason).toBe('agentLost')
  })

  it('openSession 先声明详情集合再读尾页（§5.2 首载顺序；getTimeline 携带句柄）', async () => {
    const w = useWater()
    await w.openSession('s1')
    expect(waterApi.sessionDetailSubscribe).toHaveBeenCalledWith(expect.objectContaining({ sessionIds: ['s1'] }))
    expect(waterApi.getTimeline).toHaveBeenCalledWith('s1', { limit: 100 }, expect.any(Number))
    expect(vi.mocked(waterApi.sessionDetailSubscribe).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(waterApi.getTimeline).mock.invocationCallOrder[0])
  })

  it('尾页快照替换历史窗口，保留 eventSeq > snapshotSeq 的 live 条目', async () => {
    const w = useWater()
    // 先有 live 条目 seq 3（流式中）
    dispatch('water/onItemStarted', itemEvent('s1', 3, 'text', { text: '尚未落盘' }, { turnId: 't1', phase: 'started', status: 'streaming' }))
    vi.mocked(waterApi.getTimeline).mockResolvedValueOnce(page([
      itemEvent('s1', 1, 'user', { text: '问' }, { turnId: 't1' }),
      itemEvent('s1', 2, 'text', { text: '已落盘' }, { turnId: 't1' }),
    ], 2))
    await w.openSession('s1')
    expect(w.itemsOf('s1').map((i) => i.content.text ?? '')).toEqual(['问', '已落盘', '尚未落盘'])
  })

  it('快照和迟到通知按 eventSeq+revision 幂等（旧 revision 不回退内容）', async () => {
    const w = useWater()
    vi.mocked(waterApi.getTimeline).mockResolvedValueOnce(page([
      itemEvent('s1', 9, 'text', { text: '最终内容' }, { turnId: 't1', revision: 2 }),
    ], 9))
    await w.openSession('s1')
    dispatch('water/onItemCompleted', itemEvent('s1', 9, 'text', { text: '最终内容' }, { turnId: 't1', revision: 2 }))
    dispatch('water/onItemDelta', itemEvent('s1', 9, 'text', { text: '旧内容' }, { turnId: 't1', phase: 'delta', status: 'streaming', revision: 1 }))
    const items = w.itemsOf('s1')
    expect(items).toHaveLength(1)
    expect(items[0].content.text).toBe('最终内容')
  })

  it('旧信封通知（无 eventSeq/revision）不作为第二条协议路径应用', () => {
    const w = useWater()
    dispatch('water/onItemDelta', { sessionId: 's1', itemId: 'old', delta: { kind: 'text', text: '旧协议' } })
    dispatch('water/onItemStarted', { sessionId: 's1', turnId: 't1', item: { itemId: 'old', type: 'text', status: 'streaming', content: { text: '旧条目' } } })
    dispatch('water/onTurnStarted', { sessionId: 's1', turnId: 't-old', source: 'user' })
    expect(w.itemsOf('s1')).toEqual([])
    expect(w.generatingOf('s1')).toBe(false)
  })

  it('loadOlder 用当前最小 eventSeq 作 beforeEventSeq；不推进恢复边界', async () => {
    const w = useWater()
    vi.mocked(waterApi.getTimeline).mockResolvedValueOnce(page([
      itemEvent('s1', 3, 'text', { text: 'c' }, { turnId: 't3' }),
    ], 3, true))
    await w.openSession('s1')
    vi.mocked(waterApi.getTimeline).mockResolvedValueOnce(page([
      itemEvent('s1', 1, 'text', { text: 'a' }, { turnId: 't1' }),
      itemEvent('s1', 2, 'text', { text: 'b' }, { turnId: 't2' }),
    ], 99, true)) // before 页响应的高水位已被新事件推进——不得据此推进恢复边界
    await w.loadOlder('s1')
    expect(waterApi.getTimeline).toHaveBeenLastCalledWith('s1', { beforeEventSeq: 3, limit: 100 }, expect.any(Number))
    expect(w.itemsOf('s1').map((i) => i.content.text)).toEqual(['a', 'b', 'c'])
    expect(w.hasMoreOlderOf('s1')).toBe(true)

    // 下一次恢复仍从首载边界 3 续拉（未被 before 页的 99 污染）
    vi.mocked(waterApi.getTimeline).mockResolvedValueOnce(page([itemEvent('s1', 4, 'text', { text: 'd' }, { turnId: 't4' })], 4))
    await w.reconcile()
    const afterCalls = vi.mocked(waterApi.getTimeline).mock.calls.filter(([sid, q]: any[]) => sid === 's1' && q?.afterEventSeq != null)
    expect(afterCalls[afterCalls.length - 1]![1]!.afterEventSeq).toBe(3)
  })

  it('恢复 after 多页逐页续拉（after=170 而非直接 200），只有最后一页推进 snapshotSeq', async () => {
    const w = useWater()
    vi.mocked(waterApi.getTimeline).mockImplementation(async (_sid: string, q: any) => {
      if (q?.afterEventSeq === 120) {
        return page(Array.from({ length: 50 }, (_, i) => itemEvent('s1', 121 + i, 'text', { text: `x${121 + i}` })), 200, true)
      }
      if (q?.afterEventSeq === 170) {
        return page(Array.from({ length: 30 }, (_, i) => itemEvent('s1', 171 + i, 'text', { text: `x${171 + i}` })), 200)
      }
      return page([itemEvent('s1', 120, 'text', { text: 'tail' })], 120, true)
    })
    await w.openSession('s1')
    await w.reconcile()
    const afterCalls = vi.mocked(waterApi.getTimeline).mock.calls.filter(([sid, q]: any[]) => sid === 's1' && q?.afterEventSeq != null)
    expect(afterCalls.map(([, q]: any[]) => q.afterEventSeq)).toEqual([120, 170]) // 不直接跳 200
    expect(w.itemsOf('s1')).toHaveLength(81) // 120 + 121..200
  })

  it('reconcile：opened 会话（含 running 与后台）详情集合重订 + afterEventSeq 恢复', async () => {
    const w = useWater()
    await w.openSession('s1')
    await w.openSession('s2')
    dispatch('water/onTurnStarted', turnEvent('s1', 5, 't1', 'started', { source: 'user' }))
    ;(waterApi.turnStatus as any).mockImplementation(async (sid: string) =>
      sid === 's1' ? { status: 'running' } : { status: 'idle' })
    ;(waterApi.getTimeline as any).mockClear()
    ;(waterApi.sessionDetailSubscribe as any).mockClear()
    await w.reconcile()
    expect(w.generatingOf('s1')).toBe(true) // running：本地订阅仍活，不动流式状态
    expect(w.generatingOf('s2')).toBe(false)
    // 详情集合重订：当前打开会话完整集合整体替换（新 ID）
    expect(waterApi.sessionDetailSubscribe).toHaveBeenCalledWith(expect.objectContaining({ sessionIds: ['s1', 's2'] }))
    // s1（running）与 s2（后台）都增量补拉（携详情句柄）
    expect(waterApi.getTimeline).toHaveBeenCalledWith('s1', expect.objectContaining({ afterEventSeq: expect.any(Number) }), expect.any(Number))
    expect(waterApi.getTimeline).toHaveBeenCalledWith('s2', expect.objectContaining({ afterEventSeq: expect.any(Number) }), expect.any(Number))
    // 快照范围外 busy 会话（s1 不在空快照内）保留 turnStatus 仅 sessionId 查询兜底
    expect(waterApi.turnStatus).toHaveBeenCalledWith('s1', {})
  })

  it('reconcile：turnStatus 迟到响应不得覆盖其后到达的新 turn 事件', async () => {
    const w = useWater()
    const status = new Promise((r) => setTimeout(() => r({ status: 'running' }), 20))
    ;(waterApi.turnStatus as any).mockReturnValue(status)
    dispatch('water/onTurnStarted', turnEvent('s1', 1, 't1', 'started', { source: 'user' }))
    w.openedSessionIds.value = new Set(['s1'])
    const reconciling = w.reconcile()
    // 查询在途期间终态事件到达——迟到的 running 响应不得复活 generating
    dispatch('water/onTurnCompleted', turnEvent('s1', 9, 't1', 'completed', { status: 'completed', stopReason: 'end_turn' }))
    await reconciling
    expect(w.generatingOf('s1')).toBe(false)
  })

  it('reconcile：无 rootPath（首次登录未开工作区）按新语义订阅 ""（仅无目录会话）', async () => {
    const w = useWater()
    w.setRootPath('')
    vi.mocked(waterApi.sessionList).mockClear()
    vi.mocked(waterApi.sessionListSubscribe).mockClear()
    await w.reconcile()
    // 旧全量 session/list 兜底不被触发；新订阅以三态 '' 建立
    expect(waterApi.sessionList).not.toHaveBeenCalled()
    expect(waterApi.sessionListSubscribe).toHaveBeenCalledWith(
      expect.objectContaining({ viewKey: 'water-sessions', rootPath: '' }),
    )
    w.setRootPath('D:\\proj') // 还原给后续用例
  })

  it('旧后端 method-not-found：显式升级提示，不回退 getEntries', async () => {
    const w = useWater()
    const err: any = new Error('Method not found: session/getTimeline')
    err.code = -32601
    vi.mocked(waterApi.getTimeline).mockRejectedValueOnce(err)
    await w.openSession('s9')
    expect(w.errorBySession.value.s9).toBe('后端不支持统一时间线，请升级')
    expect((waterApi as any).getEntries).toBeUndefined()
  })

  // 终审 Important#3：迟到尾页响应不得回退窗口内更高 revision（含 completed
  // 终态）；窗口内页未含的本地条目删除（快照为权威——成员资格按页，内容按 revision）
  it('迟到尾页不回退更高 revision；窗口内页未含的本地条目删除', async () => {
    const w = useWater()
    // 本地已有：seq 1（窗口内、页将不含——须删除）、seq 2 revision 3 completed
    dispatch('water/onItemCompleted', itemEvent('s1', 1, 'text', { text: '已被快照移除' }, { turnId: 't0' }))
    dispatch('water/onItemCompleted', itemEvent('s1', 2, 'text', { text: '最终内容' }, { turnId: 't1', revision: 3 }))
    // 迟到的尾页响应：窗口内 seq 2 只带旧 revision 1（streaming）
    vi.mocked(waterApi.getTimeline).mockResolvedValueOnce(page([
      itemEvent('s1', 2, 'text', { text: '旧流式内容' }, { turnId: 't1', revision: 1, status: 'streaming' }),
    ], 2))
    await w.openSession('s1')
    const items = w.itemsOf('s1')
    // 窗口内页未含的 seq 1 删除（快照为权威）；seq 2 内容与终态不被迟到页回退
    expect(items).toHaveLength(1)
    expect(items[0].content.text).toBe('最终内容')
    expect(items[0].status).toBe('completed')
  })

  // 终审 Important#3（捆绑）：loadTimeline 非 -32601 读失败路由到 errorBySession
  //（此前仅 console.warn——用户看不到任何失败提示）
  it('loadTimeline 非 -32601 读失败路由到 errorBySession', async () => {
    const w = useWater()
    vi.mocked(waterApi.getTimeline).mockRejectedValueOnce(new Error('connection reset'))
    await w.openSession('s8')
    expect(w.errorBySession.value.s8).toContain('connection reset')
    expect(w.errorBySession.value.s8).toContain('时间线读取失败')
  })

  it('refreshPendingApprovals 失败静默不抛（WaterActivityView onMounted 裸挂安全）', async () => {
    const w = useWater()
    await w.reconcile() // 建立订阅控制器
    vi.mocked(waterApi.sessionListApprovals).mockRejectedValueOnce(new Error('Connection closed'))
    await expect(w.refreshPendingApprovals()).resolves.toBeUndefined()
    expect(w.pendingApprovals.value).toHaveLength(0)
  })

  it('审批补拉（订阅模式）：审批快照按订阅句柄拉取（root 过滤已定格在订阅槽）', async () => {
    const w = useWater()
    await w.reconcile()
    await w.refreshPendingApprovals()
    expect(waterApi.sessionListApprovals).toHaveBeenLastCalledWith(
      expect.objectContaining({ viewKey: 'water-sessions', subscriptionId: expect.any(Number) }),
    )
  })
})

// ── 子代理可见性：task 卡 live 观测 + water/onSessionEvent 三事件（subagentSpawned/
// subagentDone/taskDone）→ subagentTasksOf 派生（看板 + 后台卡实时状态）──
describe('useWater 子代理分派跟踪', () => {
  const bgArgs = { type: 'explore', task: '扫描会话模块', background: true }
  const tick = () => new Promise((r) => setTimeout(r, 0))

  beforeEach(async () => {
    vi.clearAllMocks()
    localStorage.removeItem('water:subIdNext')
    const w = useWater()
    w.resetState()
    w.ensureSubscribed()
    await new Promise((r) => setTimeout(r, 0))
  })

  it('后台派发：spawning → running（子会话关联 + meta 补齐入列）→ subagentDone 即完成 → taskDone 补 taskId', async () => {
    const w = useWater()
    vi.mocked(waterApi.sessionGet).mockResolvedValueOnce({
      session: {
        sessionId: 'sub-1', rootPath: 'D:\\proj', title: 'explore: 扫描会话模块', posture: 'agent', model: 'm',
        createdAt: 1, lastActiveAt: 9, state: 'active', isSubagent: true, parentId: 's1',
      },
    })
    dispatch('water/onItemStarted', itemEvent('s1', 5, 'toolCall', { tool: 'task', args: bgArgs, risk: 'a' }, { turnId: 't1', phase: 'started', status: 'streaming' }))
    dispatch('water/onItemCompleted', itemEvent('s1', 5, 'toolCall', {
      tool: 'task', args: bgArgs, risk: 'a', result: { isOk: true, summary: '后台派发 explore', truncated: false },
    }, { turnId: 't1', revision: 1 }))
    let [e] = w.subagentTasksOf('s1')
    expect(e).toMatchObject({ seq: 5, kind: 'explore', task: '扫描会话模块', background: true, status: 'spawning' })

    dispatch('water/onSessionEvent', { sessionId: 'sub-1', kind: 'subagentSpawned', parentId: 's1', subagentKind: 'explore' })
    ;[e] = w.subagentTasksOf('s1')
    expect(e).toMatchObject({ status: 'running', subSessionId: 'sub-1' })
    await tick()
    expect(waterApi.sessionGet).toHaveBeenCalledWith('sub-1')
    expect(w.subagentTasksOf('s1')[0].title).toBe('explore: 扫描会话模块')
    // 侧栏即时可见：同工作区子会话补入列表（带 isSubagent，SessionRow 出「子代理」徽标）
    expect(w.sessions.value.find((s) => s.sessionId === 'sub-1')?.isSubagent).toBe(true)

    dispatch('water/onSessionEvent', { sessionId: 'sub-1', kind: 'subagentDone', stopReason: 'end_turn' })
    ;[e] = w.subagentTasksOf('s1')
    expect(e.status).toBe('done')
    expect(e.doneAt).toBeGreaterThanOrEqual(e.startedAt)

    dispatch('water/onSessionEvent', { sessionId: 's1', kind: 'taskDone', taskId: 'bg-1234abcd', subagentKind: 'explore', outcome: 'done' })
    expect(w.subagentTasksOf('s1')).toHaveLength(1)
    expect(w.subagentTasksOf('s1')[0]).toMatchObject({ status: 'done', taskId: 'bg-1234abcd', outcome: 'done' })
  })

  it('taskDone(outcome=failed) → failed（subagentDone 未达也成立）；resetState 清空分派账', () => {
    const w = useWater()
    dispatch('water/onItemCompleted', itemEvent('s1', 7, 'toolCall', {
      tool: 'task', args: { type: 'review', task: '审查', background: true }, risk: 'a', result: { isOk: true, summary: '后台派发 review' },
    }, { turnId: 't1' }))
    dispatch('water/onSessionEvent', { sessionId: 'sub-r', kind: 'subagentSpawned', parentId: 's1', subagentKind: 'review' })
    dispatch('water/onSessionEvent', { sessionId: 's1', kind: 'taskDone', taskId: 'bg-0000ffff', subagentKind: 'review', outcome: 'failed' })
    expect(w.subagentTasksOf('s1')[0]).toMatchObject({ status: 'failed', outcome: 'failed', subSessionId: 'sub-r' })
    w.resetState()
    expect(w.subagentTasksOf('s1')).toEqual([])
  })

  it('续作（M3）：task_resume 卡入账、事件未到即有子会话入口；subagentResumed 起跑、携 taskRef/resume 的 Done 归续作卡，首跑条目不变', () => {
    const w = useWater()
    const card = (seq: number, toolUseId: string, tool: string, args: Record<string, unknown>, status: string, summary?: string) =>
      itemEvent('s1', seq, 'toolCall', {
        toolUseId, tool, args, risk: 'a',
        ...(summary != null ? { result: { isOk: true, summary, truncated: false } } : {}),
      }, { turnId: 't1', ...(status === 'streaming' ? { phase: 'started', status } : { revision: 1 }) })
    dispatch('water/onItemStarted', card(3, 'tu-3', 'task', { type: 'explore', task: '摸底' }, 'streaming'))
    dispatch('water/onSessionEvent', { sessionId: 'sub-1', kind: 'subagentSpawned', parentId: 's1', subagentKind: 'explore', task: '摸底', taskRef: { callId: 'wa-s1-tu-3' } })
    dispatch('water/onSessionEvent', { sessionId: 'sub-1', kind: 'subagentDone', parentId: 's1', stopReason: 'end_turn', outcome: 'done', taskRef: { callId: 'wa-s1-tu-3' } })
    dispatch('water/onItemCompleted', card(3, 'tu-3', 'task', { type: 'explore', task: '摸底' }, 'completed', 'task explore 完成'))
    dispatch('water/onItemStarted', card(4, 'tu-4', 'task_resume', { sessionId: 'sub-1', task: '按审查意见返工' }, 'streaming'))
    let [first, resumed] = w.subagentTasksOf('s1')
    expect(first).toMatchObject({ seq: 3, status: 'done' })
    expect(resumed).toMatchObject({ seq: 4, resume: true, status: 'spawning', subSessionId: 'sub-1' })

    dispatch('water/onSessionEvent', { sessionId: 'sub-1', kind: 'subagentResumed', parentId: 's1', subagentKind: 'explore', task: '按审查意见返工', taskRef: { callId: 'wa-s1-tu-4' }, resume: true })
    ;[first, resumed] = w.subagentTasksOf('s1')
    expect(resumed).toMatchObject({ status: 'running', kind: 'explore' })
    expect(first.status).toBe('done')

    dispatch('water/onSessionEvent', { sessionId: 'sub-1', kind: 'subagentDone', parentId: 's1', stopReason: 'end_turn', outcome: 'done', taskRef: { callId: 'wa-s1-tu-4' }, resume: true })
    ;[first, resumed] = w.subagentTasksOf('s1')
    expect(resumed).toMatchObject({ status: 'done', resume: true })
    expect(first).toMatchObject({ status: 'done', stopReason: 'end_turn' })
    expect(w.subagentTasksOf('s1')).toHaveLength(2)
  })

  it('快照页的历史 task 卡不登记分派事实（后台终态无从得知：不进看板、不显示执行中）', async () => {
    const w = useWater()
    vi.mocked(waterApi.getTimeline).mockResolvedValueOnce(page([
      itemEvent('s1', 3, 'toolCall', { tool: 'task', args: bgArgs, risk: 'a', result: { isOk: true, summary: '后台派发 explore' } }, { turnId: 't0' }),
    ], 3))
    await w.openSession('s1')
    expect(w.itemsOf('s1')).toHaveLength(1)
    expect(w.subagentTasksOf('s1')).toEqual([])
  })

  it('增量恢复页对账已登记事实的卡片终态（断连期间错过 onItemCompleted）', async () => {
    const w = useWater()
    vi.mocked(waterApi.getTimeline).mockResolvedValueOnce(page([], 0))
    await w.openSession('s1')
    dispatch('water/onItemStarted', itemEvent('s1', 4, 'toolCall', { tool: 'task', args: { type: 'explore', task: '读代码' }, risk: 'a' }, { turnId: 't1', phase: 'started', status: 'streaming' }))
    expect(w.subagentTasksOf('s1')[0].status).toBe('spawning')
    vi.mocked(waterApi.getTimeline).mockResolvedValueOnce(page([
      itemEvent('s1', 4, 'toolCall', { tool: 'task', args: { type: 'explore', task: '读代码' }, risk: 'a', result: { isOk: false, summary: 'error', error: '子代理异常终止（error）' } }, { turnId: 't1', revision: 2, status: 'failed' }),
    ], 4))
    await w.reconcile()
    expect(w.subagentTasksOf('s1')[0].status).toBe('failed')
  })

  it('未见 spawn 的 subagentDone 忽略；非 task 工具卡不登记', () => {
    const w = useWater()
    dispatch('water/onSessionEvent', { sessionId: 'sub-x', kind: 'subagentDone', stopReason: 'end_turn' })
    dispatch('water/onItemCompleted', itemEvent('s1', 2, 'toolCall', { tool: 'read', args: { path: 'a.ts' }, risk: 'a', result: { isOk: true, summary: 'ok' } }, { turnId: 't1' }))
    expect(w.subagentTrackBySession.value).toEqual({})
  })

  it('新后端载荷：taskRef 精确关联（逆序 spawn 不错配）+ Done 携 parentId/outcome + taskDone 子会话补跳转', () => {
    const w = useWater()
    const card = (seq: number, toolUseId: string, task: string, summary: string) => itemEvent('s1', seq, 'toolCall', {
      toolUseId, tool: 'task', args: { type: 'explore', task, background: true }, risk: 'a',
      result: { isOk: true, summary, truncated: false },
    }, { turnId: 't1' })
    dispatch('water/onItemCompleted', card(3, 'tu-a', '扫描 A', '后台派发 explore bg-aaaaaaaa'))
    dispatch('water/onItemCompleted', card(4, 'tu-b', '扫描 B', '后台派发 explore bg-bbbbbbbb'))
    // B 的子代理先起：taskRef（callId = wa-<父会话>-<toolUseId>）精确配到 B 卡（FIFO 会配到 A）
    dispatch('water/onSessionEvent', {
      sessionId: 'sub-B', kind: 'subagentSpawned', parentId: 's1', subagentKind: 'explore',
      taskRef: { callId: 'wa-s1-tu-b', taskId: 'bg-bbbbbbbb' }, task: '扫描 B',
    })
    let [a, b] = w.subagentTasksOf('s1')
    expect(a).toMatchObject({ seq: 3, status: 'spawning' })
    expect(b).toMatchObject({ seq: 4, status: 'running', subSessionId: 'sub-B' })
    // Done 携 parentId（直取父会话）+ outcome：精确关联可信 → 完成
    dispatch('water/onSessionEvent', {
      sessionId: 'sub-B', kind: 'subagentDone', parentId: 's1', stopReason: 'end_turn', outcome: 'done',
      taskRef: { callId: 'wa-s1-tu-b', taskId: 'bg-bbbbbbbb' },
    })
    ;[, b] = w.subagentTasksOf('s1')
    expect(b.status).toBe('done')
    // A 的 spawn 事件丢失（断连）：taskDone 携 subSessionId → A 卡获得跳转能力
    dispatch('water/onSessionEvent', {
      sessionId: 's1', kind: 'taskDone', taskId: 'bg-aaaaaaaa', subagentKind: 'explore', outcome: 'done',
      subSessionId: 'sub-A', stopReason: 'end_turn',
    })
    ;[a] = w.subagentTasksOf('s1')
    expect(a).toMatchObject({ seq: 3, status: 'done', subSessionId: 'sub-A', stopReason: 'end_turn' })
    expect(w.subagentTasksOf('s1')).toHaveLength(2)
  })

  // ── 重连对账（reconcile 尾段 agent/taskStatus）──
  const bgCard = (seq: number, task: string, summary: string) => itemEvent('s1', seq, 'toolCall', {
    tool: 'task', args: { type: 'explore', task, background: true }, risk: 'a', result: { isOk: true, summary, truncated: false },
  }, { turnId: 't1' })

  it('reconcile 对账：无终态后台条目经 agent/taskStatus——lost 失联停表 / done 补终态（子会话可跳转）/ running 保持；无 taskId 降级未知', async () => {
    const w = useWater()
    dispatch('water/onItemCompleted', bgCard(3, 'A', '后台派发 explore bg-0000000a'))
    dispatch('water/onItemCompleted', bgCard(4, 'B', '后台派发 explore bg-0000000b'))
    dispatch('water/onItemCompleted', bgCard(5, 'C', '后台派发 explore bg-0000000c'))
    dispatch('water/onItemCompleted', bgCard(6, 'D', '后台派发 explore')) // 旧格式：无 taskId
    dispatch('water/onSessionEvent', {
      sessionId: 'sub-a', kind: 'subagentSpawned', parentId: 's1', subagentKind: 'explore',
      taskRef: { taskId: 'bg-0000000a' }, task: 'A',
    })
    expect(w.subagentTasksOf('s1').map((e) => e.status)).toEqual(['running', 'spawning', 'spawning', 'spawning'])
    vi.mocked(waterApi.agentTaskStatus).mockResolvedValueOnce({ tasks: [
      { taskId: 'bg-0000000a', status: 'lost' },
      { taskId: 'bg-0000000b', status: 'done', result: '报告正文', subSessionId: 'sub-b', stopReason: 'end_turn' },
      { taskId: 'bg-0000000c', status: 'running' },
    ] })
    await w.reconcile()
    expect(waterApi.agentTaskStatus).toHaveBeenCalledTimes(1)
    expect(waterApi.agentTaskStatus).toHaveBeenCalledWith(['bg-0000000a', 'bg-0000000b', 'bg-0000000c'], 's1')
    const [a, b, c, d] = w.subagentTasksOf('s1')
    expect(a).toMatchObject({ seq: 3, status: 'lost', subSessionId: 'sub-a' })
    expect(a.doneAt).toBeUndefined() // 停表：终点未知，不给耗时
    expect(b).toMatchObject({ seq: 4, status: 'done', subSessionId: 'sub-b', stopReason: 'end_turn' })
    expect(c).toMatchObject({ seq: 5, status: 'spawning' })
    expect(d).toMatchObject({ seq: 6, status: 'unknown' })
    expect(d.doneAt).toBeUndefined()
    // 下一轮对账：失联/未知/终态不再查询，仅 running 者续查
    await w.reconcile()
    expect(vi.mocked(waterApi.agentTaskStatus).mock.calls[1]).toEqual([['bg-0000000c'], 's1'])
  })

  it('reconcile 对账：无后台条目不发查询；agent/taskStatus 失败（null——旧后端/断连）静默跳过，不当 lost', async () => {
    const w = useWater()
    dispatch('water/onItemCompleted', itemEvent('s1', 2, 'toolCall', { tool: 'task', args: { type: 'explore', task: '同步' }, risk: 'a' }, { turnId: 't1', status: 'streaming' }))
    await w.reconcile()
    expect(waterApi.agentTaskStatus).not.toHaveBeenCalled()
    dispatch('water/onItemCompleted', bgCard(3, 'A', '后台派发 explore bg-0000000a'))
    vi.mocked(waterApi.agentTaskStatus).mockResolvedValueOnce(null)
    await w.reconcile()
    expect(waterApi.agentTaskStatus).toHaveBeenCalledWith(['bg-0000000a'], 's1')
    expect(w.subagentTasksOf('s1').find((e) => e.seq === 3)?.status).toBe('spawning')
  })

  it('reconcile 对账：查询在途期间 resetState（关闭工作区）——迟到响应不回写', async () => {
    const w = useWater()
    dispatch('water/onItemCompleted', bgCard(3, 'A', '后台派发 explore bg-0000000a'))
    let resolve!: (v: any) => void
    vi.mocked(waterApi.agentTaskStatus).mockImplementationOnce(() => new Promise((r) => { resolve = r }))
    const reconciling = w.reconcile()
    await vi.waitFor(() => expect(waterApi.agentTaskStatus).toHaveBeenCalled())
    w.resetState()
    resolve({ tasks: [{ taskId: 'bg-0000000a', status: 'lost' }] })
    await reconciling
    expect(w.subagentTrackBySession.value).toEqual({})
  })

  it('openSessionTab(titleHint)：会话未入列时以标题提示开 tab', async () => {
    const w = useWater()
    const { onViewAction } = await import('../useEventBus')
    const seen: any[] = []
    const off = onViewAction((p: any) => seen.push(p))
    try {
      w.openSessionTab('sub-404', 'explore: 扫描会话模块')
      expect(seen[seen.length - 1]).toMatchObject({
        viewId: 'water-chat', action: 'open', params: { waterSessionId: 'sub-404', title: 'explore: 扫描会话模块' },
      })
    } finally {
      off?.()
    }
  })
})

// ── turn 纪元打戳 + todos 可见性（TodoBar 跨轮保留；分派纪元判据不变）──
describe('useWater turn 纪元与 todos/分派打戳', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    localStorage.removeItem('water:subIdNext')
    const w = useWater()
    w.resetState()
    w.ensureSubscribed()
    await new Promise((r) => setTimeout(r, 0))
  })

  it('onTurnStarted 纪元 +1（含排队接力）；todos 推送打当前纪元戳；数据不随退场清除', () => {
    const w = useWater()
    expect(w.turnSeqOf('s1')).toBe(0)
    dispatch('water/onTurnStarted', turnEvent('s1', 1, 't1', 'started', { source: 'user' }))
    expect(w.turnSeqOf('s1')).toBe(1)
    dispatch('water/onSessionEvent', { sessionId: 's1', kind: 'todos', todos: [
      { content: 'a', status: 'pending', priority: 'low' },
    ] })
    expect(w.todoTurnOf('s1')).toBe(1)
    // turn 完成：纪元不变（完成态保持展示到用户翻篇）
    dispatch('water/onTurnCompleted', turnEvent('s1', 9, 't1', 'completed', { status: 'completed', stopReason: 'end_turn' }))
    expect(w.turnSeqOf('s1')).toBe(1)
    // 新 turn（排队接力同样计数）→ 旧戳落后：未完成清单跨轮保留可见；数据保留
    dispatch('water/onTurnStarted', turnEvent('s1', 11, 't2', 'started', { source: 'queued' }))
    expect(w.turnSeqOf('s1')).toBe(2)
    expect(w.todoTurnOf('s1')).toBe(1)
    expect(w.todosOf('s1')).toHaveLength(1)
    expect(w.todosVisibleOf('s1')).toBe(true)
  })

  it('未完成清单跨轮保留；新推送打新戳原地更新；全部完成随新 turn 退场', () => {
    const w = useWater()
    dispatch('water/onTurnStarted', turnEvent('s1', 1, 't1', 'started', { source: 'user' }))
    dispatch('water/onSessionEvent', { sessionId: 's1', kind: 'todos', todos: [
      { content: 'a', status: 'completed', priority: 'low' },
      { content: 'b', status: 'in_progress', priority: 'low' },
    ] })
    dispatch('water/onTurnCompleted', turnEvent('s1', 9, 't1', 'completed', { status: 'completed', stopReason: 'end_turn' }))
    dispatch('water/onTurnStarted', turnEvent('s1', 11, 't2', 'started', { source: 'user' }))
    expect(w.todosVisibleOf('s1')).toBe(true) // 规则①：未完成跨轮保留
    dispatch('water/onSessionEvent', { sessionId: 's1', kind: 'todos', todos: [
      { content: 'a', status: 'completed', priority: 'low' },
      { content: 'b', status: 'completed', priority: 'low' },
    ] })
    expect(w.todoTurnOf('s1')).toBe(2) // 新推送打新戳（原地更新）
    dispatch('water/onTurnCompleted', turnEvent('s1', 19, 't2', 'completed', { status: 'completed', stopReason: 'end_turn' }))
    dispatch('water/onTurnStarted', turnEvent('s1', 21, 't3', 'started', { source: 'user' }))
    expect(w.todosVisibleOf('s1')).toBe(false) // 规则②：全部完成随新 turn 退场
  })

  it('规则③：turn 正常结束而本 turn 无 todos 推送=未按清单续做 → 作废；新推送复活', () => {
    const w = useWater()
    dispatch('water/onTurnStarted', turnEvent('s1', 1, 't1', 'started', { source: 'user' }))
    dispatch('water/onSessionEvent', { sessionId: 's1', kind: 'todos', todos: [
      { content: 'a', status: 'pending', priority: 'low' },
    ] })
    dispatch('water/onTurnCompleted', turnEvent('s1', 9, 't1', 'completed', { status: 'completed', stopReason: 'end_turn' }))
    dispatch('water/onTurnStarted', turnEvent('s1', 11, 't2', 'started', { source: 'user' }))
    expect(w.todosVisibleOf('s1')).toBe(true)
    dispatch('water/onTurnCompleted', turnEvent('s1', 19, 't2', 'completed', { status: 'completed', stopReason: 'end_turn' }))
    expect(w.todosVisibleOf('s1')).toBe(false) // 作废
    expect(w.todosOf('s1')).toHaveLength(1) // 数据保留（时间线弹层可追溯）
    dispatch('water/onTurnStarted', turnEvent('s1', 21, 't3', 'started', { source: 'user' }))
    dispatch('water/onSessionEvent', { sessionId: 's1', kind: 'todos', todos: [
      { content: 'x', status: 'in_progress', priority: 'low' },
    ] })
    expect(w.todosVisibleOf('s1')).toBe(true) // 新清单复活
  })

  it('规则③豁免：error/user_cancel 终态不收口（清单仍可能续做）', () => {
    const w = useWater()
    dispatch('water/onTurnStarted', turnEvent('s1', 1, 't1', 'started', { source: 'user' }))
    dispatch('water/onSessionEvent', { sessionId: 's1', kind: 'todos', todos: [
      { content: 'a', status: 'pending', priority: 'low' },
    ] })
    dispatch('water/onTurnCompleted', turnEvent('s1', 9, 't1', 'completed', { status: 'completed', stopReason: 'end_turn' }))
    for (const stop of ['error', 'user_cancel']) {
      dispatch('water/onTurnStarted', turnEvent('s1', 11, 't2', 'started', { source: 'user' }))
      dispatch('water/onTurnCompleted', turnEvent('s1', 19, 't2', 'completed', { status: 'completed', stopReason: stop }))
      expect(w.todosVisibleOf('s1')).toBe(true)
    }
  })

  it('closeTodos 手动作废（当前 turn 也生效）；新 todos 推送复活', () => {
    const w = useWater()
    dispatch('water/onTurnStarted', turnEvent('s1', 1, 't1', 'started', { source: 'user' }))
    dispatch('water/onSessionEvent', { sessionId: 's1', kind: 'todos', todos: [
      { content: 'a', status: 'in_progress', priority: 'low' },
    ] })
    expect(w.todosVisibleOf('s1')).toBe(true)
    w.closeTodos('s1')
    expect(w.todosVisibleOf('s1')).toBe(false)
    dispatch('water/onSessionEvent', { sessionId: 's1', kind: 'todos', todos: [
      { content: 'a', status: 'completed', priority: 'low' },
    ] })
    expect(w.todosVisibleOf('s1')).toBe(true)
  })

  it('task 派发卡/spawn 新事实落地打分派纪元戳；迟到状态更新不刷新戳', () => {
    const w = useWater()
    dispatch('water/onTurnStarted', turnEvent('s1', 1, 't1', 'started', { source: 'user' }))
    dispatch('water/onItemStarted', itemEvent('s1', 2, 'toolCall',
      { tool: 'task', args: { type: 'explore', task: '扫描', background: true }, risk: 'a' },
      { turnId: 't1', phase: 'started', status: 'streaming' }))
    expect(w.agentTurnOf('s1')).toBe(1)
    dispatch('water/onSessionEvent', { sessionId: 'sub-1', parentId: 's1', kind: 'subagentSpawned', subagentKind: 'explore' })
    expect(w.agentTurnOf('s1')).toBe(1)
    // 新 turn 后迟到终态（subagentDone）不重打戳 → 看板随旧 turn 退场
    dispatch('water/onTurnStarted', turnEvent('s1', 20, 't2', 'started', { source: 'user' }))
    dispatch('water/onSessionEvent', { sessionId: 'sub-1', kind: 'subagentDone', stopReason: 'end_turn' })
    expect(w.agentTurnOf('s1')).toBe(1)
  })
})

// ── 会话订阅（M3）：列表控制器 / 详情集合 / 数值发号自愈 / 能力降级 ──
describe('useWater 会话订阅（M3）', () => {
  const drain = () => new Promise((r) => setTimeout(r, 0))

  beforeEach(async () => {
    vi.clearAllMocks()
    localStorage.removeItem('water:subIdNext')
    const w = useWater()
    w.resetState()
    w.ensureSubscribed()
    await drain()
  })

  /** 当前活跃列表句柄（最近一次订阅的 subscriptionId） */
  function activeSubId(): number {
    const calls = vi.mocked(waterApi.sessionListSubscribe).mock.calls
    return calls[calls.length - 1][0].subscriptionId
  }

  /** onListEvent 信封夹具 */
  function listEvent(over: Record<string, any>) {
    return {
      viewKey: 'water-sessions', subscriptionId: activeSubId(), epoch: 'e1',
      listSeq: 1, kind: 'upsert', reason: 'updated', sessionId: 's1',
      ...over,
    }
  }

  const summary = (sessionId: string, over: Record<string, any> = {}) => ({
    sessionId, rootPath: 'D:\\proj', title: `会话 ${sessionId}`, posture: 'agent' as const,
    model: 'm', createdAt: 1, lastActiveAt: 1, state: 'active', isSubagent: false, ...over,
  })

  it('ready 对账：list/subscribe(工作区 root) → snapshot → approvals 依序建立', async () => {
    const w = useWater()
    await w.reconcile()
    expect(vi.mocked(waterApi.sessionListSubscribe).mock.calls[0][0]).toMatchObject({
      viewKey: 'water-sessions', rootPath: 'D:\\proj',
    })
    const order = [
      vi.mocked(waterApi.sessionListSubscribe).mock.invocationCallOrder[0],
      vi.mocked(waterApi.sessionListSnapshot).mock.invocationCallOrder[0],
      vi.mocked(waterApi.sessionListApprovals).mock.invocationCallOrder[0],
    ]
    expect(order[0]).toBeLessThan(order[1])
    expect(order[1]).toBeLessThan(order[2])
    expect(w.sessions.value).toEqual([]) // 空快照替换基础视图
    expect(Number(localStorage.getItem('water:subIdNext'))).toBeGreaterThan(0)
  })

  it('快照落地：替换基础视图 + execution 权威对账 generating + 回放查询期间缓存事件', async () => {
    const w = useWater()
    let resolveSnap!: (v: any) => void
    vi.mocked(waterApi.sessionListSnapshot).mockImplementationOnce(() => new Promise((r) => { resolveSnap = r }))
    const reconciling = w.reconcile()
    await vi.waitFor(() => expect(waterApi.sessionListSnapshot).toHaveBeenCalled())
    const subId = activeSubId()
    dispatch('session/onListEvent', listEvent({ listSeq: 5, session: summary('s-live', { execution: { status: 'running', turnId: 't9' } }) }))
    expect(w.sessions.value).toEqual([]) // 查询期间只缓存不应用
    resolveSnap({ viewKey: 'water-sessions', subscriptionId: subId, epoch: 'e1', snapshotSeq: 3, sessions: [summary('s-a'), summary('s-b', { execution: { status: 'running' } })] })
    await reconciling
    // 快照为基础视图（<=S=3），缓存事件（listSeq 5 > S）回放
    expect(w.sessions.value.map((s) => s.sessionId)).toEqual(['s-live', 's-a', 's-b'])
    expect(w.generatingOf('s-b')).toBe(true)
    expect(w.generatingOf('s-live')).toBe(true)
  })

  it('querySeq 丢弃：慢快照响应连同其缓存事件一并丢弃，仅最新查询替换基础视图', async () => {
    const w = useWater()
    await w.reconcile()
    const subId = activeSubId()
    let resolveSlow!: (v: any) => void
    vi.mocked(waterApi.sessionListSnapshot).mockImplementationOnce(() => new Promise((r) => { resolveSlow = r }))
    const slow = w.refreshSessions()
    // reconcile 基线快照（第 1 次）+ 慢查询（第 2 次，挂起）
    await vi.waitFor(() => expect(waterApi.sessionListSnapshot).toHaveBeenCalledTimes(2))
    dispatch('session/onListEvent', listEvent({ listSeq: 5, session: summary('s-5') })) // 慢查询期间缓存
    vi.mocked(waterApi.sessionListSnapshot).mockResolvedValueOnce({ viewKey: 'water-sessions', subscriptionId: subId, epoch: 'e1', snapshotSeq: 10, sessions: [summary('s-10')] })
    await w.refreshSessions()
    expect(w.sessions.value.map((s) => s.sessionId)).toEqual(['s-10'])
    resolveSlow({ viewKey: 'water-sessions', subscriptionId: subId, epoch: 'e1', snapshotSeq: 4, sessions: [summary('s-4')] })
    await slow
    expect(w.sessions.value.map((s) => s.sessionId)).toEqual(['s-10']) // 旧响应连同缓存事件丢弃
  })

  it('onListEvent 合并：upsert 成员进出/摘要替换/execution；remove 移除；cursor 防回退；旧句柄隔离', async () => {
    const w = useWater()
    await w.reconcile()
    dispatch('session/onListEvent', listEvent({ session: summary('s1', { execution: { status: 'running', turnId: 't1' } }) }))
    expect(w.sessions.value.map((s) => s.sessionId)).toEqual(['s1'])
    expect(w.generatingOf('s1')).toBe(true)
    dispatch('session/onListEvent', listEvent({ listSeq: 2, session: summary('s1', { title: '改名', execution: { status: 'idle' } }) }))
    expect(w.sessions.value[0].title).toBe('改名')
    expect(w.generatingOf('s1')).toBe(false)
    // 迟到低序号 upsert 不得回退摘要（cursor 守卫）
    dispatch('session/onListEvent', listEvent({ listSeq: 1, session: summary('s1', { title: '旧标题', execution: { status: 'running' } }) }))
    expect(w.sessions.value[0].title).toBe('改名')
    expect(w.generatingOf('s1')).toBe(false)
    dispatch('session/onListEvent', listEvent({ listSeq: 3, kind: 'remove', sessionId: 's1' }))
    expect(w.sessions.value).toEqual([])
    // 旧句柄 / 异 viewKey 事件不得污染新视图
    dispatch('session/onListEvent', listEvent({ subscriptionId: activeSubId() - 1, listSeq: 4, session: summary('stale') }))
    dispatch('session/onListEvent', listEvent({ viewKey: 'other-view', listSeq: 5, session: summary('stale2') }))
    expect(w.sessions.value).toEqual([])
  })

  it('approvalChanged：pending=true 经审批快照入卡；pending=false 清卡；onApprovalResolved 清卡', async () => {
    const w = useWater()
    await w.reconcile()
    dispatch('water/onApprovalRequested', { sessionId: 's1', approvalId: 'a1', tool: 'write', argsSummary: '{}', risk: 'b' })
    expect(w.pendingApprovals.value).toHaveLength(1)
    dispatch('water/onApprovalResolved', { sessionId: 's1', approvalId: 'a1', decision: 'deny', by: 'other', reason: 'timeout' })
    expect(w.pendingApprovals.value).toEqual([])
    // 列表通道（未开详情的会话）：pending=true → 触发审批快照拉全量
    vi.mocked(waterApi.sessionListApprovals).mockResolvedValueOnce({ pending: [
      { sessionId: 's2', approvalId: 'a2', tool: 'write', argsSummary: '{"path":"a"}', risk: 'b' },
    ] })
    dispatch('session/onListEvent', listEvent({ kind: 'approvalChanged', sessionId: 's2', approvalId: 'a2', pending: true, reason: 'approvalRequested' }))
    await vi.waitFor(() => expect(w.pendingApprovals.value.some((a) => a.approvalId === 'a2')).toBe(true))
    dispatch('session/onListEvent', listEvent({ listSeq: 2, kind: 'approvalChanged', sessionId: 's2', approvalId: 'a2', pending: false, reason: 'approvalResolved' }))
    expect(w.pendingApprovals.value).toEqual([])
  })

  it('scope 切换：更大数值 ID 重订（all 不带 rootPath）；旧 ID 慢快照不污染新视图', async () => {
    const w = useWater()
    await w.reconcile()
    const id1 = activeSubId()
    let resolveOld!: (v: any) => void
    vi.mocked(waterApi.sessionListSnapshot).mockImplementationOnce(() => new Promise((r) => { resolveOld = r }))
    const slow = w.refreshSessions()
    await vi.waitFor(() => expect(waterApi.sessionListSnapshot).toHaveBeenCalledTimes(2))
    w.setSessionScope('all')
    await drain()
    const id2 = activeSubId()
    expect(id2).toBeGreaterThan(id1)
    const scopeCalls = vi.mocked(waterApi.sessionListSubscribe).mock.calls
    expect(scopeCalls[scopeCalls.length - 1][0]).not.toHaveProperty('rootPath')
    resolveOld({ viewKey: 'water-sessions', subscriptionId: id1, epoch: 'e1', snapshotSeq: 99, sessions: [summary('stale-scope')] })
    await slow
    expect(w.sessions.value).toEqual([]) // 旧 ID 响应按句柄隔离
    // 还原本文件其余用例的默认 scope
    w.setSessionScope('project')
    await drain()
  })

  it('stale 自愈：-32120 current=N → 计数器抬升 + 当前最新意图以更大 ID 重发', async () => {
    const w = useWater()
    const err: any = new Error('stale subscription: current=7')
    err.code = -32120
    vi.mocked(waterApi.sessionListSubscribe).mockRejectedValueOnce(err)
    await w.reconcile()
    const calls = vi.mocked(waterApi.sessionListSubscribe).mock.calls
    expect(calls.length).toBeGreaterThanOrEqual(2)
    expect(calls[1][0].subscriptionId).toBeGreaterThanOrEqual(8) // current+1 起
    expect(calls[1][0]).toMatchObject({ viewKey: 'water-sessions', rootPath: 'D:\\proj' }) // 最新意图重发
    expect(Number(localStorage.getItem('water:subIdNext'))).toBeGreaterThanOrEqual(8)
  })

  it('详情集合整体替换：tab 开/关全量 sessionIds 声明；全空集合清空', async () => {
    const w = useWater()
    await w.openSession('s1')
    expect(waterApi.sessionDetailSubscribe).toHaveBeenLastCalledWith(expect.objectContaining({ sessionIds: ['s1'] }))
    await w.openSession('s2')
    expect(waterApi.sessionDetailSubscribe).toHaveBeenLastCalledWith(expect.objectContaining({ sessionIds: ['s1', 's2'] }))
    w.onTabClosed('s1')
    await drain()
    expect(waterApi.sessionDetailSubscribe).toHaveBeenLastCalledWith(expect.objectContaining({ sessionIds: ['s2'] }))
    w.onTabClosed('s2')
    await drain()
    expect(waterApi.sessionDetailSubscribe).toHaveBeenLastCalledWith(expect.objectContaining({ sessionIds: [] }))
  })

  it('冷刷新任务恢复：taskIndex 非 terminal 且有 taskId → 并入账本 → agent/taskStatus 收敛（lost 停表）', async () => {
    const w = useWater()
    await w.openSession('s1')
    vi.mocked(waterApi.sessionTaskIndex).mockResolvedValueOnce({ tasks: [
      { taskId: 'bg-00000001', taskRef: { taskId: 'bg-00000001', callId: 'wa-s1-tu' }, subSessionId: 'sub-1', kind: 'task', terminal: false },
      { taskId: 'bg-00000002', kind: 'task', terminal: true }, // 已终态：不并入
      { subSessionId: 'sub-2', kind: 'subagent', terminal: false }, // 无 taskId：无从对账，跳过
    ] })
    vi.mocked(waterApi.agentTaskStatus).mockResolvedValueOnce({ tasks: [
      { taskId: 'bg-00000001', status: 'lost' },
    ] })
    await w.reconcile()
    expect(waterApi.sessionTaskIndex).toHaveBeenCalledWith('s1')
    expect(waterApi.agentTaskStatus).toHaveBeenCalledWith(['bg-00000001'], 's1')
    const [e] = w.subagentTasksOf('s1')
    expect(e).toMatchObject({ taskId: 'bg-00000001', status: 'lost', subSessionId: 'sub-1' })
    expect(e.doneAt).toBeUndefined() // 失联停表
  })

  it('能力降级（-32601）：非阻断提示 + legacyListMode 旧路径兜底；详情退回无句柄 getTimeline', async () => {
    const w = useWater()
    const err: any = new Error('Method not found: session/list/subscribe')
    err.code = -32601
    vi.mocked(waterApi.sessionListSubscribe).mockRejectedValueOnce(err)
    vi.mocked(waterApi.sessionList).mockResolvedValue({ sessions: [summary('L1')] })
    await w.reconcile()
    expect(pushNotification).toHaveBeenCalledWith('warning', '后端未提供实时订阅，状态可能延迟', expect.anything())
    expect(w.sessions.value.map((s) => s.sessionId)).toEqual(['L1'])
    // 降级后 refreshSessions 走旧 session/list（项目模式带工作区 root）
    vi.mocked(waterApi.sessionList).mockClear()
    await w.refreshSessions()
    expect(waterApi.sessionList).toHaveBeenCalledWith('D:\\proj')
    // 详情订阅 -32601 → legacyDetailMode：getTimeline 不带 subscriptionId
    const err2: any = new Error('Method not found: session/detail/subscribe')
    err2.code = -32601
    vi.mocked(waterApi.sessionDetailSubscribe).mockRejectedValueOnce(err2)
    vi.mocked(waterApi.getTimeline).mockClear()
    await w.openSession('s9')
    expect(waterApi.getTimeline).toHaveBeenCalledWith('s9', { limit: 100 }, undefined)
  })

  // ── M3 复核 #1：跨端删除防毒化 ──
  it('跨端删除：deleted → 移出 openedSessionIds + 强制重申详情集合（不含已删）+ 关 tab + 本地状态清理；迟到 upsert 不重插', async () => {
    const { onViewAction } = await import('../useEventBus')
    const actions: any[] = []
    const off = onViewAction((p: any) => actions.push(p))
    try {
      const w = useWater()
      await w.reconcile() // 列表通道就位（迟到 upsert 断言需活跃句柄）
      w.sessions.value = [summary('s1'), summary('s2')] as any
      await w.openSession('s1')
      await w.openSession('s2')
      dispatch('water/onTurnStarted', turnEvent('s1', 1, 't1', 'started', { source: 'user' }))
      dispatch('water/onItemCompleted', itemEvent('s1', 2, 'text', { text: '内容' }, { turnId: 't1' }))
      expect(w.openedSessionIds.value.has('s1')).toBe(true)
      expect(w.generatingOf('s1')).toBe(true)

      // 他端删除 s1（session/onSessionEvent deleted）
      dispatch('session/onSessionEvent', { kind: 'deleted', sessionId: 's1' })
      expect(w.sessions.value.map((s) => s.sessionId)).toEqual(['s2'])
      expect(w.openedSessionIds.value.has('s1')).toBe(false) // 移出详情集合成员
      expect(w.generatingOf('s1')).toBe(false) // 执行态清理
      expect(w.itemsOf('s1')).toEqual([]) // 时间线清理
      // 关对应 water-chat tab（viewAction close）
      expect(actions.some((p) => p.viewId === 'water-chat' && p.action === 'close'
        && p.params?.waterSessionId === 's1')).toBe(true)
      // 详情集合重申：最新集合不含已删会话（整体声明不再被 -32110 拒绝）
      expect(waterApi.sessionDetailSubscribe).toHaveBeenLastCalledWith(expect.objectContaining({ sessionIds: ['s2'] }))
      // 迟到的 upsert（含活跃句柄）不得重插已删会话
      dispatch('session/onListEvent', listEvent({ listSeq: 9, session: summary('s1') }))
      expect(w.sessions.value.map((s) => s.sessionId)).toEqual(['s2'])

      // onListEvent remove 同径（另一会话）：openedSessionIds 同步收缩 + 重申
      dispatch('session/onListEvent', listEvent({ listSeq: 10, kind: 'remove', sessionId: 's2' }))
      expect(w.openedSessionIds.value.has('s2')).toBe(false)
      expect(waterApi.sessionDetailSubscribe).toHaveBeenLastCalledWith(expect.objectContaining({ sessionIds: [] }))
    } finally {
      off?.()
    }
  })

  // ── M3 复核 #2：plugin/stateChanged 生命周期联动 ──
  it('plugin/stateChanged：#water-session 任一状态 → 完整重连对账；#water-agent Running → 打开详情任务对账（不重订列表）', async () => {
    const w = useWater()
    await w.reconcile()
    vi.mocked(waterApi.sessionListSubscribe).mockClear()
    // #water-agent 非 Running / 其他插件：不触发
    dispatch('plugin/stateChanged', { id: '#water-agent', state: 'Stopped' })
    dispatch('plugin/stateChanged', { id: '#other-plugin', state: 'Running' })
    await drain()
    expect(waterApi.sessionListSubscribe).not.toHaveBeenCalled()
    expect(waterApi.sessionTaskIndex).not.toHaveBeenCalled()
    // #water-session 任一状态（Stopped）→ reconcile（列表以新 ID 重订）
    dispatch('plugin/stateChanged', { id: '#water-session', state: 'Stopped' })
    await drain()
    expect(waterApi.sessionListSubscribe).toHaveBeenCalled()
    // #water-agent Running → 打开详情的 taskIndex+taskStatus 对账（复用冷刷新通道）
    vi.mocked(waterApi.sessionListSubscribe).mockClear()
    await w.openSession('s1')
    vi.mocked(waterApi.sessionTaskIndex).mockClear()
    dispatch('plugin/stateChanged', { id: '#water-agent', state: 'Running' })
    await drain()
    expect(waterApi.sessionTaskIndex).toHaveBeenCalledWith('s1')
    expect(waterApi.sessionListSubscribe).not.toHaveBeenCalled() // 不重订列表
  })

  // ── M3 复核 #3：getTimeline -32120 自愈 ──
  it('getTimeline -32120 自愈：强制重申详情集合（新 ID > current）后重试一次成功', async () => {
    const w = useWater()
    vi.mocked(waterApi.getTimeline).mockResolvedValueOnce(page([
      itemEvent('s1', 5, 'text', { text: '尾页' }, { turnId: 't1' }),
    ], 5, true))
    await w.openSession('s1')
    const stale: any = Object.assign(new Error('stale subscription: current=99'), { code: -32120 })
    vi.mocked(waterApi.sessionDetailSubscribe).mockClear()
    vi.mocked(waterApi.getTimeline).mockClear() // 清 openSession 首载计数（只数翻页调用）
    vi.mocked(waterApi.getTimeline)
      .mockRejectedValueOnce(stale)
      .mockResolvedValueOnce(page([itemEvent('s1', 1, 'text', { text: '更早' }, { turnId: 't0' })], 5, false))
    await w.loadOlder('s1')
    expect(w.itemsOf('s1').map((i) => i.content.text)).toEqual(['更早', '尾页'])
    expect(waterApi.sessionDetailSubscribe).toHaveBeenCalledTimes(1) // 强制重申一次
    const declared = vi.mocked(waterApi.sessionDetailSubscribe).mock.calls[0][0]
    expect(declared.sessionIds).toEqual(['s1'])
    expect(declared.subscriptionId).toBeGreaterThan(99) // 新 ID > current
    expect(vi.mocked(waterApi.getTimeline)).toHaveBeenCalledTimes(2) // 原 + 重试各一次
  })

  it('getTimeline -32120 自愈收敛：重申后重试仍失败 → 报错路由 errorBySession（只重试一次）', async () => {
    const w = useWater()
    const stale: any = Object.assign(new Error('stale subscription: current=7'), { code: -32120 })
    vi.mocked(waterApi.getTimeline).mockRejectedValueOnce(stale).mockRejectedValueOnce(stale)
    await w.openSession('s9')
    expect(vi.mocked(waterApi.getTimeline)).toHaveBeenCalledTimes(2) // 只重试一次，不无限自愈
    expect(w.errorBySession.value.s9).toContain('时间线读取失败')
  })
})

describe('useWater 草稿会话（懒创建）+ meta 缓存兜底', () => {
  const drain = () => new Promise((r) => setTimeout(r, 0))

  beforeEach(async () => {
    vi.clearAllMocks()
    localStorage.removeItem('water:subIdNext')
    const w = useWater()
    w.setRootPath('D:\\proj') // 前序 describe 可能改写模块级 rootPath（scope 测试关工作区等）
    w.resetState()
    w.ensureSubscribed()
    await drain()
  })

  const summary = (sessionId: string, over: Record<string, any> = {}) => ({
    sessionId, rootPath: 'D:\\proj', title: `会话 ${sessionId}`, posture: 'agent' as const,
    model: 'm', createdAt: 1, lastActiveAt: 1, state: 'active', isSubagent: false, ...over,
  })

  it('startDraft 零 RPC：不调 session/new；草稿伪 meta 经 sessionMetaOf 可查；重复 startDraft 仅聚焦不覆盖', async () => {
    const w = useWater()
    w.startDraft({ rootPath: 'D:\\proj' })
    await drain()
    expect(vi.mocked(waterApi.sessionNew)).not.toHaveBeenCalled()
    expect(w.activeSessionId.value).toBe(w.DRAFT_ID)
    expect(w.draftSession.value).toMatchObject({ rootPath: 'D:\\proj', posture: 'agent', model: '' })
    expect(w.sessionMetaOf(w.DRAFT_ID)).toMatchObject({ sessionId: 'draft', title: '新会话', rootPath: 'D:\\proj', posture: 'agent' })
    // 目录候选：工作区 + getRecent（mock D:\recent）
    expect(w.directoryCandidates.value).toContain('D:\\proj')
    expect(w.directoryCandidates.value).toContain('D:\\recent')
    // 已有草稿再 startDraft：聚焦语义（目录改选不被覆盖）
    w.setDraftRoot('D:\\other')
    w.startDraft({ rootPath: 'D:\\ignored' })
    expect(w.draftSession.value?.rootPath).toBe('D:\\other')
    expect(w.sessionMetaOf(w.DRAFT_ID)?.rootPath).toBe('D:\\other')
  })

  it('materializeDraft：session/new 随草稿参数（model/agentTarget 缺省不传）→ 草稿清空 + 激活真实会话', async () => {
    const w = useWater()
    w.startDraft({ rootPath: '' })
    await drain()
    vi.mocked(waterApi.sessionNew).mockResolvedValueOnce({ sessionId: 'real-1' })
    vi.mocked(waterApi.sessionGet).mockResolvedValueOnce({ session: summary('real-1', { rootPath: '' }), lastSeq: 0 })
    const sid = await w.materializeDraft()
    expect(sid).toBe('real-1')
    expect(vi.mocked(waterApi.sessionNew)).toHaveBeenCalledWith({ rootPath: '', posture: 'agent' })
    expect(w.draftSession.value).toBeNull()
    expect(w.activeSessionId.value).toBe('real-1')
    expect(w.sessionMetaOf('real-1')?.sessionId).toBe('real-1')
    // 显式选择的 model/agentTarget 透传
    w.startDraft({ rootPath: 'D:\\proj' })
    await w.updateSession(w.DRAFT_ID, { model: 'glm/x', agentTarget: 'water-agent:code', posture: 'ask' })
    vi.mocked(waterApi.sessionNew).mockResolvedValueOnce({ sessionId: 'real-2' })
    vi.mocked(waterApi.sessionGet).mockResolvedValueOnce({ session: summary('real-2'), lastSeq: 0 })
    await w.materializeDraft()
    expect(vi.mocked(waterApi.sessionNew)).toHaveBeenLastCalledWith({
      rootPath: 'D:\\proj', posture: 'ask', model: 'glm/x', agentTarget: 'water-agent:code',
    })
  })

  it('materializeDraft 失败：草稿保留可重试，异常上抛', async () => {
    const w = useWater()
    w.startDraft({ rootPath: 'D:\\proj' })
    vi.mocked(waterApi.sessionNew).mockRejectedValueOnce(new Error('后端不可达'))
    await expect(w.materializeDraft()).rejects.toThrow('后端不可达')
    expect(w.draftSession.value).not.toBeNull()
  })

  it('updateSession 草稿分支：纯本地零 RPC；onTabClosed(draft) 丢弃草稿；openSession(draft) 不拉时间线', async () => {
    const w = useWater()
    w.startDraft({ rootPath: '' })
    await w.updateSession(w.DRAFT_ID, { posture: 'ask' })
    expect(vi.mocked(waterApi.sessionUpdate)).not.toHaveBeenCalled()
    expect(w.draftSession.value).toMatchObject({ posture: 'ask' })
    await w.openSession(w.DRAFT_ID)
    expect(waterApi.getTimeline).not.toHaveBeenCalled()
    w.onTabClosed(w.DRAFT_ID)
    expect(w.draftSession.value).toBeNull()
    expect(w.activeSessionId.value).toBe('')
    expect(w.sessionMetaOf(w.DRAFT_ID)).toBeUndefined()
  })

  it('meta 缓存兜底（联动修复）：scope 切换整表替换后，被挤出的会话 meta 仍可查；删除后缓存清除', async () => {
    const w = useWater()
    // 「全部」快照含他项目会话 s-open
    w.setSessionScope('all')
    await drain()
    vi.mocked(waterApi.sessionListSnapshot).mockResolvedValueOnce({
      viewKey: 'water-sessions', subscriptionId: 1, epoch: 'e1', snapshotSeq: 1,
      sessions: [summary('s-open', { rootPath: 'D:\\other' })],
    })
    await w.refreshSessions()
    await drain()
    expect(w.sessions.value.map((s) => s.sessionId)).toEqual(['s-open'])
    // 切回「项目」：新快照挤掉他项目会话——列表语义不变，但 meta 仍可达
    vi.mocked(waterApi.sessionListSnapshot).mockResolvedValueOnce({
      viewKey: 'water-sessions', subscriptionId: 2, epoch: 'e1', snapshotSeq: 2,
      sessions: [summary('s-p')],
    })
    w.setSessionScope('project')
    await drain()
    expect(w.sessions.value.map((s) => s.sessionId)).toEqual(['s-p'])
    expect(w.sessions.value.some((s) => s.sessionId === 's-open')).toBe(false)
    expect(w.sessionMetaOf('s-open')?.rootPath).toBe('D:\\other') // 缓存兜底：会话页 pill 不回退默认
    // 已删会话防复活：缓存一并清除
    dispatch('session/onSessionEvent', { kind: 'deleted', sessionId: 's-open' })
    expect(w.sessionMetaOf('s-open')).toBeUndefined()
  })

  it('全量提问索引、跨页 loadUntilSeq、重进 openSession 保留旧页、searchTimeline 与 completedAt 融合', async () => {
    const w = useWater()
    vi.mocked(waterApi.getTimeline).mockResolvedValueOnce(page([
      itemEvent('s1', 150, 'user', { text: '最近提问' }, { turnId: 't2', ts: 2000 }),
      itemEvent('s1', 151, 'usage', { inputTokens: 10, outputTokens: 5 }, { turnId: 't2', ts: 2500 }),
      turnEvent('s1', 152, 't2', 'completed', { status: 'completed', stopReason: 'end_turn', completedAt: 2600 }),
    ], 152, true))
    vi.mocked(waterApi.getTimelinePrompts).mockResolvedValueOnce({
      prompts: [
        { eventSeq: 1, turnId: 't1', text: '最早提问', ts: 1000 },
        { eventSeq: 150, turnId: 't2', text: '最近提问', ts: 2000 },
      ],
    })
    await w.openSession('s1')
    await drain()

    // 全量提问索引包含未加载的 eventSeq=1
    expect(w.promptsOf('s1').map((p) => p.eventSeq)).toEqual([1, 150])
    // usage 融合 turn.completedAt
    const usage = w.itemsOf('s1').find((i) => i.type === 'usage')
    expect(usage?.content.completedAt).toBe(2600)

    // 跨页 loadUntilSeq：向前拉取直到覆盖 eventSeq=1
    vi.mocked(waterApi.getTimeline).mockResolvedValueOnce(page([
      itemEvent('s1', 1, 'user', { text: '最早提问' }, { turnId: 't1', ts: 1000 }),
      itemEvent('s1', 2, 'text', { text: '早期回复关键词' }, { turnId: 't1', ts: 1200 }),
    ], 152, false))
    const ok = await w.loadUntilSeq('s1', 1)
    expect(ok).toBe(true)
    expect(w.itemsOf('s1').some((i) => i.seq === 1)).toBe(true)

    // 二次 openSession：增量追平，不丢失已翻页加载的 eventSeq=1
    vi.mocked(waterApi.getTimeline).mockResolvedValueOnce(page([], 152, false))
    await w.openSession('s1')
    expect(w.itemsOf('s1').some((i) => i.seq === 1)).toBe(true)

    // searchTimeline 遇旧后端 -32601 自动降级本地搜索已加载事件
    vi.mocked(waterApi.searchTimeline).mockRejectedValueOnce(Object.assign(new Error('not found'), { code: -32601 }))
    const fallback = await w.searchTimeline('s1', '关键词')
    expect(fallback.totalMatches).toBe(1)
    expect(fallback.matches[0].eventSeq).toBe(2)

    // removeQueued 返回后端移除的原文文本
    await w.queue('s1', '待编辑文本')
    vi.mocked(waterApi.turnQueueRemove).mockResolvedValueOnce({ ok: true, removed: '待编辑文本' })
    const removed = await w.removeQueued('s1', 0)
    expect(removed).toBe('待编辑文本')
  })
})
