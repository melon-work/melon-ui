import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as monaco from 'monaco-editor'
import {
  filePathToLspUri,
  lspUriToFilePath,
  monacoToLspPosition,
  lspToMonacoPosition,
  lspToMonacoRange,
  monacoToLspRange,
  diagnosticToMarker,
  markerToDiagnostic,
  type Diagnostic,
} from '@/api/lsp'
import { handleRpcError } from '@/api/error-handler'

// Mock rpcClient 避免 WebSocket / mock 模块副作用
vi.mock('@/api/client', () => ({
  rpcClient: {
    call: vi.fn(),
    onNotification: vi.fn(() => vi.fn()),
  },
}))

// ── 1. URI / 路径转换 ──

describe('filePathToLspUri', () => {
  // Windows 路径（反斜杠）应转为 file:/// URI，且反斜杠变正斜杠
  it('Windows 路径（反斜杠）→ file:/// URI', () => {
    expect(filePathToLspUri('C:\\example\\foo\\bar.rs'))
      .toBe('file:///C:/example/foo/bar.rs')
  })

  // Windows 路径已经用正斜杠的，保持不变
  it('Windows 路径（正斜杠）→ file:/// URI', () => {
    expect(filePathToLspUri('C:/example/foo/bar.rs'))
      .toBe('file:///C:/example/foo/bar.rs')
  })

  // Unix 绝对路径以 / 开头，结果应为 file:/// + path（三斜杠）
  it('Unix 路径 → file:/// URI', () => {
    expect(filePathToLspUri('/home/user/foo.rs'))
      .toBe('file:///home/user/foo.rs')
  })

  // 当前实现不做 URL 百分号编码，空格原样保留
  it('带空格的路径不进行 URL 编码', () => {
    expect(filePathToLspUri('E:\\my projects\\foo bar.rs'))
      .toBe('file:///E:/my projects/foo bar.rs')
  })

  // 当前实现不做 URL 百分号编码，中文字符原样保留
  it('带中文字符的路径不进行 URL 编码', () => {
    expect(filePathToLspUri('E:\\项目\\源码.rs'))
      .toBe('file:///E:/项目/源码.rs')
  })
})

describe('lspUriToFilePath', () => {
  // Windows file:/// URI 去掉协议前缀和盘符前的额外 /
  it('Windows file:/// URI → 带盘符路径', () => {
    expect(lspUriToFilePath('file:///C:/example/foo/bar.rs'))
      .toBe('C:/example/foo/bar.rs')
  })

  // Unix file:/// URI 去掉协议前缀，保留根 /
  it('Unix file:/// URI → Unix 路径', () => {
    expect(lspUriToFilePath('file:///home/user/foo.rs'))
      .toBe('/home/user/foo.rs')
  })

  // 非 file:// 协议的 URI 原样返回
  it('非 file:// URI 原样返回', () => {
    expect(lspUriToFilePath('http://example.com/foo'))
      .toBe('http://example.com/foo')
  })

  // 往返：Windows 反斜杠路径 → URI → 路径（结果为正斜杠形式）
  it('往返一致：Windows 路径 → URI → 路径', () => {
    const original = 'C:\\example\\foo\\bar.rs'
    const restored = lspUriToFilePath(filePathToLspUri(original))
    // 往返后反斜杠被规范化为正斜杠
    expect(restored).toBe('C:/example/foo/bar.rs')
  })

  // 往返：Unix 路径完全可逆
  it('往返一致：Unix 路径 → URI → 路径', () => {
    const original = '/home/user/foo.rs'
    const restored = lspUriToFilePath(filePathToLspUri(original))
    expect(restored).toBe(original)
  })
})

// ── 2. Position 转换 ──

describe('monacoToLspPosition', () => {
  // 正常值：Monaco 1-based → LSP 0-based（各减 1）
  it('正常值：Monaco (10, 5) → LSP (9, 4)', () => {
    expect(monacoToLspPosition({ lineNumber: 10, column: 5 }))
      .toEqual({ line: 9, character: 4 })
  })

  // 边界值：Monaco 最小位置 (1,1) → LSP (0,0)
  it('边界值：Monaco (1, 1) → LSP (0, 0)', () => {
    expect(monacoToLspPosition({ lineNumber: 1, column: 1 }))
      .toEqual({ line: 0, character: 0 })
  })

  // 大数值验证无溢出
  it('大数值：lineNumber=10001, column=5001', () => {
    expect(monacoToLspPosition({ lineNumber: 10001, column: 5001 }))
      .toEqual({ line: 10000, character: 5000 })
  })
})

describe('lspToMonacoPosition', () => {
  // 正常值：LSP 0-based → Monaco 1-based（各加 1）
  it('正常值：LSP (9, 4) → Monaco (10, 5)', () => {
    const pos = lspToMonacoPosition({ line: 9, character: 4 })
    expect(pos.lineNumber).toBe(10)
    expect(pos.column).toBe(5)
  })

  // 边界值：LSP 最小位置 (0,0) → Monaco (1,1)
  it('边界值：LSP (0, 0) → Monaco (1, 1)', () => {
    const pos = lspToMonacoPosition({ line: 0, character: 0 })
    expect(pos.lineNumber).toBe(1)
    expect(pos.column).toBe(1)
  })

  // 大数值验证
  it('大数值：line=10000, character=5000', () => {
    const pos = lspToMonacoPosition({ line: 10000, character: 5000 })
    expect(pos.lineNumber).toBe(10001)
    expect(pos.column).toBe(5001)
  })

  // 返回值应为 monaco.Position 实例
  it('返回 monaco.Position 实例', () => {
    const pos = lspToMonacoPosition({ line: 0, character: 0 })
    expect(pos).toBeInstanceOf(monaco.Position)
  })
})

describe('Position 往返一致性', () => {
  // LSP Position → Monaco → LSP 应保持不变
  it('monacoToLspPosition(lspToMonacoPosition(p)) === p', () => {
    const original = { line: 5, character: 3 }
    const roundTripped = monacoToLspPosition(lspToMonacoPosition(original))
    expect(roundTripped).toEqual(original)
  })

  // Monaco Position → LSP → Monaco 应保持 lineNumber/column 不变
  it('lspToMonacoPosition(monacoToLspPosition(p)) 字段一致', () => {
    const original = { lineNumber: 7, column: 12 }
    const roundTripped = lspToMonacoPosition(monacoToLspPosition(original))
    expect(roundTripped.lineNumber).toBe(original.lineNumber)
    expect(roundTripped.column).toBe(original.column)
  })
})

// ── 3. Range 转换 ──

describe('lspToMonacoRange', () => {
  // 正常值：LSP 0-based Range → Monaco 1-based IRange
  it('正常值：LSP 0-based → Monaco 1-based', () => {
    expect(lspToMonacoRange({
      start: { line: 0, character: 0 },
      end: { line: 5, character: 10 },
    })).toEqual({
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 6,
      endColumn: 11,
    })
  })

  // 边界值：line=0, character=0
  it('边界值：line=0, character=0', () => {
    expect(lspToMonacoRange({
      start: { line: 0, character: 0 },
      end: { line: 0, character: 0 },
    })).toEqual({
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 1,
      endColumn: 1,
    })
  })

  // 空范围（start === end）：结果 start === end
  it('空范围（start === end）', () => {
    const result = lspToMonacoRange({
      start: { line: 3, character: 5 },
      end: { line: 3, character: 5 },
    })
    expect(result.startLineNumber).toBe(result.endLineNumber)
    expect(result.startColumn).toBe(result.endColumn)
  })

  // 大数值
  it('大数值：line=10000', () => {
    expect(lspToMonacoRange({
      start: { line: 10000, character: 0 },
      end: { line: 10000, character: 100 },
    })).toEqual({
      startLineNumber: 10001,
      startColumn: 1,
      endLineNumber: 10001,
      endColumn: 101,
    })
  })
})

describe('monacoToLspRange', () => {
  // 正常值：Monaco 1-based → LSP 0-based
  it('正常值：Monaco 1-based → LSP 0-based', () => {
    expect(monacoToLspRange({
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 6,
      endColumn: 11,
    })).toEqual({
      start: { line: 0, character: 0 },
      end: { line: 5, character: 10 },
    })
  })

  // 边界值
  it('边界值：startLineNumber=1, startColumn=1', () => {
    expect(monacoToLspRange({
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 1,
      endColumn: 1,
    })).toEqual({
      start: { line: 0, character: 0 },
      end: { line: 0, character: 0 },
    })
  })

  // 空范围（start === end）：结果 start === end
  it('空范围（start === end）', () => {
    const result = monacoToLspRange({
      startLineNumber: 3,
      startColumn: 5,
      endLineNumber: 3,
      endColumn: 5,
    })
    expect(result.start).toEqual(result.end)
  })
})

describe('Range 往返一致性', () => {
  // LSP Range → Monaco → LSP 完全可逆
  it('monacoToLspRange(lspToMonacoRange(r)) === r', () => {
    const original = {
      start: { line: 2, character: 3 },
      end: { line: 4, character: 5 },
    }
    const roundTripped = monacoToLspRange(lspToMonacoRange(original))
    expect(roundTripped).toEqual(original)
  })

  // Monaco IRange → LSP → Monaco 完全可逆
  it('lspToMonacoRange(monacoToLspRange(r)) === r', () => {
    const original = {
      startLineNumber: 5,
      startColumn: 10,
      endLineNumber: 15,
      endColumn: 20,
    }
    const roundTripped = lspToMonacoRange(monacoToLspRange(original))
    expect(roundTripped).toEqual(original)
  })
})

// ── 4. Diagnostic 转换 ──

describe('diagnosticToMarker', () => {
  // 基础 diagnostic 用于各 severity 测试
  const baseDiag: Diagnostic = {
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
    severity: 1,
    message: 'test',
  }

  // severity 映射：LSP 1 (Error) → Monaco MarkerSeverity.Error (8)
  it('severity 映射：LSP 1 (Error) → Monaco Error (8)', () => {
    const marker = diagnosticToMarker({ ...baseDiag, severity: 1 })
    expect(marker.severity).toBe(monaco.MarkerSeverity.Error)
    expect(marker.severity).toBe(8)
  })

  // severity 映射：LSP 2 (Warning) → Monaco MarkerSeverity.Warning (4)
  it('severity 映射：LSP 2 (Warning) → Monaco Warning (4)', () => {
    const marker = diagnosticToMarker({ ...baseDiag, severity: 2 })
    expect(marker.severity).toBe(monaco.MarkerSeverity.Warning)
    expect(marker.severity).toBe(4)
  })

  // severity 映射：LSP 3 (Info) → Monaco MarkerSeverity.Info (2)
  it('severity 映射：LSP 3 (Info) → Monaco Info (2)', () => {
    const marker = diagnosticToMarker({ ...baseDiag, severity: 3 })
    expect(marker.severity).toBe(monaco.MarkerSeverity.Info)
    expect(marker.severity).toBe(2)
  })

  // severity 映射：LSP 4 (Hint) → Monaco MarkerSeverity.Hint (1)
  it('severity 映射：LSP 4 (Hint) → Monaco Hint (1)', () => {
    const marker = diagnosticToMarker({ ...baseDiag, severity: 4 })
    expect(marker.severity).toBe(monaco.MarkerSeverity.Hint)
    expect(marker.severity).toBe(1)
  })

  // code 字段为 string 时原样保留
  it('code 字段：string 类型保留', () => {
    const marker = diagnosticToMarker({ ...baseDiag, code: 'E001' })
    expect(marker.code).toBe('E001')
  })

  // code 字段为 number 时转为 string
  it('code 字段：number 类型转为 string', () => {
    const marker = diagnosticToMarker({ ...baseDiag, code: 404 })
    expect(marker.code).toBe('404')
  })

  // code 字段为 undefined 时保持 undefined
  it('code 字段：undefined 保持 undefined', () => {
    const marker = diagnosticToMarker({ ...baseDiag })
    expect(marker.code).toBeUndefined()
  })

  // range 转换正确性：0-based → 1-based
  it('range 转换正确性', () => {
    const marker = diagnosticToMarker({
      range: {
        start: { line: 2, character: 3 },
        end: { line: 4, character: 5 },
      },
      severity: 1,
      message: 'error',
    })
    expect(marker.startLineNumber).toBe(3)
    expect(marker.startColumn).toBe(4)
    expect(marker.endLineNumber).toBe(5)
    expect(marker.endColumn).toBe(6)
  })

  // source 和 message 应原样传递
  it('source 和 message 传递', () => {
    const marker = diagnosticToMarker({
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
      severity: 1,
      source: 'rustc',
      message: 'expected `;`',
    })
    expect(marker.source).toBe('rustc')
    expect(marker.message).toBe('expected `;`')
  })
})

describe('markerToDiagnostic', () => {
  // 基础 marker 用于各 severity 测试
  const baseMarker: monaco.editor.IMarkerData = {
    startLineNumber: 1, startColumn: 1,
    endLineNumber: 1, endColumn: 5,
    severity: monaco.MarkerSeverity.Error,
    message: 'test',
  }

  // severity 映射：Monaco Error (8) → LSP 1
  it('severity 映射：Monaco Error (8) → LSP 1', () => {
    const diag = markerToDiagnostic({ ...baseMarker, severity: monaco.MarkerSeverity.Error })
    expect(diag.severity).toBe(1)
  })

  // severity 映射：Monaco Warning (4) → LSP 2
  it('severity 映射：Monaco Warning (4) → LSP 2', () => {
    const diag = markerToDiagnostic({ ...baseMarker, severity: monaco.MarkerSeverity.Warning })
    expect(diag.severity).toBe(2)
  })

  // severity 映射：Monaco Info (2) → LSP 3
  it('severity 映射：Monaco Info (2) → LSP 3', () => {
    const diag = markerToDiagnostic({ ...baseMarker, severity: monaco.MarkerSeverity.Info })
    expect(diag.severity).toBe(3)
  })

  // severity 映射：Monaco Hint (1) → LSP 4
  it('severity 映射：Monaco Hint (1) → LSP 4', () => {
    const diag = markerToDiagnostic({ ...baseMarker, severity: monaco.MarkerSeverity.Hint })
    expect(diag.severity).toBe(4)
  })

  // code 字段为 string 时保留
  it('code 字段：string 类型保留', () => {
    const diag = markerToDiagnostic({ ...baseMarker, code: 'E001' })
    expect(diag.code).toBe('E001')
  })

  // code 字段为 number 时保留（IMarkerData.code 类型上不接受 number，但运行时允许，测试用 as any 绕过）
  it('code 字段：number 类型保留', () => {
    const diag = markerToDiagnostic({ ...baseMarker, code: 404 } as any)
    expect(diag.code).toBe(404)
  })

  // code 字段为对象 { value, target } 时，取其 value 字段（符合 LSP Diagnostic.code 规范）
  it('code 字段：对象类型 { value, target } → 取 value 字段', () => {
    const diag = markerToDiagnostic({
      ...baseMarker,
      code: { value: 'E001', target: 'http://example.com' },
    } as any)
    // 实现提取对象的 value 字段作为 LSP Diagnostic.code
    expect(diag.code).toBe('E001')
  })

  // code 字段为 undefined 时保持 undefined
  it('code 字段：undefined 保持 undefined', () => {
    const diag = markerToDiagnostic({ ...baseMarker })
    expect(diag.code).toBeUndefined()
  })

  // range 转换正确性：1-based → 0-based
  it('range 转换正确性', () => {
    const diag = markerToDiagnostic({
      startLineNumber: 3, startColumn: 4,
      endLineNumber: 5, endColumn: 6,
      severity: monaco.MarkerSeverity.Error,
      message: 'error',
    })
    expect(diag.range).toEqual({
      start: { line: 2, character: 3 },
      end: { line: 4, character: 5 },
    })
  })
})

describe('Diagnostic ↔ Marker 往返一致性', () => {
  // severity 1 (Error) 往返
  it('severity 1 (Error) 往返一致', () => {
    const original: Diagnostic = {
      range: { start: { line: 2, character: 3 }, end: { line: 4, character: 5 } },
      severity: 1,
      code: 'E001',
      source: 'rustc',
      message: 'expected `;`',
    }
    const roundTripped = markerToDiagnostic(diagnosticToMarker(original))
    expect(roundTripped).toEqual(original)
  })

  // severity 2 (Warning) 往返
  it('severity 2 (Warning) 往返一致', () => {
    const original: Diagnostic = {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 10 } },
      severity: 2,
      code: 'W001',
      source: 'clippy',
      message: 'unused variable',
    }
    const roundTripped = markerToDiagnostic(diagnosticToMarker(original))
    expect(roundTripped).toEqual(original)
  })

  // severity 3 (Info) 往返
  it('severity 3 (Info) 往返一致', () => {
    const original: Diagnostic = {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 10 } },
      severity: 3,
      message: 'info message',
    }
    const roundTripped = markerToDiagnostic(diagnosticToMarker(original))
    expect(roundTripped).toEqual(original)
  })

  // severity 4 (Hint) 往返
  it('severity 4 (Hint) 往返一致', () => {
    const original: Diagnostic = {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 10 } },
      severity: 4,
      message: 'hint message',
    }
    const roundTripped = markerToDiagnostic(diagnosticToMarker(original))
    expect(roundTripped).toEqual(original)
  })

  // code 为 number 时，经 diagnosticToMarker 转为 string，往返后类型变化
  it('code 为 number 时往返后变为 string（类型变化，值一致）', () => {
    const original: Diagnostic = {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 10 } },
      severity: 1,
      code: 404,
      message: 'error',
    }
    const roundTripped = markerToDiagnostic(diagnosticToMarker(original))
    // diagnosticToMarker 将 number code 转为 string，往返后类型从 number 变为 string
    expect(typeof roundTripped.code).toBe('string')
    expect(String(roundTripped.code)).toBe(String(original.code))
  })

  // code 为 undefined 时往返保持 undefined，其他字段一致
  it('code 为 undefined 时往返保持 undefined', () => {
    const original: Diagnostic = {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 10 } },
      severity: 1,
      message: 'error',
    }
    const roundTripped = markerToDiagnostic(diagnosticToMarker(original))
    expect(roundTripped.code).toBeUndefined()
    expect(roundTripped.severity).toBe(original.severity)
    expect(roundTripped.message).toBe(original.message)
    expect(roundTripped.range).toEqual(original.range)
  })
})

// ── 5. LSP 错误码 ──
// 验证 handleRpcError 对 LSP 错误码段的中文消息映射

describe('handleRpcError LSP 错误码映射', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    // 捕获 console.error 输出，避免污染测试输出
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    errorSpy.mockRestore()
  })

  // -32053：文档未打开
  it('-32053：文档未打开', () => {
    handleRpcError('lsp/hover', -32053, 'original')
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('文档未打开'),
    )
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('-32053'),
    )
  })

  // -32054：文档版本非单调递增
  it('-32054：文档版本非单调递增', () => {
    handleRpcError('lsp/textDocumentDidChange', -32054, 'original')
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('文档版本非单调递增'),
    )
  })

  // -32055：语言服务器不支持该功能
  it('-32055：语言服务器不支持该功能', () => {
    handleRpcError('lsp/codeAction', -32055, 'original')
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('语言服务器不支持该功能'),
    )
  })

  // -32056：语言服务器请求超时
  it('-32056：语言服务器请求超时', () => {
    handleRpcError('lsp/hover', -32056, 'original')
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('语言服务器请求超时'),
    )
  })

  // -32057：语言服务器进程已崩溃或未运行
  it('-32057：语言服务器进程已崩溃或未运行', () => {
    handleRpcError('lsp/hover', -32057, 'original')
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('语言服务器进程已崩溃或未运行'),
    )
  })

  // 未知错误码使用原始 message
  it('未知错误码使用原始 message', () => {
    handleRpcError('lsp/hover', -99999, 'custom error message')
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('custom error message'),
    )
  })

  // 输出包含方法名和错误码
  it('输出包含方法名和错误码', () => {
    handleRpcError('lsp/hover', -32053, 'original')
    const callArg = errorSpy.mock.calls[0][0] as string
    expect(callArg).toContain('lsp/hover')
    expect(callArg).toContain('-32053')
  })
})
