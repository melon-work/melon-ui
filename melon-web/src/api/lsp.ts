// LSP API 封装 — 与后端 #core-lsp 通信层。
// 阶段3设计：未公开的设计文档 §1
//
// ★ URI 来源约定（陷阱3）：已打开文档的 URI 一律取自 Monaco model 自身的
// model.uri.toString()，绝不由 filePath 重新拼接。modelManager 创建 model 时用
// monaco.Uri.file(...)，其 toString() 才是诊断 markers 配对、monaco.editor.getModel(uri)
// 查找时唯一能匹配的 key。filePathToLspUri 仅供无 model 场景（如 ProblemsView 跳转
// 的近似还原）使用，不作主路径。

import { rpcClient } from './client'
import * as monaco from 'monaco-editor'

// ── LSP 基础类型（与后端 未公开的设计文档 §5 对齐） ──

/** 0-based 行/列 */
export interface Position {
  line: number
  character: number
}

export interface Range {
  start: Position
  end: Position
}

export interface Location {
  uri: string
  range: Range
}

export interface Diagnostic {
  range: Range
  severity: 1 | 2 | 3 | 4 // Error | Warning | Info | Hint
  code?: string | number
  source?: string
  message: string
  relatedInformation?: { location: Location; message: string }[]
}

export interface Hover {
  contents: monaco.IMarkdownString | monaco.IMarkdownString[] | string
  range?: Range
}

export interface CompletionItem {
  label: string
  kind?: number
  detail?: string
  documentation?: string | { value: string; kind?: 'markdown' | 'plaintext' }
  insertText?: string
  insertTextFormat?: number
}

export interface DocumentSymbol {
  name: string
  detail?: string
  kind: number
  range: Range
  selectionRange: Range
  children?: DocumentSymbol[]
}

/**
 * LSP 扁平符号 SymbolInformation：协议规定的 documentSymbol 另一种响应形态——server 不支持
 * 层级符号，或客户端未声明 hierarchicalDocumentSymbolSupport 时返回（rust-analyzer/clangd
 * 按能力声明二选一；html/css/json server 恒为此形态）。无 selectionRange/children。
 */
export interface SymbolInformation {
  name: string
  kind: number
  deprecated?: boolean
  location: { uri: string; range: Range }
  containerName?: string
}

/** textDocument/documentSymbol 原始响应：嵌套 DocumentSymbol 与扁平 SymbolInformation 可混用 */
export type DocumentSymbolResponse = Array<DocumentSymbol | SymbolInformation> | null

export interface TextEdit {
  range: Range
  newText: string
}

export interface WorkspaceEdit {
  changes?: Record<string, TextEdit[]>
  documentChanges?: any[]
}

export interface LspCapabilities {
  capabilities: Record<string, any>
  serverInfo?: { name?: string; version?: string }
}

export type LspStatus = 'idle' | 'indexing' | 'ready' | 'crashed' | 'not_installed'

// ── 阶段5：多语言支持 → language-registry 注册表派生 ──
// 设计变更：未公开的设计文档 §3
// SERVER_LANGUAGES/needsLsp/normalizeServerLanguage 不再硬编码，
// 由 useLanguageRegistry 从 languages/{lang} 配置 + 内置默认派生（支持热刷新）。

import { useLanguageRegistry } from '@/composables/useLanguageRegistry'

const {
  serverLanguages: serverLanguagesRef,
  needsLsp: needsLspImpl,
  normalizeServerLanguage: normalizeImpl,
} = useLanguageRegistry()

/**
 * languageId（language-registry 后为开放集合：配置可加语言，放宽为 string；
 * 保留类型名兼容既有签名）
 */
export type SupportedLanguage = string

/** 需启动 LSP server 的语言（注册表派生；js 归一到 typescript，无需单独 initialize） */
export function serverLanguages(): SupportedLanguage[] {
  return serverLanguagesRef.value
}

/** 判断某 languageId 是否需要 LSP（toml/yaml/go 等返回 false，纯高亮） */
export function needsLsp(language: string): boolean {
  return needsLspImpl(language)
}

/** 归一：js -> typescript（与后端 resolve_spec 对称，注册表 handles 反查）；非 LSP 语言返回 null */
export function normalizeServerLanguage(language: string): SupportedLanguage | null {
  return normalizeImpl(language)
}

// ── API 封装（target = '#core-lsp'） ──

export const lspApi = {
  /**
   * 初始化某语言的 LSP server（spawn + 握手）。
   * 阶段5：languageId 必填；缺省 'rust' 仅为兼容阶段3旧调用方（后端同样将缺省视为 rust）。
   */
  initialize: (rootPath: string, languageId: SupportedLanguage = 'rust'): Promise<LspCapabilities> =>
    rpcClient.call('#core-lsp', 'lsp/initialize', { rootPath, languageId }),

  /** 关闭 LSP：指定 languageId 关某语言 server；缺省关全部 */
  shutdown: (languageId?: SupportedLanguage) =>
    rpcClient.call('#core-lsp', 'lsp/shutdown', languageId ? { languageId } : {}),

  /**
   * 热重载语言注册表：后端重新枚举 languages/* 合并 specs（运行中 server 实例不动，
   * 新配置下次 spawn 生效）。响应 loaded 为注册表中含 lsp 的 languageId 列表。
   */
  reloadLanguages: (): Promise<{ loaded: string[] }> =>
    rpcClient.call('#core-lsp', 'lsp/reloadLanguages', {}),

  // ── 文档同步（Full 全文） ──
  textDocumentDidOpen: (uri: string, languageId: string, version: number, content: string) =>
    rpcClient.call('#core-lsp', 'lsp/textDocumentDidOpen', { uri, languageId, version, content }),

  textDocumentDidChange: (uri: string, version: number, content: string) =>
    rpcClient.call('#core-lsp', 'lsp/textDocumentDidChange', { uri, version, content }),

  textDocumentDidSave: (uri: string, text?: string) =>
    rpcClient.call('#core-lsp', 'lsp/textDocumentDidSave', { uri, text }),

  textDocumentDidClose: (uri: string) =>
    rpcClient.call('#core-lsp', 'lsp/textDocumentDidClose', { uri }),

  // ── 特性请求 ──
  hover: (uri: string, position: Position): Promise<Hover | null> =>
    rpcClient.call('#core-lsp', 'lsp/hover', { uri, position }),

  completion: (uri: string, position: Position, context?: any): Promise<CompletionItem[] | null> =>
    rpcClient.call('#core-lsp', 'lsp/completion', { uri, position, context }),

  signatureHelp: (uri: string, position: Position) =>
    rpcClient.call('#core-lsp', 'lsp/signatureHelp', { uri, position }),

  definition: (uri: string, position: Position): Promise<Location | Location[] | null> =>
    rpcClient.call('#core-lsp', 'lsp/definition', { uri, position }),

  references: (uri: string, position: Position, includeDeclaration = true): Promise<Location[]> =>
    rpcClient.call('#core-lsp', 'lsp/references', { uri, position, includeDeclaration }),

  /** 原始响应两种形态并存，消费前须经 toDocumentSymbols 归一（lspClient.documentSymbol 已做） */
  documentSymbol: (uri: string): Promise<DocumentSymbolResponse> =>
    rpcClient.call('#core-lsp', 'lsp/documentSymbol', { uri }),

  rename: (uri: string, position: Position, newName: string): Promise<WorkspaceEdit | null> =>
    rpcClient.call('#core-lsp', 'lsp/rename', { uri, position, newName }),

  codeAction: (uri: string, range: Range, context: any) =>
    rpcClient.call('#core-lsp', 'lsp/codeAction', { uri, range, context }),

  formatting: (uri: string, options: any): Promise<TextEdit[]> =>
    rpcClient.call('#core-lsp', 'lsp/formatting', { uri, options }),

  inlayHint: (uri: string, range?: Range) =>
    rpcClient.call('#core-lsp', 'lsp/inlayHint', { uri, range }),

  /** 解析 InlayHint 完整内容（如长 tooltip 的延迟加载） */
  inlayHintResolve: (hint: any): Promise<any> =>
    rpcClient.call('#core-lsp', 'lsp/inlayHintResolve', hint),
}

// ── 通知订阅封装（onNotification handler 签名为 (params, headers)，单参使用即可） ──

/** 订阅诊断（RA → #core-lsp 广播） */
export function onPublishDiagnostics(
  handler: (params: { uri: string; diagnostics: Diagnostic[] }) => void,
): () => void {
  return rpcClient.onNotification('textDocument/publishDiagnostics', (params) => {
    handler(params as { uri: string; diagnostics: Diagnostic[] })
  })
}

/** LSP 状态变更通知载荷（阶段5：新增 languageId/serverName 标识哪个 server） */
export interface LspStatusEvent {
  status: 'indexing' | 'ready' | 'crashed' | 'not_installed'
  message?: string
  languageId?: string // 阶段5新增
  serverName?: string // 阶段5新增
}

/** 订阅 LSP 状态变更（索引中/就绪/崩溃/未安装） */
export function onLspStatusChanged(handler: (e: LspStatusEvent) => void): () => void {
  return rpcClient.onNotification('lsp/statusChanged', (p) => handler(p as LspStatusEvent))
}

/** 订阅 $/progress（索引进度） */
export function onProgress(
  handler: (params: { token: string | number; value: any }) => void,
): () => void {
  return rpcClient.onNotification('$/progress', (params) => {
    handler(params as { token: string | number; value: any })
  })
}

/** 订阅 window/showMessage（RA 弹窗消息） */
export function onShowMessage(
  handler: (params: { type: 1 | 2 | 3 | 4; message: string; serverName?: string }) => void,
): () => void {
  return rpcClient.onNotification('window/showMessage', (params) => {
    handler(params as { type: 1 | 2 | 3 | 4; message: string; serverName?: string })
  })
}

// ── URI / Position / Range / Marker 转换工具 ──

/**
 * filePath（POSIX 风格，如 E:/proj/a.rs）→ file:// URI。
 * ⚠️ 仅用于无 Monaco model 的场景（如 ProblemsView 跳转的近似还原）。
 * 已打开文档的权威 URI 必须取 model.uri.toString()，勿用本函数重算（见上方约定）。
 */
export function filePathToLspUri(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  if (normalized.startsWith('/')) return `file://${normalized}`
  return `file:///${normalized}`
}

/** file:// URI → filePath */
export function lspUriToFilePath(uri: string): string {
  let path = uri.startsWith('file://') ? uri.slice('file://'.length) : uri
  // 去掉 Windows 盘符前的额外 /
  path = path.replace(/^\/([A-Za-z]:)/, '$1')
  return path
}

/** Monaco Position（1-based line）→ LSP Position（0-based line） */
export function monacoToLspPosition(pos: { lineNumber: number; column: number }): Position {
  return { line: pos.lineNumber - 1, character: pos.column - 1 }
}

/** LSP Position → Monaco Position */
export function lspToMonacoPosition(pos: Position): monaco.Position {
  return new monaco.Position(pos.line + 1, pos.character + 1)
}

/** LSP Range → Monaco IRange */
export function lspToMonacoRange(range: Range): monaco.IRange {
  return {
    startLineNumber: range.start.line + 1,
    startColumn: range.start.character + 1,
    endLineNumber: range.end.line + 1,
    endColumn: range.end.character + 1,
  }
}

/** Monaco IRange（1-based line/column）→ LSP Range（0-based line/character） */
export function monacoToLspRange(range: monaco.IRange): Range {
  return {
    start: { line: range.startLineNumber - 1, character: range.startColumn - 1 },
    end: { line: range.endLineNumber - 1, character: range.endColumn - 1 },
  }
}

/** LSP Diagnostic → Monaco IMarkerData */
export function diagnosticToMarker(d: Diagnostic): monaco.editor.IMarkerData {
  const severityMap: Record<number, monaco.MarkerSeverity> = {
    1: monaco.MarkerSeverity.Error,
    2: monaco.MarkerSeverity.Warning,
    3: monaco.MarkerSeverity.Info,
    4: monaco.MarkerSeverity.Hint,
  }
  return {
    startLineNumber: d.range.start.line + 1,
    startColumn: d.range.start.character + 1,
    endLineNumber: d.range.end.line + 1,
    endColumn: d.range.end.character + 1,
    message: d.message,
    severity: severityMap[d.severity] ?? monaco.MarkerSeverity.Error,
    source: d.source,
    code: d.code?.toString(),
  }
}

/** Monaco IMarkerData → LSP Diagnostic（diagnosticToMarker 的逆运算，供 codeAction context 转换使用） */
export function markerToDiagnostic(m: monaco.editor.IMarkerData): Diagnostic {
  // Monaco MarkerSeverity 数值为 2 的幂（Error=8, Warning=4, Info=2, Hint=1）
  // LSP DiagnosticSeverity 为 1-4 连续整数（Error=1, Warning=2, Information=3, Hint=4）
  const severityMap: Record<number, Diagnostic['severity']> = {
    [monaco.MarkerSeverity.Error]: 1,
    [monaco.MarkerSeverity.Warning]: 2,
    [monaco.MarkerSeverity.Info]: 3,
    [monaco.MarkerSeverity.Hint]: 4,
  }
  return {
    range: {
      start: { line: m.startLineNumber - 1, character: m.startColumn - 1 },
      end: { line: m.endLineNumber - 1, character: m.endColumn - 1 },
    },
    severity: severityMap[m.severity] ?? 1,
    message: m.message,
    source: m.source,
    // IMarkerData.code 可能是 string、number 或 { value, target } 对象
    // LSP Diagnostic.code 仅接受 string | number，对象取其 value 字段
    code:
      typeof m.code === 'string' || typeof m.code === 'number'
        ? m.code
        : typeof m.code === 'object' && m.code !== null
          ? m.code.value
          : undefined,
  }
}

// ── DocumentSymbol 归一 ──

function isRange(v: unknown): v is Range {
  const r = v as Partial<Range> | null | undefined
  return !!r && !!r.start && !!r.end
}

/** outer 是否真包含 inner（范围相同视为兄弟：同范围的两个符号互不嵌套） */
function enclosesRange(outer: Range, inner: Range): boolean {
  const cmpStart = outer.start.line - inner.start.line || outer.start.character - inner.start.character
  const cmpEnd = inner.end.line - outer.end.line || inner.end.character - outer.end.character
  return cmpStart <= 0 && cmpEnd <= 0 && !(cmpStart === 0 && cmpEnd === 0)
}

/** 扁平符号按范围包含关系重建层级（排成文档序后祖先必在后代之前，栈即当前祖先链） */
function nestByRange(nodes: DocumentSymbol[]): DocumentSymbol[] {
  const ordered = [...nodes].sort(
    (a, b) =>
      a.range.start.line - b.range.start.line ||
      a.range.start.character - b.range.start.character ||
      b.range.end.line - a.range.end.line ||
      b.range.end.character - a.range.end.character,
  )
  const roots: DocumentSymbol[] = []
  const ancestors: DocumentSymbol[] = []
  for (const node of ordered) {
    while (ancestors.length && !enclosesRange(ancestors[ancestors.length - 1].range, node.range)) {
      ancestors.pop()
    }
    const parent = ancestors[ancestors.length - 1]
    if (parent) (parent.children ??= []).push(node)
    else roots.push(node)
    ancestors.push(node)
  }
  return roots
}

/**
 * documentSymbol 响应归一：统一成嵌套 DocumentSymbol[]（消费方只认这一种形态）。
 * 扁平项缺 selectionRange/children——直接当 DocumentSymbol 用，跳转处读 selectionRange.start
 * 会抛错（结构面板点符号 = 渲染异常）、层级渲染塌成平铺。故在入口一次归一：
 * - 嵌套项：children 由 server 给定，直接采信；selectionRange 缺失时退回 range
 * - 扁平项：selectionRange 退回 location.range，并按范围包含关系重建层级
 */
export function toDocumentSymbols(result: unknown): DocumentSymbol[] {
  if (!Array.isArray(result)) return []
  const nodes: DocumentSymbol[] = []
  let hasFlat = false
  for (const raw of result as any[]) {
    const range: unknown = raw?.range ?? raw?.location?.range
    if (!isRange(range)) continue
    if (!raw.range) hasFlat = true
    nodes.push({
      name: raw.name,
      detail: raw.detail,
      kind: raw.kind,
      range,
      selectionRange: isRange(raw.selectionRange) ? raw.selectionRange : range,
      children: Array.isArray(raw.children) ? toDocumentSymbols(raw.children) : undefined,
    })
  }
  return hasFlat ? nestByRange(nodes) : nodes
}
