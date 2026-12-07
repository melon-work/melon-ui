<template>
  <div
    class="splitter-handle"
    :class="[`splitter-${direction}`, { 'splitter-active': active, floating: floatingSide }]"
    :style="floatingStyle"
    @mousedown="onMouseDown"
    @dblclick="onDblClick"
  >
    <div class="splitter-hit-area"></div>
  </div>
</template>

<script setup lang="ts">
/**
 * 可复用的面板分割器手柄组件
 *
 * 放置在两个面板之间，提供拖拽调整尺寸的能力。
 * - direction="vertical": 垂直分割线（左/右面板），水平拖拽
 * - direction="horizontal": 水平分割线（底部面板），垂直拖拽
 *
 * 分割器本身不占布局空间（width/height: 0），
 * 通过绝对定位的 hit-area 向两侧各扩展 4px 形成可点击区域。
 *
 * 面板悬浮模式下（floatingSide）分割条改为贴悬浮面板内缘的绝对定位
 * （容器须 position:relative），z-index 高于悬浮面板以保住拖拽命中区。
 */
import { computed } from 'vue'

const props = defineProps<{
  direction: 'vertical' | 'horizontal'
  /** 当前面板尺寸（px），传递给拖拽起始事件 */
  currentSize: number
  /** 是否正在拖拽此分割器 */
  active?: boolean
  /** 悬浮定位边（面板悬浮时传）：left=贴左面板内缘 / right=贴右面板内缘 / bottom=贴底部面板上缘 */
  floatingSide?: 'left' | 'right' | 'bottom'
  /** 悬浮定位偏移（px），= 悬浮面板当前尺寸 */
  floatingOffset?: number
}>()

const emit = defineEmits<{
  startResize: [startX: number, startY: number, currentSize: number]
  resetDefault: []
}>()

const floatingStyle = computed(() => {
  if (!props.floatingSide) return {}
  const offset = `${props.floatingOffset ?? 0}px`
  if (props.floatingSide === 'left') return { left: offset }
  if (props.floatingSide === 'right') return { right: offset }
  return { bottom: offset }
})

function onMouseDown(e: MouseEvent) {
  e.preventDefault()
  emit('startResize', e.clientX, e.clientY, props.currentSize)
}

function onDblClick() {
  emit('resetDefault')
}
</script>

<style scoped>
.splitter-handle {
  flex-shrink: 0;
  position: relative;
  z-index: 10;
}

/* 垂直分割线（左/右面板边缘） */
.splitter-vertical {
  width: 0;
  height: 100%;
  cursor: ew-resize;
}

/* 水平分割线（底部面板上边缘） */
.splitter-horizontal {
  height: 0;
  width: 100%;
  cursor: ns-resize;
}

/* 悬浮模式：绝对定位贴悬浮面板内缘，抬到悬浮面板（z-index 30）之上保住命中区 */
.splitter-handle.floating {
  position: absolute;
  z-index: 40;
}

.splitter-vertical.floating {
  top: 0;
  bottom: 0;
}

.splitter-horizontal.floating {
  left: 0;
  right: 0;
}

/* 不可见的抓取区域 */
.splitter-hit-area {
  position: absolute;
}

.splitter-vertical .splitter-hit-area {
  top: 0;
  bottom: 0;
  left: -4px;
  right: -4px;
}

.splitter-horizontal .splitter-hit-area {
  left: 0;
  right: 0;
  top: -4px;
  bottom: -4px;
}

/* 拖拽中高亮指示线 */
.splitter-active .splitter-hit-area {
  background: var(--accent-blue, #3592c4);
}

.splitter-vertical.splitter-active .splitter-hit-area {
  width: 2px;
  left: -1px;
  right: auto;
}

.splitter-horizontal.splitter-active .splitter-hit-area {
  height: 2px;
  top: -1px;
  bottom: auto;
}
</style>
