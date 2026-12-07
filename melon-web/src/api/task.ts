// #core-task API 封装
//
// 设计依据：未公开的设计文档 §1.2 + 未公开的设计文档 §2.1
//
// rootPath 显式必传（2026-09-17 契约决策，与其他核心插件同口径）：
// composable 层从工作区状态取值注入，后端不再按调用方反查。

import { rpcClient } from './client'

export interface TaskDefinition {
  id: string
  label: string
  type?: 'process' // 阶段10新增：缺省 'process'，封闭词汇表
  command: string
  args: string[]
  cwd?: string
  env?: Record<string, string>
  group?: string
  presentation?: {
    focus: boolean
    clear: boolean
  } // D11：panel 字段废弃（输出统一进输出面板）
  dependsOn?: string[] // 阶段10新增：默认 []
}

export interface TaskRunInfo {
  runId: string
  taskId: string
  taskLabel: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  exitCode: number | null
  startedAt: number
  finishedAt: number | null
  sessionId?: string
  dagRunId?: string // 阶段10新增：所属 DAG 运行实例
}

export type NodeStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'cancelled'

export interface DagNodeInfo {
  taskId: string
  label: string
  status: NodeStatus
  runId: string | null
  dependsOn: string[]
}

export interface DagRunInfo {
  dagRunId: string
  rootTaskId: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  nodes: DagNodeInfo[]
  startedAt: number
  finishedAt: number | null
  rootPath?: string // 运行时快照的工作区根：前端跨工作区历史过滤（旧后端无此字段）
}

export const taskApi = {
  /** 列出所有可用任务（rootPath 显式必传） */
  list: async (rootPath: string): Promise<{ tasks: TaskDefinition[] }> =>
    rpcClient.call('#core-task', 'task/list', { rootPath }),

  /** 执行任务；file 为当前编辑器文件，用于解析任务中的 ${file} 变量。
   *  阶段10返回 {dagRunId, runIds}：runIds 仅含首波就绪节点（无依赖者）；后继 runId 经
   *  onDagStatusChanged 的 DagNodeInfo.runId 回填。调用方不得假定 runIds[taskId] 存在
   *  （运行带依赖任务时入口任务可能不在其中）。 */
  run: (taskId: string, rootPath: string, file?: string): Promise<{ dagRunId: string; runIds: Record<string, string> }> =>
    rpcClient.call('#core-task', 'task/run', { taskId, rootPath, file }),

  /** 停止任务 */
  stop: (runId: string) => rpcClient.call('#core-task', 'task/stop', { runId }),

  /** 查询任务状态 */
  getStatus: (runId: string): Promise<TaskRunInfo> =>
    rpcClient.call('#core-task', 'task/getStatus', { runId }),

  /** 查询所有运行中的任务 */
  getRunning: (): Promise<{ runs: TaskRunInfo[] }> =>
    rpcClient.call('#core-task', 'task/getRunning', {}),

  /** 重新加载任务配置 */
  reload: (rootPath: string): Promise<{ tasks: TaskDefinition[] }> =>
    rpcClient.call('#core-task', 'task/reload', { rootPath }),

  // ── 阶段10新增：DAG / 通用任务快照 ──

  /** 导入任务快照（upsert 语义，写 .melon/tasks/{taskId}.json） */
  importTask: (definition: TaskDefinition, rootPath: string): Promise<{ taskId: string }> =>
    rpcClient.call('#core-task', 'task/import', { definition, rootPath }),

  /** 停止整个 DAG 运行实例 */
  stopDag: (dagRunId: string) => rpcClient.call('#core-task', 'task/stopDag', { dagRunId }),

  /** 查询 DAG 运行状态 */
  getDagStatus: (dagRunId: string): Promise<DagRunInfo> =>
    rpcClient.call('#core-task', 'task/getDagStatus', { dagRunId }),

  /** 列出所有 DAG 运行实例（按 rootPath 过滤） */
  listDags: (rootPath: string): Promise<{ dags: DagRunInfo[] }> =>
    rpcClient.call('#core-task', 'task/listDags', { rootPath }),

  /** 拉取运行输出缓冲（未公开的设计文档 §9.3：256KB 截尾回放；phase10 前端回放欠账通道，
   *  UI 接线按需——数据源在 #core-task 内存，重连后仍可取） */
  getOutput: (runId: string): Promise<{ output: string; truncated: boolean }> =>
    rpcClient.call('#core-task', 'task/getOutput', { runId }),
}

// ── 通知订阅辅助 ──

/** 订阅任务输出（data 为 Base64 编码） */
export function onTaskOutput(
  handler: (params: {
    runId: string
    taskId: string
    data: string
    stream: 'stdout' | 'stderr'
  }) => void,
): () => void {
  return rpcClient.onNotification('task/onOutput', (params) => {
    handler(params as any)
  })
}

/** 订阅任务状态变更 */
export function onTaskStatusChanged(handler: (params: TaskRunInfo) => void): () => void {
  return rpcClient.onNotification('task/onStatusChanged', (params) => {
    handler(params as TaskRunInfo)
  })
}

/** 订阅 DAG 运行状态变更（阶段10新增，携带全量 DagRunInfo） */
export function onDagStatusChanged(handler: (info: DagRunInfo) => void): () => void {
  return rpcClient.onNotification('task/onDagStatusChanged', (params) => {
    handler(params as DagRunInfo)
  })
}
