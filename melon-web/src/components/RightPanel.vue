<template>
  <div
    class="right-panel"
    :class="{ collapsed: !viewId, resizing: resizing, floating: floating }"
    :style="!viewId ? {} : { width: width + 'px' }"
  >
    <PanelContainer
      v-if="viewDef"
      :title="params?.title || viewDef.title"
      :showHeader="viewDef.showHeader"
      :closable="viewDef.closable"
      :headerActions="viewDef.headerActions"
      position="right"
      :viewId="viewId!"
      @close="handleClose"
    >
      <ViewErrorBoundary :key="viewId!" :label="viewDef.title">
        <component :is="viewDef.component" :params="params" />
      </ViewErrorBoundary>
    </PanelContainer>
    <div v-else class="empty">选择一项以查看</div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { viewRegistry } from '@/views/ViewRegistry'
import PanelContainer from './PanelContainer.vue'
import ViewErrorBoundary from './ViewErrorBoundary.vue'

const props = defineProps<{
  viewId: string | null
  params?: Record<string, any>
  width: number
  /** 悬浮显示模式：退出 flex 流，绝对定位覆盖在 MainArea 右侧（容器须 position:relative） */
  floating?: boolean
  resizing?: boolean
}>()

const emit = defineEmits<{
  close: []
}>()

const viewDef = computed(() =>
  props.viewId ? viewRegistry.get(props.viewId) : null
)

function handleClose() {
  emit('close')
}
</script>

<style scoped>
.right-panel {
  background: var(--bg-dark);
  border-left: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  overflow: hidden;
  transition: width 0.2s ease;
}

.right-panel.resizing {
  transition: none !important;
}

.right-panel.collapsed {
  width: 0;
  border-left: none;
}

/* 悬浮模式：绝对定位贴右，阴影投向主区域侧以区分层次 */
.right-panel.floating {
  position: absolute;
  top: 0;
  bottom: 0;
  right: 0;
  z-index: 30;
  box-shadow: -4px 0 12px rgba(0, 0, 0, 0.35);
}

.right-panel.collapsed .empty { display: none; }

.empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-secondary);
  font-size: 12px;
}
</style>
