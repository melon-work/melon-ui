<template>
  <div class="search-box" ref="containerRef">
    <div class="search-input-wrap">
      <span class="search-icon">🔍</span>
      <input
        ref="inputRef"
        type="text"
        class="search-input"
        placeholder="随处搜索 (Double Shift)"
        v-model="query"
        @focus="onFocus"
        @blur="onBlur"
        @keydown="onKeydown"
        @input="onInput"
      />
      <span v-if="query" class="search-clear" @mousedown.prevent="clearQuery">✕</span>
    </div>
    <div
      v-if="showDropdown && results.length > 0"
      class="search-dropdown"
      @mousedown.prevent
    >
      <div
        v-for="(item, idx) in results"
        :key="item.path"
        class="search-result-item"
        :class="{ active: idx === activeIndex }"
        @mouseenter="activeIndex = idx"
        @click="selectItem(item)"
      >
        <span class="result-icon">📄</span>
        <span class="result-label">{{ item.name }}</span>
        <span class="result-path">{{ item.path }}</span>
      </div>
    </div>
    <div v-else-if="showDropdown && query.length >= 2 && results.length === 0" class="search-dropdown">
      <div class="search-empty">未找到结果</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from 'vue'
import { emitViewAction, on } from '@/composables/useEventBus'
import { useSearch } from '@/composables/useSearch'
import { workspaceApi } from '@/api/workspace'
import type { FileMatch } from '@/api/search'
import { inferLanguageFromPath } from '@/utils/language'
import { resolveViewId } from '@/composables/useIntentRouting'

const query = ref('')
const showDropdown = ref(false)
const activeIndex = ref(0)
const inputRef = ref<HTMLInputElement | null>(null)
const containerRef = ref<HTMLElement | null>(null)
const results = ref<FileMatch[]>([])

const search = useSearch()

let debounceTimer: ReturnType<typeof setTimeout> | null = null

// 监听项目关闭/切换事件，清空本地输入与下拉（顶栏 SearchBox 为 closable:false 常驻组件）
// search:focus：Double Shift 手势（App.vue 检测 → focus-search-box 命令）聚焦搜索框，
// 全选已有内容便于直接覆盖输入
let offSearchReset: (() => void) | null = null
let offSearchFocus: (() => void) | null = null
onMounted(() => {
  offSearchReset = on('search:reset', () => {
    query.value = ''
    results.value = []
    showDropdown.value = false
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  })
  offSearchFocus = on('search:focus', () => {
    inputRef.value?.focus()
    inputRef.value?.select()
    showDropdown.value = true
  })
})
onUnmounted(() => {
  offSearchReset?.()
  offSearchReset = null
  offSearchFocus?.()
  offSearchFocus = null
})

watch(results, () => {
  activeIndex.value = 0
})

function onFocus() {
  showDropdown.value = true
}

let blurTimer: ReturnType<typeof setTimeout> | null = null

function onBlur() {
  blurTimer = setTimeout(() => {
    showDropdown.value = false
  }, 150)
}

function clearQuery() {
  query.value = ''
  results.value = []
  inputRef.value?.focus()
}

function onInput() {
  if (debounceTimer) clearTimeout(debounceTimer)
  const q = query.value.trim()
  if (!q) {
    results.value = []
    return
  }

  debounceTimer = setTimeout(async () => {
    let rootPath: string | undefined
    try {
      const info = await workspaceApi.getInfo()
      rootPath = info?.rootPath
    } catch {
      /* ignore */
    }
    if (!rootPath) return

    results.value = await search.files(q, rootPath)
  }, 150)
}

function onKeydown(e: KeyboardEvent) {
  if (!showDropdown.value || results.value.length === 0) {
    if (e.key === 'Escape') {
      showDropdown.value = false
      inputRef.value?.blur()
    }
    return
  }

  switch (e.key) {
    case 'ArrowDown':
      e.preventDefault()
      activeIndex.value = (activeIndex.value + 1) % results.value.length
      break
    case 'ArrowUp':
      e.preventDefault()
      activeIndex.value = (activeIndex.value - 1 + results.value.length) % results.value.length
      break
    case 'Enter':
      e.preventDefault()
      selectItem(results.value[activeIndex.value])
      break
    case 'Escape':
      e.preventDefault()
      showDropdown.value = false
      inputRef.value?.blur()
      break
  }
}

function selectItem(item: FileMatch) {
  showDropdown.value = false
  query.value = ''
  results.value = []
  if (blurTimer) {
    clearTimeout(blurTimer)
    blurTimer = null
  }
  const viewId = resolveViewId(item.path)
  const params: Record<string, any> = {
    title: item.name,
    filePath: item.path,
  }
  if (viewId === 'editor') {
    params.language = inferLanguageFromPath(item.path)
  }
  emitViewAction({
    viewId,
    action: 'open',
    target: 'main',
    params,
  })
}
</script>

<style scoped>
.search-box {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  /* titlebar 整体为 drag 拖拽区，center 空白区靠它可拖动窗口；
     搜索框需交互（点击聚焦/下拉点选），自身声明 no-drag（同 InstanceSwitcher/UserMenu） */
  -webkit-app-region: no-drag;
}

.search-input-wrap {
  display: flex;
  align-items: center;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  padding: 3px 8px;
  width: 280px;
  gap: 6px;
}

.search-input-wrap:focus-within {
  border-color: var(--accent-orange);
}

.search-icon {
  font-size: 11px;
  opacity: 0.6;
  flex-shrink: 0;
}

.search-input {
  background: transparent;
  border: none;
  outline: none;
  color: var(--text-primary);
  font-size: 12px;
  flex: 1;
  min-width: 0;
}

.search-input::placeholder {
  color: var(--text-secondary);
  opacity: 0.7;
}

.search-clear {
  font-size: 10px;
  color: var(--text-secondary);
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 3px;
  flex-shrink: 0;
}

.search-clear:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.search-dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.6);
  z-index: 1002;
  max-height: 400px;
  overflow-y: auto;
  padding: 4px 0;
}

/* 深色滚动条，与 Left/Right/Bottom 面板保持一致 */
.search-dropdown::-webkit-scrollbar { width: 8px; height: 8px; }
.search-dropdown::-webkit-scrollbar-track { background: transparent; }
.search-dropdown::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.search-dropdown::-webkit-scrollbar-thumb:hover { background: #5a5d5f; }

.search-result-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  font-size: 12px;
  color: var(--text-primary);
  cursor: pointer;
}

.search-result-item:hover,
.search-result-item.active {
  background: var(--bg-hover);
}

.result-icon {
  font-size: 13px;
  flex-shrink: 0;
}

.result-label {
  flex-shrink: 0;
}

.result-path {
  color: var(--text-secondary);
  font-size: 11px;
  margin-left: auto;
  flex-shrink: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.search-empty {
  padding: 12px;
  font-size: 12px;
  color: var(--text-secondary);
  text-align: center;
}
</style>
