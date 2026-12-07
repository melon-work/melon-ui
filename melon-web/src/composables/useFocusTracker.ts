// 焦点追踪器：追踪当前聚焦的视图 ID
//
// 设计依据：未公开的设计文档 §2.2
//
// 通过 document 级 focusin/focusout 事件委托，基于 DOM 元素的 data-view-id 属性
// 追踪焦点当前归属的视图。App.vue handleKeydown 据此优先派发视图上下文快捷键。
//
// 各视图组件的根元素需添加 :data-view-id="viewId" 属性（如 TerminalView、EditorView）。
// 视图上下文绑定注册见 useViewContextRegistry。

import { ref } from 'vue'

// 当前聚焦的视图 ID（null = 焦点不在任何已标记视图内）
const focusedViewId = ref<string | null>(null)

/**
 * 设置当前聚焦的视图 ID。
 * 由 initFocusTracker 的事件委托调用，也可供测试直接注入。
 */
export function setFocusedViewId(viewId: string | null): void {
  focusedViewId.value = viewId
}

/**
 * 获取当前聚焦的视图 ID（响应式 ref 语义，供 setup 内 watch/computed 使用）。
 */
export function getFocusedViewId(): string | null {
  return focusedViewId.value
}

/** 响应式 ref，供需要响应焦点变化的地方 import 直接 watch。 */
export const focusedViewIdRef = focusedViewId

/**
 * 在 App.vue onMounted 中调用，注册全局 focusin/focusout 事件委托。
 * 基于 data-view-id 属性追踪焦点归属。
 *
 * @returns 清理函数，在 onUnmounted 中调用以移除事件监听
 */
export function initFocusTracker(): () => void {
  function findViewId(target: EventTarget | null): string | null {
    const el = target as HTMLElement | null
    if (!el) return null
    const viewEl = el.closest?.('[data-view-id]') as HTMLElement | null
    if (!viewEl) return null
    return viewEl.dataset.viewId || null
  }

  function handleFocusIn(e: FocusEvent) {
    const viewId = findViewId(e.target)
    if (viewId) setFocusedViewId(viewId)
  }

  function handleFocusOut(_e: FocusEvent) {
    // 延迟检查：焦点可能立即移到同一视图内的另一个元素（focusout → focusin 连续触发），
    // 此时 document.activeElement 已是新焦点，据此重新计算归属视图。
    // 若新焦点不在任何已标记视图内，则清空。
    setTimeout(() => {
      const viewId = findViewId(document.activeElement)
      setFocusedViewId(viewId)
    }, 0)
  }

  document.addEventListener('focusin', handleFocusIn)
  document.addEventListener('focusout', handleFocusOut)

  return () => {
    document.removeEventListener('focusin', handleFocusIn)
    document.removeEventListener('focusout', handleFocusOut)
  }
}
