// useLspEditorOpener —— LSP 跨文件跳转接线（Monaco registerEditorOpener → open-file 命令）
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { emitCmdActionMock } = vi.hoisted(() => ({ emitCmdActionMock: vi.fn() }))

vi.mock('@/composables/useEventBus', () => ({
  emitCmdAction: emitCmdActionMock,
}))

import * as monaco from 'monaco-editor'
import {
  openLspTargetInEditor,
  registerLspEditorOpener,
  _resetForTest,
} from '@/composables/useLspEditorOpener'

describe('useLspEditorOpener', () => {
  beforeEach(() => {
    emitCmdActionMock.mockClear()
    _resetForTest()
  })

  it('file URI + IRange 选择 → open-file 命令携带 1 基行列', () => {
    const uri = monaco.Uri.file('/home/u/proj/src/keyboard.rs')
    const handled = openLspTargetInEditor(uri as any, {
      startLineNumber: 5,
      startColumn: 3,
      endLineNumber: 5,
      endColumn: 10,
    })
    expect(handled).toBe(true)
    expect(emitCmdActionMock).toHaveBeenCalledWith({
      cmd: 'open-file',
      params: { filePath: '/home/u/proj/src/keyboard.rs', lineNumber: 5, column: 3 },
    })
  })

  it('IPosition 形态（lineNumber/column）同样映射', () => {
    const uri = monaco.Uri.file('/home/u/proj/src/main.rs')
    openLspTargetInEditor(uri as any, { lineNumber: 12, column: 1 })
    expect(emitCmdActionMock).toHaveBeenCalledWith({
      cmd: 'open-file',
      params: { filePath: '/home/u/proj/src/main.rs', lineNumber: 12, column: 1 },
    })
  })

  it('Windows 盘符 URI：/E:/... 剥前导斜杠为 E:/...', () => {
    const uri = { toString: () => 'file:///E%3A/proj/a.rs', path: '/E:/proj/a.rs', scheme: 'file' }
    openLspTargetInEditor(uri as any, { startLineNumber: 2 })
    expect(emitCmdActionMock).toHaveBeenCalledWith({
      cmd: 'open-file',
      params: { filePath: 'E:/proj/a.rs', lineNumber: 2, column: 1 },
    })
  })

  it('无行列信息 → 仅打开文件不定位', () => {
    const uri = monaco.Uri.file('/home/u/proj/src/lib.rs')
    openLspTargetInEditor(uri as any)
    expect(emitCmdActionMock).toHaveBeenCalledWith({
      cmd: 'open-file',
      params: { filePath: '/home/u/proj/src/lib.rs' },
    })
  })

  it('非 file scheme（http/https）交回 Monaco 默认行为', () => {
    const uri = { toString: () => 'https://doc.example.org/x', path: '', scheme: 'https' }
    expect(openLspTargetInEditor(uri as any)).toBe(false)
    expect(emitCmdActionMock).not.toHaveBeenCalled()
  })

  it('registerLspEditorOpener 幂等且注册的 opener 委托 openLspTargetInEditor', () => {
    const before = (monaco.editor as any).__openerCount || 0
    registerLspEditorOpener()
    registerLspEditorOpener()
    expect((monaco.editor as any).__openerCount - before).toBe(1)
    const opener = (monaco.editor as any).__lastOpener
    expect(opener).toBeTruthy()

    const uri = monaco.Uri.file('/home/u/proj/src/server.rs')
    const handled = opener.openCodeEditor(null, uri, { startLineNumber: 7, startColumn: 2 })
    expect(handled).toBe(true)
    expect(emitCmdActionMock).toHaveBeenCalledTimes(1)
    expect(emitCmdActionMock).toHaveBeenCalledWith({
      cmd: 'open-file',
      params: { filePath: '/home/u/proj/src/server.rs', lineNumber: 7, column: 2 },
    })
  })

  it('opener 对异常目标不抛出（返回 false 交回默认行为）', () => {
    registerLspEditorOpener()
    const opener = (monaco.editor as any).__lastOpener
    const bad = { get scheme() { throw new Error('boom') } }
    expect(() => opener.openCodeEditor(null, bad, undefined)).not.toThrow()
  })
})
