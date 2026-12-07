// mock 对齐（子代理任务对账）：agent/taskStatus（查无 → lost；按请求顺序去重）+
// 「后台派发」演示 turn 的新后端载荷（subagentSpawned taskRef/task/parentId、subagentDone
// parentId/taskRef/outcome、taskDone subSessionId/stopReason）——前端精确关联路径在 mock 下可测。

import { describe, it, expect, vi, afterEach } from 'vitest'

const { dispatchNotification } = vi.hoisted(() => ({ dispatchNotification: vi.fn() }))
vi.mock('@/api/client', () => ({ rpcClient: { dispatchNotification } }))

import { waterMockHandlers } from '../water'

function notified(method: string): any[] {
  return dispatchNotification.mock.calls.filter(([m]) => m === method).map(([, p]) => p)
}

/** 通知经 dynamic import('@/api/client') 异步派发：轮询直到落地（dynamicImportSettled 走 vitest
 *  内部真实计时器让出事件循环，不受 fake timers 影响） */
async function settleUntil(done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) {
    await vi.dynamicImportSettled()
    await Promise.resolve()
  }
  expect(done()).toBe(true)
}

afterEach(() => {
  vi.useRealTimers()
})

describe('mock water：会话目录不可变', () => {
  it('session/configure 携带 rootPath（含空串）即拒绝，其他配置仍可用且目录不变', async () => {
    const { sessionId } = await waterMockHandlers['session/new']({ rootPath: 'D:\\mock\\immutable' })
    for (const rootPath of ['D:\\other', '']) {
      try {
        waterMockHandlers['session/configure']({ sessionId, rootPath })
        expect.unreachable('rootPath 必须被拒绝')
      } catch (e) {
        expect(e).toMatchObject({ code: -32112 })
        expect((e as Error).message).toBe('invalid config: 会话目录创建后不可修改：session/configure 不接受 rootPath；如需更换目录，请新建会话')
      }
    }
    await expect(waterMockHandlers['session/configure']({ sessionId, posture: 'ask' })).resolves.toEqual({ ok: true })
    const got = await waterMockHandlers['session/get']({ sessionId })
    expect(got.session).toMatchObject({ rootPath: 'D:\\mock\\immutable', posture: 'ask' })
  })
})

describe('mock water：后台子代理对账', () => {
  it('agent/taskStatus：查无 → lost；按请求顺序去重；空 taskIds → 空', () => {
    expect(waterMockHandlers['agent/taskStatus']({ taskIds: ['bg-deadbeef', 'bg-0badf00d', 'bg-deadbeef'], sessionId: 's' }))
      .toEqual({ tasks: [{ taskId: 'bg-deadbeef', status: 'lost' }, { taskId: 'bg-0badf00d', status: 'lost' }] })
    expect(waterMockHandlers['agent/taskStatus']({ taskIds: [], sessionId: 's' })).toEqual({ tasks: [] })
  })

  it('「后台派发」演示：task 卡 → subagentSpawned（taskRef/task/parentId）→ 任务表 running → Done/taskDone 补全字段 → done', async () => {
    // 只接管 setTimeout/Date（6s 子代理时长快进）
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const { sessionId } = await waterMockHandlers['session/new']({ rootPath: 'D:\\mock' })
    await waterMockHandlers['session/submit']({ sessionId, text: '后台派发：扫描会话模块' })
    await vi.advanceTimersByTimeAsync(300) // 50ms 批（user/turn/text/卡片起）+ 250ms 批（spawn/卡片完成/turn 终）
    await settleUntil(() => notified('water/onTurnCompleted').length === 1)

    const spawned = notified('water/onSessionEvent').find((p) => p.kind === 'subagentSpawned')
    expect(spawned).toMatchObject({ parentId: sessionId, subagentKind: 'explore', task: '后台派发：扫描会话模块' })
    const { taskId, callId } = spawned.taskRef
    expect(taskId).toMatch(/^bg-[0-9a-f]{8}$/)
    // callId = wa-<父会话>-<toolUseId>：卡片 toolUseId 可推导（前端精确关联路径）
    const started = notified('water/onItemStarted').find((p) => p.kind === 'toolCall')
    expect(started.payload.content).toMatchObject({ tool: 'task', args: { background: true } })
    expect(callId).toBe(`wa-${sessionId}-${started.payload.content.toolUseId}`)
    // spawn 先于卡片完成派发；卡片完成（同一 eventSeq 原位更新）summary 携 bg-* id
    const spawnAt = dispatchNotification.mock.calls.findIndex(([m, p]) => m === 'water/onSessionEvent' && p.kind === 'subagentSpawned')
    const doneAt = dispatchNotification.mock.calls.findIndex(([m, p]) => m === 'water/onItemCompleted' && p.kind === 'toolCall')
    expect(spawnAt).toBeLessThan(doneAt)
    const completed = dispatchNotification.mock.calls[doneAt][1]
    expect(completed.eventSeq).toBe(started.eventSeq)
    expect(completed.payload.content.result.summary).toContain(taskId)
    expect(waterMockHandlers['agent/taskStatus']({ taskIds: [taskId], sessionId })).toEqual({ tasks: [{ taskId, status: 'running' }] })
    // 子会话 meta 可取（fetchSubagentMeta：标题 + 侧栏「子代理」徽标）；不存在 → -32110
    const meta = await waterMockHandlers['session/get']({ sessionId: spawned.sessionId })
    expect(meta.session).toMatchObject({ sessionId: spawned.sessionId, isSubagent: true, parentId: sessionId })
    expect(waterMockHandlers['session/get']({ sessionId: 'nope' })).toMatchObject({ error: { code: -32110 } })

    await vi.advanceTimersByTimeAsync(7000)
    await settleUntil(() => notified('water/onSessionEvent').some((p) => p.kind === 'taskDone'))
    expect(notified('water/onSessionEvent').find((p) => p.kind === 'subagentDone')).toMatchObject({
      sessionId: spawned.sessionId, parentId: sessionId, stopReason: 'end_turn', outcome: 'done', taskRef: { taskId, callId },
    })
    expect(notified('water/onSessionEvent').find((p) => p.kind === 'taskDone')).toMatchObject({
      sessionId, taskId, subagentKind: 'explore', outcome: 'done', subSessionId: spawned.sessionId, stopReason: 'end_turn',
    })
    expect(waterMockHandlers['agent/taskStatus']({ taskIds: [taskId, 'bg-ffffffff'], sessionId }).tasks).toEqual([
      expect.objectContaining({ taskId, status: 'done', subSessionId: spawned.sessionId, stopReason: 'end_turn' }),
      { taskId: 'bg-ffffffff', status: 'lost' },
    ])
    // M3：任务身份索引（冷刷新）——running 时 terminal=false；任务完成后 terminal=true
    expect(waterMockHandlers['session/taskIndex']({ sessionId })).toEqual({ tasks: [
      { taskId, taskRef: { callId, taskId }, subSessionId: spawned.sessionId, kind: 'task', terminal: true },
    ] })
  })
})

// ── 会话订阅 mock（M3）：列表/详情槽语义 + onListEvent 投影 + 审批台账 ──
describe('mock water：会话订阅（M3）', () => {
  it('list/subscribe 槽语义：更大替换 / 同 ID 同参幂等 / 同 ID 异参 -32121 / 更小 -32120（current 内嵌）；快照槽校验 + execution 投影', () => {
    const ack = waterMockHandlers['session/list/subscribe']({ viewKey: 't-view', subscriptionId: 3 })
    expect(ack).toEqual({ viewKey: 't-view', subscriptionId: 3, epoch: 'mock-epoch-1' })
    expect(waterMockHandlers['session/list/subscribe']({ viewKey: 't-view', subscriptionId: 3 })).toEqual(ack)
    expect(waterMockHandlers['session/list/subscribe']({ viewKey: 't-view', subscriptionId: 3, rootPath: '' }))
      .toMatchObject({ error: { code: -32121, message: 'subscription id conflict: current=3' } })
    expect(waterMockHandlers['session/list/subscribe']({ viewKey: 't-view', subscriptionId: 2 }))
      .toMatchObject({ error: { code: -32120, message: 'stale subscription: current=3' } })
    // 更大 ID 替换（rootPath 三态定格在槽内）
    expect(waterMockHandlers['session/list/subscribe']({ viewKey: 't-view', subscriptionId: 4, rootPath: 'D:\\mock' }))
      .toEqual({ viewKey: 't-view', subscriptionId: 4, epoch: 'mock-epoch-1' })
    // 快照：句柄校验（旧 ID → -32120）；条目带 execution 摘要；三态过滤生效
    expect(waterMockHandlers['session/list/snapshot']({ viewKey: 't-view', subscriptionId: 3 }))
      .toMatchObject({ error: { code: -32120, message: 'stale subscription: current=4' } })
    const snap = waterMockHandlers['session/list/snapshot']({ viewKey: 't-view', subscriptionId: 4 })
    expect(snap.viewKey).toBe('t-view')
    expect(typeof snap.snapshotSeq).toBe('number')
    for (const s of snap.sessions) {
      expect(s.execution).toMatchObject({ status: expect.stringMatching(/^(idle|running)$/) })
    }
    // 无槽 viewKey → current=0
    expect(waterMockHandlers['session/list/snapshot']({ viewKey: 'no-view', subscriptionId: 9 }))
      .toMatchObject({ error: { code: -32120, message: 'stale subscription: current=0' } })
    // 退订幂等（迟到/重复 ok）
    expect(waterMockHandlers['session/list/unsubscribe']({ viewKey: 't-view', subscriptionId: 4 })).toEqual({ ok: true })
    expect(waterMockHandlers['session/list/unsubscribe']({ viewKey: 't-view', subscriptionId: 4 })).toEqual({ ok: true })
  })

  it('turn 推动列表事件：busy 建立/清除 → onListEvent upsert(turnStarted/turnEnd, execution 摘要)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const { sessionId } = await waterMockHandlers['session/new']({ rootPath: 'D:\\mock\\list' })
    waterMockHandlers['session/list/subscribe']({ viewKey: 'lv', subscriptionId: 1 })
    await waterMockHandlers['session/submit']({ sessionId, text: '触发审批' })
    await vi.advanceTimersByTimeAsync(700)
    await settleUntil(() => notified('session/onListEvent').some((p) => p.kind === 'approvalChanged' && p.pending === true))
    const started = notified('session/onListEvent').find((p) => p.kind === 'upsert' && p.reason === 'turnStarted')
    expect(started).toMatchObject({ viewKey: 'lv', subscriptionId: 1, sessionId, listSeq: expect.any(Number) })
    expect(started.session.execution).toEqual({ status: 'running', turnId: expect.any(String) })
    // 审批快照（同句柄）携 guard 条目原形
    const approvals = waterMockHandlers['session/list/approvals']({ viewKey: 'lv', subscriptionId: 1 })
    expect(approvals.pending).toHaveLength(1)
    expect(approvals.pending[0]).toMatchObject({ sessionId, tool: 'write', risk: 'b' })
    // decide → onApprovalResolved + approvalChanged(pending=false) + 快照出表
    await waterMockHandlers['session/approval/decide']({ approvalId: approvals.pending[0].approvalId, decision: 'allow' })
    await vi.advanceTimersByTimeAsync(500)
    await settleUntil(() => notified('water/onApprovalResolved').length === 1)
    expect(notified('water/onApprovalResolved')[0]).toMatchObject({ sessionId, decision: 'allow', reason: 'resolved' })
    expect(notified('session/onListEvent').some((p) => p.kind === 'approvalChanged' && p.pending === false)).toBe(true)
    expect(waterMockHandlers['session/list/approvals']({ viewKey: 'lv', subscriptionId: 1 }).pending).toEqual([])
    // turn 终态 → upsert(turnEnd, idle)
    await settleUntil(() => notified('session/onListEvent').some((p) => p.kind === 'upsert' && p.reason === 'turnEnd'))
    const upserts = notified('session/onListEvent').filter((p) => p.kind === 'upsert')
    const ended = upserts[upserts.length - 1]
    expect(ended.session.execution).toEqual({ status: 'idle' })
  })

  it('detail/subscribe：整体替换 + 无效会话整体 -32110；getTimeline 句柄校验（-32120 current 内嵌）', async () => {
    const { sessionId } = await waterMockHandlers['session/new']({ rootPath: 'D:\\mock\\detail' })
    expect(waterMockHandlers['session/detail/subscribe']({ subscriptionId: 1, sessionIds: [sessionId, 'ghost'] }))
      .toMatchObject({ error: { code: -32110 } })
    expect(waterMockHandlers['session/detail/subscribe']({ subscriptionId: 1, sessionIds: [sessionId] }))
      .toEqual({ subscriptionId: 1, sessionIds: [sessionId], epoch: 'mock-epoch-1' })
    await expect(waterMockHandlers['session/getTimeline']({ sessionId, subscriptionId: 1 })).resolves.toHaveProperty('entries')
    await expect(waterMockHandlers['session/getTimeline']({ sessionId, subscriptionId: 9 }))
      .resolves.toMatchObject({ error: { code: -32120, message: 'stale subscription: current=1' } })
    // 空集合 = 清空 → 句柄失效（current=0）
    waterMockHandlers['session/detail/subscribe']({ subscriptionId: 2, sessionIds: [] })
    await expect(waterMockHandlers['session/getTimeline']({ sessionId, subscriptionId: 2 }))
      .resolves.toMatchObject({ error: { code: -32120, message: 'stale subscription: current=0' } })
  })

  // M3 复核 #9：detail/subscribe 数值 ID 槽矩阵（对齐 list/subscribe 槽 mock 与 mobile relay mock）
  it('detail/subscribe 槽矩阵：更大替换 / 同 ID 同集合幂等 / 同 ID 异集合 -32121 / 更小 -32120（current 内嵌）', async () => {
    const { sessionId: a } = await waterMockHandlers['session/new']({ rootPath: 'D:\\mock\\matrix' })
    const { sessionId: b } = await waterMockHandlers['session/new']({ rootPath: 'D:\\mock\\matrix' })
    // 非法 id：-32114
    expect(waterMockHandlers['session/detail/subscribe']({ subscriptionId: 0, sessionIds: [a] }))
      .toMatchObject({ error: { code: -32114 } })
    // 建槽 id=5
    expect(waterMockHandlers['session/detail/subscribe']({ subscriptionId: 5, sessionIds: [a] }))
      .toEqual({ subscriptionId: 5, sessionIds: [a], epoch: 'mock-epoch-1' })
    // 同 ID 同集合：幂等
    expect(waterMockHandlers['session/detail/subscribe']({ subscriptionId: 5, sessionIds: [a] }))
      .toEqual({ subscriptionId: 5, sessionIds: [a], epoch: 'mock-epoch-1' })
    // 同 ID 异集合：-32121 current 内嵌
    expect(waterMockHandlers['session/detail/subscribe']({ subscriptionId: 5, sessionIds: [a, b] }))
      .toMatchObject({ error: { code: -32121, message: 'subscription id conflict: current=5' } })
    // 更小：-32120 current 内嵌
    expect(waterMockHandlers['session/detail/subscribe']({ subscriptionId: 4, sessionIds: [a] }))
      .toMatchObject({ error: { code: -32120, message: 'stale subscription: current=5' } })
    // 更大：整体替换（成员扩展生效——b 可携新句柄读时间线）
    expect(waterMockHandlers['session/detail/subscribe']({ subscriptionId: 6, sessionIds: [a, b] }))
      .toEqual({ subscriptionId: 6, sessionIds: [a, b], epoch: 'mock-epoch-1' })
    await expect(waterMockHandlers['session/getTimeline']({ sessionId: b, subscriptionId: 6 })).resolves.toHaveProperty('entries')
    await expect(waterMockHandlers['session/getTimeline']({ sessionId: b, subscriptionId: 5 }))
      .resolves.toMatchObject({ error: { code: -32120, message: 'stale subscription: current=6' } })
  })
})
