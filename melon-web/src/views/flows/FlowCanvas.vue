<template>
  <div class="flow-canvas" :data-flow-id="flowId" :data-flow-run-id="flowRunId || ''">
    <!-- 顶栏：流程名 + 实例状态 + 操作（监控态只读；编辑态 11E） -->
    <div class="canvas-toolbar">
      <span class="toolbar-title">{{ flowLabel }}</span>
      <span v-if="run" class="run-status" :class="`run-${run.status}`">
        {{ statusIcon(run.status) }} {{ run.status }}
      </span>
      <span v-if="run" class="run-progress">{{ nodeProgress(run) }}</span>
      <div class="toolbar-spacer" />
      <button v-if="run?.status === 'running'" class="canvas-btn" @click="flows.pauseFlow(run.flowRunId)">⏸ 暂停</button>
      <button v-else-if="run?.status === 'paused'" class="canvas-btn" @click="flows.resumeFlow(run.flowRunId)">▶ 恢复</button>
      <button v-if="run && (run.status === 'running' || run.status === 'paused')" class="canvas-btn danger" @click="flows.stopFlow(run.flowRunId)">■ 停止</button>
      <button
        class="canvas-btn"
        :disabled="!flowId || hasActiveInstance"
        :title="
          !flowId
            ? '未指定流程'
            : hasActiveInstance
              ? '有运行中实例：编辑不影响运行快照（两态纪律 D3），停止后可编辑'
              : '可视化编辑'
        "
        @click="openEditor"
      >✎ 编辑</button>
    </div>

    <!-- 画布：dagre 自动布局（只读监控态；11E 引入 Vue Flow 编辑交互） -->
    <div class="canvas-body" ref="bodyRef">
      <svg class="edge-layer" :width="graphSize.w" :height="graphSize.h">
        <defs>
          <marker id="fc-arrow" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
            <path d="M0,0 L6,3 L0,6 Z" class="edge-arrow" />
          </marker>
        </defs>
        <g v-for="e in edges" :key="e.key">
          <path :d="e.path" class="edge-path" :class="[`edge-${e.state}`, { 'edge-conditional': e.conditional }]" />
          <text v-if="e.when && e.when !== 'success'" :x="e.labelX" :y="e.labelY" class="edge-label">
            {{ e.when }}
          </text>
          <!-- 路径可视化：skipped 跳过徽标（⑭ 补⑤）；join 入边裁决徽标（补⑨，优先于跳过） -->
          <text v-if="e.verdict === 'pass'" :x="e.labelX" :y="e.labelY - 10" class="edge-badge edge-badge-pass">✓</text>
          <text v-else-if="e.verdict === 'fail'" :x="e.labelX" :y="e.labelY - 10" class="edge-badge edge-badge-fail">✗</text>
          <text v-else-if="e.state === 'skipped'" :x="e.labelX" :y="e.labelY - 10" class="edge-badge edge-badge-skipped">跳过</text>
        </g>
      </svg>
      <div
        v-for="n in layoutNodes"
        :key="n.id"
        class="node-card"
        :class="[`node-${n.status}`, n.interruptKind ? `node-interrupted-${n.interruptKind}` : '']"
        :data-node-id="n.id"
        :data-node-status="n.status"
        :style="{ left: `${n.x}px`, top: `${n.y}px`, width: `${NODE_W}px` }"
      >
        <div class="node-head">
          <span class="node-type-icon">{{ typeIcon(n.type) }}</span>
          <span class="node-title">{{ n.label }}</span>
          <span v-if="n.verdict" class="node-verdict-badge" :data-testid="`join-verdict-${n.id}`" title="join 入边裁决进度">⚖ {{ n.verdict }}</span>
          <span class="node-status-dot">●</span>
        </div>
        <div class="node-meta">
          <span class="node-type-text">{{ n.type }}</span>
          <span v-if="n.exitCode !== undefined && n.exitCode !== null" class="node-exit">exit={{ n.exitCode }}</span>
          <!-- 剩余超时预算（⑮：running 节点；临期 ≤60s 变橙） -->
          <span
            v-if="n.status === 'running' && n.timeoutRemainingSecs !== undefined"
            class="node-budget" :class="{ 'node-budget-low': n.timeoutRemainingSecs <= 60 }"
            :data-testid="`budget-${n.id}`"
          >⏱ {{ n.timeoutRemainingSecs }}s</span>
        </div>
        <!-- subflow 只读下钻（⑳：编排黑盒，监控展开子 run 画布） -->
        <button
          v-if="n.childRunId"
          class="canvas-btn drill" :data-testid="'drill-' + n.id"
          title="下钻子 run 画布（只读）"
          @click.stop="openCanvas(defFlowIdOf(n.id), n.childRunId)"
        >↳ 下钻</button>
        <!-- ai-task：verdict summary（D6：summary 给人看） -->
        <div v-if="n.summary" class="node-summary" :title="n.summary">{{ n.summary }}</div>
        <!-- 审批交互（11D 画布内联裁决入口；与 FlowView 顶部横幅双入口） -->
        <div v-if="n.status === 'interrupted'" class="approval-inline">
          <input v-model="approvalComments[n.id]" class="approval-input" placeholder="审批意见（可选）" />
          <button class="canvas-btn approve" @click="onApprove(n.id, true)">✓</button>
          <button class="canvas-btn reject" @click="onApprove(n.id, false)">✗</button>
        </div>
      </div>
      <div v-if="!layoutNodes.length" class="canvas-empty">
        {{ flowId ? '该流程没有节点' : '未指定流程（从流程面板点击流程或运行实例进入）' }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// FlowCanvas —— main 区画布：监控态（dagre 只读布局 + 节点着色 + 条件边虚线/标签）。
// 编辑态为独立组件 FlowEditor.vue（顶栏「✎ 编辑」进入；两态并存：编辑态改文件、监控态读快照，D3）。
//
// props.data 经 useModelManager.getViewData 注入（与 AiAssistantView 接收 claudeSessionId
// 同模式，见 MainView.vue）；tab 切换时 data 响应式变化。
import { computed, onMounted, reactive, ref, watch } from 'vue'
import dagre from 'dagre'
import { useFlows } from '@/composables/useFlows'
import { emitViewAction } from '@/composables/useEventBus'
import type { FlowNodeStatus, FlowRunInfo } from '@/api/flow'
import { flowApi } from '@/api/flow'
import { edgeStateOf, joinVerdict, type EdgeState } from './edgeState'

const props = defineProps<{
  data?: { flowId?: string; flowRunId?: string }
}>()

const flows = useFlows()
const flowId = computed(() => props.data?.flowId || '')
const flowRunId = computed(() => props.data?.flowRunId || '')

/** 有 running/paused 实例时编辑置灰（两态纪律 D3：编辑改文件，运行实例用快照） */
const hasActiveInstance = computed(() =>
  [...flows.state.activeRuns.values()].some(
    (r) => r.flowId === flowId.value && (r.status === 'running' || r.status === 'paused'),
  ),
)

/** subflow 下钻：按节点 input.flowId 打开子 run 画布（只读监控） */
function defFlowIdOf(nodeId: string): string {
  const n = flowDef.value?.nodes.find((x) => x.id === nodeId) as { input?: { flowId?: string } } | undefined
  return n?.input?.flowId ?? ''
}
function openCanvas(flowId: string, flowRunId?: string) {
  emitViewAction({ viewId: 'flow-canvas', action: 'open', params: { flowId, flowRunId } })
}

function openEditor() {
  if (!flowId.value || hasActiveInstance.value) return
  emitViewAction({ viewId: 'flow-editor', action: 'open', params: { flowId: flowId.value } })
}

const flowLabel = computed(
  () => flows.state.flows.find((f) => f.id === flowId.value)?.label || flowId.value || '流程画布',
)

// 运行实例：activeRuns（终态保留）优先；不在内存（纯历史）时拉一次 getStatus
const historicalRun = ref<FlowRunInfo | null>(null)
const run = computed<FlowRunInfo | null>(() => {
  if (!flowRunId.value) return null
  return flows.state.activeRuns.get(flowRunId.value) || historicalRun.value
})

async function loadHistoricalRun() {
  if (!flowRunId.value) return
  if (flows.state.activeRuns.has(flowRunId.value)) {
    historicalRun.value = null
    return
  }
  try {
    historicalRun.value = await flowApi.getStatus(flowRunId.value)
  } catch {
    historicalRun.value = null // 实例已不在内存（后端重启）：按定义态展示
  }
}

// 定义（节点全集：无运行实例/运行未覆盖 extend 节点时兜底）
const flowDef = ref<{ id: string; label: string; nodes: { id: string; label: string; type: string; dependsOn?: (string | { node: string; when?: string })[] }[] } | null>(null)
async function loadDefinition() {
  if (!flowId.value) return
  try {
    const def = await flows.loadFlow(flowId.value)
    flowDef.value = def ?? null
  } catch {
    flowDef.value = null
  }
}

// ── 节点视图模型：定义 ∪ 运行状态 ──
interface VNode {
  id: string
  label: string
  type: string
  status: FlowNodeStatus | 'unknown'
  exitCode?: number | null
  /** ai-task verdict summary（终态后） */
  summary?: string
  /** 剩余超时预算秒（⑮：running 节点随 getStatus/通知下发） */
  timeoutRemainingSecs?: number
  /** 挂起类别（interrupts 派生：input 蓝描边 / approval 橙描边） */
  interruptKind?: 'approval' | 'input' | 'external'
  /** join 裁决进度徽标（"n/m"，仅多入边节点） */
  verdict?: string
  /** subflow 子 run 句柄（run_id；只读下钻入口——编排黑盒/监控展开） */
  childRunId?: string
}
const statusMap = computed(() => {
  const m = new Map<string, FlowNodeStatus>()
  for (const n of run.value?.nodes ?? []) m.set(n.nodeId, n.status)
  return m
})
const viewNodes = computed<VNode[]>(() => {
  const defNodes = flowDef.value?.nodes || []
  const runNodes = run.value?.nodes || []
  const byId = new Map(runNodes.map((n) => [n.nodeId, n]))
  const ids = new Set([...defNodes.map((n) => n.id), ...runNodes.map((n) => n.nodeId)])
  const interrupts = (run.value as (FlowRunInfo & { interrupts?: Record<string, { kind: 'approval' | 'input' | 'external' }> }) | null)?.interrupts
  return [...ids].map((id) => {
    const def = defNodes.find((n) => n.id === id)
    const live = byId.get(id)
    const outs = live?.outputs as Record<string, unknown> | undefined
    const incoming = def?.dependsOn ?? []
    const jv = incoming.length >= 2
      ? joinVerdict(incoming.map((d) => (typeof d === 'string' ? d : d.node)), (nid) => statusMap.value.get(nid) ?? 'unknown')
      : null
    return {
      id,
      label: def?.label || live?.label || id,
      type: def?.type || live?.type || 'process',
      status: live?.status || 'pending',
      exitCode: outs?.exitCode !== undefined ? (outs.exitCode as number) : undefined,
      summary: typeof outs?.summary === 'string' ? (outs.summary as string).slice(0, 60) : undefined,
      timeoutRemainingSecs: live?.timeoutRemainingSecs,
      childRunId: def?.type === 'subflow' ? (live?.runId ?? undefined) : undefined,
      interruptKind: live?.status === 'interrupted' ? interrupts?.[id]?.kind : undefined,
      verdict: jv && jv.decided < jv.total ? `${jv.decided}/${jv.total}` : undefined,
    }
  })
})

// ── dagre 布局 ──
const NODE_W = 168
const NODE_H = 64
const layoutNodes = ref<(VNode & { x: number; y: number })[]>([])
const edges = ref<{
  key: string; path: string; conditional: boolean; when?: string
  state: EdgeState; verdict?: 'pass' | 'fail'
  labelX: number; labelY: number
}[]>([])
const graphSize = reactive({ w: 0, h: 0 })

function relayout() {
  const nodes = viewNodes.value
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: 'LR', nodesep: 40, ranksep: 70, marginx: 24, marginy: 24 })
  g.setDefaultEdgeLabel(() => ({}))
  for (const n of nodes) g.setNode(n.id, { width: NODE_W, height: NODE_H })
  const defNodes = flowDef.value?.nodes || []
  for (const def of defNodes) {
    for (const d of def.dependsOn || []) {
      const dep = typeof d === 'string' ? d : d.node
      if (nodes.some((n) => n.id === dep)) g.setEdge(dep, def.id)
    }
  }
  dagre.layout(g)
  layoutNodes.value = nodes.map((n) => {
    const pos = g.node(n.id) as { x: number; y: number } | undefined
    return { ...n, x: (pos?.x ?? 0) - NODE_W / 2, y: (pos?.y ?? 0) - NODE_H / 2 }
  })
  const edgeList: typeof edges.value = []
  // 路径可视化推导数据：节点入边表（join 徽标）+ 状态表（边三态）
  const incomingOf = new Map<string, string[]>()
  for (const def of defNodes) {
    for (const d of def.dependsOn || []) {
      const dep = typeof d === 'string' ? d : d.node
      incomingOf.set(def.id, [...(incomingOf.get(def.id) ?? []), dep])
    }
  }
  for (const def of defNodes) {
    for (const d of def.dependsOn || []) {
      const dep = typeof d === 'string' ? d : d.node
      const when = typeof d === 'string' ? 'success' : d.when || 'success'
      const from = g.node(dep) as { x: number; y: number } | undefined
      const to = g.node(def.id) as { x: number; y: number } | undefined
      if (!from || !to) continue
      const x1 = from.x + NODE_W / 2
      const y1 = from.y
      const x2 = to.x - NODE_W / 2 - 6
      const y2 = to.y
      const mx = (x1 + x2) / 2
      // 边三态（walked/skipped/pending）：target 状态经 statusMap（运行实例），无实例全 pending
      const srcStatus = statusMap.value.get(dep) ?? 'pending'
      const tgtStatus = statusMap.value.get(def.id) ?? 'pending'
      const state = edgeStateOf(srcStatus, tgtStatus, when as 'success' | 'failure' | 'always')
      // join 入边裁决徽标：仅多入边目标节点的入边且已裁决时显示（✓ 走过 / ✗ 未通过）
      const inc = incomingOf.get(def.id) ?? []
      const verdict = inc.length >= 2 && state !== 'pending'
        ? (state === 'walked' ? 'pass' : 'fail')
        : undefined
      edgeList.push({
        key: `${dep}->${def.id}`,
        path: `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`,
        conditional: when !== 'success',
        when,
        state,
        verdict,
        labelX: mx,
        labelY: (y1 + y2) / 2 - 4,
      })
    }
  }
  edges.value = edgeList
  const gGraph = g.graph()
  graphSize.w = Math.max(200, gGraph.width || 0)
  graphSize.h = Math.max(160, gGraph.height || 0)
}

watch([viewNodes, flowDef], relayout, { deep: true })

// ── 审批内联交互（11D 生效；先接线） ──
const approvalComments = reactive<Record<string, string>>({})
async function onApprove(nodeId: string, approved: boolean) {
  if (!run.value) return
  await flows.resolveApproval(run.value.flowRunId, nodeId, approved, approvalComments[nodeId])
}

function nodeProgress(r: FlowRunInfo): string {
  const done = r.nodes.filter(
    (n) => ['completed', 'failed', 'skipped', 'cancelled'].includes(n.status),
  ).length
  return `${done}/${r.nodes.length}`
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

function typeIcon(type: string): string {
  switch (type) {
    case 'process': return '⚙'
    case 'ai-task': return '🤖'
    case 'approval': return '👤'
    default: return '•'
  }
}

onMounted(() => {
  flows.subscribe()
  void loadDefinition()
  void loadHistoricalRun()
})
watch([flowId, flowRunId], () => {
  void loadDefinition()
  void loadHistoricalRun()
})
</script>

<style scoped>
.flow-canvas {
  display: flex;
  flex-direction: column;
  /* flex:1 在 .main-view（row flex）中占满 main 区宽度（同 .editor-view 的约定，缺省宽度塌为内容宽） */
  flex: 1;
  min-width: 0;
  height: 100%;
  background: var(--bg-dark);
  color: var(--text-primary);
  overflow: hidden;
}

.canvas-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--border-color);
  font-size: 12px;
  flex-shrink: 0;
}

.toolbar-title {
  font-weight: 600;
}

.toolbar-spacer {
  flex: 1;
}

.run-status {
  font-weight: 600;
}

.run-running { color: var(--accent-green); }
.run-paused { color: var(--accent-orange); }
.run-completed { color: var(--accent-green); }
.run-failed { color: var(--accent-red); }
.run-cancelled { color: var(--text-secondary); }

.run-progress {
  color: var(--text-secondary);
}

.canvas-btn {
  background: transparent;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: inherit;
  cursor: pointer;
  padding: 2px 8px;
  font-size: 11px;
}

.canvas-btn:hover {
  background: var(--bg-hover);
}

.canvas-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.canvas-btn:disabled:hover {
  background: transparent;
}

.canvas-btn.danger:hover { background: rgba(188, 63, 60, 0.25); }
.canvas-btn.drill { font-size: 10px; padding: 0 6px; margin-top: 3px; }
.canvas-btn.approve:hover { background: rgba(73, 156, 84, 0.25); }
.canvas-btn.reject:hover { background: rgba(188, 63, 60, 0.25); }

.canvas-body {
  flex: 1;
  position: relative;
  overflow: auto;
}

.edge-layer {
  position: absolute;
  left: 0;
  top: 0;
  pointer-events: none;
}

.edge-path {
  fill: none;
  stroke: var(--border-color);
  stroke-width: 1.5;
  marker-end: url(#fc-arrow);
}

.edge-path.edge-conditional {
  stroke: var(--accent-orange);
  stroke-dasharray: 5 4;
}

/* 路径可视化三态（⑭ 补⑤）：walked 实线高亮 / skipped 置灰虚线 */
.edge-path.edge-walked {
  stroke: var(--accent-green);
  stroke-width: 2;
}

.edge-path.edge-skipped {
  stroke: var(--text-secondary);
  stroke-dasharray: 4 4;
  opacity: 0.55;
}

.edge-badge {
  font-size: 9px;
  text-anchor: middle;
}

.edge-badge-skipped { fill: var(--text-secondary); }
.edge-badge-pass { fill: var(--accent-green); font-size: 11px; }
.edge-badge-fail { fill: var(--accent-red); font-size: 11px; }

.edge-arrow {
  fill: var(--border-color);
}

.edge-label {
  fill: var(--accent-orange);
  font-size: 10px;
  text-anchor: middle;
}

.node-card {
  position: absolute;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-darkest);
  padding: 6px 8px;
  min-height: 52px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
}

.node-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.node-title {
  font-weight: 500;
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.node-meta {
  display: flex;
  gap: 8px;
  margin-top: 2px;
  font-size: 10px;
  color: var(--text-secondary);
}

.node-summary {
  margin-top: 2px;
  font-size: 10px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* join 裁决徽标 / 剩余预算（§3.1 补⑨ + ⑮） */
.node-verdict-badge {
  margin-left: auto;
  font-size: 9px;
  color: var(--accent-orange);
  flex-shrink: 0;
}

.node-budget {
  font-size: 9px;
  color: var(--text-secondary);
}

.node-budget-low {
  color: var(--accent-orange);
  font-weight: 600;
}

.node-pending .node-status-dot { color: var(--text-secondary); }
.node-running .node-status-dot { color: var(--accent-green); animation: fc-pulse 1.2s infinite; }
.node-interrupted { border-color: var(--accent-orange); }
.node-interrupted .node-status-dot { color: var(--accent-orange); }
/* 挂起类别分色（§3.1：input 蓝描边 / approval 橙描边） */
.node-interrupted-input { border-color: #7aa2f7; }
.node-interrupted-input .node-status-dot { color: #7aa2f7; }
.node-completed { border-color: var(--accent-green); }
.node-completed .node-status-dot { color: var(--accent-green); }
.node-failed { border-color: var(--accent-red); }
.node-failed .node-status-dot { color: var(--accent-red); }
.node-skipped { opacity: 0.55; }
.node-skipped .node-status-dot { color: var(--text-secondary); }
.node-cancelled { opacity: 0.7; }
.node-cancelled .node-status-dot { color: var(--text-secondary); }

@keyframes fc-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}

.approval-inline {
  display: flex;
  gap: 4px;
  margin-top: 4px;
}

.approval-input {
  flex: 1;
  min-width: 0;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 3px;
  color: inherit;
  font-size: 10px;
  padding: 1px 4px;
  outline: none;
}

.approval-input:focus {
  border-color: var(--accent-orange);
}

.canvas-empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  font-size: 12px;
}
</style>
