// Water (#water-session / #water-llm) Mock
//
// 设计依据：未公开的设计文档 Task 9；
// B+ 统一时间线（2026-11-03）：内存权威 timeline + session/getTimeline +
// water/onItem*|onTurn* 通知为 TimelineEvent envelope（与 #water-session wire 同形）。
// 会话订阅（M3，2026-11-11 方案）：session/list|detail/subscribe 族 + session/onListEvent
// 摘要事件（upsert/remove/approvalChanged）+ session/taskIndex 从任务表派生 +
// water/onApprovalResolved——mock 模式 UI 全功能可跑；旧 workspace/watchSession 已删。
// 驱动完整 UI 闭环：turn 流式（text 三段式）→ write 工具卡 + 审批暂停 → decide 后续跑
// （工具完成带 checkpoint + "任务完成 ✅"）→ usage + turn 完成。
// 消息含「后台派发」→ 后台子代理演示（task background=true + subagentSpawned/Done/taskDone
// 新后端载荷 taskRef/task/parentId/subSessionId + agent/taskStatus 任务表——查无即 lost）。
// 通知经 rpcClient.dispatchNotification 派发（与真实后端通知同一派发路径），
// 动态 import rpcClient 避免与 client.ts 的循环依赖（同 mock/ai.ts 约定）。

import type { MockHandler } from './index'

let sessionCounter = 0
const sessions: any[] = []

// 本地队列镜像（turn/queue push；首 turn 完成后接力 shift 出队首）
const queuedTexts: string[] = []

// 最近一次 turn 上下文（decide 续跑通知用）
let lastSessionId = ''
let lastTurnId = ''
let pendingApprovalId = ''

// ── 内存权威时间线（B+）：sessionId → 按 eventSeq 有序的 TimelineEvent[] ──
const timelines = new Map<string, any[]>()
const highWaterBySession = new Map<string, number>()

function timelineOf(sid: string): any[] {
  let list = timelines.get(sid)
  if (!list) {
    list = []
    timelines.set(sid, list)
  }
  return list
}

/** 通知方法映射（对齐 water-session notify.rs：turn started/completed 独立方法名）。 */
function timelineMethod(kind: string, phase: string): string {
  if (kind === 'turn' && phase === 'started') return 'water/onTurnStarted'
  if (kind === 'turn' && phase === 'completed') return 'water/onTurnCompleted'
  if (phase === 'started') return 'water/onItemStarted'
  if (phase === 'delta') return 'water/onItemDelta'
  return 'water/onItemCompleted'
}

/**
 * 时间线条目登记（start/delta/complete 的 mock 合并入口）：
 * 分配 eventSeq（会话内单调）→ 存入内存 timeline → 按相位派发 envelope 通知。
 * revision 由调用方维护（同一 eventSeq 的多相位递增）。
 */
function tlRegister(sid: string, turnId: string | undefined, kind: string, payload: any, phase: 'started' | 'delta' | 'completed', revision: number): any {
  const event = {
    sessionId: sid,
    eventSeq: 0,
    ...(turnId != null ? { turnId } : {}),
    kind, phase, revision, payload, ts: Date.now(),
  }
  const list = timelineOf(sid)
  if (phase === 'started') {
    event.eventSeq = (highWaterBySession.get(sid) ?? 0) + 1
    highWaterBySession.set(sid, event.eventSeq)
    list.push(event)
  } else {
    // delta/completed：原位更新既有条目（mock 一次性登记场景较少；找不到则补一条）
    const existing = [...list].reverse().find((e) => e.kind === kind && e.turnId === turnId && e.phase === 'started')
    if (existing) {
      existing.phase = phase
      existing.revision = revision
      existing.payload = payload
      Object.assign(event, { eventSeq: existing.eventSeq })
    } else {
      event.eventSeq = (highWaterBySession.get(sid) ?? 0) + 1
      highWaterBySession.set(sid, event.eventSeq)
      list.push(event)
    }
  }
  dispatch(timelineMethod(kind, phase), { ...event })
  return event
}

// ── turn 状态登记表（14D 前置契约：water/turn/status 数据源）──
// turnId → 记录；callId → turnId 反查索引（请求携带式关联，与后端 State.turns 同构）
interface MockTurnRecord {
  sessionId: string
  callId?: string
  status: 'running' | 'completed' | 'cancelled' | 'failed'
  stopReason?: string
  usage?: any
}
const turnRecords = new Map<string, MockTurnRecord>()
const turnByCall = new Map<string, string>()
// busy 表（sessionId → turnId）：turn/status 仅 sessionId 查询的数据源（对齐后端 busy 派生语义）
const busyBySession = new Map<string, string>()

function turnRegister(sid: string, turnId: string, callId?: string): void {
  turnRecords.set(turnId, { sessionId: sid, callId, status: 'running' })
  if (callId) turnByCall.set(callId, turnId)
  busyBySession.set(sid, turnId)
  // 列表投影：busy 建立 + lastActiveAt 变化 → upsert（§6.2）
  const s = sessions.find((x) => x.sessionId === sid)
  if (s) s.lastActiveAt = Date.now() / 1000
  listUpsert(sid, 'turnStarted')
}

function turnFinish(turnId: string, status: MockTurnRecord['status'], stopReason: string, usage: any): void {
  const rec = turnRecords.get(turnId)
  if (rec && rec.status === 'running') {
    rec.status = status
    rec.stopReason = stopReason
    rec.usage = usage
    busyBySession.delete(rec.sessionId)
    listUpsert(rec.sessionId, 'turnEnd')
  }
}

// ── 会话订阅 mock（未公开的设计文档 §5/§6）：列表/详情集合 + onListEvent 投影 + 审批台账 ──
// 内存态（页面刷新即清）；列表投影 = sessions + execution（busy 派生，§5.4）；
// listSeq 进程内全局递增；epoch 固定（mock 不模拟 session 重启）。槽语义与
// water-session subscriptions.rs 对齐：更大替换 / 等同参数幂等 / 等同异参
// -32121 / 更小 -32120（message 内嵌 current=N）。
const MOCK_EPOCH = 'mock-epoch-1'
let mockListSeq = 0
/** viewKey → 订阅槽（mock 单客户端——key 不含 client） */
const mockListSubs = new Map<string, { subscriptionId: number; rootPath: string | undefined }>()
/** 详情集合槽（单客户端唯一；整体替换，空=清空） */
let mockDetailSub: { subscriptionId: number; sessionIds: Set<string> } | null = null
/** guard pending 台账镜像（list/approvals 快照数据源；条目原形透传） */
const mockPendingApprovals: any[] = []

/** 三态过滤（§5.3）：缺省=全部；''=仅无目录；非空=精确匹配 */
function rootFilterMatches(filter: string | undefined, root: string): boolean {
  if (filter === undefined) return true
  if (filter === '') return root === ''
  return root === filter
}

/** SessionSummary 投影（§5.4）：meta 全字段 + execution（busy 派生） */
function sessionSummaryOf(s: any): any {
  const busy = busyBySession.get(s.sessionId)
  return {
    ...s,
    execution: busy
      ? { status: 'running', turnId: busy }
      : { status: 'idle' },
  }
}

/** 摘要 upsert（§6.2）：listSeq+=1 → 各匹配槽发 session/onListEvent（完整摘要） */
function listUpsert(sid: string, reason: string): void {
  const s = sessions.find((x) => x.sessionId === sid)
  if (!s) return
  mockListSeq += 1
  for (const [viewKey, sub] of mockListSubs) {
    if (!rootFilterMatches(sub.rootPath, s.rootPath)) continue
    dispatch('session/onListEvent', {
      viewKey, subscriptionId: sub.subscriptionId, epoch: MOCK_EPOCH,
      listSeq: mockListSeq, kind: 'upsert', reason, sessionId: sid,
      session: sessionSummaryOf(s),
    })
  }
}

function listRemove(sid: string, reason: string): void {
  const s = sessions.find((x) => x.sessionId === sid)
  mockListSeq += 1
  for (const [viewKey, sub] of mockListSubs) {
    if (s && !rootFilterMatches(sub.rootPath, s.rootPath)) continue
    dispatch('session/onListEvent', {
      viewKey, subscriptionId: sub.subscriptionId, epoch: MOCK_EPOCH,
      listSeq: mockListSeq, kind: 'remove', reason, sessionId: sid,
    })
  }
  // 详情集合清理（§5.2：删除会话先入队 deleted 语义，再从集合移除）
  if (mockDetailSub?.sessionIds.delete(sid) && mockDetailSub.sessionIds.size === 0) mockDetailSub = null
  for (let i = mockPendingApprovals.length - 1; i >= 0; i--) {
    if (mockPendingApprovals[i].sessionId === sid) mockPendingApprovals.splice(i, 1)
  }
}

/** 审批翻转（§6.1）：approvalChanged 只传 pending 翻转，不传审批全文 */
function listApprovalChanged(sid: string, approvalId: string, pending: boolean, reason: string): void {
  const s = sessions.find((x) => x.sessionId === sid)
  mockListSeq += 1
  for (const [viewKey, sub] of mockListSubs) {
    if (s && !rootFilterMatches(sub.rootPath, s.rootPath)) continue
    dispatch('session/onListEvent', {
      viewKey, subscriptionId: sub.subscriptionId, epoch: MOCK_EPOCH,
      listSeq: mockListSeq, kind: 'approvalChanged', reason, sessionId: sid,
      approvalId, pending,
    })
  }
}

// ── 任务清单 mock（TodoBar / TaskTimeline 数据源；仅会话首轮 turn 注入）──
// mockTodoItems(doneCount)：固定三步任务，前 doneCount 项 completed，其余依次 in_progress/pending
const todosPushed = new Set<string>()
function mockTodoItems(doneCount: number): Array<{ content: string; status: string; priority: string }> {
  const contents = ['分析根因', '实现修复', '验证回归']
  return contents.map((content, i) => ({
    content,
    status: i < doneCount ? 'completed' : i === doneCount ? 'in_progress' : 'pending',
    priority: 'medium',
  }))
}

// ── 后台子代理任务表（#water-agent background_tasks 镜像：agent/taskStatus 数据源）──
// 内存表：页面刷新即清空，同真实后端「进程重启即失效」——查无即 lost
interface MockBgTask {
  sessionId: string
  kind: string
  task: string
  status: 'running' | 'done' | 'failed'
  subSessionId: string
  /** 执行链 callId（taskRef 精确关联；session/taskIndex 供出） */
  callId?: string
  result?: string
  stopReason?: string
}
const mockBgTasks = new Map<string, MockBgTask>()
let bgTaskCounter = 0
/** 演示子代理时长：看板「⏳执行中」逐秒走表可见 */
const MOCK_SUBAGENT_MS = 6000

/**
 * 后台派发演示 turn（用户消息含「后台派发」触发）：task 工具卡（background=true）→
 * subagentSpawned（新后端载荷：taskRef{callId,taskId} + task 全文 + parentId）→ 卡片完成
 * （summary 携 bg-* id）→ turn 结束；子代理 MOCK_SUBAGENT_MS 后 subagentDone（parentId +
 * taskRef + outcome）+ taskDone（subSessionId + stopReason）。spawn 先于卡片完成到达——
 * 前端 callId（wa-<父会话>-<toolUseId>）精确关联路径可测；任务表供 agent/taskStatus 对账。
 */
function mockBackgroundDispatchTurn(sid: string, turnId: string, text: string): void {
  bgTaskCounter += 1
  const n = bgTaskCounter
  const taskId = `bg-${n.toString(16).padStart(8, '0')}`
  const toolUseId = `tu-task-${n}`
  const taskRef = { callId: `wa-${sid}-${toolUseId}`, taskId }
  const kind = 'explore'
  const task = text.trim()
  const subSid = `mock-sub${n}`
  const subTurnId = `t-sub-${n}`
  const args = { type: kind, task, background: true }
  setTimeout(() => {
    tlRegister(sid, turnId, 'user', { status: 'completed', content: { text } }, 'completed', 0)
    tlRegister(sid, turnId, 'turn', { source: 'user' }, 'started', 0)
    tlRegister(sid, turnId, 'text', { status: 'completed', content: { text: '好的，派发后台子代理执行，我可以继续其他工作。' } }, 'completed', 0)
    tlRegister(sid, turnId, 'toolCall', { status: 'streaming', content: { toolUseId, tool: 'task', args, risk: 'a' } }, 'started', 0)
  }, 50)
  setTimeout(() => {
    // task_exec spawn_background：登记任务表 → 子会话（is_subagent + parent 边）→ subagentSpawned
    mockBgTasks.set(taskId, { sessionId: sid, kind, task, status: 'running', subSessionId: subSid, callId: taskRef.callId })
    const now = Date.now() / 1000
    sessions.unshift({
      sessionId: subSid, rootPath: sessions.find((x) => x.sessionId === sid)?.rootPath ?? 'D:\\mock',
      title: `${kind}: ${Array.from(task).slice(0, 40).join('')}`, posture: 'agent', model: 'mock/mock-model',
      agentTarget: `water-agent:${kind}`, createdAt: now, lastActiveAt: now, state: 'active',
      isSubagent: true, parentId: sid,
    })
    listUpsert(subSid, 'created') // 子会话入列（列表订阅者实时可见）
    tlRegister(subSid, subTurnId, 'user', { status: 'completed', content: { text: `# 任务\n${task}` } }, 'completed', 0)
    dispatch('water/onSessionEvent', {
      sessionId: subSid, kind: 'subagentSpawned', parentId: sid, subagentKind: kind, taskRef, task,
    })
    // 工具调用立即返回（summary 携 bg-* id）→ turn 结束，子代理继续在后台跑
    tlRegister(sid, turnId, 'toolCall', {
      status: 'completed',
      content: {
        toolUseId, tool: 'task', args, risk: 'a',
        result: { isOk: true, summary: `后台派发 ${kind} ${taskId}`, truncated: false },
      },
    }, 'completed', 1)
    tlRegister(sid, turnId, 'text', { status: 'completed', content: { text: `已后台派发（${taskId}），完成后看板与任务卡实时更新。` } }, 'completed', 0)
    tlRegister(sid, turnId, 'usage', { status: 'completed', content: { inputTokens: 80, outputTokens: 30 } }, 'completed', 0)
    tlRegister(sid, turnId, 'turn', { status: 'completed', stopReason: 'end_turn', usage: { inputTokens: 80, outputTokens: 30 } }, 'completed', 1)
    turnFinish(turnId, 'completed', 'end_turn', { inputTokens: 80, outputTokens: 30 })
  }, 250)
  setTimeout(() => {
    const rec = mockBgTasks.get(taskId)
    if (!rec || rec.status !== 'running') return
    const result = `扫描完成：${task}（mock 报告）`
    tlRegister(subSid, subTurnId, 'text', { status: 'completed', content: { text: result } }, 'completed', 0)
    Object.assign(rec, { status: 'done', result, stopReason: 'end_turn' })
    dispatch('water/onSessionEvent', {
      sessionId: subSid, kind: 'subagentDone', parentId: sid, stopReason: 'end_turn', outcome: 'done', taskRef,
    })
    dispatch('water/onSessionEvent', {
      sessionId: sid, kind: 'taskDone', taskId, subagentKind: kind, outcome: 'done',
      subSessionId: subSid, stopReason: 'end_turn',
    })
  }, 250 + MOCK_SUBAGENT_MS)
}

// ── P2 LLM 配置页 mock 状态（模块级可变，listProviders / config 读写均走这里）──
// 首条自带 models + configured:true → llm/credential/test 走成功路径；
// provider/add 新增的记录初始 configured:false → 测凭证返回 error 形状（UI 错误态可达）。
// zhipu 条（water-detail-p2）：命中预设目录（mockProviderPresets 同 id）→ 详情页
// preset 徽标+只读演示；携带 modelLimits 全量（含 vision 能力位，D2）与多模型表。
const mockProviders: any[] = [
  {
    id: 'mock', protocol: 'openai', baseUrl: 'http://127.0.0.1:9700', displayName: 'mock',
    configured: true, defaultModel: 'mock-model', models: ['mock-model'],
  },
  {
    id: 'zhipu', protocol: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    displayName: 'zhipu', configured: false, defaultModel: 'glm-4.6',
    models: ['glm-4.6', 'glm-4.5v'],
    modelLimits: {
      'glm-4.6': { contextWindow: 200000, maxOutputTokens: 128000 },
      'glm-4.5v': { contextWindow: 128000, maxOutputTokens: 8192, vision: true },
    },
  },
]

/** 供应商预设目录种子（详情页来源徽标判定 + 新建态下拉演示；镜像后端 llm/presets
 *  section 两形态模型条目：纯 id 串 / 对象携限额建议值） */
const mockProviderPresets: any[] = [
  {
    id: 'zhipu', label: '智谱 AI', protocol: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-4.6', { id: 'glm-4.5v', contextWindow: 128000, vision: true }],
    keyUrl: 'https://open.bigmodel.cn/', authStyle: null,
  },
  {
    id: 'deepseek', label: 'DeepSeek', protocol: 'openai',
    baseUrl: 'https://api.deepseek.com',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    keyUrl: 'https://platform.deepseek.com/', authStyle: null,
  },
]
let mockLlmConfig = { auxiliaryModel: null as string | null, timeouts: { firstByteMs: 60000, idleMs: 120000 } }
// agent 域配置（data/water/agent-config.json 镜像）：初始五件全局参数默认值
// （contextWindow 200000 / preset code / promptCache auto / subagentModel 空=继承 / defaultModel 空）
let mockAgentConfig: any = {
  contextWindow: 200000,
  preset: 'code',
  promptCache: 'auto',
  subagentModel: '',
  defaultModel: '',
}

// ── 记忆面板 mock 状态（#water-memory memory/*；四类各一条 + 一条被更新过）──
// 错误路径契约（与后端 wire 对齐）：update/delete 目标不存在 → -32142；参数非法 → -32140。
// handler 保持同步返回（同 llm 域 ★ 注释：mockCall 的 error 形状 reject 检查只作用于同步返回值）。
const HOUR = 3600
const now = Date.now() / 1000
let memorySeq = 0
const nextMemoryId = () => `mem-${++memorySeq}`
/** skills/setDisabled 内存态（debug-trace 初始已禁用——演示面板禁用态路径） */
const mockDisabledSkills = new Set<string>(['debug-trace'])

/** skills/load 全文种子（按名查表；同名多来源时优先链 project > user >
 *  contributed 取胜者版本——code-review 命中 user 版，contributed 版被遮蔽不可加载，
 *  与后端 load_skill 链解析语义一致） */
const mockSkillBodies: Array<{ name: string; source: string; content: string }> = [
  {
    name: 'water-port', source: 'project',
    content: '# water-port\n\nmelon 仓库端口约定速查。\n\n- 前端 dev server：5173\n- 后端 WS：9001\n- 后端 HTTP：9100\n\n多 worktree 并行调试需错开端口：vite 会自动换端口，后端 --ws 需手动指定。冲突时先查占用进程再换端口。\n',
  },
  {
    name: 'commit-style', source: 'user',
    content: '# commit-style\n\n提交信息风格约定。\n\n- 前缀：feat / fix / docs / test / refactor\n- 标题：中文摘要一行，不超过 50 字\n- 正文：说明动机与影响面，不写实现流水账\n- 示例：`feat(water): 技能详情页进 main 区`\n',
  },
  {
    name: 'code-review', source: 'user',
    content: '# code-review（用户版）\n\n代码审查清单：\n\n1. 变更是否聚焦（单一职责）\n2. 错误路径是否覆盖（失败分支有处理）\n3. 并发与资源释放（锁/句柄/定时器）\n4. 协议两侧是否同步修改（前后端契约）\n',
  },
  {
    name: 'debug-trace', source: 'contributed',
    content: '# debug-trace（贡献版）\n\n问题定位流程：先复现 → 缩小范围 → 读日志与时间线 → 假设验证；禁止盲改重试。\n',
  },
]
const mockMemories: any[] = [
  {
    id: nextMemoryId(), memoryType: 'user', title: '回复用中文',
    content: '用户偏好用中文交流，代码注释也用中文。',
    createdAt: now - 72 * HOUR, updatedAt: now - 72 * HOUR,
  },
  {
    id: nextMemoryId(), memoryType: 'feedback',
    title: '不要主动重构无关代码',
    content: '用户反馈：修 bug 时只改必要的行，不顺手重构周围代码，减少 review 噪音。',
    createdAt: now - 48 * HOUR, updatedAt: now - 48 * HOUR,
  },
  {
    id: nextMemoryId(), memoryType: 'project', title: 'melon 前端端口约定',
    content: '开发端口：前端 5173、后端 WS 9001、HTTP 9100。多 worktree 并行需错开。',
    createdAt: now - 24 * HOUR, updatedAt: now - 2 * HOUR, // 被更新过（updatedAt > createdAt）
  },
  {
    id: nextMemoryId(), memoryType: 'reference', title: '协议分帧规范位置',
    content: '未公开的设计文档；帧格式以后端 melon-protocol crate 为准。',
    createdAt: now - 6 * HOUR, updatedAt: now - 6 * HOUR,
  },
]

// ── 工具注册表 mock 状态（#water-tools tools/*；自定义组可整组替换/清空）──
// 错误路径契约（与后端 wire 对齐）：register/unregister 校验失败 → -32126。
// builtin/注入组静态只读；custom 组 mock 可变（register 整组替换 / unregister 清空）。

/** 自定义工具 target 白名单（与后端 -32126 校验同款：透传执行 13 个插件） */
const MOCK_TARGET_WHITELIST = [
  '#water-guard', '#water-agent', '#core-fs', '#core-terminal', '#core-search',
  '#core-git', '#core-workspace', '#core-mq', '#water-memory', '#water-skills',
  '#water-mcp', '#core-info', '#water-context',
]

let registryVersion = 2

/** 第三方静态贡献演示（贡献化第二批）：#plugin-fast 替代 builtin grep——
 *  非第一方 risk 钳 c（声明演示为装载钳制后的值）；链序第三方在前、builtin 链底 */
const mockPluginImpls: any[] = [
  {
    name: 'grep', version: '0.1.0', source: 'plugin:plugin-fast', contributor: '#plugin-fast',
    description: 'ripgrep 加速版检索（第三方插件贡献，替代内置 grep；非第一方 risk 声明钳 c）',
    parametersSchema: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' } }, required: ['pattern'] },
    risk: { level: 'c', refineable: false },
  },
]

/** 按实现条目开关状态（name@contributor；tools/setDisabled 可变——初始空=全生效） */
const mockDisabledImpls = new Set<string>()

/** 静态实现链解析（mock 口径）：同名多实现（第三方在前、builtin 链底）取未被禁的链首 */
function mockWinnerOf(name: string): any | null {
  const chain = [
    ...mockPluginImpls.filter((t) => t.name === name),
    ...mockBuiltinTools.filter((t) => t.source === 'builtin' && t.name === name),
  ]
  return chain.find((t) => !mockDisabledImpls.has(`${t.name}@${t.contributor ?? '#water-tools'}`)) ?? null
}

/** tools/status 治理面全量投影：静态实现条目（含被替代/被禁）+ 动态注入随附 */
function mockToolImpls(): any[] {
  const impls: any[] = []
  const statics = [
    ...mockBuiltinTools.filter((t) => t.source === 'builtin').map((t) => ({ ...t, contributor: '#water-tools' })),
    ...mockPluginImpls,
  ]
  const names = [...new Set(statics.map((t) => t.name))]
  for (const name of names) {
    const chain = [
      ...statics.filter((t) => t.source.startsWith('plugin:') && t.name === name),
      ...statics.filter((t) => t.source === 'builtin' && t.name === name),
    ]
    const winner = mockWinnerOf(name)
    for (const t of chain) {
      const disabled = mockDisabledImpls.has(`${t.name}@${t.contributor}`)
      // 同名链内 source 唯一标识实现（一贡献者一名）——展开副本与原始对象身份不同，按 source 判定
      const effective = !disabled && winner?.source === t.source
      impls.push({
        ...t,
        effective,
        ...(effective || !winner ? {} : { shadowedBy: winner.source }),
        disabled,
        isStatic: true,
      })
    }
  }
  for (const t of [...mockBuiltinTools.filter((t) => t.source !== 'builtin'), ...mockCustomTools]) {
    impls.push({ ...t, contributor: t.source, effective: true, disabled: false, isStatic: false })
  }
  return impls
}

/** builtin + 各来源注入的静态种子（面板只读，不归面板管理） */
const mockBuiltinTools: any[] = [
  {
    name: 'read', version: '0.1.0', source: 'builtin',
    description: '读取文件内容（支持 offset/limit 分页与全文两种形态，超大文件自动截断）',
    parametersSchema: { type: 'object', properties: { path: { type: 'string' }, offset: { type: 'number' }, limit: { type: 'number' } }, required: ['path'] },
    risk: { level: 'a', refineable: false },
  },
  {
    name: 'glob', version: '0.1.0', source: 'builtin',
    description: '按 glob 模式列出匹配文件（查询类，免审批）',
    parametersSchema: { type: 'object', properties: { pattern: { type: 'string' } }, required: ['pattern'] },
    risk: { level: 'a', refineable: false },
  },
  {
    name: 'grep', version: '0.1.0', source: 'builtin',
    description: '按内容正则检索文件（返回命中文件与行号，查询类免审批）',
    parametersSchema: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' } }, required: ['pattern'] },
    risk: { level: 'a', refineable: false },
  },
  {
    name: 'git', version: '0.1.0', source: 'builtin',
    description: 'git 查询工具（白名单子命令 status/diffText/branch，只读免审批）',
    parametersSchema: { type: 'object', properties: { subcommand: { type: 'string', enum: ['status', 'diffText', 'branch'] } }, required: ['subcommand'] },
    risk: { level: 'a', refineable: false },
  },
  {
    name: 'write', version: '0.1.0', source: 'builtin',
    description: '写文件（整文件覆写；b 级写操作，会话级策略审批）',
    parametersSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
    risk: { level: 'b', refineable: true },
  },
  {
    name: 'edit', version: '0.1.0', source: 'builtin',
    description: '编辑文件（oldText/newText 精确替换；b 级写操作，会话级策略审批）',
    parametersSchema: { type: 'object', properties: { path: { type: 'string' }, oldText: { type: 'string' }, newText: { type: 'string' } }, required: ['path', 'oldText', 'newText'] },
    risk: { level: 'b', refineable: true },
  },
  {
    name: 'bash', version: '0.1.0', source: 'builtin',
    description: 'PTY 命令执行（owner=#water-tools，onData/onExit 流式回投；b 级）',
    parametersSchema: { type: 'object', properties: { command: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['command'] },
    risk: { level: 'b', refineable: true },
  },
  {
    name: 'web_fetch', version: '1.0.0', source: 'builtin',
    description: '抓取网页/接口转纯文本（HTML 剥标签；30KB 截断；egress 白名单联动）',
    parametersSchema: { type: 'object', properties: { url: { type: 'string', description: '目标 URL（http/https）' } }, required: ['url'] },
    risk: { level: 'b', refineable: true },
  },
  {
    name: 'task', version: '1.1.0', source: 'agent',
    description: '派发子代理任务（同步阻塞或 background=true 后台派发——立即返回 taskId，task_output 查询）',
    parametersSchema: { type: 'object', properties: { type: { type: 'string' }, task: { type: 'string' }, background: { type: 'boolean', description: '后台派发（缺省 false 同步）' } }, required: ['type', 'task'] },
    risk: { level: 'b', refineable: false },
  },
  {
    name: 'task_output', version: '1.0.0', source: 'agent',
    description: '查询后台子代理任务状态与产出（running/done/failed）',
    parametersSchema: { type: 'object', properties: { taskId: { type: 'string', description: '后台派发返回的任务 id（bg-*）' } }, required: ['taskId'] },
    risk: { level: 'a', refineable: false },
  },
  {
    name: 'todo_write', version: '1.0.0', source: 'agent',
    description: '维护本会话任务清单（全量覆写；UI 显示进度）',
    parametersSchema: { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { content: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] }, priority: { type: 'string', enum: ['high', 'medium', 'low'] } }, required: ['content'] } } }, required: ['items'] },
    risk: { level: 'a', refineable: false },
  },
  {
    name: 'todo_read', version: '1.0.0', source: 'agent',
    description: '读取本会话当前任务清单',
    parametersSchema: { type: 'object', properties: {} },
    risk: { level: 'a', refineable: false },
  },
  {
    name: 'skill_use', version: '0.1.0', source: 'skill',
    description: '按名加载并执行技能（skills 注入；catalog 之外的技能不可见）',
    parametersSchema: { type: 'object', properties: { skill: { type: 'string' } }, required: ['skill'] },
    risk: { level: 'a', refineable: false },
  },
  {
    name: 'memory_save', version: '0.1.0', source: 'memory',
    description: '写入长期记忆条目（memory 注入；命中同 type+title 覆写）',
    parametersSchema: { type: 'object', properties: { type: { type: 'string' }, title: { type: 'string' }, content: { type: 'string' } }, required: ['type', 'title', 'content'] },
    risk: { level: 'b', refineable: false },
  },
  {
    name: 'mcp_fetch', version: '0.1.0', source: 'mcp:mock-fetch',
    description: '抓取 URL 转 markdown（mock-fetch server 注入，随 server 生命周期）',
    parametersSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    risk: { level: 'a', refineable: false },
  },
]

/** custom 组可变状态（register 整组替换 / unregister 清空；种子 2 条不同 execution 绑定） */
let mockCustomTools: any[] = [
  {
    name: 'custom_git_branch_create', version: '0.1.0', source: 'custom',
    description: '创建 git 分支（透传 #core-git git/branch；args 平铺为 RPC params）',
    parametersSchema: { type: 'object', properties: { rootPath: { type: 'string' }, name: { type: 'string' } }, required: ['rootPath', 'name'] },
    risk: { level: 'c', refineable: false },
    execution: { target: '#core-git', method: 'git/branch' },
  },
  {
    name: 'custom_read_outline', version: '0.1.0', source: 'custom',
    description: '读取文件并输出大纲（透传 #core-fs fs/readFile，前端不做二次加工）',
    parametersSchema: { type: 'object', properties: { rootPath: { type: 'string' }, path: { type: 'string' } }, required: ['rootPath', 'path'] },
    risk: { level: 'c', refineable: false },
    execution: { target: '#core-fs', method: 'fs/readFile' },
  },
]

/**
 * 派发通知（动态 import 避免循环依赖）。导入 promise 记忆化：同批多条通知挂在同一 promise 上，
 * 派发序 = 调用序；且规避 vitest 下同一 vi.mock 模块并发 import() 仅首个 settle 的怪癖
 * （mock 通知路径可单测）。导入失败清空记忆，下次重试。
 */
let clientModule: Promise<typeof import('@/api/client')> | null = null
function dispatch(method: string, payload: object): void {
  if (!clientModule) {
    clientModule = import('@/api/client')
    clientModule.catch(() => { clientModule = null })
  }
  clientModule
    .then(({ rpcClient }) => {
      rpcClient.dispatchNotification(method, payload)
    })
    .catch((e) => console.error('[Mock water] dispatch failed:', e))
}

/** queued 接力：turn 完成 400ms 后队首自动作为下一 turn（快速文本完成） */
function scheduleQueuedRelay(sid: string): void {
  setTimeout(() => {
    const next = queuedTexts.shift()
    if (!next) return
    const relayTurnId = `tq-${Date.now()}`
    turnRegister(sid, relayTurnId)
    // relay 语义（对齐后端 session/relay）：user 条目 + turn started(source=queued)
    tlRegister(sid, relayTurnId, 'user', { status: 'completed', content: { text: next } }, 'completed', 0)
    tlRegister(sid, relayTurnId, 'turn', { source: 'queued' }, 'started', 0)
    setTimeout(() => {
      tlRegister(sid, relayTurnId, 'text', { status: 'completed', content: { text: `排队任务完成：${next}` } }, 'completed', 1)
      tlRegister(sid, relayTurnId, 'usage', { status: 'completed', content: { inputTokens: 50, outputTokens: 20 } }, 'completed', 0)
      tlRegister(sid, relayTurnId, 'turn', { status: 'completed', stopReason: 'end_turn', completedAt: Date.now(), usage: { inputTokens: 50, outputTokens: 20 } }, 'completed', 1)
      turnFinish(relayTurnId, 'completed', 'end_turn', { inputTokens: 50, outputTokens: 20 })
      // 队列仍非空则继续接力
      scheduleQueuedRelay(sid)
    }, 300)
  }, 400)
}

/** guard 授权规则 mock 种子（有状态——delete 真删，审批即授权撤销面用） */
const mockGuardRules: Array<{ layer: 'user' | 'project'; rule: { tool: string; pattern: string; decision: string; justification?: string } }> = [
  { layer: 'user', rule: { tool: 'mcp_zhipu_web_search', pattern: '', decision: 'allow', justification: '总是允许（from #client-e2e）' } },
  { layer: 'user', rule: { tool: 'bash', pattern: 'cargo *', decision: 'allow', justification: '总是允许（from #client-e2e）' } },
  { layer: 'project', rule: { tool: 'write', pattern: 'src/', decision: 'allow' } },
]

/** MCP server mock 状态（#water-mcp mcp/server/*；mcp-detail 详情/编辑数据源）：
 *  与后端 wire 契约一致——list 条目附 config 回显（command/args/env/cwd/url）
 *  但 headers 明文不回显（存 headers 私有字段，list 时剥除）；update 留空=沿用。 */
const mockMcpServers: Array<Record<string, any>> = [
  {
    id: 'mock-fetch', state: 'running', transport: 'stdio', toolCount: 2, pid: 4242, lastError: null,
    headers: {},
    config: { command: 'npx', args: ['-y', 'mock-mcp-fetch'], env: {}, cwd: null, url: null },
  },
  {
    id: 'web-search', state: 'down', transport: 'http', toolCount: 0, pid: null, lastError: null,
    headers: { Authorization: 'Bearer mock-sk' },
    config: { command: null, args: [], env: {}, cwd: null, url: 'https://open.bigmodel.cn/api/mcp/web_search_prime/mcp' },
  },
]

export const waterMockHandlers: Record<string, MockHandler> = {
  // ── usecomputer live view（#water-usecomputer，P2 面板 mock 冒烟最小面）──
  // 2x2 红 PNG（透明无关）：足以让 <img> 渲染出可见色块
  'computer/displays': async () => ({
    displays: [
      { index: 0, origin: { x: 0, y: 0 }, width: 1366, height: 768, scale: 1, primary: true },
      { index: 1, origin: { x: -120, y: -1080 }, width: 1920, height: 1080, scale: 1, primary: false },
    ],
  }),
  'computer/liveFrame': async () => ({
    display: 0, width: 2, height: 2, mediaType: 'image/png',
    image: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAACZgbYnAAAAFElEQVR4nQNI+M/+HwMYY0DVAwMDAwBAAF0CBsOt6KAAAAAASUVORK5CYII=',
  }),
  'computer/lastShot': async () => ({ display: 0, width: 1366, height: 768, path: 'mock://shot.jpg' }),
  'computer/readShot': async () => ({ mediaType: 'image/png',
    data: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAACZgbYnAAAAFElEQVR4nQNI+M/+HwMYY0DVAwMDAwBAAF0CBsOt6KAAAAAASUVORK5CYII=' }),

  // ── MCP server 管理（#water-mcp；mcp-detail 详情/编辑路径有状态 mock）──

  'mcp/server/list': () => ({
    servers: mockMcpServers.map(({ headers, ...echo }) => echo), // headers 明文不回传
  }),

  'mcp/server/add': (params: any) => {
    mockMcpServers.push({
      id: params?.id ?? 'mock-new', state: 'running',
      transport: params?.url ? 'http' : 'stdio', toolCount: 1, pid: null, lastError: null,
      headers: params?.headers ?? {},
      config: {
        command: params?.command ?? null, args: params?.args ?? [], env: params?.env ?? {},
        cwd: params?.cwd ?? null, url: params?.url ?? null,
      },
    })
    return { ok: true, tools: 1 }
  },

  // 编辑保存路径（镜像后端 update 语义）：按 id 整条目替换 + 置 running；
  // headers 留空=沿用已存（不回显故无法回填）；不存在 → -32161（同步 error 形状，
  // mockCall 对同步返回值做 reject 检查——同 memory 域约定）
  'mcp/server/update': (params: any) => {
    const idx = mockMcpServers.findIndex((s) => s.id === params?.id)
    if (idx < 0) {
      return { error: { code: -32161, message: `server not found: ${params?.id}` } }
    }
    const prev = mockMcpServers[idx]
    const headers = params?.headers && Object.keys(params.headers).length > 0 ? params.headers : prev.headers
    mockMcpServers[idx] = {
      ...prev,
      state: 'running',
      transport: params?.url ? 'http' : 'stdio',
      toolCount: 1,
      lastError: null,
      headers,
      config: {
        command: params?.command ?? null, args: params?.args ?? [], env: params?.env ?? {},
        cwd: params?.cwd ?? null, url: params?.url ?? null,
      },
    }
    return { ok: true, tools: 1 }
  },

  'mcp/server/remove': (params: any) => {
    const i = mockMcpServers.findIndex((s) => s.id === params?.id)
    if (i >= 0) mockMcpServers.splice(i, 1)
    return { ok: true }
  },

  'mcp/server/test': () => ({ ok: true, tools: 2 }),

  'mcp/server/restart': () => ({ ok: true, tools: 2 }),

  // ── 会话订阅（未公开的设计文档 §5/§6；#water-session）——同步 handler：槽违例以 { error }
  //    形状返回经 mockCall reject（-32120/-32121 message 内嵌 current=N）──

  'session/list/subscribe': (params: any) => {
    const viewKey = typeof params?.viewKey === 'string' && params.viewKey ? params.viewKey : ''
    const id = Number(params?.subscriptionId)
    if (!viewKey || !Number.isFinite(id) || id < 1 || id > Number.MAX_SAFE_INTEGER) {
      return { error: { code: -32114, message: 'invalid list subscribe params' } }
    }
    // rootPath 三态：缺省=全部；''=仅无目录；非空=该 root（槽内定格）
    const rootPath = Object.prototype.hasOwnProperty.call(params ?? {}, 'rootPath')
      ? (typeof params.rootPath === 'string' ? params.rootPath : undefined)
      : undefined
    const prev = mockListSubs.get(viewKey)
    if (prev) {
      if (id < prev.subscriptionId) {
        return { error: { code: -32120, message: `stale subscription: current=${prev.subscriptionId}` } }
      }
      if (id === prev.subscriptionId && prev.rootPath !== rootPath) {
        return { error: { code: -32121, message: `subscription id conflict: current=${prev.subscriptionId}` } }
      }
    }
    mockListSubs.set(viewKey, { subscriptionId: id, rootPath })
    return { viewKey, subscriptionId: id, epoch: MOCK_EPOCH }
  },

  'session/list/snapshot': (params: any) => {
    const slot = mockListSubs.get(params?.viewKey)
    const current = slot?.subscriptionId ?? 0
    if (!slot || Number(params?.subscriptionId) !== current) {
      return { error: { code: -32120, message: `stale subscription: current=${current}` } }
    }
    const list = sessions
      .filter((s) => rootFilterMatches(slot.rootPath, s.rootPath))
      .map((s) => sessionSummaryOf({ ...s }))
    return { viewKey: params.viewKey, subscriptionId: current, epoch: MOCK_EPOCH, snapshotSeq: mockListSeq, sessions: list }
  },

  'session/list/unsubscribe': (params: any) => {
    const slot = mockListSubs.get(params?.viewKey)
    if (slot && Number(params?.subscriptionId) >= slot.subscriptionId) mockListSubs.delete(params.viewKey)
    return { ok: true } // 重复/迟到退订幂等
  },

  'session/list/approvals': (params: any) => {
    const slot = mockListSubs.get(params?.viewKey)
    const current = slot?.subscriptionId ?? 0
    if (!slot || Number(params?.subscriptionId) !== current) {
      return { error: { code: -32120, message: `stale subscription: current=${current}` } }
    }
    // 条目原形透传 + 按槽 root 三态过滤（审批归属 = 所属会话 root，§5.3）
    const pending = mockPendingApprovals.filter((it) => {
      const s = sessions.find((x) => x.sessionId === it.sessionId)
      const root = s?.rootPath ?? ''
      return rootFilterMatches(slot.rootPath, root)
    })
    return { pending: pending.map((it) => ({ ...it })) }
  },

  'session/detail/subscribe': (params: any) => {
    const id = Number(params?.subscriptionId)
    const ids: string[] = Array.isArray(params?.sessionIds) ? params.sessionIds : []
    if (!Number.isFinite(id) || id < 1 || id > Number.MAX_SAFE_INTEGER) {
      return { error: { code: -32114, message: 'invalid detail subscribe params' } }
    }
    // 整体校验：任一会话不存在 → 整体拒绝（旧集合保留，§5.2）
    const missing = ids.find((sid: string) => !sessions.some((s) => s.sessionId === sid))
    if (missing) {
      return { error: { code: -32110, message: `session not found: ${missing}` } }
    }
    // 数值 ID 槽矩阵（对齐 list/subscribe 与 relay mock）：更大替换（整体替换语义）/
    // 同 ID 同集合幂等 / 同 ID 异集合 -32121 / 更小 -32120（message 内嵌 current=N）
    const prev = mockDetailSub
    if (prev) {
      if (id < prev.subscriptionId) {
        return { error: { code: -32120, message: `stale subscription: current=${prev.subscriptionId}` } }
      }
      if (id === prev.subscriptionId) {
        const sameSet = prev.sessionIds.size === ids.length && ids.every((x: string) => prev.sessionIds.has(x))
        if (!sameSet) {
          return { error: { code: -32121, message: `subscription id conflict: current=${prev.subscriptionId}` } }
        }
        return { subscriptionId: id, sessionIds: ids, epoch: MOCK_EPOCH } // 同 ID 同集合：幂等
      }
    }
    // 每客户端唯一集合：完整 sessionIds 整体替换（空=清空）
    mockDetailSub = ids.length ? { subscriptionId: id, sessionIds: new Set(ids) } : null
    return { subscriptionId: id, sessionIds: ids, epoch: MOCK_EPOCH }
  },

  // 冷刷新任务身份索引（§5.2）：从任务表派生（mock 无持久 trace——mockBgTasks
  // 即持久事实）；terminal=done/failed，running=存活待对账
  'session/taskIndex': (params: any) => {
    const sid = params?.sessionId ?? ''
    if (!sessions.some((s) => s.sessionId === sid)) {
      return { error: { code: -32110, message: `session not found: ${sid}` } }
    }
    const tasks: any[] = []
    for (const [taskId, rec] of mockBgTasks) {
      if (rec.sessionId !== sid) continue
      tasks.push({
        taskId,
        taskRef: { ...(rec.callId ? { callId: rec.callId } : {}), taskId },
        subSessionId: rec.subSessionId,
        kind: 'task',
        terminal: rec.status !== 'running',
      })
    }
    return { tasks }
  },

  // ── 会话 ──

  'water/session/new': async (params: any) => {
    sessionCounter += 1
    const sid = `mock-s${sessionCounter}`
    sessions.unshift({
      sessionId: sid,
      rootPath: params?.rootPath ?? 'D:\\mock',
      ...(params?.additionalRoots?.length ? { additionalRoots: params.additionalRoots } : {}),
      title: params?.title ?? `Mock 会话 ${sessionCounter}`,
      posture: params?.posture ?? 'agent',
      model: params?.model ?? 'mock/mock-model',
      agentTarget: params?.agentTarget ?? 'water-agent:code',
      createdAt: Date.now() / 1000,
      lastActiveAt: Date.now() / 1000,
      state: 'active',
      isSubagent: false,
    })
    timelineOf(sid) // 空时间线登记（getTimeline 可读）
    listUpsert(sid, 'created') // 列表订阅者实时收新会话成员
    return { sessionId: sid }
  },

  // 快照拷贝而非活引用：ref setter 对同一 raw 数组二次赋值视为未变更（hasChanged=false）
  // 不触发响应式——session/new 后二次 refreshSessions 会拿到「同引用已扩容」的数组，
  // UI 停留旧空表（pill/列表 stale）。每次返回拷贝，赋值必是新数组、必触发。
  // M3：条目扩展 execution（§5.4——session/list 与订阅快照同形）。
  'water/session/list': async () => ({ sessions: sessions.map((s) => sessionSummaryOf({ ...s })) }),

  // ── turn：流式（user 登记 → turn started → text 三段式 → toolCall write + 审批）──

  'water/turn/start': async (params: any) => {
    const sid = params.sessionId
    const turnId = `t-${Date.now()}`
    const callId: string | undefined = params.callId || undefined
    turnRegister(sid, turnId, callId)
    lastSessionId = sid
    lastTurnId = turnId
    pendingApprovalId = `mock-a-${Date.now()}`
    const s = sessions.find((x) => x.sessionId === sid)
    if (s) s.lastActiveAt = Date.now() / 1000

    // 长历史演示（消息含「__seed_long_history__」）：构造 28 轮共 140 条历史事件，供 E2E 测跨页提问目录与全文检索
    if (typeof params.text === 'string' && params.text.includes('__seed_long_history__')) {
      const list = timelineOf(sid)
      const baseTs = Date.now() - 28 * 60_000
      let seq = highWaterBySession.get(sid) ?? 0
      for (let round = 1; round <= 28; round++) {
        const rt = `t-seed-${round}`
        const ts = baseTs + round * 60_000
        const pushEv = (kind: string, payload: any, evTs: number) => {
          seq += 1
          list.push({ sessionId: sid, eventSeq: seq, turnId: rt, kind, phase: 'completed', revision: 1, payload, ts: evTs })
        }
        const promptText = round === 1
          ? `第 ${round} 轮：请核查早期锚点ALPHA配置`
          : `第 ${round} 轮历史提问：检查模块 M${round}`
        pushEv('user', { status: 'completed', content: { text: promptText } }, ts)
        pushEv('thinking', { status: 'completed', content: { text: round === 2 ? '隐藏思考线索BETA分析过程' : `第 ${round} 轮思考过程` } }, ts + 1000)
        pushEv('text', { status: 'completed', content: { text: `第 ${round} 轮回复完成。${round === 1 ? '已找到早期锚点ALPHA。' : ''}` } }, ts + 2000)
        pushEv('usage', { status: 'completed', content: { inputTokens: 100 + round, outputTokens: 40 + round } }, ts + 3000)
        pushEv('turn', { status: 'completed', stopReason: 'end_turn', completedAt: ts + 3000, usage: { inputTokens: 100 + round, outputTokens: 40 + round } }, ts + 3000)
      }
      highWaterBySession.set(sid, seq)
      turnFinish(turnId, 'completed', 'end_turn', { inputTokens: 128, outputTokens: 68 })
      return callId ? { turnId, callId } : { turnId }
    }

    // 后台派发演示（消息含「后台派发」）：task background=true 全链路（新后端子代理载荷）
    if (typeof params.text === 'string' && params.text.includes('后台派发')) {
      mockBackgroundDispatchTurn(sid, turnId, params.text)
      return callId ? { turnId, callId } : { turnId }
    }

    const chunks = ['好的，我先读取文件', '，然后写入结果', '并执行命令验证。']
    const fullText = chunks.join('')

    // 50ms：user 登记（session 侧 submit 语义）→ turn started → text started
    setTimeout(() => {
      tlRegister(sid, turnId, 'user', { status: 'completed', content: { text: params.text ?? '' } }, 'completed', 0)
      tlRegister(sid, turnId, 'turn', { source: 'user' }, 'started', 0)
      tlRegister(sid, turnId, 'text', { status: 'streaming', content: { text: '' } }, 'started', 0)
      // 100ms（仅会话首个 turn）：todo_write 工具卡 + todos 镜像推送——TodoBar /
      // 任务时间线（TaskTimeline）数据源。仅首轮推送：e2e 可确定性地断言
      // 「次轮新对话后 TodoBar 退场、任务时间线仍可翻查」
      if (!todosPushed.has(sid)) {
        todosPushed.add(sid)
        setTimeout(() => {
          tlRegister(sid, turnId, 'toolCall', {
            status: 'completed',
            content: {
              toolUseId: 'tu-todo', tool: 'todo_write', risk: 'a',
              args: { items: mockTodoItems(1) },
              result: { content: '任务清单已更新：3 项（1 进行中 / 1 已完成）', summary: 'todo 3 项' },
            },
          }, 'completed', 0)
          dispatch('water/onSessionEvent', { sessionId: sid, kind: 'todos', todos: mockTodoItems(1) })
        }, 50)
      }
      // text delta 逐段（携当前完整文本——统一 envelope 语义；150ms 节奏）
      chunks.forEach((_c, i) => {
        setTimeout(() => {
          tlRegister(sid, turnId, 'text',
            { status: 'streaming', content: { text: chunks.slice(0, i + 1).join('') } }, 'delta', i + 1)
        }, 150 * (i + 1))
      })
      // 600ms：text completed（全量权威）→ write 工具卡 streaming → 审批请求（turn 暂停待决）
      setTimeout(() => {
        tlRegister(sid, turnId, 'text', { status: 'completed', content: { text: fullText } }, 'completed', chunks.length + 1)
        tlRegister(sid, turnId, 'toolCall', {
          status: 'streaming',
          content: { toolUseId: 'tu-write', tool: 'write', args: { path: 'src/out.txt', content: 'hello' }, risk: 'b' },
        }, 'started', 0)
        mockPendingApprovals.push({
          sessionId: sid, approvalId: pendingApprovalId, tool: 'write',
          argsSummary: '{"path":"src/out.txt"}', risk: 'b',
        })
        dispatch('water/onApprovalRequested', {
          sessionId: sid, approvalId: pendingApprovalId, tool: 'write',
          argsSummary: '{"path":"src/out.txt"}', risk: 'b',
        })
        listApprovalChanged(sid, pendingApprovalId, true, 'approvalRequested')
      }, 600)
    }, 50)
    return callId ? { turnId, callId } : { turnId }
  },

  // ── turn 状态查询（14D 前置契约：对账/重连恢复后确认终态；未知 → {status:'unknown'}） ──

  'water/turn/status': async (params: any) => {
    let turnId: string | undefined = params.turnId || (params.callId ? turnByCall.get(params.callId) : undefined)
    // 仅 sessionId（无 turnId/callId）= 当前 busy turn 查询（重连对账入口）：无 busy 答 idle
    if (!turnId && params.sessionId) {
      const busy = busyBySession.get(params.sessionId)
      if (!busy) return { sessionId: params.sessionId, status: 'idle' }
      turnId = busy
    }
    const rec = turnId ? turnRecords.get(turnId) : undefined
    if (!turnId || !rec || rec.sessionId !== params.sessionId) {
      return { status: 'unknown' }
    }
    return {
      turnId,
      sessionId: rec.sessionId,
      status: rec.status,
      ...(rec.stopReason ? { stopReason: rec.stopReason } : {}),
      ...(rec.usage ? { usage: rec.usage } : {}),
      ...(rec.callId ? { callId: rec.callId } : {}),
    }
  },

  // ── 审批 decide：工具完成（带决议 + checkpoint）→ "任务完成 ✅" → usage + turn 完成 ──

  'water/approval/decide': async (params: any) => {
    const sid = lastSessionId
    const turnId = lastTurnId
    const approved = params.decision !== 'deny'
    // 权威终态（未公开的设计文档 §7）：guard 经 session 发布 onApprovalResolved + 列表 approvalChanged；
    // 台账即时出表（快照不再复活已解决审批）
    const idx = mockPendingApprovals.findIndex((a) => a.approvalId === params.approvalId)
    if (idx >= 0) mockPendingApprovals.splice(idx, 1)
    dispatch('water/onApprovalResolved', {
      sessionId: sid, approvalId: params.approvalId,
      decision: approved ? 'allow' : 'deny', by: 'web', reason: 'resolved', ts: Date.now() / 1000,
    })
    listApprovalChanged(sid, params.approvalId, false, 'approvalResolved')
    setTimeout(() => {
      tlRegister(sid, turnId, 'toolCall', {
        status: approved ? 'completed' : 'failed',
        content: {
          toolUseId: 'tu-write', tool: 'write', args: { path: 'src/out.txt' }, risk: 'b',
          approval: { approvalId: params.approvalId, decision: params.decision },
          result: approved
            ? { isOk: true, summary: 'write src/out.txt（+5B）', truncated: false }
            // 失败补 error 真实错误文本（与后端 emit_tool_result is_error 口径一致）
            : { isOk: false, summary: '用户拒绝', truncated: false, error: '用户拒绝执行该写入操作（审批 deny）' },
          checkpointId: approved ? `refs/water/checkpoints/${sid}/1` : undefined,
        },
      }, 'completed', 1)
      if (approved) {
        tlRegister(sid, turnId, 'text', { status: 'completed', content: { text: '任务完成 ✅' } }, 'completed', 0)
        // 首轮会话：清单收尾全完成（末次 todo_write 覆写 + todos 推送——TodoBar 终态
        // 「✓ 任务完成」与任务时间线末次快照同一来源）
        if (todosPushed.has(sid)) {
          tlRegister(sid, turnId, 'toolCall', {
            status: 'completed',
            content: {
              toolUseId: 'tu-todo', tool: 'todo_write', risk: 'a',
              args: { items: mockTodoItems(3) },
              result: { content: '任务清单已更新：3 项（0 进行中 / 3 已完成）', summary: 'todo 3 项' },
            },
          }, 'completed', 0)
          dispatch('water/onSessionEvent', { sessionId: sid, kind: 'todos', todos: mockTodoItems(3) })
        }
      }
      tlRegister(sid, turnId, 'usage', { status: 'completed', content: { inputTokens: 100, outputTokens: 50 } }, 'completed', 0)
      tlRegister(sid, turnId, 'turn', {
        status: approved ? 'completed' : 'interrupted',
        stopReason: approved ? 'end_turn' : 'user_cancel',
        completedAt: Date.now(),
        usage: { inputTokens: 100, outputTokens: 50 },
      }, 'completed', 1)
      turnFinish(turnId, approved ? 'completed' : 'cancelled', approved ? 'end_turn' : 'user_cancel', { inputTokens: 100, outputTokens: 50 })
      // queued 接力：首 turn 完成序列尾部挂接力（decide → 完成 → 接力）
      if (approved) scheduleQueuedRelay(sid)
    }, 200)
    return { ok: true }
  },

  'water/turn/interrupt': async () => ({ ok: true }),

  // ── steer / queue（M2）──

  'water/turn/steer': async () => ({ ok: true }),

  'water/turn/queue': async (params: any) => {
    queuedTexts.push(...(params?.items ?? []).map((i: any) => i.text))
    return { queued: (params?.items ?? []).length }
  },

  // 无前缀会话面（api/water.ts 直连形态——mockCall 只按 method 键派发，
  // 旧 'water/session/*' 带前缀键为死键，补无前缀别名使 mock 会话列表可用）
  'session/new': async (params: any) => waterMockHandlers['water/session/new'](params),
  'session/list': async () => waterMockHandlers['water/session/list'](undefined),
  // session/get：会话 meta（newSession 补拉入列 / 子代理 spawn 后 fetchSubagentMeta 取标题
  // 补侧栏）；不存在 → -32110 SessionNotFound（与 water-session 同码）
  'session/get': (params: any) => {
    const s = sessions.find((x) => x.sessionId === params?.sessionId)
    if (!s) return { error: { code: -32110, message: `session not found: ${params?.sessionId ?? ''}` } }
    return { session: { ...s }, lastSeq: highWaterBySession.get(s.sessionId) ?? 0 }
  },
  // session/configure：sessionUpdate 的实际 wire 方法（SP1 会话面迁 #water-session 后）。
  // 目录不可变：请求只要携带 rootPath（含空串）就同步抛出明确错误，mockCall 转为 RPC reject。
  'session/configure': (params: any) => {
    if (Object.prototype.hasOwnProperty.call(params ?? {}, 'rootPath')) {
      throw Object.assign(new Error('invalid config: 会话目录创建后不可修改：session/configure 不接受 rootPath；如需更换目录，请新建会话'), { code: -32112 })
    }
    return waterMockHandlers['water/session/update'](params)
  },
  // 权威时间线读取（B+ 统一门面）：内存 timelines + 游标互斥分页，entries 一律
  // phase=snapshot、snapshotSeq=当前高水位（与 water-session timeline.page 同形）。
  // M3：可选 subscriptionId 携带校验（详情集合槽；不符 → -32120 current 内嵌）。
  'session/getTimeline': async (params: any) => {
    if (params?.subscriptionId != null) {
      const current = mockDetailSub?.subscriptionId ?? 0
      const ok = mockDetailSub != null
        && Number(params.subscriptionId) === current
        && mockDetailSub.sessionIds.has(params?.sessionId ?? '')
      if (!ok) {
        return { error: { code: -32120, message: `stale subscription: current=${current}` } }
      }
    }
    const list = timelineOf(params?.sessionId ?? '')
    const limit = typeof params?.limit === 'number' && params.limit > 0 ? params.limit : 100
    const before = params?.beforeEventSeq
    const after = params?.afterEventSeq
    if (before != null && after != null) {
      return { error: { code: -32114, message: 'beforeEventSeq and afterEventSeq are mutually exclusive' } }
    }
    let selected: any[]
    if (after != null) {
      selected = list.filter((e) => e.eventSeq > after).slice(0, limit)
    } else if (before != null) {
      const older = list.filter((e) => e.eventSeq < before)
      selected = older.slice(-limit)
    } else {
      selected = list.slice(-limit)
    }
    const inRange = after != null
      ? list.filter((e) => e.eventSeq > after).length
      : list.filter((e) => (before != null ? e.eventSeq < before : true)).length
    return {
      entries: selected.map((e) => ({ ...e, phase: 'snapshot' })),
      snapshotSeq: highWaterBySession.get(params?.sessionId ?? '') ?? 0,
      hasMore: inRange > selected.length,
    }
  },
  'session/getTimelinePrompts': (params: any) => {
    if (params?.subscriptionId != null) {
      const current = mockDetailSub?.subscriptionId ?? 0
      const ok = mockDetailSub != null
        && Number(params.subscriptionId) === current
        && mockDetailSub.sessionIds.has(params?.sessionId ?? '')
      if (!ok) {
        return { error: { code: -32120, message: `stale subscription: current=${current}` } }
      }
    }
    const list = timelineOf(params?.sessionId ?? '')
    return {
      prompts: list
        .filter((e) => e.kind === 'user')
        .map((e) => ({
          eventSeq: e.eventSeq,
          ...(e.turnId ? { turnId: e.turnId } : {}),
          text: typeof e.payload?.content?.text === 'string' ? e.payload.content.text : '',
          ts: e.ts,
        })),
    }
  },
  'session/searchTimeline': (params: any) => {
    const query = String(params?.query ?? '').trim()
    if (!query) return { error: { code: -32114, message: 'empty query' } }
    const limit = typeof params?.limit === 'number' && params.limit > 0 ? Math.min(params.limit, 500) : 200
    const list = timelineOf(params?.sessionId ?? '')
    const needle = query.toLowerCase()
    const matches: any[] = []
    let totalMatches = 0
    for (const e of list) {
      const c = e.payload?.content ?? {}
      let text = ''
      if (e.kind === 'user' || e.kind === 'text' || e.kind === 'thinking') text = String(c.text ?? '')
      else if (e.kind === 'toolCall') text = [c.tool, typeof c.args === 'string' ? c.args : JSON.stringify(c.args ?? ''), c.result?.summary, c.result?.error].filter(Boolean).join(' ')
      else if (e.kind === 'error') text = [c.code, c.message].filter(Boolean).join(' ')
      else if (e.kind === 'compaction') text = [c.summary, c.error].filter(Boolean).join(' ')
      else if (e.kind === 'notice') text = String(c.message ?? '')
      if (!text) continue
      const lower = text.toLowerCase()
      const first = lower.indexOf(needle)
      if (first < 0) continue
      let count = 0
      let pos = first
      while (pos >= 0) { count += 1; pos = lower.indexOf(needle, pos + needle.length) }
      totalMatches += 1
      if (matches.length < limit) {
        const from = Math.max(0, first - 36)
        const to = Math.min(text.length, first + needle.length + 36)
        const body = text.slice(from, to).replace(/\s+/g, ' ').trim()
        matches.push({
          eventSeq: e.eventSeq,
          ...(e.turnId ? { turnId: e.turnId } : {}),
          kind: e.kind,
          ts: e.ts,
          snippet: `${from > 0 ? '…' : ''}${body}${to < text.length ? '…' : ''}`,
          matchCount: count,
        })
      }
    }
    return { matches, totalMatches }
  },
  // turn 面别名（session/submit 即 turnStart 的 SP1 wire 名；params 形状与 water/turn/* 一致）
  'session/submit': async (params: any) => waterMockHandlers['water/turn/start'](params),
  'session/turn/status': async (params: any) => waterMockHandlers['water/turn/status'](params),
  'session/turn/interrupt': async () => waterMockHandlers['water/turn/interrupt'](undefined),
  'session/turn/steer': async () => waterMockHandlers['water/turn/steer'](undefined),
  'session/turn/queue': async (params: any) => waterMockHandlers['water/turn/queue'](params),
  // queueRemove：无 water/ 前缀旧键可别名——直接操作本地队列镜像（乐观移除的服务端对账）
  'session/turn/queueRemove': async (params: any) => {
    const [removed] = queuedTexts.splice(params?.index ?? 0, 1)
    return { ok: true, ...(removed !== undefined ? { removed } : {}) }
  },
  // 审批/checkpoint 面别名（params 形状与 water/* 一致）
  'session/approval/decide': async (params: any) => waterMockHandlers['water/approval/decide'](params),
  'session/approval/listPending': async () => waterMockHandlers['water/approval/listPending'](undefined),
  'session/checkpoint/list': async (params: any) => waterMockHandlers['water/checkpoint/list'](params),
  'session/checkpoint/diff': async () => waterMockHandlers['water/checkpoint/diff'](undefined),
  'session/checkpoint/fileContent': async (params: any) => waterMockHandlers['water/checkpoint/fileContent'](params),
  'session/checkpoint/restore': async () => waterMockHandlers['water/checkpoint/restore'](undefined),

  // ── 会话管理（M2；批1 UI 迁移后命令执行器直连的无前缀形态，
  //    mockCall 只按 method 键派发——读 context.sessionId 同义）──

  'session/fork': async (params: any) => {
    const src = sessions.find((s) => s.sessionId === (params?.sessionId ?? params?.context?.sessionId))
    if (!src) return { error: { code: -32114, message: 'session not found' } }
    // 会话按轮分叉（2026-11-30）：atTurnId = 在该轮之后分叉（须是时间线上出现过的轮次）；
    // 缺省 = 最近一轮。mock 不复制消息轨，只落档切点与序号标题（真后端的完成校验、落差说明
    // 与执行轨继承在 mock 侧不模拟）
    const turns = [...new Set((timelines.get(src.sessionId) ?? []).filter((e) => e.turnId).map((e) => e.turnId))]
    const at = params?.atTurnId
    if (at && !turns.includes(at)) return { error: { code: -32114, message: `atTurnId 不存在: ${at}` } }
    const cut = at ?? turns[turns.length - 1]
    const seq = cut ? turns.indexOf(cut) + 1 : null
    const siblings = sessions.filter((s) => s.parentId === src.sessionId && !s.isSubagent).length
    const newSid = `mock-fork-${++sessionCounter}`
    sessions.unshift({ ...src, sessionId: newSid,
      title: siblings ? `${src.title} (fork ${siblings + 1})` : `${src.title} (fork)`,
      parentId: src.sessionId, forkedFromTurnId: cut, forkedFromTurnSeq: seq,
      createdAt: Date.now() / 1000, lastActiveAt: Date.now() / 1000 })
    listUpsert(newSid, 'created') // 列表订阅者实时收新成员
    return { newSessionId: newSid, copiedMessages: 0, sourceTurnId: cut ?? null, sourceTurnSeq: seq }
  },

  'session/rename': async (params: any) => {
    const sid = params?.sessionId ?? params?.context?.sessionId
    const s = sessions.find((x) => x.sessionId === sid)
    if (s) {
      s.title = params?.title ?? s.title
      listUpsert(sid, 'renamed')
    }
    return { ok: true }
  },

  'session/delete': async (params: any) => {
    const sid = params?.sessionId ?? params?.context?.sessionId
    const idx = sessions.findIndex((x) => x.sessionId === sid)
    if (idx >= 0) sessions.splice(idx, 1)
    listRemove(sid, 'deleted') // 列表订阅者实时移除 + 详情集合/审批台账清理
    return { ok: true }
  },

  // ── 会话管理（M2）──

  'water/session/fork': async (params: any) => {
    sessionCounter += 1
    const newSid = `mock-fork-${sessionCounter}`
    const src = sessions.find((s) => s.sessionId === params?.sessionId)
    if (src) {
      sessions.unshift({ ...src, sessionId: newSid, title: `${src.title} (fork)`, parentId: src.sessionId, createdAt: Date.now() / 1000, lastActiveAt: Date.now() / 1000 })
      listUpsert(newSid, 'created')
    }
    return { newSessionId: newSid }
  },

  'water/session/rename': async (params: any) => {
    const s = sessions.find((x) => x.sessionId === params?.sessionId)
    if (s) {
      s.title = params?.title
      listUpsert(params.sessionId, 'renamed')
    }
    dispatch('water/onSessionEvent', { sessionId: params?.sessionId, kind: 'titleChanged', title: params?.title })
    return { ok: true }
  },

  'water/session/delete': async (params: any) => {
    const i = sessions.findIndex((x) => x.sessionId === params?.sessionId)
    if (i >= 0) sessions.splice(i, 1)
    listRemove(params.sessionId, 'deleted')
    dispatch('water/onSessionEvent', { sessionId: params?.sessionId, kind: 'sessionClosed' })
    return { ok: true }
  },

  'water/session/update': async (params: any) => {
    const s = sessions.find((x) => x.sessionId === params?.sessionId)
    if (s) {
      if (params?.posture) s.posture = params.posture
      if (params?.model) s.model = params.model
      // agentTarget：真值直改；显式空串=清除回出厂缺省（2026-11-02 语义对齐真实侧
      // configure：空串→#water-agent→resolve→orchestrator；mock 直接收口为 #water-agent）
      if (params?.agentTarget) s.agentTarget = params.agentTarget
      else if ('agentTarget' in (params ?? {})) s.agentTarget = '#water-agent'
    }
    return { ok: true }
  },

  'water/approval/listPending': async () => ({ items: mockPendingApprovals.map((it) => ({ ...it })) }),

  // ── checkpoint ──

  'water/checkpoint/list': async (params: any) => ({
    items: [{ checkpointId: `refs/water/checkpoints/${params?.sessionId ?? lastSessionId}/1`, seq: 1, createdAt: Date.now() / 1000 }],
  }),

  'water/checkpoint/diff': async () => ({
    files: [
      { path: 'src/out.txt', diff: '-old line\n+new line\n' },
      { path: 'src/second.rs', diff: '+fn added() {}\n' },
    ],
  }),

  // 审查 dialog 旧侧内容：模拟 checkpoint 中的旧版本（当前版本由 mock fs 提供或降级单侧）
  'water/checkpoint/fileContent': async (params: any) => ({
    content: `// checkpoint 旧版本 of ${params?.path}\nold line\n`,
  }),

  'water/checkpoint/restore': async () => ({ ok: true }),

  // ── context / config ──

  // 计划 C 真实结构：system/history 分段（used/budget）+ outputReserve + compactions
  // usedTokens = 最近一次真实调用上下文实耗（含缓存；后端 status_json 新字段）
  // context/status = 前端真实调用法（rpc 直发 #water-context，无 water 前缀）——
  // 旧键 water/context/status 无人调用，mock 预算条因此从未出现（真实会话恒在，
  // 工具栏挤压试验一直缺这段内容）；两键并存过渡
  'context/status': async () => ({
    budget: {
      historyChars: 3000,
      estTokens: 1000,
      usedTokens: 950,
      total: 4096,
      system: { used: 120, budget: 512 },
      history: { used: 880, budget: 3072 },
      outputReserve: 512,
    },
    messageCount: 4,
    compactions: [],
  }),

  'context/capabilities': async () => ({
    registryVersion: 7,
    presets: [{
      name: 'code', contributor: '#water-agent', version: '1.0.0',
      description: '默认编码会话装配',
      assembly: {
        sections: { agentsMdCap: 1000, instructionFiles: ['AGENTS.md'], skills: true, memory: true },
        replay: { keepLastDiv: 3, keepLastMin: 2, summarizer: true, agingK: 3, agingMinTokens: 256, agingTools: ['read', 'glob', 'grep'] },
        budget: { system: 3500, historyFloor: 1000 },
        gate: { anchorThresholdPct: 85, shrinkPerMille: 800 },
      },
      tunables: [
        { name: 'systemBudget', type: 'number', default: 3500, appliesTo: 'budget.system' },
        { name: 'agentsMdCap', type: 'number', default: 1000, appliesTo: 'sections.agentsMdCap' },
        { name: 'instructionFiles', type: 'string[]', default: ['AGENTS.md'], appliesTo: 'sections.instructionFiles' },
        { name: 'skillsEnabled', type: 'boolean', default: true, appliesTo: 'sections.skills' },
        { name: 'memoryEnabled', type: 'boolean', default: true, appliesTo: 'sections.memory' },
      ],
    }],
    sections: [
      { id: 'agent:identity', plugin: '#water-agent', version: '1.0.0', description: '主 agent 身份段（身份是 agent 域数据）', injection: 'system', cacheHint: 'stable', renderer: 'rpc', atomic: false, order: 10, defaultCap: 600, overflow: 'truncate-tail', required: false, persistent: false },
      { id: 'skills:catalog', plugin: '#water-skills', version: '1.0.0', description: 'Skill 清单段（available-skills）', injection: 'system', cacheHint: 'stable', renderer: 'rpc', atomic: false, order: 30, defaultCap: 500, overflow: 'degrade', required: false, persistent: false },
      { id: 'memory:index', plugin: '#water-memory', version: '1.0.0', description: '长期记忆索引段（<memory> 壳内索引行）', injection: 'system', cacheHint: 'stable', renderer: 'rpc', atomic: false, order: 40, defaultCap: 1500, overflow: 'truncate-tail', required: false, persistent: false },
      { id: 'context:project-instructions', plugin: '#water-context', version: '1.0.0', description: '项目指令文件（缺省 AGENTS.md；可经装配 instructionFiles 配置候选列表，按序首次命中）', injection: 'system', cacheHint: 'stable', renderer: 'rpc', atomic: false, order: 50, defaultCap: 1000, overflow: 'truncate-tail', required: false, persistent: false },
      { id: 'tools:world-state', plugin: '#water-tools', version: '1.0.0', description: '本 turn 写操作摘要（写操作的事实来源）', injection: 'messages_tail', cacheHint: 'dynamic', renderer: 'rpc', atomic: false, order: 50, defaultCap: 400, overflow: 'truncate-tail', required: false, persistent: false },
      { id: 'session:replay', plugin: '#water-session', version: '1.0.0', description: '账本重放原子段（唯一权威=会话账本；执行由 context 管道完成）', injection: 'body', cacheHint: 'dynamic', renderer: 'self', atomic: true, order: 200, defaultCap: 1500, overflow: 'truncate-tail', required: false, persistent: false, paramsSchema: { type: 'object', properties: { keepLastDiv: { type: 'number' }, keepLastMin: { type: 'number' }, summarizer: { type: 'boolean' }, agingK: { type: 'number' }, agingMinTokens: { type: 'number' }, agingTools: { type: 'array', items: { type: 'string' } } } } },
    ],
  }),

  // 手动重聚（未公开的设计文档 §3.1）：mock 无磁盘声明，直接回报当前目录计数
  'context/refreshRegistry': async () => ({ presets: 1, sections: 6, registryVersion: 7 }),

  'water/config/get': () => ({ ...mockAgentConfig }),

  // 整文件覆写语义（对齐后端 water/config/set 的 tmp+rename 全量写）：
  // 前端必须走「get 最新 → 合并表单值 → set 全量」，否则丢字段——
  // 覆写而非合并正是为了暴露未合并直接 set 的丢字段 bug
  'water/config/set': (params: any) => {
    mockAgentConfig = { ...(params ?? {}) }
    return { ok: true }
  },

  // ── llm 域（P2 配置页）──
  // ★ 以下 handler 刻意保持同步（非 async）：mockCall 对 { error: { code } } 形状的
  //   reject 检查只作用于 handler 的同步返回值（mock/index.ts ★ 注释），改成 async
  //   会让错误分支被静默 resolve，UI 错误态不可达。需要延迟的 credential/test 成功
  //   路径返回 Promise（由 mockCall resolve 采纳），错误路径仍同步返回 error 形状。

  // 投影为 wire 形状（隐藏 mock 内部多余字段）；models/modelLimits 随 wire 下发
  //（对齐后端，编辑对话框预填全量与限额草稿）
  'llm/listProviders': () => mockProviders.map((p) => ({
    id: p.id, protocol: p.protocol, baseUrl: p.baseUrl, displayName: p.displayName,
    configured: p.configured, defaultModel: p.defaultModel,
    models: p.models ?? [], modelLimits: p.modelLimits ?? {},
  })),

  'llm/listModels': async () => ([
    // contextWindow 带值：预算条分母走模型登记解析路径（对齐真实 modelLimits 配置）
    { id: 'mock-model', provider: 'mock', displayName: 'mock-model', contextWindow: 1000000, maxOutputTokens: 131072 },
  ]),

  'llm/config/get': () => ({ ...mockLlmConfig, timeouts: { ...mockLlmConfig.timeouts } }),

  'llm/config/set': (params: any) => {
    if (params?.auxiliaryModel !== undefined) mockLlmConfig.auxiliaryModel = params.auxiliaryModel
    if (params?.timeouts) mockLlmConfig.timeouts = { ...mockLlmConfig.timeouts, ...params.timeouts }
    return { ok: true }
  },

  'llm/provider/add': (params: any) => {
    if (mockProviders.some((p) => p.id === params?.id)) {
      return { error: { code: -32080, message: `provider 已存在: ${params?.id}` } }
    }
    mockProviders.push({
      id: params.id, protocol: params.protocol, baseUrl: params.baseUrl,
      displayName: params.displayName ?? params.id, configured: false,
      defaultModel: params.defaultModel ?? null, models: params.models ?? [],
      modelLimits: params.modelLimits ?? {},
    })
    return { ok: true }
  },

  'llm/provider/update': (params: any) => {
    const p = mockProviders.find((x) => x.id === params?.id)
    if (p) {
      p.protocol = params.protocol ?? p.protocol
      p.baseUrl = params.baseUrl ?? p.baseUrl
      if (params.displayName !== undefined) p.displayName = params.displayName
      p.models = params.models ?? p.models
      p.defaultModel = params.defaultModel ?? null
      p.modelLimits = params.modelLimits ?? {}
    } else {
      // upsert：目标不存在时按新增落（configured 归零，与 add 同形）
      mockProviders.push({
        id: params.id, protocol: params.protocol, baseUrl: params.baseUrl,
        displayName: params.displayName ?? params.id, configured: false,
        defaultModel: params.defaultModel ?? null, models: params.models ?? [],
        modelLimits: params.modelLimits ?? {},
      })
    }
    return { ok: true }
  },

  'llm/provider/remove': (params: any) => {
    const i = mockProviders.findIndex((x) => x.id === params?.id)
    if (i < 0) return { ok: true } // 幂等删除
    mockProviders.splice(i, 1) // 凭证随实例记录一并消失（对齐后端 remove 连带清凭证）
    return { ok: true }
  },

  // 供应商预设目录（water-detail-p2 补齐：详情页 preset 来源徽标判定 +
  // ProviderEditDialog 新建态下拉此前在 mock 下静默降级——现给出种子演示）
  'llm/presets/list': () => mockProviderPresets.map((p) => ({
    ...p, models: p.models.map((m: any) => (typeof m === 'string' ? m : { ...m })),
  })),

  'llm/credential/set': (params: any) => {
    // mock 不落 apiKey，仅翻转 configured（写-only：无任何读回路径）
    const p = mockProviders.find((x) => x.id === params?.providerId)
    if (p) p.configured = true
    return { ok: true }
  },

  'llm/credential/delete': (params: any) => {
    const p = mockProviders.find((x) => x.id === params?.providerId)
    if (p) p.configured = false
    return { ok: true }
  },

  'llm/credential/test': (params: any) => {
    const p = mockProviders.find((x) => x.id === params?.providerId)
    if (!p || !p.configured) {
      return { error: { code: -32082, message: `凭证未配置: ${params?.providerId}` } }
    }
    // 成功路径：150-300ms 延迟后返回（latencyMs 200±50）
    return new Promise((resolve) => {
      setTimeout(() => {
        resolve({
          ok: true,
          latencyMs: Math.round(200 + (Math.random() - 0.5) * 100),
          models: p.models?.length ?? 3,
        })
      }, 150 + Math.random() * 150)
    })
  },

  // ── 记忆域（#water-memory 记忆面板；同步 handler——错误形状经 mockCall reject）──

  // list：{rootPath, type?} → {entries}（type 过滤可选支持；投影隐藏 mock 内部多余字段）
  'memory/list': (params: any) => {
    const t = params?.type
    const entries = t
      ? mockMemories.filter((m) => m.memoryType === t)
      : [...mockMemories]
    return { entries: entries.map((m) => ({ ...m })) }
  },

  // write：{rootPath, type, title, content} → {id, memoryType, title, updatedAt, updated}
  //（命中同 type+title 覆写——updated:true，updatedAt 刷新）
  'memory/write': (params: any) => {
    if (!params?.type || !params?.title?.trim() || !params?.content?.trim()) {
      return { error: { code: -32140, message: '参数非法：type/title/content 均不可为空' } }
    }
    const ts = Date.now() / 1000
    const hit = mockMemories.find(
      (m) => m.memoryType === params.type && m.title === params.title.trim())
    if (hit) {
      hit.content = params.content
      hit.updatedAt = ts
      return { id: hit.id, memoryType: hit.memoryType, title: hit.title, updatedAt: ts, updated: true }
    }
    const entry = {
      id: nextMemoryId(), memoryType: params.type, title: params.title.trim(),
      content: params.content, createdAt: ts, updatedAt: ts,
    }
    mockMemories.unshift(entry)
    return { id: entry.id, memoryType: entry.memoryType, title: entry.title, updatedAt: ts, updated: false }
  },

  // update：{rootPath, id, title?, content?} → {ok, entry}（只改 title/content）
  'memory/update': (params: any) => {
    const m = mockMemories.find((x) => x.id === params?.id)
    if (!m) {
      return { error: { code: -32142, message: `记忆不存在: ${params?.id}` } }
    }
    if (params?.title !== undefined && !params.title.trim()) {
      return { error: { code: -32140, message: '参数非法：title 不可为空' } }
    }
    if (params?.title !== undefined) m.title = params.title.trim()
    if (params?.content !== undefined) m.content = params.content
    m.updatedAt = Date.now() / 1000
    return { ok: true, entry: { ...m } }
  },

  // delete：{rootPath, id} → {ok}（幂等不承诺——不存在报 -32142，与后端对齐）
  'memory/delete': (params: any) => {
    const i = mockMemories.findIndex((x) => x.id === params?.id)
    if (i < 0) {
      return { error: { code: -32142, message: `记忆不存在: ${params?.id}` } }
    }
    mockMemories.splice(i, 1)
    return { ok: true }
  },

  // ── 技能目录域（#water-skills skills/status 面板；写面仅 per-skill disable）──
  // 三级来源 project > user > contributed（贡献目录树形条目）；同名遮蔽：高优先来源
  // 生效，低优先条目带 shadowedBy。按名禁用：同名所有来源一并标 disabled。
  // 种子：project 1（water-port）/ user 2（commit-style、code-review）/ contributed 2
  //（code-review 被 user 同名遮蔽 + debug-trace，初始已禁用）；catalog 估算超 500 预算 → 面板警示色。

  'guard/rules/list': () => ({ rules: mockGuardRules.filter((r) => r.layer === 'user' || true) }),
  'guard/rules/delete': (params: any) => {
    const { tool, pattern } = params ?? {}
    if (typeof tool !== 'string' || tool === '' || typeof pattern !== 'string') {
      return { error: { code: -32105, message: 'rule not found' } }
    }
    const i = mockGuardRules.findIndex(
      (r) => r.layer === 'user' && r.rule.tool === tool && r.rule.pattern === pattern)
    if (i < 0) {
      return { error: { code: -32105, message: `rule not found: ${tool}` } }
    }
    mockGuardRules.splice(i, 1)
    return { ok: true }
  },
  // 管理面与项目解耦：rootPath 空（未打开项目）时 project 层计空、path 空——
  // user/contributed 照常（与后端 facade skills/status 行为镜像）
  'skills/status': (params: any) => {
    const root = typeof params?.rootPath === 'string' && params.rootPath !== '' ? params.rootPath : ''
    const projectSkills = root
      ? [{
          name: 'water-port', source: 'project', disabled: false,
          description: 'melon 仓库端口约定速查：前端 5173、后端 WS 9001、HTTP 9100；多 worktree 并行调试需错开端口，冲突时先查占用进程再换端口。',
        }]
      : []
    return {
    sources: [
      { kind: 'project', path: root ? `${root}\\.water\\skills` : '', count: projectSkills.length },
      { kind: 'user', path: 'C:\\Users\\mock\\AppData\\melon\\data\\skills', count: 2 },
      { kind: 'contributed', path: '<贡献插件>/contributes/skills', count: 2 },
    ],
    skills: [
      ...projectSkills,
      {
        name: 'commit-style', source: 'user', disabled: false,
        description: '提交信息风格：feat/fix/docs 前缀 + 中文摘要一行；正文说明动机与影响面，不写实现流水账。',
      },
      {
        name: 'code-review', source: 'user', disabled: false,
        description: '代码审查清单：变更是否聚焦、错误路径是否覆盖、并发与资源释放、协议两侧是否同步修改。',
      },
      {
        name: 'code-review', source: 'contributed', shadowedBy: 'user', disabled: false, contributor: '#water-skills',
        description: '出厂通用审查清单（已被用户同名技能遮蔽，当前不生效）：正确性、可读性、测试覆盖。',
      },
      {
        name: 'debug-trace', source: 'contributed', disabled: true, contributor: '#water-skills',
        description: '问题定位流程：先复现→缩小范围→读日志与时间线→假设验证；禁止盲改重试。',
      },
    ].map((s: any) => ({ ...s, disabled: mockDisabledSkills.has(s.name) })),
    catalogTokensEstimate: 612, // 超 500 预算（演示面板警示色路径）
    // recentEvents：时间正序追加（与后端日志 append 语义一致；面板侧 reverse 取最新在前）
    recentEvents: [
      { ts: now - 3 * 3600, kind: 'load', skill: 'debug-trace', source: 'contributed', caller: '#water-agent' },
      { ts: now - 32 * 60, kind: 'catalog', skill: 'code-review', source: 'contributed', caller: '#water-agent' },
      { ts: now - 5 * 60, kind: 'load', skill: 'code-review', source: 'user', caller: '#water-agent' },
    ],
    }
  },

  // 按需加载技能全文（skills/load 镜像：前端 skill 详情页数据源——detail 页首消费）。
  // 契约与后端 facade 对齐：按名经优先链 project > user > contributed 命中生效版本；
  // 禁用 → -32153（同步返回 error 形状，mockCall reject）；不存在 → -32151。
  'skills/load': (params: any) => {
    const name = String(params?.name ?? '').trim()
    if (!name) {
      return { error: { code: -32150, message: '参数非法：name 必填' } }
    }
    if (mockDisabledSkills.has(name)) {
      return { error: { code: -32153, message: `Skill '${name}' 已禁用（按名禁用，同名所有来源一并生效）；skills/setDisabled 可恢复。` } }
    }
    const hit = mockSkillBodies.find((s) => s.name === name)
    if (!hit) {
      return { error: { code: -32151, message: `Skill '${name}' 不存在。可用 Skill 见 catalog；或检查 <root>/.water/skills/ 与用户级 skills/ 目录。` } }
    }
    return { content: hit.content, source: hit.source }
  },

  // 按名禁用/恢复（skills/setDisabled 写面镜像：更新内存态，status 动态反映）
  'skills/setDisabled': (params: any) => {
    const name = String(params?.name ?? '')
    const disable = params?.disabled === true
    const known = ['water-port', 'commit-style', 'code-review', 'debug-trace'].includes(name)
    if (!name || typeof params?.disabled !== 'boolean') {
      return { error: { code: -32150, message: '参数非法：name 与 disabled(boolean) 必填' } }
    }
    if (!known) {
      return { error: { code: -32150, message: `Skill '${name}' 不存在于任何来源，无从禁用。` } }
    }
    if (disable) mockDisabledSkills.add(name)
    else mockDisabledSkills.delete(name)
    return { name, disabled: disable }
  },

  // ── agent 注册表域（#water-agent agent/list 面板，只读；同步 handler）──
  // 差异化：orchestrator（出厂缺省协调风格：手册+全工具面+spawn 七白名单，2026-11-02
  // 缺省自 code 切换）、code（直接执行风格，保留可选）、plan（计划模式 agent 形态）、
  // explore（params 关 skills+memory、tools 白名单）、review（persona 非空、会话级）、
  // office（办公助理）。visibility 与真实侧对齐：orchestrator/code/plan/review/office=session，
  // explore=spawned（spawned 代表样例；plan-spawned/review-spawned/general-purpose 等不进 mock 精选）。

  'agent/list': () => ({
    agents: [
      {
        id: 'water-agent:orchestrator', name: 'orchestrator', version: '1.0.0', isDefault: true, requiresWorkspace: false,
        description: '协调 agent（出厂缺省）：分析对话需求，通过「自己做」与「派发子代理」组合完成任务并验收成果——大任务先派规划出计划、经用户确认后按计划执行',
        kind: 'json', visibility: 'session',
        persona: '协调手册：分派决策表 + 任务书（task + handoff 分组）+ 成果验收流程（详见真实侧 orchestrator.json）',
        context: { preset: 'code' },
        tools: { allow: [], deny: [] },
        loop: { mode: 'agentic', maxTurns: 50, oscillation: 5, handoffPerMille: 800 },
        approval: 'auto', defaultModel: '',
        spawn: ['plan-spawned', 'explore', 'general-purpose', 'review-spawned', 'diagnose', 'computer-spawned', 'mobile-spawned'],
        ledger: 'shared',
      },
      {
        id: 'water-agent:code', name: 'code', version: '1.0.0',
        description: '主编程 agent（直接执行风格）：亲自完成不做分派协调——适合明确的小范围改动与连续精细迭代；缺省 orchestrator 为协调风格',
        kind: 'json', visibility: 'session',
        persona: '',
        context: { preset: 'code' },
        tools: { allow: [], deny: [] },
        loop: { mode: 'agentic', maxTurns: 50, oscillation: 5, handoffPerMille: 800 },
        approval: 'auto', defaultModel: '', spawn: ['explore', 'review'], ledger: 'shared',
      },
      {
        id: 'water-agent:plan', name: 'plan', version: '1.0.0',
        description: '规划 agent（计划模式）：非平凡改动的探索与设计——只读工具面，产出完整计划经用户认可后切回 code 实施',
        kind: 'json', visibility: 'session',
        persona: '计划手册：探索→设计→todo_write 固化→产出计划等认可（详见真实侧 plan.json）',
        context: { preset: 'code', params: { skillsEnabled: false, memoryEnabled: false } },
        tools: { allow: ['read', 'glob', 'grep', 'git', 'skill_use', 'web_fetch', 'session_list', 'session_search', 'session_read', 'todo_read', 'todo_write'], deny: [] },
        loop: { mode: 'agentic', maxTurns: 50, oscillation: 5, handoffPerMille: 800 },
        approval: 'auto', defaultModel: '', spawn: [], ledger: 'shared',
      },
      {
        id: 'water-agent:explore', name: 'explore', version: '1.0.0',
        description: '只读探索子代理：检索定位与结构梳理，不落任何写操作',
        kind: 'json', visibility: 'spawned',
        persona: '',
        context: { preset: 'subagent', params: { skills: false, memory: false } },
        tools: { allow: ['read', 'grep', 'glob'], deny: ['write', 'edit', 'bash'] },
        loop: { mode: 'agentic', maxTurns: 20, oscillation: 3, handoffPerMille: 0 },
        approval: 'auto', defaultModel: '', spawn: [], ledger: 'shared',
      },
      {
        id: 'water-agent:review', name: 'review', version: '1.0.0',
        description: '代码审查子代理：按清单逐项过检并输出结构化意见',
        kind: 'json', visibility: 'session',
        persona: '你是资深代码审查者。只指出实质问题（正确性/安全/协议一致性），不给风格化建议；每条意见给出文件与行级定位。',
        context: { preset: 'review' },
        tools: { allow: ['read', 'grep'], deny: [] },
        loop: { mode: 'single', maxTurns: 8, oscillation: 2, handoffPerMille: 500 },
        approval: 'auto', defaultModel: '', spawn: ['explore'], ledger: 'isolated',
      },
      {
        id: 'water-agent:office', name: 'office', version: '1.0.0',
        description: '办公助理 agent（会话级，非代码开发）：解决用户提出的问题、完成用户分配的工作（资料检索/文档撰写/数据整理/批量事务）',
        kind: 'json', visibility: 'session',
        persona: '你是 water 的办公助理 agent，职责是解决用户提出的问题、完成用户分配的工作——非代码开发类事务。结论先行，工具落地交付；不可逆动作先确认；编码类任务建议切回默认（code）agent。',
        context: { preset: 'code', params: { skillsEnabled: false, memoryEnabled: false } },
        tools: { allow: [], deny: [] },
        loop: { mode: 'agentic', maxTurns: 50, oscillation: 5, handoffPerMille: 800 },
        approval: 'auto', defaultModel: '', spawn: [], ledger: 'shared',
      },
    ],
  }),

  // ── 后台子代理任务现状（#water-agent agent/taskStatus：重连对账数据源）──
  // 查 mock 任务表；查无 → lost（真实后端进程重启后任务表已失）。wire 同形：按请求顺序、
  // 去重；null 字段不出键；taskIds 空 → tasks 空
  'agent/taskStatus': (params: any) => {
    const ids: unknown[] = Array.isArray(params?.taskIds) ? params.taskIds : []
    const seen = new Set<string>()
    const tasks: any[] = []
    for (const id of ids) {
      if (typeof id !== 'string' || !id || seen.has(id)) continue
      seen.add(id)
      const rec = mockBgTasks.get(id)
      if (!rec) {
        tasks.push({ taskId: id, status: 'lost' })
        continue
      }
      tasks.push({
        taskId: id, status: rec.status,
        ...(rec.result ? { result: rec.result } : {}),
        ...(rec.status !== 'running' && rec.subSessionId ? { subSessionId: rec.subSessionId } : {}),
        ...(rec.stopReason ? { stopReason: rec.stopReason } : {}),
      })
    }
    return { tasks }
  },

  // ── 工具注册表域（#water-tools tools/* 面板；同步 handler——错误形状经 mockCall reject）──
  // 治理面 status：{impls}（静态实现条目含被替代/被禁 + 动态注入随附——贡献化第二批）。
  // list：{sources?} → {registryVersion, tools}（有效面：链解析胜者 + 动态注入；
  // sources 前缀过滤可选支持）。
  // 种子：7 builtin + #plugin-fast 替代 grep（plugin: 组）+ agent/skill/memory/mcp 注入
  // 各 1 + 2 custom（不同 execution 绑定，c 级）。

  'tools/list': (params: any) => {
    const tools = mockToolImpls().filter((i) => i.effective)
    const sources: string[] | undefined = params?.sources?.length ? params.sources : undefined
    const filtered = sources
      ? tools.filter((t) => sources.some((s) => t.source.startsWith(s)))
      : tools
    return { registryVersion, tools: filtered.map((t) => ({ ...t })) }
  },

  // 治理面：实现条目全量投影（面板数据源——被替代/被禁可见）
  'tools/status': () => ({ registryVersion, impls: mockToolImpls() }),

  // 按实现条目开关（name@contributor；胜者被禁 → 链上下一个自动顶上）
  'tools/setDisabled': (params: any) => {
    const name = String(params?.name ?? '')
    const contributor = String(params?.contributor ?? '')
    if (!name || !contributor || typeof params?.disabled !== 'boolean') {
      return { error: { code: -32126, message: '参数非法：name/contributor/disabled(boolean) 必填' } }
    }
    const exists = mockToolImpls().some((i) => i.isStatic && i.name === name && i.contributor === contributor)
    if (!exists) {
      return { error: { code: -32126, message: `实现条目 '${name}@${contributor}' 不存在（静态通道条目才可开关）` } }
    }
    const key = `${name}@${contributor}`
    if (params.disabled) mockDisabledImpls.add(key)
    else mockDisabledImpls.delete(key)
    registryVersion += 1
    return { name, contributor, disabled: params.disabled, registryVersion }
  },

  // register：{source:'custom', tools:[descriptor...]} → {registryVersion}
  // 校验对齐后端 -32126：custom_ 前缀 / execution 必填 / target 白名单 / risk 一律 c /
  // parametersSchema.type=='object'；合法则整组替换（upsert 语义）。
  'tools/register': (params: any) => {
    if (params?.source !== 'custom') {
      return { error: { code: -32126, message: `仅支持 custom 来源注册: ${params?.source}` } }
    }
    const tools: any[] = params?.tools ?? []
    for (const t of tools) {
      if (typeof t?.name !== 'string' || !t.name.startsWith('custom_')) {
        return { error: { code: -32126, message: `自定义工具名须 custom_ 前缀: ${t?.name}` } }
      }
      if (!t?.execution?.target || !t?.execution?.method) {
        return { error: { code: -32126, message: `execution 必填（target/method）: ${t?.name}` } }
      }
      if (!MOCK_TARGET_WHITELIST.includes(t.execution.target)) {
        return { error: { code: -32126, message: `target 不在白名单: ${t.execution.target}` } }
      }
      if (t?.risk?.level !== 'c') {
        return { error: { code: -32126, message: `自定义工具 risk 一律 c 级: ${t?.name}` } }
      }
      if (t?.parametersSchema?.type !== 'object') {
        return { error: { code: -32126, message: `parametersSchema.type 须为 object: ${t?.name}` } }
      }
    }
    // 整组替换（编辑/删除单条 = 前端改本地数组后整组重发）
    mockCustomTools = tools.map((t) => ({ ...t, source: 'custom' }))
    registryVersion += 1
    return { registryVersion }
  },

  // unregister：{source:'custom'} → {registryVersion}（清空整组）
  'tools/unregister': (params: any) => {
    if (params?.source !== 'custom') {
      return { error: { code: -32126, message: `仅支持 custom 来源注销: ${params?.source}` } }
    }
    mockCustomTools = []
    registryVersion += 1
    return { registryVersion }
  },
}
