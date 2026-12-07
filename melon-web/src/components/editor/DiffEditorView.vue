<template>
  <div ref="containerRef" class="diff-editor-container"></div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from 'vue'
import * as monaco from 'monaco-editor'
import { useGit } from '@/composables/useGit'
import { inferLanguageFromPath } from '@/utils/language'
import { getEditorOptions } from '@/utils/monaco-setup'

const props = defineProps<{
  path: string
  staged?: boolean
}>()

const containerRef = ref<HTMLElement | null>(null)
const git = useGit()

let diffEditor: monaco.editor.IStandaloneDiffEditor | null = null
let originalModel: monaco.editor.ITextModel | null = null
let modifiedModel: monaco.editor.ITextModel | null = null

function disposeModels() {
  originalModel?.dispose()
  modifiedModel?.dispose()
  originalModel = null
  modifiedModel = null
}

async function loadDiff(path: string, staged: boolean) {
  if (!diffEditor || !path) return

  try {
    const { original, modified } = await git.diffFile(path, staged)
    const language = inferLanguageFromPath(path)

    disposeModels()

    originalModel = monaco.editor.createModel(original, language)
    modifiedModel = monaco.editor.createModel(modified, language)

    diffEditor.setModel({
      original: originalModel,
      modified: modifiedModel,
    })
  } catch (e) {
    console.error('[DiffEditorView] loadDiff failed:', e)
  }
}

onMounted(() => {
  if (!containerRef.value) return

  diffEditor = monaco.editor.createDiffEditor(containerRef.value, {
    // 统一基础 options（diff 视图保持无 minimap），再叠加 diff 专有项
    ...getEditorOptions({ minimap: { enabled: false } }),
    readOnly: true,
    renderSideBySide: true,
  })

  if (props.path) {
    loadDiff(props.path, props.staged ?? false)
  }
})

watch(
  () => [props.path, props.staged] as const,
  ([newPath, newStaged]) => {
    if (newPath) {
      loadDiff(newPath, newStaged ?? false)
    }
  },
)

onBeforeUnmount(() => {
  disposeModels()
  diffEditor?.dispose()
  diffEditor = null
})
</script>

<style scoped>
.diff-editor-container {
  width: 100%;
  height: 100%;
  min-height: 200px;
}
</style>
