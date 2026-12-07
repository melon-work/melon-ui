<template>
  <div class="notification-bell" @click.stop="togglePanel">
    <span class="bell-icon" :class="{ 'has-unread': unreadCount > 0 }" title="通知中心">🔔</span>
    <span v-if="unreadCount > 0" class="bell-badge">{{ badgeText }}</span>
  </div>
  <Teleport to="body">
    <div
      v-if="panelOpen"
      class="notification-bell-overlay"
      @click.stop="closePanel"
    >
      <div
        ref="panelRef"
        class="notification-bell-popover"
        :style="popoverStyle"
        @click.stop
      >
        <NotificationCenter />
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue'
import { unreadCount } from '@/composables/useNotifications'
import NotificationCenter from '@/components/NotificationCenter.vue'

const panelOpen = ref(false)
const panelRef = ref<HTMLElement | null>(null)
// 浮层定位：相对铃铛元素动态计算（右下角偏移，避免与状态栏重叠）
const popoverStyle = ref<Record<string, string>>({})

const badgeText = computed(() => (unreadCount.value > 99 ? '99+' : String(unreadCount.value)))

function togglePanel() {
  if (panelOpen.value) {
    closePanel()
  } else {
    openPanel()
  }
}

function openPanel() {
  panelOpen.value = true
  // 计算浮层位置：右下角，距状态栏 4px
  nextTick(() => {
    const bell = document.querySelector('.notification-bell') as HTMLElement | null
    const panelWidth = 380
    const panelMaxHeight = 420
    const margin = 4
    if (bell) {
      const rect = bell.getBoundingClientRect()
      // 默认右对齐铃铛右侧，避免超出视口右边
      let left = rect.right - panelWidth
      if (left < 8) left = 8
      // 顶部紧邻状态栏上方
      const bottom = window.innerHeight - rect.top + margin
      popoverStyle.value = {
        left: `${left}px`,
        bottom: `${bottom}px`,
        maxHeight: `${panelMaxHeight}px`,
      }
    } else {
      // 兜底：右下角 16/32 偏移
      popoverStyle.value = {
        right: '16px',
        bottom: '32px',
        maxHeight: `${panelMaxHeight}px`,
      }
    }
  })
}

function closePanel() {
  panelOpen.value = false
}

// Esc 关闭浮层
function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && panelOpen.value) {
    closePanel()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<style scoped>
.notification-bell {
  display: flex;
  align-items: center;
  cursor: pointer;
  position: relative;
  padding: 2px 6px;
  border-radius: 3px;
}
.notification-bell:hover {
  background: var(--bg-light, rgba(255, 255, 255, 0.08));
  color: var(--text-bright, #ffffff);
}

.bell-icon {
  font-size: 12px;
  color: var(--text-secondary, #808080);
}
.bell-icon.has-unread {
  color: var(--text-bright, #ffffff);
}

.bell-badge {
  position: absolute;
  top: -2px;
  right: 0;
  background: var(--accent-red, #f44747);
  color: #fff;
  font-size: 9px;
  line-height: 1;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 600;
  pointer-events: none;
}

/* 透明遮罩：捕获外部点击关闭浮层，不影响其他区域视觉 */
.notification-bell-overlay {
  position: fixed;
  inset: 0;
  z-index: 2999;
  background: transparent;
}

.notification-bell-popover {
  position: fixed;
  z-index: 3000;
}
</style>
