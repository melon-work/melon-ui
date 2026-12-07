import type { ViewTarget, ViewActionPayload } from '@/types/config'

const VIEW_TARGETS: readonly string[] = ['left', 'right', 'bottom-left', 'bottom-right', 'dialog', 'main']

/** 面板区 target（图标栏点击语义分界：面板区 toggle 可收回；main/dialog 为 open 聚焦） */
export const PANEL_TARGETS: readonly ViewTarget[] = ['left', 'right', 'bottom-left', 'bottom-right']

/**
 * 解析 action 字符串 `view:{viewId}` / `view:{viewId}:{target}`（未公开的设计文档 §3.2）
 * 非 view: 前缀或 viewId 为空返回 null；target 段非法视为未指定
 */
export function parseViewAction(action: string): { viewId: string; target?: ViewTarget } | null {
  if (!action.startsWith('view:')) return null
  const [viewId, targetPart] = action.slice(5).split(':')
  if (!viewId) return null
  const target = VIEW_TARGETS.includes(targetPart) ? (targetPart as ViewTarget) : undefined
  return { viewId, target }
}

/**
 * 图标栏点击语义（未公开的设计文档 §3.2）：有效 target = 显式 target ?? defaultTarget ?? 本栏区域
 * - 有效 target 属本栏管辖面板区域 → toggle（再点收起）
 * - 其他区域（main/dialog/对面板）→ open（singleton 复用聚焦）
 */
export function resolveIconBarClick(
  parsed: { viewId: string; target?: ViewTarget },
  defaultTarget: ViewTarget | undefined,
  ownTargets: readonly ViewTarget[],
): ViewActionPayload {
  const effectiveTarget = parsed.target ?? defaultTarget ?? ownTargets[0]
  return {
    viewId: parsed.viewId,
    action: ownTargets.includes(effectiveTarget) ? 'toggle' : 'open',
    target: effectiveTarget,
  }
}
