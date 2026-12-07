// 用户自定义快捷键（配置驱动）
//
// 设计依据：未公开的设计文档 §3 + 未公开的设计文档 §4.4 + §6.3
//
// 范式参照 useSnippets / loadTokenizers（monaco-setup.ts）：
// - 默认值来源：commands.json 的 shortcut 字段（运行时读，保留此特性）
// - 用户覆盖来源：#core-config keybindings/default section（shared scope）
// - 合并策略：用户覆盖 > commands.json 默认；null = 禁用该命令快捷键
// - 预置函数：ensureBuiltinKeybindings（首次启动写入空覆盖表，前端侧兜底）
// - 加载函数：loadKeybindings（从 configApi 读取覆盖表并合并）
//
// 阶段7 改造：迁移到统一四步骨架，接入 useSettings 分发中心。
// - keybindings/default 域 schema 注册到 settingsRegistry（模块加载时即注册）
// - 删自有 onNotification('config/changed')，改由分发中心统一驱动
// - apply 内聚：registerApply('keybindings/default', handler) 由 useSettings.triggerApply 驱动
// - setKeybinding/resetKeybinding 经 useSettings.setDomain（schema 校验 + 整体覆盖 + apply）
// - 保留 DEFAULT 来源特性：schema.default = { overrides: {} }（空覆盖表 = 全部走 commands.json 默认）

import { ref } from 'vue'
import { configApi } from '@/api/config'
import { listCommands } from '@/composables/useCommandRegistry'
import { settingsRegistry } from './settings-registry'
import type { SettingFieldSchema } from './settings-types'
import { useSettings } from './useSettings'

// ── keybindings/default 域 schema 注册（未公开的设计文档 §6.3，模块加载时即注册）──

const keybindingsSchema: Record<string, SettingFieldSchema> = {
  overrides: {
    type: 'object',
    default: {},
    description: '命令快捷键覆盖表 { commandId: shortcut | null }',
  },
}

settingsRegistry.register({
  id: 'keybindings/default',
  label: '快捷键',
  category: 'keybindings',
  scope: 'global', // 快捷键全局
  schema: keybindingsSchema,
})

// 用户覆盖表：commandId → shortcut | null（null 表示禁用）
const overrides = ref<Record<string, string | null>>({})

// 合并后的最终快捷键表（响应式）：commandId → shortcut
const mergedKeybindings = ref<Record<string, string>>({})

const KEYBINDINGS_SECTION = 'keybindings/default'

/**
 * 预置 keybindings/default section（前端侧兜底）。
 *
 * 前端侧兜底预置：若后端 #core-config 未预置该 section，前端主动写入空覆盖表。
 * 已存在不覆盖（保留用户自定义）。后端 #core-config 不预置任何业务 section。
 */
export async function ensureBuiltinKeybindings(): Promise<void> {
  try {
    const existing = await configApi.get(KEYBINDINGS_SECTION, 'shared')
    if (existing !== null) return // 已存在（用户自定义或之前预置过），不覆盖
    await configApi.set(KEYBINDINGS_SECTION, { overrides: {} }, 'shared')
  } catch (err) {
    console.warn('[useKeybindings] ensureBuiltinKeybindings failed:', err)
  }
}

/**
 * 从 #core-config 加载用户覆盖表（经 useSettings 三层合并）并触发 apply。
 *
 * 阶段7 改造：改为调用 useSettings().loadDomain + triggerApply，
 * 由 apply handler 写入 overrides.value + rebuildMerged。
 */
export async function loadKeybindings(): Promise<void> {
  try {
    const settings = useSettings()
    const merged = await settings.loadDomain(KEYBINDINGS_SECTION)
    settings.triggerApply(KEYBINDINGS_SECTION, merged)
  } catch (err) {
    console.warn('[useKeybindings] loadKeybindings failed:', err)
    overrides.value = {}
    rebuildMerged()
  }
}

/**
 * 重载快捷键（config/changed 触发时调用）。
 *
 * 只读重载：仅从 #core-config 读取并合并，禁止反向写入，避免与 config/set 形成循环更新。
 * 阶段7：分发中心统一驱动 config/changed，本函数保留为独立调用入口（向后兼容）。
 */
export async function reloadKeybindings(): Promise<void> {
  await loadKeybindings()
}

/**
 * 合并 commands.json 默认 + 用户覆盖 → mergedKeybindings。
 * 用户覆盖 null = 禁用（删除该条目）；非空字符串 = 覆盖默认值。
 */
function rebuildMerged(): void {
  const merged: Record<string, string> = {}
  // 1. 从 commands.json 读取默认值
  for (const cmd of listCommands()) {
    if (cmd.shortcut) {
      merged[cmd.id] = cmd.shortcut
    }
  }
  // 2. 用户覆盖（null = 禁用，删除该条目；字符串 = 覆盖）
  for (const [cmdId, shortcut] of Object.entries(overrides.value)) {
    if (shortcut === null) {
      delete merged[cmdId]
    } else {
      merged[cmdId] = shortcut
    }
  }
  mergedKeybindings.value = merged
}

/**
 * 获取合并后的最终快捷键表（供 useCommandRegistry.matchShortcut 查询）。
 */
export function getMergedKeybindings(): Record<string, string> {
  return mergedKeybindings.value
}

/**
 * 设置单条快捷键覆盖（经 useSettings.setDomain，schema 校验 + 整体覆盖 + apply）。
 * 传 null 表示禁用该命令的快捷键。
 *
 * setDomain 内部触发 apply（triggerApply），apply handler 会刷新 overrides.value + rebuildMerged。
 */
export async function setKeybinding(cmdId: string, shortcut: string | null): Promise<void> {
  overrides.value = { ...overrides.value, [cmdId]: shortcut }
  await useSettings().setDomain(
    KEYBINDINGS_SECTION,
    { overrides: overrides.value },
    'global',
  )
}

/**
 * 重置单条快捷键为默认值（删除用户覆盖）。
 *
 * setDomain 内部触发 apply（triggerApply），apply handler 会刷新 overrides.value + rebuildMerged。
 */
export async function resetKeybinding(cmdId: string): Promise<void> {
  const next = { ...overrides.value }
  delete next[cmdId]
  overrides.value = next
  await useSettings().setDomain(
    KEYBINDINGS_SECTION,
    { overrides: overrides.value },
    'global',
  )
}

/**
 * 查找快捷键冲突（同一快捷键绑定多个命令）。
 */
export function findConflicts(): Array<{ shortcut: string; commandIds: string[] }> {
  const shortcutToCommands = new Map<string, string[]>()
  for (const [cmdId, shortcut] of Object.entries(mergedKeybindings.value)) {
    if (!shortcutToCommands.has(shortcut)) shortcutToCommands.set(shortcut, [])
    shortcutToCommands.get(shortcut)!.push(cmdId)
  }
  return Array.from(shortcutToCommands.entries())
    .filter(([, ids]) => ids.length > 1)
    .map(([shortcut, commandIds]) => ({ shortcut, commandIds }))
}

// ── 注册 apply handler 到 useSettings（apply 内聚，未公开的设计文档 §4.4）──
//
// 由 useSettings.triggerApply('keybindings/default', merged) 驱动，在以下场景触发：
// - loadKeybindings：loadDomain 后 triggerApply
// - setKeybinding/resetKeybinding：setDomain 内部 loadDomain + triggerApply
// - 分发中心：config/changed 广播到达时 loadDomain + triggerApply
// - ensureAllConfigsLoaded：ensure + loadDomain + triggerApply
//
// apply handler 职责：
// 1. 写入 overrides.value（从 merged.overrides，空覆盖表兜底）
// 2. rebuildMerged（合并 commands.json 默认 + 用户覆盖 → mergedKeybindings）
useSettings().registerApply(KEYBINDINGS_SECTION, (merged: Record<string, unknown>) => {
  const m = merged as { overrides?: Record<string, string | null> } | null
  overrides.value = m?.overrides ?? {}
  rebuildMerged()
})
