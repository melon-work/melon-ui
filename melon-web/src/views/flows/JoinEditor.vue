<template>
  <div class="je" :data-testid="`je-${nodeId}`">
    <div class="section">汇合（join） <span class="sub">{{ deps.length }} 条入边</span></div>
    <div class="radio-row">
      <label><input type="radio" name="je-mode" value="all" :checked="!isExpr && join !== 'any'" @change="emitJoin('all')" /> all（默认：全部通过）</label>
      <label><input type="radio" name="je-mode" value="any" :checked="join === 'any'" @change="emitJoin('any')" /> any（任一通过）</label>
      <label><input type="radio" name="je-mode" value="expr" :checked="isExpr" @change="emitJoin('&{edge.' + deps[0] + '}')" /> 表达式</label>
    </div>
    <template v-if="isExpr">
      <div class="chips">
        <button v-for="d in deps" :key="d" type="button" class="chip" :title="`插入 edge.${d}`" @click="insert(`&{edge.${d}}`)">edge.{{ d }}</button>
        <button type="button" class="chip op" title="插入 &&" @click="insert(' && ')">and</button>
        <button type="button" class="chip op" title="插入 ||" @click="insert(' || ')">or</button>
        <button type="button" class="chip op" title="插入 !（非）" @click="insert('!')">not</button>
      </div>
      <input ref="exprEl" class="f-input" data-testid="join-expr" :value="join"
        placeholder="&{edge.test} && !&{edge.fix}" @input="emitJoin(($event.target as HTMLInputElement).value)" />
    </template>
  </div>
</template>

<script setup lang="ts">
// JoinEditor —— 节点级汇合编辑（设计 §2.2【⑭ 补①】：all/any 糖 + 布尔表达式，
// 操作数 = edge.<自身依赖> 芯片插入；表达式与后端谓词文法同源）。
import { computed, ref } from 'vue'

const props = defineProps<{
  nodeId: string
  join?: string
  /** 自身依赖（dependsOn 上游 id 集） */
  deps: string[]
}>()
const emit = defineEmits<{ (e: 'update:join', v: string | undefined): void }>()

const isExpr = computed(() => !!props.join && props.join !== 'all' && props.join !== 'any')
const exprEl = ref<HTMLInputElement | null>(null)

function emitJoin(v: string) {
  emit('update:join', v === 'all' ? undefined : v)
}
function insert(text: string) {
  const el = exprEl.value
  if (!el) return
  const pos = el.selectionStart ?? el.value.length
  const next = el.value.slice(0, pos) + text + el.value.slice(pos)
  emitJoin(next)
  requestAnimationFrame(() => {
    el.focus()
    el.setSelectionRange(pos + text.length, pos + text.length)
  })
}
</script>

<style scoped>
.je { display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
.section { font-weight: 600; display: flex; align-items: center; gap: 6px; }
.sub { color: var(--text-secondary); font-size: 10px; font-weight: 400; }
.radio-row { display: flex; gap: 12px; flex-wrap: wrap; font-size: 11px; }
.radio-row input { width: auto; }
.chips { display: flex; gap: 4px; flex-wrap: wrap; }
.chip {
  background: var(--bg-dark); border: 1px solid var(--border-color); border-radius: 10px;
  color: var(--text-primary); cursor: pointer; font-size: 10px; padding: 1px 8px;
  font-family: var(--font-mono, monospace);
}
.chip:hover, .chip.op:hover { border-color: var(--accent-orange); color: var(--accent-orange); }
.chip.op { color: var(--text-secondary); }
.f-input {
  background: var(--bg-dark); border: 1px solid var(--border-color); border-radius: 3px;
  color: inherit; font-size: 11px; padding: 3px 6px; outline: none; width: 100%; box-sizing: border-box;
  font-family: var(--font-mono, monospace);
}
</style>
