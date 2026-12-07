<template>
  <div class="plugin-view">
    <WujiePluginView
      v-if="entryType === 'wujie'"
      :plugin-id="pluginId"
      :url="url"
      :alive="alive"
    />
    <IframePluginView
      v-else-if="entryType === 'iframe'"
      :plugin-id="pluginId"
      :url="url"
    />
    <div v-else class="empty">不支持的插件类型: {{ entryType }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import WujiePluginView from './WujiePluginView.vue'
import IframePluginView from './IframePluginView.vue'

const props = defineProps<{
  params?: Record<string, any>
}>()

const pluginId = computed(() => props.params?.pluginId || '')
const url = computed(() => props.params?.url || '')
const entryType = computed(() => props.params?.type || 'wujie')
const alive = computed(() => props.params?.singleton ?? true)
</script>

<style scoped>
.plugin-view {
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-secondary);
  font-size: 13px;
}
</style>
