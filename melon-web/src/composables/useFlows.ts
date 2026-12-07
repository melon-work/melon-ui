// useFlows —— 阶段11 流程系统 composable（未公开的设计文档 §2）
//
// 模块级响应式单例（沿用 useTasks 模式）：
// - flows：流程定义（flow/list）
// - activeRuns：flowRunId → FlowRunInfo（onFlowStatusChanged 全量 upsert，
//   终态保留至刷新——对齐 useTasks.dags 的终态保留语义，评审 S12）
// - history：flow/listRuns 历史段（快照，手动刷新）
// - pendingApprovals：待审批卡片队列（onApprovalRequested 去重 push，状态回写失效）
// - nodeTypes：flow/nodeTypes 签名（表单/校验词表唯一来源，D2）
//
// schema 校验（importFlow 前置，防脏数据进后端）：id/节点 id 非空且禁点号
//（评审 S1，保 adhoc id 可拆分）+ 文件名黑名单；label 非空；nodes 非空且 id 唯一；
// type ∈ nodeTypes 封闭词表；process 节点 ref/command 二选一（字段名与签名逐字一致，S2）；
// dependsOn 引用必须存在。

import { reactive } from 'vue'
import {
  flowApi,
  onFlowStatusChanged,
  onFlowsChanged,
  type CapabilityEntry,
  type FlowDefinition,
  type FlowRunInfo,
  type FlowVersionMeta,
  type GlobalFlowDefinition,
  type NodeTypeSignature,
  type FormField,
  type RequestApprovalPayload,
  type RequestInputPayload,
  type ValidationIssue,
} from '@/api/flow'
import { rpcClient } from '@/api/client'

export interface PendingApproval {
  flowRunId: string
  nodeId: string
  label: string
  message: string
  /** 指定审批人（收窄提示：非其人只读） */
  approver?: string
}

/** input 表单卡（14B：requestInput 方法处理者驱动；只渲染待填字段） */
export interface PendingInput {
  flowRunId: string
  nodeId: string
  label: string
  message: string
  formSchema: Record<string, FormField>
}

const state = reactive({
  flows: [] as FlowDefinition[],
  activeRuns: new Map<string, FlowRunInfo>(), // running/paused（终态保留至刷新）
  history: [] as FlowRunInfo[], // flow/listRuns 历史段
  pendingApprovals: [] as PendingApproval[],
  pendingInputs: [] as PendingInput[],
  nodeTypes: [] as NodeTypeSignature[],
  /** 当前工作区根（workspace/opened 注入，小写归一）：面板内容按工作区隔离的过滤依据 */
  currentRootPath: '' as string,
  /** 当前工作区根（原始形态，未归一）：rootPath 显式必传契约（2026-09-17）的 RPC 注入源 */
  rawRootPath: '' as string,
  /** 全局流程库（flow/listGlobal 直读快照，弹层展示用） */
  globalFlows: [] as GlobalFlowDefinition[],
  loading: false,
  error: '' as string,
  subscribed: false,
})

/** 路径归一（分隔符统一 / + 小写）：Windows 下 \ 与 / 混用、大小写不定 */
function normalizeRoot(p: string): string {
  return p.replace(/\\/g, '/').toLowerCase()
}

/** FlowRunInfo 是否属于当前工作区（无 rootPath 字段的旧后端数据不过滤，保持兼容） */
function isCurrentRoot(rootPath?: string): boolean {
  if (!rootPath || !state.currentRootPath) return true
  return normalizeRoot(rootPath) === state.currentRootPath
}

/**
 * 工作区切换（App.vue workspace/opened 处理器调用）：
 * 注入当前 root（归一 + 原始两份）并清空跨工作区残留的流程定义/运行实例/历史/待审批——
 * 切换项目后流程面板不再显示上一个项目的内容（rootPath 显式必传契约下，后端按请求
 * root 服务，此处清空保证内存 state 不残留 + 实时通知可按 root 过滤）。
 */
function setRootPath(root: string): void {
  const normalized = normalizeRoot(root || '')
  if (state.currentRootPath === normalized) return
  state.currentRootPath = normalized
  state.rawRootPath = root || ''
  state.flows = []
  state.activeRuns.clear()
  state.history = []
  state.pendingApprovals = []
  state.pendingInputs = []
}

/** 当前工作区根（原始形态）：rootPath 显式必传契约的 RPC 注入源；未开工作区为 '' */
function currentRoot(): string {
  return state.rawRootPath
}

/** 未开工作区的前置拦截（统一提示；返回 null 供调用方短路） */
const NO_WORKSPACE_MSG = '未打开工作区（rootPath 为空），请先在项目面板打开文件夹'
function requireRoot(): string | null {
  if (!state.rawRootPath) {
    state.error = NO_WORKSPACE_MSG
    return null
  }
  return state.rawRootPath
}

// id 禁用字符：文件名黑名单 + 点号（评审 S1——flowId/nodeId 禁点号保 adhoc id 可拆分）
const FORBIDDEN_ID_CHARS = /[/\\:*?"<>|.]/

/** FlowDefinition schema 校验：合法返回 null，非法返回中文错误信息（供表单内联报错） */
export function validateFlowDefinition(def: FlowDefinition): string | null {
  if (!def || typeof def.id !== 'string' || def.id.trim() === '') {
    return '流程 id 不能为空'
  }
  if (FORBIDDEN_ID_CHARS.test(def.id)) {
    return '流程 id 不能包含 . / \\ : * ? " < > | 字符'
  }
  if (typeof def.label !== 'string' || def.label.trim() === '') {
    return '流程名称（label）不能为空'
  }
  if (!Array.isArray(def.nodes) || def.nodes.length === 0) {
    return '节点（nodes）不能为空'
  }
  const ids = new Set<string>()
  for (const n of def.nodes) {
    if (!n || typeof n.id !== 'string' || n.id.trim() === '') {
      return '节点 id 不能为空'
    }
    if (FORBIDDEN_ID_CHARS.test(n.id)) {
      return `节点 ${n.id} 的 id 不能包含 . / \\ : * ? " < > | 字符`
    }
    if (ids.has(n.id)) {
      return `节点 id 重复: ${n.id}`
    }
    ids.add(n.id)
    if (!n.type || !state.nodeTypes.some((t) => t.type === n.type)) {
      return `节点 ${n.id} 的类型未注册（当前支持: ${state.nodeTypes.map((t) => t.type).join(', ') || 'process'}）`
    }
    const input = (n.input ?? {}) as Record<string, unknown>
    if (n.type === 'process' && !input.taskRef && !input.command) {
      return `process 节点 ${n.id} 需配置 input.taskRef（引用任务）或内联 command`
    }
    if (n.type === 'ai-task' && (!input.prompt || typeof input.prompt !== 'string')) {
      return `ai-task 节点 ${n.id} 需配置 input.prompt`
    }
    if (n.type === 'approval' && (!input.message || typeof input.message !== 'string')) {
      return `approval 节点 ${n.id} 需配置 input.message`
    }
  }
  for (const n of def.nodes) {
    for (const d of n.dependsOn ?? []) {
      const depId = typeof d === 'string' ? d : d?.node
      if (!depId || !ids.has(depId)) {
        return `节点 ${n.id} 的 dependsOn 引用未知节点: ${depId ?? '(空)'}`
      }
    }
  }
  return null
}

function errorMessage(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as any).message)
  return String(e)
}

export function useFlows() {
  async function refreshFlows() {
    const root = requireRoot()
    if (!root) return
    state.loading = true
    try {
      const res = await flowApi.list(root)
      state.flows = res.flows
      state.error = ''
    } catch (e) {
      state.error = errorMessage(e)
      console.warn('[Flows] refreshFlows failed:', e)
    } finally {
      state.loading = false
    }
  }

  async function refreshNodeTypes() {
    try {
      const res = await flowApi.nodeTypes()
      state.nodeTypes = res.nodeTypes
    } catch (e) {
      console.warn('[Flows] refreshNodeTypes failed:', e)
    }
  }

  async function refreshRuns() {
    const root = requireRoot()
    if (!root) return
    state.loading = true
    try {
      const res = await flowApi.listRuns(root)
      state.history = res.runs
      // 内存段并入 activeRuns（重连恢复；按当前工作区过滤，对齐 useTasks.refreshDags）
      for (const run of res.runs) {
        if (!isCurrentRoot(run.rootPath)) continue
        if (run.status === 'running' || run.status === 'paused') {
          state.activeRuns.set(run.flowRunId, run)
        }
      }
      state.error = ''
    } catch (e) {
      state.error = errorMessage(e)
      console.warn('[Flows] refreshRuns failed:', e)
    } finally {
      state.loading = false
    }
  }

  async function refreshAll() {
    await Promise.all([refreshFlows(), refreshNodeTypes(), refreshRuns()])
  }

  async function runFlow(
    flowId: string,
    file?: string,
    opts?: {
      /** input 节点预填（预填即已填：已供值字段不等人、全填直过） */
      inputs?: Record<string, unknown>
      /** 代理用户声明（仅挂起调用路由，不参与权限闸） */
      onBehalfOf?: string
    },
  ): Promise<string | null> {
    const root = requireRoot()
    if (!root) return null
    try {
      const res = await flowApi.run(flowId, root, file, opts)
      return res.flowRunId
    } catch (e) {
      state.error = errorMessage(e)
      console.warn('[Flows] runFlow failed:', e)
      return null
    }
  }

  async function stopFlow(flowRunId: string) {
    try {
      await flowApi.stop(flowRunId)
    } catch (e) {
      state.error = errorMessage(e)
    }
  }

  async function pauseFlow(flowRunId: string) {
    try {
      await flowApi.pause(flowRunId)
    } catch (e) {
      state.error = errorMessage(e)
    }
  }

  async function resumeFlow(flowRunId: string) {
    try {
      await flowApi.resume(flowRunId)
    } catch (e) {
      state.error = errorMessage(e)
    }
  }

  async function resolveApproval(flowRunId: string, nodeId: string, approved: boolean, comment?: string) {
    try {
      await flowApi.resolveApproval(flowRunId, nodeId, approved, comment)
    } catch (e) {
      // 后到者 -32082 幂等失败等：提示但不中断
      state.error = errorMessage(e)
    } finally {
      // 无论成败都摘卡片（状态回写兜底也会清）
      dropApproval(flowRunId, nodeId)
    }
  }

  function dropApproval(flowRunId: string, nodeId: string) {
    const i = state.pendingApprovals.findIndex(
      (a) => a.flowRunId === flowRunId && a.nodeId === nodeId,
    )
    if (i >= 0) state.pendingApprovals.splice(i, 1)
  }

  async function importFlow(def: FlowDefinition): Promise<string | null> {
    const err = validateFlowDefinition(def)
    if (err) {
      state.error = err
      return err
    }
    const root = requireRoot()
    if (!root) return NO_WORKSPACE_MSG
    try {
      await flowApi.import(def, root)
      return null
    } catch (e) {
      state.error = errorMessage(e)
      return errorMessage(e)
    }
  }

  /**
   * 后端权威校验（flow/validateDefinition，14E-C2）：collect-all 结构化问题清单
   * + 能力清单。网络失败返回 null（调用方回退本地校验——编辑器保存流仍由
   * validateFlowDefinition 兜底快失败）。
   */
  async function validateDefinitionRemote(
    def: FlowDefinition,
  ): Promise<{ ok: boolean; issues: ValidationIssue[]; capabilities: CapabilityEntry[] } | null> {
    try {
      return await flowApi.validateDefinition(def)
    } catch (e) {
      console.warn('[Flows] validateDefinition failed:', e)
      return null
    }
  }

  /** 版本链元数据（倒序；digest 变化才产生版本） */
  async function listVersions(flowId: string): Promise<FlowVersionMeta[]> {
    const root = requireRoot()
    if (!root) return []
    try {
      const res = await flowApi.listVersions(flowId, root)
      return res.versions
    } catch (e) {
      console.warn('[Flows] listVersions failed:', e)
      return []
    }
  }

  async function deleteFlow(flowId: string) {
    const root = requireRoot()
    if (!root) return
    try {
      await flowApi.delete(flowId, root)
    } catch (e) {
      state.error = errorMessage(e)
    }
  }

  /** input 表单提交（-32602 内联显示不关卡 / -32082 已被他人处理）；成功摘卡 */
  async function resolveInput(
    flowRunId: string,
    nodeId: string,
    values: Record<string, unknown>,
  ): Promise<string | null> {
    try {
      await flowApi.resolveInput(flowRunId, nodeId, values)
      state.pendingInputs = state.pendingInputs.filter(
        (a) => !(a.flowRunId === flowRunId && a.nodeId === nodeId),
      )
      return null
    } catch (e: any) {
      // -32082：已被其他客户端处理 → 直接摘卡（幂等后到）
      if (e?.code === -32082 || String(e?.message ?? '').includes('-32082')) {
        state.pendingInputs = state.pendingInputs.filter(
          (a) => !(a.flowRunId === flowRunId && a.nodeId === nodeId),
        )
        return null
      }
      return errorMessage(e)
    }
  }

  async function deleteRun(flowRunId: string) {
    const root = requireRoot()
    if (!root) return
    try {
      await flowApi.deleteRun(flowRunId, root)
      state.activeRuns.delete(flowRunId)
      await refreshRuns()
    } catch (e) {
      state.error = errorMessage(e)
    }
  }

  /** 获取单个流程定义（编辑器/画布加载用；rootPath 显式注入） */
  async function loadFlow(flowId: string): Promise<FlowDefinition | null> {
    const root = requireRoot()
    if (!root) return null
    try {
      return await flowApi.get(flowId, root)
    } catch (e) {
      state.error = errorMessage(e)
      return null
    }
  }

  // ── 全局流程库（软件级模板库，未公开的设计文档 §5） ──

  async function refreshGlobalFlows() {
    try {
      const res = await flowApi.listGlobal()
      state.globalFlows = res.flows
    } catch (e) {
      console.warn('[Flows] refreshGlobalFlows failed:', e)
    }
  }

  /**
   * 引入全局模板到当前项目（复制语义）：同 id 冲突时后端 -32602 指认 newId，
   * 返回错误信息供弹层内联改名重试。
   */
  async function importFromGlobal(
    flowId: string,
    opts?: { newId?: string; newLabel?: string },
  ): Promise<string | null> {
    const root = requireRoot()
    if (!root) return NO_WORKSPACE_MSG
    try {
      await flowApi.importFromGlobal(flowId, root, opts)
      return null
    } catch (e) {
      return errorMessage(e)
    }
  }

  function subscribe() {
    if (state.subscribed) return
    state.subscribed = true
    onFlowStatusChanged((info) => {
      // 跨工作区通知丢弃（FlowRunInfo.rootPath 为创建时快照的工作区根）
      if (!isCurrentRoot(info.rootPath)) return
      const prev = state.activeRuns.get(info.flowRunId)
      state.activeRuns.set(info.flowRunId, info)
      // 通知帧不带 interrupts（get_status 独立段）——挂起实例补拉一次 getStatus，
      // 供审批卡三增强（delivery/approver/resolvedBy，未公开的设计文档 §3.2）
      if (info.nodes.some((n) => n.status === 'interrupted')) {
        flowApi
          .getStatus(info.flowRunId)
          .then((detailed) => state.activeRuns.set(detailed.flowRunId, detailed))
          .catch(() => {}) // 实例刚终态/已清理：通知帧已够
      }
      // 挂起节点离开 interrupted → 摘卡片（审批横幅 + input 表单卡）
      const waiting = info.nodes.some((n) => n.status === 'interrupted')
      if (!waiting) {
        state.pendingApprovals = state.pendingApprovals.filter((a) => a.flowRunId !== info.flowRunId)
        state.pendingInputs = state.pendingInputs.filter((a) => a.flowRunId !== info.flowRunId)
      }
      // 到达终态：历史段对齐（flow/listRuns 内存 ∪ runs/ 文件；后端已写盘）。
      // prev 缺席（漏收 running 首帧）同样刷新——历史正确性不依赖通知完整性
      const wasActive = prev ? ['running', 'paused'].includes(prev.status) : true
      const terminal = ['completed', 'failed', 'cancelled'].includes(info.status)
      if (wasActive && terminal) {
        void refreshRuns()
      }
    })
    // ── 14B 人通道方法处理者（休眠基础设施首次启用）：注册 handler → 入站
    //    requestInput/requestApproval → 渲染卡片/横幅 + 自动 ACK {displayed:true}
    //    （秒级送达确认；人的决定走 resolve* RPC，不占 Request 回环）──
    rpcClient.registerMethod('flow', 'requestApproval', (params: RequestApprovalPayload) => {
      if (
        !state.pendingApprovals.some(
          (a) => a.flowRunId === params.flowRunId && a.nodeId === params.nodeId,
        )
      ) {
        state.pendingApprovals.push({
          flowRunId: params.flowRunId,
          nodeId: params.nodeId,
          label: params.label,
          message: params.message,
        })
      }
      return { displayed: true }
    })
    rpcClient.registerMethod('flow', 'requestInput', (params: RequestInputPayload) => {
      if (
        !state.pendingInputs.some(
          (a) => a.flowRunId === params.flowRunId && a.nodeId === params.nodeId,
        )
      ) {
        state.pendingInputs.push({
          flowRunId: params.flowRunId,
          nodeId: params.nodeId,
          label: params.label,
          message: params.message,
          formSchema: params.formSchema ?? {},
        })
      }
      return { displayed: true }
    })
    onFlowsChanged((p) => {
      // 边界防御性归一：后端曾把 HashMap 序列化为对象（{flowId: def}）下发，
      // 直接赋值会把 state.flows 从数组污染成对象 → 视图渲染抛错 → vnode 树
      // 损坏 → 全局面板卡死。数组/对象两种载荷统一归一为数组。
      const payload = (p as { flows?: unknown })?.flows
      state.flows = Array.isArray(payload) ? payload : Object.values(payload ?? {})
    })
  }

  return {
    state,
    refreshFlows,
    refreshRuns,
    refreshAll,
    refreshNodeTypes,
    refreshGlobalFlows,
    setRootPath,
    currentRoot,
    runFlow,
    stopFlow,
    pauseFlow,
    resumeFlow,
    resolveApproval,
    resolveInput,
    importFlow,
    validateDefinitionRemote,
    listVersions,
    loadFlow,
    importFromGlobal,
    deleteFlow,
    deleteRun,
    subscribe,
  }
}
