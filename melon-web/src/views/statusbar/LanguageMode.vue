<template>
  <span class="status-item" :title="tooltip">
    {{ label }}
  </span>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { on } from '@/composables/useEventBus'

const label = ref('Plain Text')
const tooltip = ref('当前文件语言')

let unsub: (() => void) | null = null

onMounted(() => {
  unsub = on('language-mode-update', (payload: { language?: string }) => {
    if (payload.language !== undefined) {
      label.value = payload.language
      tooltip.value = `语言模式: ${payload.language}`
    }
  })
})

onUnmounted(() => {
  if (unsub) unsub()
})
</script>

<style scoped>
.status-item {
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: default;
  padding: 2px 6px;
  border-radius: 3px;
}
.status-item:hover {
  background: var(--bg-light);
  color: var(--text-bright);
}
</style>
