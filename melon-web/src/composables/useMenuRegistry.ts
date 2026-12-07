// MenuRegistry —— 菜单/工具栏注册表（插件贡献点 v2）
//
// 设计依据：未公开的设计文档 §2.4
//
// 宿主骨架 = title-bar.json（menus 带稳定 id：file/edit/view/run/tools/help）。
// 插件贡献按 key 合并：
//  - 宿主菜单：静态项 → 分隔线 → 插件组（group 字母序，组间分隔线，组内按注册顺序）
//  - 专属一级菜单（$self + topLevelMenu）：插宿主菜单之后、「帮助」之前，内容驱动显示
//  - 工具栏：静态项后追加插件项（order 混排，v1 不支持分隔线）
// 生命周期：ContributionApplier 在插件 Running 时 addContribution、Unloaded 时
// removeContribution、Stopped/Error 时 setContributionDisabled（项置灰不点击）。

import { computed, ref } from 'vue'
import config from '@/config/title-bar.json'
import type { MenuGroup, MenuItem, ToolbarButton } from '@/types/config'

/** 宿主菜单稳定 id 集合（menus key 空间之一，另一个为保留字 "$self"） */
export const HOST_MENU_IDS = new Set(['file', 'edit', 'view', 'run', 'tools', 'help'])

/** 已解析的菜单贡献项（applier 负责把短 command id 拼成完整 action） */
export interface MenuContributionItem {
  label: string
  action: string
  group?: string
  /** 勾选态 when 表达式（与 title-bar.json MenuItem.checked 同语义，TitleBar 求值渲染 ✓） */
  checked?: string
}

/** 已解析的工具栏贡献项 */
export interface ToolbarContributionItem {
  icon: string
  title: string
  action: string
  order?: number
  variant?: string
}

export interface PluginMenuContribution {
  /** 宿主菜单 id → 贡献项 */
  menus?: Record<string, MenuContributionItem[]>
  /** 插件专属一级菜单（$self 已解析） */
  topMenu?: { title: string; items: MenuContributionItem[] }
  /** 工具栏贡献项 */
  toolbar?: ToolbarContributionItem[]
}

// pluginId → 贡献（含注册顺序，插件一级菜单按此排序）
const contributions = ref<Map<string, PluginMenuContribution>>(new Map())
const registrationOrder = new Map<string, number>()
let orderSeq = 0

/** Stopped/Error 插件 id 集合：其贡献项在合并输出中置灰 */
const disabledPluginIds = ref<Set<string>>(new Set())

export function addContribution(pluginId: string, contrib: PluginMenuContribution): void {
  const next = new Map(contributions.value)
  next.set(pluginId, contrib)
  contributions.value = next
  if (!registrationOrder.has(pluginId)) {
    registrationOrder.set(pluginId, orderSeq++)
  }
}

export function removeContribution(pluginId: string): void {
  if (!contributions.value.has(pluginId)) return
  const next = new Map(contributions.value)
  next.delete(pluginId)
  contributions.value = next
  registrationOrder.delete(pluginId)
}

/** 插件 Stopped/Error → true（贡献项置灰）；恢复 Running → false */
export function setContributionDisabled(pluginId: string, disabled: boolean): void {
  const next = new Set(disabledPluginIds.value)
  if (disabled) {
    next.add(pluginId)
  } else {
    next.delete(pluginId)
  }
  disabledPluginIds.value = next
}

/** 插件贡献项 → 渲染 MenuItem（合并期计算 disabled 置灰标记；checked 表达式透传，TitleBar 求值） */
function toRenderItems(pluginId: string, items: MenuContributionItem[]): MenuItem[] {
  const disabled = disabledPluginIds.value.has(pluginId)
  return items.map((c) => ({ label: c.label, action: c.action, checked: c.checked, disabled }))
}

/** 合并后的完整菜单组列表（宿主骨架 + 插件贡献；空组已过滤） */
export const mergedMenus = computed<MenuGroup[]>(() => {
  const host = (config.menus as MenuGroup[]).map((g) => {
    const items: MenuItem[] = [...(g.items || [])]
    // 各插件对该宿主菜单的贡献，按 group 字母序聚合（无 group 归 '' 最前）
    const groups = new Map<string, MenuItem[]>()
    for (const [pluginId, contrib] of contributions.value) {
      for (const c of contrib.menus?.[g.id ?? ''] || []) {
        const key = c.group ?? ''
        const list = groups.get(key) || []
        list.push(...toRenderItems(pluginId, [c]))
        groups.set(key, list)
      }
    }
    const sortedKeys = [...groups.keys()].sort()
    if (sortedKeys.length > 0) {
      items.push({ separator: true } as MenuItem)
      sortedKeys.forEach((key, i) => {
        if (i > 0) items.push({ separator: true } as MenuItem)
        items.push(...groups.get(key)!)
      })
    }
    return { ...g, items }
  })

  // 插件专属一级菜单：内容驱动（至少一个有效项），按注册顺序插「帮助」前
  const topMenus: MenuGroup[] = []
  for (const [pluginId, contrib] of contributions.value) {
    if (!contrib.topMenu || contrib.topMenu.items.length === 0) continue
    topMenus.push({
      id: `top:${pluginId}`,
      label: contrib.topMenu.title,
      items: toRenderItems(pluginId, contrib.topMenu.items),
    })
  }
  topMenus.sort(
    (a, b) =>
      (registrationOrder.get(a.id!.slice(4)) ?? 0) - (registrationOrder.get(b.id!.slice(4)) ?? 0),
  )
  const helpIdx = host.findIndex((g) => g.id === 'help')
  host.splice(helpIdx >= 0 ? helpIdx : host.length, 0, ...topMenus)

  // 内容驱动：空组不渲染（宿主菜单恒非空，插件一级菜单上面已保证非空，此处防御）
  return host.filter((g) => g.items.length > 0)
})

/** 合并后的工具栏按钮列表（静态项在前，插件项按 order 混排追加） */
export const mergedToolbar = computed<ToolbarButton[]>(() => {
  const pluginItems: ToolbarButton[] = []
  for (const [pluginId, contrib] of contributions.value) {
    const disabled = disabledPluginIds.value.has(pluginId)
    for (const t of contrib.toolbar || []) {
      pluginItems.push({
        icon: t.icon,
        title: t.title,
        action: t.action,
        variant: (t.variant as ToolbarButton['variant']) ?? 'default',
        order: t.order ?? 0,
        disabled,
      })
    }
  }
  pluginItems.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  return [...(config.toolbar as ToolbarButton[]), ...pluginItems]
})

export function useMenuRegistry() {
  return {
    mergedMenus,
    mergedToolbar,
    addContribution,
    removeContribution,
    setContributionDisabled,
  }
}

/** 测试辅助：重置全部模块级状态 */
export function _resetMenuRegistryForTest() {
  contributions.value = new Map()
  registrationOrder.clear()
  orderSeq = 0
  disabledPluginIds.value = new Set()
}
