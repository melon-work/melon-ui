<template>
  <div class="structure-view">
    <div class="structure-header">
      <span class="structure-title">{{ fileName || '大纲' }}</span>
    </div>
    <div class="structure-content">
      <template v-if="symbols.length > 0">
        <StructureNode
          v-for="(sym, idx) in symbols"
          :key="idx"
          :symbol="sym"
          :depth="0"
          @select="onSelect"
        />
      </template>
      <div v-else-if="loading" class="structure-empty">加载中...</div>
      <div v-else class="structure-empty">{{ emptyHint }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import StructureNode from './StructureNode.vue'
import { lspClient } from '@/composables/useLspClient'
import { on, onPanelAction, emitCmdAction } from '@/composables/useEventBus'
import { needsLsp } from '@/api/lsp'
import { inferLanguageFromPath } from '@/utils/language'
import type { DocumentSymbol } from '@/api/lsp'

const symbols = ref<DocumentSymbol[]>([])
const loading = ref(false)
const activeFilePath = ref<string | null>(null)
const activeFileUri = ref<string | null>(null) // ★ 取自 model.uri.toString()（陷阱3）

const fileName = computed(() => {
  if (!activeFilePath.value) return ''
  return activeFilePath.value.replace(/\\/g, '/').split('/').pop()
})
const emptyHint = computed(() => {
  if (!activeFilePath.value) return '未打开文件'
  if (!needsLsp(inferLanguageFromPath(activeFilePath.value))) return '该语言无符号（无 LSP）'
  return '无符号'
})

let refreshTimer: ReturnType<typeof setTimeout> | null = null
/** 刷新序号：响应到达时序号已变（期间切了文件/又发起刷新）即为过期响应，丢弃不落界面 */
let refreshSeq = 0
/** 当前 symbols 所属文件 uri：请求失败/索引期空结果时据此判定能否保留上次结果（见 refresh） */
let symbolsUri: string | null = null
/**
 * 请求失败后的退避重试间隔（上限 3 次）。索引期的失败多为瞬态（didOpen 竞态「文档未打开」/
 * rust-analyzer -32801 content modified），而状态广播去重后同状态不再触发补拉，不重试会让
 * 面板整个索引期停在"无符号"；设上限则防确定性错误无限重试。
 */
const RETRY_DELAYS_MS = [300, 1000, 3000]
let retryTimer: ReturnType<typeof setTimeout> | null = null
/** 面板仍无当前文件符号时，同状态广播继续补拉的最小间隔 */
const EMPTY_POLL_MS = 2000

async function refresh(attempt = 0) {
  const seq = ++refreshSeq
  const uri = activeFileUri.value
  // 在途请求与待执行的重试自此作废（其结果不再回写界面），loading 归本次调用独占
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  loading.value = false
  if (
    !uri ||
    !activeFilePath.value ||
    !needsLsp(inferLanguageFromPath(activeFilePath.value)) ||
    !lspClient.isReady()
  ) {
    symbols.value = []
    symbolsUri = null
    return
  }
  // 安排一次退避重试；等待期间保持 loading——面板显示"加载中..."而非误导性的"无符号"
  const retryLater = () => {
    retryTimer = setTimeout(() => {
      retryTimer = null
      void refresh(attempt + 1)
    }, RETRY_DELAYS_MS[attempt])
  }
  loading.value = true
  try {
    const result = await lspClient.documentSymbol(uri)
    if (seq !== refreshSeq) return
    // 索引期的空结果不可信：rust-analyzer 在索引阶段切换（如工作区重载）时对 documentSymbol
    // 直接回 null。不采纳——同文件已有结果则保留，尚无结果则保持"加载中..."，交给状态广播
    // 的低频补拉（见 EMPTY_POLL_MS）；ready 之后的空结果才是"该文件确实无符号"。
    if (result.length === 0 && lspClient.getStatus() === 'indexing') return
    symbols.value = result
    symbolsUri = uri
  } catch (e) {
    if (seq !== refreshSeq) return
    console.warn('[Structure] documentSymbol 失败:', e)
    // 瞬态失败保留同文件的上次结果（清空会让面板在符号树与"无符号"间闪跳）；
    // 切到新文件后失败则不残留旧文件的符号
    if (symbolsUri !== uri) {
      symbols.value = []
      symbolsUri = null
    }
    if (attempt < RETRY_DELAYS_MS.length) {
      retryLater()
      return
    }
  }
  loading.value = false
}

function onSelect(sym: DocumentSymbol) {
  if (!activeFilePath.value) return
  // 跳转到符号选择范围：LSP 0基 → Monaco 1基在此转换（D5：lineNumber 词汇统一）
  emitCmdAction({
    cmd: 'open-file',
    params: {
      filePath: activeFilePath.value,
      lineNumber: sym.selectionRange.start.line + 1,
      column: sym.selectionRange.start.character + 1,
    },
  })
}

let unsubActive: (() => void) | null = null
let unsubPanel: (() => void) | null = null
let unsubChanged: (() => void) | null = null
let unsubLspStatus: (() => void) | null = null
onMounted(() => {
  // 跟随活跃文件切换（支持 groupId 跟随焦点 group）
  unsubActive = on('active-file-changed', ({ filePath, uri }: any) => {
    activeFilePath.value = filePath
    activeFileUri.value = uri
    refresh()
  })
  // ★ LSP 稍后才绪时补拉：首次打开文件时 initialize 需数秒，refresh 当时因
  // isReady=false 直接清空；若不订阅状态事件，面板会一直停留"无符号"直到切 tab/编辑。
  // indexing/ready 两个阶段各补拉一次（refresh 内部自带 isReady/needsLsp 过滤，幂等）。
  // 按语言记「状态变化」去重：后端对 rust-analyzer 的每条 $/progress（begin/report/end）
  // 都广播一次 indexing，索引期每秒数十条——同语言同状态重复广播不补拉，否则逐条触发
  // documentSymbol 请求风暴（面板频繁重拉闪烁）。去重键含两处细节：
  // - 可用性：首条 indexing 广播先于前端 lsp/initialize 响应到达（后端先广播后回包），
  //   当时 isReady=false 被清空；server 变可用后的下一条同状态广播必须放行，否则整个
  //   索引期都停在「无符号」直到 ready（大项目索引可达分钟级）。
  // - 语言：另一语言 server 的状态不占位，否则先就绪的 typescript 会吞掉后初始化语言的 ready。
  // 例外：面板仍无当前文件的符号时（server 尚未返回过非空结果，含索引期回 null 不采纳），
  // 同状态广播按 EMPTY_POLL_MS 节流继续补拉——去重后若只等 ready，大项目的索引期
  // （分钟级）面板会一直停在"无符号"/"加载中..."；拿到符号后恢复严格去重。
  const lastSeenByLang = new Map<string, string>()
  let lastRefreshAt = 0
  unsubLspStatus = on('lsp-status-update', ({ status, languageId }: any) => {
    const lang = languageId ?? ''
    const key = `${status}|${lspClient.isReady()}`
    const stillEmpty = symbolsUri !== activeFileUri.value
    const polledRecently = Date.now() - lastRefreshAt < EMPTY_POLL_MS
    if (lastSeenByLang.get(lang) === key && !(stillEmpty && !polledRecently)) return
    lastSeenByLang.set(lang, key)
    if ((status === 'indexing' || status === 'ready') && activeFileUri.value) {
      lastRefreshAt = Date.now()
      refresh()
    }
  })
  // header action: structure:refresh
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId === 'structure' && actionId === 'refresh') refresh()
  })
  // 编辑后防抖刷新（符号可能变化）
  unsubChanged = on('document-changed', () => {
    if (activeFilePath.value && needsLsp(inferLanguageFromPath(activeFilePath.value))) {
      if (refreshTimer) clearTimeout(refreshTimer)
      refreshTimer = setTimeout(refresh, 800)
    }
  })

  // 面板懒加载：先打开文件再打开结构面板时，active-file-changed 已经发完。
  // 挂载时从 LSP 单例恢复当前文件，避免一直等待下一次切 tab/焦点事件。
  activeFilePath.value = lspClient.getActiveFilePath()
  activeFileUri.value = lspClient.getActiveFileUri()
  refresh()
})
onUnmounted(() => {
  unsubActive?.()
  unsubPanel?.()
  unsubChanged?.()
  unsubLspStatus?.()
  if (refreshTimer) clearTimeout(refreshTimer)
  if (retryTimer) clearTimeout(retryTimer)
})
</script>

<style scoped>
.structure-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg-darkest, #1e1f22);
  font-size: 12px;
}
.structure-header {
  display: flex;
  align-items: center;
  padding: 0 8px;
  height: 24px;
  background: var(--bg-dark, #2b2d30);
  border-bottom: 1px solid var(--border-color, #3c3c3c);
  flex-shrink: 0;
}
.structure-title {
  color: var(--text-primary, #d4d4d4);
  font-size: 11px;
}
.structure-content {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}
.structure-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-secondary, #9a9a9a);
}

/* 深色滚动条，与 Left/Right/Bottom 面板保持一致 */
.structure-content::-webkit-scrollbar { width: 8px; height: 8px; }
.structure-content::-webkit-scrollbar-track { background: transparent; }
.structure-content::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.structure-content::-webkit-scrollbar-thumb:hover { background: #5a5d5f; }
</style>
