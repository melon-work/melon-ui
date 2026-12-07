// #core-task Mock 处理器
//
// 设计依据：未公开的设计文档 §6.2 + 阶段10 未公开的设计文档 §3/§5
// 修正：Base64 编解码统一用 @/api/terminal 的 bytesToBase64（字节级，不用 btoa(unescape) hack）
//
// 阶段10：task/run 一律创建 mock DagRun（无依赖=单节点 DAG），返回 {dagRunId, runIds}
// （runIds 仅首波就绪节点）；剧本化 setTimeout 链驱动节点推进，经桥接广播
// task/onStatusChanged + task/onDagStatusChanged。
//
// 失败剧本约定：节点 taskId 以 'fail-' 前缀者运行失败（exitCode=1），
// 触发后继级联 skipped（fail-build / fail-test 为内置失败链演示任务）。

import { bytesToBase64 } from '@/api/terminal'
import type { DagRunInfo, NodeStatus, TaskDefinition } from '@/api/task'

// 内置 mock 任务表（阶段10：含 clean→build→test 依赖链 + 无依赖 lint + fail-* 失败链）
// 与真实后端契约一致：type 封闭词汇表 'process'；presentation 无 panel（D11）
const MOCK_TASK_SEED: TaskDefinition[] = [
  {
    id: 'build',
    label: '构建项目',
    type: 'process',
    command: 'cargo',
    args: ['build'],
    cwd: '${workspaceFolder}',
    group: 'build',
    presentation: { focus: false, clear: true },
    dependsOn: ['clean'],
  },
  {
    id: 'test',
    label: '运行测试',
    type: 'process',
    command: 'cargo',
    args: ['test'],
    cwd: '${workspaceFolder}',
    group: 'test',
    presentation: { focus: false, clear: true },
    dependsOn: ['build'],
  },
  {
    id: 'run',
    label: '运行项目',
    type: 'process',
    command: 'cargo',
    args: ['run'],
    cwd: '${workspaceFolder}',
    group: 'run',
    presentation: { focus: true, clear: false },
  },
  {
    id: 'clean',
    label: '清理构建',
    type: 'process',
    command: 'cargo',
    args: ['clean'],
    cwd: '${workspaceFolder}',
    group: 'build',
    presentation: { focus: false, clear: true },
  },
  {
    id: 'lint',
    label: '代码检查',
    type: 'process',
    command: 'cargo',
    args: ['clippy'],
    cwd: '${workspaceFolder}',
    group: 'build',
    presentation: { focus: false, clear: true },
  },
  {
    id: 'watch',
    label: '监视模式（长运行）',
    type: 'process',
    command: 'cargo',
    args: ['watch'],
    cwd: '${workspaceFolder}',
    group: 'run',
    presentation: { focus: true, clear: false },
  },
  // 失败剧本链：fail-build 运行失败 → fail-test 级联 skipped
  {
    id: 'fail-build',
    label: '构建（失败剧本）',
    type: 'process',
    command: 'cargo',
    args: ['build'],
    cwd: '${workspaceFolder}',
    group: 'build',
    presentation: { focus: false, clear: true },
    dependsOn: ['clean'],
  },
  {
    id: 'fail-test',
    label: '测试（级联跳过剧本）',
    type: 'process',
    command: 'cargo',
    args: ['test'],
    cwd: '${workspaceFolder}',
    group: 'test',
    presentation: { focus: false, clear: true },
    dependsOn: ['fail-build'],
  },
]

// 可变任务表（task/import upsert 写入；key = taskId）
const mockTaskDefs = new Map<string, TaskDefinition>(MOCK_TASK_SEED.map((t) => [t.id, t]))

/** 节点推进步长（ms）：running → 终态的剧本间隔 */
const DAG_STEP_MS = 120

/** 长运行任务（stopDag 剧本用）：完成时点拉长到 5s，保证停止窗口确定性 */
const LONG_RUNNING_TASKS = new Set(['watch'])
const LONG_STEP_MS = 5000

interface MockRunInfo {
  runId: string
  taskId: string
  taskLabel: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  exitCode: number | null
  startedAt: number
  finishedAt: number | null
  dagRunId?: string
}

interface MockDagNode {
  taskId: string
  label: string
  status: NodeStatus
  runId: string | null
  dependsOn: string[]
}

interface MockDagRun {
  info: {
    dagRunId: string
    rootTaskId: string
    status: 'running' | 'completed' | 'failed' | 'cancelled'
    nodes: MockDagNode[]
    startedAt: number
    finishedAt: number | null
  }
  /** 剧本定时器（stopDag 时清理） */
  timers: ReturnType<typeof setTimeout>[]
}

let mockRunCounter = 0
let mockDagCounter = 0
const mockRunningTasks = new Map<string, MockRunInfo>()
const mockDagRuns = new Map<string, MockDagRun>()

// Mock 通知回调
const mockTaskStatusCallbacks = new Set<(params: MockRunInfo) => void>()
const mockTaskOutputCallbacks = new Set<(params: any) => void>()
const mockDagStatusCallbacks = new Set<(params: DagRunInfo) => void>()

function emitMockTaskStatus(info: MockRunInfo): void {
  for (const cb of mockTaskStatusCallbacks) cb(info)
}

function emitMockTaskOutput(runId: string, taskId: string, text: string): void {
  const encoded = bytesToBase64(new TextEncoder().encode(text))
  for (const cb of mockTaskOutputCallbacks) {
    cb({ runId, taskId, data: encoded, stream: 'stdout' })
  }
}

/** 广播全量 DagRunInfo 快照（克隆，避免订阅方收集到同一对象的后续突变） */
function emitMockDagStatus(dag: MockDagRun): void {
  const snapshot = JSON.parse(JSON.stringify(dag.info)) as DagRunInfo
  for (const cb of mockDagStatusCallbacks) cb(snapshot)
}

/** 订阅 Mock 任务状态变更（client.ts Mock 模式桥接到 task/onStatusChanged） */
export function subscribeMockTaskStatus(cb: (params: MockRunInfo) => void): () => void {
  mockTaskStatusCallbacks.add(cb)
  return () => mockTaskStatusCallbacks.delete(cb)
}

/** 订阅 Mock 任务输出（client.ts Mock 模式桥接到 task/onOutput） */
export function subscribeMockTaskOutput(cb: (params: any) => void): () => void {
  mockTaskOutputCallbacks.add(cb)
  return () => mockTaskOutputCallbacks.delete(cb)
}

/** 订阅 Mock DAG 状态变更（阶段10，桥接到 task/onDagStatusChanged） */
export function subscribeMockDagStatus(cb: (params: DagRunInfo) => void): () => void {
  mockDagStatusCallbacks.add(cb)
  return () => mockDagStatusCallbacks.delete(cb)
}

export function listMock(): { tasks: TaskDefinition[] } {
  return { tasks: Array.from(mockTaskDefs.values()) }
}

// ── 阶段10：DAG 编排 ──

type ClosureResult = { order: string[] } | { error: { code: number; message: string } }

/** 依赖闭包收集 + DFS 三色环检测（对齐后端 collect_dependency_closure，返回拓扑序：依赖在前） */
function collectClosure(rootTaskId: string): ClosureResult {
  const order: string[] = []
  const state = new Map<string, 'white' | 'gray' | 'black'>()

  function visit(id: string, chain: string[]): { code: number; message: string } | null {
    const mark = state.get(id) ?? 'white'
    if (mark === 'black') return null
    if (mark === 'gray') {
      return { code: -32051, message: `依赖成环: ${[...chain, id].join(' → ')}` }
    }
    const def = mockTaskDefs.get(id)
    if (!def) {
      return { code: -32602, message: `dependsOn 引用未知任务: ${id}` }
    }
    state.set(id, 'gray')
    for (const dep of def.dependsOn ?? []) {
      const err = visit(dep, [...chain, id])
      if (err) return err
    }
    state.set(id, 'black')
    order.push(id)
    return null
  }

  const err = visit(rootTaskId, [])
  if (err) return { error: err }
  return { order }
}

export function runMock(
  params: any,
): { dagRunId: string; runIds: Record<string, string> } | { error: { code: number; message: string } } {
  const taskId = params?.taskId
  if (!mockTaskDefs.has(taskId)) return { error: { code: -32032, message: '任务不存在' } }

  const closure = collectClosure(taskId)
  if ('error' in closure) return closure

  const dagRunId = `mock-dag-${++mockDagCounter}`
  const dag: MockDagRun = {
    info: {
      dagRunId,
      rootTaskId: taskId,
      status: 'running',
      nodes: closure.order.map((id) => {
        const def = mockTaskDefs.get(id)!
        return {
          taskId: id,
          label: def.label,
          status: 'pending' as NodeStatus,
          runId: null,
          dependsOn: [...(def.dependsOn ?? [])],
        }
      }),
      startedAt: Date.now(),
      finishedAt: null,
    },
    timers: [],
  }
  mockDagRuns.set(dagRunId, dag)

  // 先广播 DagRun running（全节点 pending），再启动首波就绪节点（对齐后端 §5.1 步骤5/6）
  emitMockDagStatus(dag)
  const runIds: Record<string, string> = {}
  for (const node of dag.info.nodes) {
    if (node.dependsOn.length === 0) {
      runIds[node.taskId] = startMockNode(dag, node)
    }
  }
  return { dagRunId, runIds }
}

/** 启动单个节点：置 running + 广播节点/DAG 状态 + 调度剧本完成 */
function startMockNode(dag: MockDagRun, node: MockDagNode): string {
  const runId = `mock-run-${++mockRunCounter}`
  node.status = 'running'
  node.runId = runId

  const runInfo: MockRunInfo = {
    runId,
    taskId: node.taskId,
    taskLabel: node.label,
    status: 'running',
    exitCode: null,
    startedAt: Date.now(),
    finishedAt: null,
    dagRunId: dag.info.dagRunId,
  }
  mockRunningTasks.set(runId, runInfo)
  emitMockTaskStatus(runInfo)
  emitMockDagStatus(dag)

  // 剧本输出（半程时点发一轮）；行尾补 \n 模拟真实子进程字节流
  //（OutputView 按行缓冲消费，无换行的 chunk 会被当作未完成的行积压）
  const stepMs = LONG_RUNNING_TASKS.has(node.taskId) ? LONG_STEP_MS : DAG_STEP_MS
  const outputLines = getMockOutput(node.taskId)
  const outTimer = setTimeout(() => {
    for (const line of outputLines) emitMockTaskOutput(runId, node.taskId, line + '\n')
  }, stepMs / 2)
  dag.timers.push(outTimer)

  // 剧本完成：fail- 前缀节点失败，其余成功
  const failTimer = setTimeout(() => finishMockNode(dag, node), stepMs)
  dag.timers.push(failTimer)

  return runId
}

/** 节点终态 → 推进 DAG（就绪后继启动 / 失败级联 skipped）→ 终态判定（对齐后端 §5.3/§5.5） */
function finishMockNode(dag: MockDagRun, node: MockDagNode): void {
  // stopDag 已清定时器；防御：节点/DAG 已非运行态则不推进
  if (dag.info.status !== 'running' || node.status !== 'running') return

  const failed = node.taskId.startsWith('fail-')
  node.status = failed ? 'failed' : 'completed'

  const runInfo = node.runId ? mockRunningTasks.get(node.runId) : undefined
  if (runInfo) {
    const finished: MockRunInfo = {
      ...runInfo,
      status: node.status as 'completed' | 'failed',
      exitCode: failed ? 1 : 0,
      finishedAt: Date.now(),
    }
    mockRunningTasks.delete(runInfo.runId)
    emitMockTaskStatus(finished)
  }

  if (failed) {
    cascadeSkipMock(dag)
  } else {
    // 启动就绪后继：pending 且 dependsOn 全部 completed
    for (const n of dag.info.nodes) {
      if (
        n.status === 'pending' &&
        n.dependsOn.every((d) => dag.info.nodes.find((x) => x.taskId === d)?.status === 'completed')
      ) {
        startMockNode(dag, n)
      }
    }
  }
  finalizeMockDag(dag)
  emitMockDagStatus(dag)
}

/** 级联跳过：任一依赖为 failed|skipped|cancelled 的 pending 节点置 skipped，迭代至不动点 */
function cascadeSkipMock(dag: MockDagRun): void {
  const terminal: NodeStatus[] = ['failed', 'skipped', 'cancelled']
  let changed = true
  while (changed) {
    changed = false
    for (const n of dag.info.nodes) {
      if (
        n.status === 'pending' &&
        n.dependsOn.some((d) => terminal.includes(dag.info.nodes.find((x) => x.taskId === d)?.status as NodeStatus))
      ) {
        n.status = 'skipped'
        changed = true
      }
    }
  }
}

/** DagRun 终态规则（D5）：无 pending/running 时收尾 */
function finalizeMockDag(dag: MockDagRun): void {
  if (dag.info.status !== 'running') return
  if (dag.info.nodes.some((n) => n.status === 'pending' || n.status === 'running')) return
  dag.info.status = dag.info.nodes.some((n) => n.status === 'cancelled')
    ? 'cancelled'
    : dag.info.nodes.some((n) => n.status === 'failed' || n.status === 'skipped')
      ? 'failed'
      : 'completed'
  dag.info.finishedAt = Date.now()
}

export function stopMock(params: any): Record<string, never> {
  const run = mockRunningTasks.get(params?.runId)
  if (run) {
    const cancelled: MockRunInfo = {
      ...run,
      status: 'cancelled',
      finishedAt: Date.now(),
    }
    mockRunningTasks.delete(params.runId)
    emitMockTaskStatus(cancelled)

    // 节点级停止：所属 DagRun 级联 skipped + 终态判定（对齐后端 §5.4）
    const dag = run.dagRunId ? mockDagRuns.get(run.dagRunId) : undefined
    if (dag && dag.info.status === 'running') {
      const node = dag.info.nodes.find((n) => n.runId === run.runId)
      if (node && node.status === 'running') {
        node.status = 'cancelled'
        cascadeSkipMock(dag)
        finalizeMockDag(dag)
        emitMockDagStatus(dag)
      }
    }
  }
  return {}
}

export function getStatusMock(params: any): MockRunInfo | { error: { code: number; message: string } } {
  return mockRunningTasks.get(params?.runId) || { error: { code: -32035, message: '运行实例不存在' } }
}

export function getOutputMock(params: any): { output: string; truncated: boolean } | { error: { code: number; message: string } } {
  // mock：runId 不在 DagRun 节点表 → -32602（与后端契约一致）；
  // 输出为剧本产物（历史回放演示：点击运行历史条目可见内容）
  const run = mockRunsForOutput().find((r) => r.runId === params?.runId)
  if (!run) {
    return { error: { code: -32602, message: `任务运行不存在: ${params?.runId}` } }
  }
  return { output: getMockOutput(run.taskId).join('\n'), truncated: false }
}

function mockRunsForOutput(): { runId: string; taskId: string }[] {
  // 借道 listDags 的内存 run 表（runId→taskId 映射一致）；避免再暴露内部结构
  return (listDagsMock().dags || []).flatMap((d) =>
    d.nodes.filter((n) => n.runId).map((n) => ({ runId: n.runId!, taskId: n.taskId })),
  )
}

export function getRunningMock(): { runs: MockRunInfo[] } {
  return { runs: Array.from(mockRunningTasks.values()) }
}

export function reloadMock(): { tasks: TaskDefinition[] } {
  return { tasks: Array.from(mockTaskDefs.values()) }
}

// ── 阶段10新增 RPC ──

const ILLEGAL_TASK_ID_CHARS = ['/', '\\', ':', '*', '?', '"', '<', '>', '|']

/** task/import：校验 + upsert 内存任务表（对齐后端 handle_import 校验规则） */
export function importMock(params: any): { taskId: string } | { error: { code: number; message: string } } {
  const def = params?.definition
  const invalid = (message: string) => ({ error: { code: -32602, message } })
  if (!def || typeof def !== 'object') return invalid('definition 校验失败: 非对象')
  if (def.type !== undefined && def.type !== 'process') return invalid(`未知任务类型: ${def.type}`)
  if (typeof def.label !== 'string' || def.label === '' || typeof def.command !== 'string' || def.command === '') {
    return invalid('label/command 不能为空')
  }
  if (typeof def.id !== 'string' || def.id === '' || ILLEGAL_TASK_ID_CHARS.some((c) => def.id.includes(c))) {
    return invalid('taskId 为空或含非法字符（/ \\ : * ? " < > |）')
  }
  const normalized: TaskDefinition = {
    type: 'process',
    args: [],
    ...def,
    dependsOn: Array.isArray(def.dependsOn) ? [...def.dependsOn] : [],
  }
  mockTaskDefs.set(def.id, normalized)
  return { taskId: def.id }
}

/** task/stopDag：清定时器 + running/pending 节点 cancelled + DagRun cancelled */
export function stopDagMock(params: any): Record<string, never> | { error: { code: number; message: string } } {
  const dag = mockDagRuns.get(params?.dagRunId)
  if (!dag) return { error: { code: -32050, message: `DAG 运行实例不存在: ${params?.dagRunId}` } }
  if (dag.info.status !== 'running') return {} // 终态幂等

  for (const t of dag.timers) clearTimeout(t)
  dag.timers = []

  for (const node of dag.info.nodes) {
    if (node.status === 'running') {
      node.status = 'cancelled'
      const runInfo = node.runId ? mockRunningTasks.get(node.runId) : undefined
      if (runInfo) {
        const cancelled: MockRunInfo = { ...runInfo, status: 'cancelled', finishedAt: Date.now() }
        mockRunningTasks.delete(runInfo.runId)
        emitMockTaskStatus(cancelled)
      }
    } else if (node.status === 'pending') {
      node.status = 'cancelled'
    }
  }
  dag.info.status = 'cancelled'
  dag.info.finishedAt = Date.now()
  emitMockDagStatus(dag)
  return {}
}

export function getDagStatusMock(params: any): DagRunInfo | { error: { code: number; message: string } } {
  const dag = mockDagRuns.get(params?.dagRunId)
  if (!dag) return { error: { code: -32050, message: `DAG 运行实例不存在: ${params?.dagRunId}` } }
  return JSON.parse(JSON.stringify(dag.info)) as DagRunInfo
}

export function listDagsMock(): { dags: DagRunInfo[] } {
  return {
    dags: Array.from(mockDagRuns.values()).map((d) => JSON.parse(JSON.stringify(d.info)) as DagRunInfo),
  }
}

function getMockOutput(taskId: string): string[] {
  const outputs: Record<string, string[]> = {
    build: [
      '   Compiling melon-sys v0.1.0 (/mock/project)',
      '    Finished dev [unoptimized + debuginfo] target(s) in 2.34s',
    ],
    test: [
      'running 12 tests',
      'test tests::it_works ... ok',
      'test result: ok. 12 passed; 0 failed',
    ],
    run: [
      '    Finished dev [unoptimized + debuginfo] target(s) in 0.5s',
      '     Running `target/debug/melon-sys`',
      '[INFO] Server started on 127.0.0.1:9001',
    ],
    clean: ['Removed 128 files, 45.6MB'],
    lint: ['    Checking melon-sys v0.1.0 (/mock/project)', '    Finished: no warnings'],
    'fail-build': ['error[E0432]: unresolved import `melon::missing`', 'error: could not compile `melon-sys`'],
    'fail-test': ['(skipped: upstream failed)'],
  }
  return outputs[taskId] || ['(no output)']
}
