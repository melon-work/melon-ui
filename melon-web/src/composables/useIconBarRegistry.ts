// IconBarRegistry —— 左/右图标栏注册表（插件贡献点 未公开的设计文档 §2.3）
//
// 设计依据：未公开的设计文档
//
// 静态 config（left/right-icon-bar.json）+ 插件 ui.leftIconBar / ui.rightIconBar
// 贡献合并：静态组在前，插件项按 order 升序追加（与工具栏合并同款语义）。
// 生命周期：ContributionApplier 在插件 Running 时 addIconBarContribution、
// Unloaded 时 removeIconBarContribution、Stopped/Error 时 setIconBarDisabled（图标置灰）。
//
// 用户级偏好消费（2026-11-05 定调）：条目按稳定 id 键控，每侧独立显隐
// （默认 = 声明侧显示、对侧不显示；delta 见 useActivityBarPrefs）+ 组覆盖
// （top/bottom 全局单值）。跨侧显示的条目追加在本组尾部；点击目标面板区
// 由 ActivityIconBar 按实际渲染侧计算（ownTargets），天然跟随。

import { computed, ref } from 'vue'
import leftConfig from '@/config/left-icon-bar.json'
import rightConfig from '@/config/right-icon-bar.json'
import type { IconBarItem } from '@/types/config'
import {
  isSideVisible,
  effectiveItemGroup,
  setSideVisible,
  setItemGroup,
  _resetActivityBarPrefsForTest,
} from './useActivityBarPrefs'
import { registerItemsProvider } from '@/composables/useContextMenuRegistry'
import type { DynamicMenuItem } from '@/composables/useContextMenuRegistry'

export type IconBarId = 'left' | 'right'

export interface IconBarContributionItem {
  /** 稳定条目 id（用户偏好键锚点，建议全局唯一）；缺省回退 action 串 */
  id?: string
  icon: string
  title: string
  action: string // view:xxx / cmd:xxx
  order?: number
}

export interface IconBarGroups {
  top?: IconBarContributionItem[]
  bottom?: IconBarContributionItem[]
}

/** 合并输出项：静态项 pluginId 为空；disabled 由合并期按插件状态计算 */
export interface MergedIconBarItem extends IconBarItem {
  /** 稳定条目 id（静态/插件显式声明，缺省回退 action）——用户偏好与右键目标键 */
  id: string
  key: string
  pluginId?: string
  order?: number
  disabled?: boolean
  /** 声明侧（静态 JSON 归属栏 / 插件贡献栏）：偏好 delta 的默认态基准 */
  declaredSide: IconBarId
}

// pluginId → { left?, right? }（Map 序即注册序，同组内跨插件按此排序）
const contributions = ref<Map<string, Partial<Record<IconBarId, IconBarGroups>>>>(new Map())

/** Stopped/Error 插件 id 集合：其图标在合并输出中置灰 */
const disabledPluginIds = ref<Set<string>>(new Set())

export function addIconBarContribution(
  pluginId: string,
  contrib: Partial<Record<IconBarId, IconBarGroups>>,
): void {
  const next = new Map(contributions.value)
  next.set(pluginId, contrib)
  contributions.value = next
}

export function removeIconBarContribution(pluginId: string): void {
  if (!contributions.value.has(pluginId)) return
  const next = new Map(contributions.value)
  next.delete(pluginId)
  contributions.value = next
}

/** 插件 Stopped/Error → true（图标置灰）；恢复 Running → false */
export function setIconBarDisabled(pluginId: string, disabled: boolean): void {
  const next = new Set(disabledPluginIds.value)
  if (disabled) {
    next.add(pluginId)
  } else {
    next.delete(pluginId)
  }
  disabledPluginIds.value = next
}

type IconBarGroupId = 'top' | 'bottom'

/** 全集收集的中间条目（含声明组，输出前被偏好改写） */
interface SourceItem extends MergedIconBarItem {
  declaredGroup: IconBarGroupId
}

/**
 * 收集全集（静态两侧 + 插件两侧贡献），每项归一化出稳定 id 与声明侧/组。
 * id 冲突（静态+插件全集内重复）warn 提示——偏好按 id 键控，重复会导致两根 icon 联动，
 * 不阻止渲染（key 已有 pluginId 命名空间隔离）。
 */
function collectAll(): SourceItem[] {
  const items: SourceItem[] = []
  const seenIds = new Set<string>()
  const push = (item: SourceItem) => {
    if (seenIds.has(item.id)) {
      console.warn(`[icon-bar] duplicate icon id: ${item.id}（用户偏好将联动，建议全局唯一）`)
    }
    seenIds.add(item.id)
    items.push(item)
  }
  for (const group of ['top', 'bottom'] as const) {
    for (const item of leftConfig[group] as IconBarItem[]) {
      push({
        ...item,
        id: item.id ?? item.action ?? item.title,
        key: `static-${item.title}`,
        declaredSide: 'left',
        declaredGroup: group,
      })
    }
    for (const item of rightConfig[group] as IconBarItem[]) {
      push({
        ...item,
        id: item.id ?? item.action ?? item.title,
        key: `static-${item.title}`,
        declaredSide: 'right',
        declaredGroup: group,
      })
    }
  }
  for (const [pluginId, contrib] of contributions.value) {
    const disabled = disabledPluginIds.value.has(pluginId)
    for (const bar of ['left', 'right'] as const) {
      for (const group of ['top', 'bottom'] as const) {
        for (const item of contrib[bar]?.[group] || []) {
          push({
            id: item.id ?? item.action,
            icon: item.icon,
            title: item.title,
            action: item.action,
            key: `plugin-${pluginId}-${item.action}`,
            pluginId,
            order: item.order ?? 0,
            disabled,
            declaredSide: bar,
            declaredGroup: group,
          })
        }
      }
    }
  }
  return items
}

/**
 * 按偏好计算某侧输出：
 * - 本组（偏好组覆盖后）+ 本侧可见（偏好显隐）的声明项：静态序在前、插件按 order（与旧 mergeGroup 同序）
 * - 跨侧移入项（声明在对侧、被用户显示到本侧）：统一追加本组尾部（静态序 + 插件 order）
 * - 无偏好时输出与历史 mergeGroup 逐项一致（默认显隐=声明侧、组=声明组、跨侧集合空）
 */
function buildSide(side: IconBarId): { top: MergedIconBarItem[]; bottom: MergedIconBarItem[] } {
  const build = (group: IconBarGroupId): MergedIconBarItem[] => {
    const ownStatic: SourceItem[] = []
    const ownPlugin: SourceItem[] = []
    const movedStatic: SourceItem[] = []
    const movedPlugin: SourceItem[] = []
    for (const item of collectAll()) {
      if (effectiveItemGroup(item.id, item.declaredGroup) !== group) continue
      if (!isSideVisible(item.id, side, item.declaredSide)) continue
      if (item.declaredSide === side) {
        ;(item.pluginId ? ownPlugin : ownStatic).push(item)
      } else {
        ;(item.pluginId ? movedPlugin : movedStatic).push(item)
      }
    }
    ownPlugin.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    movedPlugin.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    return [...ownStatic, ...ownPlugin, ...movedStatic, ...movedPlugin]
  }
  return { top: build('top'), bottom: build('bottom') }
}

export interface MergedIconBar {
  top: MergedIconBarItem[]
  bottom: MergedIconBarItem[]
}

export const mergedLeftBar = computed<MergedIconBar>(() => buildSide('left'))

export const mergedRightBar = computed<MergedIconBar>(() => buildSide('right'))

export function useIconBarRegistry() {
  return {
    mergedLeftBar,
    mergedRightBar,
    addIconBarContribution,
    removeIconBarContribution,
    setIconBarDisabled,
  }
}

/** 测试辅助：重置全部模块级状态（含偏好，保证 registry 单测基线干净） */
export function _resetIconBarRegistryForTest() {
  contributions.value = new Map()
  disabledPluginIds.value = new Set()
  _resetActivityBarPrefsForTest()
}

// ── 左/右栏空白右键勾选菜单（provider 注册，组件零菜单代码） ──
//
// 语义（2026-11-05 定调）：列表 = 全集（静态两侧 + 插件贡献，不按声明侧裁剪），
// 每项 ✓ = 该侧显示中；点击切换写 per-side 偏好（同一 icon 两侧可同时勾选 = 同显）。
// 按「上方组 / 下方组」两节展示（group 排序分节，渲染层按 group 边界画分隔线）。
function activityBarContainerMenuItems(side: IconBarId): DynamicMenuItem[] {
  const items: DynamicMenuItem[] = []
  collectAll().forEach((item, i) => {
    items.push({
      label: item.title,
      icon: item.icon,
      checked: isSideVisible(item.id, side, item.declaredSide),
      onSelect: () =>
        setSideVisible(item.id, side, !isSideVisible(item.id, side, item.declaredSide)),
      group: effectiveItemGroup(item.id, item.declaredGroup) === 'top' ? '0_top' : '1_bottom',
      order: i,
    })
  })
  return items
}
registerItemsProvider('activitybar/left/container/context', () => activityBarContainerMenuItems('left'))
registerItemsProvider('activitybar/right/container/context', () => activityBarContainerMenuItems('right'))

// ── icon 右键动作菜单（provider，按 args.targetId 供给） ──
//
// 语义（2026-11-05 定调）：宿主动作项 = 隐藏（本侧取消勾）/ 移到另一侧
// （本侧 false + 对侧 true 组合写）/ 移到上下方（组覆盖，全局单值）；
// label 带目标名（动态项特权）；插件贡献项同 location 并存（when 可用
// menuTargetId/menuTargetSide 按目标过滤）。targetId 不在全集（如内部 slots
// 条目）时返回空，菜单退化为插件贡献项。
function activityBarItemMenuItems(side: IconBarId, args?: Record<string, unknown>): DynamicMenuItem[] {
  const targetId = typeof args?.targetId === 'string' ? args.targetId : undefined
  if (!targetId) return []
  const item = collectAll().find((i) => i.id === targetId)
  if (!item) return []
  const other: IconBarId = side === 'left' ? 'right' : 'left'
  const group = effectiveItemGroup(item.id, item.declaredGroup)
  return [
    {
      label: `隐藏「${item.title}」`,
      onSelect: () => setSideVisible(item.id, side, false),
      group: '0_host',
      order: 0,
    },
    {
      label: side === 'left' ? '移到右栏（显示）' : '移到左栏（显示）',
      onSelect: () => {
        setSideVisible(item.id, side, false)
        setSideVisible(item.id, other, true)
      },
      group: '0_host',
      order: 10,
    },
    {
      label: group === 'top' ? '移到下方组' : '移到上方组',
      onSelect: () => setItemGroup(item.id, group === 'top' ? 'bottom' : 'top'),
      group: '0_host',
      order: 20,
    },
  ]
}
registerItemsProvider('activitybar/left/item/context', (args) => activityBarItemMenuItems('left', args))
registerItemsProvider('activitybar/right/item/context', (args) => activityBarItemMenuItems('right', args))
