<template>
  <div class="notification-center" @click.stop>
    <div class="nc-header">
      <span class="nc-title">通知中心</span>
      <div class="nc-actions">
        <button class="nc-btn" title="全部已读" @click="handleMarkAllRead">全部已读</button>
        <button class="nc-btn" title="清空所有通知" @click="handleClearAll">清空</button>
      </div>
    </div>
    <div class="nc-list">
      <div
        v-for="n of notifications"
        :key="n.id"
        class="nc-item"
        :class="{ unread: !n.read, [`level-${n.level}`]: true }"
        @click="handleMarkRead(n.id)"
      >
        <span class="nc-level-icon">{{ levelIcon(n.level) }}</span>
        <div class="nc-content">
          <div class="nc-item-title">{{ n.title || n.message }}</div>
          <div v-if="n.title" class="nc-item-message">{{ n.message }}</div>
          <div class="nc-item-meta">
            <span class="nc-time">{{ formatTime(n.timestamp) }}</span>
            <span v-if="n.source" class="nc-source">{{ n.source }}</span>
          </div>
        </div>
        <button
          class="nc-item-close"
          title="删除"
          @click.stop="handleRemove(n.id)"
        >
          ×
        </button>
      </div>
      <div v-if="notifications.length === 0" class="nc-empty">暂无通知</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  notifications,
  markAsRead,
  markAllAsRead,
  clearAllNotifications,
  removeNotification,
  type NotificationLevel,
} from '@/composables/useNotifications'

function handleMarkRead(id: string) {
  markAsRead(id)
}

function handleMarkAllRead() {
  markAllAsRead()
}

function handleClearAll() {
  clearAllNotifications()
}

function handleRemove(id: string) {
  removeNotification(id)
}

function levelIcon(level: NotificationLevel): string {
  switch (level) {
    case 'error':
      return '🔴'
    case 'warning':
      return '🟡'
    case 'info':
      return '🔵'
    case 'success':
      return '🟢'
  }
}

function formatTime(ts: number): string {
  const d = new Date(ts)
  return d.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}
</script>

<style scoped>
.notification-center {
  width: 380px;
  max-height: 420px;
  display: flex;
  flex-direction: column;
  background: var(--bg-darkest, #1e1e1e);
  border: 1px solid var(--border-color, #3c3c3c);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
  overflow: hidden;
  color: var(--text-primary, #d4d4d4);
  font-size: 12px;
}

.nc-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-color, #3c3c3c);
  background: var(--bg-dark, #252526);
}

.nc-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-bright, #ffffff);
}

.nc-actions {
  display: flex;
  gap: 6px;
}

.nc-btn {
  padding: 2px 8px;
  border: 1px solid var(--border-color, #3c3c3c);
  background: transparent;
  color: var(--text-secondary, #808080);
  font-size: 11px;
  border-radius: 3px;
  cursor: pointer;
}
.nc-btn:hover {
  background: var(--bg-hover, rgba(255, 255, 255, 0.1));
  color: var(--text-bright, #ffffff);
}

.nc-list {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}

.nc-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 12px;
  cursor: pointer;
  border-bottom: 1px solid var(--border-color, rgba(60, 60, 60, 0.5));
  position: relative;
}
.nc-item:hover {
  background: var(--bg-hover, rgba(255, 255, 255, 0.04));
}
.nc-item.unread {
  background: rgba(79, 193, 255, 0.04);
}
.nc-item.unread .nc-item-title {
  color: var(--text-bright, #ffffff);
  font-weight: 600;
}

.nc-level-icon {
  flex-shrink: 0;
  font-size: 12px;
  line-height: 1.4;
}

.nc-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nc-item-title {
  color: var(--text-primary, #d4d4d4);
  word-break: break-word;
}

.nc-item-message {
  color: var(--text-secondary, #808080);
  font-size: 11px;
  word-break: break-word;
  white-space: pre-wrap;
}

.nc-item-meta {
  display: flex;
  gap: 8px;
  margin-top: 2px;
  font-size: 10px;
  color: var(--text-secondary, #808080);
}

.nc-source {
  padding: 0 4px;
  border: 1px solid var(--border-color, #3c3c3c);
  border-radius: 2px;
}

.nc-item-close {
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-secondary, #808080);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  border-radius: 3px;
  opacity: 0;
  transition: opacity 0.15s ease;
}
.nc-item:hover .nc-item-close {
  opacity: 1;
}
.nc-item-close:hover {
  background: var(--bg-hover, rgba(255, 255, 255, 0.1));
  color: var(--text-bright, #ffffff);
}

.nc-empty {
  padding: 24px;
  text-align: center;
  color: var(--text-secondary, #808080);
  font-size: 12px;
}
</style>
