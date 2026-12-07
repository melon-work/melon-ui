<template>
  <span class="status-item" :title="tooltip">
    {{ label }}
  </span>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { on } from '@/composables/useEventBus'

const label = ref('v0.1.0')
const tooltip = ref('Melon Work 版本')

let unsub: (() => void) | null = null

onMounted(() => {
  unsub = on('app-version-update', (payload: { version?: string }) => {
    if (payload.version !== undefined) {
      label.value = payload.version
      tooltip.value = `版本: ${payload.version}`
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
