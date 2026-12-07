/**
 * useLanguageRegistry —— 语言注册表（language-registry 阶段）
 *
 * 设计依据：未公开的设计文档 §1
 *
 * 职责：运行时从 #core-config `languages/{lang}` 枚举构建语言注册表（与后端
 * plugin-lsp 同构加载同一批 section），提供：
 * - entries：完整注册表（含 extensions/aliases/lsp）
 * - extMap：后缀 → languageId（inferLanguageFromPath 数据源）
 * - serverLanguages / needsLsp / normalizeServerLanguage：LSP 语言清单派生
 *   （替代阶段5 api/lsp.ts 的硬编码 SERVER_LANGUAGES/needsLsp）
 *
 * 合并语义（与后端对称）：配置同 languageId 条目**整体覆盖**内置默认
 * （DEFAULT_LANGUAGES）；config/list 失败时退化为纯内置表。
 *
 * 热重载：registerPrefixRoute('languages/', ...) 接 config/changed（仿
 * tokenizers/snippets 先例，B 类前缀路由）。
 */

import { ref, computed, type Ref } from 'vue'
import { configApi } from '@/api/config'
import { DEFAULT_LANGUAGES, type LanguageEntry } from '@/config/default-languages'
import { registerPrefixRoute } from './useSettings'

// ── 模块级响应式状态（import 即可用，与 useCommandRegistry 同范式） ──

/** 完整注册表（内置默认 ← languages/* 配置覆盖）。加载前即为内置表（同步兜底）。 */
const entries: Ref<Record<string, LanguageEntry>> = ref({ ...DEFAULT_LANGUAGES })

/** 是否已完成至少一次配置加载（未加载时 extMap 用内置表兜底） */
const loaded = ref(false)

/** 后缀 → languageId 映射（注册表派生；后缀统一小写） */
const extMap = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const entry of Object.values(entries.value)) {
    for (const ext of entry.extensions ?? []) {
      map[ext.toLowerCase()] = entry.languageId
    }
  }
  return map
})

/** 有 lsp 且 enabled!==false 的 languageId（需启动 server 的语言；不含 handles 归一的次语言） */
const serverLanguages = computed<string[]>(() =>
  Object.values(entries.value)
    .filter((e) => e.lsp && e.lsp.enabled !== false)
    .map((e) => e.languageId),
)

/** needsLsp 的展开集合：serverLanguages ∪ 各 server 的 handles（如 javascript 经 typescript.handles） */
const lspLanguageIds = computed<Set<string>>(() => {
  const set = new Set<string>()
  for (const entry of Object.values(entries.value)) {
    if (!entry.lsp || entry.lsp.enabled === false) continue
    set.add(entry.languageId)
    for (const h of entry.lsp.handles ?? [entry.languageId]) {
      set.add(h)
    }
  }
  return set
})

// ── 加载与合并 ──

/** 校验并归一一条配置：extensions 非空数组且元素为 string 才可用 */
function parseEntry(languageId: string, raw: unknown): LanguageEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  if (!Array.isArray(obj.extensions) || obj.extensions.length === 0) return null
  if (!obj.extensions.every((e) => typeof e === 'string' && e.length > 0)) return null
  const entry: LanguageEntry = {
    languageId,
    extensions: obj.extensions as string[],
  }
  if (Array.isArray(obj.aliases)) {
    entry.aliases = (obj.aliases as unknown[]).filter(
      (a): a is string => typeof a === 'string',
    )
  }
  if (obj.lsp && typeof obj.lsp === 'object') {
    const lsp = obj.lsp as Record<string, unknown>
    if (typeof lsp.serverName === 'string' && lsp.serverName.length > 0) {
      entry.lsp = {
        serverName: lsp.serverName,
        ...(typeof lsp.pathBin === 'string' ? { pathBin: lsp.pathBin } : {}),
        ...(Array.isArray(lsp.spawnArgs) ? { spawnArgs: lsp.spawnArgs as string[] } : {}),
        ...(Array.isArray(lsp.handles) ? { handles: lsp.handles as string[] } : {}),
        ...(typeof lsp.readyStrategy === 'string'
          ? { readyStrategy: lsp.readyStrategy as 'initializeDone' | 'rustAnalyzer' }
          : {}),
        ...(typeof lsp.envVar === 'string' ? { envVar: lsp.envVar } : {}),
        ...(typeof lsp.binaryPath === 'string' ? { binaryPath: lsp.binaryPath } : {}),
        ...(typeof lsp.enabled === 'boolean' ? { enabled: lsp.enabled } : {}),
      }
    }
    // lsp 存在但 serverName 缺失/非法 → 视为仅高亮条目（忽略 lsp，不整体丢弃）
  }
  return entry
}

/**
 * 首次启动预置默认语言配置（与后端 ensure_default_languages / 前端 ensureBuiltinTokenizers 对称）。
 * 已存在不覆盖（保留用户自定义）；单条失败隔离。
 */
async function ensureBuiltinLanguages(): Promise<void> {
  await Promise.all(
    Object.keys(DEFAULT_LANGUAGES).map(async (lang) => {
      const section = `languages/${lang}`
      try {
        const existing = await configApi.get(section, 'shared')
        if (existing !== null) return
        // 补默认值字段（binaryPath/enabled），使落盘文件即完整可编辑样例（与后端同形）
        const entry = DEFAULT_LANGUAGES[lang]
        const value = {
          extensions: entry.extensions,
          ...(entry.aliases ? { aliases: entry.aliases } : {}),
          ...(entry.lsp
            ? {
                lsp: {
                  serverName: entry.lsp.serverName,
                  ...(entry.lsp.pathBin ? { pathBin: entry.lsp.pathBin } : {}),
                  ...(entry.lsp.spawnArgs ? { spawnArgs: entry.lsp.spawnArgs } : {}),
                  ...(entry.lsp.handles ? { handles: entry.lsp.handles } : {}),
                  ...(entry.lsp.readyStrategy ? { readyStrategy: entry.lsp.readyStrategy } : {}),
                  ...(entry.lsp.envVar ? { envVar: entry.lsp.envVar } : {}),
                  binaryPath: entry.lsp.binaryPath ?? '',
                  enabled: entry.lsp.enabled ?? true,
                },
              }
            : {}),
        }
        await configApi.set(section, value, 'shared')
        console.info(`[language-registry] preset default languages/${lang}`)
      } catch (e) {
        console.warn(`[language-registry] ensureBuiltinLanguages(${lang}) failed:`, e)
      }
    }),
  )
}

/**
 * 启动加载：预置默认（缺失才写）→ config/list 枚举 languages/* → 逐个 get →
 * 与内置默认合并整体替换 entries。
 * 幂等可重入（重连时 App.vue 会再调一次刷新）；RPC 失败退化为内置表（不抛出）。
 */
async function loadLanguageRegistry(): Promise<void> {
  try {
    await ensureBuiltinLanguages()
    const sections = await configApi.list('shared')
    const langSections = sections.filter((s) => s.startsWith('languages/'))
    const merged: Record<string, LanguageEntry> = { ...DEFAULT_LANGUAGES }
    await Promise.all(
      langSections.map(async (section) => {
        const languageId = section.slice('languages/'.length)
        if (!languageId) return
        try {
          const raw = await configApi.get(section, 'shared')
          const parsed = parseEntry(languageId, raw)
          if (parsed) {
            merged[languageId] = parsed // 配置整体覆盖内置同 id
          } else {
            console.warn(
              `[language-registry] languages/${languageId} 配置形状非法，跳过（退化为内置默认）`,
            )
          }
        } catch (e) {
          console.warn(`[language-registry] 读取 ${section} 失败，跳过:`, e)
        }
      }),
    )
    entries.value = merged
    loaded.value = true
    console.info(
      `[language-registry] 注册表加载完成：${Object.keys(merged).length} 语言（LSP: ${serverLanguages.value.join(', ')}）`,
    )
  } catch (e) {
    // config/list 失败：退化为内置表（保留当前 entries 不动，可能已是内置默认）
    loaded.value = true
    console.warn('[language-registry] config/list 失败，使用内置默认语言表:', e)
  }
}

/** 单条热刷新（config/changed 前缀路由）：重读/移除单个语言条目 */
async function reloadLanguageEntry(languageId: string): Promise<void> {
  try {
    const raw = await configApi.get(`languages/${languageId}`, 'shared')
    const next = { ...entries.value }
    if (raw === null || raw === undefined) {
      // section 已删除：回落内置默认（有则回落，无则移除）
      if (DEFAULT_LANGUAGES[languageId]) next[languageId] = DEFAULT_LANGUAGES[languageId]
      else delete next[languageId]
    } else {
      const parsed = parseEntry(languageId, raw)
      if (parsed) next[languageId] = parsed
      else console.warn(`[language-registry] languages/${languageId} 热更新形状非法，忽略`)
    }
    entries.value = next
  } catch (e) {
    console.warn(`[language-registry] 热刷新 languages/${languageId} 失败:`, e)
  }
}

// ── 派生查询（api/lsp.ts 的 SERVER_LANGUAGES/needsLsp/normalizeServerLanguage 数据源） ──

/** 判断某 languageId 是否需要 LSP（toml/yaml/go 等返回 false，纯高亮） */
export function needsLsp(language: string): boolean {
  return lspLanguageIds.value.has(language)
}

/**
 * 归一到 server languageId（与后端 resolve_spec 对称）：handles 反查
 * （如 javascript → typescript）；非 LSP 语言返回 null。
 */
export function normalizeServerLanguage(language: string): string | null {
  if (!needsLsp(language)) return null
  for (const entry of Object.values(entries.value)) {
    if (!entry.lsp || entry.lsp.enabled === false) continue
    const handles = entry.lsp.handles ?? [entry.languageId]
    if (handles.includes(language)) return entry.languageId
    if (entry.languageId === language) return entry.languageId
  }
  return null
}

// ── 阶段7 B 类前缀路由：languages/{lang} 热重载（仿 tokenizers/snippets） ──
//
// languages 是 per-language 动态 section（语言数运行时才知），不进 settingsRegistry。
// config/changed（set/delete 均触发）经此前缀路由刷新注册表条目；
// EXT_TO_LANGUAGE/needsLsp 均为 computed 派生，刷新后自动生效。
registerPrefixRoute('languages/', async (languageId: string): Promise<void> => {
  await reloadLanguageEntry(languageId)
})

// DEV 调试钩子（e2e 断言用，生产构建被 tree-shake；同 phase7 __mockConfigStore /
// phase8 __melonPluginApi 先例——避免 page.evaluate 动态 import 撞上 HMR 分裂实例）
if (import.meta.env.DEV) {
  ;(window as any).__melonLanguageRegistry = {
    infer: (p: string) => inferLanguageFromPathDev(p),
    needsLsp: (l: string) => lspLanguageIds.value.has(l),
    normalize: (l: string) => {
      for (const entry of Object.values(entries.value)) {
        if (!entry.lsp || entry.lsp.enabled === false) continue
        const handles = entry.lsp.handles ?? [entry.languageId]
        if (handles.includes(l) || entry.languageId === l) return entry.languageId
      }
      return null
    },
    serverLanguages: () =>
      Object.values(entries.value)
        .filter((e) => e.lsp && e.lsp.enabled !== false)
        .map((e) => e.languageId),
    reload: reloadLanguageEntry,
    load: loadLanguageRegistry,
  }
}

/** DEV 钩子内部用：后缀推断（与 utils/language 同数据源） */
function inferLanguageFromPathDev(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return extMap.value[ext] ?? 'plaintext'
}

// ── 顶层导出（App.vue 启动等模块级使用，免 composable 解包） ──

export { loadLanguageRegistry }

// ── 对外 API ──

export function useLanguageRegistry() {
  return {
    entries,
    extMap,
    serverLanguages,
    loaded,
    ensureBuiltinLanguages,
    loadLanguageRegistry,
    reloadLanguageEntry,
    needsLsp,
    normalizeServerLanguage,
  }
}
