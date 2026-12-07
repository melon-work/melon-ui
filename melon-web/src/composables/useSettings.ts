/**
 * useSettings composable —— 阶段 7 配置系统中枢
 *
 * 设计依据：未公开的设计文档 §2
 *
 * 四大职责：
 * 1. 三层合并：DEFAULT（schema.default）< 全局 shared/{domain} < 工作区 private/workspace/{workspaceKey}/{domain}
 * 2. 统一 config/changed 分发中心：模块级单例 onNotification 一次，按 section 路由（A 类注册表域 + B 类前缀路由）
 * 3. apply 注册表：配置 load/变更后触发应用回调（如 editor.updateOptions）
 * 4. ensureAllConfigsLoaded 门控：聚合各域 ensure + load，App.vue await 后再创建 editor
 *
 * 时序约束：initConfigChangedDispatch 必须先于 ensureAllConfigsLoaded（由 App.vue 显式调用）。
 */

import { ref, type Ref } from 'vue'
import { settingsRegistry } from './settings-registry'
import type { ApplyHandler, SettingFieldSchema, SettingsRegistration } from './settings-types'
import { validateSection } from './settings-validate'
import { configApi, workspaceKey } from '@/api/config'
import { rpcClient } from '@/api/client'
import { mirrorDomainValues } from './settings-context'

// ── useSettings 返回的接口类型（提前定义，供模块级 useSettingsInstance 使用）──

type SettingsInstance = {
  /** 当前工作区根路径（由 App.vue 在工作区打开/切换时设置）；null 表示未打开工作区 */
  currentRootPath: Ref<string | null>
  /** 加载某域合并后的值（三层合并） */
  loadDomain: typeof loadDomain
  /** 写入某域某 scope（schema 校验 + 整体覆盖 + set 后 loadDomain + triggerApply） */
  setDomain: typeof setDomain
  /** 删除某域工作区覆盖（恢复到全局） */
  resetDomain: typeof resetDomain
  /** 注册 apply handler 到指定 domain */
  registerApply: typeof registerApply
  /** 触发指定 domain 的所有 apply handler */
  triggerApply: typeof triggerApply
}

// ── 模块级状态（非每次 useSettings() 调用都新建）──

/** apply 注册表：domain -> handlers 集合（Set 去重，与 useCommandRegistry 范式对称） */
const applyHandlers = new Map<string, Set<ApplyHandler>>()

/**
 * B 类前缀路由表：动态 per-language section（snippets/{lang}、tokenizers/{lang}）
 * 不进 settingsRegistry（不进面板 / 不进三层合并 / 不进 schema 校验）
 * 由各模块 registerPrefixRoute 登记
 */
const prefixRoutes: Array<{
  prefix: string
  onLoad: (rest: string, section: string) => Promise<void>
}> = []

/** 分发中心初始化守卫，确保 onNotification 只注册一次 */
let dispatchInited = false

/** 当前工作区根路径（由 App.vue 在工作区打开/切换时设置）；null 表示未打开工作区 */
const currentRootPath: Ref<string | null> = ref<string | null>(null)

/** useSettings 单例引用（模块级缓存，供 ensureAllConfigsLoaded 与分发中心复用） */
let useSettingsInstance: SettingsInstance | null = null

// ── 工具函数 ──

/**
 * 空 schema 域（page 型设置域）守卫判据：schema 无字段即无内容可持久化
 * （未公开的设计文档 §3.3——单形态规则下空 schema 域即 page 型域；
 * 以空 schema 为判据更贴近守卫本意）。保存链路四处入口对其全旁路：
 * 不 ensure 落盘、不发 config/get、不写 config/set、不广播处理。
 */
function isFieldlessDomain(reg: SettingsRegistration): boolean {
  return Object.keys(reg.schema).length === 0
}

/**
 * deep merge：对象递归合并，数组与标量整体覆盖（后者胜），null/undefined 跳过。
 *
 * 合并规则（未公开的设计文档 §2.2）：
 * - 对象递归合并（如 minimap: { enabled, ... }）
 * - 数组与标量整体覆盖（后者胜）
 * - null/undefined 跳过（保留前者的值）
 *
 * 基线为 {}，依次合并 DEFAULT -> 全局 -> 工作区
 */
function deepMerge(...objs: Record<string, unknown>[]): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const obj of objs) {
    if (!obj) continue
    for (const [k, v] of Object.entries(obj)) {
      // null/undefined 跳过，保留前者的值
      if (v === null || v === undefined) continue
      const existing = result[k]
      // 双方都是非数组对象时递归合并；否则标量/数组整体覆盖
      if (
        typeof v === 'object' &&
        !Array.isArray(v) &&
        existing !== null &&
        existing !== undefined &&
        typeof existing === 'object' &&
        !Array.isArray(existing)
      ) {
        result[k] = deepMerge(existing as Record<string, unknown>, v as Record<string, unknown>)
      } else {
        result[k] = v
      }
    }
  }
  return result
}

/**
 * 从 schema 生成 DEFAULT 对象（递归 object 类型）。
 *
 * 遍历 schema：
 * - type === 'object' && properties 时递归
 * - 否则取 s.default
 */
export function defaultsFromSchema(schema: Record<string, SettingFieldSchema>): Record<string, unknown> {
  const d: Record<string, unknown> = {}
  for (const [k, s] of Object.entries(schema)) {
    d[k] = s.type === 'object' && s.properties ? defaultsFromSchema(s.properties) : s.default
  }
  return d
}

// ── section 命名（workspaceKey 复用 api/config.ts 实现，不重复实现）──

/** 全局 section：{domain}（如 'editor'、'keybindings/default'），shared scope */
function globalSection(domain: string): string {
  return domain
}

/**
 * 工作区 section：workspace/{workspaceKey}/{domain}，private scope。
 *
 * workspaceKey 复用 api/config.ts 的实现（djb2 哈希，8 位 hex）。
 * username 由后端 source 注入，不进 section。
 */
function workspaceSection(domain: string, rootPath: string): string {
  return `workspace/${workspaceKey(rootPath)}/${domain}`
}

// ── apply 注册表 ──

/** 注册 apply handler 到指定 domain */
function registerApply(domain: string, handler: ApplyHandler): void {
  if (!applyHandlers.has(domain)) applyHandlers.set(domain, new Set())
  applyHandlers.get(domain)!.add(handler)
}

/**
 * 触发指定 domain 的所有 apply handler。
 *
 * - try-catch 隔离单个 handler 失败，不影响其他 handler
 * - 幂等全量替换，广播延迟到达触发第二次 apply 无副作用
 */
function triggerApply(domain: string, merged: Record<string, unknown>): void {
  const handlers = applyHandlers.get(domain)
  if (!handlers) return
  for (const h of handlers) {
    try {
      h(merged)
    } catch (e) {
      console.warn(`[settings] apply ${domain} failed`, e)
    }
  }
}

// ── 核心 API（模块级函数，内部闭包用模块级状态）──

/**
 * 加载某域合并后的值（三层合并）。
 *
 * 合并顺序：DEFAULT（schema.default）< 全局 shared/{domain} < 工作区 private/workspace/{workspaceKey}/{domain}
 *
 * @param domain 配置域 id（同时是 section 名）
 * @returns 合并后的值；域未注册返回 {}
 */
async function loadDomain(domain: string): Promise<Record<string, unknown>> {
  const reg = settingsRegistry.getById(domain)
  if (!reg) return {}
  // 空 schema 域（page 型设置域）：无字段可加载/持久化，直接跳过（不发 config/get、不镜像）
  if (isFieldlessDomain(reg)) return {}
  const defaults = defaultsFromSchema(reg.schema)
  const globalVal = await configApi.get(globalSection(domain), 'shared')
  let merged = deepMerge(defaults, (globalVal as Record<string, unknown>) || {})
  if (reg.scope === 'workspace' && currentRootPath.value) {
    // private scope：username 由后端 source 注入，前端只传 section
    const wsVal = await configApi.get(workspaceSection(domain, currentRootPath.value), 'private')
    merged = deepMerge(merged, (wsVal as Record<string, unknown>) || {})
  }
  // 配置上下文镜像（合并值唯一产出咽喉；setDomain/分发中心/ensure 均经 loadDomain，
  // when/checked 表达式的配置侧求值输入由此全量自动更新）
  mirrorDomainValues(domain, merged)
  return merged
}

/**
 * 写入某域某 scope（schema 校验 + 整体覆盖 + set 后 loadDomain + triggerApply）。
 *
 * - workspace scope：private 不广播，本地立即 apply
 * - global scope：shared 广播 config/changed，分发中心会再触发一次 loadDomain+apply；
 *   本地立即 apply 降低延迟（两次 apply 有意冗余：降延迟 + 不依赖广播）
 *
 * @param domain 配置域 id
 * @param value 整 section value（会经 schema 校验归一化）
 * @param scope 'global' 写 shared + {domain}；'workspace' 写 private + workspace/{workspaceKey}/{domain}
 * @throws 未知域 / schema 校验失败 / workspace scope 但未打开工作区
 */
async function setDomain(
  domain: string,
  value: Record<string, unknown>,
  scope: 'global' | 'workspace',
): Promise<void> {
  const reg = settingsRegistry.getById(domain)
  if (!reg) throw new Error(`未知配置域: ${domain}`)
  // 空 schema 域（page 型设置域）：数据面插件自管（页面内走自己的 config RPC），
  // 不进统一保存链路——直接跳过（不写 config/set、不触发 loadDomain/apply）
  if (isFieldlessDomain(reg)) return
  const { ok, errors, normalized } = validateSection(reg.schema, value)
  if (!ok) throw new Error(`配置校验失败:\n${errors.join('\n')}`)
  if (scope === 'workspace') {
    if (!currentRootPath.value) throw new Error('未打开工作区，无法写入工作区配置')
    const section = workspaceSection(domain, currentRootPath.value)
    await configApi.set(section, normalized, 'private')
  } else {
    await configApi.set(globalSection(domain), normalized, 'shared')
  }
  const merged = await loadDomain(domain)
  triggerApply(domain, merged)
}

/**
 * 删除某域工作区覆盖（恢复到全局）。
 *
 * - 先 get 判 null 避免 -32001（section 不存在错误）
 * - 删除后 loadDomain + triggerApply
 * - 未打开工作区或未覆盖时静默返回
 *
 * @param domain 配置域 id
 */
async function resetDomain(domain: string): Promise<void> {
  if (!currentRootPath.value) return
  const section = workspaceSection(domain, currentRootPath.value)
  const existing = await configApi.get(section, 'private')
  if (existing === null) return // 未覆盖，避免 -32001
  await configApi.delete(section, 'private')
  const merged = await loadDomain(domain)
  triggerApply(domain, merged)
}

// ── B 类前缀路由登记入口 ──

/**
 * 登记 B 类前缀路由（snippets/{lang}、tokenizers/{lang} 等动态 per-language section）。
 *
 * - 非 registerSettings，不进面板 / 不进三层合并 / 不进 schema 校验
 * - 分发中心收到 config/changed 且 section.startsWith(prefix) 时触发 onLoad
 * - onLoad 内聚 apply 逻辑（如 setMonarchTokensProvider），不用 registerApply
 *
 * @param prefix 前缀（如 'snippets/'、'tokenizers/'）
 * @param onLoad 回调，参数 rest = 去掉前缀的部分（如 'rust'），section = 完整 section
 */
export function registerPrefixRoute(
  prefix: string,
  onLoad: (rest: string, section: string) => Promise<void>,
): void {
  prefixRoutes.push({ prefix, onLoad })
}

// ── 分发中心 ──

/**
 * 从 section 解析 domain（A 类：注册表固定域）。
 *
 * 遍历 settingsRegistry.getAll()：
 * - section === globalSection(reg.id)（即 section === reg.id）-> 返回 reg.id
 * - section.startsWith('workspace/') && section.endsWith('/' + reg.id) -> 返回 reg.id
 *
 * 支持带 / 的 domain（如 'keybindings/default'）。
 *
 * @returns 匹配的 domain；未匹配返回 null
 */
function parseDomainFromSection(section: string): string | null {
  for (const reg of settingsRegistry.getAll()) {
    // 空 schema 域（page 型设置域）不参与 config/changed 分发：即使广播命中其
    // section（不应发生，守卫上游已拦 ensure/set），也不重载/不 apply
    if (isFieldlessDomain(reg)) continue
    if (section === globalSection(reg.id)) return reg.id
    if (section.startsWith('workspace/') && section.endsWith('/' + reg.id)) return reg.id
  }
  return null
}

/**
 * 初始化 config/changed 分发中心（模块级单例，只初始化一次）。
 *
 * 由 App.vue 在 auth ready 分支显式调用，必须先于 ensureAllConfigsLoaded。
 * 否则 ensure 首次 set DEFAULT(shared) 触发的 config/changed 广播无人接收。
 *
 * 分发逻辑：
 * 1. A 类·注册表固定域：parseDomainFromSection 匹配 -> loadDomain + triggerApply（只读重载，不反向 set）
 * 2. B 类·前缀路由：prefixRoutes 前缀匹配 -> onLoad(rest, section)
 * 3. A 类匹配则 return，不进 B 类
 *
 * 单域失败隔离：try-catch 包裹单域，失败 console.warn 不影响其他域。
 */
export function initConfigChangedDispatch(): void {
  if (dispatchInited) return
  dispatchInited = true
  rpcClient.onNotification(
    'config/changed',
    async (params: { section: string; scope: string }): Promise<void> => {
      const { section } = params
      // A 类·注册表固定域
      const domain = parseDomainFromSection(section)
      if (domain) {
        try {
          const instance = useSettings()
          const merged = await instance.loadDomain(domain)
          instance.triggerApply(domain, merged) // 只读重载 + apply，不反向 set
        } catch (e) {
          console.warn(`[settings] config/changed reload ${domain} failed`, e)
        }
        return
      }
      // B 类·前缀路由
      for (const r of prefixRoutes) {
        if (section.startsWith(r.prefix)) {
          const rest = section.slice(r.prefix.length) // 'snippets/rust' -> 'rust'
          try {
            await r.onLoad(rest, section)
          } catch (e) {
            console.warn(`[settings] prefix route ${r.prefix} failed`, e)
          }
          return
        }
      }
    },
  )
}

// ── ensureAllConfigsLoaded 门控 ──

/**
 * 聚合各域 ensure + load，App.vue await 后再创建 editor。
 *
 * 时序约束：必须先调 initConfigChangedDispatch（App.vue 显式调用）。
 *
 * 每个域：
 * 1. ensure：configApi.get(globalSection(domain), 'shared') 为 null 则 set DEFAULT（首次预置）
 * 2. load + apply：loadDomain + triggerApply
 *
 * Promise.all 并发；单域失败 try-catch 隔离（console.warn 不影响其他域）。
 */
export async function ensureAllConfigsLoaded(): Promise<void> {
  const instance = useSettings()
  // 空 schema 域（page 型设置域）跳过：无 DEFAULT 层可写，否则重连/切工作区重跑时
  // 会给其写出 {} 落盘空文件并广播 config/changed（§3.3 统一保存链路守卫）
  const domains = settingsRegistry
    .getAll()
    .filter((r) => !isFieldlessDomain(r))
    .map((r) => r.id)
  await Promise.all(
    domains.map(async (domain) => {
      const reg = settingsRegistry.getById(domain)!
      try {
        // ensure：全局 section 为 null 则写 DEFAULT（首次预置）
        const existing = await configApi.get(globalSection(domain), 'shared')
        if (existing === null) {
          await configApi.set(globalSection(domain), defaultsFromSchema(reg.schema), 'shared')
        }
        // load + apply
        const merged = await instance.loadDomain(domain)
        instance.triggerApply(domain, merged)
      } catch (e) {
        console.warn(`[settings] ensureAllConfigsLoaded ${domain} failed`, e)
      }
    }),
  )
}

// ── useSettings 单例导出 ──

/**
 * useSettings composable 入口（模块级单例）。
 *
 * 多次调用返回同一个 instance 引用，状态共享（applyHandlers / prefixRoutes / currentRootPath）。
 * 模块级函数（loadDomain/setDomain 等）内部闭包用模块级状态，不每次新建。
 */
export function useSettings(): SettingsInstance {
  if (!useSettingsInstance) {
    useSettingsInstance = {
      currentRootPath,
      loadDomain,
      setDomain,
      resetDomain,
      registerApply,
      triggerApply,
    }
  }
  return useSettingsInstance
}
