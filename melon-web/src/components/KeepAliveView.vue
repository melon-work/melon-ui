<template>
  <PanelContainer
    :title="def.title"
    :showHeader="def.showHeader"
    :closable="def.closable"
    :headerActions="def.headerActions"
    :position="position"
    :viewId="def.id"
    @close="emit('close')"
  >
    <ViewErrorBoundary :key="def.id" :label="def.title">
      <component :is="def.component" :params="params" />
    </ViewErrorBoundary>
  </PanelContainer>
</template>

<script setup lang="ts">
// keepAlive 视图的缓存单元：作为 BottomPanel KeepAlive 的直接子组件，:key=viewId。
// 内容必须全部来自 props 而非宿主 slot——失活缓存的实例若经宿主 slot 渲染，
// 宿主切视图后 slot 闭包里的 leftViewDef 已指向新视图，会把缓存子树重渲染成
// 别的视图（实例污染、缓存失效）；props 在失活期间保持缓存时的值，不受影响。
import type { ViewDefinition } from '@/views/ViewRegistry'
import PanelContainer from './PanelContainer.vue'
import ViewErrorBoundary from './ViewErrorBoundary.vue'

defineProps<{
  def: ViewDefinition
  params?: Record<string, any>
  position: 'bottomLeft' | 'bottomRight'
}>()

const emit = defineEmits<{
  close: []
}>()
</script>
