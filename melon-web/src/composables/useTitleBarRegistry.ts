import { type Component, shallowRef } from 'vue'
import titleBarConfig from '@/config/title-bar.json'
import { viewRegistry } from '@/views/ViewRegistry'
import { registerItemsProvider } from '@/composables/useContextMenuRegistry'
import type { DynamicMenuItem } from '@/composables/useContextMenuRegistry'
import { isTitleBarItemVisible, setTitleBarItemVisible, _resetTitleBarPrefsForTest } from './useTitleBarPrefs'

export type TitleBarZone = 'left' | 'center' | 'right'

export interface TitleBarEntry {
  id: string
  component: Component
  order: number
}

const registry = new Map<TitleBarZone, TitleBarEntry[]>()

const leftComponents = shallowRef<TitleBarEntry[]>([])
const centerComponents = shallowRef<TitleBarEntry[]>([])
const rightComponents = shallowRef<TitleBarEntry[]>([])

const zoneRefs: Record<TitleBarZone, typeof leftComponents> = {
  left: leftComponents,
  center: centerComponents,
  right: rightComponents,
}

function syncZone(zone: TitleBarZone) {
  const entries = registry.get(zone) || []
  entries.sort((a, b) => a.order - b.order)
  zoneRefs[zone].value = [...entries]
}

export function registerTitleBarComponent(
  zone: TitleBarZone,
  id: string,
  component: Component,
  order = 0
) {
  const entries = registry.get(zone) || []
  const existingIdx = entries.findIndex((e) => e.id === id)
  if (existingIdx >= 0) {
    entries[existingIdx] = { id, component, order }
  } else {
    entries.push({ id, component, order })
  }
  registry.set(zone, entries)
  syncZone(zone)
}

export function unregisterTitleBarComponent(zone: TitleBarZone, id: string) {
  const entries = registry.get(zone) || []
  const filtered = entries.filter((e) => e.id !== id)
  if (filtered.length !== entries.length) {
    registry.set(zone, filtered)
    syncZone(zone)
  }
}

/** 注销调用方注册的全部 zone 条目（插件 Unloaded 对称注销用） */
export function unregisterTitleBarComponentsByPrefix(prefix: string) {
  for (const zone of registry.keys()) {
    const entries = registry.get(zone) || []
    if (entries.some((e) => e.id.startsWith(prefix))) {
      registry.set(
        zone,
        entries.filter((e) => !e.id.startsWith(prefix))
      )
      syncZone(zone)
    }
  }
}

export function useTitleBarAreas() {
  return {
    left: leftComponents,
    center: centerComponents,
    right: rightComponents,
  }
}

/** 测试隔离用：清空全部 zone 注册（含偏好） */
export function _resetTitleBarRegistryForTest() {
  registry.clear()
  leftComponents.value = []
  centerComponents.value = []
  rightComponents.value = []
  _resetTitleBarPrefsForTest()
}

// ── 标题栏右键统一勾选菜单（provider，2026-11-06 拍板） ──
//
// 语义：areas 条目（静态 title-bar.json + 插件贡献）只有显隐一个自由度，
// **只做统一勾选**（titlebar/container/context，与工具栏三按钮静态项同菜单
// 合流，group 排其后）；per-item 右键明确不做——areas 是有内部交互的完整
// 组件，右键留给组件自己。按左/中/右区三节展示；✓ = 显示中。
// 静态条目 label 取 viewRegistry 视图 title（回退 id）；动态注册条目无视图
// 元数据，label 用注册 id（状态栏段同款）。
function titleBarAreasMenuItems(): DynamicMenuItem[] {
  const items: DynamicMenuItem[] = []
  const zoneGroup: Record<TitleBarZone, string> = {
    left: '1_areas_left',
    center: '2_areas_center',
    right: '3_areas_right',
  }
  const pushZone = (zone: TitleBarZone, entries: { id: string; label?: string }[]) => {
    entries.forEach((entry, i) => {
      items.push({
        label: entry.label ?? entry.id,
        checked: isTitleBarItemVisible(entry.id),
        onSelect: () => setTitleBarItemVisible(entry.id, !isTitleBarItemVisible(entry.id)),
        group: zoneGroup[zone],
        order: i,
      })
    })
  }
  const staticAreas = (titleBarConfig as { areas?: Record<string, { id: string; viewId: string }[]> }).areas || {}
  for (const zone of ['left', 'center', 'right'] as TitleBarZone[]) {
    const entries = (staticAreas[zone] || []).map((item) => ({
      id: item.id,
      label: viewRegistry.get(item.viewId)?.title ?? item.id,
    }))
    pushZone(zone, entries)
    // 插件动态注册条目（registry 内已按 order 排序）追加同区节
    pushZone(zone, zoneRefs[zone].value.map((e) => ({ id: e.id })))
  }
  return items
}
registerItemsProvider('titlebar/container/context', titleBarAreasMenuItems)
