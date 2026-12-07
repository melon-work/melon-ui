import * as monaco from 'monaco-editor'
import { configApi } from '@/api/config'
import { DEFAULT_SNIPPETS, type Snippet, type SnippetFile } from '@/config/default-snippets'
import { registerPrefixRoute } from './useSettings'

/**
 * Snippet 管理：从 #core-config 加载用户 snippet 并注册到 Monaco CompletionItemProvider。
 *
 * 设计要点：
 * - snippet 存储位置：`data/config/shared/snippets/{lang}.json`（通过 #core-config 的 shared scope）
 * - section 名：`snippets/rust`、`snippets/markdown`（`/` 对应子目录，由后端 #core-config 解析）
 * - JSON 格式与 VSCode snippet 完全兼容：`{ name: { prefix, body, description } }`
 * - 与 LSP 补全共存：Monaco 多个 CompletionItemProvider 结果自动合并到建议列表
 * - 首次启动预置：检测 `snippets/rust` 不存在时写入 DEFAULT_SNIPPETS
 */

// 已加载的 snippet 缓存：lang → snippet 列表
const snippetCache = new Map<string, Snippet[]>()

// 已注册 Provider 的语言集合（避免重复注册）
const registeredLanguages = new Set<string>()

// 加载中的语言集合（避免并发重复加载）
const loadingPromises = new Map<string, Promise<Snippet[]>>()

/**
 * 从 #core-config 加载指定语言的 snippet。
 *
 * @param lang 语言 ID（如 'rust'、'markdown'）
 * @returns snippet 列表（已缓存，重复调用不会重复 RPC）
 */
export async function loadSnippets(lang: string): Promise<Snippet[]> {
  // 命中缓存直接返回
  const cached = snippetCache.get(lang)
  if (cached) return cached

  // 避免并发重复加载
  const inflight = loadingPromises.get(lang)
  if (inflight) return inflight

  const promise = (async () => {
    try {
      const section = `snippets/${lang}`
      const data = await configApi.get(section, 'shared')
      if (!data || typeof data !== 'object') {
        snippetCache.set(lang, [])
        return []
      }
      const snippets = Object.values(data as SnippetFile).filter(
        (s): s is Snippet => !!s && typeof s.prefix === 'string' && typeof s.body === 'string'
      )
      snippetCache.set(lang, snippets)
      return snippets
    } catch (err) {
      console.debug(`[useSnippets] loadSnippets(${lang}) failed:`, err)
      snippetCache.set(lang, [])
      return []
    } finally {
      loadingPromises.delete(lang)
    }
  })()

  loadingPromises.set(lang, promise)
  return promise
}

/**
 * 为指定语言注册 Monaco CompletionItemProvider。
 *
 * 与 LSP Provider 共存：Monaco 会自动合并多个 Provider 的结果。
 * 同一语言只注册一次（幂等）。
 */
export function registerSnippetProvider(lang: string): void {
  if (registeredLanguages.has(lang)) return
  // 防御：测试环境或 Monaco 未完整初始化时静默跳过
  if (!monaco.languages?.registerCompletionItemProvider) {
    console.debug(`[useSnippets] monaco.languages.registerCompletionItemProvider not available, skip ${lang}`)
    return
  }
  registeredLanguages.add(lang)

  monaco.languages.registerCompletionItemProvider(lang, {
    // 不设 triggerCharacters，避免与 LSP Provider 的 `.` `:` `/` 冲突
    // snippet 通过前缀匹配触发，输入字母时即会查询
    triggerCharacters: [],
    async provideCompletionItems(model, position) {
      const snippets = snippetCache.get(lang) ?? (await loadSnippets(lang))
      if (snippets.length === 0) return { suggestions: [] }

      const word = model.getWordUntilPosition(position)
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      }

      return {
        suggestions: snippets.map((s) => ({
          label: s.prefix,
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: s.body,
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          detail: s.description || 'snippet',
          sortText: 'z_' + s.prefix, // 让 snippet 排在 LSP 补全之后
          range,
        })),
      }
    },
  })
}

/**
 * 首次启动预置默认 snippet。
 *
 * 检测 `snippets/{lang}` section 不存在时，写入 DEFAULT_SNIPPETS 中的默认内容。
 * 已存在的 section 不覆盖（保留用户自定义）。
 *
 * @param langs 要预置的语言列表，默认 ['rust', 'markdown']
 */
export async function ensureBuiltinSnippets(langs: string[] = ['rust', 'markdown']): Promise<void> {
  await Promise.all(
    langs.map(async (lang) => {
      const section = `snippets/${lang}`
      try {
        const existing = await configApi.get(section, 'shared')
        if (existing !== null) {
          // 已存在（用户自定义或之前预置过），不覆盖
          return
        }
        const defaults = DEFAULT_SNIPPETS[section]
        if (!defaults) return
        await configApi.set(section, defaults, 'shared')
        console.info(`[useSnippets] preset default snippets for ${lang}`)
      } catch (err) {
        console.warn(`[useSnippets] ensureBuiltinSnippets(${lang}) failed:`, err)
      }
    })
  )
}

/**
 * 初始化 snippet 系统：预置默认 snippet + 注册 Provider + 预加载。
 *
 * 应在应用启动时调用一次（如 App.vue 的 onMounted）。
 */
export async function initSnippets(langs: string[] = ['rust', 'markdown']): Promise<void> {
  // 1. 预置默认 snippet（首次启动写入）
  await ensureBuiltinSnippets(langs)
  // 2. 注册 Monaco Provider
  for (const lang of langs) {
    registerSnippetProvider(lang)
  }
  // 3. 预加载 snippet 到缓存
  await Promise.all(langs.map((lang) => loadSnippets(lang)))
}

// ── 阶段7：登记 snippets/{lang} 前缀路由到 useSettings 分发中心（B 类）──
//
// snippets 是 per-language 动态 section（snippets/{lang}，语言数运行时才知），
// 不进 settingsRegistry（不进面板 / 不进三层合并 / 不进 schema 校验），仍 shared scope 全局共享。
// config/changed 广播经此前缀路由触发 reload + apply，与 A 类域（editor 等）互不干扰。
// apply 内聚在 onLoad 回调内（不用 registerApply，那是 A 类域的 apply 注册表）。
//
// 设计依据：未公开的设计文档 §4.3 / §2.5
registerPrefixRoute('snippets/', async (lang: string): Promise<void> => {
  // 清缓存以确保 reload 语义（避免 loadSnippets 命中旧缓存，等价于原 reloadSnippets）
  snippetCache.delete(lang)
  loadingPromises.delete(lang)
  // load：从 configApi.get(`snippets/${lang}`, 'shared') 读取并写入 snippetCache
  await loadSnippets(lang)
  // apply：注册 Monaco CompletionItemProvider（幂等，已注册则跳过）
  registerSnippetProvider(lang)
})

/**
 * 更新单个语言的 snippet（写入 #core-config 并刷新缓存）。
 *
 * @param lang 语言 ID
 * @param snippets 完整的 snippet 文件内容（整体覆盖语义）
 */
export async function saveSnippets(lang: string, snippets: SnippetFile): Promise<void> {
  const section = `snippets/${lang}`
  await configApi.set(section, snippets, 'shared')
  // 刷新缓存
  const list = Object.values(snippets).filter(
    (s): s is Snippet => !!s && typeof s.prefix === 'string' && typeof s.body === 'string'
  )
  snippetCache.set(lang, list)
}

// 测试辅助：清空缓存和注册状态（仅用于单元测试）
export function _resetForTest(): void {
  snippetCache.clear()
  registeredLanguages.clear()
  loadingPromises.clear()
}

// 测试辅助：读取缓存（仅用于单元测试）
export function _getCachedSnippets(lang: string): Snippet[] | undefined {
  return snippetCache.get(lang)
}
