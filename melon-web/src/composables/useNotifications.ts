// 通知系统 composable —— 模块级单例
//
// 设计依据：未公开的设计文档 §4.1
//
// 范式参照 useEventBus / useCommandRegistry 的模块级单例模式：
// - 通知队列（ref<NotificationItem[]>）模块级共享，所有组件订阅同一份状态
// - 100 条 FIFO 上限，超出最旧挤掉
// - 去重限流：同 key（level+title+source）1000ms 内合并为单条并追加计数
// - 纯内存会话内，刷新清空（不做 localStorage 持久化）

import { ref, computed } from 'vue'
import { rpcClient } from '@/api/client'

export type NotificationLevel = 'error' | 'warning' | 'info' | 'success'

export interface NotificationAction {
  label: string
  type: 'dismiss' | 'view' | 'custom'
  viewId?: string
  cmd?: string
}

export interface NotificationItem {
  id: string
  level: NotificationLevel
  title?: string
  message: string
  source?: string
  actions?: NotificationAction[]
  timestamp: number
  read: boolean
  autoDismissMs?: number // 0 = 不自动消失；undefined = 按 level 默认
}

// ── 模块级单例状态 ──

export const notifications = ref<NotificationItem[]>([])
const MAX_NOTIFICATIONS = 100
const MAX_TOASTS = 5

// 去重限流：key（level|title|source）→ { count, firstAt, notifId }
const recentKeys = new Map<string, { count: number; firstAt: number; notifId: string }>()
const DEDUP_WINDOW_MS = 1000

let nextId = 0

// ── 内部工具 ──

function getDefaultDismissMs(level: NotificationLevel): number {
  switch (level) {
    case 'error':
      return 0 // 不自动消失
    case 'warning':
      return 5000
    case 'info':
      return 4000
    case 'success':
      return 3000
  }
}

// ── 公共 API ──

/**
 * 推送一条通知。返回通知 id（去重合并时返回被合并的那条 id）。
 */
export function pushNotification(
  level: NotificationLevel,
  message: string,
  options?: {
    title?: string
    source?: string
    actions?: NotificationAction[]
    autoDismissMs?: number
  },
): string {
  const now = Date.now()

  // 去重限流：同 key 在 DEDUP_WINDOW_MS 内合并
  const key = `${level}|${options?.title || ''}|${options?.source || ''}`
  const recent = recentKeys.get(key)
  if (recent && now - recent.firstAt < DEDUP_WINDOW_MS) {
    recent.count++
    // 更新已有通知的 message（追加计数提示）
    const existing = notifications.value.find((n) => n.id === recent.notifId)
    if (existing) {
      existing.message = `${message}（${recent.count} 次）`
    }
    return recent.notifId
  }

  const id = `notif-${nextId++}`
  const notif: NotificationItem = {
    id,
    level,
    title: options?.title,
    message,
    source: options?.source,
    actions: options?.actions,
    timestamp: now,
    read: false,
    autoDismissMs:
      options?.autoDismissMs !== undefined
        ? options.autoDismissMs
        : getDefaultDismissMs(level),
  }

  recentKeys.set(key, { count: 1, firstAt: now, notifId: id })

  // 最新的在前（unshift），FIFO 限制：尾部超出截断
  notifications.value.unshift(notif)
  if (notifications.value.length > MAX_NOTIFICATIONS) {
    notifications.value = notifications.value.slice(0, MAX_NOTIFICATIONS)
  }

  return id
}

/**
 * 关闭/已读单条通知（标记为 read=true，从 toast 队列移除）。
 */
export function dismissNotification(id: string): void {
  const notif = notifications.value.find((n) => n.id === id)
  if (notif) notif.read = true
}

/**
 * 标记单条通知已读。
 */
export function markAsRead(id: string): void {
  const notif = notifications.value.find((n) => n.id === id)
  if (notif) notif.read = true
}

/**
 * 全部标记已读。
 */
export function markAllAsRead(): void {
  for (const n of notifications.value) {
    n.read = true
  }
}

/**
 * 移除单条通知（从历史列表删除）。
 */
export function removeNotification(id: string): void {
  const idx = notifications.value.findIndex((n) => n.id === id)
  if (idx >= 0) {
    notifications.value.splice(idx, 1)
  }
}

/**
 * 清空所有通知。
 */
export function clearAllNotifications(): void {
  notifications.value = []
}

/**
 * 未读数量（响应式 computed）。
 */
export const unreadCount = computed(() => notifications.value.filter((n) => !n.read).length)

/**
 * 通知列表（响应式 ref，按时间倒序，最新的在前）。
 */
export function getNotifications() {
  return notifications.value
}

/**
 * Toast 展示用通知（最多 5 条，未读优先）。
 * 设计依据：§4.1 MAX_TOASTS=5。
 */
export const toastQueue = computed(() =>
  notifications.value.filter((n) => !n.read).slice(0, MAX_TOASTS),
)

// ── 后端通知订阅（设计依据：§4.7） ──
//
// 订阅后端 notification/show 推送：参数 schema 与 pushNotification 对齐，
// 字段缺失时按 undefined 处理（autoDismissMs 走 level 默认值）。
// 模块级订阅，import 本模块即生效（与 useKeybindings 订阅 config/changed 同模式）。
rpcClient.onNotification('notification/show', (params: any) => {
  if (!params || typeof params.message !== 'string') return
  const level = (['error', 'warning', 'info', 'success'].includes(params.level)
    ? params.level
    : 'info') as NotificationLevel
  pushNotification(level, params.message, {
    title: params.title,
    source: params.source,
    actions: params.actions,
    autoDismissMs: params.durationMs,
  })
})

// 组合式入口（与 useEventBus 等命名风格一致，便于组件按需 import 单个 API）
export function useNotifications() {
  return {
    notifications,
    unreadCount,
    toastQueue,
    pushNotification,
    dismissNotification,
    markAsRead,
    markAllAsRead,
    removeNotification,
    clearAllNotifications,
  }
}
