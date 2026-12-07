/**
 * 内置默认语言注册表（language-registry 阶段）
 *
 * 设计依据：未公开的设计文档 §1
 *
 * 与后端 plugin-lsp 的 BUILTIN_LANGUAGES_JSON 同源同形（LSP 9 条目）；
 * 另含仅高亮语言条目（toml/yaml/markdown/go —— 阶段5 EXT_TO_LANGUAGE 的
 * 非 LSP 部分，后端不需要它们，前端推断/高亮/snippet 需要）。
 *
 * 运行时 `languages/{lang}` 配置同 languageId 整体覆盖内置条目（与后端合并语义对称）。
 * 配置 RPC 失败时前端退化为纯内置表（语言推断永不因后端不可用而失效）。
 */

export interface LanguageLspSpec {
  serverName: string
  pathBin?: string
  spawnArgs?: string[]
  /** 该 server 处理的 languageId 集合（如 typescript 声明处理 ts+js），缺省 = [languageId] */
  handles?: string[]
  readyStrategy?: 'initializeDone' | 'rustAnalyzer'
  envVar?: string
  binaryPath?: string
  enabled?: boolean
}

export interface LanguageEntry {
  languageId: string
  extensions: string[]
  aliases?: string[]
  /** 缺失 = 仅高亮语言（needsLsp=false） */
  lsp?: LanguageLspSpec
}

/** 内置默认（keyed by languageId）。确保与后端 BUILTIN_LANGUAGES_JSON 的 9 条 LSP 条目一致。 */
export const DEFAULT_LANGUAGES: Record<string, LanguageEntry> = {
  rust: {
    languageId: 'rust',
    extensions: ['rs'],
    lsp: {
      serverName: 'rust-analyzer',
      pathBin: 'rust-analyzer',
      spawnArgs: [],
      handles: ['rust'],
      readyStrategy: 'rustAnalyzer',
      envVar: 'MELON_RUST_ANALYZER',
    },
  },
  typescript: {
    languageId: 'typescript',
    extensions: ['ts', 'tsx', 'mts', 'cts'],
    lsp: {
      serverName: 'typescript-language-server',
      pathBin: 'typescript-language-server',
      spawnArgs: ['--stdio'],
      handles: ['typescript', 'javascript'], // js 归一
      envVar: 'MELON_TS_LS',
    },
  },
  // 仅前端推断条目：LSP 由 typescript.handles 归一覆盖（后端同构）
  javascript: {
    languageId: 'javascript',
    extensions: ['js', 'jsx', 'mjs', 'cjs'],
  },
  html: {
    languageId: 'html',
    extensions: ['html', 'htm'],
    lsp: {
      serverName: 'vscode-html-languageserver',
      pathBin: 'vscode-html-language-server',
      spawnArgs: ['--stdio'],
      handles: ['html'],
      envVar: 'MELON_HTML_LS',
    },
  },
  css: {
    languageId: 'css',
    extensions: ['css', 'scss', 'less'],
    lsp: {
      serverName: 'vscode-css-languageserver',
      pathBin: 'vscode-css-language-server',
      spawnArgs: ['--stdio'],
      handles: ['css'],
      envVar: 'MELON_CSS_LS',
    },
  },
  json: {
    languageId: 'json',
    extensions: ['json', 'jsonc'],
    lsp: {
      serverName: 'vscode-json-languageserver',
      pathBin: 'vscode-json-language-server',
      spawnArgs: ['--stdio'],
      handles: ['json'],
      envVar: 'MELON_JSON_LS',
    },
  },
  vue: {
    languageId: 'vue',
    extensions: ['vue'],
    lsp: {
      serverName: 'vue-language-server',
      pathBin: 'vue-language-server',
      spawnArgs: ['--stdio'],
      handles: ['vue'],
      envVar: 'MELON_VUE_LS',
    },
  },
  python: {
    languageId: 'python',
    extensions: ['py', 'pyw'],
    lsp: {
      serverName: 'pyright-langserver',
      pathBin: 'pyright-langserver',
      spawnArgs: ['--stdio'],
      handles: ['python'],
      envVar: 'MELON_PYRIGHT',
    },
  },
  cpp: {
    languageId: 'cpp',
    extensions: ['c', 'cpp', 'cc', 'cxx', 'h', 'hpp'],
    aliases: ['C', 'C++'],
    lsp: {
      serverName: 'clangd',
      pathBin: 'clangd',
      spawnArgs: [],
      handles: ['cpp'],
    },
  },
  // ── 仅高亮语言（阶段5 EXT_TO_LANGUAGE 非 LSP 部分保留；无 lsp 键） ──
  toml: { languageId: 'toml', extensions: ['toml'] },
  yaml: { languageId: 'yaml', extensions: ['yaml', 'yml'] },
  markdown: { languageId: 'markdown', extensions: ['md'] },
  go: { languageId: 'go', extensions: ['go'] },
}
