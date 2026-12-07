/**
 * useLayout composable —— 布局配置域（面板显示模式）
 *
 * 职责：
 * 1. apply handler：把合并值写入模块级响应式状态 panelDisplayModes（App.vue 布局绑定源；
 *    contentWidthMode 额外写根节点 --content-max-width 变量，阅读型视图 scoped 样式经
 *    var(--content-max-width, <各自默认>) 消费，与 useAppearance 写 --font-size-base 同模式）
 * 2. togglePanelDisplayMode：嵌入/悬浮切换的唯一写入路径（设置页表单与
 *    panel.*-mode-toggle 命令共用，单一数据源）
 * 3. toggleContentWidthMode：阅读内容居中/全宽切换的唯一写入路径
 *    （设置页表单与 view.content-width-toggle 命令共用）
 *
 * 域声明（schema）在 src/config/settings/layout.json，由 builtin-settings loader
 * 统一注册（与插件 ui.settings 声明格式一致）；本模块只保留行为（apply + toggle）。
 * 模块被 import 即注册 apply（ensureAllConfigsLoaded 按 settingsRegistry 自动发现域）。
 *
 * 显示模式语义：
 * - embedded（缺省）：面板打开时作为 flex 子项占据布局空间，MainArea 让位（现状行为）
 * - floating：面板绝对定位悬浮于 MainArea 之上，MainArea 保持全宽/全高仅被遮住
 */

import { computed, ref, type Ref } from 'vue'
import { useSettings } from './useSettings'

export type PanelDisplayMode = 'embedded' | 'floating'
export type LayoutPanelSlot = 'left' | 'right' | 'bottom'
export type ContentWidthMode = 'centered' | 'full'

// ── 模块级响应式状态 ──

/** 布局配置原始合并值（saveLayout 展开基底，与 appearanceConfig 同角色） */
const layoutConfig: Ref<Record<string, unknown>> = ref<Record<string, unknown>>({})

/** 面板显示模式响应式状态（App.vue 布局绑定源；非法值一律回退 embedded） */
const panelDisplayModes = computed<Record<LayoutPanelSlot, PanelDisplayMode>>(() => ({
  left: normalizeMode(layoutConfig.value.panelLeftDisplayMode),
  right: normalizeMode(layoutConfig.value.panelRightDisplayMode),
  bottom: normalizeMode(layoutConfig.value.panelBottomDisplayMode),
}))

/** slot → 设置字段名（togglePanelDisplayMode 反查） */
const FIELD_BY_SLOT: Record<LayoutPanelSlot, string> = {
  left: 'panelLeftDisplayMode',
  right: 'panelRightDisplayMode',
  bottom: 'panelBottomDisplayMode',
}

function normalizeMode(v: unknown): PanelDisplayMode {
  return v === 'floating' ? 'floating' : 'embedded'
}

/** 阅读内容宽度模式（非法值/未加载一律回退 centered＝现状居中行为） */
const contentWidthMode = computed<ContentWidthMode>(() =>
  layoutConfig.value.contentWidthMode === 'full' ? 'full' : 'centered')

// ── apply handler ──

/**
 * 应用布局配置：写入 layoutConfig（panelDisplayModes/contentWidthMode 经 computed 派生刷新），
 * 并把 contentWidthMode 落到根节点 CSS 变量（子组件 scoped 样式经继承消费，无须逐视图接线）：
 * - full：--content-max-width: none，阅读型视图 max-width 全部放开
 * - centered：移除变量，各视图回落自己的居中默认（water 840px / 文档 860px）
 * 注册到 useSettings 的 apply 注册表，由 loadDomain/setDomain/ensureAllConfigsLoaded 触发。
 */
function applyLayout(merged: Record<string, unknown>): void {
  layoutConfig.value = merged
  const rootStyle = document.documentElement.style
  if (merged.contentWidthMode === 'full') rootStyle.setProperty('--content-max-width', 'none')
  else rootStyle.removeProperty('--content-max-width')
}

// 模块初始化：注册 apply handler（模块加载即注册）
useSettings().registerApply('layout', applyLayout)

// ── 对外 API ──

/** 从 useSettings 加载 layout 域合并后的值（DEFAULT < 全局 shared 两层，scope=global） */
async function loadLayout(): Promise<void> {
  layoutConfig.value = await useSettings().loadDomain('layout')
}

/** 保存布局配置补丁到全局 scope（setDomain 内部触发 loadDomain + apply 刷新状态） */
async function saveLayout(patch: Record<string, unknown>): Promise<void> {
  await useSettings().setDomain('layout', { ...layoutConfig.value, ...patch }, 'global')
}

/**
 * 切换指定面板的显示模式（embedded ↔ floating）。
 * 设置页表单与 panel.*-mode-toggle 命令 handler 共用的唯一切换路径。
 *
 * 竞态加固（两道防线，缺一则用户"切回嵌入"可能失效）：
 * 1. 判向前先 loadLayout 重读后端权威值——本地 panelDisplayModes 可能因
 *    config/changed 广播延迟而滞后，基于旧值判向会把"取消悬浮"再写成 floating；
 * 2. in-flight 去抖——上一次切换尚未落盘时忽略后续触发，避免连点/双击期间
 *    两次 toggle 读到同一旧值、方向翻转成对抵消后仍停在原状态。
 */
let toggleInFlight = false
async function togglePanelDisplayMode(slot: LayoutPanelSlot): Promise<void> {
  if (toggleInFlight) return
  toggleInFlight = true
  try {
    await loadLayout()
    const next: PanelDisplayMode = panelDisplayModes.value[slot] === 'floating' ? 'embedded' : 'floating'
    await saveLayout({ [FIELD_BY_SLOT[slot]]: next })
  } finally {
    toggleInFlight = false
  }
}

/**
 * 切换阅读内容宽度模式（centered ↔ full）。
 * 设置页表单与 view.content-width-toggle 命令 handler 共用的唯一切换路径，
 * 竞态加固（先重读后判向 + in-flight 去抖）与 togglePanelDisplayMode 同构。
 */
let contentWidthToggleInFlight = false
async function toggleContentWidthMode(): Promise<void> {
  if (contentWidthToggleInFlight) return
  contentWidthToggleInFlight = true
  try {
    await loadLayout()
    await saveLayout({ contentWidthMode: contentWidthMode.value === 'full' ? 'centered' : 'full' })
  } finally {
    contentWidthToggleInFlight = false
  }
}

/**
 * useLayout composable 入口。
 * 返回 { panelDisplayModes, contentWidthMode, loadLayout, saveLayout, togglePanelDisplayMode, toggleContentWidthMode }：
 * - panelDisplayModes：响应式状态，App.vue 布局绑定源
 * - contentWidthMode：响应式状态，阅读型视图宽度绑定源（WaterChatView 避让 NavDots 等）
 * - togglePanelDisplayMode：嵌入/悬浮切换（命令与设置页共用）
 * - toggleContentWidthMode：居中/全宽切换（命令与设置页共用）
 */
export function useLayout() {
  return { panelDisplayModes, contentWidthMode, loadLayout, saveLayout, togglePanelDisplayMode, toggleContentWidthMode }
}
