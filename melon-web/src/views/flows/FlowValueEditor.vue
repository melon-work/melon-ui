<template>
  <div class="fve" :data-testid="`fve-${testid}`">
    <!-- 三态切换（form 类型走表单构建器，无三态） -->
    <div v-if="field.type !== 'form'" class="ve-modes" title="字面量 / 整值绑定 / 插值模板">
      <button type="button" :class="{ on: mode === 'literal' }" data-mode="literal" @click="setMode('literal')">值</button>
      <button type="button" :class="{ on: mode === 'binding' }" data-mode="binding" @click="setMode('binding')">⇄</button>
      <button type="button" :class="{ on: mode === 'template' }" data-mode="template" @click="setMode('template')">ƒ</button>
    </div>

    <!-- 整值绑定：来源节点 → 产出 key 两级下拉 + ?? 兜底 -->
    <div v-if="mode === 'binding'" class="ve-bind">
      <select class="f-select" data-part="node" :value="bindNode" @change="onBindNode">
        <option value="">（来源节点）</option>
        <option v-for="n in nodes" :key="n.id" :value="n.id">{{ n.label || n.id }}</option>
      </select>
      <select class="f-select" data-part="key" :value="bindKey" @change="onBindKey">
        <option value="">（产出 key）</option>
        <option v-for="k in bindKeys" :key="k" :value="k">{{ k }}</option>
      </select>
      <div v-if="bindExpr" class="ve-preview">{{ bindExpr }}</div>
      <div v-else class="ve-preview dim">选择节点与产出后生成 &{nodes.x.output.y}</div>
      <div class="fallback-row">
        <span class="fb-tag">??</span>
        <input class="f-input" :value="fallback" placeholder="兜底值（可选）" data-part="fallback" @input="onFallbackInput" />
      </div>
    </div>

    <!-- 插值模板：textarea + &{ 补全 + ?? 兜底 -->
    <div v-else-if="mode === 'template'" class="comp-host">
      <textarea
        ref="tplEl"
        class="f-textarea" rows="3" data-part="template"
        :value="templateCore"
        placeholder="支持内嵌 &{nodes.*.output.*} / &{vars.*}，输入 &{ 触发补全"
        @input="onTemplateInput"
        @keydown="onCompletionKeydown"
        @blur="completionOpen = false"
      />
      <div v-if="completionOpen && completionItems.length" class="completion-list">
        <div
          v-for="(c, i) in completionItems" :key="c.text"
          class="completion-item" :class="{ active: i === completionIndex }"
          @mousedown.prevent="applyCompletion(c.text)"
        >
          <span class="completion-text">{{ c.text }}</span>
          <span class="completion-hint">{{ c.hint }}</span>
        </div>
      </div>
      <div class="fallback-row">
        <span class="fb-tag">??</span>
        <input class="f-input" :value="fallback" placeholder="追加 ?? 兜底（可选）" data-part="tpl-fallback" @input="onFallbackInput" />
      </div>
    </div>

    <!-- 字面量：类型原生控件 -->
    <template v-else-if="field.type === 'number'">
      <input class="f-input" type="number" data-part="literal"
        :value="numText" :placeholder="`默认 ${field.default ?? '—'}`" @input="onNumber" />
    </template>
    <template v-else-if="field.type === 'boolean'">
      <label class="ve-bool"><input type="checkbox" data-part="literal" :checked="!!modelValue" @change="onBoolean" /> {{ field.label || '启用' }}</label>
    </template>
    <template v-else-if="field.type === 'object' || field.type === 'array'">
      <textarea class="f-textarea" rows="2" data-part="literal"
        :value="jsonText" :placeholder="jsonPlaceholder" @input="onJson" />
      <div v-if="jsonError" class="f-err">JSON 未解析，未提交</div>
    </template>
    <template v-else-if="field.enum?.length">
      <select class="f-select" data-part="literal" :value="String(modelValue ?? '')" @change="onEnum">
        <option value="">（未设置）</option>
        <option v-for="v in field.enum" :key="v" :value="v">{{ v }}</option>
      </select>
    </template>
    <template v-else>
      <input class="f-input" data-part="literal" :value="String(modelValue ?? '')" @input="onString" />
    </template>
  </div>
</template>

<script setup lang="ts">
// FlowValueEditor —— `&{}` 三态值编辑器（14C1 前端核心件，设计 §2.1）：
// - literal：按字段类型的原生控件（number/boolean/object/array/enum/string）
// - binding：整值绑定（来源节点 → 产出 key 两级下拉 → "&{nodes.x.output.y}"）+ ?? 兜底
// - template：内嵌插值（&{ 自动补全，候选 = 全图产出 ∪ vars）+ ?? 兜底
// 模式自动推断（值形态）+ 手动锁定（切换后保持）；值未变化时切模式不产值。
import { computed, ref } from 'vue'
import type { NodeFieldDecl } from '@/api/flow'

const props = defineProps<{
  modelValue: unknown
  field: NodeFieldDecl
  /** 候选来源：{id, label, keys}（keys = 该节点 builtin ∪ 声明 outputs 的产出 key） */
  nodes: { id: string; label: string; keys: string[] }[]
  vars?: string[]
  testid?: string
}>()
const emit = defineEmits<{ (e: 'update:modelValue', v: unknown): void }>()

// ── 模式推断与锁定 ──
function inferMode(v: unknown): 'literal' | 'binding' | 'template' {
  if (typeof v !== 'string') return 'literal'
  const core = v.split('??')[0].trim()
  if (/^&\{nodes\.[\w-]+\.output\.[\w.-]+\}$/.test(core)) return 'binding'
  if (v.includes('&{')) return 'template'
  return 'literal'
}
const lockedMode = ref<'literal' | 'binding' | 'template' | null>(null)
const mode = computed(() => lockedMode.value ?? inferMode(props.modelValue))
function setMode(m: 'literal' | 'binding' | 'template') {
  lockedMode.value = m
  if (m === 'binding') emit('update:modelValue', bindExpr.value || props.modelValue)
  else if (m === 'template' && typeof props.modelValue !== 'string') emit('update:modelValue', '')
}

// ── binding ──
const bindMatch = computed(() => {
  const v = typeof props.modelValue === 'string' ? props.modelValue.split('??')[0].trim() : ''
  return v.match(/^&\{nodes\.([\w-]+)\.output\.([\w.-]+)\}$/)
})
const bindNode = computed(() => bindMatch.value?.[1] ?? '')
const bindKey = computed(() => bindMatch.value?.[2] ?? '')
const bindKeys = computed(() => props.nodes.find((n) => n.id === bindNode.value)?.keys ?? [])
const bindExpr = computed(() =>
  bindNode.value && bindKey.value ? `&{nodes.${bindNode.value}.output.${bindKey.value}}` : '',
)
function onBindNode(e: Event) {
  const node = (e.target as HTMLSelectElement).value
  const keys = props.nodes.find((n) => n.id === node)?.keys ?? []
  emitExpr(node, keys[0] ?? '')
}
function onBindKey(e: Event) {
  emitExpr(bindNode.value, (e.target as HTMLSelectElement).value)
}
function emitExpr(node: string, key: string) {
  if (!node || !key) return
  const expr = `&{nodes.${node}.output.${key}}`
  lastCore.value = expr
  emit('update:modelValue', fallback.value ? `${expr} ?? ${fallback.value}` : expr)
}

// ── ?? 兜底（binding/template 共用：整值 = `expr ?? fb`；模板 = 追加） ──
// core 记忆在组件内（父组件 v-model 异步回灌前兜底输入也可用——props 派生会拿到旧值）
const lastCore = ref<string | null>(null)
const fallback = computed(() => {
  const v = props.modelValue
  if (typeof v !== 'string' || !v.includes('??')) return ''
  return v.split('??').slice(1).join('??').trim()
})
const templateCore = computed(() => {
  if (lastCore.value !== null) return lastCore.value
  return typeof props.modelValue === 'string' ? props.modelValue.split('??')[0].trimEnd() : ''
})
function onFallbackInput(e: Event) {
  syncFallback((e.target as HTMLInputElement).value)
}
function syncFallback(fb: string) {
  const core = lastCore.value ?? templateCore.value ?? bindExpr.value
  if (!core) return // 尚无引用主体，兜底无附着点
  emit('update:modelValue', fb ? `${core} ?? ${fb}` : core)
}

// ── template + 补全（复用 11E 补全交互） ──
const tplEl = ref<HTMLTextAreaElement | null>(null)
const completionOpen = ref(false)
const completionQuery = ref('')
const completionIndex = ref(0)
const completionItems = computed(() => {
  if (!completionQuery.value) return []
  const list: { text: string; hint: string }[] = []
  for (const n of props.nodes) {
    for (const k of n.keys) list.push({ text: `&{nodes.${n.id}.output.${k}}`, hint: `${n.label || n.id} · ${k}` })
  }
  for (const v of props.vars ?? []) list.push({ text: `&{vars.${v}}`, hint: '流程变量' })
  return list.filter((c) => c.text.startsWith(completionQuery.value)).slice(0, 8)
})
function onTemplateInput(e: Event) {
  const el = e.target as HTMLTextAreaElement
  lastCore.value = el.value
  const head = el.value.slice(0, el.selectionStart ?? el.value.length)
  const m = head.match(/&\{[\w.-]*$/)
  if (m) {
    completionOpen.value = true
    completionQuery.value = m[0]
    completionIndex.value = 0
  } else {
    completionOpen.value = false
  }
  emit('update:modelValue', el.value)
}
function onCompletionKeydown(e: KeyboardEvent) {
  if (!completionOpen.value || !completionItems.value.length) return
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    completionIndex.value = (completionIndex.value + 1) % completionItems.value.length
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    completionIndex.value = (completionIndex.value - 1 + completionItems.value.length) % completionItems.value.length
  } else if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault()
    applyCompletion(completionItems.value[completionIndex.value].text)
  } else if (e.key === 'Escape') {
    completionOpen.value = false
  }
}
function applyCompletion(text: string) {
  const el = tplEl.value
  if (!el) return
  const pos = el.selectionStart ?? el.value.length
  const head = el.value.slice(0, pos).replace(/&\{[\w.-]*$/, text)
  el.value = head + el.value.slice(pos)
  el.setSelectionRange(head.length, head.length)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  completionOpen.value = false
  el.focus()
}

// ── literal 控件 ──
const numText = computed(() => (props.modelValue === undefined || props.modelValue === null ? '' : String(props.modelValue)))
function onNumber(e: Event) {
  const t = (e.target as HTMLInputElement).value
  emit('update:modelValue', t === '' ? undefined : Number(t))
}
function onBoolean(e: Event) {
  emit('update:modelValue', (e.target as HTMLInputElement).checked)
}
function onEnum(e: Event) {
  const v = (e.target as HTMLSelectElement).value
  emit('update:modelValue', v === '' ? undefined : v)
}
function onString(e: Event) {
  emit('update:modelValue', (e.target as HTMLInputElement).value)
}
// object/array：JSON 文本草稿（未解析不提交——防半成品进定义）
const jsonDraft = ref<string | null>(null)
const jsonError = ref(false)
const jsonPlaceholder = computed(() => (props.field.type === 'array' ? `["a","b"]` : '{"k":"v"}'))
const jsonText = computed(() =>
  jsonDraft.value !== null
    ? jsonDraft.value
    : props.modelValue === undefined || props.modelValue === null
      ? ''
      : JSON.stringify(props.modelValue),
)
function onJson(e: Event) {
  const t = (e.target as HTMLTextAreaElement).value
  jsonDraft.value = t
  try {
    const v = t.trim() === '' ? undefined : JSON.parse(t)
    jsonError.value = false
    emit('update:modelValue', v)
  } catch {
    jsonError.value = true
  }
}
</script>

<style scoped>
.fve { display: flex; flex-direction: column; gap: 4px; }
.ve-modes { display: inline-flex; gap: 2px; }
.ve-modes button {
  background: transparent; border: 1px solid var(--border-color); border-radius: 3px;
  color: var(--text-secondary); cursor: pointer; font-size: 10px; padding: 1px 6px;
}
.ve-modes button.on { background: var(--accent-orange); border-color: var(--accent-orange); color: #fff; }
.ve-bind { display: flex; flex-direction: column; gap: 4px; }
.ve-preview { font-family: var(--font-mono, monospace); font-size: 10px; color: var(--text-primary); word-break: break-all; }
.ve-preview.dim { color: var(--text-secondary); }
.fallback-row { display: flex; align-items: center; gap: 4px; }
.fb-tag { font-family: var(--font-mono, monospace); color: var(--accent-orange); font-size: 10px; flex-shrink: 0; }
.f-input, .f-select {
  background: var(--bg-dark); border: 1px solid var(--border-color); border-radius: 3px;
  color: inherit; font-size: 11px; padding: 3px 6px; outline: none; width: 100%; box-sizing: border-box;
}
.f-input:focus, .f-select:focus { border-color: var(--accent-orange); }
.f-textarea {
  background: var(--bg-dark); border: 1px solid var(--border-color); border-radius: 3px;
  color: inherit; font-size: 11px; padding: 3px 6px; outline: none; width: 100%; box-sizing: border-box;
  resize: vertical; min-height: 48px; font-family: var(--font-mono, monospace);
}
.ve-bool { display: flex; gap: 6px; align-items: center; font-size: 11px; }
.ve-bool input { width: auto; }
.f-err { color: var(--accent-red, #bc3f3c); font-size: 10px; }
.comp-host { position: relative; }
.completion-list {
  position: absolute; top: 100%; left: 0; right: 0; z-index: 20;
  background: var(--bg-darkest); border: 1px solid var(--border-color); border-radius: 4px;
  box-shadow: 0 4px 12px rgba(0,0,0,.4); max-height: 180px; overflow-y: auto;
}
.completion-item { display: flex; justify-content: space-between; gap: 8px; padding: 4px 8px; cursor: pointer; font-size: 11px; }
.completion-item.active, .completion-item:hover { background: var(--bg-hover); }
.completion-text { font-family: var(--font-mono, monospace); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.completion-hint { color: var(--text-secondary); font-size: 10px; flex-shrink: 0; }
</style>
