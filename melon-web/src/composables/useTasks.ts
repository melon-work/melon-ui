// useTasks —— 阶段10 任务系统 composable（未公开的设计文档 §2）
//
// 模块级响应式单例（沿用 usePluginManager 模式）：
// - tasks：项目任务（task/list）
// - dags：dagRunId → 最新 DagRunInfo（onDagStatusChanged 全量 upsert，终态保留供历史展示）
// - exitCodes：runId → 终态退出码（onTaskStatusChanged 捕获，D12-2 运行历史行展示用）
// - genericTasks：通用任务库（#core-config 直连，tasks/generic/ 前缀，shared scope）
//
// schema 校验（saveGeneric/importGeneric 前置，防脏数据进库）：
// id 非空且不含 /\:*?"<>|、label/command 非空、args string[]、dependsOn string[]、
// type 仅 'process'。校验失败抛错（表单内联展示），不发 RPC。

import { reactive } from 'vue'
import {
  taskApi,
  onDagStatusChanged,
  onTaskStatusChanged,
  type TaskDefinition,
  type DagRunInfo,
} from '@/api/task'
import { genericTaskApi, onGenericTaskChanged } from '@/api/config'
import { emitPanelAction, emitViewAction } from './useEventBus'

const state = reactive({
  tasks: [] as TaskDefinition[], // 项目任务（task/list）
  dags: new Map<string, DagRunInfo>(), // dagRunId → 最新 DagRunInfo
  exitCodes: new Map<string, number | null>(), // runId → 终态退出码（D12-2 历史行展示用）
  genericTasks: [] as TaskDefinition[], // 通用任务库
  /** 当前工作区根（workspace/opened 注入，小写归一）：运行历史按工作区隔离的过滤依据 */
  currentRootPath: '' as string,
  /** 当前工作区根（原始形态，未归一）：rootPath 显式必传契约（2026-09-17）的 RPC 注入源 */
  rawRootPath: '' as string,
  loading: false,
  error: '' as string,
})

/** 路径归一（分隔符统一 / + 小写）：Windows 下 \ 与 / 混用、大小写不定 */
function normalizeRoot(p: string): string {
  return p.replace(/\\/g, '/').toLowerCase()
}

/** DagRunInfo 是否属于当前工作区（无 rootPath 字段的旧后端数据不过滤，保持兼容） */
function isCurrentRoot(rootPath?: string): boolean {
  if (!rootPath || !state.currentRootPath) return true
  return normalizeRoot(rootPath) === state.currentRootPath
}

/**
 * 工作区切换（App.vue workspace/opened 处理器调用）：
 * 注入当前 root（归一 + 原始两份）并清空跨工作区残留的运行历史/退出码——
 * 切换项目后任务面板不再显示上一个项目的历史（rootPath 显式必传契约下按请求
 * root 服务，此处清空保证内存 Map 不残留 + 实时通知可按 root 过滤）。
 */
function setRootPath(root: string): void {
  const normalized = normalizeRoot(root || '')
  if (state.currentRootPath === normalized) return
  state.currentRootPath = normalized
  state.rawRootPath = root || ''
  state.dags.clear()
  state.exitCodes.clear()
}

/** 未开工作区的前置拦截（统一提示） */
const NO_WORKSPACE_MSG = '未打开工作区（rootPath 为空），请先在项目面板打开文件夹'
function requireRoot(): string | null {
  if (!state.rawRootPath) {
    state.error = NO_WORKSPACE_MSG
    return null
  }
  return state.rawRootPath
}

// 任务 id 禁用字符（与后端 task/import 校验对齐，前端前置拦截）
const FORBIDDEN_ID_CHARS = /[/\\:*?"<>|]/

/** TaskDefinition schema 校验：合法返回 null，非法返回中文错误信息（供表单内联报错） */
export function validateTaskDefinition(def: TaskDefinition): string | null {
  if (!def || typeof def.id !== 'string' || def.id.trim() === '') {
    return '任务 id 不能为空'
  }
  if (FORBIDDEN_ID_CHARS.test(def.id)) {
    return '任务 id 不能包含 / \\ : * ? " < > | 字符'
  }
  if (typeof def.label !== 'string' || def.label.trim() === '') {
    return '任务名称（label）不能为空'
  }
  if (typeof def.command !== 'string' || def.command.trim() === '') {
    return '任务命令（command）不能为空'
  }
  if (!Array.isArray(def.args) || !def.args.every((a) => typeof a === 'string')) {
    return '任务参数（args）必须是字符串数组'
  }
  if (
    def.dependsOn !== undefined &&
    (!Array.isArray(def.dependsOn) || !def.dependsOn.every((d) => typeof d === 'string'))
  ) {
    return '任务依赖（dependsOn）必须是字符串数组'
  }
  if (def.type !== undefined && def.type !== 'process') {
    return "任务类型（type）仅支持 'process'"
  }
  return null
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function useTasks() {
  /** 拉取项目任务列表（工作区注入后调用，App.vue 工作区加载链路） */
  async function refreshTasks(): Promise<void> {
    const root = requireRoot()
    if (!root) return
    state.loading = true
    try {
      const res = await taskApi.list(root)
      state.tasks = res.tasks
      state.error = ''
    } catch (e) {
      // 失败 warn 不阻塞
      state.error = errorMessage(e)
      console.warn('[Tasks] refreshTasks failed:', e)
    } finally {
      state.loading = false
    }
  }

  /** 拉取 DAG 运行实例列表（重连/打开视图时恢复；upsert 进 state.dags，按当前工作区过滤） */
  async function refreshDags(): Promise<void> {
    const root = requireRoot()
    if (!root) return
    try {
      const res = await taskApi.listDags(root)
      for (const dag of res.dags) {
        if (!isCurrentRoot(dag.rootPath)) continue
        state.dags.set(dag.dagRunId, dag)
      }
      state.error = ''
    } catch (e) {
      state.error = errorMessage(e)
      console.warn('[Tasks] refreshDags failed:', e)
    }
  }

  /** 拉取通用任务库 */
  async function refreshGeneric(): Promise<void> {
    try {
      state.genericTasks = await genericTaskApi.list()
      state.error = ''
    } catch (e) {
      state.error = errorMessage(e)
      console.warn('[Tasks] refreshGeneric failed:', e)
    }
  }

  /**
   * 执行任务（D12-1 统一入口）：运行前按任务 presentation 清空/聚焦输出面板
   * （逻辑自 RunView 搬入，TasksView/命令面板/未来 AI 触发共用同一运行行为）；
   * 成功后打开输出面板看输出（run 视图 D12-3 删除中，无 focus 时也开输出面板）。
   */
  async function runTask(
    taskId: string,
    file?: string,
  ): Promise<{ dagRunId: string; runIds: Record<string, string> }> {
    const root = requireRoot()
    if (!root) throw new Error(NO_WORKSPACE_MSG)
    const presentation = state.tasks.find((t) => t.id === taskId)?.presentation
    try {
      // presentation.clear：执行前清空输出面板
      // D11：presentation.panel 已废弃，目标恒为输出面板
      // 注意：panel-action 的 panel 字段用驼峰（bottomLeft/bottomRight）
      if (presentation?.clear) {
        emitPanelAction({ panel: 'bottomLeft', viewId: 'output', actionId: 'clear' })
      }
      // presentation.focus：聚焦输出面板
      // 注意：view-action 的 target 用连字符（bottom-left/bottom-right）
      // 用 action:'open' 而非 'focus'：handlePanelAction 只处理 open/toggle/close
      if (presentation?.focus) {
        emitViewAction({ viewId: 'output', action: 'open', target: 'bottom-left' })
      }
      const res = await taskApi.run(taskId, root, file)
      // D12：成功后打开输出面板（任务输出统一进输出面板，D11）
      emitViewAction({ viewId: 'output', action: 'open', target: 'bottom-left' })
      return res
    } catch (e) {
      state.error = errorMessage(e)
      throw e
    }
  }

  /** 停止整个 DAG 运行实例 */
  async function stopDag(dagRunId: string): Promise<void> {
    try {
      await taskApi.stopDag(dagRunId)
    } catch (e) {
      state.error = errorMessage(e)
      throw e
    }
  }

  /** 导入通用任务到项目（schema 校验前置；upsert 语义）→ refreshTasks */
  async function importGeneric(def: TaskDefinition): Promise<void> {
    const err = validateTaskDefinition(def)
    if (err) {
      state.error = err
      throw new Error(err)
    }
    const root = requireRoot()
    if (!root) throw new Error(NO_WORKSPACE_MSG)
    try {
      await taskApi.importTask(def, root)
    } catch (e) {
      state.error = errorMessage(e)
      throw e
    }
    await refreshTasks()
  }

  /** 保存通用任务（schema 校验前置）→ refreshGeneric */
  async function saveGeneric(def: TaskDefinition): Promise<void> {
    const err = validateTaskDefinition(def)
    if (err) {
      state.error = err
      throw new Error(err)
    }
    try {
      await genericTaskApi.save(def)
    } catch (e) {
      state.error = errorMessage(e)
      throw e
    }
    await refreshGeneric()
  }

  /** 删除通用任务（不影响已导入到项目的副本）→ refreshGeneric */
  async function removeGeneric(taskId: string): Promise<void> {
    try {
      await genericTaskApi.remove(taskId)
    } catch (e) {
      state.error = errorMessage(e)
      throw e
    }
    await refreshGeneric()
  }

  /**
   * 订阅任务系统通知，返回退订函数（注册/注销随 App 级订阅管理）。
   * - onTaskStatusChanged → state.exitCodes.set(runId, exitCode)（仅终态捕获，
   *   D12-2 供 TasksView 运行历史行展示退出码；RunView 删除后节点级订阅归本 composable）
   * - onDagStatusChanged → state.dags.set(info.dagRunId, info)（终态保留，供历史展示）
   * - onGenericTaskChanged → refreshGeneric()（跨客户端无感刷新）
   */
  function subscribe(): () => void {
    const offStatus = onTaskStatusChanged((info) => {
      if (info.status !== 'running') {
        state.exitCodes.set(info.runId, info.exitCode)
      }
    })
    const offDag = onDagStatusChanged((info) => {
      if (!isCurrentRoot(info.rootPath)) return
      state.dags.set(info.dagRunId, info)
    })
    const offGeneric = onGenericTaskChanged(() => {
      void refreshGeneric()
    })
    return () => {
      offStatus()
      offDag()
      offGeneric()
    }
  }

  return {
    state,
    setRootPath,
    refreshTasks,
    refreshDags,
    refreshGeneric,
    runTask,
    stopDag,
    importGeneric,
    saveGeneric,
    removeGeneric,
    subscribe,
  }
}

/** 测试辅助：重置模块级单例状态（对齐 usePluginManager._resetForTest 惯例） */
export function _resetForTest(): void {
  state.tasks = []
  state.dags.clear()
  state.exitCodes.clear()
  state.genericTasks = []
  state.currentRootPath = ''
  state.rawRootPath = ''
  state.loading = false
  state.error = ''
}
