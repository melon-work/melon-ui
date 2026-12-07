// ── water 子代理分派跟踪（纯逻辑：事实登记 reducer + 派生视图；状态由 useWater 持有）──
//
// 事实源（均为本端 live 观测——快照/恢复页不登记新事实：历史卡的后台终态无从得知）：
//  1. dispatch：父会话 task 工具卡（water/onItem* toolCall，tool=task）——kind=args.type、
//     task=args.task、background=args.background===true、卡片状态、toolUseId（→ 执行链 callId）
//  2. spawn：water/onSessionEvent subagentSpawned / subagentDone（sessionId=子会话 id；
//     kind:plugin 程序式 agent 无子会话——sessionId=父会话并携 plugin，Done 携 outcome）。
//     新后端增量：Spawned 携 taskRef{callId?,taskId?} + task（任务书全文）；Done 携
//     parentId + taskRef + outcome
//  3. taskDone：water/onSessionEvent taskDone（后台派发终态：sessionId=父会话、taskId=bg-*、
//     subagentKind、outcome=done|failed；新后端增量：subSessionId + stopReason）
//
// wire 兼容（增量字段缺省即走启发式 fallback——旧后端行为不变）：
//  - toolCall result summary 已携带 bg-* id（后端 task_exec 随配套修带上）——summary/error
//    文本可提取即走 taskId 精确匹配；提取不到（历史快照/旧后端）退化为类型+顺序关联；
//  - 旧后端 subagentSpawned 不带 taskRef/task 文本、taskDone 不带 subSessionId——派生期
//    启发式关联（标题/FIFO）；agent/invoke、自愈派生的 spawn 同样无 taskRef；
//  - taskDone 已改 emit_session（会话订阅者 ∪ 打开 rootPath 客户端，与 subagentSpawned/
//    Done 同口径）——跨项目查看/无目录会话可达。终态收敛规则（评审 P1-1 收紧）：已知
//    taskId 的后台卡只认 taskDone（防 FIFO 错配把在跑任务串成完成）；无 taskId 的后台卡与
//    「标题唯一命中」的同步卡保留 subagentDone 兜底，FIFO 猜配的同步卡不兜底（保持执行中）；
//    精确键关联的卡（spawn 确属该卡，无错配风险）subagentDone 一律可兜底。
//
// 关联规则（每次从事实重新派生：迟到信息（子会话标题/卡片 taskId）自动纠正，无需交换修补）：
//  spawn → dispatch：⓪ 精确键——taskRef.taskId = 卡片 taskId；taskRef.callId = 卡片执行链
//    callId（content.callId，缺省按 water-agent 口径 `wa-<父会话>-<toolUseId>` 推导）；以及
//    taskDone(taskId, subSessionId) 链（taskId 命中的卡 ↔ 该子会话的 spawn）。携 taskRef 的
//    spawn 只走精确键、不做标题/FIFO 猜配——键未命中即派发卡未被本端观测（孤儿条目）。
//    无 taskRef 者：① 子会话标题匹配（后端标题 = `${type}: ${task 前 40 字符}`，sessionGet
//    异步补齐）；② 尚无标题者按 kind FIFO（dispatch 按 eventSeq 序）。可承接条件：同 kind；
//    后台卡未失败（失败 = 派发即拒，从未起子代理）；同步卡未在该 spawn 之前结束。
//  taskDone → 后台 dispatch：① taskId 精确（卡片文本可提取时）；② 精确链（承接的 spawn 子会话 /
//    taskRef.taskId 与之相符的卡）；③ 精确链指向未承接的 spawn → 并入该孤儿 spawn 条目；
//    ④ 同 kind 未配 taskDone 者中「子代理已结束且 stopReason 口径一致」优先（FIFO by doneAt）
//    > 从未起子代理（定义解析失败只有 taskDone）> 运行中 > 其余（精确键相悖者排除）；
//    无候选 → 页面载入前派发的孤儿条目（仍上看板；携 subSessionId 时可跳转）。
//
// 状态口径：后台卡 spawning（已派发、子代理未起——信号量排队/建子会话中）→ running（spawned）
// → done/needs_input/failed（taskDone 权威；先到的 subagentDone 按 outcome / stopReason 映射：
// end_turn/max_turns = done、needs_input = needs_input，其余 failed——与 task_exec 后台 outcome
// 判定同口径）。同步卡以工具卡终态为准。
//
// 待确认（needs_input，内部计划 §5.2 / §6.3）：子代理经 subagent_request_input 请求人工
// 确认——「终态但可续跑」，不是失败：停表、看板不冒充完成/执行中。问题结构随四处载荷到达
// （同步卡 result.meta.subagent.question / subagentDone 与 taskDone 事件的 question / 对账条目
// agent/taskStatus.question），派生时并入条目供卡片与看板展示。冷刷新对账（agent/taskStatus）
// 必须识别该状态——否则条目被忽略、永久停在「执行中」。
//
// 对账（useWater.reconcile 尾段：断连重连/后端重启后，QoS-0 事件可能已丢）：无终态的后台条目——
// 有 taskId 的经 agent/taskStatus 批量查询：running 保持；done/failed 等价补收 taskDone；
// lost（后端重启、任务表丢失——子代理已死）记结论 → lost（停表，不冒充完成/执行中）。无
// taskId 的（旧后端数据）无从查询，前端直接降级 unknown（「已后台派发（状态未知）」，停表）。
// 结论只在无终态事件时生效：迟到的 taskDone / 可兜底的 subagentDone 照推终态。
//
// 续作（内部计划 M3）：task_resume 在已有子会话里追加新任务——对派发跟踪而言
// 也是一次派发（续作卡 = dispatch），起跑事件为 subagentResumed（字段同 subagentSpawned +
// resume:true），终态沿用 subagentDone（携 taskRef 与 resume:true）。于是同一子会话可以有
// 多次运行（首跑 + 若干续作）：首跑事实仍以子会话 id 唯一，续作运行以 taskRef 区分——
//  - 幂等/终态匹配：taskRef 相等优先；任一方无 taskRef 时才按子会话 id，且终态只认未结束的运行
//    （续作的终态不改写已结束的首跑）；
//  - taskDone ↔ 运行的子会话链：该子会话有续作运行时只按 taskId 连；
//  - 续作卡不参与标题/FIFO 猜配（只认精确键）；其子会话入口直接取参数 args.sessionId。
// 没有续作运行时，以上规则退化为原口径（存量数据行为不变）。

import type { WaterSubagentQuestion } from '../api/water'

export type SubagentTaskStatus = 'spawning' | 'running' | 'done' | 'needs_input' | 'failed' | 'lost' | 'unknown'

/** 派发类工具：task = 新子会话首跑；task_resume = 已有子会话续作（M3） */
export function isDispatchTool(tool: unknown): boolean {
  return tool === 'task' || tool === 'task_resume'
}

/** 精确关联键（新后端 subagentSpawned/Done 携带）：callId=派发 task 工具调用的执行链 id；
 *  taskId=后台派发 bg-*（仅 background）。二者皆缺省 = 无 taskRef（走启发式） */
export interface SubagentTaskRef {
  callId?: string
  taskId?: string
}

/** 派发类工具卡（task / task_resume；父会话时间线 eventSeq 身份） */
export interface SubagentDispatchFact {
  seq: number
  kind: string
  task: string
  background: boolean
  /** 续作卡（task_resume）：同一子会话追加新任务；定义名在校验后才由事件补齐 */
  resume: boolean
  /** fork 派发（task + contextMode=fork，M2）：子会话承接父会话已完成 turn 的历史快照。
   *  取自卡片参数——历史卡（快照页）同样可辨，不依赖事件 */
  fork?: boolean
  /** 续作卡的目标子会话（args.sessionId——卡自身即知，不必等事件）；首跑的 task 卡在结果
   *  到达后取 result.meta.subagent.subSessionId（M4 结构化 meta） */
  subSessionId?: string
  /** 结果 meta 携带的终止原因 / fork 快照边界（M4；结果到达后才有） */
  stopReason?: string
  sourceTurnId?: string
  /** 待确认问题（结果 meta.subagent.question；仅 stopReason=needs_input 才带） */
  question?: WaterSubagentQuestion
  /** 工具卡状态 streaming|completed|failed|cancelled（终态不回退） */
  itemStatus: string
  /** 本端首次观测时刻（ms，客户端时钟——耗时起点） */
  observedAt: number
  endedAt?: number
  /** result 文本中提取的 bg-* id（summary 已携带——提取不到时退化类型+顺序关联） */
  taskId?: string
  /** toolCall content.toolUseId（LLM tool_use id，会话内唯一） */
  toolUseId?: string
  /** 执行链 callId（taskRef.callId 精确键）：content.callId 显式携带优先；缺省按 water-agent
   *  口径推导 `wa-<父会话 id>-<toolUseId>`（agent_loop：tool_use id 仅会话内唯一，拼会话维度） */
  callId?: string
}

/** 子会话的一次运行（subagentSpawned / subagentResumed + subagentDone 合入）——同一子会话
 *  可有多条（首跑 + 续作），以 taskRef 区分 */
export interface SubagentSpawnFact {
  /** kind:plugin 程序式 agent 无子会话 → null */
  subSessionId: string | null
  kind: string
  plugin?: string
  spawnedAt: number
  /** 续作运行（subagentResumed；M3）——同一子会话的又一次运行 */
  resume?: boolean
  /** fork 快照边界（M2/M4：subagentSpawned 事件携 sourceTurnId；续作起跑边不带） */
  sourceTurnId?: string
  /** 精确关联键（新后端）；缺省 = 旧后端/agent-invoke/自愈派生——走标题/FIFO 启发式 */
  taskRef?: SubagentTaskRef
  /** 任务书全文（新后端 subagentSpawned task 字段）——孤儿条目任务摘要（不再依赖标题反解） */
  taskText?: string
  /** 子会话 meta.title（sessionGet 异步补齐）——启发式关联依据 + 跳转 tab 标题 */
  title?: string
  doneAt?: number
  stopReason?: string
  /** kind:plugin 的 subagentDone 携 outcome（无 stopReason）；新后端 Done 一律携带 */
  outcome?: string
  /** 待确认问题（subagentDone 事件 question；仅 outcome/stopReason=needs_input 才带） */
  question?: WaterSubagentQuestion
}

export interface SubagentTaskDoneFact {
  taskId: string
  kind: string
  /** needs_input = 待确认（终态但可续跑）——与后台表项 status 同词表 */
  outcome: 'done' | 'needs_input' | 'failed'
  at: number
  /** 新后端增量：子会话 id（spawn 事件缺失时卡片据此获得跳转能力；精确链关联依据） */
  subSessionId?: string
  stopReason?: string
  /** 待确认问题（taskDone 事件 / 对账条目 question；仅 outcome=needs_input 才带） */
  question?: WaterSubagentQuestion
}

/**
 * 对账结论（reconcile 写入）——只在「无终态事件」时生效（事件事实优先）：
 *  - lost：agent/taskStatus 回报任务表无此任务（后端重启——子代理已死）；按 taskId；
 *  - running：后端确认仍在跑——覆盖旧 lost；携 subSessionId 时补跳转能力；按 taskId；
 *  - unknown：无 taskId 的后台派发卡（旧后端数据）无从查询，前端直接降级；按派发卡 seq——
 *    卡片其后拿到 taskId、或结论之后又观测到 spawn（仍存活）即失效，回到常规派生。
 */
export interface SubagentVerdictFact {
  status: 'running' | 'lost' | 'unknown'
  taskId?: string
  seq?: number
  subSessionId?: string
  /** 结论时刻（客户端时钟）——与 spawnedAt 比较判定 unknown 是否被其后的存活证据推翻 */
  at: number
}

/** 每父会话一份事实账（useWater subagentTrackBySession 的值） */
export interface SubagentTrack {
  dispatches: SubagentDispatchFact[]
  spawns: SubagentSpawnFact[]
  taskDones: SubagentTaskDoneFact[]
  /** 对账结论（reconcile；无则空） */
  verdicts: SubagentVerdictFact[]
}

/** 派生视图条目（看板/后台卡数据源） */
export interface SubagentTaskInfo {
  /** 本地稳定身份：d-<eventSeq> / s-<subSessionId> / p-<plugin>-<ts> / t-<taskId> */
  key: string
  /** 关联 task 工具卡 eventSeq（孤儿条目缺省） */
  seq?: number
  taskId?: string
  kind: string
  task: string
  background: boolean
  status: SubagentTaskStatus
  startedAt: number
  doneAt?: number
  subSessionId?: string
  /** 子会话标题（跳转 tab 标题提示） */
  title?: string
  stopReason?: string
  outcome?: string
  plugin?: string
  /** 续作条目（task_resume 派发 / subagentResumed 起跑的运行） */
  resume?: boolean
  /** fork 派发（task + contextMode=fork）：子会话承接父会话已完成 turn 的历史快照 */
  fork?: boolean
  /** fork 快照边界（复制进子会话的最后一个父会话 turn）——看板行悬浮展示 */
  sourceTurnId?: string
  /** 待确认问题（status=needs_input 才有）：卡片/看板展示「待主代理确认」与问题 */
  question?: WaterSubagentQuestion
}

export function emptySubagentTrack(): SubagentTrack {
  return { dispatches: [], spawns: [], taskDones: [], verdicts: [] }
}

/** 后端子会话标题口径（subagent.rs：`format!("{}: {}", agent_name, task.chars().take(40))`，task 已 trim） */
export function subagentTitleOf(kind: string, task: string): string {
  return `${kind}: ${Array.from(task).slice(0, 40).join('')}`
}

/** 子代理终态口径（与 task_exec 后台 outcome 判定一致：end_turn/max_turns=done、
 *  needs_input=needs_input（待确认——终态但可续跑），其余 failed） */
export function spawnOutcome(
  s: Pick<SubagentSpawnFact, 'stopReason' | 'outcome'>,
): 'done' | 'needs_input' | 'failed' {
  if (s.outcome === 'done') return 'done'
  if (s.outcome === 'needs_input' || (!s.outcome && s.stopReason === 'needs_input')) return 'needs_input'
  if (s.outcome) return 'failed'
  return s.stopReason === 'end_turn' || s.stopReason === 'max_turns' ? 'done' : 'failed'
}

/** 耗时展示：12s / 1m05s / 1h02m（负值/非数归零） */
export function formatElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000))
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m${String(sec % 60).padStart(2, '0')}s`
  return `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}m`
}

// bg-* taskId = uuid simple 前 8 位十六进制（task_exec spawn_background）；全局正则取
// 最后一个匹配——agent 名本身可能含 bg- 前缀（如 project:bg-scan），真 id 在 summary 末尾
const BG_ID_RE = /\bbg-[0-9a-f]{8}\b/g
const TERMINAL = new Set(['completed', 'failed', 'cancelled'])

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function extractBgId(text: string): string | undefined {
  let m: RegExpExecArray | null
  let last: string | undefined
  BG_ID_RE.lastIndex = 0
  while ((m = BG_ID_RE.exec(text))) last = m[0]
  return last
}

/** 标题比对归一（空白折叠：吸收前后端 trim 口径差异） */
function normTitle(t: string): string {
  return t.replace(/\s+/g, ' ').trim()
}

/** 载荷 taskRef 归一：只留非空串字段；二者皆空视为无 taskRef */
function normRef(v: unknown): SubagentTaskRef | undefined {
  if (!v || typeof v !== 'object') return undefined
  const callId = str((v as Record<string, unknown>).callId)
  const taskId = str((v as Record<string, unknown>).taskId)
  if (!callId && !taskId) return undefined
  return { ...(callId ? { callId } : {}), ...(taskId ? { taskId } : {}) }
}

/** 两个 taskRef 指向同一次派发（任一非空键相等） */
function sameRef(a: SubagentTaskRef | undefined, b: SubagentTaskRef | undefined): boolean {
  if (!a || !b) return false
  return (!!a.taskId && a.taskId === b.taskId) || (!!a.callId && a.callId === b.callId)
}

/** 卡片 ↔ taskRef.callId 精确对应（执行链 callId；兼容后端直送裸 toolUseId） */
function callIdHit(d: SubagentDispatchFact, callId: string): boolean {
  return (!!d.callId && d.callId === callId) || (!!d.toolUseId && d.toolUseId === callId)
}

/** 派发类工具结果的结构化 meta（后端 task/task_resume 回流 result.meta.subagent——M4 展示
 *  通道；子会话已创建时才有，旧后端/结果未到达时缺省）。只取非空字符串字段 */
function subagentMetaOf(c: { result?: any }): { subSessionId?: string; stopReason?: string; sourceTurnId?: string; contextMode?: string; question?: WaterSubagentQuestion } {
  const m = c?.result?.meta?.subagent
  if (!m || typeof m !== 'object') return {}
  const subSessionId = str(m.subSessionId).trim()
  const stopReason = str(m.stopReason)
  const sourceTurnId = str(m.sourceTurnId)
  const contextMode = str(m.contextMode)
  const question = stopReason === 'needs_input' ? questionOf(m.question) : undefined
  return {
    ...(subSessionId ? { subSessionId } : {}),
    ...(stopReason ? { stopReason } : {}),
    ...(sourceTurnId ? { sourceTurnId } : {}),
    ...(contextMode ? { contextMode } : {}),
    ...(question ? { question } : {}),
  }
}

/** 待确认问题载荷归一（四处来源同形：结果 meta / subagentDone / taskDone / 对账条目的
 *  question）：只认带非空 title 的对象；kind 不在词表内按 input 展示；选项仅 choice 保留
 *  （与执行端归一一致——confirm/input 无选项），且只留 id+label 齐全者 */
export function questionOf(v: unknown): WaterSubagentQuestion | undefined {
  if (!v || typeof v !== 'object') return undefined
  const q = v as Record<string, unknown>
  const title = str(q.title).trim()
  if (!title) return undefined
  const kind: WaterSubagentQuestion['kind'] = q.kind === 'choice' || q.kind === 'confirm' ? q.kind : 'input'
  const options = kind === 'choice' && Array.isArray(q.options)
    ? q.options.flatMap((o: unknown) => {
      const id = str((o as Record<string, unknown> | null)?.id).trim()
      const label = str((o as Record<string, unknown> | null)?.label).trim()
      const description = str((o as Record<string, unknown> | null)?.description).trim()
      return id && label ? [{ id, label, ...(description ? { description } : {}) }] : []
    })
    : undefined
  const context = str(q.context).trim() || undefined
  const recommendedOptionId = str(q.recommendedOptionId).trim() || undefined
  return {
    kind, title,
    ...(context ? { context } : {}),
    ...(options && options.length ? { options } : {}),
    ...(q.multiSelect === true ? { multiSelect: true } : {}),
    ...(q.allowFreeText === true ? { allowFreeText: true } : {}),
    ...(recommendedOptionId ? { recommendedOptionId } : {}),
  }
}

// ── reducers（返回新对象；无变化原样返回——调用方据引用判定是否写回响应式状态）──

/**
 * 派发类工具卡（task / task_resume）事件 → dispatch 事实。create=false（快照/恢复页）只同步
 * 已登记事实的卡片状态，不登记新事实——历史卡无从得知后台终态，不进看板、不显示「执行中」。
 * 续作卡：kind 留空（定义名由 subagentResumed 事件补齐到运行，派生时回填）；目标子会话取
 * args.sessionId——卡片一出现就有「子会话 ↗」入口，不必等事件。
 * 结果到达后并入结构化 meta（M4）：子会话 id（首跑 task 卡）、终止原因、fork 快照边界
 */
export function trackDispatch(
  track: SubagentTrack,
  e: { eventSeq: number; kind: string; sessionId?: string; payload?: any },
  now: number,
  create: boolean,
): SubagentTrack {
  if (e.kind !== 'toolCall') return track
  const c = e.payload?.content ?? {}
  if (!isDispatchTool(c.tool)) return track
  const args = c.args ?? {}
  const resume = c.tool === 'task_resume'
  const meta = subagentMetaOf(c)
  // fork：取卡片参数（历史卡同样可辨）；结果 meta 的 contextMode 兜底
  const fork = c.tool === 'task' && (args.contextMode === 'fork' || meta.contextMode === 'fork')
  const status = str(e.payload?.status) || 'streaming'
  const terminal = TERMINAL.has(status)
  const resultText = `${str(c.result?.summary)} ${str(c.result?.error)}`
  const taskId = extractBgId(resultText)
  const toolUseId = str(c.toolUseId) || undefined
  const sid = str(e.sessionId)
  const callId = str(c.callId) || (toolUseId && sid ? `wa-${sid}-${toolUseId}` : undefined)
  // 子会话：续作卡取参数（卡一出现即知）；首跑 task 卡取结果 meta（后台派发的结果是回执，
  // 不带终态 meta——其子会话由 spawn 事件 / taskDone 关联）
  const targetSid = (resume ? str(args.sessionId).trim() : '') || meta.subSessionId
  const idx = track.dispatches.findIndex((d) => d.seq === e.eventSeq)
  if (idx < 0) {
    if (!create) return track
    const d: SubagentDispatchFact = {
      seq: e.eventSeq,
      kind: resume ? '' : str(args.type),
      task: str(args.task).trim(),
      background: args.background === true,
      resume,
      ...(fork ? { fork: true } : {}),
      itemStatus: status,
      observedAt: now,
      ...(terminal ? { endedAt: now } : {}),
      ...(taskId ? { taskId } : {}),
      ...(toolUseId ? { toolUseId } : {}),
      ...(callId ? { callId } : {}),
      ...(targetSid ? { subSessionId: targetSid } : {}),
      ...(meta.stopReason ? { stopReason: meta.stopReason } : {}),
      ...(meta.sourceTurnId ? { sourceTurnId: meta.sourceTurnId } : {}),
      ...(meta.question ? { question: meta.question } : {}),
    }
    const dispatches = [...track.dispatches, d].sort((a, b) => a.seq - b.seq)
    return { ...track, dispatches }
  }
  const prev = track.dispatches[idx]
  const next: SubagentDispatchFact = { ...prev }
  // 终态不回退（迟到的低 revision streaming 帧）
  if (!(TERMINAL.has(prev.itemStatus) && !terminal)) next.itemStatus = status
  if (terminal && next.endedAt == null) next.endedAt = now
  if (!next.kind && str(args.type)) next.kind = str(args.type)
  if (!next.task && str(args.task)) next.task = str(args.task).trim()
  if (args.background === true) next.background = true
  if (fork) next.fork = true
  if (taskId && !next.taskId) next.taskId = taskId
  if (toolUseId && !next.toolUseId) next.toolUseId = toolUseId
  if (callId && !next.callId) next.callId = callId
  if (!next.subSessionId && targetSid) next.subSessionId = targetSid
  if (!next.stopReason && meta.stopReason) next.stopReason = meta.stopReason
  if (!next.sourceTurnId && meta.sourceTurnId) next.sourceTurnId = meta.sourceTurnId
  // 待确认问题只在缺省时并入（对象引用保持不变——无新信息时整条事实原样返回）
  if (!next.question && meta.question) next.question = meta.question
  if (next.itemStatus === prev.itemStatus && next.endedAt === prev.endedAt && next.kind === prev.kind
    && next.task === prev.task && next.background === prev.background && next.taskId === prev.taskId
    && next.toolUseId === prev.toolUseId && next.callId === prev.callId
    && next.subSessionId === prev.subSessionId && next.fork === prev.fork
    && next.stopReason === prev.stopReason && next.sourceTurnId === prev.sourceTurnId
    && next.question === prev.question) {
    return track
  }
  const dispatches = [...track.dispatches]
  dispatches[idx] = next
  return { ...track, dispatches }
}

/**
 * 子会话运行起跑（sessionId=子会话；kind:plugin 时 sessionId=父会话且携 plugin）。
 * 新后端携 taskRef（精确关联键）+ task（任务书全文）+ sourceTurnId（M2：fork 快照边界）。
 * 幂等键：首跑 = 子会话 id（重放只补齐缺省的 taskRef/taskText/sourceTurnId，taskRef 相异
 * 也不新增——首跑一个子会话只有一次）；续作运行（M3）= 同子会话 + 同 taskRef（任一方无
 * taskRef 视为同一）——同一子会话可被续作多次，靠 taskRef 区分；plugin 无子会话时按 taskRef
 */
export function trackSpawned(
  track: SubagentTrack,
  p: { sessionId?: string; parentId?: string; subagentKind?: string; plugin?: string; taskRef?: unknown; task?: unknown; resume?: unknown; sourceTurnId?: unknown },
  now: number,
): SubagentTrack {
  const plugin = str(p.plugin) || undefined
  const sid = str(p.sessionId)
  const sub = plugin || !sid || sid === p.parentId ? null : sid
  const taskRef = normRef(p.taskRef)
  const taskText = str(p.task).trim() || undefined
  const resume = p.resume === true
  const sourceTurnId = str(p.sourceTurnId) || undefined
  const idx = track.spawns.findIndex((s) =>
    (sub
      ? s.subSessionId === sub
      : s.subSessionId === null && sameRef(s.taskRef, taskRef))
    && !!s.resume === resume
    && (!resume || !taskRef || !s.taskRef || sameRef(s.taskRef, taskRef)))
  if (idx >= 0) {
    const prev = track.spawns[idx]
    const addRef = !prev.taskRef && !!taskRef
    const addText = !prev.taskText && !!taskText
    const addEdge = !prev.sourceTurnId && !!sourceTurnId
    if (!addRef && !addText && !addEdge) return track // 幂等
    const spawns = [...track.spawns]
    spawns[idx] = {
      ...prev,
      ...(addRef ? { taskRef } : {}),
      ...(addText ? { taskText } : {}),
      ...(addEdge ? { sourceTurnId } : {}),
    }
    return { ...track, spawns }
  }
  const s: SubagentSpawnFact = {
    subSessionId: sub, kind: str(p.subagentKind), spawnedAt: now,
    ...(plugin ? { plugin } : {}),
    ...(taskRef ? { taskRef } : {}),
    ...(taskText ? { taskText } : {}),
    ...(resume ? { resume: true } : {}),
    ...(sourceTurnId ? { sourceTurnId } : {}),
  }
  return { ...track, spawns: [...track.spawns, s] }
}

/**
 * 子会话运行终态 subagentDone（sessionId=子会话 + stopReason；kind:plugin：sessionId=父会话 +
 * subagentKind/plugin/outcome）。新后端携 taskRef + outcome：plugin 无子会话时按 taskRef 精确
 * 归属，未命中再在无 taskRef 的 spawn 中按 kind 取最早未结束者（精确键不串配）。
 * 有子会话时：taskRef 精确优先；匹配不到（或事件不带 taskRef）取该子会话**未结束**的运行
 * ——同一子会话可有多次运行（M3 续作），已结束的首跑不被续作的终态改写；都未命中再按子会话
 * 取首条（已结束 → 幂等无变化）
 */
export function trackSpawnDone(
  track: SubagentTrack,
  p: { sessionId?: string; stopReason?: string; subagentKind?: string; plugin?: string; outcome?: string; taskRef?: unknown; resume?: unknown; question?: unknown },
  now: number,
): SubagentTrack {
  const plugin = str(p.plugin)
  const ref = normRef(p.taskRef)
  // 待确认问题：仅 needs_input 终态并入（outcome/stopReason 任一标明）
  const question = p.outcome === 'needs_input' || p.stopReason === 'needs_input' ? questionOf(p.question) : undefined
  let idx: number
  if (plugin) {
    const open = (s: SubagentSpawnFact) => s.subSessionId === null && s.plugin === plugin && s.doneAt == null
    idx = ref ? track.spawns.findIndex((s) => open(s) && sameRef(s.taskRef, ref)) : -1
    if (idx < 0) {
      idx = track.spawns.findIndex((s) => open(s) && s.kind === str(p.subagentKind) && !(ref && s.taskRef))
    }
  } else {
    const sid = str(p.sessionId)
    const open = (s: SubagentSpawnFact) => s.subSessionId === sid && s.doneAt == null
    idx = ref
      ? track.spawns.findIndex((s) => open(s) && sameRef(s.taskRef, ref))
      : track.spawns.findIndex(open)
    if (idx < 0) idx = track.spawns.findIndex((s) => s.subSessionId === sid)
  }
  if (idx < 0) return track // 未见起跑（页面载入前派生）：无从归属，忽略
  const prev = track.spawns[idx]
  if (prev.doneAt != null) return track // 幂等
  const next: SubagentSpawnFact = {
    ...prev, doneAt: now,
    ...(str(p.stopReason) ? { stopReason: str(p.stopReason) } : {}),
    ...(str(p.outcome) ? { outcome: str(p.outcome) } : {}),
    ...(!prev.taskRef && ref ? { taskRef: ref } : {}),
    ...(p.resume === true ? { resume: true } : {}),
    ...(question ? { question } : {}),
  }
  const spawns = [...track.spawns]
  spawns[idx] = next
  return { ...track, spawns }
}

/** 子会话标题补齐（sessionGet 异步回填；精确关联依据）。标题是会话属性——同一子会话的
 *  多次运行（M3 续作）一并回填 */
export function trackSpawnTitle(track: SubagentTrack, subSessionId: string, title: string): SubagentTrack {
  if (!title) return track
  let changed = false
  const spawns = track.spawns.map((s) => {
    if (s.subSessionId !== subSessionId || s.title === title) return s
    changed = true
    return { ...s, title }
  })
  return changed ? { ...track, spawns } : track
}

/**
 * taskDone（sessionId=父会话；taskId 幂等——终态不翻转）。新后端携 subSessionId/stopReason：
 * 重复到达（事件 + 对账补收）只补齐缺省字段。
 */
export function trackTaskDone(
  track: SubagentTrack,
  p: { taskId?: string; subagentKind?: string; outcome?: string; subSessionId?: string; stopReason?: string; question?: unknown },
  now: number,
): SubagentTrack {
  const taskId = str(p.taskId)
  if (!taskId) return track
  const subSessionId = str(p.subSessionId) || undefined
  const stopReason = str(p.stopReason) || undefined
  // outcome 词表：done | needs_input（待确认——终态但可续跑）| failed；其余/缺失按 done（存量口径）
  const outcome: SubagentTaskDoneFact['outcome'] =
    p.outcome === 'failed' ? 'failed' : p.outcome === 'needs_input' ? 'needs_input' : 'done'
  const question = outcome === 'needs_input' ? questionOf(p.question) : undefined
  const idx = track.taskDones.findIndex((t) => t.taskId === taskId)
  if (idx >= 0) {
    const prev = track.taskDones[idx]
    const addSub = !prev.subSessionId && !!subSessionId
    const addStop = !prev.stopReason && !!stopReason
    const addQuestion = !prev.question && !!question
    if (!addSub && !addStop && !addQuestion) return track // 幂等
    const taskDones = [...track.taskDones]
    taskDones[idx] = {
      ...prev,
      ...(addSub ? { subSessionId } : {}),
      ...(addStop ? { stopReason } : {}),
      ...(addQuestion ? { question } : {}),
    }
    return { ...track, taskDones }
  }
  const t: SubagentTaskDoneFact = {
    taskId, kind: str(p.subagentKind), outcome, at: now,
    ...(subSessionId ? { subSessionId } : {}),
    ...(stopReason ? { stopReason } : {}),
    ...(question ? { question } : {}),
  }
  return { ...track, taskDones: [...track.taskDones, t] }
}

/** 子代理定位父会话（旧后端 subagentDone 只带子会话 id） */
export function parentOfSubSession(tracks: Record<string, SubagentTrack>, subSessionId: string): string | undefined {
  if (!subSessionId) return undefined
  for (const [parentId, t] of Object.entries(tracks)) {
    if (t.spawns.some((s) => s.subSessionId === subSessionId)) return parentId
  }
  return undefined
}

// ── 对账（reconcile）──

/** agent/taskStatus 条目（wire：null 字段不出键；status ∈ running|done|needs_input|failed|lost） */
export interface SubagentTaskStatusReport {
  taskId?: string
  status?: string
  subSessionId?: string | null
  stopReason?: string | null
  /** 子代理回流文本（done/needs_input/failed）——跟踪器不消费（完整产出在卡片/子会话），类型对齐 wire */
  result?: string | null
  /** 待确认问题（status=needs_input 才有；冷刷新对账据此还原卡片的问题展示） */
  question?: WaterSubagentQuestion | null
}

/**
 * 对账目标：派生条目中「无终态且后台」者。
 *  - taskIds：有 taskId 的——agent/taskStatus 批量查询（去重，派生序）；
 *  - unknownSeqs：无 taskId 的后台派发卡（旧后端数据/提取失败）——无从查询，直接降级 unknown。
 *    例外：派发调用仍在途（卡片 streaming 且父会话 turn 进行中——taskId 随卡片完成到达）。
 */
export function subagentReconcileTargets(
  track: SubagentTrack | undefined,
  parentGenerating: boolean,
): { taskIds: string[]; unknownSeqs: number[] } {
  const taskIds: string[] = []
  const unknownSeqs: number[] = []
  if (!track) return { taskIds, unknownSeqs }
  for (const e of deriveSubagentTasks(track)) {
    if (!e.background || (e.status !== 'spawning' && e.status !== 'running')) continue
    if (e.taskId) {
      if (!taskIds.includes(e.taskId)) taskIds.push(e.taskId)
      continue
    }
    if (e.seq == null) continue
    const d = track.dispatches.find((x) => x.seq === e.seq)
    if (parentGenerating && d && !TERMINAL.has(d.itemStatus)) continue // 派发在途
    unknownSeqs.push(e.seq)
  }
  return { taskIds, unknownSeqs }
}

/**
 * agent/taskStatus 结果入账（按 taskId）：
 *  - done/needs_input/failed：等价补收断连期间错过的 taskDone（终态权威，携 subSessionId/
 *    stopReason；needs_input 另携 question）；
 *  - lost：记失联结论（后端重启/任务表丢失——子代理已死）：停表，不冒充完成/执行中；
 *  - running：保持——覆盖旧 lost 结论；携 subSessionId 时补跳转能力。
 * 空 taskId / 未知 status 忽略（RPC 失败由调用方静默处理——勿当 lost）。
 */
export function trackTaskStatus(
  track: SubagentTrack,
  reports: ReadonlyArray<SubagentTaskStatusReport>,
  now: number,
): SubagentTrack {
  const kindOf = new Map<string, string>()
  for (const e of deriveSubagentTasks(track)) if (e.taskId && !kindOf.has(e.taskId)) kindOf.set(e.taskId, e.kind)
  let next = track
  for (const r of reports) {
    const taskId = str(r?.taskId)
    const status = str(r?.status)
    if (!taskId) continue
    const subSessionId = str(r.subSessionId) || undefined
    if (status === 'done' || status === 'needs_input' || status === 'failed') {
      next = trackTaskDone(next, {
        taskId, subagentKind: kindOf.get(taskId) ?? '', outcome: status,
        subSessionId, stopReason: str(r.stopReason) || undefined,
        ...(status === 'needs_input' ? { question: r.question } : {}),
      }, now)
      continue
    }
    if (status !== 'lost' && status !== 'running') continue
    if (next.taskDones.some((t) => t.taskId === taskId)) continue // 终态事件已达：结论无意义
    const verdicts = next.verdicts ?? []
    const idx = verdicts.findIndex((v) => v.taskId === taskId)
    const prev = idx >= 0 ? verdicts[idx] : undefined
    const sub = subSessionId ?? prev?.subSessionId
    if (prev ? (prev.status === status && prev.subSessionId === sub) : (status === 'running' && !sub)) continue // 无新信息
    const v: SubagentVerdictFact = { status, taskId, ...(sub ? { subSessionId: sub } : {}), at: now }
    next = { ...next, verdicts: idx >= 0 ? verdicts.map((x, i) => (i === idx ? v : x)) : [...verdicts, v] }
  }
  return next
}

/** 无 taskId 的后台派发卡降级「状态未知」（无从查询——停表）；同 seq 再次降级刷新结论时刻 */
export function trackVerdictUnknown(track: SubagentTrack, seqs: readonly number[], now: number): SubagentTrack {
  if (!seqs.length) return track
  const verdicts = (track.verdicts ?? []).filter((v) => !(v.status === 'unknown' && v.seq != null && seqs.includes(v.seq)))
  return { ...track, verdicts: [...verdicts, ...seqs.map((seq): SubagentVerdictFact => ({ status: 'unknown', seq, at: now }))] }
}

// ── 派生 ──

/** subagentDone 兜底推终态的资格（评审 P1-1 收紧）：
 *  - 精确键关联（taskRef / taskDone 子会话链）：spawn 确属该卡，无错配风险——允许；
 *  - 后台卡：无 taskId（旧后端/提取失败）才允许兜底——已知 taskId 只认 taskDone 精确匹配；
 *  - 同步卡：仅「标题唯一命中」（byTitle）允许——FIFO 猜配错配时保持执行中，等权威信号。 */
function subagentDoneAuthoritative(d: SubagentDispatchFact, titleHit: boolean, exactHit: boolean): boolean {
  if (exactHit) return true
  if (d.background) return !d.taskId
  return titleHit
}

function canHost(d: SubagentDispatchFact, s: SubagentSpawnFact): boolean {
  if (d.kind !== s.kind) return false
  if (d.background) return d.itemStatus !== 'failed' && d.itemStatus !== 'cancelled'
  return d.endedAt == null || d.endedAt >= s.spawnedAt
}

/** 后端标题 `${kind}: ${task40}` 还原任务摘要（孤儿 spawn 条目无任务书全文时用） */
function taskFromTitle(s: SubagentSpawnFact): string {
  const t = s.title ?? ''
  const prefix = `${s.kind}: `
  return t.startsWith(prefix) ? t.slice(prefix.length) : t
}

/** 事实账 → 看板/后台卡视图（按起始时刻排序） */
export function deriveSubagentTasks(track: SubagentTrack | undefined): SubagentTaskInfo[] {
  if (!track) return []
  const { dispatches, spawns, taskDones } = track
  const spawnOf = new Map<number, SubagentSpawnFact>() // dispatch seq → spawn
  const hosted = new Set<SubagentSpawnFact>()
  const exact = new Set<number>() // 精确键关联的 dispatch seq（subagentDone 可兜底）
  const free = (d: SubagentDispatchFact) => !spawnOf.has(d.seq)
  const host = (d: SubagentDispatchFact, s: SubagentSpawnFact, precise: boolean) => {
    spawnOf.set(d.seq, s)
    hosted.add(s)
    if (precise) exact.add(d.seq)
  }

  // ⓪ 精确键 taskRef（taskId 优先，其次 callId）：携 taskRef 的 spawn 只走这一步——
  // 未命中即派发卡未被本端观测（或卡片 taskId 尚未到达，迟到后重新派生自动归位）
  for (const s of spawns) {
    const ref = s.taskRef
    if (!ref) continue
    const d = (ref.taskId ? dispatches.find((x) => free(x) && x.taskId === ref.taskId) : undefined)
      ?? (ref.callId ? dispatches.find((x) => free(x) && callIdHit(x, ref.callId!)) : undefined)
    if (d) host(d, s, true)
  }
  // ⓪' taskDone(taskId, subSessionId) 链：taskId 命中的卡 ↔ 该子会话的运行（无 taskRef 者亦然）。
  // 同一子会话可有多次运行（M3 续作）：优先同 taskId 的运行，其次该子会话的首跑运行
  for (const t of taskDones) {
    if (!t.subSessionId) continue
    const s = (t.taskId ? spawns.find((x) => x.taskRef?.taskId === t.taskId) : undefined)
      ?? spawns.find((x) => x.subSessionId === t.subSessionId && !x.resume)
    if (!s || hosted.has(s)) continue
    const d = dispatches.find((x) => x.taskId === t.taskId)
    if (d && free(d)) host(d, s, true)
  }

  // ① 标题匹配（无 taskRef；标题已补齐的 spawn 只走这一步：不符即其派发卡未被本端观测）。
  // byTitle 记录「标题在该 kind 内唯一」的命中——仅这些允许 subagentDone 兜底推终态
  //（模板化任务书同标题时 FIFO/标题关联都不可信，错配兜底会把在跑任务串成完成）。
  // 续作运行不参与标题/FIFO 猜配（只认精确键）：其标题与首跑相同，猜配必串
  const titleCount = new Map<string, number>()
  for (const s of spawns) {
    if (!s.title || s.resume) continue
    const k = `${s.kind}\u0000${normTitle(s.title)}`
    titleCount.set(k, (titleCount.get(k) ?? 0) + 1)
  }
  const byTitle = new Set<number>()
  for (const s of spawns) {
    if (!s.title || s.taskRef || hosted.has(s) || s.resume) continue
    const want = normTitle(s.title)
    const d = dispatches.find((x) => free(x) && canHost(x, s)
      && normTitle(subagentTitleOf(x.kind, x.task)) === want)
    if (d) {
      host(d, s, false)
      if ((titleCount.get(`${s.kind}\u0000${want}`) ?? 0) === 1) byTitle.add(d.seq)
    }
  }
  // ② 尚无标题者按 kind FIFO（无 taskRef；sessionGet 在途/失败、kind:plugin 无子会话）
  for (const s of spawns) {
    if (s.title || s.taskRef || hosted.has(s) || s.resume) continue
    const d = dispatches.find((x) => free(x) && canHost(x, s))
    if (d) host(d, s, false)
  }

  // taskDone → 后台 dispatch / 孤儿 spawn
  const doneOf = new Map<number, SubagentTaskDoneFact>()
  const spawnDoneOf = new Map<SubagentSpawnFact, SubagentTaskDoneFact>()
  const orphanDones: SubagentTaskDoneFact[] = []
  const bgOpen = (d: SubagentDispatchFact) =>
    d.background && !doneOf.has(d.seq) && d.itemStatus !== 'failed' && d.itemStatus !== 'cancelled'
  // 精确链：spawn 与 taskDone 同属一次运行（taskRef.taskId 相符 / 子会话相符）。同一子会话有
  // 续作运行时子会话不再唯一——只按 taskId 连（M3）；没有续作运行时口径不变
  const resumedSids = new Set(spawns.filter((x) => x.resume).map((x) => x.subSessionId))
  const linked = (s: SubagentSpawnFact | undefined, t: SubagentTaskDoneFact) => !!s
    && (s.taskRef?.taskId === t.taskId
      || (!!t.subSessionId && s.subSessionId === t.subSessionId && !resumedSids.has(s.subSessionId)))
  // 精确键相悖：spawn 已知属于别的后台任务 / 别的子会话
  const contradicts = (s: SubagentSpawnFact | undefined, t: SubagentTaskDoneFact) => !!s
    && ((!!s.taskRef?.taskId && s.taskRef.taskId !== t.taskId)
      || (!!t.subSessionId && !!s.subSessionId && s.subSessionId !== t.subSessionId))
  for (const t of taskDones) {
    const exactD = dispatches.find((d) => d.taskId === t.taskId && !doneOf.has(d.seq))
    if (exactD) { doneOf.set(exactD.seq, t); continue }
    const viaSpawn = dispatches.find((d) => d.background && !d.taskId && !doneOf.has(d.seq) && linked(spawnOf.get(d.seq), t))
    if (viaSpawn) { doneOf.set(viaSpawn.seq, t); continue }
    const orphanSpawn = spawns.find((s) => !hosted.has(s) && !spawnDoneOf.has(s) && linked(s, t))
    if (orphanSpawn) { spawnDoneOf.set(orphanSpawn, t); continue }
    let best: SubagentDispatchFact | undefined
    let bestRank: [number, number] = [Infinity, Infinity]
    for (const d of dispatches) {
      if (!bgOpen(d) || d.kind !== t.kind || (d.taskId && d.taskId !== t.taskId)) continue
      const s = spawnOf.get(d.seq)
      if (contradicts(s, t)) continue
      const rank: [number, number] =
        s?.doneAt != null && spawnOutcome(s) === t.outcome ? [0, s.doneAt]
          : !s ? [1, d.seq]
            : s.doneAt == null ? [2, d.seq]
              : [3, d.seq]
      if (rank[0] < bestRank[0] || (rank[0] === bestRank[0] && rank[1] < bestRank[1])) {
        best = d
        bestRank = rank
      }
    }
    if (best) doneOf.set(best.seq, t)
    else orphanDones.push(t)
  }

  const out: SubagentTaskInfo[] = []
  // 对账结论：lost/running 按 taskId；unknown 按派发卡 seq（仅对无 taskId 条目有效）
  const verdictOf = new Map<string, SubagentVerdictFact>()
  const unknownOf = new Map<number, SubagentVerdictFact>()
  for (const v of track.verdicts ?? []) {
    if (v.taskId) verdictOf.set(v.taskId, v)
    else if (v.status === 'unknown' && v.seq != null) unknownOf.set(v.seq, v)
  }
  for (const d of dispatches) {
    const s = spawnOf.get(d.seq)
    const t = doneOf.get(d.seq)
    const taskId = t?.taskId ?? d.taskId ?? s?.taskRef?.taskId
    const v = taskId ? verdictOf.get(taskId) : undefined
    // unknown 结论之后又观测到 spawn（子代理仍存活）即失效
    const unknown = !taskId && unknownOf.has(d.seq) && !(s && s.spawnedAt > unknownOf.get(d.seq)!.at)
    let status: SubagentTaskStatus
    let doneAt: number | undefined
    const itemFailed = d.itemStatus === 'failed' || d.itemStatus === 'cancelled'
    if (!d.background && d.itemStatus === 'completed') {
      // 同步卡以工具卡终态为准：结果 meta.stopReason=needs_input（或并入的运行终态标明）
      // = 子代理请求人工确认——不是完成也不是失败（停表，卡片/看板展示待确认）
      status = d.stopReason === 'needs_input' || s?.outcome === 'needs_input' || s?.stopReason === 'needs_input'
        ? 'needs_input' : 'done'
      doneAt = d.endedAt
    } else if (itemFailed) {
      status = 'failed'; doneAt = d.endedAt // 同步执行失败 / 后台派发即拒
    } else if (t) {
      status = t.outcome; doneAt = s?.doneAt ?? t.at
    } else if (s?.doneAt != null && subagentDoneAuthoritative(d, byTitle.has(d.seq), exact.has(d.seq))) {
      // subagentDone 兜底收敛（taskDone 未达/丢失时）：仅限精确键关联、无精确键的后台卡与
      // 标题唯一命中的同步卡——猜配的已知 taskId 后台卡错配风险高，只认 taskDone
      status = spawnOutcome(s); doneAt = s.doneAt
    } else if (v?.status === 'lost') {
      status = 'lost' // 后端重启/任务表丢失：子代理已死——停表（无 doneAt）
    } else if (unknown) {
      status = 'unknown' // 无 taskId 无从对账：状态未知——停表
    } else {
      status = s ? 'running' : 'spawning'
    }
    const outcome = t?.outcome ?? s?.outcome
    // 子会话：spawn 关联 > 续作卡参数（task_resume 的 args.sessionId）> 结果 meta（首跑 task 卡，
    // M4）> taskDone 携带（spawn 事件缺失/断连）> 对账回报——后台卡均可跳转
    const subSessionId = s?.subSessionId ?? d.subSessionId ?? t?.subSessionId ?? v?.subSessionId
    // 终止原因：spawn 终态 > taskDone > 结果 meta；fork 快照边界：结果 meta > 起跑事件
    const stopReason = s?.stopReason ?? t?.stopReason ?? d.stopReason
    const sourceTurnId = d.sourceTurnId ?? s?.sourceTurnId
    // 待确认问题：结果 meta（同步卡）> 运行终态事件 > taskDone（事件/对账补收）
    const question = status === 'needs_input' ? (d.question ?? s?.question ?? t?.question) : undefined
    out.push({
      key: `d-${d.seq}`, seq: d.seq, kind: d.kind || s?.kind || '', task: d.task, background: d.background,
      status, startedAt: d.observedAt,
      ...(doneAt != null ? { doneAt } : {}),
      ...(taskId ? { taskId } : {}),
      ...(subSessionId ? { subSessionId } : {}),
      ...(s?.title ? { title: s.title } : {}),
      ...(stopReason ? { stopReason } : {}),
      ...(sourceTurnId ? { sourceTurnId } : {}),
      ...(question ? { question } : {}),
      ...(outcome ? { outcome } : {}),
      ...(s?.plugin ? { plugin: s.plugin } : {}),
      ...(d.resume || s?.resume ? { resume: true } : {}),
      ...(d.fork ? { fork: true } : {}),
    })
  }
  // 未承接的运行（派发卡未被本端观测：页面载入前派发 / 标题不符 / taskRef 未命中）
  for (const s of spawns) {
    if (hosted.has(s)) continue
    const t = spawnDoneOf.get(s)
    const taskId = t?.taskId ?? s.taskRef?.taskId
    const doneAt = s.doneAt ?? t?.at
    const stopReason = s.stopReason ?? t?.stopReason
    const outcome = t?.outcome ?? s.outcome
    const question = s.question ?? t?.question // 仅 needs_input 终态才有
    const lost = !!taskId && verdictOf.get(taskId)?.status === 'lost'
    out.push({
      // 同一子会话可有多次运行（M3 续作）：续作条目的本地身份追加起跑时刻
      key: s.subSessionId ? `s-${s.subSessionId}${s.resume ? `-${s.spawnedAt}` : ''}` : `p-${s.plugin ?? ''}-${s.spawnedAt}`,
      // 任务书全文（新后端 spawn 携带）优先，旧后端回落标题反解
      kind: s.kind, task: s.taskText ?? taskFromTitle(s),
      // 携 bg-* taskId（taskRef / 并入的 taskDone）即后台派发；否则未知按同步口径
      background: !!taskId,
      status: t ? t.outcome : s.doneAt != null ? spawnOutcome(s) : lost ? 'lost' : 'running',
      startedAt: s.spawnedAt,
      ...(doneAt != null ? { doneAt } : {}),
      ...(taskId ? { taskId } : {}),
      ...(s.subSessionId ? { subSessionId: s.subSessionId } : {}),
      ...(s.title ? { title: s.title } : {}),
      ...(stopReason ? { stopReason } : {}),
      ...(outcome ? { outcome } : {}),
      ...(s.plugin ? { plugin: s.plugin } : {}),
      ...(s.resume ? { resume: true } : {}),
      ...(s.sourceTurnId ? { sourceTurnId: s.sourceTurnId } : {}),
      ...(question ? { question } : {}),
    })
  }
  // 未归属的 taskDone（页面载入前派发的后台任务：起点未知，不给耗时；携 subSessionId 时可跳转）
  for (const t of orphanDones) {
    out.push({
      key: `t-${t.taskId}`, taskId: t.taskId, kind: t.kind, task: '', background: true,
      status: t.outcome, startedAt: t.at, outcome: t.outcome,
      ...(t.subSessionId ? { subSessionId: t.subSessionId } : {}),
      ...(t.stopReason ? { stopReason: t.stopReason } : {}),
      ...(t.question ? { question: t.question } : {}),
    })
  }
  return out.sort((a, b) => a.startedAt - b.startedAt)
}
