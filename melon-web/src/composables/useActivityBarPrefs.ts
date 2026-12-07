// useActivityBarPrefs —— 左/右图标栏用户级偏好（每侧显隐 + 组覆盖）
//
// 模型（与 useIconBarRegistry 联动，设计定调 2026-11-05）：
// - 每个 icon 条目在左/右栏各有一个独立显示状态，默认 = 声明侧显示、对侧不显示；
//   visibility 仅记录用户改过的 (id, side) delta——同一 icon 两侧同时显示合法，
//   「移动到对侧」= 本侧 false + 对侧 true 的组合写，无独立"移动"概念。
// - 组归属（top/bottom）是条目全局属性（主/辅功能定位不随放哪侧改变），
//   groupOverrides 记录用户覆盖，缺省按声明组。
// - 存储走 #core-config 独立 section（layout/activitybar，shared scope，仅全局），
//   不经 settingsRegistry：开放键 map 超出 SettingFieldSchema（预声明一级键）表达力，
//   右键菜单为唯一写入入口（设置页表单化待后续按需立项）。
// - 落盘为整 section 幂等覆写：单次失败仅 warn（本地已生效），下次任一写操作
//   自动带上全量状态重试；插件卸载残留条目无副作用（合并期条目不存在即不渲染）。

import { ref } from 'vue'
import { configApi } from '@/api/config'

export type IconBarSide = 'left' | 'right'
export type IconBarGroupId = 'top' | 'bottom'

export interface ActivityBarPrefs {
  /** iconId → 每侧显隐 delta（未记录侧按声明侧默认） */
  visibility: Record<string, Partial<Record<IconBarSide, boolean>>>
  /** iconId → 组覆盖（全局单值，不分侧） */
  groupOverrides: Record<string, IconBarGroupId>
}

/** 独立 section：不与 layout 设置域同名（config/changed 分发中心按注册域精确路由，无耦合） */
const SECTION = 'layout/activitybar'

/** 偏好状态（registry 的 merged computed 消费，读侧经 isSideVisible/effectiveItemGroup） */
const prefs = ref<ActivityBarPrefs>({ visibility: {}, groupOverrides: {} })

/** 形状防御：读取值归一化，手改落盘 JSON 的畸形字段丢弃不致命 */
function normalize(raw: unknown): ActivityBarPrefs {
  if (!raw || typeof raw !== 'object') return { visibility: {}, groupOverrides: {} }
  const src = raw as Record<string, unknown>
  const visibility: ActivityBarPrefs['visibility'] = {}
  const vis = src.visibility
  if (vis && typeof vis === 'object' && !Array.isArray(vis)) {
    for (const [id, sides] of Object.entries(vis as Record<string, unknown>)) {
      if (!sides || typeof sides !== 'object' || Array.isArray(sides)) continue
      const entry: Partial<Record<IconBarSide, boolean>> = {}
      if (typeof (sides as Record<string, unknown>).left === 'boolean') {
        entry.left = (sides as Record<string, unknown>).left as boolean
      }
      if (typeof (sides as Record<string, unknown>).right === 'boolean') {
        entry.right = (sides as Record<string, unknown>).right as boolean
      }
      if (entry.left !== undefined || entry.right !== undefined) visibility[id] = entry
    }
  }
  const groupOverrides: ActivityBarPrefs['groupOverrides'] = {}
  const grp = src.groupOverrides
  if (grp && typeof grp === 'object' && !Array.isArray(grp)) {
    for (const [id, g] of Object.entries(grp as Record<string, unknown>)) {
      if (g === 'top' || g === 'bottom') groupOverrides[id] = g
    }
  }
  return { visibility, groupOverrides }
}

/**
 * 启动加载（useBarPrefsBoot 在连接就绪后调用一次）。
 * 失败保持空偏好（全部按声明默认渲染），不阻塞启动。
 */
export async function loadActivityBarPrefs(): Promise<void> {
  try {
    const raw = await configApi.get(SECTION, 'shared')
    prefs.value = normalize(raw)
  } catch (e) {
    console.warn('[activitybar-prefs] load failed, fallback to defaults', e)
    prefs.value = { visibility: {}, groupOverrides: {} }
  }
}

/** 整 section 幂等覆写；失败仅 warn（本地已生效，下次写操作自动重试全量） */
async function persist(): Promise<void> {
  try {
    await configApi.set(SECTION, prefs.value, 'shared')
  } catch (e) {
    console.warn('[activitybar-prefs] persist failed (will retry on next write)', e)
  }
}

/** 设置某条目在某侧的显示状态（本地即时生效 + 落盘） */
export function setSideVisible(id: string, side: IconBarSide, visible: boolean): void {
  const visibility = { ...prefs.value.visibility }
  visibility[id] = { ...(visibility[id] || {}), [side]: visible }
  prefs.value = { ...prefs.value, visibility }
  void persist()
}

/** 覆盖条目组归属（top/bottom，全局单值） */
export function setItemGroup(id: string, group: IconBarGroupId): void {
  const groupOverrides = { ...prefs.value.groupOverrides, [id]: group }
  prefs.value = { ...prefs.value, groupOverrides }
  void persist()
}

/** 条目在某侧是否显示：用户 delta 覆盖 > 声明侧默认（未记录侧 = declaredSide === side） */
export function isSideVisible(id: string, side: IconBarSide, declaredSide: IconBarSide): boolean {
  const delta = prefs.value.visibility[id]
  const v = delta?.[side]
  return v === undefined ? declaredSide === side : v
}

/** 条目生效组：用户覆盖 > 声明组 */
export function effectiveItemGroup(id: string, declaredGroup: IconBarGroupId): IconBarGroupId {
  return prefs.value.groupOverrides[id] ?? declaredGroup
}

/** 清空全部偏好（恢复声明默认布局） */
export async function resetActivityBarPrefs(): Promise<void> {
  prefs.value = { visibility: {}, groupOverrides: {} }
  try {
    await configApi.delete(SECTION, 'shared')
  } catch (e) {
    console.warn('[activitybar-prefs] reset failed', e)
  }
}

// ── 测试辅助 ──

/** 直接注入偏好状态（不发 RPC；registry 单测用） */
export function _setActivityBarPrefsForTest(p: unknown): void {
  prefs.value = normalize(p)
}

export function _resetActivityBarPrefsForTest(): void {
  prefs.value = { visibility: {}, groupOverrides: {} }
}
