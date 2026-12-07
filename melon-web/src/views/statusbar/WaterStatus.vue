<template>
  <span v-if="generatingCount || pendingCount" class="water-status" :title="tooltip" @click="onClick">
    <span v-if="generatingCount" class="ws-gen">🌊 {{ generatingCount }}</span>
    <span v-if="pendingCount" class="ws-pending">⚠ 等待审批 ({{ pendingCount }})</span>
  </span>
</template>

<script setup lang="ts">
// StatusBar water 段：生成中/待审批 状态提升（审批不依赖聊天 tab 在前台）
// 点击：聚焦第一个待审批会话的 chat tab；无待审批则打开会话列表侧栏。
import { computed } from 'vue'
import { useWater } from '@/composables/useWater'
import { emitViewAction } from '@/composables/useEventBus'

const water = useWater()
water.ensureSubscribed()

const generatingCount = computed(() =>
  water.sessions.value.filter((s) => water.generatingOf(s.sessionId)).length)
const pendingCount = computed(() => water.pendingApprovals.value.length)

const tooltip = computed(() => {
  const parts: string[] = []
  if (generatingCount.value) parts.push(`生成中: ${generatingCount.value}`)
  if (pendingCount.value) parts.push(`等待审批: ${pendingCount.value}（点击定位）`)
  return parts.join(' · ')
})

function onClick() {
  const first = water.pendingApprovals.value[0]
  if (first) {
    water.openSessionTab(first.sessionId)
  } else {
    emitViewAction({ viewId: 'water-sessions', action: 'open' })
  }
}
</script>

<style scoped>
.water-status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 3px;
}
.water-status:hover {
  background: var(--bg-light);
  color: var(--text-bright);
}
.ws-gen {
  color: var(--accent-blue);
}
.ws-pending {
  color: var(--accent-orange);
  animation: ws-blink 1.2s step-end infinite;
}
@keyframes ws-blink {
  50% { opacity: 0.35; }
}
</style>
