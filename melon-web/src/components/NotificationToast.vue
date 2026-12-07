<template>
  <Teleport to="body">
    <TransitionGroup name="toast" tag="div" class="notification-toast-container">
      <div
        v-for="t in toasts"
        :key="t.notif.id"
        class="notification-toast"
        :class="`toast-${t.notif.level}`"
        @mouseenter="onHoverStart(t.notif.id)"
        @mouseleave="onHoverEnd(t.notif.id)"
      >
        <span class="toast-icon">{{ iconFor(t.notif.level) }}</span>
        <div class="toast-content">
          <span v-if="t.notif.source" class="toast-source">{{ t.notif.source }}</span>
          <span v-if="t.notif.title" class="toast-title">{{ t.notif.title }}</span>
          <span class="toast-message">{{ t.notif.message }}</span>
          <div v-if="t.notif.actions && t.notif.actions.length > 0" class="toast-actions">
            <button
              v-for="(a, i) in t.notif.actions"
              :key="i"
              class="toast-action-btn"
              @click="onAction(t.notif, a)"
            >
              {{ a.label }}
            </button>
          </div>
        </div>
        <button class="toast-close" title="关闭" @click="dismiss(t.notif.id)">×</button>
      </div>
    </TransitionGroup>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue'
import {
  toastQueue,
  dismissNotification,
  type NotificationItem,
  type NotificationAction,
  type NotificationLevel,
} from '@/composables/useNotifications'
import { emitViewAction } from '@/composables/useEventBus'

// Toast 展示用状态：管理自动消失定时器，独立于 useNotifications 队列
interface ToastItem {
  notif: NotificationItem
  timer: ReturnType<typeof setTimeout> | null
  remainingMs: number // 剩余自动消失时长（hover 暂停时记录）
  lastStartAt: number // 最近一次开始计时的时间戳
}

const toasts = ref<ToastItem[]>([])

// 订阅 useNotifications.toastQueue 变化，同步到本地 Toast 列表
// （用 watch 替代设计文档的 setInterval 轮询，更优雅且无延迟）
const stopWatch = watch(
  toastQueue,
  (queue) => {
    // 移除已不在队列的 toast（被 dismiss / remove / clear）
    const queueIds = new Set(queue.map((n) => n.id))
    const removed = toasts.value.filter((t) => !queueIds.has(t.notif.id))
    for (const r of removed) {
      if (r.timer) clearTimeout(r.timer)
    }
    toasts.value = toasts.value.filter((t) => queueIds.has(t.notif.id))

    // 添加新增的 toast
    for (const notif of queue) {
      if (toasts.value.some((t) => t.notif.id === notif.id)) continue
      const remainingMs = notif.autoDismissMs ?? 0
      const timer =
        remainingMs > 0 ? setTimeout(() => dismiss(notif.id), remainingMs) : null
      toasts.value.push({
        notif,
        timer,
        remainingMs,
        lastStartAt: Date.now(),
      })
    }
  },
  { immediate: true, deep: true },
)

// ── hover 暂停/恢复 ──

function onHoverStart(id: string) {
  const item = toasts.value.find((t) => t.notif.id === id)
  if (!item || !item.timer) return
  // 记录剩余时长，清除定时器
  const elapsed = Date.now() - item.lastStartAt
  item.remainingMs = Math.max(item.remainingMs - elapsed, 0)
  clearTimeout(item.timer)
  item.timer = null
}

function onHoverEnd(id: string) {
  const item = toasts.value.find((t) => t.notif.id === id)
  if (!item) return
  // 仅在还有剩余时长且未读时恢复计时
  if (item.remainingMs > 0) {
    item.lastStartAt = Date.now()
    item.timer = setTimeout(() => dismiss(id), item.remainingMs)
  }
}

function dismiss(id: string) {
  const idx = toasts.value.findIndex((t) => t.notif.id === id)
  if (idx >= 0) {
    const item = toasts.value[idx]
    if (item.timer) clearTimeout(item.timer)
    toasts.value.splice(idx, 1)
  }
  // 同步到 useNotifications 队列（标记 read=true，从 toastQueue 移除）
  dismissNotification(id)
}

/**
 * 处理通知操作按钮点击。
 * - type=view：emitViewAction 打开指定 viewId
 * - type=dismiss：执行后关闭 toast
 * - type=custom：暂不实现（保留扩展位）
 */
function onAction(notif: NotificationItem, action: NotificationAction) {
  if (action.type === 'view' && action.viewId) {
    emitViewAction({ viewId: action.viewId, action: 'open' })
  }
  // dismiss 与 custom 都关闭 toast（与 VSCode 行为一致）
  dismiss(notif.id)
}

function iconFor(level: NotificationLevel): string {
  switch (level) {
    case 'error':
      return '✕'
    case 'warning':
      return '⚠'
    case 'info':
      return 'ℹ'
    case 'success':
      return '✓'
  }
}

onUnmounted(() => {
  stopWatch()
  for (const t of toasts.value) {
    if (t.timer) clearTimeout(t.timer)
  }
  toasts.value = []
})
</script>

<style scoped>
/* 复用 LspMessageToast.vue 的样式基线，扩展为 4 级 level 类名 */
.notification-toast-container {
  position: fixed;
  right: 16px;
  bottom: 32px; /* StatusBar 上方 32px */
  display: flex;
  flex-direction: column-reverse;
  gap: 8px;
  z-index: 3000;
  pointer-events: none;
  max-width: 380px;
}

.notification-toast {
  pointer-events: auto;
  min-width: 240px;
  max-width: 380px;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 14px;
  border-radius: 6px;
  border-left: 3px solid;
  background: var(--bg-darkest, #1e1e1e);
  color: var(--text-primary, #d4d4d4);
  font-size: 12px;
  line-height: 1.5;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
  cursor: default;
}

/* 四级样式 */
.toast-error {
  border-left-color: var(--accent-red, #f44747);
  background: rgba(244, 71, 71, 0.08);
}
.toast-warning {
  border-left-color: var(--accent-yellow, #d7ba7d);
  background: rgba(215, 186, 125, 0.08);
}
.toast-info {
  border-left-color: var(--accent-blue, #4fc1ff);
  background: rgba(79, 193, 255, 0.08);
}
.toast-success {
  border-left-color: var(--accent-green, #6db33f);
  background: rgba(109, 179, 63, 0.08);
}

.toast-icon {
  flex-shrink: 0;
  font-size: 14px;
  line-height: 1.4;
}
.toast-error .toast-icon {
  color: var(--accent-red, #f44747);
}
.toast-warning .toast-icon {
  color: var(--accent-yellow, #d7ba7d);
}
.toast-info .toast-icon {
  color: var(--accent-blue, #4fc1ff);
}
.toast-success .toast-icon {
  color: var(--accent-green, #6db33f);
}

.toast-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  word-break: break-word;
  white-space: pre-wrap;
  user-select: text;
}

.toast-title {
  font-weight: 600;
  color: var(--text-bright, #ffffff);
}

/* 来源徽标（与 NotificationCenter .nc-source 同风格）：显示消息出自哪个插件/server */
.toast-source {
  align-self: flex-start;
  padding: 0 4px;
  border: 1px solid var(--border-color, #3c3c3c);
  border-radius: 2px;
  font-size: 11px;
  line-height: 16px;
  color: var(--text-dim, #9099a6);
  margin-bottom: 2px;
}

.toast-message {
  flex: 1;
}

.toast-actions {
  display: flex;
  gap: 6px;
  margin-top: 6px;
}

.toast-action-btn {
  padding: 2px 8px;
  border: 1px solid var(--border-color, #3c3c3c);
  background: var(--bg-dark, #252526);
  color: var(--text-primary, #d4d4d4);
  font-size: 11px;
  border-radius: 3px;
  cursor: pointer;
}
.toast-action-btn:hover {
  background: var(--bg-hover, rgba(255, 255, 255, 0.1));
  color: var(--text-bright, #ffffff);
}

.toast-close {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-secondary, #808080);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  border-radius: 3px;
}
.toast-close:hover {
  background: var(--bg-hover, rgba(255, 255, 255, 0.1));
  color: var(--text-bright, #ffffff);
}

/* TransitionGroup 动画（与 LspMessageToast 一致） */
.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateX(20px);
}
.toast-move {
  transition: transform 0.2s ease;
}
</style>
