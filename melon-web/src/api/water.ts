// ── water facade：session/*（#water-session 门面）+ water/*（agent 私有面）+ llm/* ──
// 视图组件只依赖本文件 + useWater，不 import 后端实现细节（未公开的设计文档 §1 纪律）
// SP1 拆分：会话/turn/审批/checkpoint → #water-session；config/context 仍在
// #water-agent（context SP3 迁出）。B+ 统一时间线：会话时间线读取走
// session/getTimeline，water/onItem*|onTurn* 通知为 TimelineEvent envelope。
// 会话订阅（M3）：列表/详情订阅归 #water-session 直发（2026-11-11 方案 §5），
// 旧 workspace/watchSession 链路已断（后端不再投递），前端不再调用。

import { rpcClient } from './client'

const SESSION = '#water-session'
const MCP = '#water-mcp'
const CONTEXT = '#water-context'
const AGENT = '#water-agent'
const LLM = '#water-llm'
const MEMORY = '#water-memory'
const SKILLS = '#water-skills'
const GUARD = '#water-guard'
const TOOLS = '#water-tools'

// ── 类型（与后端 wire 对齐，camelCase）──

export type Posture = 'ask' | 'agent' | 'editAll' | 'fullAccess'
export type Risk = 'a' | 'b' | 'c'

export interface WaterSession {
  sessionId: string
  /** 会话主目录：创建时确定且终身只读；空串 = 无目录会话（工作会话模式，对话型 agent） */
  rootPath: string
  /** 附加目录（主目录之外的访问范围；相对路径基准仍是 rootPath） */
  additionalRoots?: string[]
  title: string
  posture: Posture
  model: string
  /** 会话级可配后端 agent（决策 11：换 agent 如换模型）；旧会话缺省 #water-agent */
  agentTarget?: string
  approvalMode?: string | null
  createdAt: number
  lastActiveAt: number
  state: string
  isSubagent: boolean
  parentId?: string
  /** 分叉切点（会话按轮分叉，2026-11-30）：分叉自父会话（parentId）的第几轮之后（从 1 起）
   *  与该轮 id。只有 fork 建的会话有；空轨分叉两者皆无 */
  forkedFromTurnSeq?: number
  forkedFromTurnId?: string
  /** 列表执行摘要（未公开的设计文档 §5.4 计算字段，session/list 条目与列表订阅快照/事件同形）；
   *  session/get 等非列表投影可能缺省 */
  execution?: SessionExecution
}

// ── 会话订阅域（未公开的设计文档 §5：列表/详情订阅 + 数值 subscriptionId）──

/** 会话执行摘要（§5.4）：busy 事实投影；running 时携带 turnId */
export interface SessionExecution {
  status: 'idle' | 'running'
  turnId?: string
}

/** 列表条目摘要 = SessionMeta 全字段 + execution（与 session/list 条目同形） */
export type SessionSummary = WaterSession

/** 列表订阅句柄响应（list/subscribe；epoch = 进程实例 ID，重启换新触发重订） */
export interface ListSubscriptionAck {
  viewKey: string
  subscriptionId: number
  epoch: string
}

/** 列表快照响应（list/snapshot；snapshotSeq = 快照线性化点的 listSeq） */
export interface ListSnapshot extends ListSubscriptionAck {
  snapshotSeq: number
  sessions: SessionSummary[]
}

/** session/onListEvent 信封（§6.1）；approvalChanged 末尾字段换 approvalId/pending */
export interface ListEventEnvelope {
  viewKey: string
  subscriptionId: number
  epoch: string
  listSeq: number
  kind: 'upsert' | 'remove' | 'approvalChanged'
  /** created/updated/turnStarted/...（仅诊断与测试） */
  reason?: string
  sessionId: string
  /** upsert 时携带完整 SessionSummary */
  session?: SessionSummary
  /** 仅 approvalChanged */
  approvalId?: string
  /** 仅 approvalChanged：true=新挂起 / false=已解决 */
  pending?: boolean
}

/** 详情集合订阅响应（detail/subscribe；每次完整集合整体替换） */
export interface DetailSubscriptionAck {
  subscriptionId: number
  sessionIds: string[]
  epoch: string
}

/** water/onApprovalResolved 载荷（未公开的设计文档 §7：guard 经 session 发布的权威终态） */
export interface ApprovalResolvedEvent {
  sessionId: string
  approvalId: string
  decision: 'allow' | 'deny'
  by?: string
  /** 终态路径：resolved/timeout/sessionEnded/orphan */
  reason?: string
  ts?: number
}

/** session/taskIndex 条目（未公开的设计文档 §5.2 冷刷新任务身份索引；字段有则填） */
export interface TaskIndexEntry {
  /** 后台任务 bg-*（kind=task 时通常携带） */
  taskId?: string
  /** 精确关联键（镜像 subagentSpawned/Done 的 taskRef 形状） */
  taskRef?: { callId?: string; taskId?: string }
  subSessionId?: string
  kind: 'task' | 'subagent'
  /** true=已有终态（subagentDone/taskDone 落账）；false=仍存活待对账 */
  terminal: boolean
  /** 续作运行（起跑边为 subagentResume；内部计划 M3） */
  resume?: boolean
}

export type ToolOutcome = 'success' | 'failure' | 'outcomeUnknown'
export type ToolEffect = 'readOnly' | 'mutating'

/** 待确认问题（子代理经 subagent_request_input 请求人工确认；内部计划 §5.2）。
 *  后端执行端校验归一后的结构：kind=choice 须有 2–4 个选项；confirm/input 无选项。
 *  缺省布尔位与可选项不出键 */
export interface WaterSubagentQuestion {
  kind: 'choice' | 'confirm' | 'input'
  title: string
  context?: string
  options?: Array<{ id: string; label: string; description?: string }>
  /** choice：允许多选（缺省单选） */
  multiSelect?: boolean
  /** 允许在选项之外自由补充 */
  allowFreeText?: boolean
  /** 子代理的推荐选项（须是 options 之一的 id） */
  recommendedOptionId?: string
}

/** 子代理派发结果的结构化元数据（task / task_resume / task_output 的 result.meta.subagent；
 *  内部计划 M4 展示通道）：子会话已创建时才有。随时间线结果持久——刷新后的历史卡
 *  同样可读，不依赖实时事件；旧 timeline 无此字段 */
export interface WaterSubagentResultMeta {
  subSessionId: string
  stopReason?: string | null
  /** isolated | fork */
  contextMode?: string | null
  /** fork 快照边界（复制进子会话的最后一个父会话 turn）；isolated / 无历史被复制 → null */
  sourceTurnId?: string | null
  /** 仅 stopReason=needs_input（子代理请求人工确认——终态但可续跑）才带；其余终止原因不出键 */
  question?: WaterSubagentQuestion | null
}

/** 工具结果协议的可选对账元数据；旧 timeline/JSONL 可全部缺省。 */
export interface WaterToolResult {
  isOk: boolean
  summary?: string
  truncated?: boolean
  error?: string
  images?: Array<{ path: string; mediaType: string; width: number; height: number }>
  outcome?: ToolOutcome
  errorClass?: string
  retryPolicy?: string
  effect?: ToolEffect
  reconcileRequired?: boolean
  /** 部分生产端也会在 result 内冗余携带；卡片优先读 content.toolUseId。 */
  toolUseId?: string
  /** bash 实际已转后台的结构化启动回执；缺省时兼容 summary=bash 后台启动 ✓。 */
  running?: boolean
  jobId?: string
  /** 结构化展示元数据（后端 provider 回调透传；先例=bash 的 jobId）。派发类工具带 subagent */
  meta?: { subagent?: WaterSubagentResultMeta; [key: string]: unknown }
}

export interface WaterItem {
  itemId: string
  turnId: string
  sessionId: string
  type: string // text|thinking|toolCall|usage|error|notice|interrupted|compaction|retry
  status: string // streaming|completed|failed|cancelled
  content: any
  seq: number
  createdAt: number
  durationMs?: number
}

// ── 会话权威时间线（B+ 统一 envelope；与 water-session protocol.rs 逐字段对齐）──

export type TimelinePhase = 'started' | 'delta' | 'completed' | 'snapshot'

export interface TimelineEvent {
  sessionId: string
  /** session 分配的逻辑条目身份：会话内单调递增，决定时间线位置 */
  eventSeq: number
  turnId?: string
  kind: string // user|text|thinking|toolCall|usage|notice|error|compaction|turn|...
  phase: TimelinePhase
  /** 同一条目内的版本；started/delta/completed 共用 eventSeq，revision 只增 */
  revision: number
  /** {status, content}；delta 携当前完整载荷（非增量片段） */
  payload: any
  ts: number
}

export type TimelineQuery = { limit?: number } & (
  | { beforeEventSeq: number; afterEventSeq?: never }
  | { afterEventSeq: number; beforeEventSeq?: never }
  | { beforeEventSeq?: never; afterEventSeq?: never }
)

export interface TimelinePage {
  entries: TimelineEvent[]
  /** 权威高水位：首载/增量恢复推进；向前翻页不推进 */
  snapshotSeq: number
  hasMore: boolean
}

/** 提问目录条目（session/getTimelinePrompts；与 water-session protocol.rs TimelinePromptEntry 对齐） */
export interface TimelinePromptEntry {
  /** 精确事件序号：跨页加载与定位的锚点（itemId = `ev-${eventSeq}`） */
  eventSeq: number
  turnId?: string
  text: string
  /** 提问时间（毫秒） */
  ts: number
}

/** 时间线全文检索命中（session/searchTimeline） */
export interface TimelineSearchHit {
  eventSeq: number
  turnId?: string
  /** 事件类型：user|text|thinking|toolCall|error|compaction|notice */
  kind: string
  /** 命中事件时间（毫秒） */
  ts: number
  /** 首次命中附近的上下文摘要（关键词保持原文大小写） */
  snippet: string
  /** 该事件内命中次数 */
  matchCount: number
}

/** AI 任务清单项（todo_write/todo_read 工具；water/onSessionEvent kind=todos 全量推送） */
export interface TodoItem {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  priority: 'high' | 'medium' | 'low'
}

export interface ApprovalRequest {
  sessionId: string
  approvalId: string
  tool: string
  argsSummary: string
  /** 原始参数（P2 live view：审批卡按 computer_* 的 x/y/display 映射缩略图坐标） */
  args?: Record<string, unknown>
  risk: Risk
  receivedAt: number // 本地接收时间（倒计时展示用，guard 侧 TTL 300s）
}

export interface CheckpointInfo {
  checkpointId: string
  seq: number
  createdAt: number
}

/** guard 规则条目（guard/rules/list 输出；layer=user 可撤销） */
export interface GuardRuleEntry {
  layer: 'user' | 'project'
  rule: { tool: string; pattern: string; decision: 'allow' | 'prompt' | 'deny'; justification?: string }
}

export type ApprovalDecision = 'allow' | 'allowForSession' | 'always' | 'deny'

// ── turn 状态域（14D 前置契约：water/turn/status + callId 请求携带式关联） ──

/** turn 生命周期状态（后端 stop_reason 映射：end_turn→completed、user_cancel→cancelled、
 *  error/max_turns→failed；M3 补 idle=无 busy turn——仅 sessionId 查询的应答） */
export type TurnStatus = 'running' | 'completed' | 'cancelled' | 'failed' | 'unknown' | 'idle'

/** water/turn/status 响应；status='unknown'（turn 不存在/跨会话）时其余字段缺省——对账方按失联处理 */
export interface TurnStatusInfo {
  turnId?: string
  sessionId?: string
  status: TurnStatus
  stopReason?: string
  usage?: any
  /** 调用方请求携带式关联（turn/start 透传回传；#core-flow agent 节点的 run.callId） */
  callId?: string
}

// ── context 能力目录（context/capabilities，与 #water-context wire 对齐）──

export interface ContextAssembly {
  /** sections：agentsMdCap=项目指令段 token 上限（0 停用）；instructionFiles=项目指令文件候选
   *  （按序首次命中，缺省 ['AGENTS.md']，空数组=跳过该段——未公开的设计文档 §4.2） */
  sections: { agentsMdCap: number; instructionFiles?: string[]; skills: boolean; memory: boolean }
  replay: { keepLastDiv: number; keepLastMin: number; summarizer: boolean; agingK: number; agingMinTokens: number; agingTools: string[] }
  budget: { system: number; historyFloor: number }
  gate: { anchorThresholdPct: number; shrinkPerMille: number }
}

export interface ContextTunable {
  name: string
  type: 'number' | 'boolean' | 'string[]' | string
  default: unknown
  appliesTo: string
}

export interface ContextPreset {
  name: string
  contributor: string
  version: string
  description?: string
  assembly: ContextAssembly
  tunables: ContextTunable[]
}

export interface ContextSection {
  id: string
  /** 贡献者插件（声明式段：由 contributes/sections 声明的供给项 contributor 注入） */
  plugin: string
  /** 声明条目版本（契约 未公开的设计文档 §6 必填；运行期注册时代无此字段——旧 mock/缓存可能缺省） */
  version?: string
  description?: string
  injection: 'system' | 'messages_head' | 'body' | 'messages_tail' | string
  cacheHint: 'stable' | 'dynamic' | string
  renderer: 'rpc' | 'self' | string
  atomic: boolean
  order: number
  defaultCap: number
  overflow: string
  required: boolean
  persistent: boolean
  paramsSchema?: Record<string, unknown> | null
}

export interface ContextCapabilities {
  sections: ContextSection[]
  presets: ContextPreset[]
  registryVersion: number
}

/** context/refreshRegistry 响应（未公开的设计文档 §3.1 触发点 #3） */
export interface ContextRegistryRefresh {
  presets: number
  sections: number
  registryVersion: number
}

// ── llm 配置域类型（P2 配置页，与 #water-llm wire 对齐）──

/** 每模型限额（可选）：contextWindow 供 agent 上下文预算，maxOutputTokens 供 ChatParams.maxTokens 下发；
 *  vision（D2）= 图片输入能力声明位（llm/chat 含图请求门控依据；后端 false 不落 wire，出现即 true） */
export interface ModelLimits { contextWindow?: number; maxOutputTokens?: number; vision?: boolean }
export interface LlmProvider { id: string; protocol: string; baseUrl: string; displayName: string; configured: boolean; defaultModel?: string | null; models?: string[]; authStyle?: string | null; modelLimits?: Record<string, ModelLimits> | null }
/** llm/listModels 条目（静态登记表：所见即所选，所选即可用；限额未配为 null） */
export interface ModelOption { id: string; provider: string; displayName?: string | null; contextWindow?: number | null; maxOutputTokens?: number | null }
export interface ProviderInput { id: string; protocol: string; baseUrl: string; models: string[]; defaultModel?: string | null; authStyle?: string | null; modelLimits?: Record<string, ModelLimits> }
export interface WaterLlmConfig { auxiliaryModel?: string | null; timeouts?: { firstByteMs: number; idleMs: number } }
export interface CredentialTestResult { ok: boolean; latencyMs: number; models: number }
/** 草稿态拉取模型列表入参：apiKey 优先，缺省回退 providerId 已存凭证（编辑态未改密钥） */
export interface ModelFetchInput { protocol: string; baseUrl: string; apiKey?: string; providerId?: string; authStyle?: string }
/** 模型限额建议值（OpenRouter 型 /models 携带 context_length 等字段；标准接口无 → 空数组） */
export interface ModelLimitSuggestion { id: string; contextWindow?: number | null; maxOutputTokens?: number | null }
/** 预设模型条目：纯 id 串（旧配置）或携限额建议值的对象（官方文档口径，预填可改） */
export type PresetModel = string | { id: string; contextWindow?: number; maxOutputTokens?: number }
/** 供应商预设（#core-config llm/presets，config 可随时更新；未配置则空列表=纯手填） */
export interface ProviderPreset {
  id: string
  label: string
  protocol: string
  baseUrl: string
  models: PresetModel[]
  keyUrl?: string | null
  authStyle?: string | null
}

// ── memory 域类型（#water-memory 记忆面板）──

/** 记忆类型：user=用户偏好 / feedback=反馈 / project=项目 / reference=参考 */
export type MemoryType = 'user' | 'feedback' | 'project' | 'reference'

/** memory/list 条目（createdAt/updatedAt 为秒级时间戳，与后端 wire 对齐） */
export interface MemoryEntry {
  id: string
  memoryType: MemoryType
  title: string
  content: string
  createdAt: number
  updatedAt: number
}

/** memory/write 结果：updated=true 表示命中同 type+title 覆写（非新增） */
export interface MemoryWriteResult {
  id: string
  memoryType: MemoryType
  title: string
  updatedAt: number
  updated: boolean
}

// ── skills 域类型（#water-skills 技能目录面板；写面仅 per-skill disable）──

/** 技能来源三级：project（<root>/.water/skills）> user（dataDir/skills）>
 *  contributed（贡献目录树形条目，第一批仅 #water-skills 自贡献）；
 *  同名遮蔽：高优先来源生效，低优先条目带 shadowedBy */
export type SkillSource = 'project' | 'user' | 'contributed'

/** skills/status sources 统计条目 */
export interface SkillSourceStat {
  kind: SkillSource
  path: string
  count: number
}

/** skills/status skills 条目；shadowedBy 仅被遮蔽时存在（值=遮蔽它的来源）；
 *  disabled 按名命中（同名所有来源一并标注，有效目录/加载/执行禁出）；
 *  contributor 仅 contributed 条目携带（贡献插件实体 ID） */
export interface SkillInfo {
  name: string
  description: string
  source: SkillSource
  shadowedBy?: SkillSource
  disabled: boolean
  contributor?: string
}

/** skills/status recentEvents 条目（load/catalog 等使用事件；ts 秒级） */
export interface SkillStatusEvent {
  ts: number
  kind: string
  skill?: string
  source?: string
  caller?: string
}

/** skills/status 响应（catalog 预算 500 token：超限会触发目录降级） */
export interface SkillsStatus {
  sources: SkillSourceStat[]
  skills: SkillInfo[]
  catalogTokensEstimate: number
  recentEvents: SkillStatusEvent[]
}

// ── agent 域类型（#water-agent 注册表面板，只读——agent/unregister 不存在）──

/** agent/list 条目（contributes/agents 贡献定义；id=注册表键 贡献者短名:name） */
export interface AgentDefinition {
  id: string
  name: string
  version: string
  description: string
  /** 定义形态（当前仅 json） */
  kind: string
  /** session=主会话可选 / spawned=仅子代理 / internal=内部用 */
  visibility: 'session' | 'spawned' | 'internal' | string
  /** 是否需要工作区目录：缺省 true（项目型）；false=对话型（可开无目录会话） */
  requiresWorkspace?: boolean
  /** 来源标记：project=项目域 .water/agents（id=project:<name>）；缺省=贡献域 */
  origin?: 'project' | string
  /** 人格文案；空串=身份由 context 装配承担 */
  persona: string
  context: { preset: string; params?: Record<string, any> }
  tools: { allow: string[]; deny: string[] }
  loop: { mode: string; maxTurns: number; oscillation: number; handoffPerMille: number }
  approval: string
  defaultModel: string
  spawn: string[]
  ledger: string
}

/** agent/taskStatus 条目（后台派发 bg-* 任务现状）。wire：null 字段不出键；
 *  lost = 后端重启/任务表丢失（子代理已死）；done/failed/needs_input 携回流文本与子会话（若有）。
 *  needs_input = 子代理请求人工确认（终态但可续跑——决定后主代理 task_resume 续作） */
export interface AgentTaskStatus {
  taskId: string
  status: 'running' | 'done' | 'needs_input' | 'failed' | 'lost'
  /** 子代理回流文本（done/needs_input/failed） */
  result?: string
  subSessionId?: string
  stopReason?: string
  /** 待确认问题（status=needs_input 才有） */
  question?: WaterSubagentQuestion
}

/** agent/taskStatus 响应（按请求顺序、去重；taskIds 空 → tasks 空） */
export interface AgentTaskStatusResult {
  tasks: AgentTaskStatus[]
}

// ── tools 域类型（#water-tools 工具注册表面板）──

/** 工具执行绑定（仅 custom 来源携带）：args 平铺为该 RPC 方法的 params 透传执行 */
export interface ToolExecution {
  target: string
  method: string
}

/** tools/list 条目；source ∈ builtin|agent|skill|memory|mcp:<id>|plugin:<短名>|custom
 *  （mcp:<id> 为注入 server 短名；plugin:<短名> 为非第一方静态贡献者投影；custom 组带 execution） */
export interface ToolDescriptor {
  name: string
  description: string
  parametersSchema: Record<string, any>
  risk: { level: Risk; refineable: boolean }
  source: string
  version: string
  /** 仅 custom 组携带（rpc 透传绑定） */
  execution?: ToolExecution
}

/** tools/status 实现条目（治理面全量视图：含被替代/被禁——贡献化第二批）。
 *  descriptor 字段平铺继承；contributor = 贡献者实体（静态）或 source（动态）；
 *  shadowedBy 仅被替代的静态条目携带（值 = 胜者 source 标签）；
 *  isStatic=false 为动态通道条目（不可开关，生命周期归 register/unregister） */
export interface ToolImplInfo extends ToolDescriptor {
  contributor: string
  effective: boolean
  shadowedBy?: string
  disabled: boolean
  isStatic: boolean
}

/** tools/status 响应（治理面：实现条目全量投影） */
export interface ToolsStatusResult {
  registryVersion: number
  impls: ToolImplInfo[]
}

/** tools/list 响应（sources 过滤为前缀匹配——有效面投影） */
export interface ToolsListResult {
  registryVersion: number
  tools: ToolDescriptor[]
}

// ── facade ──

export const waterApi = {
  // 会话
  /**
   * 新建会话。rootPath 传 ''（显式空串）= 无目录会话（对话型 agent）；
   * 不传（undefined）= 跟随当前客户端工作区（缺省行为不变）。
   */
  sessionNew(p: { title?: string; posture?: Posture; model?: string; agentTarget?: string; rootPath?: string; additionalRoots?: string[] }) {
    return rpcClient.call(SESSION, 'session/new', p)
  },
  /** 会话 meta（session/get 门面；newSession 后补拉入本地列表用） */
  sessionGet(sessionId: string) {
    return rpcClient.call(SESSION, 'session/get', { sessionId })
  },
  /** 会话列表；rootPath 省略 = 全量（工作会话模式「全部会话」视图）。第一方列表走
   *  订阅快照（list/snapshot），本方法保留给降级兜底与非订阅调用（§5.3） */
  sessionList(rootPath?: string) {
    return rpcClient.call(SESSION, 'session/list', rootPath === undefined ? {} : { rootPath })
  },
  /**
   * 账本双轨查询（rail=message 消息轨 | trace 执行轨）。kinds：消息轨按行
   * type（user/assistant/toolResult）、trace 轨按 op 过滤；trace 行为原始 op
   * JSON（{op:"usage"|"compaction"|…}，字段与 water-session 落盘一致）。
   * usage 卡展开追溯用它拉本轮逐调用记录。
   */
  sessionGetEntries(p: { sessionId: string; rail?: 'message' | 'trace'; fromSeq?: number; limit?: number; kinds?: string[] }) {
    return rpcClient.call(SESSION, 'session/getEntries', p)
  },
  /**
   * 上下文投影存档读取（方案 C' 内部计划）：agent 每次 build 后把终值
   * 投影（实际发进 llm/chat 的 system+messages）经 session/saveProjection 落档；
   * 本 RPC 按 buildId 读取拼装（写入什么读出什么）。分页 fromIdx/limit；字节
   * 上限默认 2MB/页、full=8MB。messages 为 wire 形态（role + content 块数组）。
   */
  sessionGetProjection(p: { sessionId: string; buildId: string; fromIdx?: number; limit?: number; full?: boolean }): Promise<{
    buildId: string; turnId: string; system: string
    messages: Array<{ role: string; content: Array<{ type: string; text?: string; thinking?: string; name?: string; input?: unknown; content?: string; toolUseId?: string; isError?: boolean; outcome?: ToolOutcome; errorClass?: string; retryPolicy?: string; effect?: ToolEffect; reconcileRequired?: boolean }> }>
    pagination: { fromIdx: number; nextIdx: number | null; truncated: boolean; totalBytes: number }
  }> {
    return rpcClient.call(SESSION, 'session/getProjection', p)
  },
  // ── 会话订阅（未公开的设计文档 §5；subscriptionId 由客户端单调发号，localStorage 计数器）──
  /**
   * 列表订阅。rootPath 三态过滤：缺省=全部；''=仅无目录；非空=仅该 root。
   * subscriptionId 数值句柄：同键更大替换 / 等同参数幂等 / 等同异参 -32121 /
   * 更小 -32120（message 含 current=N 供自愈）。
   */
  sessionListSubscribe(p: { viewKey: string; subscriptionId: number; rootPath?: string }): Promise<ListSubscriptionAck> {
    const params: Record<string, unknown> = { viewKey: p.viewKey, subscriptionId: p.subscriptionId }
    if (p.rootPath !== undefined) params.rootPath = p.rootPath
    return rpcClient.call(SESSION, 'session/list/subscribe', params)
  },
  /** 列表快照（订阅句柄解析过滤；旧句柄 → -32120） */
  sessionListSnapshot(p: { viewKey: string; subscriptionId: number }): Promise<ListSnapshot> {
    return rpcClient.call(SESSION, 'session/list/snapshot', { viewKey: p.viewKey, subscriptionId: p.subscriptionId })
  },
  /** 列表退订（重复/迟到幂等） */
  sessionListUnsubscribe(p: { viewKey: string; subscriptionId: number }): Promise<{ ok: boolean }> {
    return rpcClient.call(SESSION, 'session/list/unsubscribe', { viewKey: p.viewKey, subscriptionId: p.subscriptionId })
  },
  /** 审批快照（同一订阅句柄解析过滤；pending=guard 条目原形透传） */
  sessionListApprovals(p: { viewKey: string; subscriptionId: number }): Promise<{ pending: any[] }> {
    return rpcClient.call(SESSION, 'session/list/approvals', { viewKey: p.viewKey, subscriptionId: p.subscriptionId })
  },
  /** 详情集合订阅：每次声明完整 sessionIds 整体替换（空=清空）；无效会话整体 -32110 拒绝 */
  sessionDetailSubscribe(p: { subscriptionId: number; sessionIds: string[] }): Promise<DetailSubscriptionAck> {
    return rpcClient.call(SESSION, 'session/detail/subscribe', { subscriptionId: p.subscriptionId, sessionIds: p.sessionIds })
  },
  /**
   * 会话权威时间线读取（统一门面；历史/实时/分页/恢复同一投影）。游标互斥：
   * 省略 = 尾页；beforeEventSeq = 向前翻页（不推进恢复边界）；afterEventSeq =
   * 增量恢复（多页从上一页最后一条 eventSeq 续拉，仅最后一页推进 snapshotSeq）。
   * subscriptionId（可选）：详情集合订阅句柄携带校验——后端校验该会话在当前
   * 集合内，否则 -32120；降级模式（-32601 后端）不传。
   * 旧后端 method-not-found（-32601）由调用方显式提示，不回退 getEntries。
   */
  getTimeline(sessionId: string, query: TimelineQuery = {}, subscriptionId?: number): Promise<TimelinePage> {
    return rpcClient.call(SESSION, 'session/getTimeline', {
      sessionId, ...query, ...(subscriptionId != null ? { subscriptionId } : {}),
    })
  },
  /**
   * 全量提问索引（session/getTimelinePrompts）：整条时间线全部 user 提问的轻量摘要，
   * 不受分页窗口限制——提问目录全量展示与跨页跳转的数据源。旧后端 -32601。
   */
  getTimelinePrompts(sessionId: string, subscriptionId?: number): Promise<{ prompts: TimelinePromptEntry[] }> {
    const params: Record<string, unknown> = { sessionId }
    if (subscriptionId != null) params.subscriptionId = subscriptionId
    return rpcClient.call(SESSION, 'session/getTimelinePrompts', params)
  },
  /**
   * 时间线全文检索（session/searchTimeline）：整条会话历史（含未加载的早期页）
   * 按关键词大小写不敏感匹配，返回精确 eventSeq 与上下文摘要。旧后端 -32601。
   */
  searchTimeline(sessionId: string, query: string, limit?: number): Promise<{ matches: TimelineSearchHit[]; totalMatches: number }> {
    const params: Record<string, unknown> = { sessionId, query }
    if (limit != null) params.limit = limit
    return rpcClient.call(SESSION, 'session/searchTimeline', params)
  },
  /**
   * 会话任务身份索引（未公开的设计文档 §5.2）：冷刷新详情恢复的 taskId/taskRef 事实源——
   * 不得只遍历前端内存中已登记的任务。非 terminal 且有 taskId 者交
   * agent/taskStatus 对账收敛（旧 loop 不续跑，失联标 lost）。
   */
  sessionTaskIndex(sessionId: string): Promise<{ tasks: TaskIndexEntry[] }> {
    return rpcClient.call(SESSION, 'session/taskIndex', { sessionId })
  },
  // turn
  /** callId：请求携带式关联（可选，透传回传 + 终态事件/查询携带——流程引擎对账键） */
  turnStart(sessionId: string, text: string, opts?: { callId?: string }) {
    return rpcClient.call(SESSION, 'session/submit', { sessionId, text, ...opts })
  },
  /**
   * turn 状态查询（14D 前置契约）：重连/恢复后确认 turn 终态。
   * turnId 与 callId 二选一（callId 经 turnStart opts 传入、应答回传）；
   * 均不传 = 查该会话"当前 busy turn"（后端 busy 派生：无 busy 答 idle）——
   * 重连对账入口（断连后前端不知 turnId）。
   */
  turnStatus(sessionId: string, key: { turnId?: string; callId?: string } = {}): Promise<TurnStatusInfo> {
    return rpcClient.call(SESSION, 'session/turn/status', { sessionId, ...key })
  },
  turnInterrupt(sessionId: string) {
    return rpcClient.call(SESSION, 'session/turn/interrupt', { sessionId })
  },
  turnSteer(sessionId: string, text: string) {
    return rpcClient.call(SESSION, 'session/turn/steer', { sessionId, text })
  },
  turnQueue(sessionId: string, texts: string[]) {
    return rpcClient.call(SESSION, 'session/turn/queue', { sessionId, items: texts.map((text) => ({ text })) })
  },
  /** 移除队列第 index 项（0 起，FIFO 序；agent inbox remove_queue_at）；返回被移除文本 */
  turnQueueRemove(sessionId: string, index: number): Promise<{ ok: boolean; removed?: string }> {
    return rpcClient.call(SESSION, 'session/turn/queueRemove', { sessionId, index })
  },
  sessionFork(sessionId: string, atTurnId?: string) {
    return rpcClient.call(SESSION, 'session/fork', { sessionId, atTurnId })
  },
  sessionRename(sessionId: string, title: string) {
    return rpcClient.call(SESSION, 'session/rename', { sessionId, title })
  },
  sessionDelete(sessionId: string) {
    return rpcClient.call(SESSION, 'session/delete', { sessionId })
  },
  /** 会话即时配置（下一回合采纳）；rootPath 创建后不可变，不属于可写字段 */
  sessionUpdate(sessionId: string, p: { posture?: Posture; model?: string; agentTarget?: string; approvalMode?: string }) {
    return rpcClient.call(SESSION, 'session/configure', { sessionId, ...p })
  },
  /** 手动压缩上下文（Composer 悬停卡入口）：turn 进行中后端拒（-32111）；
   *  句柄式受理，摘要异步——结果经时间线 compaction（成功）/error（失败）卡回来 */
  sessionCompact(sessionId: string) {
    return rpcClient.call(SESSION, 'session/compact', { sessionId })
  },
  // 审批
  /** 授权规则清单（guard/rules/list：user+project 两层；会话层不在此面） */
  guardRulesList(rootPath?: string): Promise<{ rules: GuardRuleEntry[] }> {
    return rpcClient.call(GUARD, 'guard/rules/list', { rootPath })
  },

  /** 撤销一条记住的授权（仅用户层；项目层在 .water/rules.toml 手维护） */
  guardRulesDelete(tool: string, pattern: string): Promise<{ ok: boolean }> {
    return rpcClient.call(GUARD, 'guard/rules/delete', { tool, pattern })
  },

  approvalDecide(approvalId: string, decision: ApprovalDecision) {
    return rpcClient.call(SESSION, 'session/approval/decide', { approvalId, decision })
  },
  approvalListPending(rootPath?: string) {
    return rpcClient.call(SESSION, 'session/approval/listPending', { rootPath })
  },
  // checkpoint
  checkpointList(sessionId: string): Promise<{ items: CheckpointInfo[] }> {
    return rpcClient.call(SESSION, 'session/checkpoint/list', { sessionId })
  },
  checkpointDiff(sessionId: string, checkpointId: string) {
    return rpcClient.call(SESSION, 'session/checkpoint/diff', { sessionId, checkpointId })
  },
  checkpointFileContent(sessionId: string, checkpointId: string, path: string): Promise<{ content: string }> {
    return rpcClient.call(SESSION, 'session/checkpoint/fileContent', { sessionId, checkpointId, path })
  },
  checkpointRestore(sessionId: string, checkpointId: string) {
    return rpcClient.call(SESSION, 'session/checkpoint/restore', { sessionId, checkpointId })
  },
  // context / config
  /** 上下文窗口状态（SP3 迁 #water-context；预算分段/压缩历史） */
  contextStatus(sessionId: string) {
    return rpcClient.call(CONTEXT, 'context/status', { sessionId })
  },
  /** Context 共享装配预设与注册段目录（只读能力面板） */
  contextCapabilities(): Promise<ContextCapabilities> {
    return rpcClient.call(CONTEXT, 'context/capabilities', {})
  },
  /** 手动重聚 presets + sections 两张贡献表（同步；任一供给失败后端回错且不清空现表） */
  contextRefreshRegistry(): Promise<ContextRegistryRefresh> {
    return rpcClient.call(CONTEXT, 'context/refreshRegistry', {})
  },
  configGet() {
    return rpcClient.call(AGENT, 'water/config/get', {})
  },
  configSet(p: any) {
    return rpcClient.call(AGENT, 'water/config/set', p)
  },
  // llm 域（密钥写直达 llm，不经 agent）
  listProviders() {
    return rpcClient.call(LLM, 'llm/listProviders', {})
  },
  listModels(providerId?: string) {
    return rpcClient.call(LLM, 'llm/listModels', { providerId })
  },
  credentialSet(providerId: string, apiKey: string) {
    return rpcClient.call(LLM, 'llm/credential/set', { providerId, apiKey })
  },
  // llm 配置域（P2 配置页）：provider CRUD + llm 全局配置 + 凭证删/测。
  // 凭证保持 write-only——不存在 credentialGet，前端任何路径不读回 apiKey。
  llmConfigGet(): Promise<WaterLlmConfig> {
    return rpcClient.call(LLM, 'llm/config/get', {})
  },
  llmConfigSet(p: Partial<WaterLlmConfig>): Promise<{ ok: boolean }> {
    return rpcClient.call(LLM, 'llm/config/set', p)
  },
  providerAdd(p: ProviderInput): Promise<{ ok: boolean }> {
    return rpcClient.call(LLM, 'llm/provider/add', p)
  },
  providerUpdate(p: ProviderInput): Promise<{ ok: boolean }> {
    return rpcClient.call(LLM, 'llm/provider/update', p)
  },
  providerRemove(id: string): Promise<{ ok: boolean }> {
    return rpcClient.call(LLM, 'llm/provider/remove', { id })
  },
  credentialDelete(providerId: string): Promise<{ ok: boolean }> {
    return rpcClient.call(LLM, 'llm/credential/delete', { providerId })
  },
  credentialTest(providerId: string): Promise<CredentialTestResult> {
    return rpcClient.call(LLM, 'llm/credential/test', { providerId })
  },
  modelsFetch(p: ModelFetchInput): Promise<{ models: string[]; suggestions?: ModelLimitSuggestion[] }> {
    return rpcClient.call(LLM, 'llm/models/fetch', p)
  },
  presetsList(): Promise<ProviderPreset[]> {
    return rpcClient.call(LLM, 'llm/presets/list', {})
  },
  // memory 域（#water-memory 记忆面板）：rootPath 为当前工作区根（useWater.rootPath 同源）
  memoryList(rootPath: string): Promise<{ entries: MemoryEntry[] }> {
    return rpcClient.call(MEMORY, 'memory/list', { rootPath })
  },
  /** 写入：命中同 type+title 覆写（updated=true），缺省新增 */
  memoryWrite(p: { rootPath: string; type: MemoryType; title: string; content: string }): Promise<MemoryWriteResult> {
    return rpcClient.call(MEMORY, 'memory/write', p)
  },
  /** 编辑：只改 title/content（type 不可改）；错 -32140（参数）/ -32142（不存在） */
  memoryUpdate(p: { rootPath: string; id: string; title?: string; content?: string }): Promise<{ ok: boolean; entry: MemoryEntry }> {
    return rpcClient.call(MEMORY, 'memory/update', p)
  },
  memoryDelete(p: { rootPath: string; id: string }): Promise<{ ok: boolean }> {
    return rpcClient.call(MEMORY, 'memory/delete', p)
  },
  // skills 域（#water-skills 技能目录面板）：status 管理面与项目解耦——rootPath
  // 可空（未打开项目时 project 层计空，user/contributed 照常供出）；
  // setDisabled 写面（按名禁用/恢复，落 #core-config——错 -32150 参数/ -32159 落盘失败）
  skillsStatus(rootPath?: string): Promise<SkillsStatus> {
    return rpcClient.call(SKILLS, 'skills/status', { rootPath })
  },
  /** 按需加载技能全文（skills/load 前端首消费：skill 详情页数据源）；
   *  返回 { content: 正文全文, source: 命中来源 }——禁用技能 → -32153、
   *  不存在 → -32151（rpcClient reject，调用方 catch 展示错误态） */
  skillsLoad(p: { rootPath?: string; name: string }): Promise<{ content: string; source: SkillSource }> {
    return rpcClient.call(SKILLS, 'skills/load', p)
  },
  skillsSetDisabled(p: { rootPath?: string; name: string; disabled: boolean }): Promise<{ name: string; disabled: boolean }> {
    return rpcClient.call(SKILLS, 'skills/setDisabled', p)
  },
  // agent 域（#water-agent 注册表面板，只读）：贡献定义聚合，无 rootPath 维度
  /** agent/list；rootPath 可选（工作会话模式：附加项目域 .water/agents 条目，id=project:<name>） */
  agentList(rootPath?: string): Promise<{ agents: AgentDefinition[] }> {
    return rpcClient.call(AGENT, 'agent/list', rootPath === undefined ? {} : { rootPath })
  },
  /**
   * 用户已对 outcomeUnknown 调用完成只读对账。agent 侧写 outcomeResolved trace；
   * 不把原工具结果改判为 success/failure。
   */
  resolveOutcome(sessionId: string, toolUseId: string): Promise<{ ok: boolean }> {
    return rpcClient.call(AGENT, 'agent/resolveOutcome', { sessionId, toolUseId })
  },
  /**
   * agent/taskStatus：后台子代理任务现状批量查询（重连对账——断连期间 taskDone 可能已丢、
   * 后端可能已重启）。best-effort：RPC 失败（旧后端 -32601 / 断连 / 账本读取失败）静默
   * 返回 null——调用方跳过本轮对账，**不得**把失败当 lost。
   */
  agentTaskStatus(taskIds: string[], sessionId: string): Promise<AgentTaskStatusResult | null> {
    return rpcClient.call(AGENT, 'agent/taskStatus', { taskIds, sessionId })
      .then((r: AgentTaskStatusResult | null | undefined) => (r && Array.isArray(r.tasks) ? r : null))
      .catch(() => null)
  },
  // tools 域（#water-tools 注册表面板）：治理面 status（实现条目全量——含被替代/被禁，
  // 贡献化第二批）；有效面 list（agent 消费口径，面板不再直用）；custom 组整组 upsert
  toolsStatus(): Promise<ToolsStatusResult> {
    return rpcClient.call(TOOLS, 'tools/status', {})
  },
  toolsList(sources?: string[]): Promise<ToolsListResult> {
    return rpcClient.call(TOOLS, 'tools/list', { sources })
  },
  /** 按实现条目开关（name@contributor；胜者被禁链上下一个顶上）；错 -32126（条目不存在/-32159 落盘失败） */
  toolsSetDisabled(p: { name: string; contributor: string; disabled: boolean }): Promise<{ name: string; contributor: string; disabled: boolean; registryVersion: number }> {
    return rpcClient.call(TOOLS, 'tools/setDisabled', p)
  },
  /** 自定义工具整组注册（upsert 语义）；校验错 -32126（名前缀/execution/白名单/risk/schema） */
  toolsRegisterCustom(tools: ToolDescriptor[]): Promise<{ registryVersion: number }> {
    return rpcClient.call(TOOLS, 'tools/register', { source: 'custom', tools })
  },
  /** 清空整组自定义工具 */
  toolsUnregisterCustom(): Promise<{ registryVersion: number }> {
    return rpcClient.call(TOOLS, 'tools/unregister', { source: 'custom' })
  },
}

// ── MCP server 管理（#water-mcp；SP5 后端就绪）──

export interface McpServerStatus {
  id: string
  state: 'starting' | 'running' | 'down' | string
  /** stdio | http（旧后端可能缺省） */
  transport?: 'stdio' | 'http' | string
  toolCount: number
  pid?: number | null
  lastError?: string | null
  /** 配置回显（headers 除外——明文不回传；旧后端/异常条目缺省） */
  config?: McpServerConfigEcho
}

export interface McpServerConfigEcho {
  command?: string | null
  args: string[]
  env: Record<string, string>
  cwd?: string | null
  url?: string | null
}

export interface McpServerInput {
  id: string
  /** stdio 传输：可执行命令（与 url 二选一） */
  command?: string
  args?: string[]
  env?: Record<string, string>
  cwd?: string
  /** http 传输：远程 MCP endpoint（与 command 二选一） */
  url?: string
  /** http 传输：附加请求头（如 Authorization: Bearer <key>） */
  headers?: Record<string, string>
}

// ── water-usecomputer（P2 live view 只读面）──
const USECOMPUTER = '#water-usecomputer'

export interface UsecomputerDisplay {
  index: number
  origin: { x: number; y: number }
  width: number
  height: number
  scale: number
  primary: boolean
}

export interface LiveFrame {
  display: number
  width: number
  height: number
  mediaType: string
  /** base64（无 data: 前缀） */
  image: string
}

export interface LastShotInfo {
  display: number
  width: number
  height: number
  path: string
}

export const usecomputerApi = {
  displays(): Promise<{ displays: UsecomputerDisplay[] }> {
    return rpcClient.call(USECOMPUTER, 'computer/displays', {})
  },
  /** 内存帧预览（不落盘；overlay=true 叠坐标网格，与模型所见一致） */
  liveFrame(p: { display?: number; maxWidth?: number; overlay?: boolean }): Promise<LiveFrame> {
    return rpcClient.call(USECOMPUTER, 'computer/liveFrame', p)
  },
  /** 会话最近截图引用（审批卡坐标映射：x/width 比例换算缩略图落点） */
  lastShot(sessionId: string): Promise<LastShotInfo> {
    return rpcClient.call(USECOMPUTER, 'computer/lastShot', { sessionId })
  },
  /** 截图文件受限读取（后端白名单：仅 usecomputer/mcp 截图缓存子树） */
  readShot(path: string): Promise<{ mediaType: string; data: string }> {
    return rpcClient.call(USECOMPUTER, 'computer/readShot', { path })
  },
}

// ── water-usemobile（P2 live view 只读面；形态对齐 usecomputer）──
const USEMOBILE = '#water-usemobile'

export interface MobileDevice {
  serial: string
  state: string
  model?: string
  product?: string
  width?: number
  height?: number
}

export interface MobileLiveFrame {
  serial: string
  width: number
  height: number
  mediaType: string
  /** base64（无 data: 前缀） */
  image: string
}

export interface MobileLastShot {
  serial: string
  width: number
  height: number
}

export const usemobileApi = {
  devices(): Promise<{ devices: MobileDevice[] }> {
    return rpcClient.call(USEMOBILE, 'mobile/devices', {})
  },
  /** 内存帧预览（不落盘；overlay=true 叠坐标网格，与模型所见一致） */
  liveFrame(p: { serial?: string; maxWidth?: number; overlay?: boolean }): Promise<MobileLiveFrame> {
    return rpcClient.call(USEMOBILE, 'mobile/liveFrame', p)
  },
  /** 会话最近截图引用（审批卡坐标映射：x/width 比例换算缩略图落点） */
  lastShot(sessionId: string): Promise<MobileLastShot> {
    return rpcClient.call(USEMOBILE, 'mobile/lastShot', { sessionId })
  },
  /** 截图文件受限读取（后端白名单：仅 usemobile/mcp 截图缓存子树） */
  readShot(path: string): Promise<{ mediaType: string; data: string }> {
    return rpcClient.call(USEMOBILE, 'mobile/readShot', { path })
  },
}

export const mcpApi = {
  serverList(): Promise<{ servers: McpServerStatus[] }> {
    return rpcClient.call(MCP, 'mcp/server/list', {})
  },
  /** add 即拉起注入；失败仅 warning（配置已保存） */
  serverAdd(p: McpServerInput): Promise<{ ok: boolean; tools: number; warning?: string }> {
    return rpcClient.call(MCP, 'mcp/server/add', p)
  },
  /** 编辑既有 server（id 须已存在）：整条目替换 + 先杀后拉；headers 留空=沿用已存（不回显故无法回填）；失败仅 warning（配置已保存） */
  serverUpdate(p: McpServerInput): Promise<{ ok: boolean; tools: number; warning?: string }> {
    return rpcClient.call(MCP, 'mcp/server/update', p)
  },
  serverRemove(id: string): Promise<{ ok: boolean }> {
    return rpcClient.call(MCP, 'mcp/server/remove', { id })
  },
  /** test = 拉起握手验证（down 状态的"启动"入口） */
  serverTest(id: string): Promise<{ ok: boolean; tools: number }> {
    return rpcClient.call(MCP, 'mcp/server/test', { id })
  },
  serverRestart(id: string): Promise<{ ok: boolean; tools: number }> {
    return rpcClient.call(MCP, 'mcp/server/restart', { id })
  },
}

// ── 通知订阅辅助（返回退订函数）──

export function onWaterNotification(method: string, handler: (params: any) => void): () => void {
  return rpcClient.onNotification(method, handler)
}
