<template>
  <div class="command-palette" @keydown="handleKeydown">
    <div class="palette-search">
      <input
        ref="inputRef"
        v-model="query"
        class="palette-input"
        placeholder="输入命令名称搜索..."
        autocomplete="off"
        spellcheck="false"
      />
    </div>
    <div v-if="filteredItems.length === 0" class="palette-empty">未匹配到命令</div>
    <div v-else ref="resultsRef" class="palette-results">
      <template v-for="[category, items] of groupedItems" :key="category">
        <div class="palette-category">{{ category }}</div>
        <div
          v-for="item of items"
          :key="item.id"
          :ref="(el) => setItemRef(item, el)"
          class="palette-item"
          :class="{ selected: item.id === currentSelectedId }"
          @click="onItemClick(item)"
          @mouseenter="onMouseEnter(item)"
        >
          <span v-if="item.checkedExpr" class="item-check">{{ isItemChecked(item) ? '✓' : '' }}</span>
          <span class="item-label">{{ item.label }}</span>
          <span v-if="item.description" class="item-description">{{ item.description }}</span>
          <span v-if="item.source === 'view-context'" class="item-badge">{{ item.viewId }}</span>
          <span v-if="item.shortcut" class="item-shortcut">{{ item.shortcut }}</span>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, nextTick, watch } from 'vue'
import { listCommands, executeCommand } from '@/composables/useCommandRegistry'
import {
  listAllViewContextBindings,
  dispatchViewContextBinding,
} from '@/composables/useViewContextRegistry'
import { emitViewAction } from '@/composables/useEventBus'
import { parseShortcut } from '@/utils/shortcut'
import { contextKeysState, type ContextKeyValue } from '@/composables/useContextKeys'
import { configContextState } from '@/composables/settings-context'
import { evalWhen } from '@/utils/when'
import type { ViewContextBinding } from '@/composables/useViewContextRegistry'

// --- 搜索条目：统一全局命令 + 视图上下文绑定 ---

interface PaletteItem {
  id: string
  label: string
  description?: string
  category: string
  shortcut?: string
  source: 'command' | 'view-context'
  viewId?: string // view-context 条目才有
  commandId?: string // command 条目才有
  checkedExpr?: string // command 条目才有：toggle 型命令的 checked 表达式（声明即 opt-in）
}

const query = ref('')
const selectedIndex = ref(0)
const inputRef = ref<HTMLInputElement | null>(null)
const resultsRef = ref<HTMLDivElement | null>(null)
const itemElMap = new Map<string, HTMLElement>()

// checked 表达式求值输入（面板打开期间响应式：toggle 命令执行后 ✓ 即时翻转）
const evalContext = computed<Record<string, ContextKeyValue>>(() => ({
  ...contextKeysState(),
  ...configContextState(),
}))

function isItemChecked(item: PaletteItem): boolean {
  if (!item.checkedExpr) return false
  return evalWhen(item.checkedExpr, evalContext.value)
}

// 构建搜索数据源：全局命令 + 视图上下文绑定
const allItems = computed<PaletteItem[]>(() => {
  const commands: PaletteItem[] = listCommands().map((cmd) => ({
    id: cmd.id,
    label: cmd.label,
    description: cmd.description,
    category: cmd.category || 'other',
    shortcut: cmd.shortcut,
    source: 'command' as const,
    commandId: cmd.id,
    checkedExpr: cmd.checked,
  }))
  const viewContexts: PaletteItem[] = listAllViewContextBindings().map((b: ViewContextBinding) => ({
    id: `${b.viewId}:${b.actionId}`,
    label: b.label || b.actionId,
    description: b.description,
    category: b.viewId,
    shortcut: b.shortcut,
    source: 'view-context' as const,
    viewId: b.viewId,
  }))
  return [...commands, ...viewContexts]
})

// --- 模糊匹配（两层：子串 + 字符序列） ---

function matchScore(q: string, text: string): number {
  const ql = q.toLowerCase()
  const tl = text.toLowerCase()
  if (!ql) return 1
  // 第 1 层：子串匹配
  if (tl.includes(ql)) {
    if (tl === ql) return 100
    if (tl.startsWith(ql)) return 80
    return 60 - tl.indexOf(ql)
  }
  // 第 2 层：字符序列匹配（非连续，按序）
  let qi = 0
  let score = 0
  let consecutive = 0
  for (let ti = 0; ti < tl.length && qi < ql.length; ti++) {
    if (tl[ti] === ql[qi]) {
      qi++
      consecutive++
      score += 1 + consecutive
    } else {
      consecutive = 0
    }
  }
  return qi === ql.length ? score : 0
}

// 四字段加权：label(4x) > id(3x) > category(2x) > description(1x)
function itemScore(q: string, item: PaletteItem): number {
  const fields = [item.label, item.id, item.category, item.description || '']
  const weights = [4, 3, 2, 1]
  let max = 0
  for (let i = 0; i < fields.length; i++) {
    const s = matchScore(q, fields[i])
    max = Math.max(max, s * weights[i])
  }
  return max
}

// 过滤 + 排序
const filteredItems = computed<PaletteItem[]>(() => {
  const q = query.value.trim()
  if (!q) return allItems.value
  return allItems.value
    .map((item) => ({ item, score: itemScore(q, item) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item)
})

// 按 category 分组（保持过滤后顺序）
const groupedItems = computed(() => {
  const groups: Map<string, PaletteItem[]> = new Map()
  for (const item of filteredItems.value) {
    const cat = item.category
    if (!groups.has(cat)) groups.set(cat, [])
    groups.get(cat)!.push(item)
  }
  return groups
})

function indexOf(item: PaletteItem): number {
  return filteredItems.value.findIndex((x) => x.id === item.id)
}

// 当前选中项的 id（computed 从 selectedIndex 派生，避免 ref 同步问题）
const currentSelectedId = computed(() => filteredItems.value[selectedIndex.value]?.id ?? null)

function setItemRef(item: PaletteItem, el: any) {
  if (el) itemElMap.set(item.id, el as HTMLElement)
  else itemElMap.delete(item.id)
}

// --- 键盘导航 ---

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    selectedIndex.value = Math.min(selectedIndex.value + 1, filteredItems.value.length - 1)
    scrollIntoView()
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    selectedIndex.value = Math.max(selectedIndex.value - 1, 0)
    scrollIntoView()
  } else if (e.key === 'Enter') {
    e.preventDefault()
    executeSelected()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    closePalette()
  }
}

function onItemClick(item: PaletteItem) {
  selectedIndex.value = indexOf(item)
  executeSelected()
}

// 挂载后短暂禁用 mouseenter，避免 dialog 弹出时鼠标位置恰好落在某个 item 上
// 触发 mouseenter 改变 selectedIndex（自动化测试与偶发场景已知根因）
const mouseEnabled = ref(false)
function onMouseEnter(item: PaletteItem) {
  if (!mouseEnabled.value) return
  selectedIndex.value = indexOf(item)
}

/**
 * 构造一个与快捷键字符串等价的 KeyboardEvent（用于从命令面板触发视图上下文绑定）。
 * 直接 new KeyboardEvent({ key: shortcut }) 会丢失修饰键状态，dispatchViewContextBinding
 * 按 eventMatchesShortcut 匹配会失败，故先用 parseShortcut 还原修饰键再构造。
 */
function buildEventFromShortcut(shortcut: string): KeyboardEvent {
  const parsed = parseShortcut(shortcut)
  return new KeyboardEvent('keydown', {
    key: parsed?.key || '',
    ctrlKey: parsed?.ctrl ?? false,
    shiftKey: parsed?.shift ?? false,
    altKey: parsed?.alt ?? false,
    metaKey: parsed?.meta ?? false,
  })
}

function executeSelected() {
  const item = filteredItems.value[selectedIndex.value]
  if (!item) return
  if (item.source === 'command' && item.commandId) {
    executeCommand(item.commandId)
  } else if (item.source === 'view-context' && item.viewId && item.shortcut) {
    dispatchViewContextBinding(item.viewId, buildEventFromShortcut(item.shortcut))
  }
  closePalette()
}

function closePalette() {
  emitViewAction({ viewId: 'command-palette', action: 'close' })
}

function scrollIntoView() {
  nextTick(() => {
    const item = filteredItems.value[selectedIndex.value]
    if (!item) return
    const el = itemElMap.get(item.id)
    el?.scrollIntoView({ block: 'nearest' })
  })
}

// 输入变化时重置选中，避免选中越界
let unsubQuery: (() => void) | null = null

onMounted(() => {
  // dialog 挂载到 DOM 可能跨多个 tick，用 setTimeout(0) 确保在挂载完成后聚焦
  // 同时重置 selectedIndex=0 并启用 mouseenter，覆盖挂载过程中 mouseenter 可能修改的 selectedIndex
  // （例如 Playwright 鼠标位置恰好落在某个 item 上触发 mouseenter）
  setTimeout(() => {
    inputRef.value?.focus()
    selectedIndex.value = 0
    mouseEnabled.value = true
  }, 0)
  unsubQuery = watch(query, () => {
    selectedIndex.value = 0
  })
})

onUnmounted(() => {
  if (unsubQuery) unsubQuery()
  itemElMap.clear()
})
</script>

<style scoped>
.command-palette {
  display: flex;
  flex-direction: column;
  max-height: 60vh;
  min-height: 120px;
  background: var(--bg-darkest);
  color: var(--text-primary);
  overflow: hidden;
}

.palette-search {
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-color);
}

.palette-input {
  width: 100%;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  padding: 6px 10px;
  font-size: 13px;
  color: var(--text-bright);
  outline: none;
  box-sizing: border-box;
}

.palette-input:focus {
  border-color: var(--accent-orange);
}

.palette-results {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}

/* 深色滚动条，与 Left/Right/Bottom 面板保持一致 */
.palette-results::-webkit-scrollbar { width: 8px; height: 8px; }
.palette-results::-webkit-scrollbar-track { background: transparent; }
.palette-results::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.palette-results::-webkit-scrollbar-thumb:hover { background: #5a5d5f; }

.palette-empty {
  padding: 16px;
  text-align: center;
  color: var(--text-secondary);
  font-size: 12px;
}

.palette-category {
  padding: 6px 14px 2px;
  font-size: 10px;
  font-weight: 600;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  position: sticky;
  top: 0;
  background: var(--bg-darkest);
}

.palette-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 14px;
  font-size: 12px;
  cursor: pointer;
  user-select: none;
}

.palette-item.selected {
  background: var(--bg-hover);
}

.palette-item:hover {
  background: var(--bg-hover);
}

.item-label {
  color: var(--text-primary);
  white-space: nowrap;
}

/* 勾选态（✓）：声明了 checked 表达式的命令恒有此槽（固定宽度防 label 跳动） */
.item-check {
  width: 16px;
  flex-shrink: 0;
  color: var(--text-bright, var(--text-primary));
  font-size: 12px;
}

.item-description {
  color: var(--text-secondary);
  font-size: 11px;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--bg-dark);
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
}

.item-shortcut {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-secondary);
  font-family: 'JetBrains Mono', monospace;
  background: var(--bg-dark);
  padding: 1px 6px;
  border-radius: 3px;
}
</style>
