<script setup lang="ts">
// ── 通用 pill 下拉：向上弹层，点击外部 / Esc 关闭 ──
import { onMounted, onUnmounted, ref } from 'vue'

export interface PillItem { id: string; label: string; hint?: string; danger?: boolean; title?: string }
export interface PillGroup { name?: string; items: PillItem[] }

defineProps<{
  label: string
  /** 显式标识（如 'posture' / 'model'），渲染 :data-pill 供 e2e/测试定位 */
  pillId: string
  /** 姿态色等修饰类（如 p-agent），渲染在根元素上 */
  pillClass?: string
  groups: PillGroup[]
  selectedId?: string
}>()
const emit = defineEmits<{
  select: [id: string]
  /** 由关变开时触发——调用方可借此刷新易陈旧的弹层数据 */
  open: []
}>()

const open = ref(false)
const root = ref<HTMLElement | null>(null)

function onDoc(e: MouseEvent) { if (root.value && !root.value.contains(e.target as Node)) open.value = false }
function onEsc(e: KeyboardEvent) { if (e.key === 'Escape') open.value = false }
onMounted(() => { document.addEventListener('click', onDoc); document.addEventListener('keydown', onEsc) })
onUnmounted(() => { document.removeEventListener('click', onDoc); document.removeEventListener('keydown', onEsc) })

function toggle() {
  open.value = !open.value
  if (open.value) emit('open')
}

function pick(id: string) { emit('select', id); open.value = false }
</script>

<template>
  <span ref="root" class="pill-dd" :class="pillClass">
    <button class="pill" :data-pill="pillId" :title="label" @click.stop="toggle">
      <span v-if="pillClass" class="pdot" /><span class="pl">{{ label }}</span>▾
    </button>
    <span v-if="open" class="pd-pop">
      <template v-for="(g, gi) in groups" :key="gi">
        <span v-if="g.name" class="pd-group">{{ g.name }}</span>
        <button v-for="it in g.items" :key="it.id" class="pd-item"
          :class="{ sel: it.id === selectedId, danger: it.danger }" :data-opt="it.id" :title="it.title" @click="pick(it.id)">
          {{ it.label }}<span v-if="it.hint" class="sub">{{ it.hint }}</span>
        </button>
      </template>
    </span>
  </span>
</template>

<style scoped>
/* 挤压友好：basis=0 使换行判定不按自然宽提前换行（窄面板先在行内收缩省略），
 * grow+max-width=max-content 让有空间时涨回自然宽、多余空间让给 c-spacer；
 * min-width 40px 地板——再窄宁可换行也不缩成细条 */
.pill-dd { position: relative; display: inline-flex; flex: 1 1 0; min-width: 40px; max-width: max-content; }
.pill { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--text-bright);
  background: var(--bg-darkest); border: 1px solid var(--border-color); padding: 2.5px 9px; border-radius: 11px;
  cursor: pointer; font-family: inherit; min-width: 0; }
/* 标签限宽省略（悬停 title 看全文）：工具栏单行不被长 agent 名/模型 id 撑破 */
.pill .pl { max-width: 88px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pill:hover { background: var(--bg-light); }
.pill .pdot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.p-ask .pdot { background: var(--accent-blue); }
.p-agent .pdot { background: var(--accent-green); }
.p-edit .pdot { background: var(--accent-orange); }
.p-full { border-color: var(--accent-red); }
.p-full .pdot { background: var(--accent-red); }
.pd-pop { position: absolute; bottom: calc(100% + 8px); left: 0; background: var(--bg-darkest);
  border: 1px solid var(--border-color); border-radius: 8px; padding: 4px; min-width: 190px; z-index: 70;
  box-shadow: 0 8px 24px rgba(0, 0, 0, .5); display: flex; flex-direction: column; }
.pd-group { font-size: 10.5px; color: var(--text-secondary); padding: 6px 10px 3px; letter-spacing: .5px; }
.pd-item { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 10px; border-radius: 5px;
  text-align: left; font-size: 12.5px; color: var(--text-primary); background: none; border: none;
  cursor: pointer; font-family: inherit; }
.pd-item:hover { background: var(--bg-light); }
.pd-item.sel { color: var(--text-white); }
.pd-item.sel::after { content: "✓"; margin-left: auto; color: var(--accent-blue); font-size: 11px; }
.pd-item.danger { color: var(--accent-red); }
.pd-item .sub { font-size: 10.5px; color: var(--text-secondary); margin-left: auto;
  max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pd-item.sel .sub { margin-left: 0; }
</style>
