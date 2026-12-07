/**
 * schema 校验（设置值前端拦截）
 *
 * 设计依据：未公开的设计文档 §1.4
 *
 * 校验在 setSettings 前调用，非法值前端拦截，不发 RPC。
 * 与阶段 6 useKeybindings 的 setKeybinding 校验对称。
 *
 * 校验规则：
 * - number: typeof + NaN + min/max
 * - boolean: typeof
 * - enum: enum 值 includes
 * - string: typeof
 * - array: Array.isArray + 元素全 string（string 列表语义）
 * - object: typeof + 非 null + 递归校验 properties（一级嵌套，递归调 validateField）
 */

import type { SettingFieldSchema } from './settings-types'

/**
 * 按 schema 校验单个字段值，返回归一化后的值或抛错。
 *
 * @param key 字段名（用于错误信息）
 * @param value 待校验值
 * @param schema 字段 schema
 * @returns 归一化后的值（object 类型会递归归一化子字段）
 * @throws Error 校验失败时抛出带中文信息的错误
 */
export function validateField(
  key: string,
  value: unknown,
  schema: SettingFieldSchema,
): unknown {
  const { type, min, max, enum: enumVals } = schema
  switch (type) {
    case 'number': {
      if (typeof value !== 'number' || Number.isNaN(value)) {
        throw new Error(`设置项 ${key} 需要数字`)
      }
      if (min !== undefined && value < min) {
        throw new Error(`设置项 ${key} 不能小于 ${min}`)
      }
      if (max !== undefined && value > max) {
        throw new Error(`设置项 ${key} 不能大于 ${max}`)
      }
      return value
    }
    case 'boolean': {
      if (typeof value !== 'boolean') {
        throw new Error(`设置项 ${key} 需要布尔值`)
      }
      return value
    }
    case 'enum': {
      if (!enumVals || !enumVals.includes(value as string | number)) {
        const valid = enumVals ? enumVals.join('/') : '(未定义)'
        throw new Error(`设置项 ${key} 必须是 ${valid} 之一`)
      }
      return value
    }
    case 'string': {
      if (typeof value !== 'string') {
        throw new Error(`设置项 ${key} 需要字符串`)
      }
      return value
    }
    case 'array': {
      // array 语义：string 列表（非数组报错；非字符串元素报错）
      if (!Array.isArray(value)) {
        throw new Error(`设置项 ${key} 需要字符串列表`)
      }
      for (const item of value) {
        if (typeof item !== 'string') {
          throw new Error(`设置项 ${key} 的列表元素需要字符串`)
        }
      }
      return value
    }
    case 'object': {
      if (typeof value !== 'object' || value === null) {
        throw new Error(`设置项 ${key} 需要对象`)
      }
      // 递归校验 properties（一级嵌套，递归调 validateField）
      const props = schema.properties
      if (!props) {
        return value
      }
      const obj = value as Record<string, unknown>
      const normalized: Record<string, unknown> = {}
      // 先拷贝原值，再用 schema 校验后的值覆盖
      for (const [k, v] of Object.entries(obj)) {
        normalized[k] = v
      }
      for (const [subKey, subSchema] of Object.entries(props)) {
        // 子字段在则校验，不在则用 default；与 validateSection 语义一致
        if (subKey in normalized) {
          normalized[subKey] = validateField(`${key}.${subKey}`, normalized[subKey], subSchema)
        } else {
          normalized[subKey] = subSchema.default
        }
      }
      return normalized
    }
  }
}

/**
 * 校验整个 section value，返回 { ok, errors, normalized }。
 *
 * 遍历 schema：
 * - 字段在 value 中则校验，不在则用 schema.default
 * - 单字段失败 try-catch 收集 errors + 回退 default
 * - ok = errors.length === 0
 *
 * @param schema section 的字段 schema 集合
 * @param value 待校验的整 section value
 * @returns 校验结果：ok（是否全通过）、errors（错误信息列表）、normalized（归一化后的值，含 default 兜底）
 */
export function validateSection(
  schema: Record<string, SettingFieldSchema>,
  value: Record<string, unknown>,
): { ok: boolean; errors: string[]; normalized: Record<string, unknown> } {
  const errors: string[] = []
  const normalized: Record<string, unknown> = {}
  for (const [key, fieldSchema] of Object.entries(schema)) {
    try {
      normalized[key] =
        key in value ? validateField(key, value[key], fieldSchema) : fieldSchema.default
    } catch (e) {
      errors.push((e as Error).message)
      normalized[key] = fieldSchema.default // 非法值回退默认
    }
  }
  return { ok: errors.length === 0, errors, normalized }
}

// ── 插件 ui.settings manifest schema 运行时校验 ──
//
// manifest 里的 schema 是不可信 JSON（跨进程边界来的声明），注册进 settingsRegistry
// 前必须校验形态并归一化：只保留 SettingFieldSchema 已知字段（未知字段丢弃，向前
// 兼容），非法声明整体拒绝（warn + 跳过该域，与 isValidUiView 容错范式一致）。
// 与上方 validateSection 互补：那边校验「值是否符合 schema」，这边校验「schema 本身
// 是否是合法的 SettingFieldSchema」。

/** 插件设置域本地 id 约束：短标识（字母/数字/下划线/连字符，≤64 字符）。
 *  不允许 `/` 等路径字符，保证拼全 `${pluginId}/${id}` 后 section 恒落在插件命名空间内 */
export const PLUGIN_SETTINGS_ID_RE = /^[A-Za-z0-9_-]{1,64}$/

/** SettingFieldSchema.type 合法值（与 settings-types 定义锁定） */
const FIELD_TYPES = new Set(['string', 'number', 'boolean', 'enum', 'object', 'array'])

/** 是否纯对象（非 null/数组） */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * 校验单个字段 schema（manifest JSON → 归一化 SettingFieldSchema）。
 *
 * 规则：type 必填且在 6 种内；default 必填且与 type 匹配（含 enum ∈ enum、array 元素
 * 全 string、min/max 边界内）；enum/enumLabels/min/max/step/description/placeholder/
 * workspaceOverride 类型检查；object.properties 递归。未知字段丢弃。
 *
 * @throws Error 非法时抛出带字段路径的中文错误（由调用方收集）
 */
function validateFieldSchema(key: string, raw: unknown): SettingFieldSchema {
  if (!isPlainObject(raw)) throw new Error(`字段 ${key}: schema 需为对象`)
  const type = raw.type
  if (typeof type !== 'string' || !FIELD_TYPES.has(type)) {
    throw new Error(`字段 ${key}: type 需为 ${[...FIELD_TYPES].join('/')} 之一`)
  }
  if (!('default' in raw)) throw new Error(`字段 ${key}: 缺少 default`)

  const out: SettingFieldSchema = { type: type as SettingFieldSchema['type'], default: raw.default }

  // default 与 type 匹配
  const d = raw.default
  switch (type) {
    case 'number':
      if (typeof d !== 'number' || Number.isNaN(d)) throw new Error(`字段 ${key}: default 需为数字`)
      break
    case 'boolean':
      if (typeof d !== 'boolean') throw new Error(`字段 ${key}: default 需为布尔值`)
      break
    case 'string':
      if (typeof d !== 'string') throw new Error(`字段 ${key}: default 需为字符串`)
      break
    case 'enum': {
      const enumVals = raw.enum
      if (!Array.isArray(enumVals) || enumVals.length === 0 || !enumVals.every((v) => typeof v === 'string' || typeof v === 'number')) {
        throw new Error(`字段 ${key}: enum 需为非空 (string|number)[]`)
      }
      if (!enumVals.includes(d as string | number)) {
        throw new Error(`字段 ${key}: default 必须在 enum 值内`)
      }
      out.enum = enumVals as (string | number)[]
      break
    }
    case 'array':
      if (!Array.isArray(d) || !d.every((v) => typeof v === 'string')) {
        throw new Error(`字段 ${key}: default 需为字符串列表`)
      }
      break
    case 'object':
      if (!isPlainObject(d)) throw new Error(`字段 ${key}: default 需为对象`)
      break
  }

  // 可选字段的类型检查与归一化（未知字段不拷贝）
  if (typeof raw.description === 'string') out.description = raw.description
  if (typeof raw.placeholder === 'string') out.placeholder = raw.placeholder
  if (typeof raw.workspaceOverride === 'boolean') out.workspaceOverride = raw.workspaceOverride
  if (raw.min !== undefined) {
    if (typeof raw.min !== 'number') throw new Error(`字段 ${key}: min 需为数字`)
    out.min = raw.min
  }
  if (raw.max !== undefined) {
    if (typeof raw.max !== 'number') throw new Error(`字段 ${key}: max 需为数字`)
    out.max = raw.max
  }
  if (out.min !== undefined && out.max !== undefined && out.min > out.max) {
    throw new Error(`字段 ${key}: min 不能大于 max`)
  }
  if (type === 'number' && out.min !== undefined && (d as number) < out.min) {
    throw new Error(`字段 ${key}: default 不能小于 min`)
  }
  if (type === 'number' && out.max !== undefined && (d as number) > out.max) {
    throw new Error(`字段 ${key}: default 不能大于 max`)
  }
  if (raw.step !== undefined) {
    if (typeof raw.step !== 'number' || raw.step <= 0) throw new Error(`字段 ${key}: step 需为正数`)
    out.step = raw.step
  }
  if (raw.enumLabels !== undefined) {
    if (!isPlainObject(raw.enumLabels) || !Object.values(raw.enumLabels).every((v) => typeof v === 'string')) {
      throw new Error(`字段 ${key}: enumLabels 需为 Record<string, string>`)
    }
    out.enumLabels = raw.enumLabels as Record<string, string>
  }
  if (raw.properties !== undefined) {
    if (type !== 'object') throw new Error(`字段 ${key}: properties 仅 object 类型可用`)
    if (!isPlainObject(raw.properties)) throw new Error(`字段 ${key}: properties 需为对象`)
    const props: Record<string, SettingFieldSchema> = {}
    for (const [subKey, subRaw] of Object.entries(raw.properties)) {
      props[subKey] = validateFieldSchema(`${key}.${subKey}`, subRaw)
    }
    out.properties = props
  }
  return out
}

/**
 * 校验插件 ui.settings 贡献的字段 schema 集合（manifest JSON → 归一化 schema）。
 *
 * @param raw manifest 里的 schema 节点（不可信 JSON）
 * @returns ok（是否合法）、errors（错误列表）、normalized（合法时为只含已知字段的
 *          Record<string, SettingFieldSchema>，可直接进 SettingsRegistration.schema；
 *          非法时为空对象，调用方应跳过该域）
 */
export function validateManifestSchema(
  raw: unknown,
): { ok: boolean; errors: string[]; normalized: Record<string, SettingFieldSchema> } {
  if (!isPlainObject(raw) || Object.keys(raw).length === 0) {
    return { ok: false, errors: ['schema 需为非空对象（至少一个字段）'], normalized: {} }
  }
  const errors: string[] = []
  const normalized: Record<string, SettingFieldSchema> = {}
  for (const [key, fieldRaw] of Object.entries(raw)) {
    try {
      normalized[key] = validateFieldSchema(key, fieldRaw)
    } catch (e) {
      errors.push((e as Error).message)
    }
  }
  // 任一字段非法则整体拒绝（部分归一化的 schema 不注册，避免渲染/校验行为不一致）
  const ok = errors.length === 0
  return { ok, errors, normalized: ok ? normalized : {} }
}
