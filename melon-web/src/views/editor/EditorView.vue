<template>
  <div class="editor-view">
    <div ref="groupsEl" class="editor-groups">
      <template v-for="(g, idx) in groups" :key="g.id">
        <div
          class="editor-group"
          :style="{ flexGrow: splitRatios[idx] ?? 1, flexBasis: 0, flexShrink: 1 }"
        >
          <EditorPane :group-id="g.id" />
        </div>
        <SplitterHandle
          v-if="idx < groups.length - 1"
          direction="vertical"
          :current-size="groupPixelSize(idx)"
          :active="resizingIdx === idx"
          @start-resize="(x: number) => onStartResize(idx, x)"
          @reset-default="onResetRatios"
        />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
// EditorView —— 分屏容器（未公开的设计文档 §5.3 重构）
// v-for 渲染各 editor group 的 EditorPane，相邻 group 间复用 SplitterHandle 拖拽调宽。
// 编辑器本体逻辑（create/options/命令）在 useEditorGroups.setGroupElement，
// model/标签页状态在 useModelManager（标签页全局共享，点击 tab 在焦点 group 切换）。

import { ref, watch, onMounted, nextTick } from 'vue'
import EditorPane from '@/components/editor/EditorPane.vue'
import SplitterHandle from '@/components/SplitterHandle.vue'
import { useEditorGroups } from '@/composables/useEditorGroups'
import { modelManager } from '@/composables/useModelManager'

const props = defineProps<{
  data?: { filePath?: string; language?: string; lineNumber?: number; column?: number } | null
}>()

const { groups, activeGroupId, splitRatios } = useEditorGroups()

// ── 分隔条拖拽（复用 SplitterHandle 现有 startResize/resetDefault 机制）──
const groupsEl = ref<HTMLElement | null>(null)
const resizingIdx = ref<number | null>(null)

const MIN_RATIO = 0.15

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max)
}

/** 当前 group 像素宽度（供 SplitterHandle currentSize 展示/传递） */
function groupPixelSize(idx: number): number {
  const el = groupsEl.value
  if (!el) return 0
  const total = splitRatios.value.reduce((a, b) => a + b, 0) || 1
  return (el.clientWidth * (splitRatios.value[idx] ?? 1)) / total
}

function onStartResize(idx: number, startX: number) {
  const el = groupsEl.value
  if (!el || idx >= splitRatios.value.length - 1) return
  resizingIdx.value = idx
  const startRatios = [...splitRatios.value]
  const pairTotal = startRatios[idx] + startRatios[idx + 1]
  const width = el.clientWidth || 1

  document.body.style.cursor = 'ew-resize'
  document.body.style.userSelect = 'none'

  function onMove(e: MouseEvent) {
    const deltaRatio = (e.clientX - startX) / width
    const left = clamp(startRatios[idx] + deltaRatio, MIN_RATIO, pairTotal - MIN_RATIO)
    const next = [...splitRatios.value]
    next[idx] = left
    next[idx + 1] = pairTotal - left
    splitRatios.value = next
  }
  function onUp() {
    resizingIdx.value = null
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

/** 双击分隔条重置为均分 */
function onResetRatios() {
  splitRatios.value = groups.value.map(() => 1 / groups.value.length)
}

// ── tab 数据联动：活跃 editor tab 变化 → 焦点 group 切换 model（含搜索结果行号跳转）──
onMounted(() => {
  if (props.data?.filePath) {
    // ★ 修复：延迟到 nextTick（等 Vue flush 完成 DOM 更新：activeViewId 经 tabDataMap 更新、
    //   v-show 切换显示 editor view），再 switchModel。
    //   容器 0x0 卡死由 EditorPane.vue 的 ResizeObserver 在源头解决
    //   （保证 monaco editor 不在 0x0 容器上创建，setModel 不会触发渲染死循环）。
    nextTick(() => {
      modelManager.switchModel(props.data!.filePath!)
    })
  }
})

watch(() => [props.data?.filePath, props.data?.lineNumber, props.data?.column] as const, ([newPath, line, column]) => {
  const focus = groups.value.find(g => g.id === activeGroupId.value)
  if (newPath) {
    modelManager.switchModel(newPath)
    // 搜索结果/诊断/trace 跳转：定位并居中到目标行列（同文件二次跳转也需响应，故监听 lineNumber/column）
    if (typeof line === 'number' && line > 0 && focus?.editor) {
      focus.editor.revealLineInCenter?.(line)
      focus.editor.setPosition?.({ lineNumber: line, column: column ?? 1 })
      focus.editor.focus?.()
    }
  } else if (focus?.editor) {
    focus.editor.setModel(null)
  }
})
</script>

<style scoped>
.editor-view {
  /* ★ 卡死修复关键：flex:1 让 .editor-view 在 .main-view（row flex）中占据全部宽度。
     旧逻辑超时兜底 init 创建 editor 后 Monaco DOM 撑开容器才有宽度；
     新逻辑 ResizeObserver 等容器有尺寸才 init，若 .editor-view 无 flex:1，
     .editor-pane 的 width:100% 依赖 .editor-view 宽度形成循环依赖，宽度为 0，
     ResizeObserver 永远不触发，editor 永远不会创建，.rs/.toml 等走 editor view 的文件无法显示。 */
  flex: 1;
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}
.editor-groups {
  height: 100%;
  display: flex;
  width: 100%;
  min-height: 0;
  background: #1e1f22;
}
.editor-group {
  overflow: hidden;
  min-width: 0;
  height: 100%;
}
</style>
