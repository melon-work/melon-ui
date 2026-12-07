<script setup lang="ts">
// ── 全量会话提问导航（Kimi 桌面版风格）：边缘圆点刻度 + 悬停展开完整目录浮层 + 左右停靠切换 ──
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { TimelinePromptEntry, WaterItem } from '@/api/water'
import { currentPromptIndex } from './navDots'
import { formatDateTimeFull, formatShortDateTime } from './formatTime'

export interface NavPromptItem {
  eventSeq: number
  itemId: string
  text: string
  ts: number
  loaded: boolean
}

const props = withDefaults(defineProps<{
  items: WaterItem[]
  /** 全量用户提问索引（来自 session/getTimelinePrompts）；缺省时回退从 items 派生 */
  prompts?: TimelinePromptEntry[]
  scrollEl: HTMLElement | null
  /** 停靠侧：默认左侧（避开右侧滚动条与右下角工具弹层），可在浮层内一键切换 */
  side?: 'left' | 'right'
  /** 正在跨页加载跳转中的目标 eventSeq */
  jumpingSeq?: number | null
}>(), {
  side: 'left',
  jumpingSeq: null,
})

const emit = defineEmits<{
  jump: [entry: NavPromptItem]
  'toggle-side': []
}>()

const loadedItemMap = computed(() => {
  const m = new Map<number, WaterItem>()
  for (const it of props.items) {
    if (it.type === 'user') m.set(it.seq, it)
  }
  return m
})

const entries = computed<NavPromptItem[]>(() => {
  if (props.prompts && props.prompts.length > 0) {
    return props.prompts.map((p) => {
      const loadedItem = loadedItemMap.value.get(p.eventSeq)
      return {
        eventSeq: p.eventSeq,
        itemId: loadedItem?.itemId ?? `ev-${p.eventSeq}`,
        text: p.text,
        ts: p.ts,
        loaded: !!loadedItem,
      }
    })
  }
  return props.items
    .filter((i) => i.type === 'user')
    .map((u) => ({
      eventSeq: u.seq,
      itemId: u.itemId,
      text: typeof u.content?.text === 'string' ? u.content.text : '',
      ts: u.createdAt,
      loaded: true,
    }))
})

const cur = ref(0)
const open = ref(false)
const railEl = ref<HTMLElement | null>(null)
const listEl = ref<HTMLElement | null>(null)
let detach: (() => void) | null = null
let closeTimer: number | null = null

function clearCloseTimer() {
  if (closeTimer != null) {
    window.clearTimeout(closeTimer)
    closeTimer = null
  }
}

function onEnter() {
  clearCloseTimer()
  open.value = true
}

function onLeave() {
  clearCloseTimer()
  // hover-intent 延时关闭：允许鼠标穿过圆点与目录卡片之间的缝隙不闪断
  closeTimer = window.setTimeout(() => {
    open.value = false
    closeTimer = null
  }, 200)
}

function topOf(el: Element, box: HTMLElement) {
  return el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
}

function refresh() {
  const box = props.scrollEl
  if (!box || entries.value.length === 0) {
    cur.value = 0
    return
  }
  const tops = entries.value.map((u) => {
    const el = box.querySelector(`[data-item-id="${u.itemId}"]`)
    return el ? topOf(el, box) : null
  })
  cur.value = currentPromptIndex(tops, box.scrollTop, box.clientHeight)
}

function scrollChildIntoCenter(container: HTMLElement | null, selector: string) {
  if (!container) return
  const target = container.querySelector(selector) as HTMLElement | null
  if (!target) return
  const top = target.offsetTop - (container.clientHeight - target.offsetHeight) / 2
  container.scrollTop = Math.max(0, top)
}

function onPick(entry: NavPromptItem) {
  emit('jump', entry)
  clearCloseTimer()
  open.value = false
}

function attach(box: HTMLElement | null) {
  detach?.(); detach = null
  if (box) {
    box.addEventListener('scroll', refresh, { passive: true })
    detach = () => box.removeEventListener('scroll', refresh)
  }
  void nextTick(refresh)
}

watch(() => props.scrollEl, attach, { immediate: true })
watch(
  () => [entries.value.length, entries.value[0]?.itemId, entries.value[entries.value.length - 1]?.itemId, props.items.length],
  () => nextTick(refresh),
)
watch(cur, () => {
  void nextTick(() => scrollChildIntoCenter(railEl.value, '.nd.cur'))
})
watch(open, (v) => {
  if (v) void nextTick(() => scrollChildIntoCenter(listEl.value, '.np-item.cur'))
})

onBeforeUnmount(() => {
  detach?.()
  clearCloseTimer()
})

function previewText(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t || '（空消息）'
}
</script>

<template>
  <div
    v-if="entries.length >= 2"
    class="nav-dots"
    :class="[`side-${side}`, { open }]"
    @mouseenter="onEnter"
    @mouseleave="onLeave"
  >
    <div ref="railEl" class="nav-rail" role="navigation" aria-label="会话提问导航">
      <button
        v-for="(u, i) in entries"
        :key="u.itemId"
        type="button"
        class="nd"
        :class="{ cur: i === cur, unloaded: !u.loaded }"
        :aria-label="`跳转到第 ${i + 1} 条提问`"
        @click="onPick(u)"
      />
    </div>

    <div
      v-if="open"
      class="nav-popover"
      role="dialog"
      aria-label="全部历史提问列表"
    >
      <div class="np-head">
        <span class="np-title">提问目录 <span class="np-count">{{ entries.length }}</span></span>
        <button
          type="button"
          class="np-side-btn"
          :title="side === 'left' ? '切换提问导航到右侧' : '切换提问导航到左侧'"
          data-test="nav-toggle-side"
          @click.stop="emit('toggle-side')"
        >{{ side === 'left' ? '靠右 ⇥' : '⇤ 靠左' }}</button>
      </div>
      <div ref="listEl" class="np-list">
        <button
          v-for="(u, i) in entries"
          :key="u.itemId"
          type="button"
          class="np-item"
          :class="{ cur: i === cur, unloaded: !u.loaded, jumping: jumpingSeq === u.eventSeq }"
          :title="u.text"
          @click="onPick(u)"
        >
          <span class="np-idx">Q{{ i + 1 }}</span>
          <span class="np-body">
            <span class="np-text">{{ previewText(u.text) }}</span>
            <span v-if="u.ts || jumpingSeq === u.eventSeq" class="np-meta">
              <span v-if="jumpingSeq === u.eventSeq" class="np-loading">加载中…</span>
              <span v-else-if="u.ts" class="np-time" :title="formatDateTimeFull(u.ts)">{{ formatShortDateTime(u.ts) }}</span>
              <span v-if="!u.loaded && jumpingSeq !== u.eventSeq" class="np-remote" title="点击将自动加载该段历史">早期</span>
            </span>
          </span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 全量提问导航（默认左侧避开右侧滚动条；支持一键切换左/右；悬停展开完整目录） */
.nav-dots {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  z-index: 45;
  display: flex;
  align-items: center;
  max-height: calc(100% - 160px);
}
.nav-dots.side-left { left: 10px; }
.nav-dots.side-right { right: 14px; }

.nav-rail {
  display: flex;
  flex-direction: column;
  gap: 7px;
  align-items: center;
  padding: 8px 4px;
  max-height: calc(100vh - 220px);
  overflow-y: auto;
  border-radius: 999px;
  background: color-mix(in srgb, var(--bg-dark) 72%, transparent);
  border: 1px solid color-mix(in srgb, var(--border-color) 70%, transparent);
  backdrop-filter: blur(4px);
  scrollbar-width: none;
}
.nav-rail::-webkit-scrollbar { display: none; }

.nd {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-secondary);
  opacity: .55;
  padding: 0;
  transition: transform .15s, background .15s, opacity .15s;
  flex: none;
  border: none;
  cursor: pointer;
}
.nd.unloaded { opacity: .35; }
.nd:hover { background: var(--text-bright); opacity: 1; transform: scale(1.35); }
.nd.cur { background: var(--accent-orange); opacity: 1; transform: scale(1.35); }

/* Kimi 桌面版风格完整提问目录浮层 */
.nav-popover {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 280px;
  max-width: min(320px, calc(100vw - 120px));
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  border-radius: 9px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, .52);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.side-left .nav-popover { left: calc(100% + 10px); }
.side-right .nav-popover { right: calc(100% + 10px); }
/* 桥接圆点轨道与目录卡片之间的 10px 缝隙，鼠标水平滑入不触发 mouseleave */
.side-left .nav-popover::before { content: ''; position: absolute; top: 0; bottom: 0; left: -12px; width: 12px; }
.side-right .nav-popover::before { content: ''; position: absolute; top: 0; bottom: 0; right: -12px; width: 12px; }

.np-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px 7px;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-dark);
}
.np-title {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-bright);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.np-count {
  font-family: var(--font-mono, monospace);
  font-size: 10.5px;
  font-weight: 500;
  color: var(--text-secondary);
  background: var(--bg-medium);
  padding: 0 6px;
  border-radius: 999px;
}
.np-side-btn {
  background: none;
  border: 1px solid var(--border-color);
  border-radius: 5px;
  color: var(--text-secondary);
  font-size: 11px;
  padding: 2px 7px;
  cursor: pointer;
  font-family: inherit;
}
.np-side-btn:hover { background: var(--bg-light); color: var(--text-bright); }

.np-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 5px;
  max-height: min(62vh, 440px);
  overflow-y: auto;
}
.np-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  text-align: left;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: none;
  color: var(--text-primary);
  cursor: pointer;
  font-family: inherit;
  transition: background .12s, border-color .12s;
}
.np-item:hover { background: var(--bg-dark); color: var(--text-bright); }
.np-item.cur {
  background: color-mix(in srgb, var(--accent-orange) 13%, transparent);
  border-color: color-mix(in srgb, var(--accent-orange) 38%, transparent);
}
.np-item.jumping { opacity: .75; }

.np-idx {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  color: var(--text-secondary);
  flex: none;
  min-width: 24px;
  line-height: 1.45;
}
.np-item.cur .np-idx { color: var(--accent-orange); font-weight: 600; }

.np-body {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.np-text {
  font-size: 12px;
  line-height: 1.45;
  color: inherit;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.np-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10.5px;
  color: var(--text-secondary);
  font-family: var(--font-mono, monospace);
  font-variant-numeric: tabular-nums;
}
.np-remote {
  font-family: inherit;
  font-size: 10px;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--bg-medium);
  color: var(--text-secondary);
}
.np-loading {
  font-family: inherit;
  color: var(--accent-blue);
}
</style>
