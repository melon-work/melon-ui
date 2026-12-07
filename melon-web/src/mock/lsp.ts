// #core-lsp Mock 处理器 + 诊断/状态通知发送器。
// 阶段3设计：未公开的设计文档 §8
// 阶段5多语言化：未公开的设计文档 §8.1
//
// 桥接模式：本文件导出 subscribeMock* 通知函数（用 Set 存回调），
// mock/index.ts 在 initMockNotificationBridge 内订阅并把数据转给
// rpcClient.dispatchNotification，走与真实后端通知相同的派发路径。

// language-registry：语言清单/label/归一数据驱动（配置加语言 Mock 同样零代码）。
// ★ 自包含：只用静态 DEFAULT_LANGUAGES + configSetMock 的 languages/* 注册钩子，
//   不 import utils/language / useLanguageRegistry —— 否则形成
//   mock/index → mock/lsp → language.ts → registry → useSettings → api/client → mock/index
//   模块环，vitest 下 useLanguageRegistry 在 mock/lsp 求值期为 undefined。
//   动态语言经 registerMockLanguage 注入（mock/index configSet/Delete 调用，与真实
//   前端经 config/changed 前缀路由刷新注册表语义对齐）。
import { DEFAULT_LANGUAGES, type LanguageEntry } from '@/config/default-languages'

/** Mock 语言表：内置默认 + 动态注册（languages/{lang} set/delete 联动） */
const mockLanguages: Record<string, LanguageEntry> = { ...DEFAULT_LANGUAGES }

/** 动态语言注册/注销（mock/index 的 configSetMock/configDeleteMock 调用） */
export function registerMockLanguage(languageId: string, entry: LanguageEntry | null): void {
  if (entry) mockLanguages[languageId] = entry
  else {
    delete mockLanguages[languageId]
    mockLangStates.delete(languageId)
  }
}

/** server language 清单（lsp 存在且 enabled，不含 handles 次语言） */
function serverLanguagesOf(): string[] {
  return Object.values(mockLanguages)
    .filter((e) => e.lsp && e.lsp.enabled !== false)
    .map((e) => e.languageId)
}

/** server 显示名（lsp.serverName 派生；未知语言回退 languageId） */
function serverLabel(lang: string): string {
  return mockLanguages[lang]?.lsp?.serverName ?? lang
}

/** 后缀 → languageId（与 utils/language.inferLanguageFromPath 同语义，本地表驱动） */
function inferLanguageOfPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  for (const entry of Object.values(mockLanguages)) {
    if (entry.extensions.some((e) => e.toLowerCase() === ext)) return entry.languageId
  }
  return 'plaintext'
}

/** 归一到 server language（与后端 resolve_spec 对称：handles 反查，如 js -> typescript） */
function normalizeMockServerLanguage(lang: string): string {
  for (const entry of Object.values(mockLanguages)) {
    if (!entry.lsp || entry.lsp.enabled === false) continue
    const handles = entry.lsp.handles ?? [entry.languageId]
    if (handles.includes(lang) || entry.languageId === lang) return entry.languageId
  }
  return lang
}

// Mock 受管文档（记录已打开的 uri → content/version/language）
const mockDocs = new Map<string, { content: string; version: number; language?: string }>()

// ── 阶段5：Mock 按语言维护 server 状态（language-registry：数据驱动 + 按需创建） ──

interface MockLangState {
  initialized: boolean
  status: string
}

const mockLangStates = new Map<string, MockLangState>()
for (const lang of serverLanguagesOf()) {
  mockLangStates.set(lang, { initialized: false, status: 'idle' })
}

// ── 生命周期 ──

export function initializeMock(params: any) {
  const lang = params?.languageId ?? 'rust'
  const serverLang = normalizeMockServerLanguage(lang)
  // 注册表按需创建状态（配置新增语言；内置初始化只覆盖启动时清单）
  const st = mockLangStates.get(serverLang) ?? { initialized: false, status: 'idle' }
  mockLangStates.set(serverLang, st)
  // 非注册表 LSP 语言（toml/yaml/go 等）：与后端一致返回 -32058
  if (!serverLanguagesOf().includes(serverLang)) {
    return { error: { code: -32058, message: `不支持的语言: ${lang}` } }
  }

  st.initialized = true
  st.status = 'indexing'
  const label = serverLabel(serverLang)
  if (serverLang === 'rust') {
    // rust 模拟索引过程：先 indexing 后 ready
    emitMockStatus('indexing', `${label} 索引中`, serverLang, label)
    setTimeout(() => {
      st.status = 'ready'
      emitMockStatus('ready', `${label} 就绪`, serverLang, label)
    }, 1500)
  } else {
    // 其他语言握手即 ready
    st.status = 'ready'
    emitMockStatus('ready', `${label} 就绪`, serverLang, label)
  }
  return {
    capabilities: mockCapabilities(),
    serverInfo: { name: label },
  }
}

export function shutdownMock(params?: any) {
  if (params?.languageId) {
    // 指定关某语言 server
    const sl = normalizeMockServerLanguage(params.languageId)
    const st = mockLangStates.get(sl)
    if (st) {
      st.initialized = false
      st.status = 'idle'
    }
    emitMockStatus('not_installed', `${serverLabel(sl)} 已关闭`, sl, serverLabel(sl))
  } else {
    // 缺省关全部
    mockDocs.clear()
    for (const st of mockLangStates.values()) {
      st.initialized = false
      st.status = 'idle'
    }
    emitMockStatus('not_installed', 'LSP 已关闭', undefined, undefined)
  }
  return {}
}

/** 所有语言返回相同能力集（Mock 简化） */
function mockCapabilities() {
  return {
    hoverProvider: true,
    completionProvider: { triggerCharacters: ['.', ':', '/', '<'] },
    definitionProvider: true,
    referencesProvider: true,
    documentSymbolProvider: true,
    renameProvider: true,
    documentFormattingProvider: true,
    signatureHelpProvider: { triggerCharacters: ['(', ','] },
  }
}

// ── 文档同步 ──

export function didOpenMock(params: any) {
  mockDocs.set(params.uri, { content: params.content, version: params.version, language: params.languageId })
  // 打开后模拟推送一次诊断
  scheduleMockDiagnostics(params.uri, params.content)
  return {}
}

export function didChangeMock(params: any) {
  const doc = mockDocs.get(params.uri)
  if (doc) {
    doc.content = params.content
    doc.version = params.version
  }
  scheduleMockDiagnostics(params.uri, params.content)
  return {}
}

export function didSaveMock() {
  return {}
}

export function didCloseMock(params: any) {
  mockDocs.delete(params.uri)
  // 清空该 uri 诊断（LSP 语义：didClose 后诊断应清空）
  emitMockDiagnostics(params.uri, [])
  return {}
}

// ── 特性请求（Mock 数据） ──

export function hoverMock(params: any) {
  // 阶段5：按 uri 反查语言，返回带语言标识的 Mock 数据
  const lang = mockLanguageOfUri(params.uri)
  // 标准 LSP Hover.contents = MarkupContent { kind, value }
  return {
    contents: {
      kind: 'markdown',
      value: `**Mock Hover (${lang})**\n\n\`fn ${params.uri.split('/').pop()}()\`\n\n这是 Mock 悬停提示。`,
    },
    range: {
      start: params.position,
      end: { line: params.position.line, character: params.position.character + 5 },
    },
  }
}

/** 按 uri 反查语言：优先取 didOpen 记录的 languageId，否则按后缀推断 */
function mockLanguageOfUri(uri: string): string {
  const doc = mockDocs.get(uri)
  if (doc?.language) return doc.language
  const path = uri.startsWith('file://') ? uri.slice('file://'.length) : uri
  return inferLanguageOfPath(path)
}

export function completionMock(_params: any) {
  return [
    { label: 'println!', kind: 3, detail: 'macro', insertText: 'println!("$1")', insertTextFormat: 2 },
    { label: 'vec!', kind: 3, detail: 'macro', insertText: 'vec![$1]', insertTextFormat: 2 },
    { label: 'fn', kind: 12, detail: 'keyword', insertText: 'fn $1($2) {\n  $0\n}' },
    { label: 'let', kind: 14, detail: 'keyword', insertText: 'let $1 = $0;' },
    { label: 'match', kind: 14, insertText: 'match $1 {\n  $0\n}' },
    { label: 'if', kind: 14, insertText: 'if $1 {\n  $0\n}' },
    { label: 'for', kind: 14, insertText: 'for $1 in $2 {\n  $0\n}' },
    { label: 'String', kind: 23, detail: 'struct' },
    { label: 'Vec', kind: 23, detail: 'struct' },
    { label: 'Option', kind: 23, detail: 'enum' },
  ]
}

export function definitionMock(params: any) {
  // Mock：跳转到第 1 行第 1 列
  return {
    uri: params.uri,
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
  }
}

export function referencesMock() {
  return []
}

export function renameMock(params: any) {
  return {
    changes: {
      [params.uri]: [
        {
          range: {
            start: params.position,
            end: { line: params.position.line, character: params.position.character + 3 },
          },
          newText: params.newName,
        },
      ],
    },
  }
}

export function formattingMock() {
  return []
}

export function signatureHelpMock() {
  return null
}

export function documentSymbolMock(_params: any) {
  return [
    {
      name: 'main',
      detail: '',
      kind: 12,
      range: { start: { line: 0, character: 0 }, end: { line: 5, character: 1 } },
      selectionRange: { start: { line: 0, character: 3 }, end: { line: 0, character: 7 } },
      children: [],
    },
    {
      name: 'Helper',
      detail: 'struct',
      kind: 23,
      range: { start: { line: 7, character: 0 }, end: { line: 10, character: 1 } },
      selectionRange: { start: { line: 7, character: 7 }, end: { line: 7, character: 13 } },
      children: [
        {
          name: 'field',
          kind: 8,
          range: { start: { line: 8, character: 4 }, end: { line: 8, character: 12 } },
          selectionRange: { start: { line: 8, character: 4 }, end: { line: 8, character: 9 } },
        },
      ],
    },
  ]
}

/**
 * CodeAction Mock — 返回两个示例快速修复。
 * 字段符合 LSP CodeAction 规范：
 * - kind：'quickfix' / 'refactor' 等标准种类
 * - edit：WorkspaceEdit（changes 形式），应用后修改文档
 * - isPreferred：标识为灯泡默认项
 */
export function codeActionMock(params: any) {
  const uri = params?.uri
  const range = params?.range ?? { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } }
  return [
    {
      title: '添加 `mut` 修饰符',
      kind: 'quickfix',
      isPreferred: true,
      edit: {
        changes: {
          [uri ?? 'file:///mock.rs']: [
            {
              range: {
                start: range.start,
                end: range.start,
              },
              newText: 'mut ',
            },
          ],
        },
      },
    },
    {
      title: '移除未使用的变量',
      kind: 'quickfix',
      edit: {
        changes: {
          [uri ?? 'file:///mock.rs']: [
            {
              range: {
                start: { line: range.start.line, character: 0 },
                end: { line: range.start.line + 1, character: 0 },
              },
              newText: '',
            },
          ],
        },
      },
    },
  ]
}

/**
 * InlayHint Mock — 返回两个示例内嵌提示。
 * 字段符合 LSP InlayHint 规范：
 * - position：0-based Position（与 LSP 一致）
 * - kind：1=Type（类型提示），2=Parameter（参数名提示）
 * - paddingLeft / paddingRight：控制视觉间距
 */
export function inlayHintMock(params: any) {
  const startLine = params?.range?.start?.line ?? 0
  return [
    {
      // 类型提示：在变量名后显示推断类型
      label: ': i32',
      position: { line: startLine, character: 8 },
      kind: 1,
      paddingLeft: false,
      paddingRight: false,
    },
    {
      // 参数名提示：在实参前显示形参名
      label: 'name:',
      position: { line: startLine + 1, character: 4 },
      kind: 2,
      paddingLeft: false,
      paddingRight: true,
    },
  ]
}

// ── 模拟诊断 ──

function scheduleMockDiagnostics(uri: string, content: string) {
  setTimeout(() => {
    const diags: any[] = []
    // 简单规则：包含 "let x" 给个 unused 警告；缺分号的 println! 给 error
    const lines = content.split('\n')
    lines.forEach((line, i) => {
      if (line.includes('let x =') && !line.includes('_x')) {
        diags.push({
          range: { start: { line: i, character: 4 }, end: { line: i, character: 5 } },
          severity: 2,
          code: 'unused_variables',
          source: 'rustc',
          message: '未使用的变量: `x`（Mock 诊断）',
        })
      }
      if (line.trim().endsWith('println!("hello")') && !line.trim().endsWith(';')) {
        diags.push({
          range: {
            start: { line: i, character: line.length },
            end: { line: i, character: line.length },
          },
          severity: 1,
          code: 'E0425',
          source: 'rustc',
          message: 'expected `;`, found EOF（Mock 诊断）',
        })
      }
    })
    emitMockDiagnostics(uri, diags)
  }, 300)
}

// ── 通知发送器（由 mock/index.ts 桥接到 rpcClient.dispatchNotification） ──

/** 阶段5：状态通知载荷带 languageId/serverName（与 LspStatusEvent 对齐） */
export interface MockLspStatusPayload {
  status: string
  message?: string
  languageId?: string
  serverName?: string
}

const statusCallbacks = new Set<(p: MockLspStatusPayload) => void>()
const diagnosticsCallbacks = new Set<(p: { uri: string; diagnostics: any[] }) => void>()

function emitMockStatus(status: string, message: string, languageId?: string, serverName?: string) {
  for (const cb of statusCallbacks) cb({ status, message, languageId, serverName })
}

function emitMockDiagnostics(uri: string, diagnostics: any[]) {
  for (const cb of diagnosticsCallbacks) cb({ uri, diagnostics })
}

export function subscribeMockLspStatus(cb: (p: MockLspStatusPayload) => void): () => void {
  statusCallbacks.add(cb)
  return () => {
    statusCallbacks.delete(cb)
  }
}

export function subscribeMockDiagnostics(cb: (p: { uri: string; diagnostics: any[] }) => void): () => void {
  diagnosticsCallbacks.add(cb)
  return () => {
    diagnosticsCallbacks.delete(cb)
  }
}


// ── language-registry：lsp/reloadLanguages（Mock 语义：注册表本身由前端配置驱动，直接回当前清单） ──

export function reloadLanguagesMock() {
  return { loaded: serverLanguagesOf() }
}
