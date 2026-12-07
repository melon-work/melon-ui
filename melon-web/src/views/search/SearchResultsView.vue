<template>
  <div class="search-results-view">
    <!-- 搜索工具栏 -->
    <div class="search-toolbar">
      <div class="search-input-row">
        <input
          v-model="query"
          class="search-input"
          placeholder="在文件中搜索..."
          @keydown.enter="handleSearch"
        />
        <button v-if="!search.isSearching.value" class="search-btn" @click="handleSearch">搜索</button>
        <button v-else class="search-btn cancel" @click="search.cancel()">取消</button>
      </div>

      <div class="search-options">
        <label class="option">
          <input v-model="options.regex" type="checkbox" />
          <span>正则</span>
        </label>
        <label class="option">
          <input v-model="options.caseSensitive" type="checkbox" />
          <span>区分大小写</span>
        </label>
        <label class="option">
          <input v-model="options.wholeWord" type="checkbox" />
          <span>全词匹配</span>
        </label>
      </div>

      <div class="search-stats" v-if="search.stats.value.totalMatches > 0 || search.isSearching.value">
        {{ search.stats.value.matchedFiles }} 个文件 / {{ search.stats.value.totalMatches }} 个结果
        <span v-if="search.stats.value.durationMs">（{{ search.stats.value.durationMs }}ms）</span>
      </div>
    </div>

    <!-- 错误提示 -->
    <div v-if="search.error.value" class="search-error">
      {{ search.error.value }}
      <div v-if="search.error.value.includes('ripgrep')" class="error-hint">
        请安装 ripgrep 或设置环境变量 MELON_RIPGREP / 配置 search.ripgrepPath
      </div>
    </div>

    <!-- 超时提示 -->
    <div v-if="search.isTimedOut.value" class="search-timeout" style="padding: 6px 10px; color: #e5a443; border-bottom: 1px solid var(--border-color);">
      ⚠ 搜索超时，结果可能不完整
    </div>

    <!-- 结果列表 -->
    <div class="search-results">
      <div v-if="search.results.value.length === 0 && !search.isSearching.value" class="empty-state">
        <div class="empty-icon">🔍</div>
        <div class="empty-title">搜索结果</div>
        <div class="empty-desc">输入关键词并回车开始搜索</div>
      </div>

      <div v-for="file in search.results.value" :key="file.path" class="file-group">
        <div class="file-header" @click="toggleFile(file.path)">
          <span class="file-chevron">{{ expandedFiles.has(file.path) ? '▼' : '▶' }}</span>
          <span class="file-path">{{ shortenPath(file.path) }}</span>
          <span class="file-count">{{ file.lines.length }}</span>
        </div>
        <div v-if="expandedFiles.has(file.path)" class="file-lines">
          <div
            v-for="line in file.lines"
            :key="line.lineNumber"
            class="result-line"
            @click="openFileAtLine(file.path, line.lineNumber)"
          >
            <span class="line-number">{{ line.lineNumber }}</span>
            <span class="line-text">
              <template v-for="(part, idx) in splitLineByMatches(line)" :key="idx">
                <span v-if="part.matched" class="match-highlight">{{ part.text }}</span>
                <span v-else>{{ part.text }}</span>
              </template>
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted, onUnmounted } from 'vue'
import { useSearch } from '@/composables/useSearch'
import { emitViewAction, onPanelAction } from '@/composables/useEventBus'
import { workspaceApi } from '@/api/workspace'
import type { LineMatch } from '@/api/search'
import { byteSlice } from '@/utils/byteSlice'
import { resolveViewId } from '@/composables/useIntentRouting'

const search = useSearch()

const query = ref('')
const options = reactive({
  regex: false,
  caseSensitive: false,
  wholeWord: false,
})

const expandedFiles = reactive(new Set<string>())

async function handleSearch() {
  const q = query.value.trim()
  if (!q) return

  let rootPath: string | undefined
  try {
    const info = await workspaceApi.getInfo()
    rootPath = info?.rootPath
  } catch {
    /* ignore */
  }
  if (!rootPath) return

  expandedFiles.clear()
  await search.content(q, rootPath, options)
}

function toggleFile(path: string) {
  if (expandedFiles.has(path)) {
    expandedFiles.delete(path)
  } else {
    expandedFiles.add(path)
  }
}

function shortenPath(path: string): string {
  const parts = path.split('/')
  return parts.length > 3 ? `.../${parts.slice(-3).join('/')}` : path
}

function splitLineByMatches(line: LineMatch) {
  const parts: Array<{ text: string; matched: boolean }> = []
  let lastEnd = 0

  for (const match of line.matches) {
    if (match.start > lastEnd) {
      parts.push({ text: byteSlice(line.text, lastEnd, match.start), matched: false })
    }
    parts.push({ text: byteSlice(line.text, match.start, match.end), matched: true })
    lastEnd = match.end
  }

  if (lastEnd < line.text.length) {
    parts.push({ text: line.text.slice(lastEnd), matched: false })
  }

  return parts
}

function openFileAtLine(filePath: string, lineNumber: number) {
  const title = filePath.split(/[\\/]/).pop() || filePath
  const viewId = resolveViewId(filePath)
  emitViewAction({
    viewId,
    action: 'open',
    target: 'main',
    params: {
      title,
      filePath,
      lineNumber,
    },
  })
}

// header action：search:refresh 重新触发上次查询
let unsubPanel: (() => void) | null = null
onMounted(() => {
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId !== 'search-results') return
    if (actionId === 'refresh') {
      handleSearch()
    }
  })
})
onUnmounted(() => {
  unsubPanel?.()
})
</script>

<style scoped>
.search-results-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  font-size: 12px;
}

.search-toolbar {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-color);
}

.search-input-row {
  display: flex;
  gap: 6px;
  margin-bottom: 6px;
}

.search-input {
  flex: 1;
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  color: var(--text-primary);
  padding: 5px 8px;
  border-radius: 3px;
  font-size: 12px;
  outline: none;
}

.search-input:focus {
  border-color: var(--accent-orange);
}

.search-btn {
  background: var(--accent-orange);
  border: none;
  color: #fff;
  padding: 5px 12px;
  border-radius: 3px;
  cursor: pointer;
  font-size: 12px;
}

.search-btn.cancel {
  background: #f14c4c;
}

.search-options {
  display: flex;
  gap: 12px;
  margin-bottom: 6px;
}

.option {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--text-secondary);
  cursor: pointer;
}

.option input {
  margin: 0;
}

.search-stats {
  color: var(--text-secondary);
  font-size: 11px;
}

.search-error {
  padding: 8px 10px;
  background: rgba(241, 76, 76, 0.1);
  color: #f14c4c;
  font-size: 12px;
  border-bottom: 1px solid var(--border-color);
}

.error-hint {
  margin-top: 4px;
  font-size: 11px;
  color: var(--text-secondary);
}

.search-results {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}

/* 深色滚动条，与 Left/Right/Bottom 面板保持一致 */
.search-results::-webkit-scrollbar { width: 8px; height: 8px; }
.search-results::-webkit-scrollbar-track { background: transparent; }
.search-results::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.search-results::-webkit-scrollbar-thumb:hover { background: #5a5d5f; }

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 8px;
  color: var(--text-secondary);
}

.empty-icon {
  font-size: 24px;
  opacity: 0.5;
}

.empty-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.empty-desc {
  font-size: 11px;
}

.file-group {
  border-bottom: 1px solid var(--border-color);
}

.file-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  cursor: pointer;
  background: var(--bg-dark);
}

.file-header:hover {
  background: var(--bg-light);
}

.file-chevron {
  font-size: 10px;
  color: var(--text-secondary);
  width: 12px;
}

.file-path {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
  font-weight: 500;
}

.file-count {
  color: var(--text-secondary);
  font-size: 11px;
  background: var(--bg-darkest);
  padding: 1px 6px;
  border-radius: 3px;
}

.file-lines {
  background: var(--bg-darkest);
}

.result-line {
  display: flex;
  padding: 3px 10px 3px 24px;
  cursor: pointer;
  gap: 8px;
}

.result-line:hover {
  background: var(--bg-light);
}

.line-number {
  color: var(--text-secondary);
  font-size: 11px;
  min-width: 36px;
  text-align: right;
  flex-shrink: 0;
}

.line-text {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
  font-family: 'JetBrains Mono', 'Consolas', monospace;
}

.match-highlight {
  background: rgba(201, 122, 46, 0.35);
  color: var(--text-bright);
  border-radius: 2px;
}
</style>
