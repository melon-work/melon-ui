// useLspClient 多语言路由测试（阶段5 未公开的设计文档 §2）
// 覆盖：
// - 多语言 document-opened 触发对应语言 initialize（js 归一 ts）
// - 未初始化时入队 pending、initialize 成功后重放
// - shutdownAll 调无参 lsp/shutdown
// - 诊断 markers owner 按语言
// - statusChanged 按 languageId 路由 langStates / isReady(language?)

import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── Mock @/api/client（rpcClient.call / onNotification 捕获） ──
const h = vi.hoisted(() => {
  const notifHandlers = new Map<string, (p: any) => void>()
  return {
    notifHandlers,
    callMock: vi.fn(),
  }
})

vi.mock('@/api/client', () => ({
  rpcClient: {
    call: h.callMock,
    onNotification: vi.fn((method: string, handler: any) => {
      h.notifHandlers.set(method, handler)
      return () => {}
    }),
  },
}))

vi.mock('@/api/workspace', () => ({
  workspaceApi: { getInfo: vi.fn(async () => ({ rootPath: 'E:/proj' })) },
}))

// ── 被测模块（模块级单例，每个测试用 resetModules 取全新实例） ──
let lspClient: any
let bus: typeof import('@/composables/useEventBus')
let monaco: any
let setModelMarkersSpy: any
let getModelSpy: any

const fakeModel = { uri: { toString: () => 'file:///E:/proj/a.ts' } }

/** 默认 RPC 行为：initialize 返回 capabilities，其余返回 {} */
function defaultCallImpl() {
  h.callMock.mockImplementation((_target: string, method: string, _params?: any) => {
    if (method === 'lsp/initialize') {
      return Promise.resolve({ capabilities: { hoverProvider: true }, serverInfo: { name: 'mock' } })
    }
    return Promise.resolve({})
  })
}

/** 冲刷微任务/宏任务队列，等待事件 handler 的 async 链完成 */
async function flush(rounds = 5) {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 0))
  }
}

beforeEach(async () => {
  vi.resetModules()
  h.notifHandlers.clear()
  h.callMock.mockReset()
  defaultCallImpl()

  monaco = await import('monaco-editor')
  // 补充 monaco mock 缺失的 editor.getModel / setModelMarkers
  setModelMarkersSpy = vi.fn()
  getModelSpy = vi.fn(() => fakeModel)
  ;(monaco.editor as any).setModelMarkers = setModelMarkersSpy
  ;(monaco.editor as any).getModel = getModelSpy

  bus = await import('@/composables/useEventBus')
  ;({ lspClient } = await import('@/composables/useLspClient'))
  lspClient.bindEvents()
})

describe('多语言 document-opened 路由', () => {
  it('typescript 文件触发 typescript initialize + didOpen', async () => {
    bus.emit('document-opened', {
      uri: 'file:///E:/proj/a.ts',
      language: 'typescript',
      version: 1,
      content: 'let a = 1',
    })
    await flush()

    expect(h.callMock).toHaveBeenCalledWith(
      '#core-lsp',
      'lsp/initialize',
      { rootPath: 'E:/proj', languageId: 'typescript' },
    )
    expect(h.callMock).toHaveBeenCalledWith(
      '#core-lsp',
      'lsp/textDocumentDidOpen',
      { uri: 'file:///E:/proj/a.ts', languageId: 'typescript', version: 1, content: 'let a = 1' },
    )
  })

  it('javascript 文件归一到 typescript server（initialize 传 typescript，didOpen 保留 javascript）', async () => {
    bus.emit('document-opened', {
      uri: 'file:///E:/proj/b.js',
      language: 'javascript',
      version: 1,
      content: 'let b = 2',
    })
    await flush()

    expect(h.callMock).toHaveBeenCalledWith(
      '#core-lsp',
      'lsp/initialize',
      { rootPath: 'E:/proj', languageId: 'typescript' },
    )
    expect(h.callMock).toHaveBeenCalledWith(
      '#core-lsp',
      'lsp/textDocumentDidOpen',
      { uri: 'file:///E:/proj/b.js', languageId: 'javascript', version: 1, content: 'let b = 2' },
    )
  })

  it('同语言并发打开只 initialize 一次（initPromise 去重）', async () => {
    bus.emit('document-opened', {
      uri: 'file:///E:/proj/a.ts',
      language: 'typescript',
      version: 1,
      content: 'a',
    })
    bus.emit('document-opened', {
      uri: 'file:///E:/proj/c.ts',
      language: 'typescript',
      version: 1,
      content: 'c',
    })
    await flush()

    const initCalls = h.callMock.mock.calls.filter((c) => c[1] === 'lsp/initialize')
    expect(initCalls).toHaveLength(1)
    const openCalls = h.callMock.mock.calls.filter((c) => c[1] === 'lsp/textDocumentDidOpen')
    expect(openCalls).toHaveLength(2)
  })

  it('非 LSP 语言（toml）不触发 initialize/didOpen', async () => {
    bus.emit('document-opened', {
      uri: 'file:///E:/proj/Cargo.toml',
      language: 'toml',
      version: 1,
      content: '[package]',
    })
    await flush()
    expect(h.callMock).not.toHaveBeenCalled()
  })

  it('html/css/json/python 各自触发对应语言 initialize', async () => {
    for (const [lang, file] of [
      ['html', 'x.html'],
      ['css', 'x.css'],
      ['json', 'x.json'],
      ['python', 'x.py'],
    ] as const) {
      bus.emit('document-opened', {
        uri: `file:///E:/proj/${file}`,
        language: lang,
        version: 1,
        content: '',
      })
    }
    await flush()
    const initLangs = h.callMock.mock.calls
      .filter((c) => c[1] === 'lsp/initialize')
      .map((c) => c[2].languageId)
    expect(initLangs.sort()).toEqual(['css', 'html', 'json', 'python'])
  })
})

describe('pendingDocuments 重放', () => {
  it('initialize 失败时入队 pending，成功后重放（含 didChange 更新的最新内容）', async () => {
    // 第一次 initialize 失败（server 未安装）
    const err: any = new Error('server not installed')
    err.code = -32050
    h.callMock.mockImplementation((_target: string, method: string) => {
      if (method === 'lsp/initialize') return Promise.reject(err)
      return Promise.resolve({})
    })

    bus.emit('document-opened', {
      uri: 'file:///E:/proj/a.rs',
      language: 'rust',
      version: 1,
      content: 'fn main() {}',
    })
    await flush()
    // 失败：未发送 didOpen
    expect(
      h.callMock.mock.calls.filter((c) => c[1] === 'lsp/textDocumentDidOpen'),
    ).toHaveLength(0)
    expect(lspClient.isReady('rust')).toBe(false)

    // 未就绪期间的 didChange 只更新 pending，不转发
    bus.emit('document-changed', {
      uri: 'file:///E:/proj/a.rs',
      version: 2,
      content: 'fn main() { let x = 1; }',
    })
    await flush()
    expect(
      h.callMock.mock.calls.filter((c) => c[1] === 'lsp/textDocumentDidChange'),
    ).toHaveLength(0)

    // 第二次 initialize 成功（用户装好 server 后再次打开/触发）
    h.callMock.mockImplementation((_target: string, method: string) => {
      if (method === 'lsp/initialize') {
        return Promise.resolve({ capabilities: {}, serverInfo: { name: 'rust-analyzer' } })
      }
      return Promise.resolve({})
    })
    await lspClient.ensureLanguageInitialized('rust')
    await flush()

    // 重放：didOpen 使用 didChange 更新后的最新 version/content
    const openCalls = h.callMock.mock.calls.filter((c) => c[1] === 'lsp/textDocumentDidOpen')
    expect(openCalls).toHaveLength(1)
    expect(openCalls[0][2]).toEqual({
      uri: 'file:///E:/proj/a.rs',
      languageId: 'rust',
      version: 2,
      content: 'fn main() { let x = 1; }',
    })
  })
})

describe('shutdownAll', () => {
  it('调用无参 lsp/shutdown 一次关全部，并重置所有语言状态', async () => {
    // 先初始化两种语言
    bus.emit('document-opened', { uri: 'file:///E:/proj/a.ts', language: 'typescript', version: 1, content: '' })
    bus.emit('document-opened', { uri: 'file:///E:/proj/a.rs', language: 'rust', version: 1, content: '' })
    await flush()
    expect(lspClient.getLangStates().typescript.initialized).toBe(true)
    expect(lspClient.getLangStates().rust.initialized).toBe(true)

    h.callMock.mockClear()
    await lspClient.shutdownAll()

    const shutdownCalls = h.callMock.mock.calls.filter((c) => c[1] === 'lsp/shutdown')
    expect(shutdownCalls).toHaveLength(1)
    expect(shutdownCalls[0][2]).toEqual({}) // 无参（空 params）关全部
    expect(lspClient.getLangStates().typescript.initialized).toBe(false)
    expect(lspClient.getLangStates().rust.initialized).toBe(false)
    expect(lspClient.getLangStates().typescript.status).toBe('idle')
  })
})

describe('诊断 markers owner 按语言', () => {
  const diag = {
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
    severity: 1 as const,
    message: 'err',
  }

  it('typescript 文档诊断 owner 为 typescript-lsp', () => {
    const handler = h.notifHandlers.get('textDocument/publishDiagnostics')!
    handler({ uri: 'file:///E:/proj/a.ts', diagnostics: [diag] })
    expect(setModelMarkersSpy).toHaveBeenCalledWith(
      fakeModel,
      'typescript-lsp',
      expect.any(Array),
    )
  })

  it('rust 文档诊断 owner 为 rust-lsp', () => {
    const handler = h.notifHandlers.get('textDocument/publishDiagnostics')!
    handler({ uri: 'file:///E:/proj/a.rs', diagnostics: [diag] })
    expect(setModelMarkersSpy).toHaveBeenCalledWith(fakeModel, 'rust-lsp', expect.any(Array))
  })

  it('诊断聚合表跨语言共享并广播 problems-update', () => {
    const updates: any[] = []
    bus.on('problems-update', (p: any) => updates.push(p))
    const handler = h.notifHandlers.get('textDocument/publishDiagnostics')!
    handler({ uri: 'file:///E:/proj/a.ts', diagnostics: [diag] })
    handler({ uri: 'file:///E:/proj/a.rs', diagnostics: [diag] })
    const map = lspClient.getDiagnosticsByUri()
    expect(map.size).toBe(2)
    expect(updates.length).toBeGreaterThanOrEqual(2)
  })
})

describe('statusChanged 按 languageId 路由', () => {
  it('按 languageId 更新对应 langStates，lsp-status-update 携带 languageId', async () => {
    const statuses: any[] = []
    bus.on('lsp-status-update', (p: any) => statuses.push(p))

    // 先初始化（状态 indexing）
    bus.emit('document-opened', { uri: 'file:///E:/proj/a.ts', language: 'typescript', version: 1, content: '' })
    await flush()
    expect(lspClient.getLangStates().typescript.status).toBe('indexing')
    expect(lspClient.getLangStates().rust.status).toBe('idle')

    // statusChanged 只影响对应语言
    const handler = h.notifHandlers.get('lsp/statusChanged')!
    handler({ status: 'ready', message: '就绪', languageId: 'typescript', serverName: 'typescript-language-server' })
    expect(lspClient.getLangStates().typescript.status).toBe('ready')
    expect(lspClient.getLangStates().rust.status).toBe('idle')
    expect(lspClient.isReady('typescript')).toBe(true)
    expect(lspClient.isReady('rust')).toBe(false)

    const last = statuses[statuses.length - 1]
    expect(last.languageId).toBe('typescript')
    expect(last.label).toBe('typescript-language-server')
  })

  it('缺省 languageId 的通知被忽略（不影响任何语言状态）', () => {
    const handler = h.notifHandlers.get('lsp/statusChanged')!
    handler({ status: 'ready', message: 'legacy' })
    expect(lspClient.getLangStates().rust.status).toBe('idle')
  })
})

describe('isReady(language?)', () => {
  it('缺省取焦点活跃文件语言', async () => {
    bus.emit('document-opened', { uri: 'file:///E:/proj/a.ts', language: 'typescript', version: 1, content: '' })
    await flush()
    bus.emit('active-file-changed', { filePath: 'E:/proj/a.ts', uri: 'file:///E:/proj/a.ts' })
    // typescript 已 initialized 且 status=indexing → ready
    expect(lspClient.isReady()).toBe(true)

    // 切到未初始化语言文件 → not ready
    bus.emit('active-file-changed', { filePath: 'E:/proj/b.rs', uri: 'file:///E:/proj/b.rs' })
    expect(lspClient.isReady()).toBe(false)

    // 非 LSP 语言 → false
    bus.emit('active-file-changed', { filePath: 'E:/proj/c.toml', uri: 'file:///E:/proj/c.toml' })
    expect(lspClient.isReady()).toBe(false)
  })
})

describe('documentSymbol 响应归一', () => {
  // 真实 rust-analyzer 扁平响应（客户端未声明 hierarchicalDocumentSymbolSupport 时）：
  // 无 selectionRange/children，直接当 DocumentSymbol 消费会在跳转处读 selectionRange.start 抛错
  const raFlat = [
    {
      name: 'main',
      kind: 12,
      tags: [],
      deprecated: false,
      location: {
        uri: 'file:///E:/proj/src/main.rs',
        range: { start: { line: 7, character: 0 }, end: { line: 26, character: 1 } },
      },
    },
  ]

  it('server 返回扁平 SymbolInformation：归一为带 selectionRange 的嵌套 DocumentSymbol', async () => {
    h.callMock.mockImplementation(async (_t: string, method: string) =>
      method === 'lsp/documentSymbol' ? raFlat : {},
    )

    const syms = await lspClient.documentSymbol('file:///E:/proj/src/main.rs')

    expect(syms).toHaveLength(1)
    expect(syms[0].selectionRange).toEqual(raFlat[0].location.range)
  })

  it('嵌套响应保持 server 给定的层级；null 响应归一为空数组', async () => {
    const nested = [
      {
        name: 'Point',
        detail: 'struct',
        kind: 5,
        range: { start: { line: 5, character: 0 }, end: { line: 12, character: 1 } },
        selectionRange: { start: { line: 5, character: 7 }, end: { line: 5, character: 12 } },
        children: [
          {
            name: 'x',
            detail: 'i32',
            kind: 8,
            range: { start: { line: 6, character: 4 }, end: { line: 6, character: 12 } },
            selectionRange: { start: { line: 6, character: 4 }, end: { line: 6, character: 5 } },
          },
        ],
      },
    ]
    h.callMock.mockImplementation(async (_t: string, method: string) =>
      method === 'lsp/documentSymbol' ? nested : {},
    )
    expect(await lspClient.documentSymbol('file:///E:/proj/src/main.rs')).toEqual(nested)

    h.callMock.mockImplementation(async (_t: string, method: string) =>
      method === 'lsp/documentSymbol' ? null : {},
    )
    expect(await lspClient.documentSymbol('file:///E:/proj/src/main.rs')).toEqual([])
  })
})
