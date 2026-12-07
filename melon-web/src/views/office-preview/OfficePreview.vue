<template>
  <div class="office-preview">
    <div v-if="error" class="preview-error">{{ error }}</div>
    <component
      :is="renderer"
      v-else-if="kind && buffer"
      :src="buffer"
      class="preview-body"
      @error="onRenderError"
    />
    <div v-else class="preview-loading">加载中…</div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch, defineAsyncComponent, type Component } from 'vue'
import { fsApi, binaryPreviewRejectReason, downloadFile } from '@/api/fs'
import '@vue-office/docx/lib/index.css'
import '@vue-office/excel/lib/index.css'

interface OfficePreviewData {
  tabId?: string
  filePath?: string
  title?: string
}

const props = defineProps<{
  data?: OfficePreviewData | null
}>()

/** 文档类别:渲染器选择 + 旧格式特判 */
type OfficeKind = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'legacy' | null

// vue-office 四包 API 同构(src: ArrayBuffer),懒加载保证四类渲染器
// 各自独立分块,打开 PDF 时不拉 docx/excel/pptx 的代码
const renderers: Record<Exclude<OfficeKind, 'legacy' | null>, Component> = {
  pdf: defineAsyncComponent(async () => ((await import('@vue-office/pdf')).default as unknown as Component)),
  docx: defineAsyncComponent(async () => ((await import('@vue-office/docx')).default as unknown as Component)),
  xlsx: defineAsyncComponent(async () => ((await import('@vue-office/excel')).default as unknown as Component)),
  pptx: defineAsyncComponent(async () => ((await import('@vue-office/pptx')).default as unknown as Component)),
}

const kind = ref<OfficeKind>(null)
const buffer = ref<ArrayBuffer | null>(null)
const error = ref<string>('')

const renderer = computed(() => (kind.value && kind.value !== 'legacy' ? renderers[kind.value] : null))

function detectKind(filePath: string): OfficeKind {
  const ext = filePath.split('.').pop()?.toLowerCase() || ''
  switch (ext) {
    case 'pdf':
      return 'pdf'
    case 'docx':
      return 'docx'
    case 'xlsx':
    case 'xls':
      return 'xlsx'
    case 'pptx':
      return 'pptx'
    case 'doc':
    case 'ppt':
      return 'legacy'
    default:
      return null
  }
}

// 文档比图片大,切换文件时前一次 readFileBase64 的返回窗口更宽,序号守卫丢弃过期结果
let loadSeq = 0

async function loadDocument() {
  const filePath = props.data?.filePath
  const seq = ++loadSeq
  buffer.value = null
  error.value = ''
  kind.value = null

  if (!filePath) {
    error.value = '未指定文档路径'
    return
  }

  const detected = detectKind(filePath)
  if (detected === 'legacy') {
    error.value = '旧版二进制格式(.doc/.ppt)暂不支持预览,请转换为 .docx/.pptx 后打开'
    return
  }
  if (!detected) {
    error.value = `不支持的文档格式: ${filePath}`
    return
  }

  // 大小预检（PR #332 模式）：超 11MiB 的文档预览打开内存峰值不可接受，
  // 前置拦截；stat 失败不拦（后端资源保护兜底）
  try {
    const st: any = await fsApi.stat(filePath)
    const reason = binaryPreviewRejectReason(st?.size)
    if (reason) {
      if (seq !== loadSeq) return
      error.value = reason
      return
    }
  } catch {
    /* stat 不可用不阻断（后端兜底双保险） */
  }

  try {
    const dl = await downloadFile(filePath)
    const bytes = dl.bytes
    if (seq !== loadSeq) return
    kind.value = detected
    buffer.value = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  } catch (err: any) {
    if (seq !== loadSeq) return
    error.value = err?.message || '文档加载失败'
  }
}

function onRenderError(err: any) {
  error.value = `文档渲染失败:${err?.message || '文件可能已损坏或格式不受支持'}`
}

watch(() => props.data?.filePath, loadDocument, { immediate: false })

onMounted(() => {
  loadDocument()
})
</script>

<style scoped>
.office-preview {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  background: var(--bg-darkest);
  overflow: auto;
  min-width: 0;
  min-height: 0;
}

/* 深色滚动条,与 ImagePreview/左右面板保持一致 */
.office-preview::-webkit-scrollbar { width: 8px; height: 8px; }
.office-preview::-webkit-scrollbar-track { background: transparent; }
.office-preview::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.office-preview::-webkit-scrollbar-thumb:hover { background: #5a5d5f; }

/* vue-office 渲染体(docx/pdf 白底纸面,excel 表格),给定高度让库内部滚动生效 */
.preview-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.preview-body :deep(.docx-preview) {
  background: #fff;
  padding: 16px 0;
}

.preview-loading {
  color: var(--text-secondary);
  font-size: 14px;
  padding: 20px;
  text-align: center;
}

.preview-error {
  color: var(--text-secondary);
  font-size: 14px;
  padding: 20px;
  text-align: center;
}
</style>
