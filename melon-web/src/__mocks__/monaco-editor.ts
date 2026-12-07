// Monaco Editor mock for testing

export const Uri = {
  // path/scheme 供 useLspEditorOpener 等消费方使用；toString 保持恒等以免影响既有断言
  file: (path: string) => ({ toString: () => path, path, scheme: 'file' }),
  parse: (uri: string) => ({
    toString: () => uri,
    path: uri.replace(/^file:\/\//, ''),
    scheme: uri.startsWith('file://') ? 'file' : uri.split(':')[0],
  }),
}

// MarkerSeverity 枚举（值为 2 的幂，与真实 Monaco 运行时一致）
export const MarkerSeverity = {
  Hint: 1,
  Info: 2,
  Warning: 4,
  Error: 8,
} as const

// Position 类（与 Monaco 的 Position 构造函数一致）
export class Position {
  readonly lineNumber: number
  readonly column: number
  constructor(lineNumber: number, column: number) {
    this.lineNumber = lineNumber
    this.column = column
  }
}

// Range 类（与 Monaco 的 Range 构造函数一致）
export class Range {
  readonly startLineNumber: number
  readonly startColumn: number
  readonly endLineNumber: number
  readonly endColumn: number
  constructor(startLineNumber: number, startColumn: number, endLineNumber: number, endColumn: number) {
    this.startLineNumber = startLineNumber
    this.startColumn = startColumn
    this.endLineNumber = endLineNumber
    this.endColumn = endColumn
  }
}

export function createModel(value: string, language?: string, uri?: any) {
  const listeners: Map<string, ((...args: any[]) => void)[]> = new Map()
  let currentValue = value || ''

  const model = {
    getValue: () => currentValue,
    setValue: (v: string) => { currentValue = v },
    onDidChangeContent: (fn: () => void) => {
      const list = listeners.get('content') || []
      list.push(fn)
      listeners.set('content', list)
      return { dispose: () => {} }
    },
    dispose: () => {},
    uri: uri || { toString: () => 'mock-uri' },
    getLanguageId: () => language || 'plaintext',
  }

  // Simulate content change
  model.setValue = (v: string) => {
    currentValue = v
    const list = listeners.get('content') || []
    list.forEach(fn => fn())
  }

  return model
}

export function createModelFromContent(content: string, language?: string, uri?: any) {
  return createModel(content, language, uri)
}

// Static createModel that behaves the same
export const editor = {
  create: (_container: HTMLElement, _options?: any) => {
    const listeners: Map<string, ((...args: any[]) => void)[]> = new Map()
    let currentModel: any = null

    const editorInstance = {
      setModel: (model: any) => {
        currentModel = model
        // Trigger content change listeners to simulate model change
        const list = listeners.get('didChangeModelContent') || []
        list.forEach(fn => fn())
      },
      getModel: () => currentModel,
      onDidChangeModelContent: (fn: () => void) => {
        const list = listeners.get('didChangeModelContent') || []
        list.push(fn)
        listeners.set('didChangeModelContent', list)
        return { dispose: () => {} }
      },
      onDidChangeCursorPosition: (fn: (e: any) => void) => {
        const list = listeners.get('didChangeCursorPosition') || []
        list.push(fn)
        listeners.set('didChangeCursorPosition', list)
        return { dispose: () => {} }
      },
      onDidChangeCursorSelection: (fn: (e: any) => void) => {
        const list = listeners.get('didChangeCursorSelection') || []
        list.push(fn)
        listeners.set('didChangeCursorSelection', list)
        return { dispose: () => {} }
      },
      getPosition: (): any => null,
      setPosition: (_pos: any) => {},
      revealLineInCenter: (_line: number) => {},
      executeEdits: (_source: string, _edits: any[]) => {},
      addCommand: (_keybinding: number, handler: () => void) => {
        // Store command for later invocation in tests
        const list = listeners.get('commands') || []
        list.push(handler)
        listeners.set('commands', list)
        return { dispose: () => {} }
      },
      updateOptions: (_options: any) => {},
      trigger: (_source: string, _actionId: string, _payload: any) => {
        // Simulate action trigger
        const list = listeners.get('commands') || []
        list.forEach(fn => fn())
      },
      dispose: () => {},
      focus: () => {},
      layout: () => {},
    }

    return editorInstance
  },
  createModel: (value: string, language?: string, uri?: any) => createModel(value, language, uri),
  setModelLanguage: () => {},
  // useLspEditorOpener 跨文件跳转接线（记录注册次数与最近一次 opener 供测试断言）
  registerEditorOpener: (opener: any) => {
    const e = editor as any
    e.__openerCount = (e.__openerCount || 0) + 1
    e.__lastOpener = opener
    return { dispose: () => {} }
  },
  KeyMod: {
    CtrlCmd: 2048,
    Shift: 1024,
    Alt: 512,
    WinCtrl: 256,
  },
  KeyCode: {
    KeyS: 49,
    KeyO: 45,
    KeyP: 46,
    KeyF: 36,
    KeyH: 38,
    KeyN: 47,
    Escape: 9,
    Enter: 3,
  },
}

// languages 命名空间 stub（monaco-setup / useLspClient / useSnippets 在测试环境下安全调用）
export const languages = {
  register: (_language: any) => {},
  registerLanguage: (_language: any) => {},
  getLanguages: (): any[] => [],
  setMonarchTokensProvider: (_lang: string, _def: any) => ({ dispose: () => {} }),
  setLanguageConfiguration: (_lang: string, _conf: any) => ({ dispose: () => {} }),
  registerCompletionItemProvider: (_lang: any, _provider: any) => ({ dispose: () => {} }),
  registerHoverProvider: (_lang: any, _provider: any) => ({ dispose: () => {} }),
  registerDefinitionProvider: (_lang: any, _provider: any) => ({ dispose: () => {} }),
  registerReferenceProvider: (_lang: any, _provider: any) => ({ dispose: () => {} }),
  registerRenameProvider: (_lang: any, _provider: any) => ({ dispose: () => {} }),
  registerDocumentSymbolProvider: (_lang: any, _provider: any) => ({ dispose: () => {} }),
  registerDocumentFormattingEditProvider: (_lang: any, _provider: any) => ({ dispose: () => {} }),
  registerSignatureHelpProvider: (_lang: any, _provider: any) => ({ dispose: () => {} }),
  registerCodeActionProvider: (_lang: any, _provider: any) => ({ dispose: () => {} }),
  registerInlayHintsProvider: (_lang: any, _provider: any) => ({ dispose: () => {} }),
  CompletionItemKind: { Text: 1, Snippet: 27 },
  CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
  typescript: {
    typescriptDefaults: { setDiagnosticsOptions: (_opts: any) => {} },
    javascriptDefaults: { setDiagnosticsOptions: (_opts: any) => {} },
  },
}

// For module resolution
export default { editor, Uri, MarkerSeverity, Position, Range, languages }
