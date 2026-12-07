<template>
  <Teleport to="body">
    <div
      v-if="menu"
      class="ctx-host-overlay"
      data-testid="context-menu-overlay"
      @click="closeMenu()"
      @contextmenu.prevent
    >
      <div
        ref="menuEl"
        class="ctx-host-menu"
        :style="menuStyle"
        data-testid="context-menu"
        @click.stop
        @contextmenu.stop.prevent
      >
        <template v-for="(row, index) in rows" :key="index">
          <div v-if="row.separator" class="ctx-separator" />
          <div
            v-else
            class="ctx-item"
            :class="{
              disabled: row.item.disabled,
              danger: row.item.danger,
              focused: index === focusIndex,
            }"
            :data-testid="`context-menu-item-${row.item.command ?? row.item.label}`"
            @mouseenter="focusIndex = index"
            @mouseleave="focusIndex = -1"
            @click="select(row.item)"
      >
            <span v-if="row.item.icon" class="ctx-item-icon">{{ row.item.icon }}</span>
            <span v-if="row.item.checked !== undefined" class="ctx-item-check">{{ row.item.checked ? '✓' : '' }}</span>
            <span class="ctx-item-label">{{ row.item.label }}</span>
            <span v-if="row.item.shortcut" class="ctx-item-shortcut">{{ row.item.shortcut }}</span>
          </div>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
// ContextMenuHost —— 统一右键菜单单例浮层（phase15 15B）
//
// 设计依据：未公开的设计文档 §1.5
// 职责：视口钳制（右/下溢出翻转）、Escape/外点/滚动关闭、上下键导航 + Enter 选中、
//       组间分隔线、动态项 onSelect / 声明项 cmd-action 派发。
// App.vue 模板挂载一次（NotificationToast 同级）；z-index 1000（三层浮层约定：
// 菜单 1000 < 模态 2000 < toast 3000——命令 handler 弹确认框时模态必须压菜单）。
// 样式迁移自已删除的 views/project-panel/ContextMenu.vue（CSS 变量 + 深色兜底）。

import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { closeMenu, menuState } from '@/composables/useContextMenuService'
import type { ResolvedMenuItem } from '@/composables/useContextMenuRegistry'
import { emitCmdAction } from '@/composables/useEventBus'

const menuEl = ref<HTMLElement | null>(null)
const focusIndex = ref(-1)
const pos = ref<{ x: number; y: number }>({ x: 0, y: 0 })

const menu = computed(() => menuState.value)

/** 渲染行：group 边界处插入分隔线（首组前不画） */
const rows = computed<(SeparatorRow | ItemRow)[]>(() => {
  if (!menu.value) return []
  const out: (SeparatorRow | ItemRow)[] = []
  let prevGroup: string | null = null
  for (const item of menu.value.items) {
    if (prevGroup !== null && item.group !== prevGroup) {
      out.push({ separator: true })
    }
    out.push({ separator: false, item })
    prevGroup = item.group
  }
  return out
})
interface SeparatorRow {
  separator: true
}
interface ItemRow {
  separator: false
  item: ResolvedMenuItem
}

const menuStyle = computed(() => ({
  left: `${pos.value.x}px`,
  top: `${pos.value.y}px`,
}))

// ── 打开：重置导航态 + nextTick 测量钳制 ──

watch(menu, async (m) => {
  if (!m) return
  focusIndex.value = -1
  pos.value = { x: m.x, y: m.y }
  await nextTick()
  clampToViewport()
})

/** 视口钳制：右溢出左移、下溢出上翻（补齐旧组件未实现的边界检测） */
function clampToViewport(): void {
  const el = menuEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  let { x, y } = pos.value
  if (x + rect.width > vw) x = Math.max(0, vw - rect.width - 4)
  if (y + rect.height > vh) y = Math.max(0, vh - rect.height - 4)
  pos.value = { x, y }
}

// ── 键盘导航（菜单打开期间监听 document） ──

function selectableIndexes(): number[] {
  const idx: number[] = []
  rows.value.forEach((row, i) => {
    if (!row.separator && !row.item.disabled) idx.push(i)
  })
  return idx
}

function moveFocus(delta: 1 | -1): void {
  const idx = selectableIndexes()
  if (idx.length === 0) return
  const cur = idx.indexOf(focusIndex.value)
  let next: number
  if (cur === -1) {
    next = delta === 1 ? idx[0] : idx[idx.length - 1]
  } else {
    const n = (cur + delta + idx.length) % idx.length
    next = idx[n]
  }
  focusIndex.value = next
}

function onKeydown(e: KeyboardEvent): void {
  if (!menu.value) return
  if (e.key === 'Escape') {
    e.stopPropagation()
    closeMenu()
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    moveFocus(1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    moveFocus(-1)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const row = rows.value[focusIndex.value]
    if (row && !row.separator) select(row.item)
  }
}

/** 任何滚动（捕获阶段，含内部滚动容器）关闭菜单 */
function onScrollClose(): void {
  if (menu.value) closeMenu()
}

onMounted(() => {
  document.addEventListener('keydown', onKeydown, true)
  window.addEventListener('scroll', onScrollClose, true)
})
onUnmounted(() => {
  document.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('scroll', onScrollClose, true)
})

// ── 选中执行 ──

function select(item: ResolvedMenuItem): void {
  if (item.disabled) return
  // 先取命中上下文再关菜单（closeMenu 置空 menuState，args 随之失效）
  const args = menu.value?.args ?? {}
  closeMenu()
  if (item.onSelect) {
    item.onSelect() // 动态项：闭包直接执行，不经命令系统
  } else if (item.command) {
    // 声明项：走既有命令链路，args 作为命令参数透传（未公开的设计文档 §3 打开链路）
    emitCmdAction({ cmd: item.command, params: { args } })
  }
}
</script>

<style scoped>
.ctx-host-overlay {
  position: fixed;
  inset: 0;
  z-index: 1000;
}

.ctx-host-menu {
  position: absolute;
  min-width: 200px;
  background: var(--bg-light, #252526);
  border: 1px solid var(--border-color, #3c3c3c);
  border-radius: 4px;
  padding: 4px 0;
  font-size: 12px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
}

.ctx-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 16px;
  cursor: pointer;
  color: var(--text-primary);
}

.ctx-item:hover,
.ctx-item.focused {
  background: var(--accent-orange, #e5a443);
  color: #fff;
}

.ctx-item.disabled {
  color: var(--text-secondary);
  cursor: not-allowed;
}

.ctx-item.disabled:hover,
.ctx-item.disabled.focused {
  background: transparent;
  color: var(--text-secondary);
}

.ctx-item.danger:not(.disabled):hover,
.ctx-item.danger:not(.disabled).focused {
  background: #c0392b;
}

.ctx-item-icon {
  flex-shrink: 0;
}

/* 勾选态（✓）：固定宽度占位（声明了 checked 的项恒有此槽，避免有无 ✓ 时 label 跳动） */
.ctx-item-check {
  flex-shrink: 0;
  width: 16px;
  color: var(--text-bright, var(--text-primary));
}

.ctx-item-label {
  flex: 1;
  white-space: nowrap;
}

.ctx-item-shortcut {
  color: var(--text-secondary);
  font-size: 11px;
  flex-shrink: 0;
}

.ctx-item:hover .ctx-item-shortcut,
.ctx-item.focused .ctx-item-shortcut {
  color: rgba(255, 255, 255, 0.85);
}

.ctx-separator {
  height: 1px;
  background: var(--border-color, #3c3c3c);
  margin: 4px 0;
}
</style>
