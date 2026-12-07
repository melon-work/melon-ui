<template>
  <div class="flows-view">
    <!-- 待审批横幅（11D 审批卡片入口之一；另一入口在 FlowCanvas 节点内联） -->
    <div v-if="flows.state.pendingApprovals.length" class="approval-banner">
      <div v-for="a in flows.state.pendingApprovals" :key="`${a.flowRunId}:${a.nodeId}`" class="approval-card">
        <div class="approval-message">
          <strong>{{ a.label }}</strong>：{{ a.message }}
        </div>
        <!-- 14E 执行侧三增强：delivery 角标 / approver 收窄 / resolvedBy 审计（§3.2 补⑥⑦⑧） -->
        <div class="approval-audit">
          <span v-if="interruptOf(a.flowRunId, a.nodeId)?.resolvedBy" class="audit-resolved" :data-testid="`resolved-by-${a.nodeId}`">
            ✓ 由 {{ principalText(interruptOf(a.flowRunId, a.nodeId)!.resolvedBy!) }} 裁决
          </span>
          <template v-else>
            <span v-if="deliveryOf(a.flowRunId, a.nodeId) === 'pending'" class="audit-delivery pending" :data-testid="`delivery-${a.nodeId}`">
              ⚠ 未送达（目标离线），将在其上线时重投
            </span>
            <span v-else-if="deliveryOf(a.flowRunId, a.nodeId) === 'delivered'" class="audit-delivery delivered">
              等待 {{ approverTarget(a.flowRunId, a.nodeId) }} 裁决
            </span>
            <span
              v-if="narrowedBy(a.flowRunId, a.nodeId)"
              class="audit-narrowed" :data-testid="`narrowed-${a.nodeId}`"
              :title="'仅 ' + approverOf(a.flowRunId, a.nodeId) + ' 可裁决（服务端 -32084 兜底）'"
            >仅 {{ approverOf(a.flowRunId, a.nodeId) }} 可裁决</span>
          </template>
        </div>
        <div class="approval-actions">
          <button class="flow-btn approve" :disabled="narrowedBy(a.flowRunId, a.nodeId)" @click="onApprove(a, true)">✓ 通过</button>
          <button class="flow-btn reject" :disabled="narrowedBy(a.flowRunId, a.nodeId)" @click="onApprove(a, false)">✗ 拒绝</button>
        </div>
      </div>
    </div>

    <!-- input 表单卡（14B 人通道：requestInput 方法处理者驱动；只渲染待填字段） -->
    <div v-if="flows.state.pendingInputs.length" class="approval-banner">
      <div
        v-for="c in flows.state.pendingInputs"
        :key="`in:${c.flowRunId}:${c.nodeId}`"
        class="approval-card input-card"
      >
        <div class="approval-message">
          <strong>{{ c.label }}</strong>：{{ c.message }}
        </div>
        <div class="input-form">
          <div v-for="(field, name) in c.formSchema" :key="name" class="input-field">
            <label class="input-field-label">
              {{ field.label || name }}<span v-if="field.required" class="req">*</span>
            </label>
            <select
              v-if="field.type === 'enum'"
              v-model="inputDrafts[`${c.flowRunId}:${c.nodeId}`][name]"
              class="form-select"
            >
              <option value="" disabled>请选择</option>
              <option v-for="v in field.values ?? []" :key="v" :value="v">{{ v }}</option>
            </select>
            <input
              v-else-if="field.type === 'number'"
              v-model.number="inputDrafts[`${c.flowRunId}:${c.nodeId}`][name]"
              class="form-input"
              type="number"
            />
            <input
              v-else-if="field.type === 'boolean'"
              v-model="inputDrafts[`${c.flowRunId}:${c.nodeId}`][name]"
              type="checkbox"
              class="input-checkbox"
            />
            <input
              v-else-if="field.type === 'secret'"
              v-model="inputDrafts[`${c.flowRunId}:${c.nodeId}`][name]"
              class="form-input"
              type="password"
              autocomplete="off"
            />
            <input v-else v-model="inputDrafts[`${c.flowRunId}:${c.nodeId}`][name]" class="form-input" />
          </div>
        </div>
        <div v-if="inputErrors[`${c.flowRunId}:${c.nodeId}`]" class="input-error">
          {{ inputErrors[`${c.flowRunId}:${c.nodeId}`] }}
        </div>
        <!-- delivery 角标（§3.2：挂起交互不分卡型——等人 vs 未送达） -->
        <div v-if="deliveryOf(c.flowRunId, c.nodeId) === 'pending'" class="approval-audit">
          <span class="audit-delivery pending" :data-testid="`delivery-${c.nodeId}`">
            ⚠ 未送达（目标离线），将在其上线时重投
          </span>
        </div>
        <div class="approval-actions">
          <button class="flow-btn approve" @click="onSubmitInput(c)">提交</button>
        </div>
      </div>
    </div>

    <!-- 区块 1：流程列表（.melon/flows） -->
    <section class="flows-section">
      <div class="section-header" @click="flowsOpen = !flowsOpen">
        <span class="section-caret">{{ flowsOpen ? '▾' : '▸' }}</span>
        <span class="section-title">流程（.melon/flows）</span>
        <button class="flow-btn" title="从全局流程库引入模板" @click.stop="onOpenGlobal">⇩ 全局库</button>
        <button class="flow-btn" title="新建流程" @click.stop="onCreate">＋ 新建流程</button>
        <span class="section-count">{{ flows.state.flows.length }}</span>
      </div>
      <div v-if="flowsOpen" class="section-body">
        <div v-if="flows.state.flows.length === 0" class="flows-empty">
          暂无流程。<button class="flow-btn" @click="onCreate">＋ 新建流程</button>，或在项目
          .melon/flows/ 下创建流程定义 JSON（支持 process / ai-task / approval 节点）。
        </div>
        <div v-for="f in sortedFlows" :key="f.id" class="flow-row" :data-flow-id="f.id">
          <div class="flow-main">
            <span class="flow-label">{{ f.label }}</span>
            <span class="flow-id">{{ f.id }}</span>
          </div>
          <span class="flow-nodes">{{ f.nodes.length }} 节点</span>
          <span v-if="hasInvalidRef(f)" class="flow-invalid" title="存在引用未知任务的 process 节点">⚠</span>
          <button class="flow-btn run" title="运行" @click="onRun(f)">▶ 运行</button>
          <button class="flow-btn" title="可视化编辑（11E）" @click="openEditor(f.id)">✎ 编辑</button>
          <button class="flow-btn" title="打开画布" @click="openCanvas(f.id)">▦ 画布</button>
          <button class="flow-btn danger" title="删除流程文件" @click="onDelete(f)">🗑</button>
        </div>
      </div>
    </section>

    <!-- 区块 2：运行中实例（activeRuns：running/paused） -->
    <section class="flows-section">
      <div class="section-header" @click="activeOpen = !activeOpen">
        <span class="section-caret">{{ activeOpen ? '▾' : '▸' }}</span>
        <span class="section-title">运行中</span>
        <span class="section-count">{{ activeRuns.length }}</span>
      </div>
      <div v-if="activeOpen" class="section-body">
        <div v-if="activeRuns.length === 0" class="flows-empty">暂无运行中的流程实例</div>
        <div
          v-for="run in activeRuns"
          :key="run.flowRunId"
          class="run-card"
          :data-flow-run-id="run.flowRunId"
          @click="openCanvas(run.flowId, run.flowRunId)"
        >
          <div class="run-header">
            <span class="run-status" :class="`run-${run.status}`">{{ statusIcon(run.status) }}</span>
            <span class="run-title">{{ flowLabel(run.flowId) }}</span>
            <span class="run-progress" :data-testid="`flow-progress-${run.flowRunId}`">
              {{ nodeProgress(run) }}
            </span>
            <span class="run-status-text">{{ run.status }}</span>
            <!-- 14E 执行侧：principal（帧盖章）+ draft 首运门标识（§3.1） -->
            <span class="run-principal" :data-testid="`principal-${run.flowRunId}`">{{ principalLine(run) }}</span>
            <span v-if="hasDraftGate(run)" class="run-draft-gate" title="AI 草稿首运审批门未过">🟡 首运门</span>
            <button v-if="run.status === 'running'" class="flow-btn" title="暂停" @click="flows.pauseFlow(run.flowRunId)">⏸</button>
            <button v-else class="flow-btn" title="恢复" @click="flows.resumeFlow(run.flowRunId)">▶</button>
            <button
              class="flow-btn" title="运行数据（node_outputs 树 + 复制引用）"
              :data-testid="`data-${run.flowRunId}`"
              @click.stop="emitViewAction({ viewId: 'flow-data-panel', action: 'open', params: { flowRunId: run.flowRunId } })"
            >🧾</button>
            <button class="flow-btn danger" title="停止" @click="flows.stopFlow(run.flowRunId)">■</button>
          </div>
          <div class="run-nodes">
            <div
              v-for="n in run.nodes"
              :key="n.nodeId"
              class="run-node"
              :data-node-id="n.nodeId"
              :data-node-status="n.status"
            >
              <span class="node-dot" :class="`dot-${n.status}`">●</span>
              <span class="node-label">{{ n.label }}</span>
              <span class="node-type">{{ n.type }}</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 区块 3：运行历史（flow/listRuns，倒序） -->
    <section class="flows-section">
      <div class="section-header" @click="historyOpen = !historyOpen">
        <span class="section-caret">{{ historyOpen ? '▾' : '▸' }}</span>
        <span class="section-title">运行历史</span>
        <span class="section-count">{{ flows.state.history.length }}</span>
      </div>
      <div v-if="historyOpen" class="section-body">
        <div v-if="flows.state.history.length === 0" class="flows-empty">暂无历史记录</div>
        <div
          v-for="run in flows.state.history"
          :key="run.flowRunId"
          class="history-row"
          :data-history-run-id="run.flowRunId"
          style="cursor: pointer"
          title="打开画布（历史态只读）"
          @click="openCanvas(run.flowId, run.flowRunId)"
        >
          <span class="run-status" :class="`run-${run.status}`">{{ statusIcon(run.status) }}</span>
          <span class="history-title">{{ flowLabel(run.flowId) }}</span>
          <span class="history-time">{{ formatTime(run.startedAt) }}</span>
          <span v-if="run.finishedAt" class="history-duration">{{ duration(run) }}</span>
          <span class="run-principal">{{ principalLine(run) }}</span>
          <span
            v-if="(run as any).flowSnapshotDigest"
            class="history-digest" :title="'定义快照指纹 ' + (run as any).flowSnapshotDigest"
          >#{{ String((run as any).flowSnapshotDigest).slice(-8) }}</span>
          <button
            class="flow-btn" title="运行数据（node_outputs 树 + 复制引用）"
            :data-testid="`data-${run.flowRunId}`"
            @click.stop="emitViewAction({ viewId: 'flow-data-panel', action: 'open', params: { flowRunId: run.flowRunId } })"
          >🧾</button>
          <button class="flow-btn danger" title="删除历史" @click="onDeleteRun(run)">🗑</button>
        </div>
      </div>
    </section>

    <div v-if="flows.state.error" class="flows-error" data-testid="flows-error">{{ flows.state.error }}</div>

    <!-- 新建流程表单（footer 自定义：校验失败不关窗，与 TasksView 新建任务同款） -->
    <ModalDialog v-model:visible="createVisible" title="新建流程" width="420px">
      <div class="flow-form">
        <label class="form-row">
          <span class="form-label">id</span>
          <input
            v-model="createForm.id"
            class="form-input"
            placeholder="唯一标识，用作 .melon/flows/<id>.json 文件名"
          />
        </label>
        <label class="form-row">
          <span class="form-label">名称</span>
          <input v-model="createForm.label" class="form-input" placeholder="显示名称，留空则用 id" />
        </label>
        <div v-if="createError" class="form-error" data-testid="flow-create-error">{{ createError }}</div>
      </div>
      <template #footer>
        <button class="dialog-btn primary" :disabled="creating" @click="onCreateConfirm">
          {{ creating ? '创建中…' : '创建' }}
        </button>
        <button class="dialog-btn" @click="createVisible = false">取消</button>
      </template>
    </ModalDialog>

    <!-- 从全局库添加（软件级模板库 data/flows；复制引入，引入后与全局库解耦） -->
    <ModalDialog v-model:visible="globalVisible" title="从全局库添加流程" width="520px">
      <div class="global-lib">
        <div v-if="flows.state.globalFlows.length === 0" class="flows-empty">
          全局流程库为空（后端主目录 data/flows/ 下无模板）。
        </div>
        <div
          v-for="g in flows.state.globalFlows"
          :key="g.id"
          class="global-row"
          :data-global-flow-id="g.id"
        >
          <div class="flow-main">
            <div class="global-title">
              <span class="flow-label">{{ g.label }}</span>
              <span class="origin-badge" :class="g.origin === 'builtin' ? 'origin-builtin' : 'origin-user'">
                {{ g.origin === 'builtin' ? '内置' : '自定义' }}
              </span>
            </div>
            <span class="flow-id">{{ g.id }}</span>
            <div v-if="g.description" class="global-desc">{{ g.description }}</div>
          </div>
          <span class="flow-nodes">{{ g.nodes.length }} 节点</span>
          <template v-if="renameFor === g.id">
            <input
              v-model="renameId"
              class="form-input global-rename"
              placeholder="新 id（冲突改名引入）"
              @keyup.enter="onImportGlobal(g, true)"
            />
            <button class="flow-btn" :disabled="importingId === g.id" @click="onImportGlobal(g, true)">
              {{ importingId === g.id ? '引入中…' : '改名引入' }}
            </button>
          </template>
          <button v-else class="flow-btn" :disabled="importingId === g.id" @click="onImportGlobal(g)">
            {{ importingId === g.id ? '引入中…' : '⇩ 添加' }}
          </button>
        </div>
        <div v-if="globalError" class="form-error" data-testid="global-import-error">{{ globalError }}</div>
      </div>
      <template #footer>
        <button class="dialog-btn" @click="globalVisible = false">关闭</button>
      </template>
    </ModalDialog>

    <!-- 运行对话框（inputs 预填；expose 优先/无声明回退 input 节点 form 推导） -->
    <RunDialog
      :open="!!runDialogFlow"
      :def="runDialogFlow ?? { id: '', label: '', nodes: [] }"
      @close="runDialogFlow = null"
      @run="onRunWithInputs"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useFlows } from '@/composables/useFlows'
import ModalDialog from '@/components/ModalDialog.vue'
import RunDialog from './RunDialog.vue'
import { emitViewAction } from '@/composables/useEventBus'
import { useTasks } from '@/composables/useTasks'
import { onPanelAction } from '@/composables/useEventBus'
import { confirmDialog, promptDialog } from '@/composables/useConfirmDialog'
import { getActiveId, getToken } from '@/api/profiles'
import type { FlowDefinition, FlowRunInfo, InterruptRecord, Principal } from '@/api/flow'

const flows = useFlows()
const tasks = useTasks()

const flowsOpen = ref(true)
const activeOpen = ref(true)
const historyOpen = ref(false)

const sortedFlows = computed(() =>
  [...flows.state.flows].sort((a, b) => a.label.localeCompare(b.label)),
)

const activeRuns = computed(() =>
  [...flows.state.activeRuns.values()].filter(
    (r) => r.status === 'running' || r.status === 'paused',
  ),
)

function flowLabel(flowId: string): string {
  return flows.state.flows.find((f) => f.id === flowId)?.label ?? flowId
}

/** taskRef 失效提示：process 节点引用了不在当前任务列表的 taskId（v2：input.taskRef） */
function hasInvalidRef(f: FlowDefinition): boolean {
  return f.nodes.some((n) => {
    const taskRef = (n.input as { taskRef?: string } | undefined)?.taskRef
    return n.type === 'process' && taskRef && !tasks.state.tasks.some((t) => t.id === taskRef)
  })
}

function nodeProgress(run: FlowRunInfo): string {
  const done = run.nodes.filter(
    (n) => n.status === 'completed' || n.status === 'failed' || n.status === 'skipped' || n.status === 'cancelled',
  ).length
  return `${done}/${run.nodes.length}`
}

function statusIcon(status: string): string {
  switch (status) {
    case 'running': return '▶'
    case 'paused': return '⏸'
    case 'completed': return '✓'
    case 'failed': return '✗'
    case 'cancelled': return '⊘'
    default: return '·'
  }
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString()
  } catch {
    return iso
  }
}

function duration(run: FlowRunInfo): string {
  try {
    const ms = new Date(run.finishedAt!).getTime() - new Date(run.startedAt).getTime()
    if (ms < 1000) return `${ms}ms`
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`
    return `${Math.floor(ms / 60000)}m${Math.floor((ms % 60000) / 1000)}s`
  } catch {
    return ''
  }
}

/** 运行入口（§2.4【⑭ 补③】）：▶ 运行 → RunDialog（inputs 预填；人也是调用方） */
const runDialogFlow = ref<FlowDefinition | null>(null)
async function onRun(f: FlowDefinition) {
  runDialogFlow.value = f
}
async function onRunWithInputs(inputs: Record<string, unknown>) {
  const f = runDialogFlow.value
  if (!f) return
  await flows.runFlow(f.id, undefined, { inputs })
}

/** 当前登录用户（approver 收窄只读判断；后端 -32084 兜底） */
const currentUsername = (() => {
  try {
    const id = getActiveId()
    return id ? (getToken(id)?.username ?? '') : ''
  } catch {
    return ''
  }
})()

/** 挂起登记查询（delivery/approver/resolvedBy 数据源：activeRuns 携带的 interrupts） */
function interruptOf(flowRunId: string, nodeId: string): InterruptRecord | undefined {
  const run = flows.state.activeRuns.get(flowRunId)
  return run?.interrupts?.[nodeId]
}
function deliveryOf(flowRunId: string, nodeId: string): 'pending' | 'delivered' | undefined {
  return interruptOf(flowRunId, nodeId)?.delivery
}
function approverOf(flowRunId: string, nodeId: string): string | undefined {
  return interruptOf(flowRunId, nodeId)?.approver
}
/** 收窄判定：指定 approver 且当前用户非其人 → 只读（服务端 -32084 兜底） */
function narrowedBy(flowRunId: string, nodeId: string): boolean {
  const approver = approverOf(flowRunId, nodeId)
  return !!approver && !!currentUsername && approver !== currentUsername
}
function approverTarget(flowRunId: string, nodeId: string): string {
  return approverOf(flowRunId, nodeId) || '用户'
}
function principalText(p: Principal): string {
  return p.kind === 'agent' ? p.id : p.id
}
/** principal 行（§3.1）："由 admin 运行" / "由 #water-agent 替 alice 运行" */
function principalLine(run: FlowRunInfo): string {
  const who = run.principal?.id ?? '?'
  if (run.principal?.kind === 'agent') {
    return run.onBehalfOf ? `由 ${who} 替 ${run.onBehalfOf} 运行` : `由 ${who} 运行`
  }
  return `由 ${who} 运行`
}
/** draft 首运门标识：实例带 __draft_gate 节点（14E 后端强插） */
function hasDraftGate(run: FlowRunInfo): boolean {
  return run.nodes.some((n) => n.nodeId === '__draft_gate')
}

/**
 * 新建流程：ModalDialog 收集 id/label → flow/import 写入 .melon/flows/{id}.json
 * （后端 upsert 覆盖写，前端先挡重名/非法字符），成功后直接打开可视化编辑器（11E）编辑节点。
 */
const createVisible = ref(false)
const creating = ref(false)
const createError = ref('')
const createForm = reactive({ id: '', label: '' })

function onCreate() {
  createForm.id = ''
  createForm.label = ''
  createError.value = ''
  createVisible.value = true
}

async function onCreateConfirm() {
  const id = createForm.id.trim()
  if (!id) {
    createError.value = '流程 id 不能为空'
    return
  }
  if (/[/\\:*?"<>|.]/.test(id)) {
    createError.value = '流程 id 不能包含 . / \\ : * ? " < > | 字符'
    return
  }
  if (flows.state.flows.some((f) => f.id === id)) {
    createError.value = `流程 ${id} 已存在（flow/import 为覆盖写，请换一个 id）`
    return
  }
  const def: FlowDefinition = {
    id,
    label: createForm.label.trim() || id,
    vars: {},
    nodes: [
      {
        id: 'step1',
        type: 'process',
        label: '步骤 1',
        input: { command: 'cmd', args: ['/c', 'echo hello'] },
        dependsOn: [],
      },
    ],
  }
  creating.value = true
  try {
    const err = await flows.importFlow(def)
    if (err) {
      createError.value = err
      return
    }
    createVisible.value = false
    openEditor(id)
  } finally {
    creating.value = false
  }
}

/** main 区打开画布/编辑器（view-display-strategy 三段语法；target 决策归 views.json） */
function openCanvas(flowId: string, flowRunId?: string) {
  emitViewAction({ viewId: 'flow-canvas', action: 'open', params: { flowId, flowRunId } })
}

// ── 从全局库添加（未公开的设计文档 §5：复制引入，冲突内联改名） ──
const globalVisible = ref(false)
const globalError = ref('')
const importingId = ref('')
/** 冲突改名的目标行（flowId）+ 新 id 草稿 */
const renameFor = ref('')
const renameId = ref('')

async function onOpenGlobal() {
  globalError.value = ''
  renameFor.value = ''
  globalVisible.value = true
  await flows.refreshGlobalFlows()
}

async function onImportGlobal(g: { id: string; label?: string }, withRename = false) {
  const newId = withRename ? renameId.value.trim() : undefined
  if (withRename && !newId) {
    globalError.value = '请输入新流程 id'
    return
  }
  importingId.value = g.id
  try {
    const err = await flows.importFromGlobal(g.id, newId ? { newId } : undefined)
    if (err) {
      // 同 id 冲突（后端 -32602 指认 newId）→ 行内改名重试；其余错误集中展示
      if (err.includes('已存在')) {
        renameFor.value = g.id
        renameId.value = `${g.id}-copy`
      }
      globalError.value = err
      return
    }
    globalError.value = ''
    renameFor.value = ''
    globalVisible.value = false
    await flows.refreshFlows()
  } finally {
    importingId.value = ''
  }
}

/** 可视化编辑（11E）：编辑的是 flow 文件（SSOT），运行实例用快照不受影响（D3 两态纪律） */
function openEditor(flowId: string) {
  emitViewAction({ viewId: 'flow-editor', action: 'open', params: { flowId } })
}

async function onDelete(f: FlowDefinition) {
  const ok = await confirmDialog({
    title: '删除流程',
    message: `删除流程 ${f.label}（${f.id}）的定义文件？`,
    hint: '此操作不可恢复',
    confirmText: '删除',
  })
  if (!ok) return
  await flows.deleteFlow(f.id)
}

async function onDeleteRun(run: FlowRunInfo) {
  const ok = await confirmDialog({
    title: '删除运行历史',
    message: `删除运行历史 ${run.flowRunId}？`,
    confirmText: '删除',
  })
  if (!ok) return
  await flows.deleteRun(run.flowRunId)
}

/** input 表单草稿与内联错误（runId:nodeId 键；切走不丢，设计 §3.2） */
const inputDrafts = reactive<Record<string, Record<string, any>>>({})
const inputErrors = reactive<Record<string, string>>({})

function draftOf(key: string): Record<string, any> {
  if (!inputDrafts[key]) inputDrafts[key] = {}
  return inputDrafts[key]
}

async function onSubmitInput(c: { flowRunId: string; nodeId: string; formSchema: Record<string, any> }) {
  const key = `${c.flowRunId}:${c.nodeId}`
  const values = { ...draftOf(key) }
  // required 缺失前端先拦（后端同规则 -32602 兜底）
  for (const [name, field] of Object.entries(c.formSchema)) {
    if (field.required && (values[name] === undefined || values[name] === '')) {
      inputErrors[key] = `必填字段缺失: ${field.label || name}`
      return
    }
  }
  const err = await flows.resolveInput(c.flowRunId, c.nodeId, values)
  if (err) {
    inputErrors[key] = err
  } else {
    delete inputErrors[key]
  }
}

async function onApprove(
  a: { flowRunId: string; nodeId: string; label: string; message: string },
  approved: boolean,
) {
  const comment = approved
    ? undefined
    : (await promptDialog({
        title: '拒绝审批',
        message: `拒绝「${a.label}」的审批请求？`,
        placeholder: '拒绝理由（可选）',
        confirmText: '拒绝',
      })) ?? undefined
  await flows.resolveApproval(a.flowRunId, a.nodeId, approved, comment)
}

watch(
  () => flows.state.pendingInputs.map((c) => `${c.flowRunId}:${c.nodeId}`).join(','),
  (keys) => {
    for (const key of keys.split(',').filter(Boolean)) draftOf(key)
  },
  { immediate: true },
)

let unsubPanel: (() => void) | null = null
onMounted(() => {
  flows.subscribe()
  flows.refreshAll()
  // headerActions refresh 按钮（views.json flows:refresh → panel-action）
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId === 'flows' && actionId === 'refresh') flows.refreshAll()
  })
})
onUnmounted(() => {
  unsubPanel?.()
})
</script>

<style scoped>
.flows-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow-y: auto;
  font-size: 12px;
  background: var(--panel-bg, #1e1e1e);
  color: var(--panel-fg, #ccc);
}

.input-card { flex-direction: column; align-items: stretch; gap: 6px; }
/* 14E 执行侧：审计行（delivery 角标 / approver 收窄 / resolvedBy） */
.approval-audit { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.audit-delivery { font-size: 10px; }
.audit-delivery.delivered { color: var(--text-secondary); }
.audit-delivery.pending { color: #e0af68; }
.audit-narrowed {
  font-size: 10px; color: #e0af68; border: 1px solid #e0af68;
  border-radius: 8px; padding: 0 6px;
}
.audit-resolved { font-size: 10px; color: var(--accent-green, #6dbf7e); }
.run-principal { font-size: 10px; color: var(--text-secondary); }
.run-draft-gate { font-size: 10px; color: #e0af68; }
.history-digest { font-size: 10px; color: var(--text-secondary); font-family: var(--font-mono, monospace); }
.input-form { display: flex; flex-wrap: wrap; gap: 8px; }
.input-field { display: flex; flex-direction: column; gap: 2px; min-width: 160px; }
.input-field-label { font-size: 11px; color: var(--text-secondary); }
.input-field .req { color: var(--accent-red, #d73a49); margin-left: 2px; }
.input-checkbox { width: fit-content; }
.input-error { color: var(--accent-red, #d73a49); font-size: 12px; }

.approval-banner {
  padding: 6px 8px;
  border-bottom: 1px solid var(--panel-border, #333);
  background: rgba(255, 193, 7, 0.08);
}

.approval-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 6px;
  border: 1px solid rgba(255, 193, 7, 0.4);
  border-radius: 4px;
  margin-bottom: 4px;
}

.approval-actions {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
}

.flows-section {
  border-bottom: 1px solid var(--panel-border, #333);
}

.section-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  cursor: pointer;
  user-select: none;
  font-weight: 600;
}

.section-header:hover {
  background: var(--list-hover, rgba(255, 255, 255, 0.04));
}

.section-count {
  margin-left: auto;
  color: var(--text-muted, #888);
  font-weight: 400;
}

.section-body {
  padding: 0 10px 8px;
}

.flows-empty {
  color: var(--text-muted, #888);
  padding: 6px 4px;
}

.flow-row,
.history-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 6px;
  border-radius: 4px;
}

.flow-row:hover,
.history-row:hover {
  background: var(--list-hover, rgba(255, 255, 255, 0.04));
}

.flow-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.flow-label {
  font-weight: 500;
}

.flow-id {
  color: var(--text-muted, #888);
  font-size: 11px;
}

.flow-nodes {
  color: var(--text-muted, #888);
  flex-shrink: 0;
}

.flow-invalid {
  color: #ffc107;
}

.flow-btn {
  background: transparent;
  border: 1px solid var(--panel-border, #444);
  border-radius: 3px;
  color: inherit;
  cursor: pointer;
  padding: 1px 6px;
  font-size: 11px;
  flex-shrink: 0;
}

.flow-btn:hover {
  background: var(--list-hover, rgba(255, 255, 255, 0.08));
}

.flow-btn.danger:hover {
  background: rgba(248, 81, 73, 0.2);
}

.flow-btn.approve:hover {
  background: rgba(63, 185, 80, 0.2);
}

.flow-btn.reject:hover {
  background: rgba(248, 81, 73, 0.2);
}

.run-card {
  border: 1px solid var(--panel-border, #333);
  border-radius: 4px;
  padding: 6px;
  margin-bottom: 6px;
}

.run-header {
  display: flex;
  align-items: center;
  gap: 6px;
}

.run-title {
  font-weight: 500;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.run-progress {
  color: var(--text-muted, #888);
  margin-left: auto;
}

.run-status-text {
  color: var(--text-muted, #888);
}

.run-running { color: #3fb950; }
.run-paused { color: #d29922; }
.run-completed { color: #3fb950; }
.run-failed { color: #f85149; }
.run-cancelled { color: #888; }

.run-nodes {
  margin-top: 4px;
  padding-left: 4px;
}

.run-node {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 1px 0;
}

.node-dot { font-size: 8px; }
.dot-pending { color: #666; }
.dot-running { color: #3fb950; }
.dot-interrupted { color: #d29922; }
.dot-completed { color: #2ea043; }
.dot-failed { color: #f85149; }
.dot-skipped { color: #888; }
.dot-cancelled { color: #888; }

.node-type {
  color: var(--text-muted, #888);
  font-size: 10px;
}

.history-row {
  color: var(--text-muted, #aaa);
}

.history-time {
  font-size: 11px;
}

.history-duration {
  font-size: 11px;
}

.flows-error {
  padding: 8px 10px;
  color: #f85149;
  font-size: 11px;
}

/* ── 新建流程表单（ModalDialog 内；footer 插槽的 .dialog-btn 归本组件作用域） ── */
.flow-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 340px;
}

.form-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.form-label {
  width: 40px;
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

.form-error {
  color: #f44747;
  font-size: 11px;
}

/* ── 全局库弹层 ── */
.global-lib {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 460px;
  max-height: 380px;
  overflow-y: auto;
}

.global-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--panel-border, #333);
  border-radius: 4px;
}

.global-title {
  display: flex;
  align-items: center;
  gap: 6px;
}

.origin-badge {
  font-size: 10px;
  padding: 0 4px;
  border-radius: 3px;
  border: 1px solid var(--panel-border, #444);
  color: var(--text-muted, #888);
}

.origin-builtin {
  color: #3fb950;
  border-color: rgba(63, 185, 80, 0.4);
}

.origin-user {
  color: #d29922;
  border-color: rgba(210, 153, 34, 0.4);
}

.global-desc {
  color: var(--text-muted, #888);
  font-size: 11px;
  margin-top: 2px;
}

.global-rename {
  width: 120px;
  flex: none;
}

.dialog-btn {
  padding: 5px 16px;
  font-size: 12px;
  border-radius: 4px;
  border: 1px solid var(--border-color, #3c3c3c);
  background: var(--bg-dark, #2b2d30);
  color: var(--text-primary, #d4d4d4);
  cursor: pointer;
  outline: none;
}

.dialog-btn:hover {
  background: var(--bg-hover, #3c3f41);
}

.dialog-btn.primary {
  background: var(--accent-orange, #e8912d);
  border-color: var(--accent-orange, #e8912d);
  color: #fff;
}

.dialog-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
