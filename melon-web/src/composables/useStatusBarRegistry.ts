// StatusBarRegistry —— 状态栏注册表（插件贡献点 未公开的设计文档 §2.6）
//
// 设计依据：未公开的设计文档 §2.6
//
// 静态 config（status-bar.json）+ 插件 ui.statusBar 贡献合并：静态项在前，
// 插件项按 order 升序追加（与 iconBar/toolbar 合并同款语义）。
// 条目引用 viewId，由 StatusBar.vue 解析为 viewRegistry 组件渲染。
// 生命周期：ContributionApplier 在插件 Running 时 addStatusBarContribution、
// Unloaded 时 removeStatusBarContribution（24px 高条无置灰交互，Stopped/Error 不特殊处理）。
//
// 用户级偏好消费（2026-11-05）：段按 id 显隐（useStatusBarPrefs，默认全部显示）。
// merged* 为过滤后渲染集；all* 保留全集供右键勾选菜单枚举（隐藏项也要出现在列表中）。

import { computed, ref } from 'vue'
import config from '@/config/status-bar.json'
import type { StatusBarItemDecl, StatusBarContrib } from '@/api/plugin'
import type { StatusBarAreaItem } from '@/types/config'
import { registerItemsProvider } from '@/composables/useContextMenuRegistry'
import type { DynamicMenuItem } from '@/composables/useContextMenuRegistry'
import { isSegmentVisible, setSegmentVisible, _resetStatusBarPrefsForTest } from './useStatusBarPrefs'

export interface MergedStatusBarItem extends StatusBarAreaItem {
  key: string
  pluginId?: string
  order?: number
}

// pluginId → { left?, right? }（Map 序即注册序）
const contributions = ref<Map<string, StatusBarContrib>>(new Map())

export function addStatusBarContribution(pluginId: string, contrib: StatusBarContrib): void {
  const next = new Map(contributions.value)
  next.set(pluginId, contrib)
  contributions.value = next
}

export function removeStatusBarContribution(pluginId: string): void {
  if (!contributions.value.has(pluginId)) return
  const next = new Map(contributions.value)
  next.delete(pluginId)
  contributions.value = next
}

/** 全集收集（静态在前 + 插件按 order），不做偏好过滤 */
function collectArea(staticItems: StatusBarAreaItem[], area: 'left' | 'right'): MergedStatusBarItem[] {
  const merged: MergedStatusBarItem[] = (staticItems as StatusBarAreaItem[]).map((item) => ({
    ...item,
    key: `static-${item.id}`,
  }))
  const pluginItems: MergedStatusBarItem[] = []
  for (const [pluginId, contrib] of contributions.value) {
    for (const item of contrib[area] || []) {
      if (!item?.id || !item?.viewId) continue
      pluginItems.push({
        id: item.id,
        viewId: item.viewId,
        key: `plugin-${pluginId}-${item.id}`,
        pluginId,
        order: (item as StatusBarItemDecl).order ?? 0,
      })
    }
  }
  // 插件项按 order 升序追加（Map 序保证同 order 稳定）
  pluginItems.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  return [...merged, ...pluginItems]
}

/** 全集（含隐藏段）：右键勾选菜单枚举用 */
export const allStatusBarLeft = computed<MergedStatusBarItem[]>(() =>
  collectArea((config as { left?: StatusBarAreaItem[] }).left || [], 'left'),
)

export const allStatusBarRight = computed<MergedStatusBarItem[]>(() =>
  collectArea((config as { right?: StatusBarAreaItem[] }).right || [], 'right'),
)

/** 渲染集 = 全集过滤隐藏段（StatusBar.vue 消费） */
export const mergedStatusBarLeft = computed<MergedStatusBarItem[]>(() =>
  allStatusBarLeft.value.filter((i) => isSegmentVisible(i.id)),
)

export const mergedStatusBarRight = computed<MergedStatusBarItem[]>(() =>
  allStatusBarRight.value.filter((i) => isSegmentVisible(i.id)),
)

export function useStatusBarRegistry() {
  return {
    mergedStatusBarLeft,
    mergedStatusBarRight,
    allStatusBarLeft,
    allStatusBarRight,
    addStatusBarContribution,
    removeStatusBarContribution,
  }
}

// ── 状态栏空白右键勾选菜单（provider 注册，组件零菜单代码） ──
// 全段勾选列表，按左右区两节展示（group 排序分节，渲染层按 group 边界画分隔线）；
// ✓ = 当前显示中，点击切换写偏好（即时生效 + 落盘）。
function statusBarContainerMenuItems(): DynamicMenuItem[] {
  const items: DynamicMenuItem[] = []
  const collect = (area: MergedStatusBarItem[], group: string) => {
    area.forEach((item, i) => {
      items.push({
        label: item.id,
        checked: isSegmentVisible(item.id),
        onSelect: () => setSegmentVisible(item.id, !isSegmentVisible(item.id)),
        group,
        order: i,
      })
    })
  }
  collect(allStatusBarLeft.value, '0_left')
  collect(allStatusBarRight.value, '1_right')
  return items
}
registerItemsProvider('statusbar/container/context', statusBarContainerMenuItems)

/** 测试辅助：重置全部模块级状态（含偏好） */
export function _resetStatusBarRegistryForTest() {
  contributions.value = new Map()
  _resetStatusBarPrefsForTest()
}

// ── 段右键动作菜单（provider，按 args.targetId 供给） ──
// 宿主动作 = 隐藏该段（空白菜单勾选可恢复）；label 用段 id（StatusBarAreaItem 无 title）。
// targetId 不在全段全集时返回空，菜单退化为插件贡献项。
function statusBarItemMenuItems(args?: Record<string, unknown>): DynamicMenuItem[] {
  const targetId = typeof args?.targetId === 'string' ? args.targetId : undefined
  if (!targetId) return []
  const known = [...allStatusBarLeft.value, ...allStatusBarRight.value].some((i) => i.id === targetId)
  if (!known) return []
  return [
    {
      label: `隐藏「${targetId}」`,
      onSelect: () => setSegmentVisible(targetId, false),
      group: '0_host',
    },
  ]
}
registerItemsProvider('statusbar/item/context', statusBarItemMenuItems)
