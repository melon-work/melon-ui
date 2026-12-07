/**
 * settings-context —— 配置上下文（配置中心的全局上下文镜像）
 *
 * 设计依据：未公开的设计文档 §2-3
 *
 * 职责：把 settings 中枢加载/变更的配置值全量镜像为 ${domain}.${field} → value
 * 的响应式键值存储，作为 when/checked 表达式的配置侧求值输入。
 *
 * 与瞬态上下文键（useContextKeys）的分工：
 * - 瞬态键：记录"正在发生什么"（焦点/选区/tabCount），会话内瞬态不持久化，裸标识符命名
 * - 配置键：记录"配置是什么"（全部设置项），持久化真相源在设置系统，键恒含点号（域名.字段）
 *   —— 点号命名空间保留给配置，两 store 键名天然无碰撞
 *
 * 镜像点：useSettings.loadDomain（合并值唯一产出咽喉；setDomain/分发中心/ensure 均经它）。
 * object/array 字段不进上下文（when 求值器不支持），跳过并 dev warn。
 */

import { reactive } from 'vue'
import type { ContextKeyValue } from './useContextKeys'
import { snapshot as contextKeysSnapshot, contextKeysState } from './useContextKeys'
import { settingsRegistry } from './settings-registry'
import type { SettingFieldSchema } from './settings-types'

/** 配置上下文响应式存储（键 = `${domain}.${field}`） */
const store: Record<string, ContextKeyValue> = reactive({})

/** 已 warn 过的跳过字段（避免每次 load 重复刷屏） */
const warnedKeys = new Set<string>()

function isSupportedValue(v: unknown): v is ContextKeyValue {
  const t = typeof v
  return t === 'boolean' || t === 'string' || t === 'number' || v === null
}

/**
 * 镜像一个域的合并值（loadDomain 咽喉处调用）。
 * 全量、自动：凡 schema 中可求值类型（boolean/string/number/enum）的字段都进，
 * 键名 `${domain}.${field}` 自动派生——没有任何"哪些进哪些不进"的人工判断。
 */
export function mirrorDomainValues(domain: string, merged: Record<string, unknown>): void {
  for (const [field, value] of Object.entries(merged)) {
    const key = `${domain}.${field}`
    if (isSupportedValue(value)) {
      store[key] = value
    } else if (import.meta.env.DEV && !warnedKeys.has(key)) {
      warnedKeys.add(key)
      console.warn(`[settings-context] 字段 ${key} 为 object/array，不进配置上下文（when 求值器不支持）`)
    }
  }
}

/** 配置上下文响应式视图（computed 消费用； mutation 只应经 mirrorDomainValues） */
export function configContextState(): Record<string, ContextKeyValue> {
  return store
}

/** 配置上下文纯拷贝快照（打开定格求值用） */
export function configSnapshot(): Record<string, ContextKeyValue> {
  return { ...store }
}

/**
 * 合并求值快照：瞬态上下文键 ∪ 配置上下文——when/checked 表达式唯一取值面。
 * 表达式作者无感知两个 store；碰撞不可能（配置键恒含点号，瞬态内建键恒为裸标识符）。
 */
export function combinedSnapshot(): Record<string, ContextKeyValue> {
  return { ...contextKeysSnapshot(), ...configSnapshot() }
}

/**
 * 全部可引用的配置键清单（settingsRegistry 枚举派生，声明格式无关：
 * 内建 JSON 域 / 内建 TS 域 / 插件贡献域同权）。供插件 when/checked 白名单校验。
 */
export function configContextKeys(): string[] {
  const keys: string[] = []
  for (const reg of settingsRegistry.getAll()) {
    for (const [field, schema] of Object.entries(reg.schema)) {
      if ((schema as SettingFieldSchema).type !== 'object' && (schema as SettingFieldSchema).type !== 'array') {
        keys.push(`${reg.id}.${field}`)
      }
    }
  }
  return keys
}

/** 测试辅助：清空配置上下文 */
export function _resetSettingsContextForTest(): void {
  for (const k of Object.keys(store)) delete store[k]
  warnedKeys.clear()
}

// 重新导出瞬态侧的响应式视图，供 TitleBar 等 computed 消费端一处取齐两个 store
export { contextKeysState }
