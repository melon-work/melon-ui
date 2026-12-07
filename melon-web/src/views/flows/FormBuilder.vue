<template>
  <div class="fb" :data-testid="`fb-${node.id}`">
    <div v-for="[k, fd] of formEntries" :key="k" class="kv-row">
      <input class="f-input k" :value="k" disabled title="字段名" />
      <select class="f-select type" :data-testid="`fb-type-${k}`" :value="fd.type" @change="setField(k, { type: ($event.target as HTMLSelectElement).value as FormFieldType })">
        <option v-for="t in FIELD_TYPES" :key="t" :value="t">{{ t }}</option>
      </select>
      <input type="checkbox" class="cb" :checked="fd.required" title="必填" @change="setField(k, { required: ($event.target as HTMLInputElement).checked })" />
      <input
        class="f-input" :value="fd.type === 'enum' ? (fd.values ?? []).join(',') : String(fd.default ?? '')"
        :placeholder="fd.type === 'enum' ? '枚举值,逗号分隔' : '默认值'"
        :title="fd.type === 'enum' ? '枚举值' : '默认值'"
        :data-testid="`fb-default-${k}`"
        @change="setField(k, fd.type === 'enum' ? { values: ($event.target as HTMLInputElement).value.split(',').map((s) => s.trim()).filter(Boolean) } : { default: parseDefault(($event.target as HTMLInputElement).value) })"
      />
      <button type="button" class="x-btn" title="删除字段" :data-testid="`fb-del-${k}`" @click="delField(k)">✕</button>
    </div>
    <div class="kv-row">
      <input ref="newKeyEl" class="f-input k" placeholder="新字段名" data-testid="fb-new-key" />
      <button type="button" class="add-btn" data-testid="fb-add" @click="addField">＋ 添加字段</button>
    </div>
    <div class="f-desc">input 节点的输出 key = 表单字段名（下游 &{nodes.*.output.<字段>} 引用）。</div>
  </div>
</template>

<script setup lang="ts">
// FormBuilder —— input 节点的表单定义构建器（设计 §2.1 类型专属表单）：
// 字段增删行 + 类型下拉（string/number/boolean/enum/secret）+ required + default/枚举值。
// form 即产物：写入 node.input.form（同结构被运行期表单卡与 RunDialog 回退推导消费）。
import { computed, ref } from 'vue'
import type { FlowNode, FormField, FormFieldType } from '@/api/flow'

const props = defineProps<{ node: FlowNode }>()

const FIELD_TYPES: FormFieldType[] = ['string', 'number', 'boolean', 'enum', 'secret']
const newKeyEl = ref<HTMLInputElement | null>(null)

const formEntries = computed<[string, FormField][]>(() =>
  Object.entries((props.node.input as Record<string, any>)?.form ?? {}) as [string, FormField][],
)

function setForm(form: Record<string, FormField>) {
  props.node.input = { ...(props.node.input as Record<string, unknown>), form } as FlowNode['input']
}
function setField(k: string, patch: Partial<FormField>) {
  const form = { ...(formEntries.value as unknown as Record<string, FormField>) }
  form[k] = { ...form[k], ...patch }
  setForm(form)
}
function delField(k: string) {
  const form = { ...(formEntries.value as unknown as Record<string, FormField>) }
  delete form[k]
  setForm(form)
}
function addField() {
  const k = newKeyEl.value?.value.trim()
  if (!k) return
  const form = { ...(formEntries.value as unknown as Record<string, FormField>) }
  form[k] = { label: k, type: 'string', required: false }
  setForm(form)
  if (newKeyEl.value) newKeyEl.value.value = ''
}
function parseDefault(v: string): unknown {
  if (v === '') return undefined
  if (v === 'true') return true
  if (v === 'false') return false
  const n = Number(v)
  return Number.isFinite(n) && /^-?\d+(\.\d+)?$/.test(v) ? n : v
}
</script>

<style scoped>
.fb { display: flex; flex-direction: column; gap: 4px; }
.kv-row { display: flex; gap: 4px; align-items: center; }
.kv-row .k { flex: 0 0 74px; }
.f-select.type { flex: 0 0 70px; }
.f-input, .f-select {
  background: var(--bg-dark); border: 1px solid var(--border-color); border-radius: 3px;
  color: inherit; font-size: 11px; padding: 3px 6px; outline: none; min-width: 0; flex: 1;
}
.cb { flex: 0 0 auto; width: auto; }
.x-btn { background: transparent; border: none; color: var(--text-secondary); cursor: pointer; flex-shrink: 0; }
.x-btn:hover { color: var(--accent-red, #bc3f3c); }
.add-btn { background: transparent; border: 1px dashed var(--border-color); border-radius: 3px; color: var(--text-secondary); cursor: pointer; font-size: 11px; padding: 2px 8px; }
.add-btn:hover { border-color: var(--accent-orange); color: var(--accent-orange); }
.f-desc { color: var(--text-secondary); font-size: 10px; line-height: 1.5; }
</style>
