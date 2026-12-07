// ── useWater：water 模块级单例状态（useAi 模式，独立命名空间）──
// B+ 统一时间线：会话内容 = 单一有序 TimelineEvent 集合（eventSeq 定位 +
// revision 更新），历史尾页/向前翻页/增量恢复共用 session/getTimeline；
// water/onItem*|onTurn* 通知为同一 envelope。不再本地合成 user/usage/
// compaction/retry 条目（后端已全部入时间线），不再按文本/序位猜测身份。
//
// 会话订阅（M3，2026-11-11 方案）：列表/详情两类订阅归 #water-session。
//  - 列表控制器（viewKey=water-sessions）：subscribe→snapshot→approvals，
//    session/onListEvent 按 (subscriptionId+listSeq cursor) 合并 upsert/remove/
//    approvalChanged；本地 querySeq/approvalQuerySeq 分轨——仅最新查询可替换
//    基础视图，慢响应连同其缓存事件丢弃（§6.4/6.5）。
//  - 详情集合：openedSessionIds 变化 → detail/subscribe 完整集合整体替换
//    （空=清空）；getTimeline 携带 subscriptionId 校验。
//  - subscriptionId 数值发号（localStorage 计数器）；-32120/-32121 自愈：
//    nextId=max(nextId,current+1) 后仅以当前最新意图重发。
//  - 旧 workspace/watchSession 链路已断（后端不再投递），全部调用点移除。
//  - 能力降级（§9.3）：list/detail/subscribe 报 -32601 → 非阻断提示 +
//    legacyListMode/legacyDetailMode，保留旧 session/list + approvalListPending
//    兜底与无句柄 getTimeline；版本号差异不做任何拒绝。

import { ref, computed } from 'vue'
import {
  waterApi, onWaterNotification,
  type WaterSession, type WaterItem, type TimelineEvent, type TimelineQuery, type TimelinePage,
  type TimelinePromptEntry, type TimelineSearchHit,
  type TodoItem, type ApprovalRequest, type ApprovalDecision, type Posture, type SessionSummary, type ListEventEnvelope,
} from '../api/water'
import { workspaceApi } from '../api/workspace'
import { emitViewAction } from './useEventBus'
import { pushNotification } from './useNotifications'
import {
  deriveSubagentTasks, emptySubagentTrack, isDispatchTool, parentOfSubSession, subagentReconcileTargets,
  trackDispatch, trackSpawnDone, trackSpawnTitle, trackSpawned, trackTaskDone, trackTaskStatus,
  trackVerdictUnknown, type SubagentTaskInfo, type SubagentTrack,
} from './waterSubagents'
import {
  bashJobNotification, projectBashJobs, restoreBashJobTrace, trackBashJobDone,
  type BashJobInfo, type BashJobTrack,
} from './waterBashJobs'

// ── 模块级状态（Record/Set 变更后重新赋值触发响应式）──

const sessions = ref<WaterSession[]>([])
const rootPath = ref('')
/** 会话列表视图偏好（工作会话模式）：project=仅当前工作区（缺省/现状）；all=全量按项目分组 */
const sessionScope = ref<'project' | 'all'>(localStorage.getItem('water:sessionScope') === 'all' ? 'all' : 'project')
/** 草稿会话 id（懒创建）：「新建会话」tab 的 waterSessionId 占位——非后端会话 id */
export const DRAFT_ID = 'draft'
/** 草稿会话（懒创建）：点「新建会话」仅置本地草稿（零 RPC/零落盘），首次发送才
 *  materialize 成真实会话；未发送即关闭 tab → 丢弃。目录/姿态/模型/agent 草稿期可改。 */
interface DraftSession { rootPath: string; posture: Posture; model: string; agentTarget?: string }
const draftSession = ref<DraftSession | null>(null)
/** 目录候选补充源（startDraft 时 best-effort 拉 workspace/getRecent；失败静默） */
const recentDirs = ref<string[]>([])
/** 会话 meta 缓存（按 sessionId 键控）——会话页 meta 查找表，与列表视图解耦：
 *  scope/工作区切换整表替换 sessions 后，被过滤挤出的已打开会话 meta 仍可达。 */
const metaBySession = ref<Record<string, SessionSummary>>({})
/** 每会话统一事件集合（单一有序 TimelineEvent；快照页与实时通知共用同一 reducer）。 */
const eventsBySession = ref<Record<string, TimelineEvent[]>>({})
/** 每会话全量用户提问索引（session/getTimelinePrompts 权威来源，不受 100 条分页窗口限制）。 */
const promptsBySession = ref<Record<string, TimelinePromptEntry[]>>({})
/** 每会话游标账本：oldestSeq=已加载窗口最小 seq；recoverySeq=恢复边界；hasMore=更早页存在。 */
const timelineStateBySession = ref<Record<string, { oldestSeq: number; recoverySeq: number; hasMore: boolean }>>({})
const loadingOlderBySession = ref<Record<string, boolean>>({})
const olderInFlight = new Map<string, Promise<void>>()
const generatingBySession = ref<Record<string, boolean>>({})
const pendingApprovals = ref<ApprovalRequest[]>([])
const openedSessionIds = ref<Set<string>>(new Set())
const activeSessionId = ref('')
const errorBySession = ref<Record<string, string>>({})
const queueBySession = ref<Record<string, string[]>>({}) // 本地队列镜像（后端队列查询 RPC P1）
/** AI 任务清单镜像（water/onSessionEvent kind=todos 全量推送；TodoBar 数据源）。
 * seq=推送到达时的 turn 纪元戳——可见性判据见 todosVisibleOf：本 turn 打戳恒
 * 显示；戳落后（用户已发起新 turn）未完成清单跨轮保留，全部完成即退场。 */
const todosBySession = ref<Record<string, { items: TodoItem[]; seq: number }>>({})
/** 跨轮保留清单的作废标记：turn 正常结束而本 turn 无 todos 推送（本轮未按清单
 * 续做，见 onTurnCompleted 规则③）或用户手动关闭置 true——仅终结旧清单，
 * 新推送到达即复活。 */
const todosClosedBySession = ref<Record<string, boolean>>({})
/** turn 纪元（每 water/onTurnStarted +1，含排队派发；steer 不计数）：「最新 turn」会话内序号 */
const turnSeqBySession = ref<Record<string, number>>({})
/** 最近一次新分派事实（dispatch/spawn 首登记）所在纪元：看板退场判据（执行中条目另行压倒） */
const agentEpochBySession = ref<Record<string, number>>({})
/**
 * 子代理分派事实账（按父会话；waterSubagents.ts 规则）：派发类工具卡（task 首跑 /
 * task_resume 续作）live 观测 + water/onSessionEvent subagentSpawned/subagentResumed/
 * subagentDone/taskDone + 重连对账结论（agent/taskStatus：lost/补收终态；无 taskId 降级
 * unknown）。派生视图 subagentTasksOf 为分派看板（TodoBar 第二段）与后台派发类卡实时状态的
 * 数据源。
 */
const subagentTrackBySession = ref<Record<string, SubagentTrack>>({})
/** 后台 bash 权威终态（jobId 去重）。running 由时间线原 bash 卡投影，终态只认
 * bashJobDone live/trace；不会改写原 ToolResult/outcomeUnknown。 */
const bashJobTrackBySession = ref<Record<string, BashJobTrack>>({})
const toolEvents = ref<{ ts: number; sessionId: string; tool: string; status: string; summary: string }[]>([]) // 跨会话工具时间线（上限 200）

const PAGE_SIZE = 100

// ── 订阅 ID 分配器（§5.1）：设备级持久化计数器，1..=2^53-1 单调递增 ──
// 新订阅意图取号+持久化；同一次操作超时重试沿用原号（由调用方保证——重试即
// 新控制器，沿用号不再发生；计数器丢失走 -32120/-32121 自愈）。
const SUB_ID_KEY = 'water:subIdNext'

function readSubIdCounter(): number {
  const n = Number(localStorage.getItem(SUB_ID_KEY))
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

function nextSubscriptionId(): number {
  const next = Math.min(readSubIdCounter() + 1, Number.MAX_SAFE_INTEGER)
  localStorage.setItem(SUB_ID_KEY, String(next))
  return next
}

/** 自愈（§5.1）：nextId=max(nextId, current+1)——解析 -32120/-32121 message 内嵌 current=N */
function bumpSubscriptionIdFromError(e: unknown): void {
  const m = /current=(\d+)/.exec(String((e as any)?.message ?? ''))
  if (!m) return
  const current = Number(m[1])
  if (Number.isFinite(current) && current > readSubIdCounter()) {
    localStorage.setItem(SUB_ID_KEY, String(Math.min(current, Number.MAX_SAFE_INTEGER)))
  }
}

/** 列表订阅错误分类 */
type SubscribeErrorKind = 'stale' | 'unsupported' | 'transient'

function classifySubscribeError(e: any): SubscribeErrorKind {
  if (e?.code === -32120 || e?.code === -32121) return 'stale'
  if (e?.code === -32601) return 'unsupported'
  return 'transient'
}

/** 列表控制器（§6.4/6.5 一致性）：scope/root 变化与重订由新控制器整体替换旧控制器 */
interface ListController {
  viewKey: string
  subscriptionId: number
  /** 三态过滤快照（订阅时定格）：undefined=全部；''=仅无目录；非空=该 root */
  rootPath: string | undefined
  epoch: string
  acked: boolean
  /** 已应用 listSeq cursor（快照落地前 = -1；重复/迟到事件不得回退摘要） */
  listSeqCursor: number
  querySeq: number
  approvalQuerySeq: number
  listQueryInFlight: boolean
  approvalQueryInFlight: boolean
  /** 查询期间到达的 live 事件缓存：响应落地后按同一 cursor 规则回放 */
  bufferedEvents: ListEventEnvelope[]
  bufferedApprovalEvents: ListEventEnvelope[]
  /** 被 scope/root 切换或重订废弃：响应与缓存一并作废，不得自动重试 */
  dead: boolean
}

const VIEW_KEY = 'water-sessions'
let listCtl: ListController | null = null

// 详情集合订阅状态（§5.2：每客户端唯一集合，整体替换）
let detailSubscriptionId = 0
let detailDeclaredKey = ''

// 能力降级（§9.3）：-32601 时置位 + 一次性非阻断提示；不硬拒绝其他功能
let legacyListMode = false
let legacyDetailMode = false
let legacyNotifiedList = false
let legacyNotifiedDetail = false

// ── 插件生命周期联动（web 直连 WS——通知无 tunnel 过滤问题，可直接到达）──
// #water-session 任一状态变化（订阅仅内存，重启即失）→ 完整重连对账（reconcile）；
// #water-agent Running → 打开详情的 taskIndex+taskStatus 对账（复用冷刷新通道，
// 补齐 agent 重启间隙的后台任务终态）。reconcile 定义在 useWater() 内——由其注入。
let pluginSessionReconcile: (() => void) | null = null
let pluginAgentTaskReconcile: (() => void) | null = null

function noteLegacy(kind: 'list' | 'detail') {
  if (kind === 'list') {
    if (legacyNotifiedList) return
    legacyNotifiedList = true
    legacyListMode = true
  } else {
    if (legacyNotifiedDetail) return
    legacyNotifiedDetail = true
    legacyDetailMode = true
  }
  pushNotification('warning', '后端未提供实时订阅，状态可能延迟', { source: 'Water 会话' })
}

/** 审批卡移除（幂等；approvalChanged(pending=false) / onApprovalResolved / decide 共用） */
function removePendingApproval(approvalId?: string) {
  if (!approvalId || !pendingApprovals.value.some((a) => a.approvalId === approvalId)) return
  pendingApprovals.value = pendingApprovals.value.filter((a) => a.approvalId !== approvalId)
}

/** guard 审批条目（wire 原形）→ 前端审批卡投影 */
function approvalCardOf(it: any): ApprovalRequest {
  const summary = typeof it?.argsSummary === 'string' ? it.argsSummary
    : it?.argsSummary != null ? JSON.stringify(it.argsSummary) : ''
  return {
    sessionId: it?.sessionId ?? '', approvalId: it?.approvalId ?? '', tool: it?.tool ?? '',
    argsSummary: summary, risk: it?.risk ?? 'b', args: it?.args,
    receivedAt: Date.now(),
  }
}

let subscribed = false

// decide 在途去重（终审 Important#1）：内联 ApprovalCard 与 ApprovalFloat 并存/数字键连按/双击时，
// 同一 approvalId 可能并发第二次 decide → 后端报错 + onDecide 无 try/catch unhandled rejection。
// 模块级 in-flight 集合：已含 approvalId 直接 return，否则加入、finally 移除。
const decidingApprovalIds = new Set<string>()

// turn 事件版本（迟到的 turnStatus 响应不得覆盖其后到达的新 turn 事件）与
// turn 时长（usage 尾标 durationMs 的纯展示派生：turn 终态时结算，避免起始表
// 清理后投影丢值）
const turnEventRevisions = new Map<string, number>()
const turnStartedAt = new Map<string, number>()
const turnDurations = new Map<string, number>()

function bumpTurnEventRevision(sessionId: string) {
  turnEventRevisions.set(sessionId, (turnEventRevisions.get(sessionId) ?? 0) + 1)
}

/** 统一 envelope 判定：缺 eventSeq/revision 的旧信封不作为第二条协议路径应用。 */
function isTimelineEvent(p: any): p is TimelineEvent {
  return !!p?.sessionId && typeof p.eventSeq === 'number' && typeof p.revision === 'number'
}

// ── 统一 reducer：同 eventSeq 仅更高 revision 原位替换；新 eventSeq 按 seq 插入 ──

function applyTimelineEvent(list: TimelineEvent[], incoming: TimelineEvent): TimelineEvent[] {
  const next = [...list]
  const index = next.findIndex((event) => event.eventSeq === incoming.eventSeq)
  if (index >= 0) {
    if (next[index].revision >= incoming.revision) return next
    next[index] = incoming
    return next
  }
  const insertAt = next.findIndex((event) => event.eventSeq > incoming.eventSeq)
  if (insertAt < 0) next.push(incoming)
  else next.splice(insertAt, 0, incoming)
  return next
}

function upsertPromptEntry(list: TimelinePromptEntry[], incoming: TimelinePromptEntry): TimelinePromptEntry[] {
  const next = [...list]
  const idx = next.findIndex((p) => p.eventSeq === incoming.eventSeq)
  if (idx >= 0) {
    next[idx] = incoming
    return next
  }
  const insertAt = next.findIndex((p) => p.eventSeq > incoming.eventSeq)
  if (insertAt < 0) next.push(incoming)
  else next.splice(insertAt, 0, incoming)
  return next
}

/** 通知/增量页共用入口。 */
function applyEvent(sessionId: string, event: TimelineEvent) {
  if (!isTimelineEvent(event) || event.sessionId !== sessionId) return
  eventsBySession.value = {
    ...eventsBySession.value,
    [sessionId]: applyTimelineEvent(eventsBySession.value[sessionId] ?? [], event),
  }
  if (event.kind === 'user' && promptsBySession.value[sessionId]) {
    promptsBySession.value = {
      ...promptsBySession.value,
      [sessionId]: upsertPromptEntry(promptsBySession.value[sessionId], {
        eventSeq: event.eventSeq,
        turnId: event.turnId,
        text: typeof event.payload?.content?.text === 'string' ? event.payload.content.text : '',
        ts: event.ts,
      }),
    }
  }
}

/**
 * 快照页合并（终审 Important#3）：保留 eventSeq > snapshotSeq 的条目（其后产生
 * 的 live/新事件）；窗口内（<= snapshotSeq）成员资格以页为权威——页中未含的
 * 本地条目删除，但页条目经 applyTimelineEvent（revision 守卫）逐条合并——
 * 迟到的页响应不得回退本地更高 revision（含 completed 终态）。
 */
function applyTimelinePage(sessionId: string, page: { entries: TimelineEvent[]; snapshotSeq: number }) {
  const existing = eventsBySession.value[sessionId] ?? []
  const entries = page.entries ?? []
  const inPage = new Set(entries.map((e) => e.eventSeq))
  let list = existing.filter((e) => e.eventSeq > page.snapshotSeq || inPage.has(e.eventSeq))
  for (const e of entries) list = applyTimelineEvent(list, e)
  eventsBySession.value = { ...eventsBySession.value, [sessionId]: list }
  for (const e of entries) trackTaskCard(e, false) // 已登记分派事实的卡片状态对账（不登记新事实）
}

// ── 后台 bash 完成事实：live 与持久 trace 共用 reducer，live 才弹一次通知 ──

function applyBashJobDone(payload: any, notify: boolean) {
  const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId : ''
  if (!sessionId) return
  const prev = bashJobTrackBySession.value[sessionId] ?? {}
  const reduced = trackBashJobDone(prev, payload, Date.now())
  if (!reduced.inserted) return
  bashJobTrackBySession.value = { ...bashJobTrackBySession.value, [sessionId]: reduced.track }
  if (notify && reduced.job) {
    const notice = bashJobNotification(reduced.job)
    pushNotification(notice.kind, notice.text, { source: 'Water 会话' })
  }
}

async function recoverBashJobs(sessionId: string) {
  try {
    const r = await waterApi.sessionGetEntries({
      sessionId, rail: 'trace', kinds: ['bashJobDone'],
    })
    const prev = bashJobTrackBySession.value[sessionId] ?? {}
    const next = restoreBashJobTrace(prev, r?.entries ?? [], Date.now())
    if (next !== prev) {
      bashJobTrackBySession.value = { ...bashJobTrackBySession.value, [sessionId]: next }
    }
  } catch (e) {
    // 旧后端无此 trace/断连：保留 live 内存账，不把“读不到”误判 lost。
    console.warn('[water] 后台 bash 持久状态对账失败:', e)
  }
}

// ── 子代理分派跟踪（事实登记；关联/派生规则见 waterSubagents.ts 文件头）──

function updateTrack(parentId: string, fn: (t: SubagentTrack) => SubagentTrack) {
  if (!parentId) return
  const prev = subagentTrackBySession.value[parentId] ?? emptySubagentTrack()
  const next = fn(prev)
  if (next === prev) return
  subagentTrackBySession.value = { ...subagentTrackBySession.value, [parentId]: next }
}

/** 新分派事实落地 → 记录其 turn 纪元（看板退场：全终态且纪元非当前=随旧 turn 退场） */
function bumpAgentEpoch(sessionId: string) {
  agentEpochBySession.value = {
    ...agentEpochBySession.value, [sessionId]: turnSeqBySession.value[sessionId] ?? 0,
  }
}

/**
 * 派发类工具卡（task / task_resume）→ 分派事实。live=true（water/onItem* 通知）登记新事实；
 * live=false（快照/增量恢复页）只同步已登记事实的卡片状态——历史卡的后台终态无从得知，
 * 不进看板、不显示「执行中」。
 */
function trackTaskCard(e: TimelineEvent, live: boolean) {
  if (e?.kind !== 'toolCall' || !isDispatchTool(e.payload?.content?.tool)) return
  updateTrack(e.sessionId, (t) => {
    const next = trackDispatch(t, e, Date.now(), live)
    if (next !== t && next.dispatches.length > t.dispatches.length) bumpAgentEpoch(e.sessionId)
    return next
  })
}

/**
 * 子会话 meta 补齐（best-effort）：标题 = 无 taskRef（旧后端）时 spawn↔task 卡的启发式
 * 关联依据（并发同 kind 派发时 FIFO 可能错配；新后端 taskRef 精确关联不依赖它）+ 跳转
 * tab 标题；在当前列表视图范围内（全部 / 同工作区）且未入列则补入列表——侧栏即时出现
 * 带「子代理」徽标的行（不必等下次列表刷新）。
 */
async function fetchSubagentMeta(parentId: string, subSessionId: string) {
  try {
    const g = await waterApi.sessionGet(subSessionId)
    const meta: WaterSession | undefined = g?.session
    if (!meta || meta.sessionId !== subSessionId) return
    // 迟到守卫：在途期间 resetState（关闭工作区）——该 spawn 已不在账，不再补写
    if (parentOfSubSession(subagentTrackBySession.value, subSessionId) !== parentId) return
    // 已删会话守卫：迟到的子会话 meta 不重插
    if (removedSessionIds.has(subSessionId)) return
    if (meta.title) updateTrack(parentId, (t) => trackSpawnTitle(t, subSessionId, meta.title))
    // 新语义（§5.3 三态）：project 模式无工作区 = '' 仅无目录——同口径判补入资格
    const inScope = sessionScope.value === 'all' || meta.rootPath === rootPath.value
    if (inScope && !sessions.value.some((s) => s.sessionId === subSessionId)) {
      sessions.value = [meta, ...sessions.value]
    }
  } catch { /* 拉取失败：退化为按 kind FIFO 关联 */ }
}

/**
 * 后台子代理对账（reconcile 尾段——时间线增量恢复之后：断连期间错过的卡片终态 / bg-* taskId
 * 已补齐）。每父会话派生条目中「无终态且后台」者：
 *  - 有 taskId：agent/taskStatus 批量查询——running 保持；done/failed 补终态（等价补收
 *    taskDone，携子会话 → 可跳转）；lost（后端重启/任务表丢失）→ 失联、停表；
 *  - 无 taskId（旧后端数据）：无从查询，直接降级「状态未知」、停表（派发调用在途者除外）。
 * best-effort：查询失败（旧后端 -32601/断连/账本读失败）静默跳过——不当 lost。
 */
async function reconcileSubagentTasks() {
  for (const parentId of Object.keys(subagentTrackBySession.value)) {
    const track = subagentTrackBySession.value[parentId]
    const { taskIds, unknownSeqs } = subagentReconcileTargets(track, generatingBySession.value[parentId] === true)
    if (unknownSeqs.length) updateTrack(parentId, (t) => trackVerdictUnknown(t, unknownSeqs, Date.now()))
    if (!taskIds.length) continue
    const r = await waterApi.agentTaskStatus(taskIds, parentId)
    if (!r?.tasks?.length) continue
    // 迟到守卫：在途期间 resetState（关闭工作区）——该会话账已清，不再补写
    if (!subagentTrackBySession.value[parentId]) continue
    updateTrack(parentId, (t) => trackTaskStatus(t, r.tasks, Date.now()))
  }
}

// renamed/titleChanged 后同步已打开 main tab 的标题（useAi autoTitle 同模式：重发 open
// 携带 title，App.vue 对已存在 tab 直接更新标题；不经 openSessionTab——避免重置
// opened/active 视图状态的副作用）。未打开过 tab 的会话不补开。
function syncTabTitle(sessionId: string, title: string) {
  if (!openedSessionIds.value.has(sessionId) || !title) return
  emitViewAction({
    viewId: 'water-chat',
    action: 'open',
    params: { waterSessionId: sessionId, title },
  })
}

// ── 会话订阅控制器（未公开的设计文档 §5/§6）：列表 + 详情集合 ──

/** 列表意图的三态过滤：all → 缺省（全部）；project → 当前工作区 root（无工作区 = '' 仅无目录） */
function desiredListRootPath(): string | undefined {
  return sessionScope.value === 'all' ? undefined : rootPath.value
}

/** generating 收编（§9.1-2）：列表 execution 是事实源，双通道（onListEvent upsert /
 *  详情 water/onTurnStarted|Completed）写同一 store；快照对账权威 */
function setGenerating(sessionId: string, running: boolean) {
  if (generatingBySession.value[sessionId] === running) return
  generatingBySession.value = { ...generatingBySession.value, [sessionId]: running }
}

function applyExecutionSummary(s: Pick<SessionSummary, 'sessionId' | 'execution'>) {
  if (!s?.sessionId || !s.execution) return
  setGenerating(s.sessionId, s.execution.status === 'running')
}

/** 快照对账（权威）：范围内会话按 execution 精确置位；范围外/未跟踪会话不动
 *  （详情通道自管——不因列表过滤清除他项目打开会话的执行态） */
function reconcileGeneratingFromSnapshot(list: SessionSummary[]) {
  for (const s of list) applyExecutionSummary(s)
}

/** upsert 合并（成员进出 + 全字段摘要替换；lastActiveAt 排序/分组由视图派生） */
function upsertSessionIntoList(s: SessionSummary) {
  // 已删会话守卫（对齐 mobile locallyRemoved）：迟到的 upsert 不得重插已删会话
  if (!s?.sessionId || removedSessionIds.has(s.sessionId)) return
  cacheSessionMeta(s)
  const exists = sessions.value.some((x) => x.sessionId === s.sessionId)
  sessions.value = exists
    ? sessions.value.map((x) => (x.sessionId === s.sessionId ? { ...x, ...s } : x))
    : [s, ...sessions.value]
  applyExecutionSummary(s)
}

// 已删会话账（跨端删除防毒化）：deleted/sessionClosed/onListEvent remove 统一登记，
// 迟到的 upsert/meta 补插一律拒绝；resetState（工作区切换）时清空。
const removedSessionIds = new Set<string>()

/** meta 缓存写入（全字段行：upsert/快照/newSession 补拉） */
function cacheSessionMeta(s: SessionSummary | undefined | null) {
  if (!s?.sessionId || removedSessionIds.has(s.sessionId)) return
  metaBySession.value = { ...metaBySession.value, [s.sessionId]: { ...s } }
}

/** meta 缓存局部保鲜（renamed/configChanged 等字段级更新） */
function patchCachedMeta(sessionId: string, patch: Partial<SessionSummary>) {
  const row = metaBySession.value[sessionId]
  if (row) metaBySession.value = { ...metaBySession.value, [sessionId]: { ...row, ...patch } }
}

/** 会话 meta 查找表（会话页单一入口）：列表行优先；被 scope/工作区过滤挤出后落
 *  meta 缓存（切回即由快照重新保鲜）；草稿 id → 草稿伪 meta（目录/姿态/模型/agent
 *  草稿期可改，materialize 时随 session/new 落实）。 */
function sessionMetaOf(id: string): SessionSummary | undefined {
  if (!id) return undefined
  if (id === DRAFT_ID) {
    const d = draftSession.value
    if (!d) return undefined
    const now = Date.now()
    return {
      sessionId: DRAFT_ID, title: '新会话', rootPath: d.rootPath,
      posture: d.posture, model: d.model, agentTarget: d.agentTarget,
      createdAt: now, lastActiveAt: now, state: 'idle', isSubagent: false,
    }
  }
  return sessions.value.find((s) => s.sessionId === id) ?? metaBySession.value[id]
}

/** 目录候选（草稿目录下拉）：当前工作区 + 列表会话目录去重 + 最近项目；
 *  「无目录」（''）由 UI 层作为固定项追加。 */
const directoryCandidates = computed(() => {
  const set = new Set<string>()
  if (rootPath.value) set.add(rootPath.value)
  for (const s of sessions.value) if (s.rootPath) set.add(s.rootPath)
  for (const d of recentDirs.value) if (d) set.add(d)
  return [...set]
})

/**
 * 会话被删（本端或他端）的本地闭环（对齐 mobile removeSessionLocal/locallyRemoved）：
 * 移出列表 + 移出 openedSessionIds + 重申详情集合（最新集合，force 新 ID——避免后续
 * 整体声明仍含已删会话被 -32110 拒绝）+ 关对应 water-chat tab + 清该会话本地状态。
 * 幂等：已处理且不在列表则仅保底清理。
 */
function removeSessionFromList(sessionId: string) {
  const known = sessions.value.some((x) => x.sessionId === sessionId)
  if (!sessionId || (removedSessionIds.has(sessionId) && !known)) return
  removedSessionIds.add(sessionId)
  sessions.value = sessions.value.filter((x) => x.sessionId !== sessionId)
  const meta = { ...metaBySession.value }; delete meta[sessionId]
  metaBySession.value = meta
  // 详情集合成员回收：openedSessionIds 移出 + 重申最新集合（集合未变也 force——
  // 服务端集合可能仍含已删会话，须以新 ID 整体替换剥除）
  if (openedSessionIds.value.has(sessionId)) {
    const next = new Set(openedSessionIds.value)
    next.delete(sessionId)
    openedSessionIds.value = next
    // 关对应 water-chat tab（App 关 tab 联动回调 onTabClosed——与本地移出幂等收敛）
    emitViewAction({ viewId: 'water-chat', action: 'close', params: { waterSessionId: sessionId } })
    void syncDetailSubscription(true)
  }
  if (activeSessionId.value === sessionId) activeSessionId.value = ''
  // 该会话本地状态清理（时间线/提问索引/游标/执行态/错误/队列/清单/纪元/分派账）
  const ev = { ...eventsBySession.value }; delete ev[sessionId]
  const pr = { ...promptsBySession.value }; delete pr[sessionId]
  const tl = { ...timelineStateBySession.value }; delete tl[sessionId]
  const gen = { ...generatingBySession.value }; delete gen[sessionId]
  const err = { ...errorBySession.value }; delete err[sessionId]
  const q = { ...queueBySession.value }; delete q[sessionId]
  const td = { ...todosBySession.value }; delete td[sessionId]
  const tseq = { ...turnSeqBySession.value }; delete tseq[sessionId]
  const aep = { ...agentEpochBySession.value }; delete aep[sessionId]
  const track = { ...subagentTrackBySession.value }; delete track[sessionId]
  eventsBySession.value = ev
  promptsBySession.value = pr
  timelineStateBySession.value = tl
  generatingBySession.value = gen
  errorBySession.value = err
  queueBySession.value = q
  todosBySession.value = td
  turnSeqBySession.value = tseq
  agentEpochBySession.value = aep
  subagentTrackBySession.value = track
  turnEventRevisions.delete(sessionId)
  turnStartedAt.delete(sessionId)
}

/** 审批事件效果（approvalChanged；分轨：approval 查询在途时先缓存，由查询回放） */
function applyApprovalChangedEffect(ev: ListEventEnvelope) {
  if (ev.kind !== 'approvalChanged' || !ev.approvalId) return
  if (ev.pending === false) {
    removePendingApproval(ev.approvalId)
  } else if (ev.pending === true && !pendingApprovals.value.some((a) => a.approvalId === ev.approvalId)) {
    // 新挂起：审批事实归 guard/tools（§6.1），按审批快照拉全量（数据来源分离）
    void refreshApprovalsSnapshot()
  }
}

/** 列表事件应用（cursor 守卫：重复/迟到/remove 后低序 upsert 忽略） */
function applyListEventEffect(ctl: ListController, ev: ListEventEnvelope) {
  const seq = typeof ev.listSeq === 'number' ? ev.listSeq : -1
  if (seq >= 0 && ctl.listSeqCursor >= 0 && seq <= ctl.listSeqCursor) return
  if (ev.kind === 'upsert') {
    if (ev.session) upsertSessionIntoList(ev.session)
  } else if (ev.kind === 'remove') {
    removeSessionFromList(ev.sessionId)
  } else if (ev.kind === 'approvalChanged') {
    applyApprovalChangedEffect(ev)
  }
  if (seq >= 0) ctl.listSeqCursor = Math.max(ctl.listSeqCursor, seq)
}

/** session/onListEvent 入口（ensureSubscribed 注册）：句柄匹配 + epoch 漂移重订 +
 *  查询期间缓存（§6.4：先订阅缓存 live，再读快照；响应落地后回放 >snapshotSeq） */
function handleListNotification(p: any) {
  const ctl = listCtl
  if (!ctl || ctl.dead || p?.viewKey !== ctl.viewKey || p.subscriptionId !== ctl.subscriptionId) return
  // epoch 漂移 = session 进程重启：以更大数值 ID 重订 + 全量对账（旧事件随旧句柄作废）
  if (ctl.epoch && p.epoch && p.epoch !== ctl.epoch) {
    void subscribeList('epoch')
    return
  }
  if (ctl.listQueryInFlight) {
    // 列表查询在途：缓存（快照落地后回放）；审批效果分轨处理（列表查询不冻结审批面）
    ctl.bufferedEvents.push(p)
    if (p.kind === 'approvalChanged') {
      if (!ctl.approvalQueryInFlight) applyApprovalChangedEffect(p)
      else ctl.bufferedApprovalEvents.push(p)
    }
    return
  }
  if (ctl.approvalQueryInFlight && p.kind === 'approvalChanged') {
    ctl.bufferedApprovalEvents.push(p) // 审批查询在途：缓存，快照落地后幂等回放
    return
  }
  applyListEventEffect(ctl, p)
}

/**
 * 列表（重）订阅（§5.3/§6.4）：分配新数值 ID 旧控制器即作废；成功后
 * snapshot → approvals。仅活跃控制器可自愈重试（旧意图不自动重发）。
 */
async function subscribeList(reason: string): Promise<void> {
  if (legacyListMode) {
    await legacyRefreshSessions().catch(() => {})
    await legacyRefreshPending().catch(() => {})
    return
  }
  if (listCtl) listCtl.dead = true
  const rootPath = desiredListRootPath()
  const subscriptionId = nextSubscriptionId()
  const ctl: ListController = {
    viewKey: VIEW_KEY,
    subscriptionId,
    rootPath,
    epoch: '',
    acked: false,
    listSeqCursor: -1,
    querySeq: 0,
    approvalQuerySeq: 0,
    listQueryInFlight: false,
    approvalQueryInFlight: false,
    bufferedEvents: [],
    bufferedApprovalEvents: [],
    dead: false,
  }
  listCtl = ctl
  let ack
  try {
    ack = await waterApi.sessionListSubscribe({
      viewKey: VIEW_KEY, subscriptionId, ...(rootPath !== undefined ? { rootPath } : {}),
    })
  } catch (e: any) {
    if (listCtl !== ctl) return // 旧意图：不得自动重试
    const kind = classifySubscribeError(e)
    if (kind === 'unsupported') {
      listCtl = null
      noteLegacy('list')
      await legacyRefreshSessions().catch(() => {})
      await legacyRefreshPending().catch(() => {})
      return
    }
    if (kind === 'stale') {
      bumpSubscriptionIdFromError(e)
      await subscribeList('stale-heal') // 以当前最新意图重发（新 ID > current）
      return
    }
    listCtl = null // 瞬态（断连/未 ready）：留给 reconcile/视图挂载重试
    console.warn(`[water] 列表订阅失败(${reason}):`, e)
    return
  }
  if (listCtl !== ctl) return // 已被新意图替换
  ctl.acked = true
  ctl.epoch = ack?.epoch ?? ''
  await refreshListSnapshot(ctl)
  await refreshApprovalsSnapshot()
}

/**
 * 列表快照（§6.4-客户端）：本地 querySeq——仅最新查询可替换基础视图；较小
 * querySeq 的迟到响应连同其事件缓冲直接丢弃。快照落地 = 替换 <=S 基础视图，
 * 回放缓存中 >S 事件（cursor 守卫天然滤序）。
 */
async function refreshListSnapshot(ctl: ListController): Promise<void> {
  if (!ctl.acked || ctl.dead) return
  const q = ++ctl.querySeq
  ctl.listQueryInFlight = true
  ctl.bufferedEvents = []
  let r
  try {
    r = await waterApi.sessionListSnapshot({ viewKey: ctl.viewKey, subscriptionId: ctl.subscriptionId })
  } catch (e: any) {
    // 旧查询失败（querySeq 已被更新查询占位/控制器已被替换）：连同其缓冲引用直接
    // 丢弃——不得取走/清空新查询的在途标志与事件缓冲（其快照响应覆盖本查询事件）
    if (listCtl !== ctl || q !== ctl.querySeq) return
    ctl.listQueryInFlight = false
    const kind = classifySubscribeError(e)
    if (kind === 'unsupported') { listCtl = null; noteLegacy('list'); await legacyRefreshSessions().catch(() => {}); return }
    if (kind === 'stale') { bumpSubscriptionIdFromError(e); await subscribeList('stale-heal'); return }
    // 瞬态：快照未落地——基于旧基础视图回放查询期间缓存事件（单调合并安全），
    // 下次周期/reconcile 对账收敛
    console.warn('[water] 列表快照失败:', e)
    const buf = ctl.bufferedEvents
    ctl.bufferedEvents = []
    for (const ev of buf) applyListEventEffect(ctl, ev)
    return
  }
  if (listCtl !== ctl || q !== ctl.querySeq) return // 旧查询响应：连同缓存事件丢弃
  ctl.listQueryInFlight = false
  const S = typeof r.snapshotSeq === 'number' ? r.snapshotSeq : 0
  const list: SessionSummary[] = Array.isArray(r.sessions) ? r.sessions : []
  // 已删会话守卫：删除前发出的在途快照响应不得复活已删行（下次快照自然不含）
  // meta 缓存：替换前旧行入缓存（scope 切换后被过滤挤出的已打开会话仍可查），新行同步保鲜
  for (const s of sessions.value) cacheSessionMeta(s)
  sessions.value = list.filter((s) => !removedSessionIds.has(s.sessionId)).map((s) => ({ ...s })) // 拷贝（mock 活引用不触发响应式）
  for (const s of sessions.value) cacheSessionMeta(s)
  reconcileGeneratingFromSnapshot(list)
  ctl.listSeqCursor = S
  const buf = ctl.bufferedEvents
  ctl.bufferedEvents = []
  for (const ev of buf) applyListEventEffect(ctl, ev) // <=S 的迟到缓存被 cursor 滤除
}

/**
 * 审批快照（§6.5）：approvalQuerySeq 分轨——只有最新查询可替换 pending 集合，
 * 旧响应不得复活已解决审批；先应用快照，再按 approvalId 幂等回放缓存事件。
 */
async function refreshApprovalsSnapshot(): Promise<void> {
  const ctl = listCtl
  if (!ctl || !ctl.acked || ctl.dead || legacyListMode) return
  const q = ++ctl.approvalQuerySeq
  ctl.approvalQueryInFlight = true
  ctl.bufferedApprovalEvents = []
  let r
  try {
    r = await waterApi.sessionListApprovals({ viewKey: ctl.viewKey, subscriptionId: ctl.subscriptionId })
  } catch (e: any) {
    // 旧审批查询失败（approvalQuerySeq 已被更新查询占位/控制器已替换）：连同其缓冲
    // 引用直接丢弃——不得取走/清空新查询的在途标志与事件缓冲
    if (listCtl !== ctl || q !== ctl.approvalQuerySeq) return
    ctl.approvalQueryInFlight = false
    const kind = classifySubscribeError(e)
    if (kind === 'unsupported') { listCtl = null; noteLegacy('list'); await legacyRefreshPending().catch(() => {}); return }
    if (kind === 'stale') { bumpSubscriptionIdFromError(e); await subscribeList('stale-heal'); return }
    // 瞬态：回放缓存的解决事件（幂等移除），挂起项下次对账收敛
    console.warn('[water] 审批快照失败:', e)
    const bufA = ctl.bufferedApprovalEvents
    ctl.bufferedApprovalEvents = []
    for (const ev of bufA) {
      if (ev.kind === 'approvalChanged' && ev.pending === false) removePendingApproval(ev.approvalId)
    }
    return
  }
  if (listCtl !== ctl || q !== ctl.approvalQuerySeq) return // 旧响应不得复活已解决审批
  ctl.approvalQueryInFlight = false
  const pending = Array.isArray(r.pending) ? r.pending : []
  pendingApprovals.value = pending.map(approvalCardOf)
  const buf = ctl.bufferedApprovalEvents
  ctl.bufferedApprovalEvents = []
  for (const ev of buf) {
    if (ev.kind === 'approvalChanged' && ev.pending === false) removePendingApproval(ev.approvalId)
  }
}

/** 确保列表控制器存在（视图挂载/手动刷新入口）：在途去重，已建立则仅对账 */
async function ensureListController(): Promise<void> {
  if (legacyListMode) {
    await legacyRefreshSessions()
    return
  }
  const ctl = listCtl
  if (ctl && !ctl.dead) {
    if (!ctl.acked) return // 订阅流程在途（含 snapshot+approvals）
    await refreshListSnapshot(ctl)
    await refreshApprovalsSnapshot()
    return
  }
  await subscribeList('ensure')
}

// ── 详情集合订阅（§5.2）：openedSessionIds 变化 → 完整集合整体替换 ──

async function syncDetailSubscription(force = false): Promise<void> {
  if (legacyDetailMode) return
  const ids = [...openedSessionIds.value]
  const key = ids.join('\u0000')
  // 集合未变且本地仍有有效句柄（>0）才跳过；句柄已失（瞬态失败清零）→ 同集合重申
  if (!force && key === detailDeclaredKey && detailSubscriptionId > 0) return
  detailDeclaredKey = key
  const subscriptionId = nextSubscriptionId()
  detailSubscriptionId = subscriptionId
  try {
    await waterApi.sessionDetailSubscribe({ subscriptionId, sessionIds: ids })
    // ack 由集合本身承载（无独立 epoch 追踪；重启场景由 reconcile force 重订）
  } catch (e: any) {
    if (detailSubscriptionId !== subscriptionId) return // 已被新意图替换：不得自动重试
    const kind = classifySubscribeError(e)
    if (kind === 'unsupported') {
      detailSubscriptionId = 0
      noteLegacy('detail')
      return
    }
    if (kind === 'stale') {
      bumpSubscriptionIdFromError(e)
      detailDeclaredKey = '' // 以当前最新集合重发（新 ID > current）
      await syncDetailSubscription(true)
      return
    }
    // 瞬态：清声明键，下次集合变化/reconcile 重试
    if (detailSubscriptionId === subscriptionId) { detailDeclaredKey = ''; detailSubscriptionId = 0 }
    console.warn('[water] 详情集合订阅失败:', e)
  }
}

/** getTimeline 携带的详情句柄（降级/未建立 = 不带） */
function timelineSubscriptionId(): number | undefined {
  return !legacyDetailMode && detailSubscriptionId > 0 ? detailSubscriptionId : undefined
}

/**
 * getTimeline -32120 自愈（§5.2，对齐 mobile getTimelineWithHeal）：携句柄调用遇
 * -32120（详情槽丢失：服务重启/声明被覆盖）→ 抬高发号计数并以新 ID 强制重申
 * 详情集合后重试一次；仍失败才交给调用方报错。无句柄调用（降级/未声明）不涉及
 * 槽校验，原样透传。
 */
async function getTimelineWithHeal(sessionId: string, query: TimelineQuery): Promise<TimelinePage> {
  try {
    return await waterApi.getTimeline(sessionId, query, timelineSubscriptionId())
  } catch (e: any) {
    if (e?.code === -32120 && !legacyDetailMode) {
      bumpSubscriptionIdFromError(e)
      await syncDetailSubscription(true) // force 新 ID 重申当前集合
      return await waterApi.getTimeline(sessionId, query, timelineSubscriptionId())
    }
    throw e
  }
}

// ── 30s 前台周期对账（§6.5：前台才跑；后台不轮询；回前台立即对账）──

const LIST_RECONCILE_INTERVAL_MS = 30_000
let reconcileTimerStarted = false

async function periodicReconcile(): Promise<void> {
  if (legacyListMode) return // 降级模式由触发面兜底（周期不轮询）
  const ctl = listCtl
  // 瞬态失败后控制器为空/作废/未就绪 → 走 ensure/subscribe 重建（而非直接 return，
  // 否则一次断连后周期对账永远停摆）；订阅流程在途由 ensureListController 去重
  if (!ctl || ctl.dead || !ctl.acked) {
    await ensureListController().catch(() => {})
    return
  }
  await refreshListSnapshot(ctl).catch(() => {})
  await refreshApprovalsSnapshot().catch(() => {})
}

function startListReconcileTimer() {
  if (reconcileTimerStarted) return
  reconcileTimerStarted = true
  window.setInterval(() => {
    if (document.visibilityState === 'visible') void periodicReconcile()
  }, LIST_RECONCILE_INTERVAL_MS)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void periodicReconcile()
  })
}

// ── 降级兜底（§9.3）：旧 session/list + approvalListPending 路径保留 ──

async function legacyRefreshSessions() {
  // 替换前旧行入缓存（联动修复，与订阅快照同款）；新行同步保鲜
  const apply = (rows: SessionSummary[] | undefined) => {
    for (const s of sessions.value) cacheSessionMeta(s)
    sessions.value = rows ?? []
    for (const s of sessions.value) cacheSessionMeta(s)
  }
  if (sessionScope.value === 'all') {
    apply((await waterApi.sessionList()).sessions)
    return
  }
  if (!rootPath.value) {
    apply([])
    return
  }
  apply((await waterApi.sessionList(rootPath.value)).sessions)
}

async function legacyRefreshPending() {
  const scope = sessionScope.value
  if (scope !== 'all' && !rootPath.value) return
  try {
    const r = await waterApi.approvalListPending(scope === 'all' ? undefined : rootPath.value)
    pendingApprovals.value = (r.items ?? []).map(approvalCardOf)
  } catch (err) {
    console.warn('[water] refreshPendingApprovals failed:', err)
  }
}

function ensureSubscribed() {
  if (subscribed) return
  subscribed = true

  // ── 时间线通知（统一 envelope；params 即 TimelineEvent）──
  onWaterNotification('water/onTurnStarted', (p: any) => {
    if (!isTimelineEvent(p)) return
    bumpTurnEventRevision(p.sessionId)
    turnStartedAt.set(p.turnId ?? '', Date.now())
    // turn 纪元 +1（TodoBar 退场锚点）：用户发起新对话/排队接力即翻篇，旧清单退场
    turnSeqBySession.value = {
      ...turnSeqBySession.value, [p.sessionId]: (turnSeqBySession.value[p.sessionId] ?? 0) + 1,
    }
    setGenerating(p.sessionId, true)
    if (p.payload?.source === 'queued') {
      const q = queueBySession.value[p.sessionId] ?? []
      const [, ...rest] = q
      queueBySession.value = { ...queueBySession.value, [p.sessionId]: rest } // 出队首
      // 排队消息起跑：user 条目由 session 经时间线登记（统一 envelope 推送），本地不再合成
    }
    applyEvent(p.sessionId, p)
  })
  onWaterNotification('water/onTurnCompleted', (p: any) => {
    if (!isTimelineEvent(p)) return
    bumpTurnEventRevision(p.sessionId)
    setGenerating(p.sessionId, false)
    if (p.payload?.stopReason === 'user_cancel') {
      queueBySession.value = { ...queueBySession.value, [p.sessionId]: [] } // 后端已清空，镜像同步
    }
    // 任务清单规则③（跨轮保留收口）：turn 正常结束（end_turn）而本 turn 从未推送
    // todos=本轮未按清单续做 → 作废保留态。异常终态（error/cancel/max_turns）不
    // 收口——清单仍可能续做；镜像数据保留（时间线弹层可追溯），仅不再显示
    const todos = todosBySession.value[p.sessionId]
    if (todos && todos.items.length > 0
      && todos.seq !== (turnSeqBySession.value[p.sessionId] ?? 0)
      && p.payload?.stopReason === 'end_turn') {
      todosClosedBySession.value = { ...todosClosedBySession.value, [p.sessionId]: true }
    }
    const tid = p.turnId ?? ''
    const startedAt = turnStartedAt.get(tid)
    if (startedAt != null) turnDurations.set(tid, Date.now() - startedAt) // 尾标时长（客户端时钟）
    turnStartedAt.delete(tid)
    applyEvent(p.sessionId, p)
  })
  onWaterNotification('water/onItemStarted', (p: any) => {
    if (!isTimelineEvent(p)) return
    applyEvent(p.sessionId, p)
    trackTaskCard(p, true)
  })
  onWaterNotification('water/onItemDelta', (p: any) => {
    // delta.payload 携当前完整载荷（非增量片段）——直接按 revision 原位替换
    if (!isTimelineEvent(p)) return
    applyEvent(p.sessionId, p)
    trackTaskCard(p, true)
  })
  onWaterNotification('water/onItemCompleted', (p: any) => {
    if (!isTimelineEvent(p)) return
    applyEvent(p.sessionId, p)
    trackTaskCard(p, true)
    // 他端已决：toolCall 带 approval 即清 pending（不依赖本端 decide）
    if (p.kind === 'toolCall') {
      const approval = p.payload?.content?.approval
      if (approval?.approvalId) {
        pendingApprovals.value = pendingApprovals.value.filter((a) => a.approvalId !== approval.approvalId)
      }
      // toolCall 聚合进跨会话工具时间线
      const c = p.payload?.content ?? {}
      toolEvents.value = [...toolEvents.value.slice(-199), {
        ts: Date.now(), sessionId: p.sessionId, tool: c.tool ?? '?',
        status: p.payload?.status, summary: c.result?.summary ?? '',
      }]
    }
  })
  onWaterNotification('water/onApprovalRequested', (p: any) => {
    if (pendingApprovals.value.some((a) => a.approvalId === p.approvalId)) return
    pendingApprovals.value = [...pendingApprovals.value, {
      sessionId: p.sessionId, approvalId: p.approvalId, tool: p.tool,
      argsSummary: p.argsSummary ?? '', risk: p.risk ?? 'b', args: p.args,
      receivedAt: Date.now(),
    }]
  })
  onWaterNotification('water/onError', (p: any) => {
    if (p.sessionId) {
      errorBySession.value = { ...errorBySession.value, [p.sessionId]: p.message ?? '未知错误' }
      setGenerating(p.sessionId, false)
    }
  })
  // SP1 拆分（评审 C4 划界）：会话生命周期事件（created/renamed/deleted/configChanged）
  // 由 #water-session 发 session/onSessionEvent；queue/subagent 域仍走 water/onSessionEvent（agent 直发）
  onWaterNotification('session/onSessionEvent', (p: any) => {
    if (p.kind === 'renamed') {
      sessions.value = sessions.value.map((s) => s.sessionId === p.sessionId ? { ...s, title: p.title } : s)
      patchCachedMeta(p.sessionId, { title: p.title })
      syncTabTitle(p.sessionId, p.title)
    } else if (p.kind === 'deleted') {
      // 跨端删除防毒化：统一走 removeSessionFromList（移出 openedSessionIds + 重申
      // 详情集合 + 关 tab，避免后续整体声明含已删会话被 -32110 拒绝）
      removeSessionFromList(p.sessionId)
    }
    // created/configChanged 由列表刷新收敛（refreshSessions 兜底）
  })
  onWaterNotification('water/onSessionEvent', (p: any) => {
    if (p.kind === 'titleChanged') {
      sessions.value = sessions.value.map((s) => s.sessionId === p.sessionId ? { ...s, title: p.title } : s)
      patchCachedMeta(p.sessionId, { title: p.title })
      syncTabTitle(p.sessionId, p.title)
    } else if (p.kind === 'sessionClosed') {
      // 会话关闭 = 成员资格终局：与 deleted 同径（onListEvent remove 语义）
      removeSessionFromList(p.sessionId)
    } else if (p.kind === 'todos') {
      // AI 任务清单（todo_write 全量推送；空数组=已清空）——打当前 turn 纪元戳；
      // 新推送即复活（清除作废标记：规则③/手动关闭只终结旧清单）
      if (todosClosedBySession.value[p.sessionId]) {
        todosClosedBySession.value = { ...todosClosedBySession.value, [p.sessionId]: false }
      }
      todosBySession.value = {
        ...todosBySession.value,
        [p.sessionId]: { items: p.todos ?? [], seq: turnSeqBySession.value[p.sessionId] ?? 0 },
      }
    } else if (p.kind === 'subagentSpawned') {
      // 子代理起跑（sessionId=子会话；kind:plugin 程序式 agent 无子会话——sessionId=父会话+plugin）；
      // 新后端携 taskRef{callId,taskId} + task 全文（精确关联，见 waterSubagents 文件头）
      const parentId = typeof p.parentId === 'string' ? p.parentId : ''
      updateTrack(parentId, (t) => {
        const next = trackSpawned(t, p, Date.now())
        if (next !== t && next.spawns.length > t.spawns.length) bumpAgentEpoch(parentId)
        return next
      })
      if (parentId && !p.plugin && p.sessionId && p.sessionId !== parentId) {
        void fetchSubagentMeta(parentId, p.sessionId)
      }
    } else if (p.kind === 'subagentResumed') {
      // 续作起跑（M3）：字段同 subagentSpawned + resume:true——同一子会话的又一次运行，
      // 以 taskRef 与续作卡精确关联；子会话标题不变，不重拉 meta
      const parentId = typeof p.parentId === 'string' ? p.parentId : ''
      updateTrack(parentId, (t) => {
        const next = trackSpawned(t, p, Date.now())
        if (next !== t && next.spawns.length > t.spawns.length) bumpAgentEpoch(parentId)
        return next
      })
    } else if (p.kind === 'subagentDone') {
      // 子代理终态（sessionId=子会话 + stopReason；kind:plugin：sessionId=父会话 + outcome）；
      // 新后端携 parentId（直取，免反查）+ taskRef + outcome
      const parentId = (typeof p.parentId === 'string' && p.parentId)
        || (p.plugin ? p.sessionId : parentOfSubSession(subagentTrackBySession.value, p.sessionId))
      if (parentId) updateTrack(parentId, (t) => trackSpawnDone(t, p, Date.now()))
    } else if (p.kind === 'taskDone') {
      // 后台派发终态（sessionId=父会话、taskId=bg-*、outcome=done|failed；新后端携
      // subSessionId + stopReason——spawn 事件缺失时后台卡据此获得跳转能力）
      if (p.sessionId) updateTrack(p.sessionId, (t) => trackTaskDone(t, p, Date.now()))
    } else if (p.kind === 'bashJobDone') {
      // 后台 bash 独立终态：jobId 幂等，卡片实时更新 + 一次系统通知；不依赖模型转述。
      applyBashJobDone(p, true)
    }
    // compaction/llmRetry 已并入时间线（kind=compaction/notice），不再本地合成
  })
  // 列表订阅事件（未公开的设计文档 §6.1）：upsert/remove/approvalChanged 按 (句柄+cursor) 合并
  onWaterNotification('session/onListEvent', handleListNotification)
  // 插件生命周期（未公开的设计文档 §8.3）：#water-session 任一状态变化（订阅仅内存，重启即失）
  // → 完整重连对账；#water-agent Running → 打开详情的任务对账（冷刷新通道复用）
  onWaterNotification('plugin/stateChanged', (p: any) => {
    if (p?.id === '#water-session') {
      pluginSessionReconcile?.()
    } else if (p?.id === '#water-agent' && String(p?.state ?? '').toLowerCase() === 'running') {
      pluginAgentTaskReconcile?.()
    }
  })
  // 审批权威终态（未公开的设计文档 §7：guard 经 session 发布）——清对应 pending 卡
  onWaterNotification('water/onApprovalResolved', (p: any) => {
    if (p?.approvalId) removePendingApproval(p.approvalId)
  })
  // 30s 前台周期对账（§6.5）：后台不轮询；回前台立即对账
  startListReconcileTimer()
}

// ── TimelineEvent → WaterItem 展示投影（视图组件零感知；不改顺序）──

function eventToItem(
  e: TimelineEvent,
  stopByTurn: Map<string, { stopReason?: string; status?: string; completedAt?: number }>,
): WaterItem | null {
  const c = e.payload?.content ?? {}
  const base = {
    itemId: `ev-${e.eventSeq}`, // 仅 Vue key/本地身份，不回传后端
    turnId: e.turnId ?? '',
    sessionId: e.sessionId,
    seq: e.eventSeq,
    createdAt: e.ts,
  }
  const status = e.payload?.status
  switch (e.kind) {
    case 'user':
      return { ...base, type: 'user', status: status ?? 'completed', content: { text: c.text } }
    case 'text':
    case 'thinking':
      return { ...base, type: e.kind, status: status ?? 'completed', content: { text: c.text } }
    case 'toolCall':
      return { ...base, type: 'toolCall', status: status ?? 'streaming', content: c }
    case 'usage': {
      // stopReason / completedAt 由同 turn 的 turn 终态事件融合；durationMs 为终态结算的纯展示派生
      const t = e.turnId ? stopByTurn.get(e.turnId) : undefined
      const durationMs = e.turnId ? turnDurations.get(e.turnId) : undefined
      const completedAt = t?.completedAt ?? (e.ts > 0 ? e.ts : undefined)
      return {
        ...base, type: 'usage', status: 'completed',
        content: {
          ...c,
          stopReason: t?.stopReason ?? t?.status,
          ...(durationMs != null ? { durationMs } : {}),
          ...(completedAt != null ? { completedAt } : {}),
        },
      }
    }
    case 'error':
      return { ...base, type: 'error', status: status ?? 'failed', content: c }
    case 'notice':
      // noticeKind=llmRetry → 瞬态重试提示条；其余按通用系统提示
      if (c.noticeKind === 'llmRetry') return { ...base, type: 'retry', status: 'completed', content: c }
      return { ...base, type: 'notice', status: 'completed', content: { text: c.message ?? '' } }
    case 'compaction':
      return {
        ...base, type: 'compaction', status: 'completed',
        // ② 持久化/降级可观测：persisted=落持久边界（手动恒真；自动看 boundaryTs）
        // /error=降级原因（摘要失败含重试）；旧载荷缺字段 → undefined 不展示
        content: {
          dropped: c.droppedMessages, compactor: c.compactor, manual: c.manual === true,
          persisted: c.manual === true || c.persisted === true, error: c.error,
          summary: c.hasSummary ? '摘要已生成' : undefined,
        },
      }
    case 'turn':
      // turn 事件不直接展示；agentLost 中断保留标记（对齐旧 trace 融合语义）
      if (e.payload?.status === 'agentLost') {
        const completedAt = typeof e.payload?.completedAt === 'number' && e.payload.completedAt > 0
          ? e.payload.completedAt
          : (e.ts > 0 ? e.ts : undefined)
        return {
          ...base, type: 'interrupted', status: 'completed',
          content: { reason: 'agentLost', ...(completedAt != null ? { completedAt } : {}) },
        }
      }
      return null
    default:
      return null
  }
}

/** 本地降级搜索（旧后端不支持 session/searchTimeline 或草稿态时扫描已加载事件） */
function searchLoadedEvents(events: TimelineEvent[], query: string, limit = 200): { matches: TimelineSearchHit[]; totalMatches: number } {
  const needle = query.trim().toLowerCase()
  if (!needle) return { matches: [], totalMatches: 0 }
  const matches: TimelineSearchHit[] = []
  let totalMatches = 0
  for (const e of events) {
    const c = e.payload?.content ?? {}
    let text = ''
    if (e.kind === 'user' || e.kind === 'text' || e.kind === 'thinking') {
      text = typeof c.text === 'string' ? c.text : ''
    } else if (e.kind === 'toolCall') {
      const parts: string[] = []
      if (typeof c.tool === 'string' && c.tool) parts.push(c.tool)
      if (c.args != null) {
        const s = typeof c.args === 'string' ? c.args : JSON.stringify(c.args)
        if (s && s !== '{}') parts.push(s)
      }
      if (typeof c.result?.summary === 'string' && c.result.summary) parts.push(c.result.summary)
      if (typeof c.result?.error === 'string' && c.result.error) parts.push(c.result.error)
      text = parts.join(' ')
    } else if (e.kind === 'error') {
      text = [c.code, c.message].filter((v) => v != null && String(v) !== '').join(' ')
    } else if (e.kind === 'compaction') {
      text = [c.summary, c.error].filter((v) => typeof v === 'string' && v).join(' ')
    } else if (e.kind === 'notice') {
      text = typeof c.message === 'string' ? c.message : ''
    }
    if (!text) continue
    const lower = text.toLowerCase()
    const first = lower.indexOf(needle)
    if (first < 0) continue
    let count = 0
    let pos = first
    while (pos >= 0) {
      count += 1
      pos = lower.indexOf(needle, pos + needle.length)
    }
    totalMatches += 1
    if (matches.length < limit) {
      const from = Math.max(0, first - 36)
      const to = Math.min(text.length, first + needle.length + 36)
      const body = text.slice(from, to).replace(/\s+/g, ' ').trim()
      const snippet = `${from > 0 ? '…' : ''}${body}${to < text.length ? '…' : ''}`
      matches.push({
        eventSeq: e.eventSeq,
        turnId: e.turnId,
        kind: e.kind,
        ts: e.ts,
        snippet,
        matchCount: count,
      })
    }
  }
  return { matches, totalMatches }
}

/**
 * 面板数据源根目录（工作会话模式）：当前活跃会话的主目录（无目录会话=空串，
 * 面板显示用户级条目）；无活跃会话（或已关闭）回落当前工作区。
 * 记忆/skills 面板跟随——「记忆/skills 跟随当前会话」的单一事实源。
 */
const panelRoot = computed(() => {
  const active = activeSessionId.value
  // 草稿跟随草稿目录；已开会话经 sessionMetaOf（列表过滤挤出后落 meta 缓存）
  if (active && (active === DRAFT_ID || openedSessionIds.value.has(active))) {
    const s = sessionMetaOf(active)
    if (s) return s.rootPath
  }
  return rootPath.value
})

export function useWater() {
  /**
   * 列表刷新入口（视图挂载/手动刷新/命令兜底）：订阅模式下 = 确保控制器 +
   * 快照/审批对账（订阅流程在途则去重）；scope/root 变化经 setSessionScope/
   * setRootPath 以新 ID 重订，不经此函数。
   */
  async function refreshSessions() {
    // all = 全量；project = 当前工作区（三态过滤：无工作区 = '' 仅无目录 §5.3）
    await ensureListController()
  }

  function setSessionScope(scope: 'project' | 'all') {
    if (sessionScope.value === scope) return
    sessionScope.value = scope
    localStorage.setItem('water:sessionScope', scope)
    // scope 切换 = 新订阅意图：更大数值 ID 重订（旧 ID 快照/事件按句柄隔离）
    void subscribeList('scope')
  }

  /**
   * 新建会话。opts.rootPath：undefined=跟随当前工作区（缺省不变）；
   * ''=显式无目录会话（后端限定对话型 agent）；非空=指定目录（不必是当前工作区）。
   * title/posture 原样透传（API 层已支持）：显式 title 不被自动起名覆盖；
   * posture 创建即写入（如 editAll——A/B Allow、C 仍 Prompt）。
   */
  async function newSession(opts?: { model?: string; rootPath?: string; additionalRoots?: string[]; agentTarget?: string; title?: string; posture?: Posture }): Promise<string> {
    const r = await waterApi.sessionNew(opts ?? {})
    // 补拉新会话 meta 入本地列表：项目模式无工作区/跨目录会话不经过滤器
    //（refreshSessions 拉不到它），本地 prepend 保证侧栏与 active 会话上下文可查
    try {
      const g = await waterApi.sessionGet(r.sessionId)
      if (g?.session) {
        cacheSessionMeta(g.session)
        sessions.value = [g.session, ...sessions.value.filter((s) => s.sessionId !== g.session.sessionId)]
        return r.sessionId
      }
    } catch { /* get 失败回落全量刷新 */ }
    await refreshSessions()
    return r.sessionId
  }

  // ── 草稿会话（懒创建）：新建零 RPC，首次发送才 materialize 成真实会话 ──

  /** 新建草稿：零 RPC 零落盘。opts.rootPath 显式指定（组头＋/全部模式 ''=无目录）；
   *  已有草稿 → 仅聚焦（不覆盖用户已改的目录/模型等草稿选择——重复点新建不叠加）。 */
  function startDraft(opts: { rootPath: string }) {
    if (!draftSession.value) {
      draftSession.value = { rootPath: opts.rootPath, posture: 'agent', model: '', agentTarget: undefined }
      void fetchRecentDirs()
    }
    activeSessionId.value = DRAFT_ID
    // tab 单例（App 按 water-chat:{id} 去重）：重复点新建=聚焦既有草稿 tab
    emitViewAction({ viewId: 'water-chat', action: 'open', params: { waterSessionId: DRAFT_ID, title: '新会话' } })
  }

  /** 目录候选补充：最近项目（best-effort；失败回落工作区+会话目录，见 directoryCandidates） */
  async function fetchRecentDirs() {
    try {
      const r = await workspaceApi.getRecent()
      recentDirs.value = ((r.projects ?? []) as Array<{ path: string }>).map((p) => p.path).filter(Boolean)
    } catch { /* 非关键路径 */ }
  }

  /** 草稿目录切换（Composer 目录 pill 草稿态）：agentRoot 随之变化 → agent 候选
   *  按项目域自动重拉、无目录过滤自动生效（Composer 现有 watch agentRoot）。 */
  function setDraftRoot(path: string) {
    if (draftSession.value && draftSession.value.rootPath !== path) {
      draftSession.value = { ...draftSession.value, rootPath: path }
    }
  }

  /** 草稿落实（首次发送）：真实 session/new（目录/姿态/模型/agent 随草稿）→ 开真实
   *  tab → 关草稿 tab。new 失败则草稿保留（错误上抛，调用方回填输入文本可重试）。 */
  async function materializeDraft(): Promise<string> {
    const d = draftSession.value
    if (!d) throw new Error('草稿会话不存在')
    // model/agentTarget 仅显式选择才传——缺省交给后端出厂（defaultModel/#water-agent）
    const sid = await newSession({
      rootPath: d.rootPath,
      posture: d.posture,
      ...(d.model ? { model: d.model } : {}),
      ...(d.agentTarget ? { agentTarget: d.agentTarget } : {}),
    })
    draftSession.value = null
    openSessionTab(sid) // 先开真实 tab（meta 已入列、详情集合已订阅），再关草稿 tab
    emitViewAction({ viewId: 'water-chat', action: 'close', params: { waterSessionId: DRAFT_ID } })
    return sid
  }

  async function openSession(sessionId: string) {
    if (sessionId === DRAFT_ID) {
      // 草稿：无后端会话——不订阅详情集合/不拉时间线（后端 -32110/SessionNotFound）
      activeSessionId.value = sessionId
      return
    }
    activeSessionId.value = sessionId
    openedSessionIds.value = new Set([...openedSessionIds.value, sessionId])
    // 先声明详情集合再读快照（§5.2 首载顺序——订阅前的 live 通知会丢失）
    await syncDetailSubscription()
    // 已加载过内容的会话切回时走增量追平，避免丢失此前翻页加载的早期历史；尚无本地事件仍拉最新尾页
    if (timelineStateBySession.value[sessionId] && (eventsBySession.value[sessionId]?.length ?? 0) > 0) {
      await recoverTimeline(sessionId)
    } else {
      await loadTimeline(sessionId)
    }
    void loadTimelinePrompts(sessionId) // 全量提问索引（best-effort；旧后端静默降级）
    await recoverBashJobs(sessionId) // 冷启动即恢复断连期间错过的后台 bash 终态
  }

  /** 拉取整条时间线的全部用户提问索引（提问目录全量展示与跨页定位的数据源）。 */
  async function loadTimelinePrompts(sessionId: string) {
    if (!sessionId || sessionId === DRAFT_ID || typeof waterApi.getTimelinePrompts !== 'function') return
    try {
      let r: { prompts?: TimelinePromptEntry[] } | undefined
      try {
        r = await waterApi.getTimelinePrompts(sessionId, timelineSubscriptionId())
      } catch (e: any) {
        if (e?.code === -32120 && !legacyDetailMode) {
          bumpSubscriptionIdFromError(e)
          await syncDetailSubscription(true)
          r = await waterApi.getTimelinePrompts(sessionId, timelineSubscriptionId())
        } else {
          throw e
        }
      }
      if (Array.isArray(r?.prompts)) {
        promptsBySession.value = { ...promptsBySession.value, [sessionId]: r.prompts }
      }
    } catch (e: any) {
      // 旧后端无 session/getTimelinePrompts（-32601）或瞬态异常：静默回退到从已加载 items 派生
      if (e?.code !== -32601) console.warn('[water] 拉取全量提问索引失败:', e)
    }
  }

  /** 旧后端（无 session/getTimeline）显式提示，不回退 getEntries 双轨。 */
  function noteUpgradeRequired(sessionId: string, e: any) {
    if (e?.code === -32601) {
      errorBySession.value = { ...errorBySession.value, [sessionId]: '后端不支持统一时间线，请升级' }
      return true
    }
    return false
  }

  /**
   * 首载/整窗重读：读尾部一页（无游标）；快照替换历史窗口、保留 eventSeq >
   * snapshotSeq 的条目；恢复边界推进到权威高水位。
   */
  async function loadTimeline(sessionId: string) {
    let page
    try {
      // -32120（详情槽丢失）自愈：强制重申集合（新 ID）后重试一次
      page = await getTimelineWithHeal(sessionId, { limit: PAGE_SIZE })
    } catch (e: any) {
      if (noteUpgradeRequired(sessionId, e)) return
      // 读失败路由到 errorBySession（终审 Important#3 捆绑修复：此前仅
      // console.warn——用户看不到任何失败提示，会话静默空白）
      errorBySession.value = { ...errorBySession.value, [sessionId]: `时间线读取失败: ${e?.message || e}` }
      return
    }
    applyTimelinePage(sessionId, page)
    const list = eventsBySession.value[sessionId] ?? []
    timelineStateBySession.value = { ...timelineStateBySession.value, [sessionId]: {
      oldestSeq: list.length ? list[0].eventSeq : 0,
      recoverySeq: page.snapshotSeq,
      hasMore: page.hasMore,
    } }
  }

  /** 上滚加载更早一页（beforeEventSeq）；不推进恢复边界（未公开的设计文档 §7）。 */
  async function loadOlder(sessionId: string, limit = PAGE_SIZE) {
    const st = timelineStateBySession.value[sessionId]
    if (!sessionId || !st?.hasMore) return
    if (loadingOlderBySession.value[sessionId]) {
      await olderInFlight.get(sessionId)
      return
    }
    loadingOlderBySession.value = { ...loadingOlderBySession.value, [sessionId]: true }
    const task = (async () => {
      try {
        // -32120（详情槽丢失）自愈：强制重申集合（新 ID）后重试一次
        const page = await getTimelineWithHeal(sessionId, { beforeEventSeq: st.oldestSeq, limit })
        let list = eventsBySession.value[sessionId] ?? []
        for (const e of page.entries ?? []) list = applyTimelineEvent(list, e)
        eventsBySession.value = { ...eventsBySession.value, [sessionId]: list }
        const cur = timelineStateBySession.value[sessionId] ?? st
        timelineStateBySession.value = { ...timelineStateBySession.value, [sessionId]: {
          ...cur,
          oldestSeq: list.length ? Math.min(cur.oldestSeq, list[0].eventSeq) : cur.oldestSeq,
          hasMore: !!page.hasMore,
        } }
      } catch (e: any) {
        noteUpgradeRequired(sessionId, e)
        console.warn('[water] 时间线向前翻页失败:', e)
      } finally {
        loadingOlderBySession.value = { ...loadingOlderBySession.value, [sessionId]: false }
        olderInFlight.delete(sessionId)
      }
    })()
    olderInFlight.set(sessionId, task)
    await task
  }

  /**
   * 跨页向前加载直至覆盖目标 eventSeq（供提问目录 / 搜索命中跳转到未加载早期历史）。
   * 每次按后端单页上限 200 条翻页，最多 50 页；返回目标是否已进入本地事件集。
   */
  async function loadUntilSeq(sessionId: string, targetEventSeq: number): Promise<boolean> {
    if (!sessionId || sessionId === DRAFT_ID || targetEventSeq <= 0) return false
    const hasEvent = () => (eventsBySession.value[sessionId] ?? []).some((e) => e.eventSeq === targetEventSeq)
    if (hasEvent()) return true
    for (let i = 0; i < 50; i++) {
      const st = timelineStateBySession.value[sessionId]
      if (!st || !st.hasMore || (st.oldestSeq > 0 && st.oldestSeq <= targetEventSeq)) break
      const prevOldest = st.oldestSeq
      await loadOlder(sessionId, 200)
      if (hasEvent()) return true
      const after = timelineStateBySession.value[sessionId]
      if (!after || !after.hasMore || after.oldestSeq >= prevOldest) break
    }
    return hasEvent()
  }

  /** 全会话历史检索（优先走后端 session/searchTimeline 覆盖未加载早期页；旧后端/草稿降级本地检索）。 */
  async function searchTimeline(sessionId: string, query: string, limit = 200): Promise<{ matches: TimelineSearchHit[]; totalMatches: number }> {
    const trimmed = query.trim()
    if (!sessionId || !trimmed) return { matches: [], totalMatches: 0 }
    if (sessionId === DRAFT_ID || typeof waterApi.searchTimeline !== 'function') {
      return searchLoadedEvents(eventsBySession.value[sessionId] ?? [], trimmed, limit)
    }
    try {
      const r = await waterApi.searchTimeline(sessionId, trimmed, limit)
      return {
        matches: Array.isArray(r?.matches) ? r.matches : [],
        totalMatches: typeof r?.totalMatches === 'number' ? r.totalMatches : (r?.matches?.length ?? 0),
      }
    } catch (e: any) {
      if (e?.code === -32601) {
        return searchLoadedEvents(eventsBySession.value[sessionId] ?? [], trimmed, limit)
      }
      throw e
    }
  }

  /**
   * 增量恢复（afterEventSeq）：从恢复边界续拉；多页从上一页最后一条 eventSeq
   * 继续（不直接跳 snapshotSeq）；仅最后一页推进边界。不触碰 active/opened 状态
   * （后台会话批量恢复不得互相覆盖激活态）。
   */
  async function recoverTimeline(sessionId: string) {
    const st = timelineStateBySession.value[sessionId]
    if (!st) {
      await loadTimeline(sessionId) // 从未装载过（理论仅 openSessionTab 直开）：整窗重读
      return
    }
    let cursor = st.recoverySeq
    for (let page = 0; page < 50; page++) { // 安全上限 50 页 × 100 条
      let r
      try {
        r = await waterApi.getTimeline(sessionId, { afterEventSeq: cursor, limit: PAGE_SIZE }, timelineSubscriptionId())
      } catch (e: any) {
        noteUpgradeRequired(sessionId, e)
        return
      }
      const entries = r?.entries ?? []
      for (const e of entries) {
        applyEvent(sessionId, e)
        trackTaskCard(e, false) // 断连期间错过的卡片终态对账（已登记事实）
      }
      const list = eventsBySession.value[sessionId] ?? []
      if (!r?.hasMore || !entries.length) {
        timelineStateBySession.value = { ...timelineStateBySession.value, [sessionId]: {
          ...st,
          recoverySeq: Math.max(st.recoverySeq, r?.snapshotSeq ?? st.recoverySeq),
        } }
        return
      }
      const next = entries[entries.length - 1].eventSeq
      if (next <= cursor) return // 游标未推进（异常响应）——终止，恢复边界不动
      cursor = next
      if (list.length) st.oldestSeq = Math.min(st.oldestSeq, list[0].eventSeq)
    }
  }

  /**
   * 重连对账（App ready watcher / 插件重启恢复统一入口）：
   * 1. 列表重订（新 ID）+ 快照对账 + 审批快照（§6.4/6.5）——execution 摘要为
   *    generating 事实源（范围内权威置位）；
   * 2. 详情集合重订（新 ID + 当前打开会话完整集合）；
   * 3. 快照范围外的 busy 会话（他项目打开 tab）保留 turnStatus 校准兜底——查询
   *    在途期间若有新 turn 事件到达（版本变化），迟到的响应不得覆盖；
   * 4. 已开会话 afterEventSeq 增量补齐（QoS-0 丢事件兜底）；
   * 5. 冷刷新任务恢复（§5.2）：session/taskIndex → 非 terminal 且有 taskId 者并入
   *    subagentTrackBySession → 批量 agent/taskStatus 收敛（复用 reconcileSubagentTasks）。
   */
  async function reconcile() {
    // 列表重订（新 ID；含快照 + 审批；project+无工作区 = '' 仅无目录——新语义不再跳过）
    try { await subscribeList('reconcile') } catch (e) { console.warn('[water] reconcile: 列表重订失败:', e) }
    // 详情集合重订（新 ID，完整集合整体替换）
    try { await syncDetailSubscription(true) } catch (e) { console.warn('[water] reconcile: 详情集合重订失败:', e) }
    // generating 校准：快照范围内已由 execution 权威置位；范围外 busy 会话保留旧查询兜底
    const inSnapshot = new Set(sessions.value.map((s) => s.sessionId))
    const busyIds = Object.keys(generatingBySession.value).filter(
      (id) => generatingBySession.value[id] === true && !inSnapshot.has(id))
    const running = new Set<string>()
    for (const sid of busyIds) {
      try {
        const revision = turnEventRevisions.get(sid) ?? 0
        const st = await waterApi.turnStatus(sid, {})
        // 迟到响应守卫：版本变化说明其后有新 turn 事件到达——以事件为准
        if (revision !== (turnEventRevisions.get(sid) ?? 0)) {
          running.add(sid)
        } else if (st.status === 'running') {
          running.add(sid)
        }
      } catch (e) {
        console.warn('[water] reconcile: turnStatus 查询失败:', e)
        running.add(sid)
      }
    }
    for (const sid of busyIds) {
      if (!running.has(sid)) setGenerating(sid, false)
    }
    // 已开会话（含后台）一律增量补拉（running 会话实时流续接，增量合并不打扰）
    for (const sid of openedSessionIds.value) {
      try { await recoverTimeline(sid) } catch (e) { console.warn('[water] reconcile: 时间线增量恢复失败:', e) }
      await recoverBashJobs(sid) // bashJobDone 执行轨是断连终态的权威补偿通道
    }
    // 冷刷新任务恢复 + 后台子代理对账（时间线恢复之后：taskId 已补齐，再判「无终态」）
    try { await recoverTasksFromIndex() } catch (e) { console.warn('[water] reconcile: 任务身份索引恢复失败:', e) }
  }

  /**
   * 冷刷新任务恢复（§5.2/§9.1-6）：对每个打开会话读 session/taskIndex——非 terminal
   * 且有 taskId 者（页面载入前派发、前端内存无账）并入 subagentTrackBySession
   * （合成 spawn 事实 → 派生视图 running，待对账收敛），再经 reconcileSubagentTasks
   * 批量 agent/taskStatus 收敛（lost=失联停表 / done/failed=补终态 / running 保持）。
   * best-effort：taskIndex 失败（旧后端 -32601/断连）跳过，内存账兜底。
   */
  async function recoverTasksFromIndex() {
    for (const sid of openedSessionIds.value) {
      let idx: { tasks?: any[] }
      try {
        idx = await waterApi.sessionTaskIndex(sid)
      } catch { continue }
      if (!Array.isArray(idx?.tasks)) continue
      for (const t of idx.tasks) {
        if (!t || t.terminal === true) continue
        if (!t.taskId) continue // 无 taskId（同步子代理）：父 turn 终态见时间线，无从对账
        updateTrack(sid, (track) => {
          // 合成 spawn 事实（taskRef.taskId 精确键）：已登记幂等；unhosted spawn 派生
          // running + background → 进入 reconcileTargets → taskStatus 收敛。
          // 续作运行（索引条目携 resume）标 resume——不与同子会话的首跑并轨
          const next = trackSpawned(track, {
            sessionId: typeof t.subSessionId === 'string' ? t.subSessionId : '',
            subagentKind: typeof t.kind === 'string' ? t.kind : 'task',
            taskRef: { ...(t.taskRef ?? {}), taskId: t.taskId },
            resume: t.resume === true,
          }, Date.now())
          if (next !== track && next.spawns.length > track.spawns.length) bumpAgentEpoch(sid)
          return next
        })
      }
    }
    await reconcileSubagentTasks()
  }

  // 插件生命周期钩子注入（ensureSubscribed 的 plugin/stateChanged 分发目标）：
  // #water-session 重启 → 完整对账（列表/详情重订 + 增量恢复）；#water-agent Running
  // → 打开详情的 taskIndex+taskStatus 冷刷新对账（agent 重启间隙的后台任务终态补齐）
  pluginSessionReconcile = () => { void reconcile() }
  pluginAgentTaskReconcile = () => { void recoverTasksFromIndex() }

  /**
   * titleHint：会话不在本地列表时的 tab 标题回落（子代理跳转——子会话可能尚未入列；
   * 缺省回落 views.json 静态标题）
   */
  function openSessionTab(sessionId: string, titleHint?: string) {
    openedSessionIds.value = new Set([...openedSessionIds.value, sessionId])
    activeSessionId.value = sessionId
    // 详情集合订阅（M3）：完整集合整体替换（跨项目查看/无目录会话事件可达）；
    // best-effort——失败仅退化无实时流，拉取对账仍在
    void syncDetailSubscription()
    // 与 useAi 一致：经 useEventBus 的 emitViewAction（进程内事件总线，非 window 事件）；
    // title 让 main tab 与面板显示同一 meta.title（此前回落 views.json 静态"Water 会话"）
    const s = sessions.value.find((x) => x.sessionId === sessionId)
    emitViewAction({
      viewId: 'water-chat',
      action: 'open',
      params: { waterSessionId: sessionId, title: s ? s.title : titleHint },
    })
  }

  async function send(sessionId: string, text: string) {
    // user 条目由 #water-session 经时间线登记并推送（统一 envelope），本地不合成
    await waterApi.turnStart(sessionId, text)
  }

  async function interrupt(sessionId: string) {
    await waterApi.turnInterrupt(sessionId)
  }

  async function steer(sessionId: string, text: string) {
    await waterApi.turnSteer(sessionId, text)
  }

  async function queue(sessionId: string, text: string) {
    await waterApi.turnQueue(sessionId, [text])
    const q = queueBySession.value[sessionId] ?? []
    queueBySession.value = { ...queueBySession.value, [sessionId]: [...q, text] }
  }

  /** 移除队列第 index 项（后端 inbox 移除 + 本地镜像同步）；返回被移除的文本供编辑回填 */
  async function removeQueued(sessionId: string, index: number): Promise<string | undefined> {
    const q = queueBySession.value[sessionId] ?? []
    if (index < 0 || index >= q.length) return undefined
    // 先本地弹（乐观），后端失败回滚——移除是低风险操作，失败仅回滚并打错误提示
    const prev = [...q]
    const target = q[index]
    queueBySession.value = { ...queueBySession.value, [sessionId]: q.filter((_, i) => i !== index) }
    try {
      const res = await waterApi.turnQueueRemove(sessionId, index)
      return typeof res?.removed === 'string' ? res.removed : target
    } catch (e) {
      queueBySession.value = { ...queueBySession.value, [sessionId]: prev }
      console.warn('[water] 队列移除失败，已回滚:', e)
      throw e
    }
  }

  function queueOf(sessionId: string): string[] {
    return queueBySession.value[sessionId] ?? []
  }

  /** 分叉会话（会话按轮分叉，2026-11-30）：atTurnId = 在该轮之后分叉；缺省 = 最近一个已完成轮次。
   *  后端只接受已完成的轮次，其余以 -32114 拒绝（调用方负责提示） */
  async function fork(sessionId: string, atTurnId?: string) {
    const r = await waterApi.sessionFork(sessionId, atTurnId)
    await refreshSessions()
    return r.newSessionId as string
  }

  async function rename(sessionId: string, title: string) {
    await waterApi.sessionRename(sessionId, title)
    await refreshSessions() // onSessionEvent 同步 + 刷新兜底
  }

  async function remove(sessionId: string) {
    await waterApi.sessionDelete(sessionId)
    onTabClosed(sessionId)
    await refreshSessions()
  }

  async function updateSession(sessionId: string, p: { posture?: Posture; model?: string; agentTarget?: string }) {
    if (sessionId === DRAFT_ID) {
      // 草稿：纯本地（materialize 时随 session/new 落实；agentTarget 空串=清回缺省同语义）
      if (draftSession.value) draftSession.value = { ...draftSession.value, ...p }
      return
    }
    await waterApi.sessionUpdate(sessionId, p)
    sessions.value = sessions.value.map((s) => s.sessionId === sessionId ? { ...s, ...p } : s)
    patchCachedMeta(sessionId, p)
  }

  /**
   * 审批补拉（面板挂载/手动刷新入口）：订阅模式 = 审批快照（approvalQuerySeq
   * 分轨，最新查询可替换 pending 集合）；降级模式 = 旧 approvalListPending 路径
   * （全部模式跨项目不带 rootPath）。瞬态失败静默（调用方含 onMounted 裸挂）。
   */
  async function refreshPendingApprovals() {
    try {
      if (legacyListMode) await legacyRefreshPending()
      else await refreshApprovalsSnapshot()
    } catch (err) {
      console.warn('[water] refreshPendingApprovals failed:', err)
    }
  }

  async function decide(approvalId: string, decision: ApprovalDecision) {
    if (decidingApprovalIds.has(approvalId)) return // 在途去重：同 approvalId 并发只发一次 RPC
    decidingApprovalIds.add(approvalId)
    try {
      await waterApi.approvalDecide(approvalId, decision)
      pendingApprovals.value = pendingApprovals.value.filter((a) => a.approvalId !== approvalId)
    } catch (e: any) {
      // AlreadyResolved（-32102；经 session 门面转发可能包成 -32119/data 丢失——按
      // message 兜底识别，对齐 mobile）：移卡 + 非阻断提示 + 立即刷审批快照
      //（他端已决 / guard 超时已决议——本地通知丢失的陈旧卡）
      if (e?.code === -32102 || /-32102|already\s*resolved/i.test(String(e?.message ?? ''))) {
        removePendingApproval(approvalId)
        pushNotification('info', '该审批已被处理（其他端/超时已决议）', { source: 'Water 会话' })
        void refreshPendingApprovals()
        return
      }
      throw e
    } finally {
      decidingApprovalIds.delete(approvalId)
    }
  }

  function setRootPath(p: string) {
    if (rootPath.value === p) return
    rootPath.value = p
    if (!p) {
      resetState()
      // 关闭工作区（新语义 §5.3）：project 模式回落 '' 订阅（仅无目录会话可见）
      void subscribeList('root-closed')
      return
    }
    // 工作区切换不再清空会话状态（工作会话模式：已开会话跨工作区存活）；
    // 列表过滤随新 root 以新 ID 重订（旧 ID 快照/事件按句柄隔离），审批随订阅对账
    void subscribeList('root')
  }

  function onTabClosed(sessionId: string) {
    if (sessionId === DRAFT_ID) {
      // 草稿 tab 关闭 = 丢弃草稿（未发送即不该存在：零持久化，列表临时行随 draftSession 消失）
      draftSession.value = null
      if (activeSessionId.value === DRAFT_ID) activeSessionId.value = ''
      return
    }
    const next = new Set(openedSessionIds.value)
    next.delete(sessionId)
    openedSessionIds.value = next
    // 详情集合整体替换（§5.2：不逐会话退订；全空集合 = 清空）
    void syncDetailSubscription()
  }

  function resetState() {
    sessions.value = []
    metaBySession.value = {}
    draftSession.value = null
    eventsBySession.value = {}
    promptsBySession.value = {}
    timelineStateBySession.value = {}
    loadingOlderBySession.value = {}
    olderInFlight.clear()
    generatingBySession.value = {}
    pendingApprovals.value = []
    openedSessionIds.value = new Set()
    activeSessionId.value = ''
    errorBySession.value = {}
    queueBySession.value = {}
    todosBySession.value = {}
    todosClosedBySession.value = {}
    turnSeqBySession.value = {}
    agentEpochBySession.value = {}
    subagentTrackBySession.value = {}
    bashJobTrackBySession.value = {}
    toolEvents.value = []
    // 订阅控制器整体作废（响应与缓存事件一并丢弃）；详情声明键复位；降级态复位
    //（关闭工作区/重置后重新探测后端能力——插件重启升级即恢复订阅路径）
    if (listCtl) { listCtl.dead = true; listCtl = null }
    detailSubscriptionId = 0
    detailDeclaredKey = ''
    legacyListMode = false
    legacyDetailMode = false
    legacyNotifiedList = false
    legacyNotifiedDetail = false
    removedSessionIds.clear()
  }

  function itemsOf(sessionId: string): WaterItem[] {
    const events = eventsBySession.value[sessionId] ?? []
    const stopByTurn = new Map<string, { stopReason?: string; status?: string; completedAt?: number }>()
    for (const e of events) {
      if (e.kind === 'turn' && e.turnId) {
        const completedAt = typeof e.payload?.completedAt === 'number' && e.payload.completedAt > 0
          ? e.payload.completedAt
          : undefined
        stopByTurn.set(e.turnId, { stopReason: e.payload?.stopReason, status: e.payload?.status, completedAt })
      }
    }
    const out: WaterItem[] = []
    for (const e of events) {
      const item = eventToItem(e, stopByTurn)
      if (item) out.push(item)
    }
    return out
  }
  /** 会话全量用户提问（合并后端全量索引与本地最新 live user 事件，按 eventSeq 升序去重）。 */
  function promptsOf(sessionId: string): TimelinePromptEntry[] {
    const remote = promptsBySession.value[sessionId]
    const loadedUsers = (eventsBySession.value[sessionId] ?? []).filter((e) => e.kind === 'user')
    if (!remote) {
      return loadedUsers.map((e) => ({
        eventSeq: e.eventSeq,
        turnId: e.turnId,
        text: typeof e.payload?.content?.text === 'string' ? e.payload.content.text : '',
        ts: e.ts,
      }))
    }
    let merged = remote
    for (const e of loadedUsers) {
      if (!merged.some((p) => p.eventSeq === e.eventSeq)) {
        merged = upsertPromptEntry(merged, {
          eventSeq: e.eventSeq,
          turnId: e.turnId,
          text: typeof e.payload?.content?.text === 'string' ? e.payload.content.text : '',
          ts: e.ts,
        })
      }
    }
    return merged
  }
  function generatingOf(sessionId: string): boolean {
    return generatingBySession.value[sessionId] === true
  }
  function todosOf(sessionId: string): TodoItem[] {
    return todosBySession.value[sessionId]?.items ?? []
  }
  /** 当前 turn 纪元（onTurnStarted 计数；0=本页会话内尚无 turn 开始） */
  function turnSeqOf(sessionId: string): number {
    return turnSeqBySession.value[sessionId] ?? 0
  }
  /** todos 镜像的 turn 纪元戳（≠turnSeqOf = 清单属于更早 turn） */
  function todoTurnOf(sessionId: string): number {
    return todosBySession.value[sessionId]?.seq ?? 0
  }
  /** TodoBar 可见性（跨轮保留语义）：
   *  ① 本 turn 已打戳 → 恒显示（含 turn 结束后的完成态展示——原行为不变）；
   *  ② 戳落后（用户已发起新 turn）：未全部完成 → 跨轮保留（用户回复续做时清单
   *     仍在，新推送打新戳原地更新）；全部完成随新 turn 退场（规则②）；
   *  ③ 作废（本轮未按清单续做/手动关闭，见 todosClosedBySession）→ 不显示，
   *     新推送复活。 */
  function todosVisibleOf(sessionId: string): boolean {
    const t = todosBySession.value[sessionId]
    if (!t || t.items.length === 0) return false
    if (todosClosedBySession.value[sessionId]) return false
    if (t.seq === (turnSeqBySession.value[sessionId] ?? 0)) return true
    return !t.items.every((i) => i.status === 'completed')
  }
  /** 手动作废清单（TodoBar × 关闭；新 todos 推送复活） */
  function closeTodos(sessionId: string): void {
    if (!todosBySession.value[sessionId]) return
    todosClosedBySession.value = { ...todosClosedBySession.value, [sessionId]: true }
  }
  /** 最近新分派事实所在纪元（看板退场判据；执行中条目由视图另行压倒） */
  function agentTurnOf(sessionId: string): number {
    return agentEpochBySession.value[sessionId] ?? 0
  }
  /** 分派子代理派生视图（看板第二段 + 后台 task 卡实时状态；按起始时刻排序） */
  function subagentTasksOf(sessionId: string): SubagentTaskInfo[] {
    return deriveSubagentTasks(subagentTrackBySession.value[sessionId])
  }
  /** 后台 bash 卡片投影：运行态来自原工具卡，终态来自 live/持久 bashJobDone。 */
  function bashJobsOf(sessionId: string): BashJobInfo[] {
    return projectBashJobs(
      sessionId,
      eventsBySession.value[sessionId] ?? [],
      bashJobTrackBySession.value[sessionId],
    )
  }
  function hasMoreOlderOf(sessionId: string): boolean {
    return timelineStateBySession.value[sessionId]?.hasMore === true
  }
  function loadingOlderOf(sessionId: string): boolean {
    return loadingOlderBySession.value[sessionId] === true
  }

  return {
    sessions, rootPath, sessionScope, setSessionScope, panelRoot, pendingApprovals,
    openedSessionIds, activeSessionId, errorBySession,
    queueBySession, toolEvents,
    hasPendingApproval: computed(() => pendingApprovals.value.length > 0),
    ensureSubscribed, refreshSessions, newSession, openSession, openSessionTab,
    startDraft, setDraftRoot, materializeDraft, DRAFT_ID, draftSession,
    sessionMetaOf, directoryCandidates,
    send, interrupt, steer, queue, removeQueued, queueOf, fork, rename, remove, updateSession,
    decide, refreshPendingApprovals, reconcile, setRootPath, onTabClosed, resetState,
    itemsOf, promptsOf, generatingOf, todosOf, turnSeqOf, todoTurnOf, todosVisibleOf, closeTodos,
    agentTurnOf, subagentTasksOf, subagentTrackBySession,
    bashJobsOf, bashJobTrackBySession,
    loadOlder, loadUntilSeq, loadTimelinePrompts, searchTimeline, hasMoreOlderOf, loadingOlderOf,
  }
}
