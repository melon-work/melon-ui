<template>
  <div class="flp" data-testid="flow-level-panel">
    <!-- 审阅状态（⑯ 修正：人保存即审——展示静态说明，不做回 draft 确认） -->
    <div class="section">审阅状态</div>
    <div class="review-box">
      <span class="badge" :class="def.createdBy?.kind === 'agent' ? 'agent' : 'user'">
        {{ def.createdBy?.kind === 'agent' ? '🤖 AI 创建' : '👤 人工创建' }}
      </span>
      <span class="badge" :class="def.reviewStatus === 'draft' ? 'draft' : 'reviewed'">
        {{ def.reviewStatus === 'draft' ? '🟡 draft · 首运需审批' : '已审阅' }}
      </span>
      <span v-if="def.version" class="badge ver" title="版本链（digest 变化才递增）">v{{ def.version }}</span>
      <div class="static-note">人工在编辑器保存即视为审阅（createdBy 更新为保存者）。AI 经工具面修改将使流程回 draft 并触发首运审批。</div>
    </div>

    <div class="section">描述</div>
    <textarea class="f-textarea" rows="2" data-testid="flow-description" :value="def.description ?? ''"
      placeholder="流程用途说明（可选）" @input="emitDef({ description: ($event.target as HTMLTextAreaElement).value || undefined })" />

    <!-- vars 表 -->
    <div class="section">vars（流程变量） <span class="sub">定义级，运行期只读，&{vars.*} 引用</span></div>
    <div v-for="(v, k) in def.vars ?? {}" :key="k" class="kv-row">
      <input class="f-input k" :value="k" disabled title="变量名" />
      <input class="f-input" :value="JSON.stringify(v)" data-testid="var-value" placeholder="JSON 值"
        @change="setVar(k, ($event.target as HTMLInputElement).value)" />
      <button type="button" class="x-btn" title="删除变量" @click="delVar(k)">✕</button>
    </div>
    <div class="kv-row">
      <input ref="varNewKeyEl" class="f-input k" placeholder="key" data-testid="var-new-key" />
      <input ref="varNewValEl" class="f-input" placeholder='JSON 值，如 "src/"' data-testid="var-new-val" />
      <button type="button" class="add-btn" data-testid="var-add" @click="addVar">＋</button>
    </div>

    <!-- expose.inputs -->
    <div class="section">expose.inputs（对外参数） <span class="sub">资产化流程的调用面；留空 = 非资产化</span></div>
    <template v-for="(ed, k) in def.expose?.inputs ?? {}" :key="k">
      <div class="kv-row">
        <input class="f-input k" :value="k" disabled title="参数名" />
        <select class="f-select" :value="ed.from" data-testid="expin-from"
          @change="setExpIn(k, { from: ($event.target as HTMLSelectElement).value })">
          <option v-for="o in nodeFieldOpts" :key="o" :value="o">{{ o }}</option>
          <option v-if="ed.from && !nodeFieldOpts.includes(ed.from)" :value="ed.from">{{ ed.from }}（缺失）</option>
        </select>
        <input type="checkbox" class="cb" :checked="ed.required" title="必填"
          @change="setExpIn(k, { required: ($event.target as HTMLInputElement).checked })" />
        <button type="button" class="x-btn" title="删除参数" @click="delExpIn(k)">✕</button>
      </div>
      <div class="kv-row sub-row">
        <span class="k-spacer" />
        <input class="f-input" :value="ed.description ?? ''" placeholder="参数描述"
          @change="setExpIn(k, { description: ($event.target as HTMLInputElement).value || undefined })" />
      </div>
    </template>
    <div class="kv-row">
      <input ref="expinNewKeyEl" class="f-input k" placeholder="参数名" data-testid="expin-new-key" />
      <button type="button" class="add-btn" data-testid="expin-add" @click="addExpIn">＋ 添加参数</button>
    </div>

    <!-- expose.outputs -->
    <div class="section">expose.outputs（暴露产出） <span class="sub">暴露名 → &{nodes.x.output.y}</span></div>
    <div v-for="(ed, k) in def.expose?.outputs ?? {}" :key="k" class="kv-row">
      <input class="f-input k" :value="k" disabled title="暴露名" />
      <input class="f-input" :value="ed.from" placeholder="&{nodes.x.output.y}" data-testid="expout-from"
        @change="setExpOut(k, ($event.target as HTMLInputElement).value)" />
      <button type="button" class="x-btn" title="删除" @click="delExpOut(k)">✕</button>
    </div>
    <div class="kv-row">
      <input ref="expoutNewKeyEl" class="f-input k" placeholder="暴露名" data-testid="expout-new-key" />
      <button type="button" class="add-btn" data-testid="expout-add" @click="addExpOut">＋ 添加产出</button>
    </div>
  </div>
</template>

<script setup lang="ts">
// FlowLevelPanel —— 流程级面板（设计 §2.3【⑭ 补②④】）：审阅状态徽章（⑯ 规则：
// 人保存即审、AI 修改回 draft 的静态说明）+ 描述 + vars 表 + expose 边界契约编辑
// （inputs 参数面：来源字段选择器/必填/描述；outputs 暴露表）。
import { computed, ref } from 'vue'
import type { FlowDefinition } from '@/api/flow'

const props = defineProps<{
  def: FlowDefinition
  /** 节点字段候选（expose.inputs 来源选择器）：['nodeId.form.字段' | 'nodeId.字段'] */
  typeFieldsOf: (nodeId: string) => string[]
}>()
const emit = defineEmits<{ (e: 'update:def', patch: Partial<FlowDefinition>): void }>()

/** expose.inputs 来源候选：input 节点 = form 字段；其余 = 描述符字段 */
const nodeFieldOpts = computed(() => {
  const opts: string[] = []
  for (const n of props.def.nodes) {
    if (n.type === 'input') {
      for (const fk of Object.keys((n.input as Record<string, any>)?.form ?? {})) opts.push(`${n.id}.form.${fk}`)
    } else {
      for (const fk of props.typeFieldsOf(n.id)) opts.push(`${n.id}.${fk}`)
    }
  }
  return opts
})

function emitDef(patch: Partial<FlowDefinition>) {
  emit('update:def', patch)
}

// ── vars ──
const varNewKeyEl = ref<HTMLInputElement | null>(null)
const varNewValEl = ref<HTMLInputElement | null>(null)
function setVar(k: string, json: string) {
  try {
    const vars = { ...(props.def.vars ?? {}), [k]: JSON.parse(json) }
    emitDef({ vars })
  } catch {
    // 非法 JSON 不提交（失焦保留原值——与值编辑器 JSON 草稿同纪律）
  }
}
function addVar() {
  const k = varNewKeyEl.value?.value.trim()
  if (!k) return
  let v: unknown = ''
  try {
    v = JSON.parse(varNewValEl.value?.value || '""')
  } catch {
    v = varNewValEl.value?.value ?? ''
  }
  emitDef({ vars: { ...(props.def.vars ?? {}), [k]: v } })
  if (varNewKeyEl.value) varNewKeyEl.value.value = ''
  if (varNewValEl.value) varNewValEl.value.value = ''
}
function delVar(k: string) {
  const vars = { ...(props.def.vars ?? {}) }
  delete vars[k]
  emitDef({ vars })
}

// ── expose ──
const expinNewKeyEl = ref<HTMLInputElement | null>(null)
const expoutNewKeyEl = ref<HTMLInputElement | null>(null)
function setExpIn(k: string, patch: { from?: string; required?: boolean; description?: string }) {
  const inputs = { ...(props.def.expose?.inputs ?? {}) }
  inputs[k] = { ...inputs[k], ...patch }
  emitDef({ expose: { ...props.def.expose, inputs } })
}
function addExpIn() {
  const k = expinNewKeyEl.value?.value.trim()
  if (!k) return
  const first = nodeFieldOpts.value[0]
  setExpIn(k, { from: first ?? '', required: false })
  if (expinNewKeyEl.value) expinNewKeyEl.value.value = ''
}
function delExpIn(k: string) {
  const inputs = { ...(props.def.expose?.inputs ?? {}) }
  delete inputs[k]
  emitDef({ expose: { ...props.def.expose, inputs } })
}
function setExpOut(k: string, from: string) {
  const outputs = { ...(props.def.expose?.outputs ?? {}), [k]: { ...((props.def.expose?.outputs ?? {})[k]), from } }
  emitDef({ expose: { ...props.def.expose, outputs } })
}
function addExpOut() {
  const k = expoutNewKeyEl.value?.value.trim()
  if (!k) return
  setExpOut(k, '&{nodes.')
  if (expoutNewKeyEl.value) expoutNewKeyEl.value.value = ''
}
function delExpOut(k: string) {
  const outputs = { ...(props.def.expose?.outputs ?? {}) }
  delete outputs[k]
  emitDef({ expose: { ...props.def.expose, outputs } })
}
</script>

<style scoped>
.flp { display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
.section { font-weight: 600; margin-top: 8px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.sub { color: var(--text-secondary); font-size: 10px; font-weight: 400; }
.review-box { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.badge { border-radius: 8px; font-size: 10px; padding: 1px 8px; border: 1px solid var(--border-color); }
.badge.agent { border-color: #7aa2f7; color: #7aa2f7; }
.badge.draft { border-color: #e0af68; color: #e0af68; }
.badge.reviewed, .badge.user, .badge.ver { color: var(--text-secondary); }
.static-note { color: var(--text-secondary); font-size: 10px; line-height: 1.5; width: 100%; }
.kv-row { display: flex; gap: 4px; align-items: center; margin-bottom: 4px; }
.kv-row .k { flex: 0 0 90px; }
.k-spacer { flex: 0 0 94px; }
.sub-row { margin-top: -4px; }
.f-input, .f-select {
  background: var(--bg-dark); border: 1px solid var(--border-color); border-radius: 3px;
  color: inherit; font-size: 11px; padding: 3px 6px; outline: none; min-width: 0; flex: 1;
}
.f-textarea {
  background: var(--bg-dark); border: 1px solid var(--border-color); border-radius: 3px;
  color: inherit; font-size: 11px; padding: 3px 6px; outline: none; width: 100%; box-sizing: border-box;
  resize: vertical;
}
.cb { flex: 0 0 auto; width: auto; }
.x-btn { background: transparent; border: none; color: var(--text-secondary); cursor: pointer; flex-shrink: 0; }
.x-btn:hover { color: var(--accent-red, #bc3f3c); }
.add-btn { background: transparent; border: 1px dashed var(--border-color); border-radius: 3px; color: var(--text-secondary); cursor: pointer; font-size: 11px; padding: 2px 8px; }
.add-btn:hover { border-color: var(--accent-orange); color: var(--accent-orange); }
</style>
