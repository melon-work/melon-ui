// #core-flow API 封装
//
// 设计依据：未公开的设计文档 §1；未公开的设计文档（格式 v2 契约冻结）
//
// rootPath 显式必传（2026-09-17 契约决策）：「操作哪个工作区」由调用方声明
//（与其他核心插件同口径），composable 层从工作区状态取值注入，后端不再反查。
//
// phase14 格式 v2（14A 冻结）：节点 = 公共信封 + input 段（类型专属字段全部收进 input）；
// dependsOn 条目 taskId → node；waiting_approval → interrupted；vars Value 化；
// principal 帧 source 盖章贯穿 FlowRun/历史；formatVersion: 2。

import { rpcClient } from './client'

export type EdgeWhen = 'success' | 'failure' | 'always'
/** 边条目：裸串 ≡ {node}（when:success 无谓词）；where = 输出值谓词（⑫） */
export interface EdgeCond {
  node: string
  when?: EdgeWhen
  where?: string
}
export type DependsEdge = string | EdgeCond
/** 类型开放联合（第三方 manifest 词条直接进词表；字面量成员仅供自动补全） */
export type FlowNodeType =
  | 'process'
  | 'ai-task'
  | 'approval'
  | 'input'
  | 'tool'
  | 'agent'
  | 'mcp'
  | 'subflow'
  | (string & {})
export type FlowNodeStatus =
  | 'pending'
  | 'running'
  | 'interrupted'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'cancelled'
export type FlowRunStatus = 'running' | 'paused' | 'completed' | 'failed' | 'cancelled'

/** 调用方身份（帧 source 盖章不可自报）：user=客户端用户名 / agent=插件 target */
export type PrincipalKind = 'user' | 'agent'
export interface Principal {
  kind: PrincipalKind
  id: string
}

export type ReviewStatus = 'draft' | 'approved'

// ── Interrupt 统一原语（未公开的设计文档 D4/14B） ──

export type InterruptKind = 'approval' | 'input' | 'external'
export type DeliveryStatus = 'pending' | 'delivered'

export type FormFieldType = 'string' | 'number' | 'boolean' | 'enum' | 'secret'
export interface FormField {
  label?: string
  type: FormFieldType
  required?: boolean
  default?: unknown
  /** enum 候选值 */
  values?: string[]
  description?: string
}

/** 挂起登记（flow/getStatus 的 interrupts 段；requestInput/requestApproval 载荷同构） */
export interface InterruptRecord {
  kind: InterruptKind
  /** input：待填字段定义（仅未供值字段——预填即已填） */
  formSchema?: Record<string, FormField>
  message: string
  /** approval：指定审批人（指定即收窄解析权 -32084） */
  approver?: string
  approverConstraint?: 'user' | 'agent'
  delivery: DeliveryStatus
  requestedAt: string
  resolvedBy?: Principal
}

/** flow/requestInput 入站 Request 载荷（人通道调用化，14B） */
export interface RequestInputPayload {
  flowRunId: string
  nodeId: string
  label: string
  message: string
  formSchema: Record<string, FormField>
}

/** flow/requestApproval 入站 Request 载荷 */
export interface RequestApprovalPayload {
  flowRunId: string
  nodeId: string
  label: string
  message: string
  approverConstraint?: 'user' | 'agent'
}

// ── input 段类型（类型专属字段；14C2 起由 NodeTypeDef 描述符驱动表单） ──

/** process：taskRef 与内联 command 二选一（v1 ref 更名） */
export interface ProcessNodeInput {
  taskRef?: string
  command?: string
  args?: string[]
  cwd?: string
  env?: Record<string, string>
}

export interface AiTaskNodeInput {
  prompt: string
  model?: string
  permissionMode?: string
  retry?: number
}

export interface ApprovalNodeInput {
  message: string
}

export type FlowNodeInput = ProcessNodeInput | AiTaskNodeInput | ApprovalNodeInput

export interface OutputDecl {
  description?: string
  from?: 'stdout'
  pattern?: string
  schema?: unknown
}

/** 节点 = 公共信封 + input 段（格式 v2）；值形态 = 字面量 | `&{}` 表达式 */
export interface FlowNode {
  id: string
  type: FlowNodeType
  label: string
  description?: string
  dependsOn?: DependsEdge[]
  /** 汇合（⑫）：all（默认糖）/ any / 布尔表达式（&{edge.<依赖id>} 操作数） */
  join?: 'all' | 'any' | (string & {})
  input: FlowNodeInput & Record<string, unknown>
  outputs?: Record<string, OutputDecl>
}

/** 资产化流程的边界契约（expose）：inputs 参数面 + outputs 暴露面（14F 前编辑面先落地） */
export interface ExposeDecl {
  inputs?: Record<string, { from: string; required?: boolean; description?: string }>
  outputs?: Record<string, { from: string; description?: string }>
}

export interface FlowDefinition {
  /** 格式版本（v2 起；缺省 = v1 由后端迁移） */
  formatVersion?: number
  id: string
  label: string
  description?: string
  /** vars Value 化（v2）：字符串值无缝兼容 */
  vars?: Record<string, unknown>
  expose?: ExposeDecl
  nodes: FlowNode[]
  // ── DefinitionMeta（版本元数据，不进 digest）──
  createdBy?: Principal
  reviewStatus?: ReviewStatus
  reviewedAt?: string
  reviewedBy?: string
  version?: number
}

export interface FlowNodeInfo {
  nodeId: string
  label: string
  type: FlowNodeType
  status: FlowNodeStatus
  runId?: string
  outputs?: unknown
  dependsOn: DependsEdge[]
  /** running 节点剩余超时预算秒（⑮：getStatus/通知携带；无预算节点不带） */
  timeoutRemainingSecs?: number
}

export interface FlowRunInfo {
  flowRunId: string
  flowId: string
  status: FlowRunStatus
  open: boolean
  /** 创建时快照的工作区根（评审 P4） */
  rootPath: string
  /** 调用方身份（帧 source 盖章，未公开的设计文档 D7） */
  principal: Principal
  /** 代理用户声明（仅挂起调用路由，不参与权限闸） */
  onBehalfOf?: string
  /** 挂起登记（flow/getStatus 携带；通知帧省略） */
  interrupts?: Record<string, InterruptRecord>
  nodes: FlowNodeInfo[]
  startedAt: string
  finishedAt?: string
  file?: string
}

  /** 历史详情（flow/getRun 返回；评审 S9）：FlowRunInfo + 节点级 outputs 全量/stdoutTail + 摘要指纹 */
export interface FlowRunHistoryEntry extends FlowRunInfo {
  nodes: (FlowNodeInfo & { outputs?: unknown; stdoutTail?: string; error?: string })[]
  flowSnapshotDigest?: string
}

/** 全局流程库来源标注（软件级模板库 data/flows；引入项目时后端剥离） */
export type FlowOrigin = 'builtin' | 'user'

export interface GlobalFlowDefinition extends FlowDefinition {
  origin?: FlowOrigin
}

/** NodeTypeDef 四问结构的字段声明（input.fields 值；与后端 FieldDecl 同构） */
export interface NodeFieldDecl {
  label?: string
  description?: string
  type: string // string|number|boolean|enum|object|array|form（未知类型控件侧宽松）
  required?: boolean
  default?: unknown
  /** enum 候选（type=enum） */
  enum?: string[]
}

/** invoke 单元流水投影（编辑器类型卡/能力预览；paramsMap 等执行细节不透出） */
export interface InvokeUnitDecl {
  engine: 'sync' | 'async' | 'interrupt' | (string & {})
  execute: { target: string; method: string }
  reconcile?: { target: string; method: string }
  cancel?: { target: string; method: string }
}

/**
 * flow/nodeTypes 词条（v2 全量描述符——Lane D 起后端透出 label/description/
 * available/fields 全属性/invoke/timeout；旧字段 type/fields/builtinOutputs 保留兼容）
 */
export interface NodeTypeSignature {
  type: FlowNodeType
  label?: string
  description?: string
  /** false = 词条展示但禁用（mcp/subflow 等实施后置类型） */
  available?: boolean
  fields: Record<string, NodeFieldDecl & Record<string, unknown>>
  builtinOutputs: Record<string, string>
  invoke?: InvokeUnitDecl[]
  timeout?: { default?: unknown; max?: unknown }
}

// ── flow/validateDefinition（14E-C2：编辑器校验循环权威 + 能力清单源） ──

/** 结构化校验问题：path 定位画布元素（nodes.<id>[.input.<字段>]|nodes.<id>.join|nodes.<id>.dependsOn[<上游>]|flow[.id|.nodes]） */
export interface ValidationIssue {
  path: string
  code: number | string
  message: string
}

/** 能力清单（draft 门审批卡渲染——评审 A8）：invoke 单元 target/method 全集 */
export interface CapabilityEntry {
  node: string
  target: string
  method: string
}

/** 版本链元数据（flow/listVersions；digest 变化才产生版本） */
export interface FlowVersionMeta {
  version: number
  digest: string
  label: string
  createdBy: Principal
  reviewStatus?: ReviewStatus
  nodes: number
}

export const flowApi = {
  list: (rootPath: string): Promise<{ flows: FlowDefinition[] }> =>
    rpcClient.call('#core-flow', 'flow/list', { rootPath }),
  get: (flowId: string, rootPath: string): Promise<FlowDefinition> =>
    rpcClient.call('#core-flow', 'flow/get', { flowId, rootPath }),
  import: (definition: FlowDefinition, rootPath: string): Promise<{ flowId: string }> =>
    rpcClient.call('#core-flow', 'flow/import', { definition, rootPath }),
  delete: (flowId: string, rootPath: string) =>
    rpcClient.call('#core-flow', 'flow/delete', { flowId, rootPath }),
  run: (
    flowId: string,
    rootPath: string,
    file?: string,
    opts?: {
      open?: boolean
      /** input 节点预填（预填即已填：已供值字段不等人、全填直过） */
      inputs?: Record<string, unknown>
      /** 代理用户声明（插件会话属主；仅挂起调用路由，不参与权限闸） */
      onBehalfOf?: string
    },
  ): Promise<{ flowRunId: string }> =>
    rpcClient.call('#core-flow', 'flow/run', { flowId, rootPath, file, ...opts }),
  stop: (flowRunId: string) => rpcClient.call('#core-flow', 'flow/stop', { flowRunId }),
  pause: (flowRunId: string) => rpcClient.call('#core-flow', 'flow/pause', { flowRunId }),
  resume: (flowRunId: string) => rpcClient.call('#core-flow', 'flow/resume', { flowRunId }),
  getStatus: (flowRunId: string): Promise<FlowRunInfo> =>
    rpcClient.call('#core-flow', 'flow/getStatus', { flowRunId }),
  listRuns: (rootPath: string, flowId?: string): Promise<{ runs: FlowRunHistoryEntry[] }> =>
    rpcClient.call('#core-flow', 'flow/listRuns', { rootPath, flowId }),
  getRun: (flowRunId: string, rootPath: string): Promise<FlowRunHistoryEntry> =>
    rpcClient.call('#core-flow', 'flow/getRun', { flowRunId, rootPath }),
  deleteRun: (flowRunId: string, rootPath: string) =>
    rpcClient.call('#core-flow', 'flow/deleteRun', { flowRunId, rootPath }),
  resolveApproval: (flowRunId: string, nodeId: string, approved: boolean, comment?: string) =>
    rpcClient.call('#core-flow', 'flow/resolveApproval', { flowRunId, nodeId, approved, comment }),
  /** input 挂起恢复：表单校验失败 -32602 不消费挂起；-32082 已被其他客户端处理 */
  resolveInput: (flowRunId: string, nodeId: string, values: Record<string, unknown>) =>
    rpcClient.call('#core-flow', 'flow/resolveInput', { flowRunId, nodeId, values }),
  nodeTypes: (): Promise<{ nodeTypes: NodeTypeSignature[] }> =>
    rpcClient.call('#core-flow', 'flow/nodeTypes', {}),
  /** 定义校验（collect-all 结构化问题清单 + 能力清单——编辑器校验循环/draft 门审批卡） */
  validateDefinition: (
    definition: FlowDefinition | string,
  ): Promise<{ ok: boolean; issues: ValidationIssue[]; capabilities: CapabilityEntry[] }> =>
    rpcClient.call('#core-flow', 'flow/validateDefinition', { definition }),
  /** 版本链元数据列表（倒序；当前版 = 最大号） */
  listVersions: (flowId: string, rootPath: string): Promise<{ versions: FlowVersionMeta[] }> =>
    rpcClient.call('#core-flow', 'flow/listVersions', { flowId, rootPath }),
  /** 取单个版本快照定义 */
  getVersion: (flowId: string, version: number, rootPath: string): Promise<FlowDefinition> =>
    rpcClient.call('#core-flow', 'flow/getVersion', { flowId, version, rootPath }),
  /** v1 定义一次性迁移（D12；lazy 触发外的显式入口） */
  upgradeDefs: (rootPath: string): Promise<{ upgraded: number; failed: string[] }> =>
    rpcClient.call('#core-flow', 'flow/upgradeDefs', { rootPath }),
  // ── 全局流程库（软件级模板库 data/flows，未公开的设计文档） ──
  /** 列出全局流程（origin 标注来源：builtin=随软件分发 / user=用户保存） */
  listGlobal: (): Promise<{ flows: GlobalFlowDefinition[] }> =>
    rpcClient.call('#core-flow', 'flow/listGlobal', {}),
  /** 引入全局模板到项目（复制语义：引入后与全局库解耦；同 id 冲突传 newId 改名） */
  importFromGlobal: (
    flowId: string,
    rootPath: string,
    opts?: { newId?: string; newLabel?: string },
  ): Promise<{ flowId: string }> =>
    rpcClient.call('#core-flow', 'flow/importFromGlobal', { flowId, rootPath, ...opts }),
}

// ── 通知订阅（评审 P4：通知均 rootPath 定向，前端订阅方式与广播无差异） ──

export function onFlowStatusChanged(cb: (info: FlowRunInfo) => void): () => void {
  return rpcClient.onNotification('flow/onFlowStatusChanged', (params) => {
    cb(params as FlowRunInfo)
  })
}


export function onFlowsChanged(cb: (p: { flows: FlowDefinition[] }) => void): () => void {
  return rpcClient.onNotification('flow/onFlowsChanged', (params) => {
    cb(params as any)
  })
}
