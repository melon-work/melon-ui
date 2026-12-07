<template>
  <div class="iframe-plugin-container">
    <iframe
      v-if="url"
      ref="iframeRef"
      :src="url"
      :name="instanceName"
      frameborder="0"
      sandbox="allow-scripts allow-same-origin allow-forms"
    />
    <div v-else class="empty">未配置插件 URL</div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'

const props = defineProps<{
  pluginId: string
  url?: string
}>()

const iframeRef = ref<HTMLIFrameElement | null>(null)
const instanceName = computed(() => `plugin-iframe-${props.pluginId}`)

onMounted(() => {
  // iframe 模式下通信受限，可通过 postMessage 或 URL 参数传递初始配置
  if (iframeRef.value && iframeRef.value.contentWindow) {
    // 可选：通过 postMessage 注入基本配置
  }
})
</script>

<style scoped>
.iframe-plugin-container {
  width: 100%;
  height: 100%;
  overflow: hidden;
}

iframe {
  width: 100%;
  height: 100%;
  border: none;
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
