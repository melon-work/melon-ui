/**
 * 设置注册表单例（声明式配置域注册中心）
 *
 * 设计依据：未公开的设计文档 §1.3
 *
 * 与 useCommandRegistry 的注册表范式对称：
 * - 模块级单例（顶层 registrations 数组 + byId Map）
 * - 各配置域在各自 composable 文件顶层调 settingsRegistry.register(...)，
 *   模块被 import 即注册；useSettings 初始化时注册表已就绪
 * - 重复 id 时 console.warn 并忽略（与 useCommandRegistry 一致，不抛错）
 *
 * 动态注册支持（插件 ui.settings 贡献点）：
 * - unregister 对称注销（插件 Unloaded 时清理，与 unregisterView 范式一致）
 * - version ref 响应式信号：register/unregister 时自增，getAll/getById 读取，
 *   使 SettingsTree/useSettingsSearch 等 computed 在动态增删后重算。
 *   内建域在 import 期注册（早于任何组件挂载），读取时机无行为变化。
 *
 * 实现说明：所有方法用独立函数实现（不用 this），避免解构后 this 丢失。
 */

import { ref } from 'vue'
import type { SettingsRegistration, SettingsRegistry } from './settings-types'

/** 模块级注册项列表（按注册顺序） */
const registrations: SettingsRegistration[] = []
/** 模块级 id 索引，O(1) 查询 */
const byId = new Map<string, SettingsRegistration>()
/** 注册表版本号：register/unregister 时自增；getAll/getById 读取以建立响应式依赖 */
const version = ref(0)

/**
 * 注册一个配置域；重复 id 时 console.warn 并忽略。
 *
 * 与 useCommandRegistry 一致：不抛错，开发期警告即可。
 */
function register(reg: SettingsRegistration): void {
  if (byId.has(reg.id)) {
    console.warn(`[settings] duplicate registration: ${reg.id}, ignored`)
    return
  }
  registrations.push(reg)
  byId.set(reg.id, reg)
  version.value++
}

/**
 * 注销一个配置域（插件 ui.settings Unloaded 对称清理）。
 *
 * 仅动态注册场景使用；内建域无注销方。落盘 section 不清理（与视图贡献一致，
 * 配置值随插件重装/重启恢复）。
 *
 * @returns 已注销 true；id 未注册 false
 */
function unregister(id: string): boolean {
  if (!byId.has(id)) return false
  byId.delete(id)
  const idx = registrations.findIndex((r) => r.id === id)
  if (idx >= 0) registrations.splice(idx, 1)
  version.value++
  return true
}

/**
 * 返回全部注册项，按 order 升序排序后的副本。
 * order 缺省为 0。
 *
 * 读取 version 建立响应式依赖（动态 register/unregister 后 computed 重算）。
 */
function getAll(): SettingsRegistration[] {
  void version.value
  return [...registrations].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

/**
 * 按 category 分组返回；组内保持 order 排序。
 * 内部调用 getAll() 保持排序一致。
 */
function getByCategory(): Map<string, SettingsRegistration[]> {
  const map = new Map<string, SettingsRegistration[]>()
  for (const r of getAll()) {
    if (!map.has(r.category)) map.set(r.category, [])
    map.get(r.category)!.push(r)
  }
  return map
}

/**
 * 按 id 查询注册项；未注册返回 undefined。
 *
 * 读取 version 建立响应式依赖（域被注销后 SettingsView 的 currentReg 变 undefined）。
 */
function getById(id: string): SettingsRegistration | undefined {
  void version.value
  return byId.get(id)
}

/** 设置注册表单例（与 useCommandRegistry 同范式，模块级单例导出） */
export const settingsRegistry: SettingsRegistry = {
  register,
  unregister,
  getAll,
  getByCategory,
  getById,
}
