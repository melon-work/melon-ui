// 视图上下文快捷键注册表
//
// 设计依据：未公开的设计文档 §2.1
//
// 落地 未公开的设计文档 阶段 3：视图组件在 onMounted 时注册
// 自己的上下文快捷键（如 terminal 的 Ctrl+C 复制 / 发送 SIGINT），App.vue
// 的全局 keydown 监听器优先派发给当前聚焦视图，未消费才走全局 matchShortcut。
//
// 注册表为模块级 Map 单例（与 useCommandRegistry 同模式），不依赖 Vue 响应式：
// - 命令面板搜索通过 listAllViewContextBindings() 读取当前注册表快照
// - 视图上下文绑定硬编码在视图组件 onMounted 中，不支持用户自定义（设计约束 3）

import { eventMatchesShortcut } from '@/utils/shortcut'

export interface ViewContextBinding {
  viewId: string
  actionId: string // 绑定标识，如 "terminal.copy"
  label: string // 显示名称，如 "复制"
  description?: string // 可选描述（命令面板展示）
  shortcut: string // 快捷键字符串，如 "Ctrl+C"
  handler: (e: KeyboardEvent) => boolean // 返回 true=已消费，false=冒泡到全局
}

// 视图上下文绑定注册表：viewId → bindings[]
const viewContextMap = new Map<string, ViewContextBinding[]>()

/**
 * 注册视图上下文绑定。视图组件 onMounted 时调用。
 * 重复注册同一 viewId+actionId 会覆盖（幂等），方便组件重挂载时刷新闭包。
 */
export function registerViewContextBindings(viewId: string, bindings: ViewContextBinding[]): void {
  const existing = viewContextMap.get(viewId) || []
  for (const b of bindings) {
    const idx = existing.findIndex((e) => e.actionId === b.actionId)
    if (idx >= 0) existing[idx] = b
    else existing.push(b)
  }
  viewContextMap.set(viewId, existing)
}

/**
 * 取消注册视图上下文绑定。视图组件 onUnmounted 时调用。
 */
export function unregisterViewContextBindings(viewId: string): void {
  viewContextMap.delete(viewId)
}

/**
 * 派发视图上下文快捷键。返回 true=已消费，false=未消费（应冒泡到全局）。
 *
 * 遍历该 viewId 的全部绑定，按注册顺序匹配；首个 handler 返回 true 即停止。
 */
export function dispatchViewContextBinding(viewId: string, event: KeyboardEvent): boolean {
  const bindings = viewContextMap.get(viewId)
  if (!bindings) return false
  for (const b of bindings) {
    if (eventMatchesShortcut(event, b.shortcut)) {
      const consumed = b.handler(event)
      if (consumed) return true
    }
  }
  return false
}

/**
 * 列出所有视图上下文绑定（命令面板搜索用）。
 * 返回扁平化的绑定数组快照。
 */
export function listAllViewContextBindings(): ViewContextBinding[] {
  const all: ViewContextBinding[] = []
  for (const bindings of viewContextMap.values()) {
    all.push(...bindings)
  }
  return all
}
