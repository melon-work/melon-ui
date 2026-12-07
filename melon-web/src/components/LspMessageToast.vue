<template>
  <Teleport to="body">
    <TransitionGroup name="toast" tag="div" class="lsp-toast-container">
      <div
        v-for="t in toasts"
        :key="t.id"
        class="lsp-toast"
        :class="`toast-${typeClass(t.type)}`"
      >
        <span class="toast-icon">{{ iconFor(t.type) }}</span>
        <span class="toast-message">{{ t.message }}</span>
        <button class="toast-close" title="关闭" @click="dismiss(t.id)">×</button>
      </div>
    </TransitionGroup>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { on } from '@/composables/useEventBus'

// LSP MessageType：1=Error, 2=Warning, 3=Info, 4=Log
type LspMessageType = 1 | 2 | 3 | 4

interface ToastItem {
  id: number
  type: LspMessageType
  message: string
  timer: ReturnType<typeof setTimeout> | null
}

const toasts = ref<ToastItem[]>([])
let nextId = 1

/** 自动消失时长（毫秒） */
const AUTO_DISMISS_MS = 5000

function typeClass(type: LspMessageType): string {
  switch (type) {
    case 1:
      return 'error'
    case 2:
      return 'warning'
    case 3:
      return 'info'
    case 4:
    default:
      return 'log'
  }
}

function iconFor(type: LspMessageType): string {
  switch (type) {
    case 1:
      return '✕'
    case 2:
      return '⚠'
    case 3:
      return 'ℹ'
    case 4:
    default:
      return '•'
  }
}

function dismiss(id: number) {
  const idx = toasts.value.findIndex((t) => t.id === id)
  if (idx < 0) return
  const item = toasts.value[idx]
  if (item.timer) clearTimeout(item.timer)
  toasts.value.splice(idx, 1)
}

function push(type: LspMessageType, message: string) {
  const id = nextId++
  const timer = setTimeout(() => dismiss(id), AUTO_DISMISS_MS)
  toasts.value.push({ id, type, message, timer })
}

let unsubShowMessage: (() => void) | null = null

onMounted(() => {
  // 订阅 window/showMessage 广播
  unsubShowMessage = on(
    'lsp-show-message',
    (payload: { type: LspMessageType; message: string }) => {
      push(payload.type, payload.message)
    },
  )
})

onUnmounted(() => {
  if (unsubShowMessage) unsubShowMessage()
  // 清理所有定时器
  for (const t of toasts.value) {
    if (t.timer) clearTimeout(t.timer)
  }
  toasts.value = []
})
</script>

<style scoped>
.lsp-toast-container {
  position: fixed;
  right: 16px;
  bottom: 32px;
  display: flex;
  flex-direction: column-reverse;
  gap: 8px;
  z-index: 3000;
  pointer-events: none;
}

.lsp-toast {
  pointer-events: auto;
  min-width: 240px;
  max-width: 420px;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 4px;
  border-left: 3px solid;
  background: var(--bg-darkest, #1e1e1e);
  color: var(--text-primary, #d4d4d4);
  font-size: 12px;
  line-height: 1.5;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
  cursor: default;
}

.lsp-toast.toast-error {
  border-left-color: var(--accent-red, #f44747);
  background: rgba(244, 71, 71, 0.08);
}

.lsp-toast.toast-warning {
  border-left-color: var(--accent-yellow, #d7ba7d);
  background: rgba(215, 186, 125, 0.08);
}

.lsp-toast.toast-info {
  border-left-color: var(--accent-blue, #4fc1ff);
  background: rgba(79, 193, 255, 0.08);
}

.lsp-toast.toast-log {
  border-left-color: var(--text-secondary, #808080);
  background: rgba(128, 128, 128, 0.08);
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
.toast-log .toast-icon {
  color: var(--text-secondary, #808080);
}

.toast-message {
  flex: 1;
  word-break: break-word;
  white-space: pre-wrap;
  user-select: text;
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

/* TransitionGroup 动画 */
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
