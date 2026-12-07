<template>
  <div class="html-preview">
    <!-- 预览态：iframe srcdoc 渲染 -->
    <div
      v-show="mode === 'preview' && rawHtml"
      ref="previewStage"
      class="html-preview-stage"
    >
      <iframe
        ref="previewFrame"
        :srcdoc="rawHtml"
        sandbox="allow-scripts"
        class="html-preview-frame"
      />
    </div>
    <div v-show="mode === 'preview' && error" class="preview-error">{{ error }}</div>

    <!-- 编辑态：Monaco 编辑器 -->
    <div v-show="mode === 'edit'" class="html-editor">
      <MonacoEditor
        v-if="mode === 'edit' && filePath"
        v-model="rawHtml"
        language="html"
        :on-save="saveContent"
      />
      <div v-else class="preview-error">未指定文件路径</div>
    </div>

    <!-- 悬浮切换控件：胶囊式预览/编辑 -->
    <div class="floating-toolbar">
      <div class="mode-toggle">
        <button
          :class="{ active: mode === 'preview' }"
          title="预览"
          @click="mode = 'preview'"
        >
          预览
        </button>
        <button
          :class="{ active: mode === 'edit' }"
          title="编辑"
          @click="mode = 'edit'"
        >
          编辑
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, computed, watch, nextTick } from 'vue'
import { fsApi } from '@/api/fs'
import MonacoEditor from '@/components/editor/MonacoEditor.vue'
import { onPanelAction } from '@/composables/useEventBus'
import { modelManager } from '@/composables/useModelManager'

interface HtmlPreviewData {
  tabId?: string
  filePath?: string
  title?: string
}

interface HtmlPreviewData {
  filePath?: string
  title?: string
}

const props = defineProps<{
  data?: HtmlPreviewData | null
}>()

const mode = ref<'preview' | 'edit'>('preview')
const rawHtml = ref<string>('')
const lastSavedHtml = ref<string>('')
const error = ref<string>('')
const isSaving = ref(false)
const previewStage = ref<HTMLDivElement | null>(null)
const previewFrame = ref<HTMLIFrameElement | null>(null)

let resizeObserver: ResizeObserver | null = null
let pendingRaf = 0

const filePath = computed(() => props.data?.filePath)

function syncFrameSize() {
  if (!previewStage.value || !previewFrame.value) return
  const rect = previewStage.value.getBoundingClientRect()
  previewFrame.value.style.width = `${rect.width}px`
  previewFrame.value.style.height = `${rect.height}px`
}

function observeFrameSize() {
  unobserveFrameSize()
  if (!previewStage.value || !previewFrame.value) return
  syncFrameSize()
  resizeObserver = new ResizeObserver(() => {
    cancelAnimationFrame(pendingRaf)
    pendingRaf = requestAnimationFrame(syncFrameSize)
  })
  resizeObserver.observe(previewStage.value)
}

function unobserveFrameSize() {
  resizeObserver?.disconnect()
  resizeObserver = null
  cancelAnimationFrame(pendingRaf)
  pendingRaf = 0
}

watch(mode, (val) => {
  if (val === 'preview') {
    nextTick(() => observeFrameSize())
  } else {
    unobserveFrameSize()
  }
})

async function loadContent() {
  const path = props.data?.filePath
  if (!path) {
    error.value = '未指定文件路径'
    rawHtml.value = ''
    lastSavedHtml.value = ''
    return
  }

  error.value = ''
  try {
    const result = await fsApi.readFile(path)
    rawHtml.value = result.content
    lastSavedHtml.value = result.content
    if (mode.value === 'preview') {
      nextTick(() => observeFrameSize())
    }
  } catch (err: any) {
    error.value = err?.message || '文件加载失败'
    rawHtml.value = ''
    lastSavedHtml.value = ''
  }
}

async function saveContent() {
  const path = props.data?.filePath
  const tabId = props.data?.tabId
  if (!path) {
    console.error('[HtmlPreview] 未指定文件路径')
    return
  }

  isSaving.value = true
  try {
    await fsApi.writeFile(path, rawHtml.value)
    lastSavedHtml.value = rawHtml.value
    if (tabId) {
      modelManager.setTabModified(tabId, false)
    }
  } catch (err: any) {
    console.error('[HtmlPreview] 保存失败:', err?.message || err)
  } finally {
    isSaving.value = false
  }
}

let unsubPanelAction: (() => void) | null = null

onMounted(() => {
  loadContent()
  unsubPanelAction = onPanelAction((payload) => {
    if (payload.viewId !== 'html-preview') return
    if (payload.actionId === 'save') saveContent()
  })
})

onUnmounted(() => {
  unobserveFrameSize()
  unsubPanelAction?.()
})

watch(() => props.data?.filePath, () => {
  loadContent()
})

watch(rawHtml, () => {
  const tabId = props.data?.tabId
  if (!tabId) return
  const dirty = rawHtml.value !== lastSavedHtml.value
  modelManager.setTabModified(tabId, dirty)
})
</script>

<style scoped>
.html-preview {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  background: var(--bg-darkest);
}

.html-preview-stage {
  flex: 1;
  position: relative;
  min-height: 0;
  overflow: hidden;
  background: #fff;
}

.html-preview-frame {
  position: absolute;
  top: 0;
  left: 0;
  border: none;
  background: #fff;
}

.html-editor {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.preview-error {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  font-size: 14px;
  text-align: center;
  padding: 20px;
}

/* 悬浮工具栏：右上角胶囊式切换 */
.floating-toolbar {
  position: absolute;
  top: 10px;
  right: 12px;
  z-index: 10;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  opacity: 0.55;
  transition: opacity 0.18s ease;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
}

.floating-toolbar:hover {
  opacity: 0.95;
}

.mode-toggle {
  display: inline-flex;
  align-items: center;
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  overflow: hidden;
}

.mode-toggle button {
  height: 22px;
  padding: 0 12px;
  font-size: 12px;
  line-height: 1;
  color: var(--text-secondary);
  background: transparent;
  border: none;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s, color 0.15s;
}

.mode-toggle button:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.mode-toggle button.active {
  background: var(--accent-orange);
  color: var(--text-bright);
}
</style>

<!-- 非 scoped：面板 resize 期间禁止预览 iframe 接收鼠标事件，防止 iframe 吃掉
     mouseup 导致 resize 无法结束（usePanelResize 拖拽时给 body 挂 .panel-resizing）。
     ⚠️ 历史教训：此规则曾写在 scoped 块内作 :global(.panel-resizing) .html-preview-frame，
     被 scoped 编译器错误编译成裸 .panel-resizing{pointer-events:none}（后代选择器丢失），
     拖拽期间整页 pointer-events 失效 → mouseup/click 穿透到 <html>，分割条
     dblclick 永不合成（双击恢复默认宽度失效）。必须保持非 scoped 且带完整后代选择器。 -->
<style>
body.panel-resizing .html-preview-frame {
  pointer-events: none;
}
</style>
