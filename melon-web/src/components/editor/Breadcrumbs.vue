<!-- src/components/editor/Breadcrumbs.vue -->
<!-- 未公开的设计文档 §4（未公开的设计文档 §4 / 未公开的设计文档 §4.8）：
     面包屑 = 活跃文件路径段（末尾 2 段）+ documentSymbol 符号路径（光标所在最深符号链）。
     降级：无 LSP 就绪 / 无符号 / 非支持语言时仅显示路径段。 -->
<template>
  <div class="breadcrumbs">
    <!-- 路径段（末尾 2 段） -->
    <template v-for="(seg, idx) in pathSegments" :key="'p' + idx">
      <span class="crumb" @click="onPathClick(seg)">{{ seg.label }}</span>
      <span v-if="idx < pathSegments.length - 1 || symbols.length" class="sep">›</span>
    </template>
    <!-- 符号路径（光标所在符号链） -->
    <template v-for="(sym, idx) in symbols" :key="'sym' + idx">
      <span class="crumb sym" @click="onSymbolClick(sym)">
        <span class="sym-icon">{{ iconForKind(sym.kind) }}</span>{{ sym.name }}
      </span>
      <span v-if="idx < symbols.length - 1" class="sep">›</span>
    </template>
    <span v-if="!activeFilePath" class="empty">未打开文件</span>
  </div>
</template>

<script lang="ts">
// 纯函数放普通 script 块导出，供单测直接引用（模块级作用域，<script setup> 可直接复用）
import type { DocumentSymbol, Position, Range } from '@/api/lsp'

export interface PathSegment {
  label: string
  path: string
}

/** 路径切分：统一分隔符后取末尾 2 段（目录 + 文件名） */
export function splitPathSegments(filePath: string): PathSegment[] {
  const parts = filePath.replace(/\\/g, '/').split('/')
  return parts.slice(-2).map((label) => ({ label, path: parts.join('/') }))
}

/** 判断 LSP Range 是否包含 position（均为 0 基，闭区间） */
export function containsPosition(range: Range, pos: Position): boolean {
  return (
    pos.line >= range.start.line &&
    pos.line <= range.end.line &&
    !(pos.line === range.start.line && pos.character < range.start.character) &&
    !(pos.line === range.end.line && pos.character > range.end.character)
  )
}

/** 递归查找包含 position 的最深符号链（外层 → 内层） */
export function findSymbolChain(syms: DocumentSymbol[], pos: Position): DocumentSymbol[] {
  for (const s of syms) {
    if (containsPosition(s.range, pos)) {
      const childChain = s.children ? findSymbolChain(s.children, pos) : []
      return [s, ...childChain]
    }
  }
  return []
}
</script>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { on, emitCmdAction } from '@/composables/useEventBus'
import { lspClient } from '@/composables/useLspClient'

const activeFilePath = ref<string | null>(null)
const activeFileUri = ref<string | null>(null)
const cursorPosition = ref<Position | null>(null)
const allSymbols = ref<DocumentSymbol[]>([])
const symbols = ref<DocumentSymbol[]>([]) // 光标所在符号链

const pathSegments = computed<PathSegment[]>(() =>
  activeFilePath.value ? splitPathSegments(activeFilePath.value) : [],
)

async function refreshSymbols() {
  // 降级：无活跃文件或该语言 LSP 未就绪（含非 LSP 语言）→ 仅路径段
  if (!activeFileUri.value || !lspClient.isReady()) {
    allSymbols.value = []
    symbols.value = []
    return
  }
  try {
    const result = await lspClient.documentSymbol(activeFileUri.value)
    allSymbols.value = result ?? []
    symbols.value = cursorPosition.value
      ? findSymbolChain(allSymbols.value, cursorPosition.value)
      : []
  } catch {
    allSymbols.value = []
    symbols.value = []
  }
}

function onPathClick(_seg: PathSegment) {
  // MVP 空实现：后续接入 ProjectPanel 目录定位（未公开的设计文档 §4）
}

function onSymbolClick(sym: DocumentSymbol) {
  if (!activeFilePath.value) return
  // LSP 0基 → Monaco 1基在此转换（D5：lineNumber 词汇统一）
  emitCmdAction({
    cmd: 'open-file',
    params: {
      filePath: activeFilePath.value,
      lineNumber: sym.selectionRange.start.line + 1,
      column: sym.selectionRange.start.character + 1,
    },
  })
}

function iconForKind(kind: number): string {
  const map: Record<number, string> = {
    2: '📦',
    5: '🅒',
    6: 'ƒ',
    12: 'ƒ',
    13: '𝑥',
    14: '🔒',
    23: 'S',
    11: 'I',
    10: 'E',
  }
  return map[kind] ?? '•'
}

let unsubActive: (() => void) | undefined
let unsubCursor: (() => void) | undefined
let unsubChanged: (() => void) | undefined
let timer: ReturnType<typeof setTimeout> | undefined

onMounted(() => {
  // 活跃文件切换（分屏后跟随焦点 group，payload 含 groupId，此处不需区分）
  unsubActive = on('active-file-changed', ({ filePath, uri }: any) => {
    activeFilePath.value = filePath
    activeFileUri.value = uri
    refreshSymbols()
  })
  // 复用既有 cursor-position-update 事件（并集 payload，position 为 LSP 0 基）
  unsubCursor = on('cursor-position-update', (payload: any) => {
    const pos: Position | undefined = payload?.position
    if (!pos) return
    cursorPosition.value = pos
    symbols.value = findSymbolChain(allSymbols.value, pos)
  })
  // 文档变更后符号可能变化，防抖 800ms 重新拉取
  unsubChanged = on('document-changed', (payload: any) => {
    if (payload?.uri && activeFileUri.value && payload.uri !== activeFileUri.value) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(refreshSymbols, 800)
  })
})

onUnmounted(() => {
  unsubActive?.()
  unsubCursor?.()
  unsubChanged?.()
  if (timer) clearTimeout(timer)
})
</script>

<style scoped>
.breadcrumbs {
  display: flex;
  align-items: center;
  gap: 2px;
  height: 22px;
  padding: 0 8px;
  background: var(--bg-dark, #2b2d30);
  border-bottom: 1px solid var(--border-color, #3c3c3c);
  font-size: 11px;
  color: var(--text-secondary, #9a9a9a);
  overflow: hidden;
  flex-shrink: 0;
}

.crumb {
  cursor: pointer;
  padding: 0 2px;
  white-space: nowrap;
}

.crumb:hover {
  color: var(--text-primary, #d4d4d4);
}

.crumb.sym {
  color: var(--accent-blue, #569cd6);
}

.sym-icon {
  margin-right: 2px;
}

.sep {
  color: var(--text-secondary, #6a6a6a);
}

.empty {
  color: var(--text-secondary, #6a6a6a);
}
</style>
