<script setup lang="ts">
// ── 任务时间线（Composer ☑ 弹层）：全会话历史任务快照，自时间线 todo_write 工具卡派生 ──
// 派生纯函数在 ./taskTimeline.ts（单测共用）；组头点击跳转时间线对应工具卡位置。
import { computed } from 'vue'
import type { TaskSnapshot } from './taskTimeline'

const props = defineProps<{ snapshots: TaskSnapshot[] }>()
const emit = defineEmits<{ jump: [itemId: string] }>()

function doneOf(s: TaskSnapshot): number {
  return s.items.filter((i) => i.status === 'completed').length
}
function fmtTime(ts: number): string {
  return new Date(ts).toLocaleTimeString()
}
const newestTs = computed(() => (props.snapshots.length ? props.snapshots[0].ts : 0))
</script>

<template>
  <div class="task-tl" data-test="task-popover">
    <div class="tt-title">任务 · 本会话</div>
    <div v-if="!snapshots.length" class="tt-empty">本会话尚未建立任务清单</div>
    <div v-for="s in snapshots" :key="s.turnId || s.itemId" class="tt-group" data-test="task-group">
      <button class="tt-head" type="button" @click="emit('jump', s.itemId)">
        <span class="tt-time">{{ fmtTime(s.ts) }}</span>
        <span class="tt-count" :class="{ all: doneOf(s) === s.items.length }">{{ doneOf(s) }}/{{ s.items.length }}</span>
        <span class="tt-cur">{{ s.items.find((i) => i.status === 'in_progress')?.content ?? (doneOf(s) === s.items.length ? '已完成' : '') }}</span>
        <span v-if="s.ts === newestTs" class="tt-latest">最新</span>
        <span class="tt-spacer" />
        <span class="tt-open" title="定位到时间线">↗</span>
      </button>
      <div class="tt-list">
        <div v-for="(it, i) in s.items" :key="i" class="tt-item" :class="it.status">
          <span class="tt-mark">{{ it.status === 'completed' ? '☑' : it.status === 'in_progress' ? '◐' : '☐' }}</span>
          <span class="tt-text">{{ it.content }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.task-tl { display: flex; flex-direction: column; gap: 2px; font-size: 12px; }
.tt-title { font-size: 11px; color: var(--text-secondary); letter-spacing: .5px; padding: 4px 8px 6px;
  border-bottom: 1px solid var(--border-color); margin-bottom: 4px; }
.tt-empty { color: var(--text-secondary); font-size: 12px; padding: 6px 8px; }
.tt-group { border-radius: 5px; }
.tt-group:hover { background: var(--bg-dark); }
.tt-head { display: flex; align-items: center; gap: 8px; width: 100%; padding: 5px 8px;
  background: none; border: none; color: var(--text-primary); font: inherit; cursor: pointer; text-align: left; }
.tt-time { font-family: var(--font-mono, monospace); color: var(--text-secondary); flex: none; }
.tt-count { font-family: var(--font-mono, monospace); color: var(--text-bright); flex: none; }
.tt-count.all { color: var(--accent-green, #3fb950); }
.tt-cur { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  color: var(--text-secondary); }
.tt-latest { flex: none; font-size: 10px; padding: 0 5px; border-radius: 3px;
  color: var(--accent-orange); border: 1px solid color-mix(in srgb, var(--accent-orange) 45%, transparent); }
.tt-spacer { flex: none; }
.tt-open { color: var(--text-secondary); font-size: 11px; flex: none; }
.tt-head:hover .tt-open { color: var(--accent-orange); }
/* 清单条目视觉语言与 TodoBar .tb-item 同源（mark ☑◐☐ + 状态色） */
.tt-list { padding: 1px 8px 5px 10px; }
.tt-item { display: flex; gap: 8px; padding: 2px 0; }
.tt-mark { width: 14px; text-align: center; flex-shrink: 0; }
.tt-item.completed .tt-mark { color: var(--accent-green, #3fb950); }
.tt-item.completed .tt-text { color: var(--text-secondary); text-decoration: line-through; }
.tt-item.in_progress .tt-mark { color: var(--accent-orange); }
.tt-item.in_progress .tt-text { color: var(--text-bright); }
.tt-item.pending .tt-mark, .tt-item.pending .tt-text { color: var(--text-secondary); }
.tt-text { min-width: 0; }
</style>
