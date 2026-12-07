<template>
  <div class="flow-editor" :data-flow-id="flowId">
    <!-- 顶栏：面板开关/名称/徽章/运行/校验/JSON/保存（原型 #104：▦节点/▤属性） -->
    <div class="editor-toolbar">
      <button
        class="editor-btn" :class="{ active: showPal }" data-testid="toggle-palette"
        title="节点库面板" @click="showPal = !showPal"
      >▦ 节点</button>
      <input v-model="draft.label" class="title-input" placeholder="流程名称" data-testid="editor-label" />
      <span class="flow-id-text">#{{ flowId || '（未保存）' }} · 格式 v2</span>
      <span v-if="draft.createdBy?.kind === 'agent'" class="badge agent" title="由 AI 工具面创建">🤖 AI 创建</span>
      <span v-if="draft.reviewStatus === 'draft'" class="badge draft" title="首运前需人工审批">🟡 待首运审批</span>
      <span v-else-if="draft.version" class="badge ver" title="版本（digest 变化才递增）">v{{ draft.version }}</span>
      <div class="toolbar-spacer" />
      <span v-if="errorCount" class="validation-error" data-testid="editor-error">❌ {{ errorCount }} 个校验错误</span>
      <button
        class="editor-btn" :class="{ active: showInsp }" data-testid="toggle-inspector"
        title="属性面板" @click="showInsp = !showInsp"
      >▤ 属性</button>
      <button class="editor-btn" data-testid="run-btn" @click="runOpen = true">▶ 运行</button>
      <button class="editor-btn" data-testid="validate-btn" :disabled="validating" @click="onValidate">
        {{ validating ? '校验中…' : '✓ 校验' }}
      </button>
      <button class="editor-btn" :class="{ active: showJson }" title="实时序列化" @click="showJson = !showJson">{ } JSON</button>
      <button class="editor-btn primary" :disabled="saving" data-testid="save-btn" @click="onSave">
        {{ saving ? '保存中…' : '💾 保存' }}
      </button>
    </div>

    <div class="editor-body">
      <!-- 画布平铺占满 + 悬浮面板（原型 #104 迭代） -->
      <div class="canvas-wrap" @dragover.prevent @drop="onDropToCanvas">
        <VueFlow
          :nodes="(vfNodes as unknown as Node[])"
          :edges="(vfEdges as unknown as Edge[])"
          :default-viewport="{ zoom: 1 }"
          :min-zoom="0.3"
          :max-zoom="2"
          fit-view-on-init
          :connectable="true"
          @connect="onConnect"
          @nodes-change="onNodesChange"
          @node-click="selectNode"
          @edge-click="selectEdge"
          @pane-click="selection = null"
        >
          <!-- 自定义节点卡：chips（起点/join/超时/产出 key）+ 校验标红（原型同构） -->
          <template #node-flow-card="np">
            <div
              class="ff-node" :class="{ invalid: issueMark.nodeIds.has(np.id) }"
              :data-node-id="np.id"
            >
              <Handle type="target" :position="Position.Left" />
              <div class="ff-head">
                <span>{{ typeIcon((np.data as FlowNode).type) }}</span>
                <span class="ff-title">{{ (np.data as FlowNode).label || np.id }}</span>
                <span class="ff-type">{{ (np.data as FlowNode).type }}</span>
              </div>
              <div class="ff-chips">
                <span v-for="c in chipsOf(np.id)" :key="c.text" class="ff-chip" :class="c.cls">{{ c.text }}</span>
              </div>
              <Handle type="source" :position="Position.Right" />
            </div>
          </template>
          <Background pattern-color="#3c3f41" :gap="20" />
          <Controls />
          <MiniMap />
        </VueFlow>
        <div v-if="showJson" class="json-drawer" data-testid="json-drawer">
          <div class="json-h">{ } FlowDefinition v2（画布实时序列化 · SSOT）
            <button class="editor-btn" @click="copyJson">复制</button>
            <button class="editor-btn" @click="showJson = false">✕</button>
          </div>
          <pre class="json-b">{{ jsonText }}</pre>
        </div>

        <!-- palette 悬浮面板（左） -->
        <div v-if="showPal" class="palette float-panel" data-testid="palette">
          <div class="pal-title">
            节点类型（flow/nodeTypes 驱动）
            <button class="editor-btn pal-close" data-testid="close-palette" title="收起" @click="showPal = false">✕</button>
          </div>
          <div v-for="g in paletteGroups" :key="g.key" class="pal-group">
            <div class="pal-group-h">{{ g.label }}</div>
            <div
              v-for="td in g.items" :key="td.type"
              class="pal-item" :class="{ disabled: td.available === false }"
              :data-testid="`pal-${td.type}`"
              :title="td.description || td.type"
              :draggable="td.available !== false"
              @dragstart="onPalDragStart($event, td.type)"
              @click="addNode(td)"
            >
              <span class="pi-icon">{{ typeIcon(td.type) }}</span>
              <div>
                <div class="pi-label">{{ td.label || td.type }}</div>
                <div class="pi-desc">{{ td.available === false ? td.description : td.type }}</div>
              </div>
            </div>
          </div>
          <div class="pal-hint">点击或拖入画布添加节点；新类型只需后端在 flowNodeTypes 声明词条即可出现在此。</div>
        </div>

        <!-- inspector 悬浮面板（右；选中节点/边自动打开） -->
        <div v-if="showInsp" class="side-panel float-panel" data-testid="inspector">
          <div class="tabs">
            <button v-for="[k, t] in TABS" :key="k" :class="{ active: tab === k }" :data-testid="`tab-${k}`" @click="selection = null; tab = k">{{ t }}</button>
            <button class="editor-btn insp-close" data-testid="close-inspector" title="收起（选中节点/边时自动打开）" @click="showInsp = false">✕</button>
          </div>

        <!-- 节点 tab -->
        <template v-if="tab === 'node'">
          <template v-if="selNode">
            <div class="panel-header">
              <span>{{ typeIcon(selNode.type) }} {{ selNode.label || selNode.id }}</span>
              <button class="editor-btn danger" title="删除节点" data-testid="del-node" @click="removeNode(selNode.id)">🗑</button>
            </div>
            <div class="form-row"><label class="form-label">id</label><input class="form-input" :value="selNode.id" disabled /></div>
            <div class="form-row"><label class="form-label">label</label>
              <input v-model="selNode.label" class="form-input" placeholder="节点名称" /></div>
            <div class="panel-hint">{{ typeDefOf(selNode.type)?.description }}（类型 {{ selNode.type }}）</div>

            <!-- 描述符驱动字段（三态值编辑器；form 类型走表单构建器） -->
            <div v-for="[key, fd] in typeFields(selNode.type)" :key="key" class="form-block" :data-testid="`field-${key}`">
              <div class="f-head">
                <span class="f-label">{{ fd.label || key }}<span v-if="fd.required" class="req"> *</span>
                  <span class="f-key">{{ key }}</span></span>
              </div>
              <FormBuilder v-if="fd.type === 'form'" :node="selNode" />
              <FlowValueEditor
                v-else
                :model-value="(selNode.input as Record<string, unknown>)[key]"
                :field="fd" :nodes="refCandidates" :vars="varNames" :testid="`${selNode.id}-${key}`"
                @update:model-value="(v) => selNode && setInput(selNode, key, v)"
              />
              <div v-if="fd.description && fd.type !== 'form'" class="f-desc">{{ fd.description }}</div>
            </div>

            <!-- 汇合（≥2 入边） -->
            <JoinEditor
              :node-id="selNode.id" :join="selNode.join" :deps="incomingOf(selNode.id)"
              @update:join="(v) => { if (selNode) selNode.join = v }"
            />

            <!-- outputs 声明编辑 -->
            <div v-if="!outputsFromForm(selNode.type)" class="panel-section">
              outputs 声明 <span class="sub">builtin: {{ builtinKeysOf(selNode.type).join(', ') || '（无）' }}</span>
            </div>
            <div v-for="(od, k) in selNode.outputs ?? {}" :key="k" class="kv-row">
              <input class="form-input k" :value="k" disabled />
              <input class="form-input" :value="od.description ?? ''" placeholder="描述" @change="setOutputDesc(selNode, k, ($event.target as HTMLInputElement).value)" />
              <button class="editor-btn danger" @click="removeOutput(selNode, k)">✕</button>
            </div>
            <div v-if="!outputsFromForm(selNode.type)" class="kv-row">
              <input ref="outNewKeyEl" class="form-input k" placeholder="key" data-testid="out-new-key" />
              <button class="editor-btn" data-testid="out-add" @click="addOutput(selNode)">＋</button>
            </div>

            <!-- 依赖边速览 -->
            <div class="panel-section">依赖边 <span class="sub">连线即 dependsOn</span></div>
            <div v-for="e in incomingOf(selNode.id)" :key="e" class="kv-row">
              <span class="edge-name">{{ e }}</span>
              <button class="editor-btn" :data-testid="`edit-edge-${e}`" @click="selectEdgeById(e)">编辑边</button>
            </div>
            <div v-if="!incomingOf(selNode.id).length" class="panel-hint">无依赖（首波节点）</div>
          </template>
          <div v-else class="panel-hint">点击画布节点编辑属性；从 palette 点击添加节点；拖端口连线建立依赖。</div>
        </template>

        <!-- 边 tab -->
        <template v-else-if="tab === 'edge'">
          <template v-if="selEdge">
            <div class="panel-header">
              <span>边 {{ selEdge.source }} → {{ selEdge.target }}</span>
              <button class="editor-btn danger" title="删除连线" data-testid="del-edge" @click="removeEdge(selEdge)">🗑</button>
            </div>
            <EdgeConditionEditor
              :source="selEdge.source" :target="selEdge.target"
              :when="edgeWhen(selEdge)" :where="edgeWhere(selEdge) ?? ''"
              :source-keys="outputKeysOf(selEdge.source)" :source-label="nodeLabel(selEdge.source)"
              :source-outgoing="outgoingOf(selEdge.source).length"
              @update:when="(v) => setEdgeWhen(selEdge, v)"
              @update:where="(v) => setEdgeWhere(selEdge, v)"
            />
          </template>
          <div v-else class="panel-hint">点击画布上的连线编辑边属性（when / where 条件）。</div>
        </template>

        <!-- 流程 tab -->
        <template v-else>
          <FlowLevelPanel :def="draft" :type-fields-of="typeFieldsOfNode" @update:def="patchDef" />
        </template>
        </div>
      </div>
    </div>

    <!-- 底栏：校验清单（点击定位） -->
    <div class="bottombar" data-testid="bottombar">
      <div class="bb-summary" @click="bbOpen = !bbOpen">
        <span v-if="!issues.length" class="ok">✓ 未发现问题</span>
        <template v-else>
          <span v-if="errorCount" class="err">❌ {{ errorCount }} 错误</span>
          <span v-if="warnCount" class="warn">⚠ {{ warnCount }} 警告</span>
        </template>
        <span class="hint">点节点/边编辑 · 点击错误定位 {{ bbOpen ? '▾' : '▴' }}</span>
      </div>
      <div v-if="bbOpen && issues.length" class="bb-list">
        <div
          v-for="(v, i) in issues" :key="i" class="bb-item" :class="v.level"
          :data-testid="`issue-${i}`" @click="locate(v)"
        >
          <span class="lv">{{ v.level === 'error' ? '❌' : '⚠' }}</span>
          <span class="path">{{ v.path }}</span>
          <span>{{ v.message }}</span>
        </div>
      </div>
    </div>

    <!-- 运行对话框（inputs 预填） -->
    <RunDialog :open="runOpen" :def="draft" @close="runOpen = false" @run="onRun" />
  </div>
</template>

<script setup lang="ts">
// FlowEditor v2（14C1/C2 + 14E 编辑侧 + 14F expose 编辑面）：
// - palette/节点表单全部由 flow/nodeTypes 全量描述符驱动（铁律：新类型零前端代码）；
// - `&{}` 三态值编辑器（FlowValueEditor）/ 边条件构建器（EdgeConditionEditor）/
//   join 编辑（JoinEditor）/ 流程级面板（FlowLevelPanel）/ 运行对话框（RunDialog）；
// - 校验循环：本地轻校验（保存前快失败）+ 后端 flow/validateDefinition 权威清单
//   （issues path → 画布元素定位：nodes.<id> / nodes.<id>.dependsOn[<上游>] / flow.*）；
// - FlowDefinition JSON 是 SSOT（保存 = flow/import；编辑不落盘直到保存——D3 两态纪律）。
import { computed, onMounted, ref, watch } from 'vue'
import { VueFlow, useVueFlow, Handle, Position, type Connection, type Edge, type Node, type NodeChange } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import { MiniMap } from '@vue-flow/minimap'
import { useFlows, validateFlowDefinition } from '@/composables/useFlows'
import type {
  EdgeWhen,
  FlowDefinition,
  FlowNode,
  NodeFieldDecl,
  NodeTypeSignature,
  OutputDecl,
} from '@/api/flow'
import { edgeTag, issueMarks, nodeChips } from './editorCanvas'
import FlowValueEditor from './FlowValueEditor.vue'
import FormBuilder from './FormBuilder.vue'
import EdgeConditionEditor from './EdgeConditionEditor.vue'
import JoinEditor from './JoinEditor.vue'
import FlowLevelPanel from './FlowLevelPanel.vue'
import RunDialog from './RunDialog.vue'

interface VfNode {
  id: string
  position: { x: number; y: number }
  data: Record<string, unknown>
  [key: string]: unknown
}
interface VfEdge {
  id: string
  source: string
  target: string
  animated?: boolean
  [key: string]: unknown
}

const props = defineProps<{ data?: { flowId?: string } }>()
const flows = useFlows()
const flowId = computed(() => props.data?.flowId || '')
const { applyNodeChanges, screenToFlowCoordinate } = useVueFlow()

const TABS = [['node', '节点'], ['edge', '边'], ['flow', '流程']] as const
const tab = ref<'node' | 'edge' | 'flow'>('node')
/** 悬浮面板显隐（原型 #104：▦节点/▤属性 开关 + 选中自动打开） */
const showPal = ref(true)
const showInsp = ref(true)
/** 选中元素：node:<id> | edge:<source>=><target> | null（null = tab 默认态） */
const selection = ref<string | null>(null)
const runOpen = ref(false)
const showJson = ref(false)
const saving = ref(false)
const validating = ref(false)
const bbOpen = ref(false)

// ── 定义草稿（SSOT）：节点对象直接挂在 Vue Flow 节点 data 上 ──
const draft = ref<FlowDefinition>({ id: '', label: '', vars: {}, nodes: [] })
const vfNodes = ref<VfNode[]>([])
const vfEdges = ref<VfEdge[]>([])

const selNode = computed<FlowNode | null>(() => {
  const key = selection.value
  if (tab.value !== 'node' || !key?.startsWith('node:')) return null
  const id = key.slice(5)
  return draft.value.nodes.find((n) => n.id === id) ?? null
})
const selEdge = computed<{ source: string; target: string } | null>(() => {
  const key = selection.value
  if (tab.value !== 'edge' || !key?.startsWith('edge:')) return null
  const [source, target] = key.slice(5).split('=>')
  return source && target ? { source, target } : null
})

// ── nodeTypes 描述符工具 ──
function typeDefOf(type: string): NodeTypeSignature | undefined {
  return flows.state.nodeTypes.find((t) => t.type === type)
}
function typeFields(type: string): [string, NodeFieldDecl][] {
  const sig = typeDefOf(type)
  if (!sig) return []
  return Object.entries(sig.fields ?? {}) as [string, NodeFieldDecl][]
}
function typeFieldsOfNode(nodeId: string): string[] {
  const n = draft.value.nodes.find((x) => x.id === nodeId)
  return n ? typeFields(n.type).map(([k]) => k) : []
}
const GROUP_OF: Record<string, 'exec' | 'human'> = { approval: 'human', input: 'human' }
const paletteGroups = computed(() => {
  const types = flows.state.nodeTypes
  const groupOf = (t: NodeTypeSignature): 'exec' | 'human' | 'soon' => {
    if (t.available === false) return 'soon'
    if (GROUP_OF[t.type]) return GROUP_OF[t.type]
    if (t.invoke?.[0]?.engine === 'interrupt') return 'human'
    return 'exec'
  }
  const by: Record<string, NodeTypeSignature[]> = { exec: [], human: [], soon: [] }
  for (const t of types) by[groupOf(t)].push(t)
  return [
    { key: 'exec', label: '执行类（sync / async）', items: by.exec },
    { key: 'human', label: '挂起类（interrupt）', items: by.human },
    ...(by.soon.length ? [{ key: 'soon', label: '即将推出', items: by.soon }] : []),
  ].filter((g) => g.items.length)
})
function typeIcon(type: string): string {
  const icons: Record<string, string> = {
    process: '⚙', 'ai-task': '🤖', tool: '🔧', agent: '🧠',
    approval: '👤', input: '✋', mcp: '🔌', subflow: '↻',
  }
  return icons[type] ?? '•'
}
/** 节点产出 key 候选：builtin ∪ 声明 outputs；input 节点 = 表单字段 */
function outputKeysOf(nodeId: string): string[] {
  const n = draft.value.nodes.find((x) => x.id === nodeId)
  if (!n) return []
  if (n.type === 'input') return Object.keys((n.input as Record<string, any>)?.form ?? {})
  const sig = typeDefOf(n.type)
  const keys = new Set([...Object.keys(sig?.builtinOutputs ?? {}), ...Object.keys(n.outputs ?? {})])
  keys.delete('(表单字段)')
  keys.delete('(响应)')
  return [...keys]
}
function outputsFromForm(type: string): boolean {
  return type === 'input'
}
function builtinKeysOf(type: string): string[] {
  return Object.keys(typeDefOf(type)?.builtinOutputs ?? {}).filter((k) => !k.startsWith('('))
}
function nodeLabel(id: string): string {
  return draft.value.nodes.find((n) => n.id === id)?.label || id
}

// ── &{} 引用候选（值编辑器 binding/补全数据源） ──
const refCandidates = computed(() =>
  draft.value.nodes.map((n) => ({ id: n.id, label: n.label || n.id, keys: outputKeysOf(n.id) })),
)
const varNames = computed(() => Object.keys(draft.value.vars ?? {}))

// ── 边（dependsOn 是唯一数据源；view model 派生） ──
const edgeId = (source: string, target: string) => `edge:${source}=>${target}`
interface EdgeView { source: string; target: string; when: EdgeWhen; where?: string }
function edgesView(): EdgeView[] {
  const list: EdgeView[] = []
  for (const n of draft.value.nodes) {
    for (const d of n.dependsOn ?? []) {
      const o = typeof d === 'string' ? { node: d } : d
      list.push({ source: o.node, target: n.id, when: o.when ?? 'success', where: o.where })
    }
  }
  return list
}
function incomingOf(nodeId: string): string[] {
  return edgesView().filter((e) => e.target === nodeId).map((e) => e.source)
}
function outgoingOf(nodeId: string): string[] {
  return edgesView().filter((e) => e.source === nodeId).map((e) => e.target)
}
function edgeWhen(e: { source: string; target: string }): EdgeWhen {
  const hit = edgesView().find((x) => x.source === e.source && x.target === e.target)
  return hit?.when ?? 'success'
}
function edgeWhere(e: { source: string; target: string }): string | undefined {
  return edgesView().find((x) => x.source === e.source && x.target === e.target)?.where
}
function setEdgeWhen(e: { source: string; target: string } | null, when: EdgeWhen) {
  if (!e) return
  patchDepends(e.target, e.source, (o) => ({ ...o, when: when === 'success' ? undefined : when }))
}
function setEdgeWhere(e: { source: string; target: string } | null, where: string) {
  if (!e) return
  patchDepends(e.target, e.source, (o) => ({ ...o, where: where.trim() || undefined }))
}
/** 就地改写 target 节点 dependsOn 中来自 source 的边（裸串/对象双形态归一化） */
function patchDepends(
  target: string,
  source: string,
  patch: (o: { node: string; when?: EdgeWhen; where?: string }) => { node: string; when?: EdgeWhen; where?: string },
) {
  const n = draft.value.nodes.find((x) => x.id === target)
  if (!n) return
  n.dependsOn = (n.dependsOn ?? []).map((d) => {
    const o = typeof d === 'string' ? { node: d } : { ...d }
    if (o.node !== source) return d
    const next = patch(o)
    // 裸串糖：无 when/where 的边序列化为裸串（与后端落盘形态一致）
    if (!next.when && !next.where) return next.node
    const slim: { node: string; when?: EdgeWhen; where?: string } = { node: next.node }
    if (next.when) slim.when = next.when
    if (next.where) slim.where = next.where
    return slim
  })
}

// ── 定义 ↔ 画布同步 ──
function rebuildVfNodes() {
  vfNodes.value = draft.value.nodes.map((n, idx) => ({
    id: n.id,
    type: 'flow-card', // 自定义节点槽（chips + 校验标红 + 端口）
    position: positions.value[n.id] ?? { x: 60 + (idx % 4) * 220, y: 60 + Math.floor(idx / 4) * 140 },
    data: n as unknown as Record<string, unknown>,
  }))
}
function rebuildVfEdges() {
  const all = edgesView()
  vfEdges.value = all.map((e) => {
    const outs = all.filter((x) => x.source === e.source)
    const tag = edgeTag(e.when, e.where, outs.length, outs.some((o) => o.where))
    const invalid = issueMark.value.edgeIds.has(`${e.source}=>${e.target}`)
    const edge: VfEdge = {
      id: edgeId(e.source, e.target),
      source: e.source,
      target: e.target,
      animated: e.when !== 'success' || !!e.where,
    }
    // 标签仅在有意义时设置（空串会渲染空 EdgeText——jsdom getBBox 崩）
    if (tag) edge.label = tag.text
    const cls = [tag?.cls.join(' '), invalid ? 'edge-invalid' : ''].filter(Boolean).join(' ')
    if (cls) edge.class = cls
    return edge
  })
}
// 位置记忆（编辑会话内）：Vue Flow 拖动只改 vfNodes，回写 positions
const positions = ref<Record<string, { x: number; y: number }>>({})
watch(vfNodes, (list) => {
  for (const n of list) positions.value[n.id] = { ...n.position }
}, { deep: true })
watch(
  () => JSON.stringify(draft.value.nodes.map((n) => [n.id, n.dependsOn])),
  () => rebuildVfEdges(),
)

async function load() {
  if (!flowId.value) return
  try {
    const def = await flows.loadFlow(flowId.value)
    if (!def) return
    draft.value = JSON.parse(JSON.stringify(def))
    positions.value = {}
    rebuildVfNodes()
    rebuildVfEdges()
    issues.value = []
  } catch (e) {
    issues.value = [{ level: 'error', path: 'flow', code: -32603, message: `读取流程失败: ${e}` }]
  }
}

// ── 编辑交互 ──
let seq = 1
function addNode(td: NodeTypeSignature, at?: { x: number; y: number }) {
  if (td.available === false) return
  let id = `${td.type.split('-')[0]}-${seq}`
  while (draft.value.nodes.some((n) => n.id === id)) {
    seq++
    id = `${td.type.split('-')[0]}-${seq}`
  }
  seq++
  const defaults: Record<string, Record<string, unknown>> = {
    process: { command: 'echo', args: ['hello'] },
    'ai-task': { prompt: '', retry: 1 },
    approval: { message: '' },
    input: { form: { field1: { label: 'field1', type: 'string', required: true } } },
    tool: { target: '', method: '' },
    agent: { prompt: '', timeout: 1800 },
  }
  const node = {
    id, type: td.type, label: td.label || td.type,
    input: { ...(defaults[td.type] ?? {}) },
    dependsOn: [],
  } as FlowNode
  draft.value.nodes.push(node)
  positions.value[id] = at
    ? { x: Math.round(at.x), y: Math.round(at.y) }
    : { x: 60 + ((draft.value.nodes.length * 80) % 560), y: 60 + ((draft.value.nodes.length * 70) % 380) }
  rebuildVfNodes()
  tab.value = 'node'
  selection.value = `node:${id}`
  showInsp.value = true
}
function removeNode(id: string) {
  draft.value.nodes = draft.value.nodes.filter((n) => n.id !== id)
  for (const n of draft.value.nodes) {
    n.dependsOn = (n.dependsOn ?? []).filter((d) => (typeof d === 'string' ? d : d.node) !== id)
  }
  delete positions.value[id]
  rebuildVfNodes()
  rebuildVfEdges()
  if (selection.value === `node:${id}`) selection.value = null
}
function onConnect(conn: Connection) {
  if (conn.source === conn.target) return
  const n = draft.value.nodes.find((x) => x.id === conn.target)
  if (!n) return
  if ((n.dependsOn ?? []).some((d) => (typeof d === 'string' ? d : d.node) === conn.source)) return
  if (reaches(conn.target, conn.source)) {
    issues.value = [{ level: 'error', path: 'flow', code: -32081, message: `该连线会形成依赖环：${conn.target} → ${conn.source}` }]
    bbOpen.value = true
    return
  }
  n.dependsOn = [...(n.dependsOn ?? []), conn.source]
  rebuildVfEdges()
  tab.value = 'edge'
  selection.value = edgeId(conn.source, conn.target)
  showInsp.value = true
}
function reaches(from: string, to: string): boolean {
  const seen = new Set<string>()
  const stack = [from]
  while (stack.length) {
    const cur = stack.pop()!
    if (cur === to) return true
    if (seen.has(cur)) continue
    seen.add(cur)
    for (const t of outgoingOf(cur)) stack.push(t)
  }
  return false
}
function removeEdge(e: { source: string; target: string }) {
  const n = draft.value.nodes.find((x) => x.id === e.target)
  if (n) n.dependsOn = (n.dependsOn ?? []).filter((d) => (typeof d === 'string' ? d : d.node) !== e.source)
  if (selection.value === edgeId(e.source, e.target)) selection.value = null
  rebuildVfEdges()
}
function selectNode({ node }: { node: Node }) {
  tab.value = 'node'
  selection.value = `node:${node.id}`
  showInsp.value = true // 原型 #104：选中自动打开属性面板
}
function selectEdge({ edge }: { edge: Edge }) {
  const [source, target] = edge.id.replace(/^edge:/, '').split('=>')
  tab.value = 'edge'
  selection.value = `edge:${source}=>${target}`
  showInsp.value = true
}
function selectEdgeById(source: string) {
  const target = selNode.value?.id
  if (!target) return
  tab.value = 'edge'
  selection.value = edgeId(source, target)
  showInsp.value = true
}
function onNodesChange(changes: NodeChange[]) {
  applyNodeChanges(changes)
}

// ── palette 拖入画布（原型：draggable 词条 → drop 位置落点） ──
const PAL_DRAG_MIME = 'application/x-flow-node-type'
function onPalDragStart(e: DragEvent, type: string) {
  e.dataTransfer?.setData(PAL_DRAG_MIME, type)
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy'
}
function onDropToCanvas(e: DragEvent) {
  const type = e.dataTransfer?.getData(PAL_DRAG_MIME)
  if (!type) return
  const td = flows.state.nodeTypes.find((t) => t.type === type)
  if (!td) return
  const pos = screenToFlowCoordinate({ x: e.clientX, y: e.clientY })
  addNode(td, pos)
}

// ── 画布 chips / 校验标红（原型同构；数据源 issueMark） ──
const issueMark = computed(() => issueMarks(issues.value.map((v) => v.path)))
function chipsOf(nodeId: string): { text: string; cls: string }[] {
  const n = draft.value.nodes.find((x) => x.id === nodeId)
  if (!n) return []
  const timeout = (n.input as Record<string, unknown>)?.timeout
  return nodeChips(incomingOf(nodeId).length, n.join, timeout, outputKeysOf(nodeId))
}

// ── 字段/outputs/流程级编辑 ──
function setInput(n: FlowNode, key: string, v: unknown) {
  const input = { ...(n.input as Record<string, unknown>) }
  if (v === undefined || v === null || v === '') delete input[key]
  else input[key] = v
  n.input = input as FlowNode['input']
}
const outNewKeyEl = ref<HTMLInputElement | null>(null)
function addOutput(n: FlowNode | null) {
  const k = outNewKeyEl.value?.value.trim()
  if (!k || !n) return
  n.outputs = { ...(n.outputs ?? {}), [k]: { description: '' } as OutputDecl }
  if (outNewKeyEl.value) outNewKeyEl.value.value = ''
}
function setOutputDesc(n: FlowNode, k: string, desc: string) {
  n.outputs = { ...(n.outputs ?? {}), [k]: { ...(n.outputs?.[k] ?? {}), description: desc } }
}
function removeOutput(n: FlowNode | null, k: string) {
  if (!n?.outputs) return
  const next = { ...n.outputs }
  delete next[k]
  n.outputs = next
}
function patchDef(patch: Partial<FlowDefinition>) {
  draft.value = { ...draft.value, ...patch }
}

// ── 校验循环（本地轻校验 + 后端权威清单；同源出边重叠警告在前端补） ──
interface EditorIssue { level: 'error' | 'warn'; path: string; code: number | string; message: string }
const issues = ref<EditorIssue[]>([])
// 校验清单变化 → 边标红/标签重算（issueMark 经 rebuildVfEdges 消费）
watch(issues, () => rebuildVfEdges())
const errorCount = computed(() => issues.value.filter((v) => v.level === 'error').length)
const warnCount = computed(() => issues.value.filter((v) => v.level === 'warn').length)

async function onValidate() {
  validating.value = true
  try {
    const remote = await flows.validateDefinitionRemote(draft.value)
    if (remote) {
      issues.value = remote.issues.map((i) => ({ level: 'error' as const, path: i.path, code: i.code, message: i.message }))
    } else {
      const err = validateFlowDefinition(draft.value)
      issues.value = err ? [{ level: 'error', path: 'flow', code: -32602, message: err }] : []
    }
    // 前端补：同源出边谓词重叠 / 多 else（对齐后端"警告不强制"）
    for (const n of draft.value.nodes) {
      const outs = edgesView().filter((e) => e.source === n.id)
      const wheres = outs.filter((e) => e.where).map((e) => e.where)
      if (new Set(wheres).size !== wheres.length) {
        issues.value.push({ level: 'warn', path: `nodes.${n.id}`, code: 'overlap', message: `节点 ${n.id}：出边谓词重叠（相同条件出现多次）` })
      }
      if (outs.length > 1 && wheres.length && outs.filter((e) => !e.where).length > 1) {
        issues.value.push({ level: 'warn', path: `nodes.${n.id}`, code: 'else', message: `节点 ${n.id}：分支存在多个 else（无 where）出边` })
      }
    }
    bbOpen.value = true
  } finally {
    validating.value = false
  }
}

/** path → 画布元素定位：nodes.<id>... 选节点；dependsOn[<上游>] 切边；flow.* 切流程 tab */
function locate(v: EditorIssue) {
  const m = v.path.match(/^nodes\.([\w-]+)(?:\.dependsOn\[([\w-]+)\])?/)
  if (m) {
    if (m[2]) {
      tab.value = 'edge'
      selection.value = edgeId(m[2], m[1])
    } else {
      tab.value = 'node'
      selection.value = `node:${m[1]}`
    }
    showInsp.value = true // 定位即打开属性面板（原型 #104）
  } else {
    tab.value = 'flow'
    selection.value = null
    showInsp.value = true
  }
}

// ── JSON 抽屉 / 复制 ──
const jsonText = computed(() => JSON.stringify(toDefinition(), null, 2))
function toDefinition(): FlowDefinition {
  return JSON.parse(JSON.stringify({ ...draft.value }))
}
function copyJson() {
  void navigator.clipboard?.writeText(jsonText.value)
}

// ── 保存 / 运行 ──
async function onSave() {
  const err = validateFlowDefinition(draft.value)
  if (err) {
    issues.value = [{ level: 'error', path: 'flow', code: -32602, message: err }]
    bbOpen.value = true
    return
  }
  saving.value = true
  try {
    const importErr = await flows.importFlow(toDefinition())
    if (importErr) {
      issues.value = [{ level: 'error', path: 'flow', code: -32602, message: importErr }]
      bbOpen.value = true
      return
    }
    issues.value = []
    await load() // 回读：盖章/版本元数据刷新（createdBy/reviewStatus/version）
  } catch (e) {
    issues.value = [{ level: 'error', path: 'flow', code: -32603, message: `保存失败: ${e}` }]
  } finally {
    saving.value = false
  }
}
async function onRun(inputs: Record<string, unknown>) {
  await flows.runFlow(draft.value.id, undefined, { inputs })
}

onMounted(() => {
  flows.subscribe()
  void flows.refreshNodeTypes()
  void load()
})
watch(flowId, () => void load())
</script>

<style>
/* Vue Flow 基础样式（全局引入——组件库要求） */
@import '@vue-flow/core/dist/style.css';
@import '@vue-flow/core/dist/theme-default.css';
@import '@vue-flow/controls/dist/style.css';
@import '@vue-flow/minimap/dist/style.css';

.flow-editor .vue-flow { background: var(--bg-dark); color: var(--text-primary); }
.flow-editor .vue-flow__node-default {
  background: var(--bg-darkest); border: 1px solid var(--border-color); border-radius: 6px;
  color: var(--text-primary); font-size: 11px; padding: 6px 10px;
}
.flow-editor .vue-flow__node-default.selected,
.flow-editor .vue-flow__node.selected { border-color: var(--accent-orange); box-shadow: 0 0 0 1px var(--accent-orange); }
.flow-editor .vue-flow__handle { background: var(--accent-orange); border: 1px solid var(--bg-darkest); }
.flow-editor .vue-flow__edge-path { stroke: var(--text-secondary); }
.flow-editor .vue-flow__edge.selected .vue-flow__edge-path { stroke: var(--accent-orange); }
.flow-editor .vue-flow__connection-path { stroke: var(--accent-orange); }
.flow-editor .vue-flow__edge-text { fill: var(--text-primary); }
.flow-editor .vue-flow__edge-textbg { fill: var(--bg-dark); }
.flow-editor .vue-flow__controls { border: 1px solid var(--border-color); box-shadow: none; }
.flow-editor .vue-flow__controls-button {
  background: var(--bg-darkest); border-bottom: 1px solid var(--border-color);
  color: var(--text-primary); fill: var(--text-primary);
}
.flow-editor .vue-flow__controls-button:hover { background: var(--bg-hover); }
.flow-editor .vue-flow__minimap { background: var(--bg-darkest); }
.flow-editor .vue-flow__minimap-mask { fill: rgba(60, 63, 65, 0.6); }

/* 自定义节点卡（#node-flow-card 槽）：chips + 校验标红 */
.flow-editor .vue-flow__node-flow-card { padding: 0; border: none; background: none; }
.flow-editor .ff-node {
  min-width: 150px; max-width: 200px; background: var(--bg-darkest);
  border: 1px solid var(--border-color); border-radius: 6px; padding: 5px 10px;
  font-size: 11px; color: var(--text-primary);
}
.flow-editor .ff-node.invalid { border-color: var(--accent-red, #bc3f3c); box-shadow: 0 0 0 1px var(--accent-red, #bc3f3c); }
.flow-editor .vue-flow__node.selected .ff-node { border-color: var(--accent-orange); box-shadow: 0 0 0 1px var(--accent-orange); }
.flow-editor .ff-head { display: flex; align-items: center; gap: 6px; }
.flow-editor .ff-title { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.flow-editor .ff-type { color: var(--text-secondary); font-size: 10px; margin-left: auto; flex-shrink: 0; }
.flow-editor .ff-chips { display: flex; flex-wrap: wrap; gap: 3px; margin-top: 4px; }
.flow-editor .ff-chip {
  font-size: 9px; border: 1px solid var(--border-color); border-radius: 8px;
  padding: 0 5px; color: var(--text-secondary); font-family: var(--font-mono, monospace);
}
.flow-editor .ff-chip.start { color: var(--accent-green, #6dbf7e); border-color: var(--accent-green, #6dbf7e); }
.flow-editor .ff-chip.join { color: var(--accent-orange); border-color: var(--accent-orange); }

/* 边标签（where 短语 / else 徽标 / when）与校验标红 */
.flow-editor .vue-flow__edge.edge-invalid .vue-flow__edge-path { stroke: var(--accent-red, #bc3f3c); }
.flow-editor .vue-flow__edge.edge-invalid .vue-flow__edge-text { fill: var(--accent-red, #bc3f3c); }
.flow-editor .vue-flow__edge.edge-else .vue-flow__edge-text { font-style: italic; fill: var(--text-secondary); }
.flow-editor .vue-flow__edge__text { font-size: 10px; }
</style>

<style scoped>
.flow-editor {
  display: flex; flex-direction: column; flex: 1; min-width: 0; height: 100%;
  background: var(--bg-dark); color: var(--text-primary); overflow: hidden;
}
.editor-toolbar {
  display: flex; align-items: center; gap: 8px; padding: 6px 12px;
  border-bottom: 1px solid var(--border-color); font-size: 12px; flex-shrink: 0;
}
.title-input {
  background: transparent; border: 1px solid transparent; border-radius: 4px; color: inherit;
  font-size: 13px; font-weight: 600; padding: 2px 6px; min-width: 120px;
}
.title-input:hover { border-color: var(--border-color); }
.title-input:focus { border-color: var(--accent-orange); outline: none; }
.flow-id-text { color: var(--text-secondary); font-size: 11px; }
.badge { border-radius: 8px; font-size: 10px; padding: 1px 8px; border: 1px solid var(--border-color); flex-shrink: 0; }
.badge.agent { border-color: #7aa2f7; color: #7aa2f7; }
.badge.draft { border-color: #e0af68; color: #e0af68; }
.badge.ver { color: var(--text-secondary); }
.toolbar-spacer { flex: 1; }
.validation-error { color: var(--accent-red, #bc3f3c); font-size: 11px; }
.editor-btn {
  background: transparent; border: 1px solid var(--border-color); border-radius: 4px;
  color: inherit; cursor: pointer; padding: 2px 8px; font-size: 11px;
}
.editor-btn:hover { background: var(--bg-hover); }
.editor-btn.active { border-color: var(--accent-orange); color: var(--accent-orange); }
.editor-btn.primary { background: var(--accent-orange); border-color: var(--accent-orange); color: #fff; }
.editor-btn.primary:hover { background: var(--accent-orange-hover); }
.editor-btn.danger:hover { background: rgba(188, 63, 60, 0.25); }
.editor-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.editor-body { flex: 1; display: flex; min-height: 0; position: relative; }

/* 悬浮玻璃面板（原型 #104：画布平铺占满，palette/inspector 浮于其上） */
.float-panel {
  position: absolute; top: 10px; bottom: 10px; z-index: 20;
  background: color-mix(in srgb, var(--bg-darkest) 86%, transparent);
  backdrop-filter: blur(8px);
  border: 1px solid var(--border-color); border-radius: 8px;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
  overflow: hidden auto; font-size: 12px;
}

/* palette */
.palette { left: 10px; width: 196px; padding: 8px; }
.pal-title { font-weight: 600; margin-bottom: 8px; display: flex; align-items: center; justify-content: space-between; }
.pal-close { border: none; padding: 0 2px; font-size: 10px; }
.pal-group { margin-bottom: 10px; }
.pal-group-h { color: var(--text-secondary); font-size: 10px; margin-bottom: 4px; }
.pal-item {
  display: flex; gap: 8px; align-items: center; padding: 4px 6px; border-radius: 4px;
  border: 1px solid var(--border-color); margin-bottom: 4px; cursor: pointer;
}
.pal-item:hover { border-color: var(--accent-orange); }
.pal-item.disabled { opacity: 0.45; cursor: not-allowed; }
.pal-item.disabled:hover { border-color: var(--border-color); }
.pi-icon { flex-shrink: 0; }
.pi-label { font-size: 11px; }
.pi-desc { color: var(--text-secondary); font-size: 10px; }
.pal-hint { color: var(--text-secondary); font-size: 10px; line-height: 1.5; margin-top: 8px; }

.canvas-wrap { flex: 1; min-width: 0; position: relative; }
.json-drawer {
  position: absolute; left: 8px; right: 8px; bottom: 8px; max-height: 40%; z-index: 30;
  background: var(--bg-darkest); border: 1px solid var(--border-color); border-radius: 6px;
  display: flex; flex-direction: column; overflow: hidden;
}
.json-h {
  display: flex; align-items: center; gap: 8px; padding: 4px 8px; font-size: 11px;
  border-bottom: 1px solid var(--border-color);
}
.json-h .editor-btn { margin-left: auto; }
.json-b { flex: 1; overflow: auto; margin: 0; padding: 8px; font-size: 10px; font-family: var(--font-mono, monospace); }

/* inspector（悬浮右面板） */
.side-panel { right: 10px; width: 308px; padding: 8px 10px; }
.tabs { display: flex; gap: 2px; margin-bottom: 8px; align-items: center; }
.insp-close { border: none; padding: 0 2px; font-size: 10px; margin-left: 2px; }
.tabs button {
  flex: 1; background: transparent; border: 1px solid var(--border-color); border-radius: 4px 4px 0 0;
  border-bottom: none; color: var(--text-secondary); cursor: pointer; font-size: 11px; padding: 3px 0;
}
.tabs button.insp-close { flex: 0 0 auto; border: none; color: var(--text-secondary); cursor: pointer; }
.tabs button.active { background: var(--bg-dark); color: var(--text-primary); }
.panel-header {
  display: flex; align-items: center; justify-content: space-between;
  font-weight: 600; margin-bottom: 8px;
}
.panel-hint { color: var(--text-secondary); line-height: 1.6; font-size: 11px; margin-bottom: 6px; }
.panel-section { margin-top: 12px; padding-top: 8px; border-top: 1px solid var(--border-color); font-weight: 600; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.panel-section .sub { color: var(--text-secondary); font-size: 10px; font-weight: 400; }
.form-row { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.form-label { width: 52px; flex-shrink: 0; color: var(--text-secondary); font-size: 11px; }
.form-input {
  flex: 1; min-width: 0; background: var(--bg-dark); border: 1px solid var(--border-color);
  border-radius: 3px; color: inherit; font-size: 11px; padding: 3px 6px; outline: none;
}
.form-input:focus { border-color: var(--accent-orange); }
.form-input:disabled { opacity: 0.5; }
.form-block { margin-bottom: 10px; }
.f-head { display: flex; align-items: center; margin-bottom: 3px; gap: 6px; }
.f-label { font-size: 11px; }
.req { color: var(--accent-red, #bc3f3c); }
.f-key { color: var(--text-secondary); font-size: 10px; font-family: var(--font-mono, monospace); }
.f-desc { color: var(--text-secondary); font-size: 10px; line-height: 1.5; margin-top: 2px; }
.kv-row { display: flex; gap: 4px; align-items: center; margin-bottom: 4px; }
.kv-row .k { flex: 0 0 84px; }
.edge-name { flex: 1; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* bottombar */
.bottombar { border-top: 1px solid var(--border-color); background: var(--bg-darkest); flex-shrink: 0; font-size: 11px; }
.bb-summary { display: flex; gap: 10px; align-items: center; padding: 3px 12px; cursor: pointer; }
.bb-summary .ok { color: #6dbf7e; }
.bb-summary .err { color: var(--accent-red, #bc3f3c); }
.bb-summary .warn { color: #e0af68; }
.bb-summary .hint { color: var(--text-secondary); font-size: 10px; margin-left: auto; }
.bb-list { max-height: 120px; overflow-y: auto; border-top: 1px solid var(--border-color); }
.bb-item { display: flex; gap: 8px; padding: 2px 12px; cursor: pointer; align-items: baseline; }
.bb-item:hover { background: var(--bg-hover); }
.bb-item .path { font-family: var(--font-mono, monospace); font-size: 10px; color: var(--accent-orange); flex-shrink: 0; max-width: 200px; overflow: hidden; text-overflow: ellipsis; }
</style>
