<script setup lang="ts">
// ── 会话历史悬浮查找条（Ctrl+F / 右上角按钮唤起；支持全量历史命中列表与跨页跳转）──
import { computed, nextTick, ref, watch } from 'vue'
import type { TimelineSearchHit } from '@/api/water'
import { searchKindLabel, splitHighlightParts } from './chatSearch'
import { formatDateTimeFull, formatShortDateTime } from './formatTime'

const props = withDefaults(defineProps<{
  open: boolean
  query: string
  matches: TimelineSearchHit[]
  totalMatches: number
  activeIndex: number
  searching: boolean
  error?: string
  navigatingSeq?: number | null
}>(), {
  error: '',
  navigatingSeq: null,
})

const emit = defineEmits<{
  'update:query': [value: string]
  prev: []
  next: []
  select: [index: number]
  close: []
}>()

const inputEl = ref<HTMLInputElement | null>(null)
const listEl = ref<HTMLElement | null>(null)
const listOpen = ref(false)

const hasQuery = computed(() => props.query.trim().length > 0)
const hasMatches = computed(() => props.matches.length > 0)
const countLabel = computed(() => {
  if (!hasQuery.value) return ''
  if (props.searching) return '搜索中…'
  if (!hasMatches.value) return '无匹配'
  const cur = props.activeIndex >= 0 && props.activeIndex < props.matches.length ? props.activeIndex + 1 : 0
  const suffix = props.totalMatches > props.matches.length ? '+' : ''
  return `${cur} / ${props.matches.length}${suffix}`
})
const countTitle = computed(() =>
  props.totalMatches > props.matches.length
    ? `已展示前 ${props.matches.length} 条，共命中 ${props.totalMatches} 条历史条目`
    : undefined,
)

function focusInput() {
  void nextTick(() => {
    inputEl.value?.focus()
    inputEl.value?.select()
  })
}

defineExpose({ focusInput })

watch(() => props.open, (v) => {
  if (v) focusInput()
  else listOpen.value = false
})

watch(() => props.activeIndex, () => {
  if (!listOpen.value) return
  void nextTick(() => {
    const box = listEl.value
    const cur = box?.querySelector('.sr-item.cur') as HTMLElement | null
    if (!box || !cur) return
    const top = cur.offsetTop - (box.clientHeight - cur.offsetHeight) / 2
    box.scrollTop = Math.max(0, top)
  })
})

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
    return
  }
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault()
    if (!hasMatches.value) return
    if (e.shiftKey) emit('prev')
    else emit('next')
  }
}

function onInput(e: Event) {
  emit('update:query', (e.target as HTMLInputElement).value)
}
</script>

<template>
  <div v-if="open" class="wc-search-bar" role="search" aria-label="会话内容搜索">
    <div class="sb-row">
      <svg class="sb-ico" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
        <circle cx="7" cy="7" r="4.6" />
        <path d="M10.6 10.6L14 14" stroke-linecap="round" />
      </svg>
      <input
        ref="inputEl"
        class="sb-input"
        type="text"
        :value="query"
        placeholder="搜索本会话历史内容…"
        data-test="chat-search-input"
        @input="onInput"
        @keydown="onKeydown"
      />
      <span
        v-if="countLabel"
        class="sb-count"
        :class="{ empty: !searching && !hasMatches }"
        :title="countTitle"
        data-test="chat-search-count"
      >{{ countLabel }}</span>
      <button
        type="button"
        class="sb-btn"
        title="上一个匹配 (Shift+Enter)"
        data-test="chat-search-prev"
        :disabled="!hasMatches"
        @click="emit('prev')"
      >↑</button>
      <button
        type="button"
        class="sb-btn"
        title="下一个匹配 (Enter)"
        data-test="chat-search-next"
        :disabled="!hasMatches"
        @click="emit('next')"
      >↓</button>
      <button
        type="button"
        class="sb-btn sb-list-btn"
        :class="{ active: listOpen }"
        :title="listOpen ? '收起命中列表' : '展开全部命中列表'"
        data-test="chat-search-toggle-list"
        :disabled="!hasMatches"
        @click="listOpen = !listOpen"
      >☰</button>
      <button
        type="button"
        class="sb-btn sb-close"
        title="关闭搜索 (Esc)"
        data-test="chat-search-close"
        @click="emit('close')"
      >✕</button>
    </div>

    <div v-if="error" class="sb-err">{{ error }}</div>

    <div v-if="listOpen && hasMatches" ref="listEl" class="search-results" data-test="chat-search-results">
      <button
        v-for="(hit, idx) in matches"
        :key="`${hit.eventSeq}-${idx}`"
        type="button"
        class="sr-item"
        :class="{ cur: idx === activeIndex, loading: navigatingSeq === hit.eventSeq }"
        @click="emit('select', idx)"
      >
        <div class="sr-head">
          <span class="sr-kind" :class="`k-${hit.kind}`">{{ searchKindLabel(hit.kind) }}</span>
          <span v-if="hit.matchCount > 1" class="sr-multi">×{{ hit.matchCount }}</span>
          <span class="sr-spacer" />
          <span v-if="navigatingSeq === hit.eventSeq" class="sr-loading">定位中…</span>
          <span v-else-if="hit.ts" class="sr-time" :title="formatDateTimeFull(hit.ts)">{{ formatShortDateTime(hit.ts) }}</span>
        </div>
        <div class="sr-snippet">
          <template v-for="(part, pi) in splitHighlightParts(hit.snippet, query)" :key="pi">
            <mark v-if="part.hit" class="sr-mark">{{ part.text }}</mark>
            <template v-else>{{ part.text }}</template>
          </template>
        </div>
      </button>
    </div>
  </div>
</template>

<style scoped>
.wc-search-bar {
  position: absolute;
  top: 10px;
  right: 18px;
  z-index: 50;
  width: min(390px, calc(100% - 48px));
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  border-radius: 9px;
  box-shadow: 0 8px 26px rgba(0, 0, 0, .52);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.sb-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 5px 7px 5px 9px;
}
.sb-ico { color: var(--text-secondary); flex: none; }
.sb-input {
  flex: 1;
  min-width: 80px;
  background: none;
  border: none;
  outline: none;
  color: var(--text-bright);
  font-size: 12.5px;
  font-family: inherit;
  padding: 2px 4px;
}
.sb-input::placeholder { color: var(--text-secondary); }
.sb-count {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  padding: 0 4px;
}
.sb-count.empty { color: var(--accent-orange); }
.sb-btn {
  width: 22px;
  height: 22px;
  border-radius: 5px;
  border: none;
  background: none;
  color: var(--text-secondary);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-family: inherit;
  flex: none;
}
.sb-btn:hover:not(:disabled) { background: var(--bg-light); color: var(--text-bright); }
.sb-btn.active { background: color-mix(in srgb, var(--accent-blue) 22%, transparent); color: var(--accent-blue); }
.sb-btn:disabled { opacity: .35; cursor: default; }
.sb-err {
  padding: 4px 10px 6px;
  font-size: 11px;
  color: var(--accent-red);
  border-top: 1px solid var(--border-color);
}
.search-results {
  border-top: 1px solid var(--border-color);
  max-height: min(46vh, 330px);
  overflow-y: auto;
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sr-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  text-align: left;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: none;
  color: var(--text-primary);
  cursor: pointer;
  font-family: inherit;
}
.sr-item:hover { background: var(--bg-dark); }
.sr-item.cur {
  background: color-mix(in srgb, var(--accent-blue) 14%, transparent);
  border-color: color-mix(in srgb, var(--accent-blue) 42%, transparent);
}
.sr-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10.5px;
}
.sr-kind {
  padding: 0 5px;
  border-radius: 3px;
  background: var(--bg-medium);
  color: var(--text-secondary);
}
.sr-kind.k-user { color: var(--accent-orange); background: color-mix(in srgb, var(--accent-orange) 14%, transparent); }
.sr-kind.k-text { color: var(--accent-blue); background: color-mix(in srgb, var(--accent-blue) 14%, transparent); }
.sr-kind.k-thinking { color: var(--accent-purple); background: color-mix(in srgb, var(--accent-purple) 14%, transparent); }
.sr-kind.k-error { color: var(--accent-red); background: color-mix(in srgb, var(--accent-red) 14%, transparent); }
.sr-multi { font-family: var(--font-mono, monospace); color: var(--text-secondary); }
.sr-spacer { flex: 1; }
.sr-time { font-family: var(--font-mono, monospace); font-variant-numeric: tabular-nums; color: var(--text-secondary); }
.sr-loading { color: var(--accent-blue); }
.sr-snippet {
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--text-primary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.sr-mark {
  background: color-mix(in srgb, var(--accent-orange) 38%, transparent);
  color: var(--text-bright);
  border-radius: 2px;
  padding: 0 1px;
}
</style>
