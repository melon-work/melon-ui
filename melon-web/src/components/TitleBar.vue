<template>
  <div class="titlebar" ref="titlebarRef" @contextmenu.prevent="onBarContextMenu">
    <div class="titlebar-left">
      <div class="logo">
        <!-- iconUrl 缺省回落字母 icon（测试与极简配置兜底） -->
        <img
          v-if="config.logo.iconUrl"
          class="logo-icon-img"
          :src="config.logo.iconUrl"
          alt=""
          draggable="false"
        />
        <div v-else class="logo-icon">{{ config.logo.icon }}</div>
        <div class="logo-text">{{ config.logo.text }}</div>
      </div>
      <div class="menu-toggle" @click.stop="toggleMenu" title="菜单">&#9776;</div>
      <component
        v-for="item in areaComponents.left"
        :key="item.id"
        :is="item.component"
      />
    </div>
    <div class="menu-overlay" :class="{ expanded: menuExpanded }" ref="menuRef">
      <div
        class="menu-group"
        v-for="(group, idx) in visibleMenus"
        :key="idx"
        :ref="(el) => setLabelRef(el as HTMLElement | null, idx)"
        @mouseenter="onGroupEnter(idx)"
        @mouseleave="onGroupLeave"
      >
        <div class="menu-label">{{ group.label }}</div>
      </div>
    </div>
    <!-- v-show 而非 v-if：菜单展开时不卸载 center 组件（徽标的项目名只在
         workspace/opened 时推一次，卸载重挂载后不会恢复，会永久空白），
         由 menu-overlay 不透明背景覆盖遮挡 -->
    <div class="titlebar-center" v-show="!menuExpanded">
      <component
        v-for="item in areaComponents.center"
        :key="item.id"
        :is="item.component"
      />
    </div>
    <div class="titlebar-right">
      <!-- areas.right 自治组件（title-bar.json 声明）：实例切换器、用户菜单等 -->
      <component
        v-for="item in areaComponents.right"
        :key="item.id"
        :is="item.component"
      />
      <div class="titlebar-toolbar">
        <div
          v-for="btn in visibleToolbar"
          :key="btn.action"
          class="tb-btn"
          :class="[btn.variant || 'default', { disabled: btn.disabled }]"
          :title="btn.title"
          @click="handleToolbarAction(btn)"
        >
          {{ btn.icon }}
        </div>
      </div>
      <div class="window-controls">
        <div class="win-btn minimize" @click="minimize">&#8212;</div>
        <div class="win-btn maximize" @click="maximize" :title="isMaximized ? '向下还原' : '最大化'">{{ isMaximized ? '&#9635;' : '&#9744;' }}</div>
        <div class="win-btn close" @click="closeWindow">&#10005;</div>
      </div>
    </div>

    <div
      v-if="activeGroup !== null && activeGroupItems.length > 0"
      class="submenu-popup"
      :style="popupStyle"
      @mouseenter="onPopupEnter"
      @mouseleave="onPopupLeave"
    >
      <template v-for="(item, i) in activeGroupItems" :key="i">
        <div v-if="item.separator" class="submenu-separator"></div>
        <div
          v-else
          class="submenu-item"
          :class="{ disabled: item.disabled }"
          @click="handleMenuAction(item)"
        >
          <span v-if="item.checked !== undefined" class="submenu-check">{{ isChecked(item) ? '✓' : '' }}</span>
          <span class="submenu-label">{{ item.label }}</span>
          <span v-if="resolveShortcut(item)" class="submenu-shortcut">{{ resolveShortcut(item) }}</span>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import config from '@/config/title-bar.json'
import { emitViewAction, emitCmdAction } from '@/composables/useEventBus'
import { getCommand } from '@/composables/useCommandRegistry'
import { getMergedKeybindings } from '@/composables/useKeybindings'
import { mergedMenus, mergedToolbar } from '@/composables/useMenuRegistry'
import { useTitleBarAreas, type TitleBarEntry } from '@/composables/useTitleBarRegistry'
import { parseViewAction } from '@/utils/viewAction'
import { viewRegistry } from '@/views/ViewRegistry'
import { api } from '@/api/index'
import { contextKeysState, type ContextKeyValue } from '@/composables/useContextKeys'
import { configContextState } from '@/composables/settings-context'
import { evalWhen } from '@/utils/when'
import { openMenu } from '@/composables/useContextMenuService'
import { isTitleBarItemVisible } from '@/composables/useTitleBarPrefs'
import type { MenuItem, TitleBarAreaItem, ToolbarButton } from '@/types/config'

const menuExpanded = ref(false)
const menuRef = ref<HTMLElement | null>(null)
const titlebarRef = ref<HTMLElement | null>(null)
const activeGroup = ref<number | null>(null)
const labelRefs = ref<Map<number, HTMLElement>>(new Map())
let leaveTimer: ReturnType<typeof setTimeout> | null = null

// 窗口最大化状态：desktop 模式下从 Electron 主进程获取并订阅变化
// web 模式下保持原行为（按钮图标固定，因为浏览器全屏 API 无独立"还原"概念）
const isMaximized = ref(false)
let unsubscribeMaximizeChanged: (() => void) | null = null

function resolveAreaComponent(item: TitleBarAreaItem) {
  const def = viewRegistry.get(item.viewId)
  return def?.component ?? null
}

/**
 * 标题栏任意位置右键 → 统一配置菜单（VS Code 同款：整条标题栏一个菜单，
 * 不区分空白/icon/areas 组件）。v1 静态项 = 工具栏按钮显隐勾选（toggle 命令 +
 * checked 表达式，titlebar-revamp 定式）；插件可经 ui.contextMenus 追加项。
 */
function onBarContextMenu(e: MouseEvent) {
  openMenu({ x: e.clientX, y: e.clientY, locationId: 'titlebar/container/context' })
}

// 动态注册的 areas（usePluginManager 经 titleBar.areas 贡献分发，zone 内按 order 排序）
const dynamicAreas = useTitleBarAreas()

// areas 数据源 = title-bar.json 静态声明 + 插件动态注册（静态在前，动态追加在后）。
// 动态条目引用的视图卸载后（Unloaded）自动消失，模板无需感知来源
// 用户偏好过滤（layout/titlebar hidden，统一勾选菜单唯一入口）：静态与动态
// 条目一并按稳定 id 过滤；插件卸载残留偏好条目无副作用
const areaComponents = computed(() => {
  const areas = config.areas || {}
  const merge = (staticItems: TitleBarAreaItem[], dynamic: { value: TitleBarEntry[] }) => [
    ...staticItems
      .map((item) => ({ ...item, component: resolveAreaComponent(item) }))
      .filter((item) => item.component !== null && isTitleBarItemVisible(item.id)),
    ...dynamic.value.filter((item) => isTitleBarItemVisible(item.id)),
  ]
  return {
    left: merge(areas.left || [], dynamicAreas.left),
    center: merge(areas.center || [], dynamicAreas.center),
    right: merge(areas.right || [], dynamicAreas.right),
  }
})

// 菜单数据源 = MenuRegistry 合并输出（宿主 title-bar.json 骨架 + 插件贡献，
// 空组已在注册表过滤——内容驱动；插件一级菜单有项才出现、Unloaded 即消失）
const visibleMenus = mergedMenus

const activeGroupItems = computed((): MenuItem[] => {
  if (activeGroup.value === null) return []
  return (visibleMenus.value[activeGroup.value]?.items || []) as MenuItem[]
})

/** 菜单项快捷键显示：cmd: 命令以命令注册表为唯一数据源（用户覆盖优先，
 *  与 matchShortcut 实际匹配逻辑一致），消除菜单展示文本与实际快捷键脱节；
 *  view: 动作不走命令系统，仍用 title-bar.json 静态文本 */
function resolveShortcut(item: MenuItem): string | undefined {
  if (item.action?.startsWith('cmd:')) {
    const id = item.action.slice(4)
    return getMergedKeybindings()[id] || getCommand(id)?.shortcut
  }
  return item.shortcut
}

// ── 勾选态（✓）渲染：computed 实时语义 ──
// 与右键菜单"打开定格"不同：子菜单 hover 常驻，后台状态变化（插件崩溃置灰、
// 全屏切换）须实时反映——与既有 disabled 经 mergedMenus computed 的响应式语义一致。
// 求值输入 = 瞬态上下文键 ∪ 配置上下文（${domain}.${field}）；声明即 opt-in，
// 未声明 checked 的条目不查询、零开销。
const evalContext = computed<Record<string, ContextKeyValue>>(() => ({
  ...contextKeysState(),
  ...configContextState(),
}))

// ── 工具栏按钮显隐（when，声明即 opt-in）──
// 与勾选态（✓）同款求值输入与实时语义：设置面板改 layout.titlebarXxx
// → config/changed 广播 → 镜像刷新 → 此处重算，无需任何组件级联动。
// 未声明 when 的按钮（含插件贡献项）恒显示，零行为变化。
const visibleToolbar = computed(() =>
  mergedToolbar.value.filter((btn) => !btn.when || evalWhen(btn.when, evalContext.value)),
)

function isChecked(item: MenuItem): boolean {
  if (!item.checked) return false
  return evalWhen(item.checked, evalContext.value)
}

const popupStyle = computed(() => {
  if (activeGroup.value === null) return {}
  const el = labelRefs.value.get(activeGroup.value)
  if (!el || !titlebarRef.value) return {}
  const rect = el.getBoundingClientRect()
  const tRect = titlebarRef.value.getBoundingClientRect()
  return {
    position: 'absolute' as const,
    top: `${rect.bottom - tRect.top}px`,
    left: `${rect.left - tRect.left}px`,
    zIndex: 1001
  }
})

function setLabelRef(el: HTMLElement | null, idx: number) {
  if (el) {
    labelRefs.value.set(idx, el)
  } else {
    labelRefs.value.delete(idx)
  }
}

function onGroupEnter(idx: number) {
  if (leaveTimer) {
    clearTimeout(leaveTimer)
    leaveTimer = null
  }
  activeGroup.value = idx
}

function onGroupLeave() {
  leaveTimer = setTimeout(() => {
    activeGroup.value = null
  }, 200)
}

function onPopupEnter() {
  if (leaveTimer) {
    clearTimeout(leaveTimer)
    leaveTimer = null
  }
}

function onPopupLeave() {
  leaveTimer = setTimeout(() => {
    activeGroup.value = null
  }, 200)
}

function toggleMenu() {
  menuExpanded.value = !menuExpanded.value
  if (!menuExpanded.value) {
    activeGroup.value = null
  }
}

function handleAction(action?: string) {
  if (!action) return
  if (action.startsWith('view:')) {
    const parsed = parseViewAction(action)
    if (!parsed) return
    // 菜单/工具栏点击语义恒为 open；显式 :target 后缀透传覆盖 defaultTarget
    emitViewAction(
      parsed.target
        ? { viewId: parsed.viewId, action: 'open', target: parsed.target }
        : { viewId: parsed.viewId, action: 'open' },
    )
  } else if (action.startsWith('cmd:')) {
    emitCmdAction({ cmd: action.slice(4) })
  }
}

function handleMenuAction(item: MenuItem) {
  if (item.disabled) return // 插件 Stopped/Error 置灰项不响应
  handleAction(item.action)
  menuExpanded.value = false
  activeGroup.value = null
}

function handleToolbarAction(btn: ToolbarButton) {
  if (btn.disabled) return // 插件 Stopped/Error 置灰项不响应
  handleAction(btn.action)
}

// 用户菜单 / 实例切换器已抽取为 areas.right 自治组件（views/titlebar/UserMenu.vue、
// InstanceSwitcher.vue，title-bar.json 声明），各自携带点击外部收起守卫。
// 此处的 onDocClick 只守卫主菜单自身。
// 约定：TitleBar 任何新增元素统一走 title-bar.json（areas + views.json 注册自治组件），
// 不在本组件硬编码（窗口控制三键等窗口 chrome 除外）。
function onDocClick(e: MouseEvent) {
  const target = e.target as HTMLElement
  if (target.closest('.menu-toggle')) return
  // 主菜单弹层及 areas 自治组件的下拉（同用 submenu-popup 视觉模式）点击不收起主菜单
  if (target.closest('.submenu-popup')) return
  if (menuRef.value && !menuRef.value.contains(target)) {
    menuExpanded.value = false
    activeGroup.value = null
  }
}

function minimize() {
  api.minimize()
}

async function maximize() {
  // desktop 模式：调用后状态变化由 onMaximizeChanged 推送过来更新 isMaximized
  // web 模式：调用浏览器全屏 API，isMaximized 保持 false（无独立最大化概念）
  await api.maximize()
  // desktop 模式下若主进程推送未到达，主动查询一次兜底
  const melon = (window as any).melon
  if (melon?.isDesktop && melon.window?.isMaximized) {
    isMaximized.value = await melon.window.isMaximized()
  }
}

function closeWindow() {
  api.close()
}

onMounted(async () => {
  document.addEventListener('click', onDocClick)
  // desktop 模式：初始化最大化状态 + 订阅主进程状态变化
  const melon = (window as any).melon
  if (melon?.isDesktop && melon.window) {
    try {
      isMaximized.value = await melon.window.isMaximized()
    } catch {
      // 查询失败保持 false
    }
    if (typeof melon.window.onMaximizeChanged === 'function') {
      unsubscribeMaximizeChanged = melon.window.onMaximizeChanged((maximized: boolean) => {
        isMaximized.value = maximized
      })
    }
  }
})

onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  if (unsubscribeMaximizeChanged) {
    unsubscribeMaximizeChanged()
    unsubscribeMaximizeChanged = null
  }
})
</script>

<style scoped>
.titlebar {
  height: 32px;
  background: var(--bg-darkest);
  border-bottom: 1px solid var(--border-color);
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-areas: "left center right";
  align-items: center;
  padding: 0;
  -webkit-app-region: drag;
  position: relative;
  flex-shrink: 0;
  /* 修复：-webkit-app-region 会创建隐式层叠上下文，submenu-popup 的 z-index 被困
     其中；main-content（DOM 序更后）整体绘制其上——透明 splitter-hit-area 遮住
     弹层吃掉点击（菜单可见但"退出登录"等点不到）。显式抬升 titlebar 高于主内容
     （弹层 z-index:1001 随之生效），仍低于 DialogManager 模态层 */
  z-index: 1000;
}

.titlebar-left {
  grid-area: left;
  display: flex;
  align-items: center;
  gap: 0;
  padding-left: 8px;
  /* 继承父级 drag，让 logo 区域也可拖动窗口 */
  flex-shrink: 0;
}

.logo {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  margin-right: 4px;
}

.logo-icon {
  width: 20px;
  height: 20px;
  background: var(--accent-orange);
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: white;
  font-weight: bold;
}

.logo-icon-img {
  width: 20px;
  height: 20px;
  border-radius: 4px;
  -webkit-user-drag: none;
}

.logo-text { font-size: 13px; font-weight: 600; color: var(--text-white); }

.menu-toggle {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  cursor: pointer;
  color: var(--text-primary);
  font-size: 18px;
  font-weight: bold;
  margin-right: 4px;
  /* 菜单按钮需交互：禁止拖拽 */
  -webkit-app-region: no-drag;
}

.menu-toggle:hover { background: var(--bg-hover); }

.menu-overlay {
  grid-area: center;
  display: none;
  align-items: center;
  background: var(--bg-darkest);
  padding: 0 8px;
  gap: 0;
  overflow-x: auto;
  scrollbar-width: none;
  /* 菜单展开后内容需交互：禁止拖拽 */
  -webkit-app-region: no-drag;
  /* 与 v-show 常驻的 titlebar-center 同占 center 网格区，
     靠 z-index 盖在其上（不透明背景遮挡徽标/搜索框） */
  z-index: 5;
}

.menu-overlay::-webkit-scrollbar { display: none; }

.menu-overlay.expanded { display: flex; }

.menu-group {
  position: relative;
  flex-shrink: 0;
}

.menu-label {
  height: 28px;
  line-height: 28px;
  padding: 0 10px;
  cursor: pointer;
  font-size: 12px;
  color: var(--text-primary);
  border-radius: 4px;
  white-space: nowrap;
  -webkit-app-region: no-drag;
}

.menu-label:hover { background: var(--bg-hover); color: var(--text-bright); }

.submenu-popup {
  position: absolute;
  min-width: 180px;
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  border-radius: 0 0 6px 6px;
  padding: 4px 0;
  display: flex;
  flex-direction: column;
  box-shadow: 0 4px 12px rgba(0,0,0,0.5);
  z-index: 1001;
}

.submenu-item {
  padding: 6px 16px;
  cursor: pointer;
  font-size: 12px;
  color: var(--text-primary);
  display: flex;
  align-items: center;
  /* 不用 justify-content: space-between：勾选态引入第三个子元素（✓）后，
     space-between 会把 ✓ 与 label 均匀推开；改由 .submenu-label flex:1 吸收剩余空间 */
}

.submenu-item:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

/* 勾选态（✓）：声明 checked 的项恒渲染固定宽度占位槽（未勾选留空），
   避免勾选/未勾选项间 label 起始位置跳动（与 ContextMenuHost 同口径） */
.submenu-check {
  width: 18px;
  flex-shrink: 0;
  color: var(--text-bright, var(--text-primary));
  font-size: 12px;
}

/* label 吸收全部剩余空间：✓ 槽紧贴 label，shortcut 被顶到最右 */
.submenu-label {
  flex: 1;
}

.submenu-shortcut {
  color: var(--text-secondary);
  font-size: 11px;
  margin-left: 16px;
}

.submenu-separator {
  height: 1px;
  background: var(--border-color);
  margin: 4px 8px;
}

.titlebar-center {
  grid-area: center;
  display: flex;
  justify-content: center;
  align-items: center;
  /* 继承父级 drag：标题栏中间空白区可拖动窗口；
     若内部组件需要交互，组件自身可设 no-drag */
  min-width: 0;
  position: relative;
}

/* 项目名称徽标锚定 center 左缘（紧贴菜单按钮），不参与居中布局，
   搜索框保持真正居中；菜单展开时 center 整体让位给 menu-overlay，
   徽标随之隐藏，无需组件级联动 */
.titlebar-center :deep(.project-name-badge) {
  position: absolute;
  left: 0;
}

.titlebar-right {
  grid-area: right;
  display: flex;
  align-items: center;
  gap: 4px;
  padding-right: 0;
  /* 继承父级 drag：工具栏容器可拖动；
     下面的 toolbar 和 window-controls 内按钮自身设 no-drag */
  flex-shrink: 0;
  position: relative;
  z-index: 10;
}

.titlebar-toolbar {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-right: 8px;
  padding-right: 8px;
  border-right: 1px solid var(--border-color);
  /* 工具栏按钮需交互：禁止拖拽 */
  -webkit-app-region: no-drag;
}

.tb-btn {
  width: 26px;
  height: 26px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  cursor: pointer;
  color: var(--text-secondary);
  font-size: 13px;
}

.tb-btn:hover { background: var(--bg-hover); color: var(--text-bright); }
.tb-btn.run { color: var(--accent-green); }
.tb-btn.debug { color: var(--accent-red); }

.tb-btn.disabled {
  opacity: 0.45;
  cursor: default;
}

.tb-btn.disabled:hover {
  background: transparent;
  color: var(--text-secondary);
}

.window-controls {
  display: flex;
  align-items: center;
  gap: 0;
  /* 窗口控制按钮需交互：禁止拖拽 */
  -webkit-app-region: no-drag;
}

.win-btn {
  width: 40px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  color: var(--text-secondary);
  font-size: 14px;
  transition: all 0.1s;
}

.win-btn:hover { background: var(--bg-hover); color: var(--text-bright); }
.win-btn.close:hover { background: var(--accent-red); color: white; }
</style>
