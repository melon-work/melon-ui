<template>
  <div ref="container" class="editor-pane" @mousedown="onFocus" />
</template>

<script setup lang="ts">
// EditorPane —— 单个 editor group 的编辑器面板（未公开的设计文档 §5.3）
// 职责：提供 DOM 容器 → setGroupElement 创建 Monaco editor → 恢复该 group 的活跃文件 model；
// mousedown 切换 group 焦点。editor 的 dispose 由 closeGroup/resetGroups 负责（pane 随 group 移除而卸载）。

import { ref, onMounted, onBeforeUnmount } from 'vue'
import { useEditorGroups } from '@/composables/useEditorGroups'
import { useEditorConfig } from '@/composables/useEditorConfig'

const props = defineProps<{ groupId: number }>()
const { editorConfig } = useEditorConfig()

const container = ref<HTMLElement | null>(null)
const { groups, activeGroupId, setGroupElement, switchModelInGroup, focusGroup } = useEditorGroups()

// ★ 卡死根因修复：Monaco editor 必须在非 0x0 容器上创建。
//   EditorPane 在 IDE 启动时就挂载（welcome-page 阶段 editor view v-show=false，容器 0x0）。
//   旧逻辑 waitForSize 20 帧后超时兜底 init()，会在 0x0 容器上 monaco.editor.create，
//   导致 Monaco 内部 DOM 状态固化为 0x0，后续 setModel 触发渲染死循环卡死主线程。
//   修复：用 ResizeObserver 等容器真实有尺寸才 init，不再超时兜底。
//   ResizeObserver 在浏览器 layout 后、paint 前触发，可保证 getBoundingClientRect 已是真实尺寸。
let resizeObserver: ResizeObserver | null = null
let initialized = false

function init(force = false) {
  if (initialized) return
  const el = container.value
  if (!el) return
  if (!force) {
    const rect = el.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
  }
  initialized = true
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
  setGroupElement(props.groupId, el, editorConfig.value)
  const g = groups.value.find(g => g.id === props.groupId)
  if (g?.activeFilePath) {
    switchModelInGroup(props.groupId, g.activeFilePath)
  }
}

onMounted(() => {
  const el = container.value
  if (!el) return
  // 立即检查：v-show=true 时容器已有尺寸，直接 init
  const rect = el.getBoundingClientRect()
  if (rect.width > 0 && rect.height > 0) {
    init()
    return
  }
  // v-show=false 时容器 0x0
  if (typeof ResizeObserver === 'undefined') {
    // 测试环境（jsdom 无 ResizeObserver）降级：直接 init
    // 生产环境所有现代浏览器都有 ResizeObserver，不会走到这里
    init(true)
    return
  }
  // 生产环境：用 ResizeObserver 等待容器可见（v-show=true 触发 size 变化）
  resizeObserver = new ResizeObserver(() => {
    init()
  })
  resizeObserver.observe(el)
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
})

// 焦点切换：mousedown 即聚焦该 group（focusGroup 会广播 active-file-changed 带 groupId）
function onFocus() {
  if (activeGroupId.value !== props.groupId) {
    focusGroup(props.groupId)
  }
}
</script>

<style scoped>
.editor-pane {
  width: 100%;
  height: 100%;
  overflow: hidden;
}
</style>
