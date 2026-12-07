<template>
  <span class="status-item connection-status" :class="statusClass" :title="tooltip">
    <span class="conn-dot"></span>
    {{ label }}
  </span>
</template>

<script setup lang="ts">
// 状态栏连接状态指示：直接消费 api/client 的响应式 authState
// （与 LoginView 状态行同源；状态栏仅在已认证 IDE 布局内渲染）
import { computed } from 'vue'
import { authState } from '@/api/client'

const label = computed(() => {
  if (authState.isConnecting) return '重连中'
  if (authState.isConnected) return '已连接'
  return '已断开'
})

const statusClass = computed(() => {
  if (authState.isConnecting) return 'conn-warn'
  if (authState.isConnected) return 'conn-ok'
  return 'conn-off'
})

const tooltip = computed(() => {
  if (authState.isConnecting) return '与后端的连接已断开，正在尝试重连'
  if (authState.isConnected) return '与后端服务连接正常'
  return '与后端服务的连接已断开，等待自动重连'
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

.conn-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-secondary, #808080);
}

.conn-ok .conn-dot { background: var(--accent-green, #499c54); }
.conn-warn .conn-dot {
  background: var(--accent-orange, #c97a2e);
  animation: conn-pulse 1.2s infinite;
}
.conn-off .conn-dot { background: var(--accent-red, #bc3f3c); }
.conn-off { color: var(--accent-red, #bc3f3c); }

@keyframes conn-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}
</style>
