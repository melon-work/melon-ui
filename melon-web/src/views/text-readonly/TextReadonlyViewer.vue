<template>
  <div class="text-readonly-viewer">
    <div v-if="error" class="viewer-error">{{ error }}</div>
    <template v-else>
      <div class="viewer-toolbar">
        <span class="viewer-badge">🔒 只读</span>
        <span class="viewer-info">{{ loadedLines }} 行已加载 · {{ formatBytes(loadedBytes) }} / {{ formatBytes(totalSize) }}</span>
      </div>
      <div ref="scrollRef" class="viewer-content" @scroll="onScroll">
        <pre class="viewer-text">{{ renderedText }}</pre>
        <div v-if="!eof && !loading && !memCapped" class="load-more-hint">
          向下滚动加载更多…
          <button class="load-more-btn" @click="loadMore">加载下一块（{{ formatBytes(chunkSize) }}）</button>
        </div>
        <div v-if="!eof && memCapped && !loading" class="load-more-hint">
          已达内存加载上限（{{ formatBytes(MEMORY_CAP) }}），继续加载可能占用大量内存
          <button class="load-more-btn" @click="loadMore">仍要继续</button>
        </div>
        <div v-if="loading" class="loading-hint">加载中…</div>
        <div v-if="eof" class="eof-hint">已到文件末尾</div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
// >20MiB 文本只读查看器（未公开的设计文档 §14.4）：不读取完整文件、不创建 Monaco model、
// 不启动 LSP；首次 256KiB 直接渲染，滚动/按钮加载后续 4MiB 块；内存上限 64MiB
import { ref, computed, onMounted, watch } from 'vue'
import { fsApi, formatBytes, READONLY_FIRST_CHUNK } from '@/api/fs'

const props = defineProps<{
  data?: { filePath?: string; title?: string; [key: string]: any }
}>()

const error = ref('')
const loading = ref(false)
const totalSize = ref(0)
const loadedBytes = ref(0)
const eof = ref(false)
const chunkSize = 4 * 1024 * 1024
const MEMORY_CAP = 64 * 1024 * 1024
const scrollRef = ref<HTMLElement>()

const text = ref('')

let encoding = 'utf-8'
let modified: number | undefined
let decoder: TextDecoder | null = null

const renderedText = computed(() => text.value)
const loadedLines = computed(() => text.value.split('\n').length)
const memCapped = computed(() => loadedBytes.value >= MEMORY_CAP)

onMounted(() => load())

watch(() => props.data?.filePath, (nv, ov) => {
  if (nv && nv !== ov) load()
})

async function load() {
  const filePath = props.data?.filePath
  if (!filePath) {
    error.value = '未指定文件路径'
    return
  }
  error.value = ''
  loading.value = true
  text.value = ''
  loadedBytes.value = 0
  eof.value = false
  totalSize.value = 0
  try {
    const first = await fsApi.readChunk(filePath, {
      offset: 0,
      length: READONLY_FIRST_CHUNK,
      includeStat: true,
    })
    totalSize.value = first.size
    modified = first.modified
    encoding = first.encoding || 'utf-8'
    decoder = new TextDecoder(encoding)
    const chunk = first.binary ?? new Uint8Array(first.length)
    text.value = decoder.decode(chunk)
    loadedBytes.value = first.length
    eof.value = first.eof
  } catch (e: any) {
    error.value = e?.message || '加载失败'
    decoder = null
  } finally {
    loading.value = false
  }
}

async function loadMore() {
  if (loading.value || eof.value || !decoder) return
  if (loadedBytes.value >= MEMORY_CAP) return
  const filePath = props.data?.filePath
  if (!filePath) return
  loading.value = true
  try {
    const chunk = await fsApi.readChunk(filePath, {
      offset: loadedBytes.value,
      length: chunkSize,
      expect: modified != null ? { size: totalSize.value, modified } : undefined,
    })
    text.value += decoder.decode(chunk.binary ?? new Uint8Array(chunk.length))
    loadedBytes.value += chunk.length
    eof.value = chunk.eof
  } catch (e: any) {
    if (e?.code === -32019) {
      error.value = '文件已被外部修改，请重新打开'
    } else {
      error.value = e?.message || '加载失败'
    }
  } finally {
    loading.value = false
  }
}

function onScroll() {
  const el = scrollRef.value
  if (!el) return
  if (memCapped.value) return
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 100) {
    loadMore()
  }
}
</script>

<style scoped>
.text-readonly-viewer {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: var(--vs-editor-background, #1e1e1e);
  color: var(--vs-editor-foreground, #d4d4d4);
}
.viewer-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 16px;
  border-bottom: 1px solid var(--vs-editorWidget-border, #2d2d2d);
  font-size: 12px;
  color: var(--vs-descriptionForeground, #888);
}
.viewer-badge {
  color: var(--vs-editorWarning-foreground, #cca700);
  font-weight: 600;
}
.viewer-content {
  flex: 1;
  overflow-y: auto;
  padding: 0;
}
.viewer-text {
  margin: 0;
  padding: 8px 16px;
  font-family: var(--vs-editor-font-family, 'Consolas', monospace);
  font-size: var(--vs-editor-font-size, 14px);
  line-height: var(--vs-editor-line-height, 1.5);
  white-space: pre-wrap;
  word-break: break-all;
  tab-size: 4;
}
.load-more-hint,
.loading-hint,
.eof-hint {
  text-align: center;
  padding: 16px;
  color: var(--vs-descriptionForeground, #666);
  font-size: 13px;
}
.load-more-btn {
  margin-left: 8px;
  padding: 4px 12px;
  background: var(--vs-button-secondaryBackground, #3a3d41);
  color: var(--vs-button-secondaryForeground, #fff);
  border: 1px solid var(--vs-contrastBorder, #555);
  border-radius: 3px;
  cursor: pointer;
  font-size: 12px;
}
.load-more-btn:hover {
  background: var(--vs-button-secondaryHoverBackground, #45494e);
}
.viewer-error {
  padding: 24px 16px;
  color: var(--vs-errorForeground, #f48771);
  font-size: 14px;
}
</style>
