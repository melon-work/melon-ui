<template>
  <div class="ece" :data-testid="`ece-${source}-${target}`">
    <div class="section">when（上游终态门）</div>
    <div class="radio-row">
      <label v-for="[v, t] in WHEN_OPTS" :key="v">
        <input type="radio" name="ece-when" :value="v" :checked="when === v" @change="emitWhen(v)" /> {{ t }}
      </label>
    </div>

    <div class="section">
      where（输出值谓词）
      <button type="button" class="link-btn" data-testid="where-adv-toggle" @click="advanced = !advanced">
        {{ advanced ? '切换到构建器' : '高级：手写表达式' }}
      </button>
    </div>

    <template v-if="advanced">
      <textarea
        class="f-textarea" rows="3" data-testid="where-raw"
        :value="where" :placeholder="`&{nodes.${source}.output.key} == &quot;值&quot;`"
        @input="emitWhere(($event.target as HTMLTextAreaElement).value)"
      />
      <div class="f-desc">与节点表单的 &{} 编辑器同源语法；无法解析为行式的表达式只能在此编辑。</div>
    </template>
    <template v-else>
      <div v-if="!rows.length" class="else-note" data-testid="else-badge">
        此边无 where —— 作为 else 分支（when 通过即真）<template v-if="(sourceOutgoing ?? 0) > 1">；同源多出边时建议保留唯一 else</template>
      </div>
      <div v-for="(r, i) in rows" :key="i" class="where-row">
        <select class="f-select" :value="r.key" data-testid="where-key" @change="setRow(i, { key: ($event.target as HTMLSelectElement).value })">
          <option v-for="k in sourceKeys" :key="k" :value="k">{{ k }}</option>
          <option v-if="r.key && !sourceKeys.includes(r.key)" :value="r.key">{{ r.key }}（未声明）</option>
        </select>
        <select class="f-select op" :value="r.op" @change="setRow(i, { op: ($event.target as HTMLSelectElement).value })">
          <option v-for="o in OPS" :key="o" :value="o">{{ o }}</option>
        </select>
        <input class="f-input" :value="r.lit" placeholder='字面量，如 "pass" / 3' data-testid="where-lit"
          @input="setRow(i, { lit: ($event.target as HTMLInputElement).value })" />
        <button type="button" class="x-btn" title="删除条件" @click="delRow(i)">✕</button>
      </div>
      <button type="button" class="add-btn" data-testid="where-add" @click="addRow">＋ 添加条件</button>
      <div v-if="rows.length > 1" class="radio-row">
        <label><input type="radio" name="ece-joiner" value="&&" :checked="joiner === '&&'" @change="setJoiner('&&')" /> 全部满足（and）</label>
        <label><input type="radio" name="ece-joiner" value="||" :checked="joiner === '||'" @change="setJoiner('||')" /> 任一满足（or）</label>
      </div>
    </template>
    <div class="f-desc">操作数候选 = 上游节点「{{ sourceLabel }}」的产出 key（builtin ∪ 声明 outputs）。</div>
  </div>
</template>

<script setup lang="ts">
// EdgeConditionEditor —— 边属性编辑（设计 §2.2【⑭ 补①】）：
// when 终态门单选 + where 谓词行式构建器（操作数 = 上游产出 key 下拉 + 比较符 +
// 字面量；and/or 连接）+ 高级手写模式（不可解析为行式的表达式）+ else 徽标提示。
import { computed, ref } from 'vue'
import type { EdgeWhen } from '@/api/flow'

const props = defineProps<{
  source: string
  target: string
  when: EdgeWhen
  where: string
  /** 上游节点的产出 key 候选（builtin ∪ 声明 outputs） */
  sourceKeys: string[]
  sourceLabel?: string
  /** 上游出边总数（else 徽标提示用） */
  sourceOutgoing?: number
}>()
const emit = defineEmits<{
  (e: 'update:when', v: EdgeWhen): void
  (e: 'update:where', v: string): void
}>()

const WHEN_OPTS: [EdgeWhen, string][] = [
  ['success', '成功时'],
  ['failure', '失败时'],
  ['always', '总是'],
]
const OPS = ['==', '!=', '>', '>=', '<', '<='] as const

function emitWhen(v: EdgeWhen) {
  emit('update:when', v)
}
function emitWhere(v: string) {
  emit('update:where', v)
}

// ── where 行式模型 ↔ 表达式（对齐后端谓词文法子集：&{nodes.X.output.Y} op 字面量） ──
interface WhereRow { key: string; op: string; lit: string }
const advanced = ref(false)

function parseWhere(w: string): { joiner: '&&' | '||'; rows: WhereRow[] } | null {
  if (!w.trim()) return { joiner: '&&', rows: [] }
  let joiner: '&&' | '||' = '&&'
  let parts = [w]
  if (w.includes('&&')) parts = w.split('&&')
  else if (w.includes('||')) { joiner = '||'; parts = w.split('||') }
  else if (/\s+or\s+/i.test(w)) { joiner = '||'; parts = w.split(/\s+or\s+/i) }
  else if (/\s+and\s+/i.test(w)) parts = w.split(/\s+and\s+/i)
  const rows: WhereRow[] = []
  for (const p of parts) {
    const m = p.trim().match(/^&\{nodes\.([\w-]+)\.output\.([\w.-]+)\}\s*(==|!=|>=|<=|>|<)\s*(.+)$/)
    if (!m) return null
    rows.push({ key: m[2], op: m[3], lit: m[4].trim() })
  }
  return { joiner, rows }
}

const parsed = computed(() => parseWhere(props.where))
// 初始不可解析 → 直接进高级模式
if (props.where && !parseWhere(props.where)) advanced.value = true

const rows = computed<WhereRow[]>(() => parsed.value?.rows ?? [])
const joiner = computed<'&&' | '||'>(() => parsed.value?.joiner ?? '&&')

function build(rs: WhereRow[], j: '&&' | '||'): string {
  return rs.map((r) => `&{nodes.${props.source}.output.${r.key}} ${r.op} ${r.lit}`).join(` ${j} `)
}
function setRow(i: number, patch: Partial<WhereRow>) {
  if (!parsed.value) return
  const rs = parsed.value.rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r))
  emitWhere(build(rs, parsed.value.joiner))
}
function delRow(i: number) {
  if (!parsed.value) return
  emitWhere(build(parsed.value.rows.filter((_, idx) => idx !== i), parsed.value.joiner))
}
function addRow() {
  const rs = [...rows.value, { key: props.sourceKeys[0] ?? 'status', op: '==', lit: '""' }]
  emitWhere(build(rs, joiner.value))
}
function setJoiner(j: '&&' | '||') {
  emitWhere(build(rows.value, j))
}
</script>

<style scoped>
.ece { display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
.section { font-weight: 600; margin-top: 6px; display: flex; align-items: center; gap: 8px; }
.radio-row { display: flex; gap: 12px; flex-wrap: wrap; font-size: 11px; }
.radio-row input { width: auto; }
.link-btn { background: transparent; border: none; color: var(--accent-orange); cursor: pointer; font-size: 10px; padding: 0; }
.where-row { display: flex; gap: 4px; align-items: center; }
.where-row .op { flex: 0 0 52px; }
.f-select, .f-input {
  background: var(--bg-dark); border: 1px solid var(--border-color); border-radius: 3px;
  color: inherit; font-size: 11px; padding: 3px 6px; outline: none; min-width: 0; flex: 1;
}
.f-textarea {
  background: var(--bg-dark); border: 1px solid var(--border-color); border-radius: 3px;
  color: inherit; font-size: 11px; padding: 3px 6px; outline: none; width: 100%; box-sizing: border-box;
  resize: vertical; font-family: var(--font-mono, monospace);
}
.x-btn { background: transparent; border: none; color: var(--text-secondary); cursor: pointer; flex-shrink: 0; }
.x-btn:hover { color: var(--accent-red, #bc3f3c); }
.add-btn { background: transparent; border: 1px dashed var(--border-color); border-radius: 3px; color: var(--text-secondary); cursor: pointer; font-size: 11px; padding: 2px 8px; align-self: flex-start; }
.add-btn:hover { border-color: var(--accent-orange); color: var(--accent-orange); }
.else-note { background: var(--bg-dark); border: 1px solid var(--border-color); border-radius: 4px; color: var(--text-secondary); font-size: 11px; padding: 4px 8px; }
.f-desc { color: var(--text-secondary); font-size: 10px; line-height: 1.5; }
</style>
