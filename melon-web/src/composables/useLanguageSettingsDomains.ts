/**
 * useLanguageSettingsDomains —— 语言注册表 → 设置域动态注册（languages/{lang} 面板化）
 *
 * 设计依据：未公开的设计文档 §1.3（声明式注册表）+
 * 本模块取代 phase7 的 lsp.json 占位域（schema servers:{} 无 UI 消费）与
 * useLspSettings 旁路读-改-写（loadLspSettings/saveLspServerPath 无组件消费）。
 *
 * 机制（完全注册化，零 UI 改动）：
 * - watch 语言注册表 entries，对每个**有 lsp 声明**的语言差量注册/注销
 *   `languages/{lang}` 域进 settingsRegistry（域 id 即落盘 section，scope=global
 *   → loadDomain/setDomain 读写 shared，与后端 plugin-lsp 约定严丝合缝）
 * - SettingsTree/SettingsView/useSettingsSearch 均从注册表派生，自动出现
 *   "语言服务"分组下的每语言表单；enabled=false 的语言仍注册（否则无法从面板重新启用）
 * - schema 完整声明 extensions/aliases/lsp 三个顶层键：setDomain 走
 *   validateSection 整 section 覆盖归一化，未声明的顶层键会被丢弃——schema
 *   与 LanguageEntry 同形即保证读-改-写不丢字段（lsp 子对象内未知子键保留）
 *
 * 热重载补位：languages/{lang} 注册为 A 类域后，config/changed 分发命中 A 类即
 * return，B 类 'languages/' 前缀路由不再走——apply handler 承接原前缀路由职责
 * （reloadLanguageEntry 刷新前端注册表），并调后端 lsp/reloadLanguages 重载 specs
 * （运行中 server 实例不动，新配置下次 spawn 生效）。
 *
 * 域生命周期动作（createLanguageDomain/deleteLanguageDomain）：面板"新增语言/
 * 删除"入口，本质是写/删 section 的普通动作（与"编辑后点应用"同一性质）——注册
 * 渲染仍 100% 声明式经 settingsRegistry，不为新增表单开任何特权路径。
 */

import { watch } from 'vue'
import { settingsRegistry } from './settings-registry'
import type { ApplyHandler, SettingFieldSchema } from './settings-types'
import { useSettings } from './useSettings'
import { DEFAULT_LANGUAGES, type LanguageEntry } from '@/config/default-languages'
import { useLanguageRegistry } from './useLanguageRegistry'
import { lspApi } from '@/api/lsp'
import { configApi } from '@/api/config'

// ── 模块级状态 ──

/** 已注册域的 languageId 集合（差量注销依据） */
const registeredLangs = new Set<string>()

/** languageId → apply handler 缓存（registerApply 的 Set 按函数引用去重，稳定引用防重复注册） */
const applyHandlerCache = new Map<string, ApplyHandler>()

// ── schema 构建 ──

/**
 * 单语言域 schema（与 LanguageEntry 同形）。
 *
 * 字段 default 取内置默认（DEFAULT_LANGUAGES）为基底，非内置语言（用户配置新增）
 * 退化为当前条目值——DEFAULT 仅是三层合并的最底层，section 实值总是胜出。
 */
function languageDomainSchema(lang: string, entry: LanguageEntry): Record<string, SettingFieldSchema> {
  const base = DEFAULT_LANGUAGES[lang]
  const baseLsp = base?.lsp
  const lsp = entry.lsp! // 注册前提：lsp 声明存在
  return {
    extensions: {
      type: 'array',
      default: base?.extensions ?? entry.extensions,
      description: '文件后缀（不含点，至少保留一个；用于语言推断与高亮）',
    },
    aliases: {
      type: 'array',
      default: base?.aliases ?? entry.aliases ?? [],
      description: '语言别名（可选）',
    },
    lsp: {
      type: 'object',
      default: {},
      description: '语言服务器声明（缺失 = 仅高亮语言）',
      properties: {
        serverName: {
          type: 'string',
          default: baseLsp?.serverName ?? lsp.serverName,
          description: '语言服务器名称（标识与展示）',
        },
        pathBin: {
          type: 'string',
          default: baseLsp?.pathBin ?? lsp.pathBin ?? '',
          placeholder: '留空 = 同 serverName',
          description: 'PATH 查找的二进制名',
        },
        spawnArgs: {
          type: 'array',
          default: baseLsp?.spawnArgs ?? lsp.spawnArgs ?? [],
          description: '服务器启动参数（如 --stdio）',
        },
        handles: {
          type: 'array',
          default: baseLsp?.handles ?? lsp.handles ?? [lang],
          description: '该服务器处理的 languageId 集合（如 typescript 声明处理 ts+js；缺省 = 仅本语言）',
        },
        readyStrategy: {
          type: 'enum',
          enum: ['initializeDone', 'rustAnalyzer'],
          default: baseLsp?.readyStrategy ?? lsp.readyStrategy ?? 'initializeDone',
          enumLabels: {
            initializeDone: '标准 LSP（initialize 响应即就绪）',
            rustAnalyzer: 'rustAnalyzer（进度 + 首条诊断）',
          },
          description: '就绪判定策略',
        },
        envVar: {
          type: 'string',
          default: baseLsp?.envVar ?? lsp.envVar ?? '',
          description: '二进制路径最高优先级的环境变量名（可留空）',
        },
        binaryPath: {
          type: 'string',
          default: baseLsp?.binaryPath ?? lsp.binaryPath ?? '',
          placeholder: '留空 = 环境变量 / PATH 自动发现',
          description:
            '语言服务器可执行文件完整路径；留空 = 自动发现（环境变量 → 此路径 → PATH）。运行中的服务器重启后使用新路径',
        },
        enabled: {
          type: 'boolean',
          default: baseLsp?.enabled ?? lsp.enabled ?? true,
          description: '启用语言服务器（关闭 = 该语言仅高亮）',
        },
      },
    },
  }
}

// ── apply handler ──

/**
 * 单语言域 apply：配置 load/变更 后触发。
 *
 * 1. reloadLanguageEntry 刷新前端注册表条目（A 类域命中后 B 类前缀路由不再走，此处补位）
 * 2. 后端 lsp/reloadLanguages 重载 specs（下次 spawn 生效，运行中实例不动；失败仅 warn）
 */
function getApplyHandler(lang: string): ApplyHandler {
  let h = applyHandlerCache.get(lang)
  if (!h) {
    h = () => {
      void refreshAfterWrite(lang).then(() =>
        console.info(`[language-settings] languages/${lang} 已应用`),
      )
    }
    applyHandlerCache.set(lang, h)
  }
  return h
}

/**
 * section 写/删后的补位刷新（apply handler 与新增/删除动作共用）：
 *
 * 1. reloadLanguageEntry 刷新前端注册表条目 + sync 差量注册/注销
 *    （A 类域命中后 B 类前缀路由不再走；全新 id 只走 B 类——统一在此补位，
 *    调用方 await 后即拿到确定的注册状态）
 * 2. 后端 lsp/reloadLanguages 重载 specs（下次 spawn 生效，运行中实例不动；失败仅 warn）
 */
async function refreshAfterWrite(lang: string): Promise<void> {
  const { reloadLanguageEntry } = useLanguageRegistry()
  await reloadLanguageEntry(lang)
  syncLanguageDomains()
  try {
    const r = await lspApi.reloadLanguages()
    console.info(`[language-settings] 后端 specs 重载（loaded=${r.loaded.length}）`)
  } catch (e) {
    console.warn(`[language-settings] lsp/reloadLanguages 失败（下次启动仍会读到新配置）:`, e)
  }
}

// ── 差量同步 ──

/**
 * 语言注册表 → 设置域差量同步。
 *
 * - 注册：有 lsp 声明的语言（enabled=false 仍注册，面板可重新启用）
 * - 注销：已注册但注册表中 lsp 声明消失（条目删除回落仅高亮内置默认/移除）
 * - 幂等：已注册的跳过（settingsRegistry.register 重复 id 会 warn）
 */
function syncLanguageDomains(): void {
  const entries = useLanguageRegistry().entries.value
  const want = new Set(
    Object.values(entries)
      .filter((e) => e.lsp)
      .map((e) => e.languageId),
  )
  for (const lang of registeredLangs) {
    if (!want.has(lang)) {
      settingsRegistry.unregister(`languages/${lang}`)
      registeredLangs.delete(lang)
    }
  }
  for (const lang of want) {
    const id = `languages/${lang}`
    if (registeredLangs.has(lang) || settingsRegistry.getById(id)) continue
    settingsRegistry.register({
      id,
      label: lang,
      category: 'lsp',
      scope: 'global',
      schema: languageDomainSchema(lang, entries[lang]),
    })
    useSettings().registerApply(id, getApplyHandler(lang))
    registeredLangs.add(lang)
  }
}

// ── 模块初始化：watch 注册表，import 即生效 ──
//
// entries 在加载前即为内置默认表（同步兜底），immediate 使 8 个内置 LSP 语言域
// 在 App 启动（ensureAllConfigsLoaded 之前）即注册；后续 load/reload 整体替换
// entries.value 时自动再同步（差量注册/注销）。
//
// 由 App.vue 顶层 import（取代原 '@/composables/useLspSettings' 副作用导入）。
watch(useLanguageRegistry().entries, () => syncLanguageDomains(), { immediate: true })

// ── 域生命周期动作（面板"新增语言/删除"入口；写 section 的普通动作，注册渲染仍全走 settingsRegistry）──

/** 语言 id 合法性（防拼出逃逸 languages/ 命名空间的 section，与插件设置域 id 规则同构） */
const LANG_ID_RE = /^[A-Za-z0-9_-]{1,64}$/

/** languageId 合法性校验（对话框实时反馈用；createLanguageDomain 内为权威校验） */
export function isValidLanguageId(id: string): boolean {
  return LANG_ID_RE.test(id)
}

/** 是否内置语言（决定"删除"语义：内置删除 = 回落内置默认，域不消失） */
export function isBuiltinLanguage(lang: string): boolean {
  return !!DEFAULT_LANGUAGES[lang]
}

/** createLanguageDomain 输入（extensions 为逗号/空格/分号分隔的原始串） */
export interface CreateLanguageInput {
  languageId: string
  /** 文件后缀原始串（新语言必填；补 lsp 模式忽略、沿用现有条目） */
  extensions: string
  serverName: string
  pathBin?: string
  binaryPath?: string
}

/**
 * 新增语言域 / 为纯高亮语言补 lsp 声明。模式由现有 section 决定：
 *
 * - section 不存在：全新语言，写入 `{ extensions, lsp }` 最小完整条目
 * - section 存在且无 lsp（纯高亮，如 go/toml）：读-改-写并入 lsp，
 *   extensions/aliases 原样保留
 * - section 存在且已有 lsp：抛错（应直接在面板编辑对应域）
 *
 * 写入后 refreshAfterWrite 同步刷新（不等 config/changed 广播）——调用方
 * resolve 时域已注册/未注册，可直接驱动选中态切换。
 *
 * @throws id 非法 / serverName 缺失 / 后缀为空（新语言）/ 目标已有 lsp / 现有条目形状非法
 */
export async function createLanguageDomain(input: CreateLanguageInput): Promise<string> {
  const lang = input.languageId.trim()
  if (!LANG_ID_RE.test(lang)) {
    throw new Error('语言 id 仅限字母/数字/连字符/下划线，长度 1-64')
  }
  const serverName = input.serverName.trim()
  if (!serverName) throw new Error('serverName 必填')
  const section = `languages/${lang}`

  const existing = await configApi.get(section, 'shared')
  let value: Record<string, unknown>
  if (existing === null || existing === undefined) {
    const exts = input.extensions
      .split(/[\s,;]+/)
      .map((e) => e.replace(/^\.+/, '').toLowerCase())
      .filter(Boolean)
    if (exts.length === 0) throw new Error('至少填写一个文件后缀（如 zig）')
    value = { extensions: exts }
  } else if (typeof existing === 'object') {
    const obj = existing as Record<string, unknown>
    if (obj.lsp) {
      throw new Error(`languages/${lang} 已存在（含 lsp 声明），请在左侧直接编辑该域`)
    }
    // 补 lsp：沿用现有条目（extensions/aliases），形状守卫与 parseEntry 一致
    if (!Array.isArray(obj.extensions) || obj.extensions.length === 0 || !obj.extensions.every((e) => typeof e === 'string')) {
      throw new Error(`languages/${lang} 现有条目形状非法（extensions 须为非空字符串数组），请先手工修复`)
    }
    value = obj
  } else {
    throw new Error(`languages/${lang} 现有条目形状非法，请先手工修复`)
  }

  const lsp: Record<string, unknown> = {
    serverName,
    binaryPath: input.binaryPath?.trim() ?? '',
    enabled: true,
  }
  if (input.pathBin?.trim()) lsp.pathBin = input.pathBin.trim()
  await configApi.set(section, { ...value, lsp }, 'shared')
  await refreshAfterWrite(lang)
  return `languages/${lang}`
}

/**
 * 删除语言域 section。内置语言删除 = 回落内置默认（域保留、配置重置）；
 * 用户自建语言删除 = 条目移除、域注销。幂等守卫：section 不存在抛错。
 */
export async function deleteLanguageDomain(lang: string): Promise<void> {
  const section = `languages/${lang}`
  const existing = await configApi.get(section, 'shared')
  if (existing === null) throw new Error(`languages/${lang} 不存在`)
  await configApi.delete(section, 'shared')
  await refreshAfterWrite(lang)
}
