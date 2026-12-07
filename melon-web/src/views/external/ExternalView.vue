<template>
  <div class="external-view">
    <iframe
      v-if="url"
      :src="url"
      class="external-frame"
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
    />
    <div v-else class="external-empty">未指定外部页面 URL</div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  params?: Record<string, any>
}>()

const url = computed(() => props.params?.url || '')
</script>

<style scoped>
.external-view {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
}

.external-frame {
  flex: 1;
  border: none;
  background: var(--bg-dark);
}

.external-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-secondary);
  font-size: 12px;
}
</style>
