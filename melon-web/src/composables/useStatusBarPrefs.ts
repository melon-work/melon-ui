// useStatusBarPrefs —— 状态栏段用户级偏好（段显隐）
//
// 模型：状态栏段（StatusBarAreaItem.id）只有显隐一个自由度（无左右移动/分组语义），
// 偏好 = hidden 列表（默认全部显示）。存储与 useActivityBarPrefs 同款：#core-config
// 独立 section（layout/statusbar，shared），整 section 幂等覆写，右键菜单为唯一入口。

import { ref } from 'vue'
import { configApi } from '@/api/config'

const SECTION = 'layout/statusbar'

/** 段 id 集合（仅记录隐藏项，默认显示） */
const hiddenIds = ref<Set<string>>(new Set())

/** 形状防御：畸形落盘（非 string 数组元素）丢弃 */
function normalize(raw: unknown): Set<string> {
  const out = new Set<string>()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  const hidden = (raw as Record<string, unknown>).hidden
  if (Array.isArray(hidden)) {
    for (const id of hidden) {
      if (typeof id === 'string') out.add(id)
    }
  }
  return out
}

function toPersist(): { hidden: string[] } {
  return { hidden: [...hiddenIds.value] }
}

/**
 * 启动加载（useBarPrefsBoot 在连接就绪后调用一次）。
 * 失败保持空偏好（全部段显示），不阻塞启动。
 */
export async function loadStatusBarPrefs(): Promise<void> {
  try {
    const raw = await configApi.get(SECTION, 'shared')
    hiddenIds.value = normalize(raw)
  } catch (e) {
    console.warn('[statusbar-prefs] load failed, fallback to defaults', e)
    hiddenIds.value = new Set()
  }
}

/** 单次失败仅 warn（本地已生效），下次写操作整 section 重试全量 */
async function persist(): Promise<void> {
  try {
    await configApi.set(SECTION, toPersist(), 'shared')
  } catch (e) {
    console.warn('[statusbar-prefs] persist failed (will retry on next write)', e)
  }
}

/** 段是否显示：不在 hidden 集合即显示 */
export function isSegmentVisible(id: string): boolean {
  return !hiddenIds.value.has(id)
}

/** 设置段显隐（本地即时生效 + 落盘） */
export function setSegmentVisible(id: string, visible: boolean): void {
  const next = new Set(hiddenIds.value)
  if (visible) {
    next.delete(id)
  } else {
    next.add(id)
  }
  hiddenIds.value = next
  void persist()
}

/** 清空全部偏好（恢复全部段显示） */
export async function resetStatusBarPrefs(): Promise<void> {
  hiddenIds.value = new Set()
  try {
    await configApi.delete(SECTION, 'shared')
  } catch (e) {
    console.warn('[statusbar-prefs] reset failed', e)
  }
}

// ── 测试辅助 ──

export function _setStatusBarPrefsForTest(raw: unknown): void {
  hiddenIds.value = normalize(raw)
}

export function _resetStatusBarPrefsForTest(): void {
  hiddenIds.value = new Set()
}
