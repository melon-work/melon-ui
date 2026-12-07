<template>
  <span class="status-item" :title="tooltip">
    {{ label }}
  </span>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { on } from '@/composables/useEventBus'

const label = ref('Ln 1, Col 1')
const tooltip = ref('光标位置')

let unsub: (() => void) | null = null

onMounted(() => {
  unsub = on('cursor-position-update', (payload: { line?: number; column?: number }) => {
    const line = payload.line ?? 1
    const column = payload.column ?? 1
    label.value = `Ln ${line}, Col ${column}`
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
