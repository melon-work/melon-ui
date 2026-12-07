<template>
  <div class="main-view">
    <template v-for="viewId in mainViewIds" :key="viewId">
      <ViewErrorBoundary v-show="activeViewId === viewId" :label="viewId">
        <component
          :is="viewRegistry.get(viewId)?.component"
          :data="getViewData(viewId)"
        />
      </ViewErrorBoundary>
    </template>
    <div v-if="!activeViewId" class="empty">没有打开的文档</div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { viewRegistry, viewRegistryVersion } from '@/views/ViewRegistry'
import { modelManager } from '@/composables/useModelManager'
import ViewErrorBoundary from './ViewErrorBoundary.vue'

// viewRegistry 是普通 Map（自身变更不触发响应）——依赖 viewRegistryVersion，
// 使插件 ui.views 动态贡献的 main 视图（如 water agent/skill 详情页）注册后
// 即时进入本渲染列表，而非等待下一次无关重渲染顺带刷新
const mainViewIds = computed(() => {
  void viewRegistryVersion.value
  return [...viewRegistry.values()]
    .filter(v => v.defaultTarget === 'main')
    .map(v => v.id)
})

const activeViewId = computed(() => modelManager.activeViewId.value)

function getViewData(viewId: string): Record<string, any> | null {
  return modelManager.getViewData(viewId)
}
</script>

<style scoped>
.main-view {
  flex: 1;
  display: flex;
  overflow: hidden;
  position: relative;
}

.empty {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  color: var(--text-secondary);
  font-size: 13px;
}
</style>
