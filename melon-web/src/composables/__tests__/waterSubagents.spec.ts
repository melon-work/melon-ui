import { describe, it, expect } from 'vitest'
import {
  deriveSubagentTasks, emptySubagentTrack, formatElapsed, isDispatchTool, parentOfSubSession, questionOf, spawnOutcome,
  subagentReconcileTargets, subagentTitleOf, trackDispatch, trackSpawnDone, trackSpawnTitle, trackSpawned,
  trackTaskDone, trackTaskStatus, trackVerdictUnknown,
  type SubagentTrack,
} from '../waterSubagents'
import type { WaterSubagentQuestion } from '../../api/water'

// ── 夹具：task 工具卡 envelope（payload={status, content}）──
function taskCard(seq: number, args: Record<string, unknown>, status = 'streaming', summary?: string) {
  return {
    eventSeq: seq, kind: 'toolCall',
    payload: {
      status,
      content: {
        tool: 'task', args, risk: 'a',
        ...(status !== 'streaming' ? { result: { isOk: status === 'completed', summary: summary ?? '', truncated: false } } : {}),
      },
    },
  }
}

/** 按步骤喂事实（时间戳显式递增，避免 Date.now 抖动） */
function feed(steps: Array<(t: SubagentTrack) => SubagentTrack>): SubagentTrack {
  return steps.reduce((t, step) => step(t), emptySubagentTrack())
}

describe('waterSubagents：后台派发状态流转', () => {
  it('后台卡：派发 → spawning → running（子会话）→ subagentDone 即 done → taskDone 补 taskId', () => {
    let t = feed([
      (x) => trackDispatch(x, taskCard(5, { type: 'explore', task: '扫描会话模块', background: true }), 1000, true),
      (x) => trackDispatch(x, taskCard(5, { type: 'explore', task: '扫描会话模块', background: true }, 'completed', '后台派发 explore'), 1010, true),
    ])
    let [e] = deriveSubagentTasks(t)
    expect(e).toMatchObject({ key: 'd-5', seq: 5, kind: 'explore', task: '扫描会话模块', background: true, status: 'spawning', startedAt: 1000 })
    expect(e.subSessionId).toBeUndefined()

    t = trackSpawned(t, { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore' }, 1100)
    ;[e] = deriveSubagentTasks(t)
    expect(e.status).toBe('running')
    expect(e.subSessionId).toBe('sub-1')

    t = trackSpawnDone(t, { sessionId: 'sub-1', stopReason: 'end_turn' }, 9000)
    ;[e] = deriveSubagentTasks(t)
    expect(e.status).toBe('done') // taskDone 未达（丢事件/迟到）时 subagentDone 同口径兜底（emit_session 已达会话订阅者）
    expect(e.doneAt).toBe(9000)

    t = trackTaskDone(t, { taskId: 'bg-1a2b3c4d', subagentKind: 'explore', outcome: 'done' }, 9005)
    ;[e] = deriveSubagentTasks(t)
    expect(e).toMatchObject({ status: 'done', taskId: 'bg-1a2b3c4d', outcome: 'done', doneAt: 9000 })
    expect(deriveSubagentTasks(t)).toHaveLength(1) // taskDone 已归属，不生孤儿条目
  })

  it('并发错配保护（评审 P1-1）：已知 taskId 的后台卡不被他人 subagentDone 兜底成完成', () => {
    // A/B 两张后台卡各有 taskId；B 的 spawn（无标题 FIFO 错配到 A）先结束——
    // 修后 A 保持 running（只认自己的 taskDone），修前会被串成 done
    let t = feed([
      (x) => trackDispatch(x, taskCard(3, { type: 'explore', task: 'A 任务', background: true }, 'completed', '后台派发 explore bg-11111111'), 1000, true),
      (x) => trackDispatch(x, taskCard(4, { type: 'explore', task: 'B 任务', background: true }, 'completed', '后台派发 explore bg-22222222'), 1001, true),
      (x) => trackSpawned(x, { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore' }, 1100), // FIFO 关联到 A（错配，实为 B）
      (x) => trackSpawnDone(x, { sessionId: 'sub-1', stopReason: 'end_turn' }, 5000), // B 结束
    ])
    let [a, b] = deriveSubagentTasks(t)
    expect(a).toMatchObject({ seq: 3, status: 'running' }) // 不被兜底（有 taskId）
    expect(b).toMatchObject({ seq: 4, status: 'spawning' })
    // B 的真实 taskDone 精确命中 B 卡；A 仍 running
    t = trackTaskDone(t, { taskId: 'bg-22222222', subagentKind: 'explore', outcome: 'done' }, 5100)
    ;[a, b] = deriveSubagentTasks(t)
    expect(b).toMatchObject({ seq: 4, status: 'done', taskId: 'bg-22222222' })
    expect(a.status).toBe('running')
    // A 自己的 taskDone 到达才完成
    t = trackTaskDone(t, { taskId: 'bg-11111111', subagentKind: 'explore', outcome: 'done' }, 8000)
    ;[a] = deriveSubagentTasks(t)
    expect(a).toMatchObject({ seq: 3, status: 'done', taskId: 'bg-11111111', subSessionId: 'sub-1' })
  })

  it('无 taskId 的后台卡（旧后端）保留 subagentDone 兜底；同步卡 FIFO 猜配不兜底', () => {
    // 兼容路径不回归：旧格式 summary（无 bg-* id）+ spawn done → done
    const t1 = feed([
      (x) => trackDispatch(x, taskCard(5, { type: 'explore', task: '旧格式任务', background: true }, 'completed', '后台派发 explore'), 1000, true),
      (x) => trackSpawned(x, { sessionId: 'sub-2', parentId: 'p1', subagentKind: 'explore' }, 1100),
      (x) => trackSpawnDone(x, { sessionId: 'sub-2', stopReason: 'end_turn' }, 4000),
    ])
    const [e1] = deriveSubagentTasks(t1)
    expect(e1).toMatchObject({ status: 'done' })
    // 同步卡（background 缺省 false）FIFO 猜配：spawn done 不推终态，等工具卡权威状态
    const t2 = feed([
      (x) => trackDispatch(x, taskCard(6, { type: 'explore', task: '同步任务' }, 'streaming'), 1000, true),
      (x) => trackSpawned(x, { sessionId: 'sub-3', parentId: 'p1', subagentKind: 'explore' }, 1100),
      (x) => trackSpawnDone(x, { sessionId: 'sub-3', stopReason: 'end_turn' }, 3000),
    ])
    const [e2] = deriveSubagentTasks(t2)
    expect(e2.status).toBe('running') // FIFO 猜配不许兜底（byTitle 未命中）
    // 标题唯一命中（trackSpawnTitle 后重新关联）→ 允许兜底
    const t3 = trackSpawnTitle(t2, 'sub-3', subagentTitleOf('explore', '同步任务'))
    const [e3] = deriveSubagentTasks(t3)
    expect(e3.status).toBe('done')
  })

  it('taskId 提取：agent 名含 bg- 前缀时取最后一个 8 位 hex（评审 P2-1）', () => {
    const t = feed([
      (x) => trackDispatch(x, taskCard(7, { type: 'bg-abcd1234', task: '扫描', background: true }, 'completed', '后台派发 bg-abcd1234 bg-0b0b0b0b'), 1000, true),
      (x) => trackTaskDone(x, { taskId: 'bg-0b0b0b0b', subagentKind: 'bg-abcd1234', outcome: 'done' }, 2000),
    ])
    const [e] = deriveSubagentTasks(t)
    expect(e).toMatchObject({ status: 'done', taskId: 'bg-0b0b0b0b' }) // 精确命中而非孤儿
  })

  it('后台卡失败：stopReason=user_cancel → failed；taskDone(outcome=failed) 权威', () => {
    const t = feed([
      (x) => trackDispatch(x, taskCard(7, { type: 'review', task: '审查改动', background: true }, 'completed'), 1000, true),
      (x) => trackSpawned(x, { sessionId: 'sub-r', parentId: 'p1', subagentKind: 'review' }, 1100),
      (x) => trackSpawnDone(x, { sessionId: 'sub-r', stopReason: 'user_cancel' }, 2000),
      (x) => trackTaskDone(x, { taskId: 'bg-ffff0000', subagentKind: 'review', outcome: 'failed' }, 2001),
    ])
    const [e] = deriveSubagentTasks(t)
    expect(e).toMatchObject({ status: 'failed', stopReason: 'user_cancel', outcome: 'failed', taskId: 'bg-ffff0000' })
  })

  it('子代理未起即失败（定义解析失败只有 taskDone）：spawning → failed', () => {
    const t = feed([
      (x) => trackDispatch(x, taskCard(3, { type: 'ghost', task: 'x', background: true }, 'completed'), 1000, true),
      (x) => trackTaskDone(x, { taskId: 'bg-00000001', subagentKind: 'ghost', outcome: 'failed' }, 1200),
    ])
    const [e] = deriveSubagentTasks(t)
    expect(e).toMatchObject({ status: 'failed', taskId: 'bg-00000001', doneAt: 1200 })
  })

  it('后台派发即拒（工具卡 failed）：failed 且不承接 spawn/taskDone', () => {
    const t = feed([
      (x) => trackDispatch(x, taskCard(3, { type: 'explore', task: '', background: true }, 'failed'), 1000, true),
      (x) => trackDispatch(x, taskCard(4, { type: 'explore', task: '真任务', background: true }, 'completed'), 1001, true),
      (x) => trackSpawned(x, { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore' }, 1100),
    ])
    const [a, b] = deriveSubagentTasks(t)
    expect(a).toMatchObject({ seq: 3, status: 'failed' })
    expect(a.subSessionId).toBeUndefined()
    expect(b).toMatchObject({ seq: 4, status: 'running', subSessionId: 'sub-1' })
  })

  it('summary 携带 bg-* id（后端配套修格式）时 taskDone 精确匹配', () => {
    const t = feed([
      (x) => trackDispatch(x, taskCard(3, { type: 'explore', task: 'A', background: true }, 'completed', '后台派发 explore'), 1000, true),
      (x) => trackDispatch(x, taskCard(4, { type: 'explore', task: 'B', background: true }, 'completed', '后台派发 explore bg-0b0b0b0b'), 1001, true),
      (x) => trackTaskDone(x, { taskId: 'bg-0b0b0b0b', subagentKind: 'explore', outcome: 'done' }, 3000),
    ])
    const [a, b] = deriveSubagentTasks(t)
    expect(a.status).toBe('spawning')
    expect(b).toMatchObject({ status: 'done', taskId: 'bg-0b0b0b0b' })
  })
})

describe('waterSubagents：关联启发式', () => {
  it('同 kind 并发：标题未到按 FIFO；子会话标题补齐后按标题精确改正', () => {
    let t = feed([
      (x) => trackDispatch(x, taskCard(3, { type: 'explore', task: '探索 A 模块', background: true }, 'completed'), 1000, true),
      (x) => trackDispatch(x, taskCard(4, { type: 'explore', task: '探索 B 模块', background: true }, 'completed'), 1001, true),
      // spawn 到达序与派发序相反（并发建子会话）
      (x) => trackSpawned(x, { sessionId: 'sub-B', parentId: 'p1', subagentKind: 'explore' }, 1100),
      (x) => trackSpawned(x, { sessionId: 'sub-A', parentId: 'p1', subagentKind: 'explore' }, 1101),
    ])
    let [a, b] = deriveSubagentTasks(t)
    expect([a.subSessionId, b.subSessionId]).toEqual(['sub-B', 'sub-A']) // FIFO 临时错配
    t = trackSpawnTitle(t, 'sub-B', subagentTitleOf('explore', '探索 B 模块'))
    ;[a, b] = deriveSubagentTasks(t)
    expect([a.subSessionId, b.subSessionId]).toEqual(['sub-A', 'sub-B']) // 标题纠正（未补标题者按 FIFO 拿剩余）
    t = trackSpawnTitle(t, 'sub-A', subagentTitleOf('explore', '探索 A 模块'))
    ;[a, b] = deriveSubagentTasks(t)
    expect([a.subSessionId, b.subSessionId]).toEqual(['sub-A', 'sub-B'])
    expect(a.title).toBe('explore: 探索 A 模块')
  })

  it('taskDone 交错到达：按「已结束且 stopReason 口径一致」归属', () => {
    const t = feed([
      (x) => trackDispatch(x, taskCard(3, { type: 'explore', task: 'A', background: true }, 'completed'), 1000, true),
      (x) => trackDispatch(x, taskCard(4, { type: 'explore', task: 'B', background: true }, 'completed'), 1001, true),
      (x) => trackSpawned(x, { sessionId: 'sub-A', parentId: 'p1', subagentKind: 'explore' }, 1100),
      (x) => trackSpawned(x, { sessionId: 'sub-B', parentId: 'p1', subagentKind: 'explore' }, 1101),
      (x) => trackSpawnDone(x, { sessionId: 'sub-A', stopReason: 'end_turn' }, 2000),
      (x) => trackSpawnDone(x, { sessionId: 'sub-B', stopReason: 'error' }, 2001),
      // B 的 taskDone 先到
      (x) => trackTaskDone(x, { taskId: 'bg-bbbbbbbb', subagentKind: 'explore', outcome: 'failed' }, 2002),
      (x) => trackTaskDone(x, { taskId: 'bg-aaaaaaaa', subagentKind: 'explore', outcome: 'done' }, 2003),
    ])
    const [a, b] = deriveSubagentTasks(t)
    expect(a).toMatchObject({ status: 'done', taskId: 'bg-aaaaaaaa' })
    expect(b).toMatchObject({ status: 'failed', taskId: 'bg-bbbbbbbb', stopReason: 'error' })
  })

  it('同步卡：streaming 期间承接 spawn（可跳转）；工具卡终态为准；已结束的同步卡不承接后续 spawn', () => {
    let t = feed([
      // 同步卡 3：参数缺失即失败（未起子代理）
      (x) => trackDispatch(x, taskCard(3, { type: 'explore', task: '' }, 'failed'), 1000, true),
      (x) => trackDispatch(x, taskCard(4, { type: 'explore', task: '读代码' }), 1010, true),
      (x) => trackSpawned(x, { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore' }, 1100),
    ])
    let [a, b] = deriveSubagentTasks(t)
    expect(a).toMatchObject({ status: 'failed', background: false })
    expect(a.subSessionId).toBeUndefined()
    expect(b).toMatchObject({ status: 'running', subSessionId: 'sub-1', background: false })
    t = trackSpawnDone(t, { sessionId: 'sub-1', stopReason: 'end_turn' }, 5000)
    t = trackDispatch(t, taskCard(4, { type: 'explore', task: '读代码' }, 'completed', 'task explore 完成'), 5010, true)
    ;[, b] = deriveSubagentTasks(t)
    expect(b).toMatchObject({ status: 'done', doneAt: 5010 })
  })

  it('kind:plugin 程序式 agent：无子会话（不可跳转），Done 携 outcome（终态等工具卡权威状态）', () => {
    // P1-1 收紧后：plugin spawn 无子会话无标题（FIFO 猜配不可信）——Done 到达时 outcome
    // 已透传但 status 不再被兜底推终态，等工具卡 completed/failed 权威状态
    let t = feed([
      (x) => trackDispatch(x, taskCard(3, { type: 'ext-agent', task: '整理' }), 1000, true),
      (x) => trackSpawned(x, { sessionId: 'p1', parentId: 'p1', subagentKind: 'ext-agent', plugin: '#ext' }, 1100),
      (x) => trackSpawnDone(x, { sessionId: 'p1', subagentKind: 'ext-agent', plugin: '#ext', outcome: 'failed' }, 1500),
    ])
    let [e] = deriveSubagentTasks(t)
    expect(e).toMatchObject({ status: 'running', plugin: '#ext', outcome: 'failed' }) // outcome 已达，终态未兜底
    expect(e.subSessionId).toBeUndefined()
    // 工具卡权威失败到达 → failed
    t = trackDispatch(t, taskCard(3, { type: 'ext-agent', task: '整理' }, 'failed'), 1600, false)
    ;[e] = deriveSubagentTasks(t)
    expect(e).toMatchObject({ status: 'failed', plugin: '#ext', outcome: 'failed' })
  })

  it('孤儿条目：未观测派发的 spawn（任务取自标题）与 taskDone（页面载入前派发）', () => {
    let t = trackSpawned(emptySubagentTrack(), { sessionId: 'sub-9', parentId: 'p1', subagentKind: 'review' }, 3000)
    t = trackSpawnTitle(t, 'sub-9', 'review: 审查 diff')
    t = trackTaskDone(t, { taskId: 'bg-12345678', subagentKind: 'explore', outcome: 'done' }, 4000)
    const list = deriveSubagentTasks(t)
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ key: 's-sub-9', task: '审查 diff', status: 'running', subSessionId: 'sub-9' })
    expect(list[1]).toMatchObject({ key: 't-bg-12345678', taskId: 'bg-12345678', background: true, status: 'done', task: '' })
    expect(list[1].doneAt).toBeUndefined() // 起点未知不给耗时
  })
})

// ── taskRef 精确关联（新后端：subagentSpawned/Done 携 taskRef{callId,taskId} + task 全文；
// taskDone 携 subSessionId/stopReason）——精确路径不做标题/FIFO 猜配 ──
describe('waterSubagents：taskRef 精确关联', () => {
  /** 新后端 task 卡：带父会话 sessionId + toolUseId（callId 按 `wa-<父会话>-<toolUseId>` 推导） */
  function refCard(seq: number, toolUseId: string, args: Record<string, unknown>, status = 'streaming', summary?: string) {
    const card = taskCard(seq, args, status, summary)
    return { ...card, sessionId: 'p1', payload: { ...card.payload, content: { ...card.payload.content, toolUseId } } }
  }
  // 同 kind、同标题（前 40 字符相同）的模板化任务书——标题/FIFO 启发式不可区分
  const TEMPLATE = '按统一模板审查模块改动：对照清单逐项过检，只报正确性/安全/协议一致性问题，结论附文件与行号——'
  const taskA = `${TEMPLATE}会话模块`
  const taskB = `${TEMPLATE}时间线模块`

  it('同 kind 同标题模板任务书并发：taskRef 路径零错配（spawn 逆序 + 标题相同 + Done/taskDone 交错）', () => {
    expect(subagentTitleOf('review', taskA)).toBe(subagentTitleOf('review', taskB)) // 前提：标题不可区分
    let t = feed([
      (x) => trackDispatch(x, refCard(3, 'tu-a', { type: 'review', task: taskA, background: true }, 'completed', '后台派发 review bg-aaaaaaaa'), 1000, true),
      (x) => trackDispatch(x, refCard(4, 'tu-b', { type: 'review', task: taskB, background: true }, 'completed', '后台派发 review bg-bbbbbbbb'), 1001, true),
      // spawn 逆序到达（B 先起）；B 只给 taskId、A 只给 callId——两种键各自精确生效
      (x) => trackSpawned(x, { sessionId: 'sub-B', parentId: 'p1', subagentKind: 'review', taskRef: { taskId: 'bg-bbbbbbbb' }, task: taskB }, 1100),
      (x) => trackSpawned(x, { sessionId: 'sub-A', parentId: 'p1', subagentKind: 'review', taskRef: { callId: 'wa-p1-tu-a' }, task: taskA }, 1101),
      (x) => trackSpawnTitle(x, 'sub-B', subagentTitleOf('review', taskB)),
      (x) => trackSpawnTitle(x, 'sub-A', subagentTitleOf('review', taskA)),
    ])
    let [a, b] = deriveSubagentTasks(t)
    expect(a).toMatchObject({ seq: 3, subSessionId: 'sub-A', status: 'running', taskId: 'bg-aaaaaaaa' })
    expect(b).toMatchObject({ seq: 4, subSessionId: 'sub-B', status: 'running', taskId: 'bg-bbbbbbbb' })
    // B 先结束：精确关联的 subagentDone 可信（已知 taskId 也可兜底）→ B 完成；A 不受影响
    t = trackSpawnDone(t, { sessionId: 'sub-B', stopReason: 'end_turn', outcome: 'done', taskRef: { taskId: 'bg-bbbbbbbb' } }, 5000)
    ;[a, b] = deriveSubagentTasks(t)
    expect(b).toMatchObject({ status: 'done', doneAt: 5000, subSessionId: 'sub-B' })
    expect(a.status).toBe('running')
    // taskDone 交错到达（A 先）：各归其主，不生孤儿
    t = trackTaskDone(t, { taskId: 'bg-aaaaaaaa', subagentKind: 'review', outcome: 'failed', subSessionId: 'sub-A', stopReason: 'error' }, 6000)
    t = trackTaskDone(t, { taskId: 'bg-bbbbbbbb', subagentKind: 'review', outcome: 'done', subSessionId: 'sub-B', stopReason: 'end_turn' }, 6001)
    const list = deriveSubagentTasks(t)
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ seq: 3, subSessionId: 'sub-A', status: 'failed', stopReason: 'error', taskId: 'bg-aaaaaaaa', doneAt: 6000 })
    expect(list[1]).toMatchObject({ seq: 4, subSessionId: 'sub-B', status: 'done', stopReason: 'end_turn', taskId: 'bg-bbbbbbbb' })
  })

  it('对照（兼容）：同场景无 taskRef 走启发式——同标题 + 逆序 spawn 仍错配，P1-1 收紧兜住终态', () => {
    let t = feed([
      (x) => trackDispatch(x, refCard(3, 'tu-a', { type: 'review', task: taskA, background: true }, 'completed', '后台派发 review bg-aaaaaaaa'), 1000, true),
      (x) => trackDispatch(x, refCard(4, 'tu-b', { type: 'review', task: taskB, background: true }, 'completed', '后台派发 review bg-bbbbbbbb'), 1001, true),
      (x) => trackSpawned(x, { sessionId: 'sub-B', parentId: 'p1', subagentKind: 'review' }, 1100),
      (x) => trackSpawned(x, { sessionId: 'sub-A', parentId: 'p1', subagentKind: 'review' }, 1101),
      (x) => trackSpawnTitle(x, 'sub-B', subagentTitleOf('review', taskB)),
      (x) => trackSpawnTitle(x, 'sub-A', subagentTitleOf('review', taskA)),
    ])
    expect(deriveSubagentTasks(t).map((e) => e.subSessionId)).toEqual(['sub-B', 'sub-A']) // 标题不可区分 → 错配
    // 已知 taskId 的后台卡不被错配 spawn 的 subagentDone 推终态（启发式 fallback 行为不变）
    t = trackSpawnDone(t, { sessionId: 'sub-B', stopReason: 'end_turn' }, 5000)
    expect(deriveSubagentTasks(t).map((e) => e.status)).toEqual(['running', 'running'])
  })

  it('callId 精确（同步卡无 taskId）：并发先起者配到自己的卡；subagentDone 可信推终态', () => {
    let t = feed([
      (x) => trackDispatch(x, refCard(5, 'tu-1', { type: 'explore', task: '读会话模块' }), 1000, true),
      (x) => trackDispatch(x, refCard(6, 'tu-2', { type: 'explore', task: '读时间线模块' }), 1001, true),
      // 第二张卡的子代理先起：FIFO 会配到第一张，callId 精确配到第二张
      (x) => trackSpawned(x, { sessionId: 'sub-2', parentId: 'p1', subagentKind: 'explore', taskRef: { callId: 'wa-p1-tu-2' }, task: '读时间线模块' }, 1100),
    ])
    let [a, b] = deriveSubagentTasks(t)
    expect(a).toMatchObject({ seq: 5, status: 'spawning' })
    expect(a.subSessionId).toBeUndefined()
    expect(b).toMatchObject({ seq: 6, status: 'running', subSessionId: 'sub-2' })
    t = trackSpawnDone(t, { sessionId: 'sub-2', stopReason: 'max_turns', outcome: 'done' }, 3000)
    ;[, b] = deriveSubagentTasks(t)
    expect(b).toMatchObject({ status: 'done', stopReason: 'max_turns', doneAt: 3000 }) // 工具卡终态未达亦收敛
  })

  it('callId 对应：content.callId 显式携带优先；后端直送裸 toolUseId 亦可命中', () => {
    const explicit = taskCard(7, { type: 'explore', task: 'x' })
    ;(explicit.payload.content as Record<string, unknown>).callId = 'call-7'
    const t = feed([
      (x) => trackDispatch(x, explicit, 1000, true),
      (x) => trackDispatch(x, refCard(8, 'toolu_08', { type: 'explore', task: 'y' }), 1001, true),
      (x) => trackSpawned(x, { sessionId: 'sub-8', parentId: 'p1', subagentKind: 'explore', taskRef: { callId: 'toolu_08' } }, 1100),
      (x) => trackSpawned(x, { sessionId: 'sub-7', parentId: 'p1', subagentKind: 'explore', taskRef: { callId: 'call-7' } }, 1101),
    ])
    const [a, b] = deriveSubagentTasks(t)
    expect(a).toMatchObject({ seq: 7, subSessionId: 'sub-7' })
    expect(b).toMatchObject({ seq: 8, subSessionId: 'sub-8' })
  })

  it('精确路径不做标题/FIFO：键未命中即孤儿（摘要取任务书全文）；卡片 taskId 迟到后自动归位', () => {
    // 卡片仍在派发（旧载荷无 toolUseId → 无 callId；taskId 随 result 到达）
    let t = feed([
      (x) => trackDispatch(x, taskCard(5, { type: 'explore', task: '扫描会话模块', background: true }), 1000, true),
      (x) => trackSpawned(x, { sessionId: 'sub-c', parentId: 'p1', subagentKind: 'explore', taskRef: { taskId: 'bg-cccccccc' }, task: '扫描会话模块' }, 1100),
      (x) => trackSpawnTitle(x, 'sub-c', subagentTitleOf('explore', '扫描会话模块')), // 标题相符也不猜配
    ])
    let list = deriveSubagentTasks(t)
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ key: 'd-5', status: 'spawning' })
    expect(list[1]).toMatchObject({ key: 's-sub-c', task: '扫描会话模块', background: true, taskId: 'bg-cccccccc', status: 'running', subSessionId: 'sub-c' })
    t = trackDispatch(t, taskCard(5, { type: 'explore', task: '扫描会话模块', background: true }, 'completed', '后台派发 explore bg-cccccccc'), 1200, true)
    list = deriveSubagentTasks(t)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ key: 'd-5', status: 'running', subSessionId: 'sub-c', taskId: 'bg-cccccccc' })
  })

  it('孤儿 spawn：任务书全文优先于标题反解（标题截断 40 字符）', () => {
    const long = '梳理'.repeat(30) // 60 字符
    let t = trackSpawned(emptySubagentTrack(), { sessionId: 'sub-9', parentId: 'p1', subagentKind: 'review', task: long }, 3000)
    t = trackSpawnTitle(t, 'sub-9', subagentTitleOf('review', long))
    expect(deriveSubagentTasks(t)[0]).toMatchObject({ key: 's-sub-9', task: long, background: false, status: 'running' })
  })

  it('taskDone 携 subSessionId/stopReason：spawn 缺失的后台卡获得跳转；孤儿 spawn 与其 taskDone 合并为一条', () => {
    // ① 后台卡（taskId 已知）未见 spawn（断连期间丢失）→ taskDone 带子会话 → 可跳转
    const t1 = feed([
      (x) => trackDispatch(x, taskCard(3, { type: 'explore', task: 'A', background: true }, 'completed', '后台派发 explore bg-0000000a'), 1000, true),
      (x) => trackTaskDone(x, { taskId: 'bg-0000000a', subagentKind: 'explore', outcome: 'done', subSessionId: 'sub-a', stopReason: 'max_turns' }, 4000),
    ])
    expect(deriveSubagentTasks(t1)).toEqual([expect.objectContaining({
      key: 'd-3', status: 'done', subSessionId: 'sub-a', stopReason: 'max_turns', taskId: 'bg-0000000a', doneAt: 4000,
    })])
    // ② 派发卡未观测（页面载入前派发）：孤儿 spawn 与其 taskDone（子会话链）合并为一条后台条目
    const t2 = feed([
      (x) => trackSpawned(x, { sessionId: 'sub-b', parentId: 'p1', subagentKind: 'explore', task: '扫描 B' }, 2000),
      (x) => trackTaskDone(x, { taskId: 'bg-0000000b', subagentKind: 'explore', outcome: 'failed', subSessionId: 'sub-b', stopReason: 'error' }, 5000),
    ])
    const list = deriveSubagentTasks(t2)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      key: 's-sub-b', task: '扫描 B', background: true, taskId: 'bg-0000000b', status: 'failed',
      subSessionId: 'sub-b', stopReason: 'error', doneAt: 5000,
    })
  })

  it('taskDone 子会话链纠正启发式错配（无 taskRef 的 spawn）', () => {
    let t = feed([
      (x) => trackDispatch(x, taskCard(3, { type: 'explore', task: 'A', background: true }, 'completed', '后台派发 explore bg-11111111'), 1000, true),
      (x) => trackDispatch(x, taskCard(4, { type: 'explore', task: 'B', background: true }, 'completed', '后台派发 explore bg-22222222'), 1001, true),
      (x) => trackSpawned(x, { sessionId: 'sub-B', parentId: 'p1', subagentKind: 'explore' }, 1100),
      (x) => trackSpawned(x, { sessionId: 'sub-A', parentId: 'p1', subagentKind: 'explore' }, 1101),
    ])
    expect(deriveSubagentTasks(t).map((e) => e.subSessionId)).toEqual(['sub-B', 'sub-A']) // FIFO 错配
    t = trackTaskDone(t, { taskId: 'bg-22222222', subagentKind: 'explore', outcome: 'done', subSessionId: 'sub-B' }, 5000)
    const [a, b] = deriveSubagentTasks(t)
    expect(a).toMatchObject({ seq: 3, subSessionId: 'sub-A', status: 'running' })
    expect(b).toMatchObject({ seq: 4, subSessionId: 'sub-B', status: 'done' })
  })

  it('kind:plugin：Done 携 taskRef 精确归属（不按 FIFO 关最早的同 kind spawn）；重放幂等', () => {
    const t = feed([
      (x) => trackDispatch(x, refCard(3, 'tu-1', { type: 'ext-agent', task: '整理 A' }), 1000, true),
      (x) => trackDispatch(x, refCard(4, 'tu-2', { type: 'ext-agent', task: '整理 B' }), 1001, true),
      (x) => trackSpawned(x, { sessionId: 'p1', parentId: 'p1', subagentKind: 'ext-agent', plugin: '#ext', taskRef: { callId: 'wa-p1-tu-1' }, task: '整理 A' }, 1100),
      (x) => trackSpawned(x, { sessionId: 'p1', parentId: 'p1', subagentKind: 'ext-agent', plugin: '#ext', taskRef: { callId: 'wa-p1-tu-2' }, task: '整理 B' }, 1101),
      (x) => trackSpawned(x, { sessionId: 'p1', parentId: 'p1', subagentKind: 'ext-agent', plugin: '#ext', taskRef: { callId: 'wa-p1-tu-2' } }, 1102), // 重放
      (x) => trackSpawnDone(x, { sessionId: 'p1', subagentKind: 'ext-agent', plugin: '#ext', outcome: 'failed', taskRef: { callId: 'wa-p1-tu-2' } }, 2000),
    ])
    expect(t.spawns).toHaveLength(2)
    const [a, b] = deriveSubagentTasks(t)
    expect(a).toMatchObject({ seq: 3, status: 'running', plugin: '#ext' })
    expect(b).toMatchObject({ seq: 4, status: 'failed', outcome: 'failed', plugin: '#ext' }) // 精确关联：Done outcome 可信
  })

  it('reducer：重复到达只补齐缺省字段（spawned 补 taskRef/task；taskDone 补 subSessionId/stopReason，终态不翻转）', () => {
    let t = trackSpawned(emptySubagentTrack(), { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore' }, 1)
    t = trackSpawned(t, { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore', taskRef: { taskId: 'bg-1', callId: '' }, task: ' 扫描 ' }, 2)
    expect(t.spawns).toHaveLength(1)
    expect(t.spawns[0]).toMatchObject({ spawnedAt: 1, taskRef: { taskId: 'bg-1' }, taskText: '扫描' })
    expect(t.spawns[0].taskRef).not.toHaveProperty('callId') // 空串键归一剔除
    expect(trackSpawned(t, { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore', taskRef: { taskId: 'bg-x' } }, 3)).toBe(t)
    t = trackTaskDone(t, { taskId: 'bg-1', subagentKind: 'explore', outcome: 'done' }, 4)
    t = trackTaskDone(t, { taskId: 'bg-1', subagentKind: 'explore', outcome: 'failed', subSessionId: 'sub-1', stopReason: 'end_turn' }, 5)
    expect(t.taskDones).toEqual([{ taskId: 'bg-1', kind: 'explore', outcome: 'done', at: 4, subSessionId: 'sub-1', stopReason: 'end_turn' }])
    expect(trackTaskDone(t, { taskId: 'bg-1', subSessionId: 'sub-1' }, 6)).toBe(t)
  })
})

// ── 重连对账（agent/taskStatus 结论 + 无 taskId 前端降级）：lost/unknown 停表，事件事实优先 ──
describe('waterSubagents：对账结论（reconcile）', () => {
  const bg = (seq: number, task: string, summary: string, status = 'completed') =>
    taskCard(seq, { type: 'explore', task, background: true }, status, summary)

  it('subagentReconcileTargets：只取无终态后台条目——有 taskId 去重待查，无 taskId 降级（派发在途除外）', () => {
    const t = feed([
      (x) => trackDispatch(x, bg(1, 'A', '后台派发 explore bg-0000000a'), 1000, true), // running → 查
      (x) => trackDispatch(x, bg(2, 'B', '后台派发 explore bg-0000000b'), 1001, true), // spawning → 查
      (x) => trackDispatch(x, bg(3, 'C', '后台派发 explore'), 1002, true), // 旧格式无 taskId → 降级
      (x) => trackDispatch(x, bg(4, 'D', '', 'streaming'), 1003, true), // 派发调用在途（无 taskId）
      (x) => trackDispatch(x, bg(5, 'E', '后台派发 explore bg-0000000e'), 1004, true), // 已终态 → 不查
      (x) => trackDispatch(x, taskCard(6, { type: 'explore', task: '同步' }), 1005, true), // 同步卡 → 不查
      (x) => trackSpawned(x, { sessionId: 'sub-a', parentId: 'p1', subagentKind: 'explore', taskRef: { taskId: 'bg-0000000a' } }, 1100),
      (x) => trackTaskDone(x, { taskId: 'bg-0000000e', subagentKind: 'explore', outcome: 'done' }, 1200),
    ])
    expect(subagentReconcileTargets(t, true)).toEqual({ taskIds: ['bg-0000000a', 'bg-0000000b'], unknownSeqs: [3] })
    // 父会话 turn 已结束仍 streaming 的派发卡（后端重启卡死）：一并降级
    expect(subagentReconcileTargets(t, false)).toEqual({ taskIds: ['bg-0000000a', 'bg-0000000b'], unknownSeqs: [3, 4] })
    expect(subagentReconcileTargets(undefined, false)).toEqual({ taskIds: [], unknownSeqs: [] })
  })

  it('trackTaskStatus：lost → 失联（停表：无 doneAt）；running 保持；done/failed 等价补收 taskDone（补子会话跳转）', () => {
    let t = feed([
      (x) => trackDispatch(x, bg(1, 'A', '后台派发 explore bg-0000000a'), 1000, true),
      (x) => trackDispatch(x, bg(2, 'B', '后台派发 explore bg-0000000b'), 1001, true),
      (x) => trackDispatch(x, bg(3, 'C', '后台派发 explore bg-0000000c'), 1002, true),
      (x) => trackDispatch(x, bg(4, 'D', '后台派发 explore bg-0000000d'), 1003, true),
      (x) => trackSpawned(x, { sessionId: 'sub-a', parentId: 'p1', subagentKind: 'explore', taskRef: { taskId: 'bg-0000000a' } }, 1100),
    ])
    t = trackTaskStatus(t, [
      { taskId: 'bg-0000000a', status: 'lost' },
      { taskId: 'bg-0000000b', status: 'running' },
      { taskId: 'bg-0000000c', status: 'done', subSessionId: 'sub-c', stopReason: 'max_turns' },
      { taskId: 'bg-0000000d', status: 'failed', subSessionId: null, stopReason: null }, // null 值容忍
      { taskId: '', status: 'lost' }, { taskId: 'bg-0000000a', status: 'weird' }, // 非法条目忽略
    ], 9000)
    const [a, b, c, d] = deriveSubagentTasks(t)
    expect(a).toMatchObject({ seq: 1, status: 'lost', subSessionId: 'sub-a', taskId: 'bg-0000000a' })
    expect(a.doneAt).toBeUndefined()
    expect(b).toMatchObject({ seq: 2, status: 'spawning' })
    expect(c).toMatchObject({ seq: 3, status: 'done', subSessionId: 'sub-c', stopReason: 'max_turns', doneAt: 9000 })
    expect(d).toMatchObject({ seq: 4, status: 'failed', outcome: 'failed', doneAt: 9000 })
    expect(d.subSessionId).toBeUndefined()
    expect(t.taskDones.map((x) => x.kind)).toEqual(['explore', 'explore']) // 补收的 taskDone 带条目 kind
  })

  it('结论只在无终态事件时生效：失联后迟到的 taskDone 照推终态；running 回报覆盖旧失联并补子会话；同结论幂等', () => {
    let t = feed([
      (x) => trackDispatch(x, bg(1, 'A', '后台派发 explore bg-0000000a'), 1000, true),
      (x) => trackDispatch(x, bg(2, 'B', '后台派发 explore bg-0000000b'), 1001, true),
    ])
    t = trackTaskStatus(t, [{ taskId: 'bg-0000000a', status: 'lost' }, { taskId: 'bg-0000000b', status: 'lost' }], 5000)
    expect(deriveSubagentTasks(t).map((e) => e.status)).toEqual(['lost', 'lost'])
    expect(trackTaskStatus(t, [{ taskId: 'bg-0000000a', status: 'lost' }], 6000)).toBe(t)
    t = trackTaskDone(t, { taskId: 'bg-0000000a', subagentKind: 'explore', outcome: 'done' }, 7000)
    t = trackTaskStatus(t, [{ taskId: 'bg-0000000b', status: 'running', subSessionId: 'sub-b' }], 8000)
    const [a, b] = deriveSubagentTasks(t)
    expect(a).toMatchObject({ status: 'done', doneAt: 7000 })
    expect(b).toMatchObject({ status: 'spawning', subSessionId: 'sub-b' }) // 未见 spawn 仍待起，但已可跳转
    expect(trackTaskStatus(t, [{ taskId: 'bg-0000000a', status: 'lost' }], 9000)).toBe(t) // 已有终态：不记结论
  })

  it('孤儿 spawn（taskRef.taskId）同样可对账：lost → 失联', () => {
    let t = trackSpawned(emptySubagentTrack(), { sessionId: 'sub-o', parentId: 'p1', subagentKind: 'explore', taskRef: { taskId: 'bg-0000000f' }, task: '孤儿任务' }, 1000)
    expect(subagentReconcileTargets(t, false).taskIds).toEqual(['bg-0000000f'])
    t = trackTaskStatus(t, [{ taskId: 'bg-0000000f', status: 'lost' }], 2000)
    expect(deriveSubagentTasks(t)[0]).toMatchObject({ key: 's-sub-o', status: 'lost', background: true })
  })

  it('无 taskId 降级 unknown（停表）；卡片其后拿到 taskId / 又观测到 spawn / subagentDone 兜底 → 回到常规派生', () => {
    let t = feed([
      (x) => trackDispatch(x, bg(1, 'A', '', 'streaming'), 1000, true), // 派发调用卡死（turn 已结束）
      (x) => trackDispatch(x, bg(2, 'B', '后台派发 explore'), 1001, true), // 旧格式：子代理排队中
      (x) => trackDispatch(x, bg(3, 'C', '后台派发 explore'), 1002, true), // 旧格式：子代理已起
      (x) => trackSpawned(x, { sessionId: 'sub-c', parentId: 'p1', subagentKind: 'explore' }, 1100),
      (x) => trackSpawnTitle(x, 'sub-c', subagentTitleOf('explore', 'C')),
    ])
    const { unknownSeqs } = subagentReconcileTargets(t, false)
    expect(unknownSeqs).toEqual([1, 2, 3])
    t = trackVerdictUnknown(t, unknownSeqs, 2000)
    let list = deriveSubagentTasks(t)
    expect(list.map((e) => e.status)).toEqual(['unknown', 'unknown', 'unknown'])
    expect(list.every((e) => e.doneAt == null)).toBe(true)
    expect(subagentReconcileTargets(t, false)).toEqual({ taskIds: [], unknownSeqs: [] }) // 已降级不再重复
    // 1：派发卡迟到完成、拿到 taskId → 结论失效（回到可查询的常规条目）
    t = trackDispatch(t, bg(1, 'A', '后台派发 explore bg-0000000a'), 2100, false)
    // 2：结论之后观测到 spawn（子代理仍存活）→ running
    t = trackSpawned(t, { sessionId: 'sub-b', parentId: 'p1', subagentKind: 'explore' }, 2200)
    t = trackSpawnTitle(t, 'sub-b', subagentTitleOf('explore', 'B'))
    // 3：subagentDone 兜底（无 taskId 后台卡）→ 终态
    t = trackSpawnDone(t, { sessionId: 'sub-c', stopReason: 'end_turn' }, 2300)
    list = deriveSubagentTasks(t)
    expect(list[0]).toMatchObject({ seq: 1, status: 'spawning', taskId: 'bg-0000000a' })
    expect(list[1]).toMatchObject({ seq: 2, status: 'running', subSessionId: 'sub-b' })
    expect(list[2]).toMatchObject({ seq: 3, status: 'done', doneAt: 2300 })
  })
})

// ── 续作（内部计划 M3）：task_resume 在同一子会话追加新任务——续作卡 = dispatch，
//    subagentResumed = 同一子会话的又一次运行；首跑事实口径不变 ──
describe('waterSubagents：续作（task_resume）', () => {
  /** 派发类工具卡 envelope（携 toolUseId → 执行链 callId = wa-<父会话>-<toolUseId>） */
  function card(tool: 'task' | 'task_resume', seq: number, toolUseId: string, args: Record<string, unknown>, status = 'streaming', summary?: string) {
    return {
      eventSeq: seq, kind: 'toolCall', sessionId: 'p1',
      payload: {
        status,
        content: {
          tool, args, risk: 'a', toolUseId,
          ...(status !== 'streaming' ? { result: { isOk: status === 'completed', summary: summary ?? '', truncated: false } } : {}),
        },
      },
    }
  }
  const first = (seq: number, tu: string, status = 'streaming', summary?: string) =>
    card('task', seq, tu, { type: 'explore', task: '摸底会话模块' }, status, summary)
  const resume = (seq: number, tu: string, status = 'streaming', summary?: string, background = false) =>
    card('task_resume', seq, tu, { sessionId: ' sub-1 ', task: '按审查意见返工', ...(background ? { background: true } : {}) }, status, summary)
  const resumedEv = (callId: string, extra: Record<string, unknown> = {}) => ({
    sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore', task: '按审查意见返工', taskRef: { callId }, resume: true, ...extra,
  })

  it('isDispatchTool：task / task_resume 为派发类；task_output、todo_* 不是', () => {
    expect(isDispatchTool('task')).toBe(true)
    expect(isDispatchTool('task_resume')).toBe(true)
    expect(isDispatchTool('task_output')).toBe(false)
    expect(isDispatchTool('todo_write')).toBe(false)
    expect(isDispatchTool(undefined)).toBe(false)
  })

  it('fork 派发卡（M2）：派发事实带 fork 标记、派生条目带出；缺省派发与其它取值不带', () => {
    const t = trackDispatch(emptySubagentTrack(),
      taskCard(5, { type: 'general-purpose', task: '实现方案', contextMode: 'fork' }, 'streaming'), 1000, true)
    expect(t.dispatches[0]).toMatchObject({ seq: 5, kind: 'general-purpose', fork: true })
    expect(t.dispatches[0].resume).toBe(false)
    const [e] = deriveSubagentTasks(t)
    expect(e).toMatchObject({ key: 'd-5', kind: 'general-purpose', task: '实现方案', fork: true })
    expect(e.resume).toBeUndefined()
    // 迟到帧补标记（卡片首帧无 args、后续帧才有）→ 更新同一事实
    const late = trackDispatch(t, { ...taskCard(5, { contextMode: 'fork' }, 'streaming'), eventSeq: 5 }, 1001, true)
    expect(late.dispatches[0].fork).toBe(true)
    // 缺省派发 / 大小写不符的取值（后端会拒）不当作 fork
    const iso = trackDispatch(emptySubagentTrack(), taskCard(6, { type: 'general-purpose', task: '实现方案' }), 1000, true)
    expect(iso.dispatches[0].fork).toBeUndefined()
    expect(deriveSubagentTasks(iso)[0].fork).toBeUndefined()
    const odd = trackDispatch(emptySubagentTrack(),
      taskCard(7, { type: 'general-purpose', task: 'x', contextMode: 'FORK' }), 1000, true)
    expect(odd.dispatches[0].fork).toBeUndefined()
  })

  it('续作卡：登记为派发事实（resume 标记、kind 待事件补齐、目标子会话取参数）——事件未到即有子会话入口', () => {
    const t = trackDispatch(emptySubagentTrack(), resume(5, 'tu-5'), 1000, true)
    expect(t.dispatches[0]).toMatchObject({
      seq: 5, kind: '', task: '按审查意见返工', background: false, resume: true, subSessionId: 'sub-1', callId: 'wa-p1-tu-5',
    })
    expect(deriveSubagentTasks(t)[0]).toMatchObject({ key: 'd-5', resume: true, status: 'spawning', subSessionId: 'sub-1' })
    // 快照页不登记（历史续作卡的后台终态无从得知）
    expect(trackDispatch(emptySubagentTrack(), resume(6, 'tu-6'), 1000, false).dispatches).toEqual([])
  })

  it('同步续作全链路：首跑与续作各成一条；续作终态按 taskRef 归续作卡，首跑条目不被改写；事件重放幂等', () => {
    let t = feed([
      (x) => trackDispatch(x, first(1, 'tu-1'), 1000, true),
      (x) => trackSpawned(x, { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore', task: '摸底会话模块', taskRef: { callId: 'wa-p1-tu-1' } }, 1100),
      (x) => trackSpawnDone(x, { sessionId: 'sub-1', stopReason: 'end_turn', outcome: 'done', taskRef: { callId: 'wa-p1-tu-1' } }, 2000),
      (x) => trackDispatch(x, first(1, 'tu-1', 'completed', 'task explore 完成'), 2010, true),
      (x) => trackDispatch(x, resume(2, 'tu-2'), 3000, true),
    ])
    expect(deriveSubagentTasks(t).map((e) => [e.key, e.status, e.resume]))
      .toEqual([['d-1', 'done', undefined], ['d-2', 'spawning', true]])

    t = trackSpawned(t, resumedEv('wa-p1-tu-2'), 3100)
    expect(t.spawns).toHaveLength(2)
    expect(trackSpawned(t, resumedEv('wa-p1-tu-2'), 3200)).toBe(t) // 重放幂等
    let list = deriveSubagentTasks(t)
    expect(list[1]).toMatchObject({ key: 'd-2', status: 'running', resume: true, kind: 'explore', subSessionId: 'sub-1', task: '按审查意见返工' })
    expect(list[0]).toMatchObject({ key: 'd-1', status: 'done' })

    t = trackSpawnDone(t, { sessionId: 'sub-1', stopReason: 'end_turn', outcome: 'done', taskRef: { callId: 'wa-p1-tu-2' }, resume: true }, 4000)
    list = deriveSubagentTasks(t)
    expect(list[1]).toMatchObject({ status: 'done', doneAt: 4000, stopReason: 'end_turn' })
    expect(list[0]).toMatchObject({ status: 'done', stopReason: 'end_turn' })
    expect(t.spawns.map((s) => [s.resume, s.doneAt])).toEqual([[undefined, 2000], [true, 4000]])
  })

  it('终态只认未结束的运行：续作 Done 不带 taskRef 时落到未结束的续作运行，已结束的首跑不被改写', () => {
    let t = feed([
      (x) => trackSpawned(x, { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore' }, 1000),
      (x) => trackSpawnDone(x, { sessionId: 'sub-1', stopReason: 'end_turn' }, 2000),
      (x) => trackSpawned(x, { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore', resume: true }, 3000),
    ])
    t = trackSpawnDone(t, { sessionId: 'sub-1', stopReason: 'user_cancel' }, 4000)
    expect(t.spawns.map((s) => s.stopReason)).toEqual(['end_turn', 'user_cancel'])
    // 重放：两次运行都已结束 → 幂等无变化
    expect(trackSpawnDone(t, { sessionId: 'sub-1', stopReason: 'user_cancel' }, 4001)).toBe(t)
  })

  it('后台续作：taskDone(taskId) 只归续作运行；首跑仍在跑时两条孤儿条目各归各，续作卡迟到后按 taskId 归位', () => {
    let t = feed([
      (x) => trackSpawned(x, { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore', taskRef: { callId: 'wa-p1-tu-1' }, task: '首跑任务' }, 1000),
      (x) => trackSpawned(x, resumedEv('wa-p1-tu-9', { taskRef: { callId: 'wa-p1-tu-9', taskId: 'bg-99999999' }, task: '续作任务' }), 3000),
      (x) => trackTaskDone(x, { taskId: 'bg-99999999', subagentKind: 'explore', outcome: 'done', subSessionId: 'sub-1', stopReason: 'end_turn' }, 4000),
    ])
    let list = deriveSubagentTasks(t)
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ key: 's-sub-1', task: '首跑任务', status: 'running' })
    expect(list[1]).toMatchObject({ key: 's-sub-1-3000', task: '续作任务', status: 'done', resume: true, taskId: 'bg-99999999', doneAt: 4000 })

    t = trackDispatch(t, resume(2, 'tu-9', 'completed', '后台续作 bg-99999999', true), 2500, true)
    list = deriveSubagentTasks(t)
    expect(list.map((e) => [e.key, e.status])).toEqual([['s-sub-1', 'running'], ['d-2', 'done']])
    expect(list[1]).toMatchObject({ resume: true, taskId: 'bg-99999999', subSessionId: 'sub-1' })
  })

  it('续作运行不参与标题/FIFO 猜配：无 taskRef 的续作运行不被同 kind 的首跑后台卡承接', () => {
    const t = feed([
      (x) => trackDispatch(x, card('task', 1, 'tu-1', { type: 'explore', task: '摸底会话模块', background: true }), 1000, true),
      (x) => trackSpawned(x, { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore', resume: true }, 1100),
      (x) => trackSpawnTitle(x, 'sub-1', subagentTitleOf('explore', '摸底会话模块')),
    ])
    const list = deriveSubagentTasks(t)
    expect(list[0]).toMatchObject({ key: 'd-1', status: 'spawning' })
    expect(list[1]).toMatchObject({ key: 's-sub-1-1100', status: 'running', resume: true })
  })

  it('冷刷新合成事实（taskIndex 条目携 resume）不并入首跑；首跑幂等口径不变（taskRef 相异也不新增）', () => {
    let t = trackSpawned(emptySubagentTrack(), { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore', taskRef: { callId: 'wa-p1-tu-1' } }, 1000)
    const synth = { sessionId: 'sub-1', subagentKind: 'subagent', taskRef: { callId: 'wa-p1-tu-7', taskId: 'bg-77777777' }, resume: true }
    t = trackSpawned(t, synth, 2000)
    expect(t.spawns.map((s) => s.resume)).toEqual([undefined, true])
    expect(trackSpawned(t, synth, 2100)).toBe(t) // 重放幂等
    // 首跑：同子会话的重复事件（taskRef 相异）不新增
    expect(trackSpawned(t, { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore', taskRef: { callId: 'wa-p1-tu-2' } }, 2200).spawns).toHaveLength(2)
    // 标题回填覆盖同一子会话的全部运行
    t = trackSpawnTitle(t, 'sub-1', 'explore: 摸底会话模块')
    expect(t.spawns.map((s) => s.title)).toEqual(['explore: 摸底会话模块', 'explore: 摸底会话模块'])
  })
})

describe('waterSubagents：reducer 守卫', () => {
  it('create=false（快照/恢复页）不登记新事实，只同步已登记事实；终态不回退', () => {
    const empty = emptySubagentTrack()
    expect(trackDispatch(empty, taskCard(5, { type: 'explore', task: 'x', background: true }, 'completed'), 1, false)).toBe(empty)
    let t = trackDispatch(empty, taskCard(5, { type: 'explore', task: 'x' }), 1, true)
    t = trackDispatch(t, taskCard(5, { type: 'explore', task: 'x' }, 'completed'), 2, false)
    expect(t.dispatches[0]).toMatchObject({ itemStatus: 'completed', endedAt: 2 })
    const same = trackDispatch(t, taskCard(5, { type: 'explore', task: 'x' }), 3, true) // 迟到 streaming 帧
    expect(same).toBe(t)
    // 非 task 工具卡忽略
    expect(trackDispatch(t, { eventSeq: 9, kind: 'toolCall', payload: { status: 'streaming', content: { tool: 'read' } } }, 4, true)).toBe(t)
  })

  it('spawned/taskDone 幂等；未知子会话的 subagentDone 忽略', () => {
    let t = trackSpawned(emptySubagentTrack(), { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore' }, 1)
    expect(trackSpawned(t, { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore' }, 2)).toBe(t)
    expect(trackSpawnDone(t, { sessionId: 'sub-x', stopReason: 'end_turn' }, 3)).toBe(t)
    t = trackTaskDone(t, { taskId: 'bg-1', subagentKind: 'explore', outcome: 'done' }, 4)
    expect(trackTaskDone(t, { taskId: 'bg-1', subagentKind: 'explore', outcome: 'done' }, 5)).toBe(t)
    t = trackSpawnDone(t, { sessionId: 'sub-1', stopReason: 'end_turn' }, 6)
    expect(trackSpawnDone(t, { sessionId: 'sub-1', stopReason: 'error' }, 7)).toBe(t)
  })

  it('parentOfSubSession 按 spawn 事实反查父会话', () => {
    const tracks = { p1: trackSpawned(emptySubagentTrack(), { sessionId: 'sub-1', parentId: 'p1', subagentKind: 'explore' }, 1) }
    expect(parentOfSubSession(tracks, 'sub-1')).toBe('p1')
    expect(parentOfSubSession(tracks, 'sub-2')).toBeUndefined()
  })
})

describe('waterSubagents：口径函数', () => {
  it('spawnOutcome：end_turn/max_turns=done，其余 failed；outcome 字段优先', () => {
    expect(spawnOutcome({ stopReason: 'end_turn' })).toBe('done')
    expect(spawnOutcome({ stopReason: 'max_turns' })).toBe('done')
    expect(spawnOutcome({ stopReason: 'user_cancel' })).toBe('failed')
    expect(spawnOutcome({ stopReason: 'error' })).toBe('failed')
    expect(spawnOutcome({ outcome: 'done' })).toBe('done')
  })

  it('subagentTitleOf：按字符（码点）取前 40，与后端 chars().take(40) 一致', () => {
    const task = '😀'.repeat(45)
    const title = subagentTitleOf('explore', task)
    expect(title.startsWith('explore: ')).toBe(true)
    expect(Array.from(title.slice('explore: '.length))).toHaveLength(40)
  })

  it('formatElapsed：秒 / 分秒 / 时分；负值归零', () => {
    expect(formatElapsed(12_400)).toBe('12s')
    expect(formatElapsed(65_000)).toBe('1m05s')
    expect(formatElapsed(3_720_000)).toBe('1h02m')
    expect(formatElapsed(-5)).toBe('0s')
  })
})

// ── 结构化 meta（内部计划 M4 展示通道）：派发类工具结果 result.meta.subagent 随时间线
//    持久——子会话 id / 终止原因 / fork 快照边界由卡片结果到达时并入派发事实 ──
describe('waterSubagents：结果 meta（M4）', () => {
  const meta = {
    subagent: { subSessionId: ' sub-5 ', stopReason: 'end_turn', contextMode: 'fork', sourceTurnId: 'p-turn-1' },
  }
  const doneCard = (seq: number, args: Record<string, unknown>, m: unknown) => ({
    eventSeq: seq, kind: 'toolCall', sessionId: 'p1',
    payload: {
      status: 'completed',
      content: {
        tool: 'task', args, risk: 'a', toolUseId: `tu-${seq}`,
        result: { isOk: true, summary: 'task general-purpose 完成', truncated: false, meta: m },
      },
    },
  })

  it('同步 task 卡结果到达：并入子会话 id（trim）、终止原因、快照边界；meta 的 contextMode=fork 兜底 fork 标记', () => {
    let t = trackDispatch(emptySubagentTrack(),
      { eventSeq: 5, kind: 'toolCall', sessionId: 'p1', payload: { status: 'streaming', content: { tool: 'task', args: { type: 'general-purpose', task: '实现方案' }, toolUseId: 'tu-5' } } },
      1000, true)
    expect(t.dispatches[0].subSessionId).toBeUndefined()
    expect(t.dispatches[0].fork).toBeUndefined()
    // 结果帧（卡片参数里没有 contextMode——fork 只能从 meta 得知）
    t = trackDispatch(t, doneCard(5, { type: 'general-purpose', task: '实现方案' }, meta), 1001, true)
    expect(t.dispatches[0]).toMatchObject({
      seq: 5, subSessionId: 'sub-5', stopReason: 'end_turn', sourceTurnId: 'p-turn-1', fork: true, itemStatus: 'completed',
    })
    const [row] = deriveSubagentTasks(t)
    expect(row).toMatchObject({
      key: 'd-5', status: 'done', subSessionId: 'sub-5', stopReason: 'end_turn', sourceTurnId: 'p-turn-1', fork: true,
    })
    // 同帧重放：无变化（引用相等）
    expect(trackDispatch(t, doneCard(5, { type: 'general-purpose', task: '实现方案' }, meta), 1002, true)).toBe(t)
  })

  it('续作卡：子会话入口取参数（卡一出现即有）；结果到达后补终止原因与来源派发的快照边界', () => {
    const streaming = { eventSeq: 7, kind: 'toolCall', sessionId: 'p1', payload: { status: 'streaming', content: { tool: 'task_resume', args: { sessionId: 'sub-5', task: '按审查意见返工' }, toolUseId: 'tu-7' } } }
    let t = trackDispatch(emptySubagentTrack(), streaming, 1000, true)
    expect(t.dispatches[0].subSessionId).toBe('sub-5')
    const resumedMeta = { subagent: { subSessionId: 'sub-5', stopReason: 'end_turn', contextMode: 'fork', sourceTurnId: 'p-turn-1' } }
    t = trackDispatch(t, {
      ...streaming,
      payload: { status: 'completed', content: { ...streaming.payload.content, result: { isOk: true, summary: 'task_resume general-purpose 完成', meta: resumedMeta } } },
    }, 1001, true)
    expect(t.dispatches[0]).toMatchObject({ resume: true, subSessionId: 'sub-5', stopReason: 'end_turn', sourceTurnId: 'p-turn-1' })
    // 续作卡不是 task：meta 的 contextMode 不给续作卡打 fork 标记（fork 徽标只属首跑派发卡）
    expect(t.dispatches[0].fork).toBeUndefined()
  })

  it('起跑事件携 sourceTurnId（M2 subagentSpawned）：孤儿运行条目带出；重放（不带）幂等不抹', () => {
    const ev = { sessionId: 'sub-5', parentId: 'p1', subagentKind: 'general-purpose', sourceTurnId: 'p-turn-1' }
    let t = trackSpawned(emptySubagentTrack(), ev, 1000)
    expect(deriveSubagentTasks(t)[0]).toMatchObject({ key: 's-sub-5', sourceTurnId: 'p-turn-1' })
    t = trackSpawned(t, { ...ev, sourceTurnId: undefined }, 1001)
    expect(t.spawns[0].sourceTurnId).toBe('p-turn-1')
    expect(deriveSubagentTasks(t)[0].sourceTurnId).toBe('p-turn-1')
    // isolated 派发（sourceTurnId=null）不带
    const iso = trackSpawned(emptySubagentTrack(), { sessionId: 'sub-6', parentId: 'p1', subagentKind: 'explore', sourceTurnId: null }, 1000)
    expect(deriveSubagentTasks(iso)[0].sourceTurnId).toBeUndefined()
  })

  it('坏形状容错：meta 非对象 / subagent 非对象 / 空串字段——不并入任何字段；快照页（create=false）带 meta 也不登记', () => {
    for (const bad of [undefined, 'sub-5', { subagent: 'x' }, { subagent: { subSessionId: '  ', stopReason: '' } }, { subagent: null }]) {
      const t = trackDispatch(emptySubagentTrack(), doneCard(9, { type: 'explore', task: '摸底' }, bad), 1000, true)
      expect(t.dispatches[0].subSessionId).toBeUndefined()
      expect(t.dispatches[0].stopReason).toBeUndefined()
      expect(t.dispatches[0].sourceTurnId).toBeUndefined()
      expect(t.dispatches[0].fork).toBeUndefined()
    }
    expect(trackDispatch(emptySubagentTrack(), doneCard(9, { type: 'explore', task: '摸底' }, meta), 1000, false).dispatches).toEqual([])
  })
})

// ── 待确认（needs_input；内部计划 §5.2 / §6.3）：子代理请求人工确认——终态但可续跑 ──
describe('waterSubagents：待确认（needs_input，Phase 2a）', () => {
  const question: WaterSubagentQuestion = {
    kind: 'choice', title: '采用哪种迁移方案？', context: '两套方案都可行',
    options: [
      { id: 'a', label: '渐进迁移', description: '分三期' },
      { id: 'b', label: '一次性切换' },
    ],
    recommendedOptionId: 'a', allowFreeText: true,
  }
  const streaming = (seq: number, args: Record<string, unknown>, tool = 'task') => ({
    eventSeq: seq, kind: 'toolCall', sessionId: 'p1',
    payload: { status: 'streaming', content: { tool, args, risk: 'b', toolUseId: `tu-${seq}` } },
  })
  const done = (seq: number, args: Record<string, unknown>, meta: unknown, tool = 'task', summary = 'task general-purpose 待确认') => ({
    ...streaming(seq, args, tool),
    payload: { status: 'completed', content: { tool, args, risk: 'b', toolUseId: `tu-${seq}`, result: { isOk: true, summary, truncated: false, meta } } },
  })
  const syncArgs = { type: 'general-purpose', task: '迁移旧接口' }
  const needsMeta = { subagent: { subSessionId: 'sub-6', stopReason: 'needs_input', contextMode: 'isolated', sourceTurnId: null, question } }
  const bgArgs = { type: 'general-purpose', task: '迁移旧接口', background: true }

  it('spawnOutcome：needs_input（outcome 或 stopReason）= 待确认，不并入 failed；outcome=done 优先于 stopReason', () => {
    expect(spawnOutcome({ outcome: 'needs_input' })).toBe('needs_input')
    expect(spawnOutcome({ stopReason: 'needs_input' })).toBe('needs_input')
    expect(spawnOutcome({ outcome: 'done', stopReason: 'needs_input' })).toBe('done')
    expect(spawnOutcome({ outcome: 'weird', stopReason: 'needs_input' })).toBe('failed')
    expect(spawnOutcome({ stopReason: 'end_turn' })).toBe('done')
    expect(spawnOutcome({ stopReason: 'error' })).toBe('failed')
  })

  it('questionOf：只认带非空 title 的对象；未知 kind 按 input；选项只留 id+label 齐全者；缺省布尔位不出键', () => {
    expect(questionOf(undefined)).toBeUndefined()
    expect(questionOf('x')).toBeUndefined()
    expect(questionOf({ kind: 'choice', title: '  ' })).toBeUndefined()
    expect(questionOf({ title: '继续？' })).toEqual({ kind: 'input', title: '继续？' })
    expect(questionOf({ kind: 'yesno', title: 't', multiSelect: 'yes' })).toEqual({ kind: 'input', title: 't' })
    expect(questionOf({
      kind: 'confirm', title: '删除？', options: [{ id: 'a' }, { label: 'b' }, 'junk', { id: 'c', label: 'C', description: '' }],
    })).toEqual({ kind: 'confirm', title: '删除？' })
    expect(questionOf(question)).toEqual(question)
    // 非 needs_input 终态即使载荷带 question 也不并入
    expect(trackDispatch(emptySubagentTrack(), done(5, syncArgs, { subagent: { subSessionId: 'sub-6', stopReason: 'end_turn', question } }), 1000, true)
      .dispatches[0].question).toBeUndefined()
  })

  it('同步 task 卡：结果 meta.stopReason=needs_input → status=needs_input（非完成非失败）、带问题与子会话、停表；同帧重放幂等', () => {
    let t = trackDispatch(emptySubagentTrack(), streaming(5, syncArgs), 1000, true)
    expect(deriveSubagentTasks(t)[0].status).toBe('spawning')
    t = trackDispatch(t, done(5, syncArgs, needsMeta), 1001, true)
    const [row] = deriveSubagentTasks(t)
    expect(row).toMatchObject({
      key: 'd-5', status: 'needs_input', subSessionId: 'sub-6', stopReason: 'needs_input', doneAt: 1001, question,
    })
    expect(row.outcome).toBeUndefined() // 同步卡无 outcome 事实——状态由 meta 判定
    expect(trackDispatch(t, done(5, syncArgs, needsMeta), 1002, true)).toBe(t) // 问题对象引用保持不变
    // 之后的 task_resume 续作卡是另一条派发（不回写首跑卡的待确认状态）
    t = trackDispatch(t, done(6, { sessionId: 'sub-6', task: '采用方案 a' }, { subagent: { subSessionId: 'sub-6', stopReason: 'end_turn', contextMode: 'isolated' } }, 'task_resume', 'task_resume general-purpose 完成'), 2000, true)
    const rows = deriveSubagentTasks(t)
    expect(rows.map((r) => r.status)).toEqual(['needs_input', 'done'])
    expect(rows[1]).toMatchObject({ resume: true, kind: '' })
  })

  it('后台卡：subagentDone(outcome=needs_input + question) 即待确认并带问题；taskDone 补 taskId；不再是对账目标', () => {
    let t = trackDispatch(emptySubagentTrack(), done(7, bgArgs, undefined, 'task', '后台派发 general-purpose bg-0000000a'), 1000, true)
    t = trackSpawned(t, { sessionId: 'sub-7', parentId: 'p1', subagentKind: 'general-purpose', taskRef: { taskId: 'bg-0000000a' }, task: '迁移旧接口' }, 1100)
    expect(deriveSubagentTasks(t)[0].status).toBe('running')
    expect(subagentReconcileTargets(t, false).taskIds).toEqual(['bg-0000000a'])
    t = trackSpawnDone(t, { sessionId: 'sub-7', outcome: 'needs_input', stopReason: 'needs_input', question }, 9000)
    const [row] = deriveSubagentTasks(t)
    expect(row).toMatchObject({ status: 'needs_input', outcome: 'needs_input', stopReason: 'needs_input', doneAt: 9000, question, subSessionId: 'sub-7' })
    expect(subagentReconcileTargets(t, false)).toEqual({ taskIds: [], unknownSeqs: [] }) // 终态：不再逐轮对账
    t = trackTaskDone(t, { taskId: 'bg-0000000a', subagentKind: 'general-purpose', outcome: 'needs_input', subSessionId: 'sub-7', stopReason: 'needs_input' }, 9005)
    expect(deriveSubagentTasks(t)[0]).toMatchObject({ status: 'needs_input', taskId: 'bg-0000000a', question })
    expect(deriveSubagentTasks(t)).toHaveLength(1) // taskDone 已归属，不生孤儿条目
  })

  it('冷刷新对账（§6.3）：agent/taskStatus=needs_input 等价补收 taskDone（带 question）——条目不再卡在「执行中」', () => {
    let t = trackDispatch(emptySubagentTrack(), done(8, bgArgs, undefined, 'task', '后台派发 general-purpose bg-0000000b'), 1000, true)
    expect(deriveSubagentTasks(t)[0].status).toBe('spawning')
    t = trackTaskStatus(t, [{
      taskId: 'bg-0000000b', status: 'needs_input', subSessionId: 'sub-8', stopReason: 'needs_input', result: '待确认', question,
    }], 9000)
    const [row] = deriveSubagentTasks(t)
    expect(row).toMatchObject({ status: 'needs_input', outcome: 'needs_input', taskId: 'bg-0000000b', subSessionId: 'sub-8', stopReason: 'needs_input', doneAt: 9000, question })
    expect(t.taskDones[0]).toMatchObject({ kind: 'general-purpose', outcome: 'needs_input', question })
    expect(subagentReconcileTargets(t, false)).toEqual({ taskIds: [], unknownSeqs: [] })
    // 已由事件补收终态但缺问题 → 对账回报只补 question（幂等：再报不变）
    let u = trackTaskDone(emptySubagentTrack(), { taskId: 'bg-0000000c', subagentKind: 'explore', outcome: 'needs_input' }, 5000)
    u = trackTaskStatus(u, [{ taskId: 'bg-0000000c', status: 'needs_input', question }], 6000)
    expect(u.taskDones[0].question).toEqual(question)
    expect(trackTaskStatus(u, [{ taskId: 'bg-0000000c', status: 'needs_input', question }], 7000)).toBe(u)
    expect(deriveSubagentTasks(u)[0]).toMatchObject({ key: 't-bg-0000000c', status: 'needs_input', question })
  })

  it('页面载入前派发（孤儿运行）：taskDone(needs_input) → 孤儿条目待确认并带问题；失联结论不覆盖已有终态', () => {
    let t = trackSpawned(emptySubagentTrack(), { sessionId: 'sub-o', parentId: 'p1', subagentKind: 'general-purpose', taskRef: { taskId: 'bg-0000000f' }, task: '迁移旧接口' }, 1000)
    t = trackTaskDone(t, { taskId: 'bg-0000000f', subagentKind: 'general-purpose', outcome: 'needs_input', subSessionId: 'sub-o', stopReason: 'needs_input', question }, 8000)
    expect(deriveSubagentTasks(t)[0]).toMatchObject({ key: 's-sub-o', status: 'needs_input', question, doneAt: 8000 })
    expect(trackTaskStatus(t, [{ taskId: 'bg-0000000f', status: 'lost' }], 9000)).toBe(t)
  })
})
