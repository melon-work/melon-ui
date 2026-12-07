<template>
  <teleport to="body">
    <div v-if="open" class="run-overlay" data-testid="run-dialog" @click.self="$emit('close')">
      <div class="run-modal">
        <div class="modal-h">
          ▶ 运行「{{ def.label }}」
          <button type="button" class="x" data-testid="run-close" @click="$emit('close')">✕</button>
        </div>
        <div class="modal-b">
          <div class="derive-note" data-testid="run-note">{{ note }}</div>
          <div v-for="p in params" :key="p.key" class="form-row">
            <div class="f-head">
              <span class="f-label">{{ p.label }}<span v-if="p.required" class="req"> *</span>
                <span class="f-key">{{ p.key }}</span></span>
            </div>
            <select v-if="p.type === 'enum'" class="f-select" :data-testid="`run-${p.key}`"
              :value="draft[p.key] ?? ''" @change="setDraft(p.key, ($event.target as HTMLSelectElement).value)">
              <option value="">（挂起时再填）</option>
              <option v-for="v in p.values ?? []" :key="v" :value="v">{{ v }}</option>
            </select>
            <label v-else-if="p.type === 'boolean'" class="f-bool">
              <input type="checkbox" :data-testid="`run-${p.key}`" :checked="!!draft[p.key]"
                @change="setDraft(p.key, ($event.target as HTMLInputElement).checked)" /> 是
            </label>
            <input v-else-if="p.type === 'secret'" type="password" class="f-input" :data-testid="`run-${p.key}`"
              placeholder="（挂起时再填）" :value="draft[p.key] ?? ''" @input="setDraft(p.key, ($event.target as HTMLInputElement).value)" />
            <input v-else-if="p.type === 'number'" type="number" class="f-input" :data-testid="`run-${p.key}`"
              :value="draft[p.key] ?? p.def ?? ''" placeholder="（挂起时再填）" @input="setDraft(p.key, ($event.target as HTMLInputElement).value)" />
            <input v-else class="f-input" :data-testid="`run-${p.key}`"
              :value="draft[p.key] ?? p.def ?? ''" placeholder="（挂起时再填）" @input="setDraft(p.key, ($event.target as HTMLInputElement).value)" />
          </div>
          <div v-if="!params.length" class="f-desc">无可预填参数——点击启动直接运行。</div>
        </div>
        <div class="modal-f">
          <button type="button" class="btn" @click="$emit('close')">取消</button>
          <button type="button" class="btn primary" data-testid="run-submit" @click="submit">
            ▶ 启动{{ params.length ? '（预填可部分）' : '' }}
          </button>
        </div>
      </div>
    </div>
  </teleport>
</template>

<script setup lang="ts">
// RunDialog —— 运行入口对话框（设计 §2.4【⑭ 补③】：inputs 预填——人也是调用方）：
// - 参数面来自 expose.inputs 声明（nodeTypes 签名：参数名/类型/required/description）；
// - 未声明 expose.inputs 的流程回退到「无入边 input 节点」的 form 字段推导
//   （评审终审钉死——否则多数流程运行对话框为空）；
// - 部分预填合法（剩余字段挂起时填）；提交 flow/run {flowId, inputs}。
import { computed, reactive, ref, watch } from 'vue'
import type { FlowDefinition, FormField } from '@/api/flow'

const props = defineProps<{
  open: boolean
  def: FlowDefinition
}>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'run', inputs: Record<string, unknown>): void
}>()

interface RunParam { key: string; label: string; required: boolean; type: string; values?: string[]; def?: unknown }

/** 参数面推导：expose.inputs 优先；缺省回退无入边 input 节点的 form 字段 */
const params = computed<RunParam[]>(() => {
  const exposed = Object.entries(props.def.expose?.inputs ?? {})
  if (exposed.length) {
    return exposed.map(([k, ed]) => {
      const [nid, , fk] = (ed.from || '').split('.')
      const n = props.def.nodes.find((x) => x.id === nid)
      const fdef: FormField | undefined = n?.type === 'input'
        ? ((n.input as Record<string, any>)?.form ?? {})[fk]
        : undefined
      return {
        key: k,
        label: ed.description || k,
        required: !!ed.required,
        type: fdef?.type || 'string',
        values: fdef?.values,
        def: fdef?.default,
      }
    })
  }
  // 回退推导：无入边（自身无 dependsOn = 首波立即挂起）input 节点的 form 字段
  const list: RunParam[] = []
  for (const n of props.def.nodes) {
    if (n.type !== 'input' || (n.dependsOn?.length ?? 0) > 0) continue
    for (const [fk, fd] of Object.entries((n.input as Record<string, any>)?.form ?? {})) {
      list.push({
        key: `${n.id}.${fk}`,
        label: `${n.label || n.id} · ${(fd as FormField)?.label || fk}`,
        required: !!(fd as FormField)?.required,
        type: (fd as FormField)?.type || 'string',
        values: (fd as FormField)?.values,
        def: (fd as FormField)?.default,
      })
    }
  }
  return list
})

const note = computed(() => {
  if (Object.keys(props.def.expose?.inputs ?? {}).length) {
    return '参数面来自 expose.inputs 声明（与 AI/插件调用同一预填协议）。允许部分预填：未填字段在流程挂起时再填。'
  }
  return params.value.length
    ? '该流程未声明 expose.inputs —— 参数面由「无入边 input 节点」的表单字段推导（评审终审口径）。'
    : '该流程既无 expose.inputs 也无 input 节点，无可预填参数，将直接启动。'
})

const draft = reactive<Record<string, unknown>>({})
watch(() => props.open, (v) => {
  if (v) {
    // 重开重置（上次草稿不跨会话保留）
    for (const k of Object.keys(draft)) delete draft[k]
    for (const p of params.value) {
      if (p.def !== undefined && p.def !== null && p.def !== '') draft[p.key] = p.def
    }
  }
})
const submitted = ref(false)
function setDraft(key: string, v: unknown) {
  draft[key] = v
}
function submit() {
  if (submitted.value) return
  submitted.value = true
  // 回退推导的 key 形如 "nodeId.field"——input 节点消费的是裸字段名
  const inputs: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(draft)) {
    if (v === '' || v === undefined || v === null) continue
    const short = k.includes('.') ? k.split('.').slice(1).join('.') : k
    inputs[short] = v
  }
  emit('run', inputs)
  submitted.value = false
  emit('close')
}
</script>

<style scoped>
.run-overlay {
  position: fixed; inset: 0; z-index: 1000; background: rgba(0,0,0,.45);
  display: flex; align-items: center; justify-content: center;
}
.run-modal {
  background: var(--bg-darkest, #1e1f22); border: 1px solid var(--border-color, #3c3f41);
  border-radius: 8px; color: var(--text-primary, #ddd); width: 420px; max-width: 92vw;
  max-height: 80vh; display: flex; flex-direction: column;
}
.modal-h { display: flex; align-items: center; justify-content: space-between; font-weight: 600; font-size: 13px; padding: 10px 14px; border-bottom: 1px solid var(--border-color, #3c3f41); }
.modal-h .x { background: transparent; border: none; color: var(--text-secondary, #999); cursor: pointer; font-size: 12px; }
.modal-b { padding: 10px 14px; overflow-y: auto; }
.modal-f { display: flex; justify-content: flex-end; gap: 8px; padding: 10px 14px; border-top: 1px solid var(--border-color, #3c3f41); }
.derive-note { color: var(--text-secondary, #999); font-size: 10px; line-height: 1.5; background: var(--bg-dark, #2b2d30); border-radius: 4px; padding: 6px 8px; margin-bottom: 10px; }
.form-row { margin-bottom: 8px; }
.f-head { display: flex; align-items: center; margin-bottom: 3px; }
.f-label { font-size: 11px; }
.req { color: var(--accent-red, #bc3f3c); }
.f-key { color: var(--text-secondary, #999); font-size: 10px; margin-left: 6px; font-family: var(--font-mono, monospace); }
.f-input, .f-select {
  background: var(--bg-dark, #2b2d30); border: 1px solid var(--border-color, #3c3f41); border-radius: 3px;
  color: inherit; font-size: 11px; padding: 4px 8px; outline: none; width: 100%; box-sizing: border-box;
}
.f-bool { display: flex; gap: 6px; align-items: center; font-size: 11px; }
.f-bool input { width: auto; }
.f-desc { color: var(--text-secondary, #999); font-size: 11px; }
.btn { background: transparent; border: 1px solid var(--border-color, #3c3f41); border-radius: 4px; color: inherit; cursor: pointer; font-size: 11px; padding: 4px 12px; }
.btn:hover { background: var(--bg-hover, #3c3f41); }
.btn.primary { background: var(--accent-orange, #e0873a); border-color: var(--accent-orange, #e0873a); color: #fff; }
</style>
