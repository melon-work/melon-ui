<template>
  <span v-if="git.isRepo.value" class="status-item" :title="tooltip" @click="handleClick">
    {{ label }}
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useGit } from '@/composables/useGit'
import { emitViewAction } from '@/composables/useEventBus'

const git = useGit()

const label = computed(() => `${git.changesCount.value} 个文件已修改`)
const tooltip = computed(() => `工作区更改: ${git.changesCount.value} 个文件`)

function handleClick() {
  emitViewAction({ viewId: 'git', action: 'open' })
}
</script>

<style scoped>
.status-item {
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 3px;
}
.status-item:hover {
  background: var(--bg-light);
  color: var(--text-bright);
}
</style>
