<script setup lang="ts">
// ── 上下文对比 Diff 面板（方案 C' 七轮定案：Monaco DiffEditor 全托管）──
// 照 WaterDiffEditor 封装，增 hideUnchangedRegions（「仅显示差异」开关——
// 未更改区域自动折叠逐段展开，Monaco 内建；滚动同步内建）。手写对比逻辑零保留。
import { ref, onMounted, onBeforeUnmount, watch } from 'vue'
import * as monaco from 'monaco-editor'
import { getEditorOptions } from '@/utils/monaco-setup'

const props = withDefaults(defineProps<{
  original: string
  modified: string
  /** 仅显示差异（默认开）：Monaco hideUnchangedRegions——关=逐行全显（差异行仍高亮） */
  diffOnly?: boolean
}>(), { diffOnly: true })

const containerRef = ref<HTMLElement | null>(null)
let diffEditor: monaco.editor.IStandaloneDiffEditor | null = null
let originalModel: monaco.editor.ITextModel | null = null
let modifiedModel: monaco.editor.ITextModel | null = null

function disposeModels() {
  originalModel?.dispose()
  modifiedModel?.dispose()
  originalModel = null
  modifiedModel = null
}

function setContent() {
  if (!diffEditor) return
  disposeModels()
  originalModel = monaco.editor.createModel(props.original, 'plaintext')
  modifiedModel = monaco.editor.createModel(props.modified, 'plaintext')
  diffEditor.setModel({ original: originalModel, modified: modifiedModel })
}

onMounted(() => {
  if (!containerRef.value) return
  diffEditor = monaco.editor.createDiffEditor(containerRef.value, {
    ...getEditorOptions({ minimap: { enabled: false } }),
    readOnly: true,
    renderSideBySide: true,
    hideUnchangedRegions: { enabled: props.diffOnly },
  })
  setContent()
})

watch(() => [props.original, props.modified], setContent)
// 开关即时切换（updateOptions 不重建实例，diff 状态不丢）
watch(() => props.diffOnly, v => diffEditor?.updateOptions({ hideUnchangedRegions: { enabled: v } }))

onBeforeUnmount(() => {
  disposeModels()
  diffEditor?.dispose()
  diffEditor = null
})
</script>

<template>
  <div ref="containerRef" class="context-diff-pane" />
</template>

<style scoped>
.context-diff-pane { width: 100%; height: 100%; min-height: 200px; }
</style>
