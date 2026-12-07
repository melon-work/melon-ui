<script setup lang="ts">
// ── 通用 Monaco DiffEditor 封装（water 域，不耦合 useGit）──
import { ref, onMounted, onBeforeUnmount, watch } from 'vue'
import * as monaco from 'monaco-editor'
import { inferLanguageFromPath } from '@/utils/language'
import { getEditorOptions } from '@/utils/monaco-setup'

const props = defineProps<{
  path: string
  original: string
  modified: string
}>()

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
  const language = inferLanguageFromPath(props.path)
  originalModel = monaco.editor.createModel(props.original, language)
  modifiedModel = monaco.editor.createModel(props.modified, language)
  diffEditor.setModel({ original: originalModel, modified: modifiedModel })
}

onMounted(() => {
  if (!containerRef.value) return
  diffEditor = monaco.editor.createDiffEditor(containerRef.value, {
    ...getEditorOptions({ minimap: { enabled: false } }),
    readOnly: true,
    renderSideBySide: true,
  })
  setContent()
})

watch(() => [props.path, props.original, props.modified], setContent)

onBeforeUnmount(() => {
  disposeModels()
  diffEditor?.dispose()
  diffEditor = null
})
</script>

<template>
  <div ref="containerRef" class="water-diff-editor" />
</template>

<style scoped>
.water-diff-editor { width: 100%; height: 100%; min-height: 300px; }
</style>
