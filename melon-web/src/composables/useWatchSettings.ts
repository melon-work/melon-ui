/**
 * useWatchSettings composable —— 文件监听（fs/watch 排除）L3 全局差量配置域
 *
 * 设计依据：未公开的设计文档 §6.3（前端设置入口）
 *
 * 职责：
 * 1. apply handler：配置保存/加载后自动调 workspace/refreshWatchers 重建
 *    watcher——L3 变更即时生效，用户无感知（弥补 #core-config 无通知机制）
 * 2. 响应式状态 watchSettings：由 loadWatchSettings 写入，直接消费方使用
 *
 * 域声明在 src/config/settings/watch.json（builtin-settings loader 注册：
 * category=files、scope=global，设置面板"文件监听"分区自动渲染 tag 列表字段）。
 *
 * 存储映射：#core-config Shared section `core.watch`（{add, remove} 差量，§7.1）。
 * scope 固定 global（不用设置体系的工作区覆盖）：项目级差量是 L2 的职责
 * （{project}/.melon/settings.json，经 workspace/setWatchExclude 写入），
 * 若 L3 同时启用工作区覆盖会出现两套"项目级"语义打架（§6.3 scope 说明）。
 */

import { ref, type Ref } from 'vue'
import { useSettings } from './useSettings'
import { configApi } from '@/api/config'
import { rpcClient } from '@/api/client'

/** 域 id（同时是 #core-config section 名，写入 shared/core.watch.json） */
const WATCH_DOMAIN = 'core.watch'

/** L3 全局 watch 配置（§7.1 扩展：差量 + 策略字段） */
export interface WatchSettingsValue {
  add: string[]
  remove: string[]
  /** L1 开关：是否参考 .gitignore 内容排除监听（默认 false：
   *  gitignore 是版本管理语义，不等于监听排除语义——日志/引入包等
   *  gitignore 内容的变化默认仍推送）。null = 未配置（用后端默认 false） */
  useGitignore?: boolean | null
  /** L0 内置排除集（默认 [".git/", ".melon/"]；空数组 = 完全不内置排除）。
   *  null = 未配置（用后端默认） */
  builtin?: string[] | null
}

// ── 模块级响应式状态 ──

/** 文件监听 L3 配置响应式状态（由 loadWatchSettings / saveWatchSettings 写入） */
const watchSettings: Ref<WatchSettingsValue> = ref<WatchSettingsValue>({
  add: [],
  remove: [],
  useGitignore: null,
  builtin: null,
})

// ── refreshWatchers：L3 变更生效链路 ──

/**
 * 触发后端重合成 + watcher 重建（workspace/refreshWatchers）。
 *
 * rootPath 省略 = 调用者当前工作区（契约 §6.2）；未打开工作区时后端报
 * ERR_INVALID_PARAMS——此处静默降级（warn）：工作区打开后 ensureAllConfigsLoaded
 * 会再次触发 apply，届时重试。
 */
async function refreshWatchers(): Promise<void> {
  try {
    await rpcClient.call('#core-workspace', 'workspace/refreshWatchers', {})
  } catch (e) {
    console.warn('[watch-settings] refreshWatchers failed:', e)
  }
}

// ── apply handler ──

/**
 * 应用文件监听配置（useSettings apply 注册表回调）。
 *
 * L3 变更保存/加载后自动调 refreshWatchers；后端对"序列未变化"的重建有
 * 节流（§4.7），幂等多余调用无害。fire-and-forget：不阻塞 setDomain 流程。
 */
function applyWatchSettings(): void {
  void refreshWatchers()
}

// 模块初始化：注册 apply handler
useSettings().registerApply(WATCH_DOMAIN, applyWatchSettings)

// ── 内部工具 ──

/** 归一化 section 值：非对象/缺字段/类型不符时回退默认或过滤；策略字段非法时置 null（未配置语义） */
function normalizeWatchValue(val: unknown): WatchSettingsValue {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    return { add: [], remove: [] }
  }
  const v = val as Record<string, unknown>
  const pickStrings = (x: unknown): string[] =>
    Array.isArray(x) ? x.filter((p): p is string => typeof p === 'string') : []
  return {
    add: pickStrings(v.add),
    remove: pickStrings(v.remove),
    useGitignore: typeof v.useGitignore === 'boolean' ? v.useGitignore : null,
    builtin: Array.isArray(v.builtin) ? pickStrings(v.builtin) : null,
  }
}

// ── 对外 API ──

/**
 * 从 #core-config Shared section `core.watch` 加载 L3 差量，写入 watchSettings。
 *
 * section 不存在（null）→ 全默认 {add: [], remove: []}。
 *
 * @returns 归一化后的差量值（与 watchSettings.value 同引用）
 */
async function loadWatchSettings(): Promise<WatchSettingsValue> {
  const val = await configApi.get(WATCH_DOMAIN, 'shared')
  watchSettings.value = normalizeWatchValue(val)
  return watchSettings.value
}

/**
 * 保存 L3 差量到 Shared section `core.watch`（整体覆盖），并触发 refreshWatchers
 * 使当前已打开工作区的 watcher 立即重建生效。同时更新本地响应式状态。
 *
 * @param value 完整差量值（add/remove 均为 string[]）
 */
async function saveWatchSettings(value: WatchSettingsValue): Promise<void> {
  await configApi.set(WATCH_DOMAIN, value, 'shared')
  watchSettings.value = normalizeWatchValue(value)
  await refreshWatchers()
}

/**
 * useWatchSettings composable 入口。
 *
 * 返回 { watchSettings, loadWatchSettings, saveWatchSettings, refreshWatchers }：
 * - watchSettings：响应式状态，结构 { add: string[], remove: string[] }
 * - loadWatchSettings：从 shared/core.watch 读取（null → 全默认）
 * - saveWatchSettings：整体覆盖写入 shared/core.watch 并刷新 watcher
 * - refreshWatchers：单独触发 watcher 重建（一般无需直接调用）
 */
export function useWatchSettings() {
  return { watchSettings, loadWatchSettings, saveWatchSettings, refreshWatchers }
}
