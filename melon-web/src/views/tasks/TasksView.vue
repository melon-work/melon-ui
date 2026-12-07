<template>
  <div class="tasks-view">
    <!-- 区块 1：项目任务（.melon/tasks） -->
    <section class="tasks-section">
      <div class="section-header" @click="projectOpen = !projectOpen">
        <span class="section-caret">{{ projectOpen ? '▾' : '▸' }}</span>
        <span class="section-title">项目任务（.melon/tasks）</span>
        <span class="section-count">{{ state.tasks.length }}</span>
      </div>
      <div v-if="projectOpen" class="section-body">
        <div v-if="state.tasks.length === 0" class="tasks-empty">
          暂无项目任务。可在下方「通用任务库」点击 [导入到项目] 从通用任务导入。
        </div>
        <div v-for="t in sortedProjectTasks" :key="t.id" class="task-row" :data-task-id="t.id">
          <div class="task-main">
            <span class="task-label">{{ t.label }}</span>
            <span class="task-id">{{ t.id }}</span>
          </div>
          <span v-if="t.dependsOn && t.dependsOn.length" class="task-deps">
            依赖: {{ t.dependsOn.join(', ') }}
          </span>
          <button class="task-btn task-run-btn" title="运行" @click="onRun(t)">▶ 运行</button>
        </div>
      </div>
    </section>

    <!-- 区块 2：运行历史（D12-2：running 置顶展开监控 + 终态折叠单行索引） -->
    <section class="tasks-section">
      <div class="section-header" @click="dagsOpen = !dagsOpen">
        <span class="section-caret">{{ dagsOpen ? '▾' : '▸' }}</span>
        <span class="section-title">运行历史</span>
        <span class="section-count">{{ sortedDags.length }}</span>
      </div>
      <div v-if="dagsOpen" class="section-body">
        <div v-if="sortedDags.length === 0" class="tasks-empty">暂无编排运行记录</div>
        <template v-for="dag in sortedDags" :key="dag.dagRunId">
          <!-- running：DAG 状态树（执行监控，保留原有展示） -->
          <div v-if="dag.status === 'running'" class="dag-card" :data-dag-id="dag.dagRunId">
            <div class="dag-header">
              <span class="dag-status" :class="`dag-${dag.status}`">{{ dagStatusIcon(dag.status) }}</span>
              <span class="dag-title">{{ dag.dagRunId }}（root: {{ dag.rootTaskId }}）</span>
              <span class="dag-status-text">{{ dag.status }}</span>
            </div>
            <div
              v-for="node in dag.nodes"
              :key="node.taskId"
              class="dag-node"
              :data-node-id="node.taskId"
              :data-node-status="node.status"
            >
              <span class="node-icon" :class="{ 'node-running': node.status === 'running' }">
                {{ nodeIcon(node.status) }}
              </span>
              <span class="node-label">{{ node.label }}</span>
              <span class="node-status">{{ node.status }}</span>
              <button
                v-if="node.status === 'running' && node.runId"
                class="task-btn node-stop-btn"
                title="停止该节点"
                @click="onStopNode(node.runId)"
              >■</button>
            </div>
            <div class="dag-footer">
              <button class="task-btn dag-stop-btn" @click="onStopDag(dag.dagRunId)">■ 停止整个编排</button>
            </div>
          </div>
          <!-- 终态：折叠单行（历史索引；点击回放该次运行的输出到输出面板） -->
          <div
            v-else
            class="hist-row"
            :class="`hist-${dag.status}`"
            :data-dag-id="dag.dagRunId"
            :data-dag-status="dag.status"
            title="点击回放该次运行的输出"
            @click="onOpenHistoryOutput(dag)"
          >
            <span class="dag-status" :class="`dag-${dag.status}`">{{ dagStatusIcon(dag.status) }}</span>
            <span class="hist-label">{{ rootLabel(dag) }}</span>
            <span v-if="dagExitCode(dag) != null" class="hist-exit">退出码 {{ dagExitCode(dag) }}</span>
            <span class="hist-time">{{ formatTime(dag.startedAt) }}</span>
            <button
              class="task-btn hist-rerun-btn"
              title="重新运行"
              @click.stop="onRerunDag(dag)"
            >↻</button>
          </div>
        </template>
      </div>
    </section>

    <!-- 区块 3：通用任务库（全局共享） -->
    <section class="tasks-section">
      <div class="section-header" @click="genericOpen = !genericOpen">
        <span class="section-caret">{{ genericOpen ? '▾' : '▸' }}</span>
        <span class="section-title">通用任务库（全局共享）</span>
        <span class="section-count">{{ state.genericTasks.length }}</span>
      </div>
      <div v-if="genericOpen" class="section-body">
        <div v-if="state.genericTasks.length === 0" class="tasks-empty">通用任务库为空</div>
        <template v-for="group in genericGroups" :key="group.name">
          <div v-if="group.name" class="task-group-header">
            <span class="group-name">{{ group.name }}</span>
            <span class="group-count">{{ group.tasks.length }}</span>
          </div>
          <div
            v-for="g in group.tasks"
            :key="g.id"
            class="task-row"
            :class="{ 'task-row-grouped': !!group.name }"
            :data-generic-id="g.id"
          >
            <div class="task-main">
              <span class="task-label">{{ g.label }}</span>
              <span class="task-id">{{ g.id }}</span>
            </div>
            <div class="generic-actions">
              <button class="task-btn generic-import-btn" @click="onImport(g)">导入到项目</button>
              <button class="task-btn generic-edit-btn" @click="openEditForm(g)">编辑</button>
              <button class="task-btn generic-delete-btn" @click="onDeleteGeneric(g)">删除</button>
            </div>
          </div>
        </template>
        <div class="section-footer">
          <button class="task-btn generic-new-btn" @click="openNewForm">+ 新建通用任务</button>
        </div>
      </div>
    </section>

    <!-- 新建/编辑通用任务表单（footer 自定义：校验失败不关窗） -->
    <ModalDialog v-model:visible="formVisible" :title="formEditing ? '编辑通用任务' : '新建通用任务'" width="420px">
      <div class="task-form">
        <label class="form-row">
          <span class="form-label">id</span>
          <input v-model="form.id" class="form-input" :readonly="formEditing" placeholder="唯一标识，如 lint" />
        </label>
        <label class="form-row">
          <span class="form-label">名称</span>
          <input v-model="form.label" class="form-input" placeholder="显示名称" />
        </label>
        <label class="form-row">
          <span class="form-label">命令</span>
          <input v-model="form.command" class="form-input" placeholder="如 cargo / npm" />
        </label>
        <label class="form-row">
          <span class="form-label">参数</span>
          <input v-model="form.args" class="form-input" placeholder="逗号分隔，如 run, lint" />
        </label>
        <label class="form-row">
          <span class="form-label">工作目录</span>
          <input v-model="form.cwd" class="form-input" placeholder="可选，如 ${workspaceFolder}" />
        </label>
        <label class="form-row form-row-top">
          <span class="form-label">环境变量</span>
          <textarea v-model="form.env" class="form-input form-textarea" placeholder="k=v 逐行，可留空"></textarea>
        </label>
        <label class="form-row">
          <span class="form-label">分组</span>
          <input v-model="form.group" class="form-input" placeholder="可选，按工具链分组，如 rust / node / git" />
        </label>
        <label class="form-row">
          <span class="form-label">依赖</span>
          <input v-model="form.dependsOn" class="form-input" placeholder="依赖的任务 id，逗号分隔" />
        </label>
        <div class="form-row">
          <span class="form-label">呈现</span>
          <span class="form-checks">
            <label><input v-model="form.focus" type="checkbox" /> 聚焦输出面板</label>
            <label><input v-model="form.clear" type="checkbox" /> 运行前清空输出</label>
          </span>
        </div>
        <div v-if="formError" class="form-error">{{ formError }}</div>
      </div>
      <template #footer>
        <button class="dialog-btn primary" @click="onSaveForm">保存</button>
        <button class="dialog-btn" @click="formVisible = false">取消</button>
      </template>
    </ModalDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useTasks, validateTaskDefinition } from '@/composables/useTasks'
import { taskApi, type DagRunInfo, type NodeStatus, type TaskDefinition } from '@/api/task'
import { on, onPanelAction, emitPanelAction, emitViewAction } from '@/composables/useEventBus'
import { requestOutputReplay, type ReplayLine } from '@/composables/useOutputReplay'
import { confirmDialog } from '@/composables/useConfirmDialog'
import { pushNotification } from '@/composables/useNotifications'
import ModalDialog from '@/components/ModalDialog.vue'

const {
  state,
  refreshTasks,
  refreshDags,
  refreshGeneric,
  runTask,
  stopDag,
  importGeneric,
  saveGeneric,
  removeGeneric,
} = useTasks()

const projectOpen = ref(true)
const dagsOpen = ref(true)
const genericOpen = ref(true)

/** 当前编辑器文件（解析任务 ${file} 变量），跟随 active-file-changed */
const activeFilePath = ref<string | null>(null)

/** 历史列表（D12-2）：running 置顶（执行监控），终态随后按启动时间倒序（最新在上） */
const sortedDags = computed(() => {
  const all = Array.from(state.dags.values())
  const running = all
    .filter((d) => d.status === 'running')
    .sort((a, b) => b.startedAt - a.startedAt)
  const terminal = all
    .filter((d) => d.status !== 'running')
    .sort((a, b) => b.startedAt - a.startedAt)
  return [...running, ...terminal]
})

// ── 任务列表排序 / 分组 ──

/**
 * 按名称（label）排序：locale 敏感（中文环境按拼音）+ 数字自然序；
 * 同名按 id 兜底保证顺序稳定。后端 task/list 与 config/list 均出自 HashMap，
 * 顺序不稳定（跨重启会变），排序统一在渲染层做。
 */
function byLabel(a: TaskDefinition, b: TaskDefinition): number {
  return (
    a.label.localeCompare(b.label, undefined, { numeric: true }) || a.id.localeCompare(b.id)
  )
}

/** 项目任务排序视图 */
const sortedProjectTasks = computed(() => [...state.tasks].sort(byLabel))

/**
 * group 归一化：trim 后为空或占位值 'none'（存量数据手填的"无分组"）视为未分组。
 */
function normalizeGroup(def: TaskDefinition): string {
  const g = (def.group ?? '').trim()
  return g.toLowerCase() === 'none' ? '' : g
}

interface GenericTaskGroup {
  name: string // '' = 未分组（平铺无标题）
  tasks: TaskDefinition[]
}

/**
 * 通用任务库分组视图：未分组置顶平铺（无标题），具名组按组名排序，
 * 组内按 label 排序。分组只影响展示，数据层 group 字段前后端本就支持。
 */
const genericGroups = computed<GenericTaskGroup[]>(() => {
  const byGroup = new Map<string, TaskDefinition[]>()
  for (const def of state.genericTasks) {
    const name = normalizeGroup(def)
    const bucket = byGroup.get(name)
    if (bucket) bucket.push(def)
    else byGroup.set(name, [def])
  }
  return Array.from(byGroup.entries())
    .map(([name, tasks]) => ({ name, tasks: tasks.sort(byLabel) }))
    .sort((a, b) => {
      if (!a.name || !b.name) return a.name ? 1 : b.name ? -1 : 0
      return a.name.localeCompare(b.name)
    })
})

const NODE_ICONS: Record<NodeStatus, string> = {
  pending: '○',
  running: '▶',
  completed: '✔',
  failed: '✖',
  skipped: '⊘',
  cancelled: '■',
}
function nodeIcon(status: NodeStatus): string {
  return NODE_ICONS[status] ?? '?'
}

const DAG_STATUS_ICONS: Record<DagRunInfo['status'], string> = {
  running: '●',
  completed: '✔',
  failed: '✖',
  cancelled: '■',
}
function dagStatusIcon(status: DagRunInfo['status']): string {
  return DAG_STATUS_ICONS[status] ?? '?'
}

// ── 运行历史（D12-2） ──

/** 历史上限：对齐原 RunView"保留最近 20 条"行为；running 永不删 */
const MAX_HISTORY = 20

/** 历史行任务标签：rootTaskId 对应节点 label（任务定义可能已删，回退 rootTaskId） */
function rootLabel(dag: DagRunInfo): string {
  return dag.nodes.find((n) => n.taskId === dag.rootTaskId)?.label ?? dag.rootTaskId
}

/**
 * 历史行退出码：优先取失败节点，否则根节点（TaskRunInfo 的 exitCode，
 * 经 useTasks.state.exitCodes 由 onTaskStatusChanged 捕获）；不可得（如刷新后）返回 undefined → 省略。
 */
function dagExitCode(dag: DagRunInfo): number | null | undefined {
  const node =
    dag.nodes.find((n) => n.status === 'failed' && n.runId) ??
    dag.nodes.find((n) => n.taskId === dag.rootTaskId && n.runId)
  if (!node?.runId) return undefined
  return state.exitCodes.get(node.runId)
}

/** 起始时间 HH:mm:ss（本地时区） */
function formatTime(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/**
 * 历史条目点击：打开输出面板并回放该次运行的输出（D12-2 P1 欠账接线）。
 * 数据源 task/getOutput（#core-task 内存环形缓冲，256KB 截尾）；多节点 DAG
 * 按节点顺序拼接，后端重启导致缓冲丢失时降级为提示行。
 * 注意：panel-action 的 panel 用驼峰（bottomLeft），view-action 的 target 用连字符（bottom-left）。
 */
async function onOpenHistoryOutput(dag: DagRunInfo): Promise<void> {
  emitPanelAction({ panel: 'bottomLeft', viewId: 'output', actionId: 'clear' })
  emitViewAction({ viewId: 'output', action: 'open', target: 'bottom-left' })

  const replay: ReplayLine[] = []
  const exitCode = dagExitCode(dag)
  replay.push({
    text: `── ${rootLabel(dag)} · ${dag.status}${exitCode != null ? `（退出码 ${exitCode}）` : ''} · ${formatTime(dag.startedAt)} ──`,
    stream: 'info',
  })
  const started = dag.nodes.filter((n) => n.runId)
  if (started.length === 0) {
    replay.push({ text: '该运行无已启动节点（可能创建即失败，无输出可回放）', stream: 'info' })
  } else {
    for (const node of started) {
      if (started.length > 1) {
        replay.push({ text: `── 节点 ${node.label}（${node.status}）──`, stream: 'info' })
      }
      try {
        const { output, truncated } = await taskApi.getOutput(node.runId!)
        if (truncated) {
          replay.push({ text: '……（输出超出 256KB 缓冲，仅保留尾部）', stream: 'info' })
        }
        for (const text of output.split('\n')) {
          if (text !== '') {
            replay.push({ text, stream: 'stdout', taskId: node.taskId })
          }
        }
      } catch (e) {
        // 后端重启 / 缓冲回收后 runId 不存在（-32602）：降级提示而非报错弹窗
        replay.push({
          text: `（该节点输出不可用：${e instanceof Error ? e.message : String(e)}）`,
          stream: 'stderr',
        })
      }
    }
  }
  requestOutputReplay(replay)
}

/** 历史条目重跑：走 useTasks.runTask 统一入口（presentation/打开输出面板在 composable 内处理） */
async function onRerunDag(dag: DagRunInfo): Promise<void> {
  const label = rootLabel(dag)
  try {
    await runTask(dag.rootTaskId)
    pushNotification('success', `任务「${label}」已启动`, { source: 'tasks' })
  } catch (e) {
    pushNotification('error', `任务「${label}」启动失败：${e instanceof Error ? e.message : String(e)}`, {
      source: 'tasks',
    })
  }
}

/** 历史上限裁剪：超出 20 条时删最旧终态条目（running 永不删），顺带清理其 exitCodes 缓存 */
function trimHistory(): void {
  const all = Array.from(state.dags.values())
  const excess = all.length - MAX_HISTORY
  if (excess <= 0) return
  const terminalOldest = all
    .filter((d) => d.status !== 'running')
    .sort((a, b) => a.startedAt - b.startedAt) // 最旧在前
  for (let i = 0; i < excess && i < terminalOldest.length; i++) {
    const dag = terminalOldest[i]
    state.dags.delete(dag.dagRunId)
    for (const n of dag.nodes) {
      if (n.runId) state.exitCodes.delete(n.runId)
    }
  }
}

// dags 变化即裁剪（挂载时 immediate 兜底：视图未开期间积攒的历史在打开时收敛到上限）
watch(sortedDags, () => trimHistory(), { immediate: true })

// ── 项目任务 ──

async function onRun(t: TaskDefinition): Promise<void> {
  try {
    // presentation clear/focus 与成功后打开输出面板均由 useTasks.runTask 统一入口处理（D12-1）
    await runTask(t.id, activeFilePath.value ?? undefined)
    pushNotification('success', `任务「${t.label}」已启动`, { source: 'tasks' })
  } catch (e) {
    pushNotification('error', `任务「${t.label}」启动失败：${e instanceof Error ? e.message : String(e)}`, {
      source: 'tasks',
    })
  }
}

// ── DAG 编排 ──

function onStopNode(runId: string): void {
  void taskApi.stop(runId).catch((e) => {
    pushNotification('error', `停止节点失败：${e instanceof Error ? e.message : String(e)}`, { source: 'tasks' })
  })
}

async function onStopDag(dagRunId: string): Promise<void> {
  try {
    await stopDag(dagRunId)
  } catch (e) {
    pushNotification('error', `停止编排失败：${e instanceof Error ? e.message : String(e)}`, { source: 'tasks' })
  }
}

// ── 通用任务库 ──

async function onImport(def: TaskDefinition): Promise<void> {
  // 项目已有同 id → 确认覆盖（upsert 语义）
  if (state.tasks.some((t) => t.id === def.id)) {
    const ok = await confirmDialog({
      title: '导入任务',
      message: `项目已存在同名任务「${def.id}」。`,
      hint: '导入将覆盖项目中的同名任务。',
      confirmText: '覆盖',
    })
    if (!ok) return
  }
  try {
    await importGeneric(def)
    pushNotification('success', `任务「${def.label}」已导入项目`, { source: 'tasks' })
  } catch (e) {
    pushNotification('error', `导入失败：${e instanceof Error ? e.message : String(e)}`, { source: 'tasks' })
  }
}

async function onDeleteGeneric(def: TaskDefinition): Promise<void> {
  const ok = await confirmDialog({
    title: '删除通用任务',
    message: `确定删除通用任务「${def.label}」（${def.id}）？`,
    hint: '不影响已导入到项目的副本。',
    confirmText: '删除',
  })
  if (!ok) return
  try {
    await removeGeneric(def.id)
  } catch (e) {
    pushNotification('error', `删除失败：${e instanceof Error ? e.message : String(e)}`, { source: 'tasks' })
  }
}

// ── 通用任务编辑表单 ──

const formVisible = ref(false)
const formEditing = ref(false) // true=编辑（id 只读）；false=新建
const formError = ref('')
const form = reactive({
  id: '',
  label: '',
  command: '',
  args: '',
  cwd: '',
  env: '',
  group: '',
  dependsOn: '',
  focus: false,
  clear: false,
})

function openNewForm(): void {
  formEditing.value = false
  Object.assign(form, {
    id: '', label: '', command: '', args: '', cwd: '', env: '', group: '',
    dependsOn: '', focus: false, clear: false,
  })
  formError.value = ''
  formVisible.value = true
}

function openEditForm(def: TaskDefinition): void {
  formEditing.value = true
  Object.assign(form, {
    id: def.id,
    label: def.label,
    command: def.command,
    args: def.args.join(', '),
    cwd: def.cwd ?? '',
    env: Object.entries(def.env ?? {})
      .map(([k, v]) => `${k}=${v}`)
      .join('\n'),
    group: def.group ?? '',
    dependsOn: (def.dependsOn ?? []).join(', '),
    focus: def.presentation?.focus ?? false,
    clear: def.presentation?.clear ?? false,
  })
  formError.value = ''
  formVisible.value = true
}

function splitCsv(s: string): string[] {
  return s
    .split(',')
    .map((x) => x.trim())
    .filter((x) => x !== '')
}

function parseEnv(s: string): Record<string, string> | undefined {
  const env: Record<string, string> = {}
  for (const line of s.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim()
  }
  return Object.keys(env).length > 0 ? env : undefined
}

function buildDefinition(): TaskDefinition {
  const def: TaskDefinition = {
    id: form.id.trim(),
    label: form.label.trim(),
    type: 'process',
    command: form.command.trim(),
    args: splitCsv(form.args),
  }
  const cwd = form.cwd.trim()
  if (cwd) def.cwd = cwd
  const env = parseEnv(form.env)
  if (env) def.env = env
  const group = form.group.trim()
  if (group) def.group = group
  const deps = splitCsv(form.dependsOn)
  if (deps.length) def.dependsOn = deps
  def.presentation = { focus: form.focus, clear: form.clear }
  return def
}

async function onSaveForm(): Promise<void> {
  const def = buildDefinition()
  // 校验失败内联报错，不关窗、不发 RPC
  const err = validateTaskDefinition(def)
  if (err) {
    formError.value = err
    return
  }
  try {
    await saveGeneric(def)
    formVisible.value = false
    pushNotification('success', `通用任务「${def.label}」已保存`, { source: 'tasks' })
  } catch (e) {
    formError.value = e instanceof Error ? e.message : String(e)
  }
}

// ── 面板动作 / 活跃文件订阅 ──

function refreshAll(): void {
  void refreshTasks()
  void refreshDags()
  void refreshGeneric()
}

let unsubPanel: (() => void) | null = null
let unsubActive: (() => void) | null = null
onMounted(() => {
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId === 'tasks' && actionId === 'refresh') refreshAll()
  })
  unsubActive = on('active-file-changed', ({ filePath }: any) => {
    activeFilePath.value = filePath
  })
  // 打开视图时补拉（重连/晚于工作区加载打开时恢复 DAG 列表）
  refreshAll()
})
onUnmounted(() => {
  unsubPanel?.()
  unsubActive?.()
})
</script>

<style scoped>
.tasks-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow-y: auto;
  background: var(--bg-darkest, #1e1f22);
  font-size: 12px;
  color: var(--text-primary, #d4d4d4);
}
.tasks-section {
  border-bottom: 1px solid var(--border-color, #3c3c3c);
}
.section-header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 5px 8px;
  cursor: pointer;
  user-select: none;
  background: var(--bg-dark, #2b2d30);
}
.section-header:hover {
  background: var(--bg-hover, #383a3d);
}
.section-caret {
  width: 12px;
  color: var(--text-secondary, #9a9a9a);
}
.section-title {
  flex: 1;
  font-weight: 600;
}
.section-count {
  color: var(--text-secondary, #9a9a9a);
  font-size: 11px;
}
.section-body {
  padding: 4px 8px 6px;
}
.tasks-empty {
  padding: 10px 4px;
  color: var(--text-secondary, #9a9a9a);
  line-height: 1.6;
}
.task-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 4px;
  border-radius: 3px;
}
.task-row:hover {
  background: var(--bg-hover, #383a3d);
}
.task-main {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}
.task-label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.task-id {
  color: var(--text-secondary, #9a9a9a);
  font-size: 11px;
}
.task-deps {
  flex: 1;
  color: var(--text-secondary, #9a9a9a);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.task-btn {
  padding: 2px 8px;
  font-size: 11px;
  border: 1px solid var(--border-color, #3c3c3c);
  border-radius: 3px;
  background: var(--bg-dark, #2b2d30);
  color: var(--text-primary, #d4d4d4);
  cursor: pointer;
  white-space: nowrap;
}
.task-btn:hover {
  background: var(--bg-hover, #383a3d);
  color: var(--text-bright, #fff);
}
.generic-actions {
  display: flex;
  gap: 4px;
  margin-left: auto;
}
.task-row .task-run-btn {
  margin-left: auto;
}
.section-footer {
  padding: 4px 0 2px;
}

/* 通用任务库分组标题 */
.task-group-header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 2px 2px;
  margin-top: 4px;
  border-bottom: 1px dashed var(--border-color, #3c3c3c);
  color: var(--text-secondary, #9a9a9a);
  font-size: 11px;
  font-weight: 600;
  user-select: none;
}
.group-count {
  font-weight: 400;
  font-size: 10px;
}
.task-row-grouped {
  padding-left: 14px;
}

/* DAG 卡片 */
.dag-card {
  margin: 4px 0 6px;
  border: 1px solid var(--border-color, #3c3c3c);
  border-radius: 4px;
  padding: 4px 6px;
}
.dag-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-bottom: 3px;
  border-bottom: 1px dashed var(--border-color, #3c3c3c);
}
.dag-title {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dag-status-text {
  color: var(--text-secondary, #9a9a9a);
  font-size: 11px;
}
.dag-status.dag-running { color: #4ec9b0; }
.dag-status.dag-completed { color: #6a9955; }
.dag-status.dag-failed { color: #f44747; }
.dag-status.dag-cancelled { color: #9a9a9a; }
.dag-node {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 0 2px 10px;
}
.node-icon {
  width: 14px;
  text-align: center;
}
.node-running {
  color: #4ec9b0;
  animation: node-pulse 1s ease-in-out infinite;
}
@keyframes node-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}
.node-label {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.node-status {
  color: var(--text-secondary, #9a9a9a);
  font-size: 11px;
}
.dag-footer {
  padding-top: 4px;
}

/* 历史折叠行（终态 DagRun，D12-2） */
.hist-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 4px;
  border-radius: 3px;
  cursor: pointer;
}
.hist-row:hover {
  background: var(--bg-hover, #383a3d);
}
.hist-label {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.hist-exit {
  font-size: 11px;
  color: var(--text-secondary, #9a9a9a);
  font-family: var(--font-mono, monospace);
}
.hist-time {
  font-size: 11px;
  color: var(--text-secondary, #9a9a9a);
  font-family: var(--font-mono, monospace);
}

/* 表单 */
.task-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 360px;
}
.form-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.form-row-top {
  align-items: flex-start;
}
.form-label {
  width: 60px;
  flex-shrink: 0;
  color: var(--text-secondary, #9a9a9a);
}
.form-input {
  flex: 1;
  padding: 4px 6px;
  font-size: 12px;
  border: 1px solid var(--border-color, #3c3c3c);
  border-radius: 3px;
  background: var(--bg-dark, #2b2d30);
  color: var(--text-primary, #d4d4d4);
  outline: none;
}
.form-input:focus {
  border-color: var(--accent-orange, #e8912d);
}
.form-input[readonly] {
  opacity: 0.6;
}
.form-textarea {
  min-height: 54px;
  resize: vertical;
  font-family: var(--font-mono, monospace);
}
.form-checks {
  display: flex;
  gap: 14px;
}
.form-checks label {
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}
.form-error {
  color: #f44747;
  font-size: 11px;
}
.dialog-btn {
  padding: 5px 16px;
  font-size: 12px;
  border-radius: 4px;
  border: 1px solid var(--border-color, #3c3c3c);
  background: var(--bg-dark, #2b2d30);
  color: var(--text-primary, #d4d4d4);
  cursor: pointer;
}
.dialog-btn.primary {
  background: var(--accent-orange, #e8912d);
  border-color: var(--accent-orange, #e8912d);
  color: white;
}

.tasks-view::-webkit-scrollbar { width: 8px; }
.tasks-view::-webkit-scrollbar-track { background: transparent; }
.tasks-view::-webkit-scrollbar-thumb { background: var(--bg-lighter, #4a4d4f); border-radius: 4px; }
</style>
