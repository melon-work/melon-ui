// useTitleBarPrefs —— 标题栏 areas 条目用户级偏好（显隐）
//
// 模型（2026-11-06 拍板）：标题栏 areas 条目（静态 title-bar.json + 插件
// titleBar.areas 贡献）只有显隐一个自由度；**统一勾选菜单为唯一入口**
// （titlebar/container/context 空白右键），per-item 右键明确不做——
// areas 是有内部交互的完整组件，右键留给组件自己。
// 存储与 useStatusBarPrefs 同款：#core-config 独立 section（layout/titlebar，
// shared），hidden 列表（默认全部显示），整 section 幂等覆写。

import { ref } from 'vue'
import { configApi } from '@/api/config'

const SECTION = 'layout/titlebar'

/** areas 条目 id 集合（仅记录隐藏项，默认显示） */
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
 * 失败保持空偏好（全部条目显示），不阻塞启动。
 */
export async function loadTitleBarPrefs(): Promise<void> {
  try {
    const raw = await configApi.get(SECTION, 'shared')
    hiddenIds.value = normalize(raw)
  } catch (e) {
    console.warn('[titlebar-prefs] load failed, fallback to defaults', e)
    hiddenIds.value = new Set()
  }
}

/** 单次失败仅 warn（本地已生效），下次写操作整 section 重试全量 */
async function persist(): Promise<void> {
  try {
    await configApi.set(SECTION, toPersist(), 'shared')
  } catch (e) {
    console.warn('[titlebar-prefs] persist failed (will retry on next write)', e)
  }
}

/** 条目是否显示：不在 hidden 集合即显示 */
export function isTitleBarItemVisible(id: string): boolean {
  return !hiddenIds.value.has(id)
}

/** 设置条目显隐（本地即时生效 + 落盘） */
export function setTitleBarItemVisible(id: string, visible: boolean): void {
  const next = new Set(hiddenIds.value)
  if (visible) {
    next.delete(id)
  } else {
    next.add(id)
  }
  hiddenIds.value = next
  void persist()
}

/** 清空全部偏好（恢复全部条目显示） */
export async function resetTitleBarPrefs(): Promise<void> {
  hiddenIds.value = new Set()
  try {
    await configApi.delete(SECTION, 'shared')
  } catch (e) {
    console.warn('[titlebar-prefs] reset failed', e)
  }
}

// ── 测试辅助 ──

export function _setTitleBarPrefsForTest(raw: unknown): void {
  hiddenIds.value = normalize(raw)
}

export function _resetTitleBarPrefsForTest(): void {
  hiddenIds.value = new Set()
}
