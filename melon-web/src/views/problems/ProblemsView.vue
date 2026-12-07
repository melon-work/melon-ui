<template>
  <div class="problems-view">
    <!-- 头部：统计 -->
    <div class="problems-header">
      <span class="problems-title">问题</span>
      <span class="problems-count">
        <span class="count-error">{{ errorCount }} 错误</span>
        <span class="count-warning">{{ warningCount }} 警告</span>
      </span>
    </div>

    <!-- 诊断列表（按文件分组） -->
    <div ref="scrollContainer" class="problems-content">
      <template v-if="fileGroups.length > 0">
        <div v-for="group in fileGroups" :key="group.uri" class="file-group">
          <div class="file-group-header" @click="toggleGroup(group.uri)">
            <span class="twisty">{{ collapsed[group.uri] ? '▸' : '▾' }}</span>
            <span class="file-name">{{ shortName(group.uri) }}</span>
            <span class="file-count">{{ group.diagnostics.length }}</span>
          </div>
          <div v-show="!collapsed[group.uri]" class="file-items">
            <div
              v-for="(d, idx) in group.diagnostics"
              :key="idx"
              class="diagnostic-item"
              :class="severityClass(d)"
              @click="goToDiagnostic(group.uri, d)"
            >
              <span class="diag-icon">{{ severityIcon(d) }}</span>
              <span class="diag-loc">{{ d.range.start.line + 1 }}:{{ d.range.start.character + 1 }}</span>
              <span class="diag-msg">{{ d.message }}</span>
              <span v-if="d.source" class="diag-source">{{ d.source }}</span>
            </div>
          </div>
        </div>
      </template>
      <div v-else class="problems-empty">
        <span>未检测到问题</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { on, emit, emitCmdAction, onPanelAction } from '@/composables/useEventBus'
import { lspUriToFilePath, type Diagnostic } from '@/api/lsp'

const diagnosticsByUri = ref<Map<string, Diagnostic[]>>(new Map())
const collapsed = ref<Record<string, boolean>>({})
const scrollContainer = ref<HTMLElement | null>(null)

interface FileGroup {
  uri: string
  diagnostics: Diagnostic[]
}

const fileGroups = computed<FileGroup[]>(() => {
  return Array.from(diagnosticsByUri.value.entries())
    .map(([uri, diags]) => ({ uri, diagnostics: diags }))
    .sort((a, b) => a.uri.localeCompare(b.uri))
})

const errorCount = computed(() =>
  fileGroups.value.reduce(
    (sum, g) => sum + g.diagnostics.filter((d) => d.severity === 1).length,
    0,
  ),
)
const warningCount = computed(() =>
  fileGroups.value.reduce(
    (sum, g) => sum + g.diagnostics.filter((d) => d.severity === 2).length,
    0,
  ),
)

function severityClass(d: Diagnostic): string {
  return ({ 1: 'sev-error', 2: 'sev-warning', 3: 'sev-info', 4: 'sev-hint' } as Record<
    number,
    string
  >)[d.severity]
}
function severityIcon(d: Diagnostic): string {
  return ({ 1: '✕', 2: '⚠', 3: 'ℹ', 4: '·' } as Record<number, string>)[d.severity]
}
function shortName(uri: string): string {
  const path = lspUriToFilePath(uri)
  const parts = path.replace(/\\/g, '/').split('/')
  return parts.slice(-2).join('/')
}
function toggleGroup(uri: string) {
  collapsed.value[uri] = !collapsed.value[uri]
}
function goToDiagnostic(uri: string, d: Diagnostic) {
  const filePath = lspUriToFilePath(uri)
  // 通过打开文件命令跳转并定位：LSP 0基 → Monaco 1基在此转换（D5：lineNumber 词汇统一，
  // 旧键名 line 在 openEditorTab 中被丢弃，点击只打开文件不定位）
  emitCmdAction({
    cmd: 'open-file',
    params: {
      filePath,
      lineNumber: d.range.start.line + 1,
      column: d.range.start.character + 1,
    },
  })
}

let unsubUpdate: (() => void) | null = null
let unsubPanel: (() => void) | null = null
onMounted(() => {
  unsubUpdate = on('problems-update', ({ diagnosticsByUri: map }: any) => {
    diagnosticsByUri.value = new Map(map)
  })
  // 挂载时请求当前诊断（若挂载晚于首次 publishDiagnostics，由 useLspClient 补发）
  emit('problems-request')
  // header action：problems:refresh / problems:clear（PanelContainer 派发 actionId）
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId !== 'problems') return
    if (actionId === 'clear') {
      diagnosticsByUri.value = new Map()
    } else if (actionId === 'refresh') {
      // 诊断由 RA 主动推送，refresh 仅触发当前活跃文件重发 didChange（重分析）
      // MVP：无操作，等待下次推送
    }
  })
})
onUnmounted(() => {
  unsubUpdate?.()
  unsubPanel?.()
})
</script>

<style scoped>
.problems-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg-darkest, #1e1f22);
  font-size: 12px;
}
.problems-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px;
  height: 24px;
  background: var(--bg-dark, #2b2d30);
  border-bottom: 1px solid var(--border-color, #3c3c3c);
  flex-shrink: 0;
}
.problems-title {
  color: var(--text-primary, #d4d4d4);
  font-size: 11px;
}
.problems-count {
  display: flex;
  gap: 10px;
  font-size: 11px;
}
.count-error {
  color: var(--accent-red, #f44747);
}
.count-warning {
  color: var(--accent-yellow, #d7ba7d);
}
.problems-content {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}
/* 深色滚动条，与 Left/Right/Bottom 面板保持一致 */
.problems-content::-webkit-scrollbar { width: 8px; height: 8px; }
.problems-content::-webkit-scrollbar-track { background: transparent; }
.problems-content::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.problems-content::-webkit-scrollbar-thumb:hover { background: #5a5d5f; }
.file-group-header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  cursor: pointer;
  color: var(--text-primary, #d4d4d4);
}
.file-group-header:hover {
  background: var(--bg-hover, #353639);
}
.twisty {
  width: 10px;
  color: var(--text-secondary, #9a9a9a);
}
.file-name {
  flex: 1;
}
.file-count {
  color: var(--text-secondary, #9a9a9a);
}
.file-items {
  padding-left: 18px;
}
.diagnostic-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  cursor: pointer;
}
.diagnostic-item:hover {
  background: var(--bg-hover, #353639);
}
.diag-icon {
  width: 12px;
  text-align: center;
}
.sev-error .diag-icon {
  color: var(--accent-red, #f44747);
}
.sev-warning .diag-icon {
  color: var(--accent-yellow, #d7ba7d);
}
.sev-info .diag-icon {
  color: var(--accent-blue, #569cd6);
}
.diag-loc {
  color: var(--text-secondary, #9a9a9a);
  font-family: 'JetBrains Mono', monospace;
  min-width: 56px;
}
.diag-msg {
  flex: 1;
  color: var(--text-primary, #d4d4d4);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.diag-source {
  color: var(--text-secondary, #9a9a9a);
  font-size: 11px;
}
.problems-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-secondary, #9a9a9a);
}
</style>
