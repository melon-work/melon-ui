<template>
  <span class="status-item" :title="tooltip">
    {{ label }}
  </span>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { on } from '@/composables/useEventBus'

const label = ref('LF')
const tooltip = ref('换行符格式')

let unsub: (() => void) | null = null

onMounted(() => {
  unsub = on('eol-format-update', (payload: { eol?: string }) => {
    if (payload.eol !== undefined) label.value = payload.eol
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
