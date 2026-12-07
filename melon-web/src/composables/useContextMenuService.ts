// ContextMenuService —— 统一右键菜单渲染服务（phase15 15B）
//
// 设计依据：未公开的设计文档 §1.4
//          未公开的设计文档 D7
//
// 全局唯一打开状态 + 单开互斥（打开新菜单自动替换旧菜单）；
// ContextMenuHost.vue（App.vue 挂载一次）消费 menuState 渲染单例浮层。
// openMenu 即时调用 registry.getItems 快照 items——菜单定格，键后续变化不影响已开菜单（D4）。
// 空菜单抑制：求值后 items 为空 → 不打开（零项 location 不弹空菜单框，§3 评审 D4）。

import { ref, type Ref } from 'vue'
import { getItems, type DynamicMenuItem, type ResolvedMenuItem } from '@/composables/useContextMenuRegistry'

export interface OpenMenuRequest {
  x: number
  y: number
  locationId: string
  /** 命中语义（node/tab/...，JSON 可序列化），点击时经 cmd-action params.args 透传给命令 */
  args?: Record<string, unknown>
  /** 宿主函数式动态项（打开瞬间构建，随该次打开定格） */
  dynamicItems?: DynamicMenuItem[]
}

export type MenuState = OpenMenuRequest & { items: ResolvedMenuItem[] }

const state = ref<MenuState | null>(null)

/**
 * 打开菜单（单开互斥：打开新菜单先关旧的）。
 * 瞬时键规范（未公开的设计文档 §2.4）：宿主在调用前先 setContext 瞬时键（如 resourceIsFolder）。
 * req.args 透传 getItems：派生 menuTargetId/menuTargetSide 注入 when/checked 求值，
 * 并作为 provider 入参（右键目标上下文）。
 */
export function openMenu(req: OpenMenuRequest): void {
  const items = getItems(req.locationId, req.dynamicItems, req.args)
  if (items.length === 0) return // 空菜单抑制
  state.value = { ...req, items }
}

/** 关闭菜单（Escape/外点/滚动关闭由 Host 调用） */
export function closeMenu(): void {
  state.value = null
}

export const menuState: Readonly<Ref<MenuState | null>> = state

export function useContextMenuService() {
  return { openMenu, closeMenu, menuState }
}

/** 测试辅助：重置模块级状态 */
export function _resetContextMenuServiceForTest(): void {
  state.value = null
}
