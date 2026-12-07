import * as monaco from 'monaco-editor'
// monaco-editor module(editor.main.js)已加载 basic-languages contribution，但其 Monarch 为懒加载
// （contribution 只 registerLanguage+loader，loader 动态 import './{lang}.js'），vite pre-bundle 后
// 懒加载路径失效，导致内置语言（ts/js/html/css/python 等）无高亮。
// 修复：手动 import 各语言 Monarch 定义（静态 import，非懒加载）并 setMonarchTokensProvider 覆盖懒加载 loader。
// basic-languages 子模块无 .d.ts，故用 @ts-ignore；json 高亮由 language/json 模块提供（非 basic-languages）。
// @ts-ignore basic-languages 子模块无类型声明
import { language as tsMonarch, conf as tsConf } from 'monaco-editor/esm/vs/basic-languages/typescript/typescript'
// @ts-ignore
import { language as jsMonarch, conf as jsConf } from 'monaco-editor/esm/vs/basic-languages/javascript/javascript'
// @ts-ignore
import { language as pyMonarch, conf as pyConf } from 'monaco-editor/esm/vs/basic-languages/python/python'
// @ts-ignore
import { language as htmlMonarch, conf as htmlConf } from 'monaco-editor/esm/vs/basic-languages/html/html'
// @ts-ignore
import { language as cssMonarch, conf as cssConf } from 'monaco-editor/esm/vs/basic-languages/css/css'
// @ts-ignore basic-languages cpp（language-registry：内置 C/C++ 高亮，与 ts/py 等同模式）
import { language as cppMonarch, conf as cppConf } from 'monaco-editor/esm/vs/basic-languages/cpp/cpp'
import { configApi } from '@/api/config'
import { DEFAULT_TOKENIZERS, type TokenizerConfig } from '@/config/default-tokenizers'
import type { EditorConfig } from '@/composables/useEditorConfig'
import { registerPrefixRoute } from '@/composables/useSettings'

/**
 * Monaco 集中初始化（阶段 5，未公开的设计文档 §3）：
 * - `setupMonaco()`：worker 配置集中化（仅 editor.worker）+ 禁用内置 TS 诊断
 * - `loadTokenizers()`/`registerTokenizer()`：语法高亮配置化
 *   （tokenizers/{lang}.json，与 useSnippets 同构，未公开的设计文档 §4.13）
 * - `getEditorOptions()`：三处编辑器（EditorView/MonacoEditor/DiffEditorView）统一 options
 */

// ── 1. worker 配置集中化 + 禁用内置 TS 诊断（§3.1）──

let setupDone = false

/**
 * 初始化 Monaco 全局环境。幂等。
 *
 * 只引入 editor.worker：json/css/html/ts 的 Monaco 内置 worker 默认自带诊断/补全，
 * 与对应 LSP server 会双重诊断/补全（双份波浪线、双份补全列表），统一不配。
 * 这些语言的诊断/补全/格式化全部走 LSP。
 *
 * 注意：worker 模块为动态 import（静态 `?worker` 顶层 import 会被 vitest 的
 * `monaco-editor` 路径别名错误改写、导致单测无法加载本模块）。editor.worker
 * 由 Monaco 在首个 editor 创建后才实例化，异步加载无竞争。
 */
export async function setupMonaco(): Promise<void> {
  if (setupDone) return
  setupDone = true

  // 1. worker 配置（原 MonacoEditor.vue:11-15，迁入集中化）
  const { default: EditorWorker } = await import(
    'monaco-editor/esm/vs/editor/editor.worker?worker'
  )
  self.MonacoEnvironment = {
    getWorker() {
      return new EditorWorker() // 所有语言共用 editor worker（纯编辑能力）
    },
  }

  // 2. 内置语言高亮：手动注册 Monarch 覆盖懒加载 loader（懒加载在 vite 下失效）
  //    typescript/javascript/python/html/css/json 等用 Monaco 内置 Monarch，无需 tokenizers 配置
  const builtinMonarchs: Array<[string, monaco.languages.IMonarchLanguage, monaco.languages.LanguageConfiguration]> = [
    ['typescript', tsMonarch, tsConf],
    ['javascript', jsMonarch, jsConf],
    ['python', pyMonarch, pyConf],
    ['html', htmlMonarch, htmlConf],
    ['css', cssMonarch, cssConf],
    ['cpp', cppMonarch, cppConf], // language-registry：C/C++（Monaco languageId，c/cpp 共用）
  ]
  for (const [lang, monarch, conf] of builtinMonarchs) {
    if (!monarch || !monarch.tokenizer) {
      console.warn(`[monaco-setup] ${lang} monarch invalid（import 失败或结构异常）:`, typeof monarch)
      continue
    }
    monaco.languages.setMonarchTokensProvider(lang, monarch)
    monaco.languages.setLanguageConfiguration(lang, conf)
  }

  // language/typescript|javascript contribution 的 loader 在首次创建 ts/js model 时
  // 会用 tsMode/jsMode 的 Monarch 覆盖上述注册（其懒加载在 vite 下失效，覆盖后无高亮）。
  // 用 onLanguage hook 在语言激活（loader 覆盖）后重新注册 basic-languages Monarch 兜底。
  monaco.languages.onLanguage('typescript', () => {
    monaco.languages.setMonarchTokensProvider('typescript', tsMonarch)
  })
  monaco.languages.onLanguage('javascript', () => {
    monaco.languages.setMonarchTokensProvider('javascript', jsMonarch)
  })

  // 2b. DEFAULT_TOKENIZERS（rust/vue/toml/json）同步注册兜底 Monarch。
  //   这些语言无 Monaco 内置 basic-languages（或懒加载在 vite 下失效），
  //   若仅依赖 loadTokenizers() 异步注册，存在时序竞争：
  //   - 用户可能在 loadTokenizers 完成前打开 .rs 文件 → model 用 plaintext 创建
  //   - 内置 contribution loader（rust 有内置 basic-languages）可能覆盖 registerTokenizer 注册
  //     且 onLanguage 兜底未触发（loader 加载失败或时序问题）
  //   同步注册保证这些语言始终有可用高亮；loadTokenizers 后续从 configApi 读取用户自定义配置覆盖。
  for (const lang of Object.keys(DEFAULT_TOKENIZERS)) {
    const cfg = DEFAULT_TOKENIZERS[lang]
    if (!cfg.monarch) continue
    if (!monaco.languages.getLanguages().some((l) => l.id === lang)) {
      monaco.languages.register({
        id: lang,
        extensions: cfg.extensions ?? [],
        aliases: cfg.aliases ?? [lang],
      })
    }
    const monarch = normalizeMonarch(cfg.monarch)
    monaco.languages.setMonarchTokensProvider(lang, monarch)
    // onLanguage 兜底：内置 contribution loader 在语言激活时可能覆盖上述注册，
    // 在覆盖后重新注册 DEFAULT_TOKENIZERS Monarch。
    monaco.languages.onLanguage(lang, () => {
      monaco.languages.setMonarchTokensProvider(lang, monarch)
    })
    if (cfg.configuration) {
      monaco.languages.setLanguageConfiguration(lang, reviveConfiguration(cfg.configuration))
    }
  }

  // 3. 禁用 Monaco 内置 TS 诊断（双保险，确保只走 LSP）
  monaco.languages.typescript?.typescriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSyntaxValidation: true,
  })
  monaco.languages.typescript?.javascriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSyntaxValidation: true,
  })
}

// ── 2. 语法高亮配置化（§3.2，与 useSnippets 同构）──

const registeredTokenizers = new Set<string>()

/** 首次启动预置默认 tokenizer（已存在不覆盖，保留用户自定义） */
export async function ensureBuiltinTokenizers(): Promise<void> {
  await Promise.all(
    Object.keys(DEFAULT_TOKENIZERS).map(async (lang) => {
      const section = `tokenizers/${lang}`
      try {
        if ((await configApi.get(section, 'shared')) !== null) return // 已存在不覆盖
        await configApi.set(section, DEFAULT_TOKENIZERS[lang], 'shared')
      } catch (e) {
        console.warn(`[monaco-setup] ensureBuiltinTokenizers(${lang}) failed:`, e)
      }
    })
  )
}

/**
 * LanguageConfiguration 的正则字段从 JSON string 还原为 RegExp。
 * （tokenizer 配置经 configApi 存 JSON，RegExp 不可序列化，见 default-tokenizers.ts 约定）
 */
function reviveConfiguration(
  cfg: monaco.languages.LanguageConfiguration
): monaco.languages.LanguageConfiguration {
  const ind = cfg.indentationRules as unknown as
    | Record<'increaseIndentPattern' | 'decreaseIndentPattern', unknown>
    | undefined
  if (ind) {
    for (const key of ['increaseIndentPattern', 'decreaseIndentPattern'] as const) {
      if (typeof ind[key] === 'string') {
        ind[key] = new RegExp(ind[key] as string)
      }
    }
  }
  return cfg
}

/** 加载并注册某语言 tokenizer（从 #core-config 读 tokenizers/{lang}） */
export async function registerTokenizer(lang: string): Promise<void> {
  if (registeredTokenizers.has(lang)) return
  try {
    const cfg = (await configApi.get(`tokenizers/${lang}`, 'shared')) as TokenizerConfig | null
    if (!cfg || !cfg.monarch) return
    if (!monaco.languages.getLanguages().some((l) => l.id === lang)) {
      // Monaco 原生 API 为 languages.register；registerLanguage 为设计文档命名，做兼容回退
      const registerLang =
        (monaco.languages as any).registerLanguage?.bind(monaco.languages) ??
        monaco.languages.register.bind(monaco.languages)
      registerLang({
        id: lang,
        extensions: cfg.extensions ?? [],
        aliases: cfg.aliases ?? [lang],
      })
    }
    // tokenizers/{lang}.json 经 JSON 序列化后存在两处 key 顺序问题（Monarch 对顺序敏感）：
    //  1. tokenizer 的状态 key 按字母序重排（comment 排在 root 前）→ 初始状态错为 comment，
    //     全文 tokenize 成注释。withRootFirst 把 'root' 提到第一位。
    //  2. cases 的 key 按字母序重排（@default 排在 @keywords 前）→ @default 总是命中短路，
    //     关键字全部匹配到 identifier。normalizeMonarchCases 把 @default 移到最后。
    const monarch = normalizeMonarch(cfg.monarch)
    monaco.languages.setMonarchTokensProvider(lang, monarch)
    // basic-languages/{lang} contribution 的 loader 在首次激活该语言 model 时用懒加载 Monarch
    // 覆盖上述注册（懒加载在 vite 下失效，覆盖后无高亮）。onLanguage hook 在激活（覆盖）后
    // 重新注册 tokenizers Monarch 兜底。
    monaco.languages.onLanguage(lang, () => {
      monaco.languages.setMonarchTokensProvider(lang, monarch)
    })
    if (cfg.configuration) {
      monaco.languages.setLanguageConfiguration(lang, reviveConfiguration(cfg.configuration))
    }
    registeredTokenizers.add(lang)
  } catch (e) {
    console.warn(`[monaco-setup] registerTokenizer(${lang}) failed:`, e)
  }
}

/** 把 Monarch tokenizer 的 'root' 状态提到对象第一位（Monaco 以第一个 key 作为初始状态） */
function withRootFirst(monarch: monaco.languages.IMonarchLanguage): monaco.languages.IMonarchLanguage {
  const tokenizer = monarch.tokenizer as Record<string, unknown>
  if (!tokenizer || !('root' in tokenizer)) return monarch
  const ordered: Record<string, unknown> = { root: tokenizer.root }
  for (const [key, value] of Object.entries(tokenizer)) {
    if (key !== 'root') ordered[key] = value
  }
  return { ...monarch, tokenizer: ordered as monaco.languages.IMonarchLanguage['tokenizer'] }
}

/**
 * 修正 Monarch cases 的 key 顺序：把 `@default` / `@` / `''` 移到最后。
 *
 * Monarch cases 按顺序短路匹配，第一个命中的胜出；`@default` 的 test 为 undefined
 * （总是命中），必须放在最后，否则会短路后续 `@keywords` / `@typeKeywords` 等匹配。
 *
 * tokenizers/{lang}.json 经 JSON 序列化后 key 按字母序重排，`@default`（d）会被排到
 * `@keywords`（k）之前，导致关键字全部命中 `@default` → identifier，高亮失效。
 * 这里还原源码中的 key 顺序（@default 最后）。
 */
function normalizeMonarchCases(monarch: monaco.languages.IMonarchLanguage): monaco.languages.IMonarchLanguage {
  const tokenizer = monarch.tokenizer as Record<string, unknown>
  if (!tokenizer) return monarch
  const normalized: Record<string, unknown> = {}
  for (const [state, rules] of Object.entries(tokenizer)) {
    normalized[state] = normalizeRules(rules)
  }
  return { ...monarch, tokenizer: normalized as monaco.languages.IMonarchLanguage['tokenizer'] }
}

/** 遍历某状态的规则数组，对含 cases 的 action 做 @default 后移 */
function normalizeRules(rules: unknown): unknown {
  if (!Array.isArray(rules)) return rules
  return rules.map((rule) => {
    // 数组形式规则：[pattern, action] 或 [pattern, action, nextState]
    if (Array.isArray(rule)) {
      const action = rule[1]
      if (action && typeof action === 'object' && 'cases' in action) {
        const newRule = [...rule]
        newRule[1] = { ...action, cases: reorderCases((action as any).cases) }
        return newRule
      }
      return rule
    }
    // 对象形式规则：{ regex, action }
    if (rule && typeof rule === 'object' && 'action' in rule) {
      const action = (rule as any).action
      if (action && typeof action === 'object' && 'cases' in action) {
        return { ...rule, action: { ...action, cases: reorderCases(action.cases) } }
      }
    }
    return rule
  })
}

/** 把 cases 对象中的 @default / @ / '' 移到最后（Monarch 按顺序短路匹配） */
function reorderCases(cases: Record<string, unknown>): Record<string, unknown> {
  if (!cases || typeof cases !== 'object') return cases
  const ordered: Record<string, unknown> = {}
  let defaultEntry: [string, unknown] | null = null
  for (const [key, value] of Object.entries(cases)) {
    if (key === '@default' || key === '@' || key === '') {
      defaultEntry = [key, value]
    } else {
      ordered[key] = value
    }
  }
  if (defaultEntry) {
    ordered[defaultEntry[0]] = defaultEntry[1]
  }
  return ordered
}

/** 组合归一化：root 提前 + cases @default 后移（tokenizers JSON 反序列化后必须调用） */
function normalizeMonarch(monarch: monaco.languages.IMonarchLanguage): monaco.languages.IMonarchLanguage {
  return normalizeMonarchCases(withRootFirst(monarch))
}

/** 初始化：预置默认 + 注册内置语言 tokenizer（应用认证完成后的初始化路径中调用） */
export async function loadTokenizers(): Promise<void> {
  await ensureBuiltinTokenizers()
  await Promise.all(Object.keys(DEFAULT_TOKENIZERS).map(registerTokenizer))
  // 暴露 monaco 到 window（调试/E2E 验证语言注册与 token 用，无副作用）
  ;(globalThis as any).monaco = monaco
}

// ── 阶段7：登记 tokenizers/{lang} 前缀路由到 useSettings 分发中心（B 类）──
//
// tokenizers 是 per-language 动态 section（tokenizers/{lang}，语言数运行时才知），
// 不进 settingsRegistry（不进面板 / 不进三层合并 / 不进 schema 校验），仍 shared scope 全局共享。
// config/changed 广播经此前缀路由触发 reload + apply，与 A 类域（editor 等）互不干扰。
// apply 内聚在 onLoad 回调内（不用 registerApply，那是 A 类域的 apply 注册表）。
//
// 设计依据：未公开的设计文档 §4.3 / §2.5
registerPrefixRoute('tokenizers/', async (lang: string): Promise<void> => {
  // 清 registeredTokenizers 以确保 reload 语义（registerTokenizer 内部幂等去重，等价于原 reloadTokenizer）
  registeredTokenizers.delete(lang)
  // load + apply：从 configApi.get(`tokenizers/${lang}`, 'shared') 读取并 setMonarchTokensProvider
  await registerTokenizer(lang)
})

// ── 3. 共享 editor options（§3.3 / §6.2）──

/** 统一编辑器选项（替换 EditorView/MonacoEditor/DiffEditorView 三处硬编码） */
export function getEditorOptions(
  config?: Partial<EditorConfig>
): monaco.editor.IStandaloneEditorConstructionOptions {
  const c = config ?? {}
  return {
    theme: 'vs-dark',
    automaticLayout: true,
    fontSize: c.fontSize ?? 14,
    tabSize: c.tabSize ?? 4,
    insertSpaces: c.insertSpaces ?? true,
    lineNumbers: (c.lineNumbers as any) ?? 'on',
    minimap: { enabled: false },
    wordWrap: (c.wordWrap as any) ?? 'off',
    renderWhitespace: 'none',
    scrollBeyondLastLine: false,
    // 大文件自动降级（超阈值停用 tokenization/词补全等重特性）——20MiB 可编辑
    // 上限（未公开的设计文档 §14.3）的实际性能兜底。当前与 Monaco 默认值相同，显式声明
    // 是为把这一依赖钉进代码，防版本升级改默认值时静默失去保护。
    largeFileOptimizations: true,
  }
}
