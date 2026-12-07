<template>
  <div class="panel-container">
    <div
      v-if="showHeader !== false"
      class="panel-header"
      :style="{ height: 'var(--panel-header-height, 28px)' }"
      @contextmenu.prevent="onHeaderContextMenu"
    >
      <span class="panel-title">{{ title }}</span>
      <div class="panel-actions">
        <button
          v-for="action in headerActions"
          :key="action.id"
          class="panel-action-btn"
          :class="{ active: isActionActive(action), compact: action.compact }"
          :title="action.tooltip"
          @click="handleAction(action)"
        >
          {{ action.icon }}
        </button>
        <button
          v-if="closable"
          class="panel-close-btn"
          title="关闭"
          @click="handleClose"
        >
          ×
        </button>
      </div>
    </div>
    <div class="panel-body">
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, provide, reactive } from 'vue'
import type { PanelAction } from '@/types/config'
import { emitPanelAction } from '@/composables/useEventBus'
import { openMenu } from '@/composables/useContextMenuService'
import { contextKeysState, type ContextKeyValue } from '@/composables/useContextKeys'
import { configContextState } from '@/composables/settings-context'
import { evalWhen } from '@/utils/when'

const props = defineProps<{
  title: string
  showHeader?: boolean
  closable?: boolean
  headerActions?: PanelAction[]
  position: 'left' | 'right' | 'bottomLeft' | 'bottomRight'
  viewId: string
}>()

const emit = defineEmits<{
  close: []
}>()

// toggleable 按钮的本地激活状态（遗留路径；迁移建议见 isActionActive 注释）
const toggleState = reactive<Record<string, boolean>>({})

// checked 表达式求值输入（computed 实时：标题栏常驻，视图上行键变化即时反映高亮）
const evalContext = computed<Record<string, ContextKeyValue>>(() => ({
  ...contextKeysState(),
  ...configContextState(),
}))

/**
 * 按钮激活态判定（优先级）：
 * 1. action.checked 表达式（推荐）：视图持有真实状态 → setContext 上行 →
 *    此处对合并快照求值，状态单源于视图，无本地翻转漂移
 * 2. toggleState 本地翻转（遗留 toggleable 路径）：仅初始 setActionState 同步，
 *    与视图各翻一次保持一致——脆弱约定，新视图一律走 checked 表达式
 */
function isActionActive(action: PanelAction): boolean {
  if (action.checked) return evalWhen(action.checked, evalContext.value)
  return toggleState[action.id] === true
}

function handleAction(action: PanelAction) {
  if (action.toggleable) {
    toggleState[action.id] = !toggleState[action.id]
  }
  emitPanelAction({
    panel: props.position,
    viewId: props.viewId,
    actionId: action.id,
  })
}

function handleClose() {
  emit('close')
}

/**
 * 头部右键 → 统一菜单（phase15 15C）：panel/header/context，
 * args 契约 { viewId, position }（左/右/底共用，position 区分宿主）。
 * 头部菜单不进视图内容区（内容区右键归视图三态语义）。
 */
function onHeaderContextMenu(e: MouseEvent) {
  openMenu({
    x: e.clientX,
    y: e.clientY,
    locationId: 'panel/header/context',
    args: { viewId: props.viewId, position: props.position },
  })
}

// 向子组件提供关闭能力、位置信息和 toggle 按钮状态同步入口。
// setActionState：视图组件持有真实状态时（如 project-panel 的"显示全部文件"
// 偏好来自 localStorage），挂载后调用以同步按钮初始激活态（此后点击翻转
// 由 PanelContainer 本地维护，与视图侧翻转保持一致——两者对同一动作各翻一次）。
provide('panelContext', {
  close: handleClose,
  position: props.position,
  setActionState(actionId: string, active: boolean) {
    toggleState[actionId] = active
  },
})
</script>

<style scoped>
.panel-container {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px;
  background: var(--bg-medium);
  border-bottom: 1px solid var(--border-color);
  font-weight: 600;
  font-size: 11px;
  color: var(--text-bright);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  flex-shrink: 0;
}

.panel-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.panel-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.panel-action-btn,
.panel-close-btn {
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  cursor: pointer;
  color: var(--text-secondary);
  font-size: 11px;
  background: transparent;
  border: none;
  padding: 0;
  font-family: inherit;
}

.panel-action-btn:hover,
.panel-close-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.panel-action-btn.active {
  background: var(--accent-orange);
  color: var(--text-bright);
}

/* 紧凑文字按钮（icon 为多字文本）：突破图标方钮 20px 固定宽，防标题栏溢出 */
.panel-action-btn.compact {
  width: auto;
  min-width: 20px;
  padding: 0 6px;
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0;
}

.panel-body {
  flex: 1;
  overflow: hidden;
  min-height: 0;
}
</style>
