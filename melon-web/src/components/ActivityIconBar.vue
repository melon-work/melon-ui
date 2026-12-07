<template>
  <div ref="barEl" class="icon-bar" :class="sideClass" @contextmenu.prevent="onBarContextMenu">
    <div class="icon-bar-top">
      <div
        v-for="item in visibleTopItems"
        :key="item.key"
        class="icon-btn"
        :class="{ active: item.isActive, disabled: item.disabled }"
        :title="item.title"
        @click="item.onClick"
        @contextmenu.prevent.stop="onItemContextMenu($event, item)"
      >
        {{ item.icon }}
      </div>
      <div
        v-if="topHiddenItems.length"
        class="icon-btn overflow-btn"
        :class="{ active: topOverflowActive }"
        :title="`更多视图（已收起 ${topHiddenItems.length} 项）`"
        data-testid="icon-bar-overflow-top"
        @click="openOverflowMenu($event, 'top')"
        @contextmenu.prevent.stop
      >
        ⋯
      </div>
    </div>
    <div class="icon-bar-separator"></div>
    <div class="icon-bar-bottom">
      <div
        v-if="bottomHiddenItems.length"
        class="icon-btn overflow-btn"
        :class="{ active: bottomOverflowActive }"
        :title="`更多视图（已收起 ${bottomHiddenItems.length} 项）`"
        data-testid="icon-bar-overflow-bottom"
        @click="openOverflowMenu($event, 'bottom')"
        @contextmenu.prevent.stop
      >
        ⋯
      </div>
      <div
        v-for="item in visibleBottomItems"
        :key="item.key"
        class="icon-btn"
        :class="{ active: item.isActive, disabled: item.disabled }"
        :title="item.title"
        @click="item.onClick"
        @contextmenu.prevent.stop="onItemContextMenu($event, item)"
      >
        {{ item.icon }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// ActivityIconBar —— 左/右图标栏共享组件（合并自 LeftIconBar/RightIconBar 镜像副本）
//
// 职责：
// - 三路图标合并渲染（静态 JSON + 外部插件贡献 IconBarRegistry + 内部插件 slots）
// - 溢出处理（VSCode Activity Bar 语义）：上下两组放不下时收进各自 ⋯ 菜单，
//   下组（Bottom Panel 工具项）优先保全；激活态透传到 ⋯；菜单复用 ContextMenuHost 浮层
// - side 仅决定：根类名/边框/指示条方向、目标面板区、右键菜单 locationId
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { viewRegistry } from '@/views/ViewRegistry'
import { emitViewAction, emitCmdAction } from '@/composables/useEventBus'
import { usePluginManager } from '@/composables/usePluginManager'
import { mergedLeftBar, mergedRightBar, type MergedIconBarItem } from '@/composables/useIconBarRegistry'
import { parseViewAction, resolveIconBarClick } from '@/utils/viewAction'
import { pushNotification } from '@/composables/useNotifications'
import { openMenu } from '@/composables/useContextMenuService'
import type { DynamicMenuItem } from '@/composables/useContextMenuRegistry'
import type { ViewTarget } from '@/types/config'
import { partitionIconBarOverflow } from '@/utils/iconBarOverflow'

type PanelTarget = 'left' | 'right' | 'bottom-left' | 'bottom-right'
type BarSlotId = 'left-bar' | 'right-bar' | 'bottom-left-bar' | 'bottom-right-bar'

const props = defineProps<{
  side: 'left' | 'right'
  activeViews: {
    left: string | null
    right: string | null
    bottomLeft: string | null
    bottomRight: string | null
  }
  /** 各面板区当前展示的插件面板 pluginId（wujie-plugin 视图），用于插件图标激活态高亮 */
  activePluginIds?: {
    left: string | null
    right: string | null
    bottomLeft: string | null
    bottomRight: string | null
  }
}>()

const { getPluginsForBar, activatePlugin, pluginViewsDisabled, getPluginById } = usePluginManager()

interface BarItem {
  key: string
  /** 稳定条目 id（右键 args 契约/偏好键）；内部 slots 路径用 pluginId */
  id: string
  icon: string
  title: string
  isActive: boolean
  disabled?: boolean
  onClick: () => void
}

// ── side 派生配置 ──

const isLeft = computed(() => props.side === 'left')
const sideClass = computed(() => (isLeft.value ? 'left-icon-bar' : 'right-icon-bar'))
const mergedBar = computed(() => (isLeft.value ? mergedLeftBar.value : mergedRightBar.value))
const topBarId = computed<BarSlotId>(() => (isLeft.value ? 'left-bar' : 'right-bar'))
const bottomBarId = computed<BarSlotId>(() => (isLeft.value ? 'bottom-left-bar' : 'bottom-right-bar'))
const topTarget = computed<PanelTarget>(() => (isLeft.value ? 'left' : 'right'))
const bottomTarget = computed<PanelTarget>(() => (isLeft.value ? 'bottom-left' : 'bottom-right'))
const ownTargets = computed<readonly ViewTarget[]>(() =>
  isLeft.value ? ['left', 'bottom-left'] : ['right', 'bottom-right'],
)

function pluginKeyFor(target: PanelTarget): 'left' | 'right' | 'bottomLeft' | 'bottomRight' {
  if (target === 'bottom-left') return 'bottomLeft'
  if (target === 'bottom-right') return 'bottomRight'
  return target
}

/** 图标右键 → 统一菜单：宿主动作项（隐藏/移侧/移组，provider 按 targetId 供给）+
 * 插件贡献项（ui.contextMenus，when 可用 menuTargetId/menuTargetSide 按目标过滤）。
 * args 契约 { targetId, side } */
function onItemContextMenu(e: MouseEvent, item: BarItem) {
  openMenu({
    x: e.clientX,
    y: e.clientY,
    locationId: `activitybar/${props.side}/item/context`,
    args: { targetId: item.id, side: props.side },
  })
}

/**
 * 栏空白右键 → 该 bar 的配置菜单（2026-11-05 定调）：上下区共用同一 location，
 * 菜单内容 = 全集勾选列表（provider 供给，本组件零菜单代码），✓ = 该侧显示中。
 * icon/溢出钮的 contextmenu 已 .stop，不会冒泡到容器重复开菜单。
 */
function onBarContextMenu(e: MouseEvent) {
  openMenu({
    x: e.clientX,
    y: e.clientY,
    locationId: `activitybar/${props.side}/container/context`,
  })
}

function isViewActive(viewId: string, target?: string): boolean {
  const def = viewRegistry.get(viewId)
  if (!def) return false
  const t = target || def.defaultTarget
  if (t === 'left') return props.activeViews.left === viewId
  if (t === 'right') return props.activeViews.right === viewId
  if (t === 'bottom-left') return props.activeViews.bottomLeft === viewId
  if (t === 'bottom-right') return props.activeViews.bottomRight === viewId
  return false
}

/**
 * 统一条目点击（静态 + 外部插件贡献，插件贡献点 v2）：
 * - view: → viewRegistry 有定义走常规面板语义；否则查 wujie 插件清单（hosted/url 视图）activatePlugin
 * - cmd: → 命令系统（插件命令已拼全 id）
 */
function handleItemClick(item: MergedIconBarItem, target: PanelTarget) {
  if (item.disabled) {
    pushNotification('warning', '插件未运行', { source: 'plugin-manager' })
    return
  }
  if (!item.action) return
  if (item.action.startsWith('cmd:')) {
    emitCmdAction({ cmd: item.action.slice(4) })
    return
  }
  const parsed = parseViewAction(item.action)
  if (!parsed) return
  const def = viewRegistry.get(parsed.viewId)
  if (def) {
    emitViewAction(resolveIconBarClick(parsed, def.defaultTarget, ownTargets.value))
    return
  }
  // wujie 插件视图（ui.views 的 hosted/url 形态注册的清单，id 为全名 ${pluginId}/${viewId}）
  if (getPluginById(parsed.viewId)) {
    activatePlugin(parsed.viewId, target)
  }
}

function isItemActive(item: MergedIconBarItem, target: PanelTarget): boolean {
  if (!item.action || !item.action.startsWith('view:')) return false
  const parsed = parseViewAction(item.action)
  if (!parsed) return false
  if (viewRegistry.get(parsed.viewId)) {
    return isViewActive(parsed.viewId, parsed.target ?? target)
  }
  // wujie 插件视图激活态：按面板区当前 pluginId 判定
  return props.activePluginIds?.[pluginKeyFor(target)] === parsed.viewId
}

function makeItems(items: MergedIconBarItem[], target: PanelTarget): BarItem[] {
  return items.map((item) => ({
    key: item.key,
    id: item.id,
    icon: item.icon,
    title: item.title,
    isActive: isItemActive(item, target),
    disabled: item.disabled,
    onClick: () => handleItemClick(item, target),
  }))
}

// 前端内部插件清单（PluginManifest.slots，非外部插件贡献）——沿用既有渲染路径
function makePluginItems(barId: BarSlotId, target: PanelTarget): BarItem[] {
  const slots = getPluginsForBar(barId)
  return slots.map(({ pluginId, slot }) => {
    const plugin = getPluginById(pluginId)
    const manifest = plugin?.manifest
    // 后端插件非 Running（Stopped/Error）时视图置灰：点击仅提示，不 activate
    const disabled = pluginViewsDisabled.value.has(pluginId)
    // 激活态：internal 复用实体视图按 viewId 判定；hosted/url 统一渲染为 wujie-plugin，按 params.pluginId 判定
    const isActive =
      manifest?.entry.type === 'internal' && manifest.entry.viewId
        ? isViewActive(manifest.entry.viewId, target)
        : props.activePluginIds?.[pluginKeyFor(target)] === pluginId
    return {
      key: 'plugin-' + pluginId,
      id: pluginId,
      icon: slot.icon || manifest?.icon || '🔌',
      title: slot.title || manifest?.name || pluginId,
      isActive,
      disabled,
      onClick: () => {
        if (disabled) {
          pushNotification('warning', '插件未运行', { source: 'plugin-manager' })
          return
        }
        activatePlugin(pluginId, target)
      },
    }
  })
}

const topItems = computed(() => {
  return [...makeItems(mergedBar.value.top, topTarget.value), ...makePluginItems(topBarId.value, topTarget.value)]
})

const bottomItems = computed(() => {
  return [...makeItems(mergedBar.value.bottom, bottomTarget.value), ...makePluginItems(bottomBarId.value, bottomTarget.value)]
})

// ── 溢出：容量按行距算术计算（ResizeObserver 监听栏高），策略见 utils/iconBarOverflow ──

/** 须与本组件 CSS 同步：按钮 32px + 组内 gap 2px = 34 */
const ROW_PITCH = 34
/** 须与本组件 CSS 同步：padding 4×2 + 栏 gap 2×2 + 分隔线 1+4×2 = 21 */
const FIXED_OVERHEAD = 21

const barEl = ref<HTMLElement | null>(null)
const barHeight = ref(0)
let resizeObserver: ResizeObserver | null = null

onMounted(() => {
  const el = barEl.value
  // jsdom 等无 ResizeObserver 环境：保持未测量（capacity 无限 → 不溢出），单测可控注入
  if (!el || typeof ResizeObserver === 'undefined') return
  resizeObserver = new ResizeObserver((entries) => {
    barHeight.value = entries[entries.length - 1].contentRect.height
  })
  resizeObserver.observe(el)
})
onUnmounted(() => resizeObserver?.disconnect())

/** 可容纳行数；未测量（height 0）时无限——兜底为不收起 */
const capacity = computed(() =>
  barHeight.value > 0 ? Math.max(1, Math.floor((barHeight.value - FIXED_OVERHEAD) / ROW_PITCH)) : Number.POSITIVE_INFINITY,
)

const layout = computed(() =>
  partitionIconBarOverflow(topItems.value.length, bottomItems.value.length, capacity.value),
)

const visibleTopItems = computed(() => topItems.value.slice(0, layout.value.topVisible))
/** 上组收起项（尾部）；single 兜底时收起上下全部 */
const topHiddenItems = computed(() =>
  layout.value.single ? [...topItems.value, ...bottomItems.value] : topItems.value.slice(layout.value.topVisible),
)
const visibleBottomItems = computed(() =>
  layout.value.single ? [] : bottomItems.value.slice(bottomItems.value.length - layout.value.bottomVisible),
)
/** 下组收起项（组首，贴近底部锚点） */
const bottomHiddenItems = computed(() =>
  layout.value.single ? [] : bottomItems.value.slice(0, bottomItems.value.length - layout.value.bottomVisible),
)

/** 激活态透传：收起项中有激活视图时 ⋯ 高亮（否则用户会"丢"当前视图） */
const topOverflowActive = computed(() => topHiddenItems.value.some((item) => item.isActive))
const bottomOverflowActive = computed(() => bottomHiddenItems.value.some((item) => item.isActive))

/** 溢出 ⋯ → ContextMenuHost 弹出收起项清单（复用右键菜单浮层：定位/钳制/外点·Esc 关闭）。
 * locationId 不在 HOST_LOCATIONS/静态清单中 → 插件不可贡献，菜单纯动态项 */
function openOverflowMenu(e: MouseEvent, group: 'top' | 'bottom') {
  const items = group === 'top' ? topHiddenItems.value : bottomHiddenItems.value
  if (!items.length) return
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  // 左栏菜单开在栏右侧、右栏开在栏左侧（菜单最小宽 200px；越界由 Host 视口钳制兜底）
  const x = isLeft.value ? rect.right + 4 : Math.max(0, rect.left - 204)
  const dynamicItems: DynamicMenuItem[] = items.map((item, i) => ({
    label: item.title,
    icon: item.icon,
    disabled: item.disabled === true,
    checked: item.isActive || undefined,
    onSelect: item.onClick,
    group: '0_overflow',
    order: i,
  }))
  openMenu({ x, y: rect.top, locationId: `activitybar/${props.side}/overflow`, dynamicItems })
}
</script>

<style scoped>
.icon-bar {
  width: 40px;
  background: var(--bg-darkest);
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 4px 0;
  gap: 2px;
  flex-shrink: 0;
}

.left-icon-bar {
  border-right: 1px solid var(--border-color);
}

.right-icon-bar {
  border-left: 1px solid var(--border-color);
}

.icon-bar-top,
.icon-bar-bottom {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.icon-bar-bottom {
  margin-top: auto;
}

.icon-btn {
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  cursor: pointer;
  color: var(--text-secondary);
  font-size: 16px;
  position: relative;
}

.icon-btn:hover {
  background: var(--bg-light);
  color: var(--text-primary);
}
.icon-btn.active {
  background: var(--bg-light);
  color: var(--text-white);
}

/* 插件视图置灰：后端插件非 Running（Stopped/Error）时其 slot 图标禁用 */
.icon-btn.disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.icon-btn.disabled:hover {
  background: transparent;
  color: var(--text-secondary);
}

.icon-btn.active::before {
  content: '';
  position: absolute;
  top: 8px;
  bottom: 8px;
  width: 3px;
  background: var(--accent-orange);
}

.left-icon-bar .icon-btn.active::before {
  left: -4px;
  border-radius: 0 2px 2px 0;
}

.right-icon-bar .icon-btn.active::before {
  right: -4px;
  border-radius: 2px 0 0 2px;
}

.icon-bar-separator {
  width: 20px;
  height: 1px;
  background: var(--border-color);
  margin: 4px 0;
}
</style>
