import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Mock monaco-editor before importing useModelManager
vi.mock('monaco-editor', () => ({
  editor: {
    createModel: vi.fn((value: string, language?: string, uri?: any) => ({
      getValue: () => value,
      setValue: vi.fn((v: string) => { value = v }),
      onDidChangeContent: vi.fn(() => ({ dispose: vi.fn() })),
      dispose: vi.fn(),
      uri: uri || { toString: () => 'mock-uri' },
      getLanguageId: () => language || 'plaintext',
    })),
    getModel: vi.fn(() => null),
    setModelLanguage: vi.fn(),
  },
  Uri: {
    file: (path: string) => ({ toString: () => path, path }),
  },
}))

// fsApi 打桩，但预检纯函数（textPreviewRejectReason）用真实实现——openEditorTab
// 的 stat 预检逻辑依赖它（PR #332 模式 web 对齐）。
// downloadFile/saveFile 是批次 7 编辑器打开/保存的分块封装（readChunk/writeChunk）。
vi.mock('@/api/fs', async () => {
  const actual = await vi.importActual<typeof import('@/api/fs')>('@/api/fs')
  return {
    ...actual,
    fsApi: {
      readFile: vi.fn(),
      writeFile: vi.fn(),
      stat: vi.fn(),
    },
    downloadFile: vi.fn(),
    saveFile: vi.fn(),
  }
})

vi.mock('@/api/workspace', () => ({
  workspaceApi: {
    documentOpened: vi.fn(),
    documentChanged: vi.fn(),
    documentSaved: vi.fn(),
    documentClosed: vi.fn(),
  },
}))

import * as monaco from 'monaco-editor'
import { fsApi, downloadFile, saveFile } from '@/api/fs'
import { workspaceApi } from '@/api/workspace'
import { useModelManager, externalChangeDialogState } from '../useModelManager'
import { useEditorGroups, _resetEditorGroupsForTest } from '../useEditorGroups'

describe('useModelManager', () => {
  let manager: ReturnType<typeof useModelManager>

  /** 阶段5：editorInstance 单例已移除，改为把 mock editor 挂到 group 0（焦点 group） */
  function attachMockEditor(mockEditor: any) {
    useEditorGroups().groups.value[0].editor = mockEditor
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.mocked(downloadFile).mockResolvedValue({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: false, encodingSource: 'default', size: 12, modified: 42 })
    vi.mocked(saveFile).mockResolvedValue({ path: '', size: 0, modified: 43 })
    // stat 预检默认放行（小文件）；各预检用例按需覆盖 size
    vi.mocked(fsApi.stat).mockResolvedValue({ size: 100, isDirectory: false } as any)
    vi.mocked(workspaceApi.documentOpened).mockResolvedValue({ documentId: 'doc-123' })
    // 重置 editor groups 模块级单例（跨测试持久化）
    _resetEditorGroupsForTest()
    // 重置模块级 dialog 状态（跨测试持久化，避免前一个测试遗留状态干扰）
    externalChangeDialogState.value = {
      visible: false,
      filePath: '',
      fileName: '',
      resolve: null,
    }
    // Create a fresh instance for each test
    manager = useModelManager()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('Tab Management', () => {
    it('initializes with empty state', () => {
      expect(manager.activeTabId.value).toBeNull()
      expect(manager.activeViewId.value).toBeNull()
      expect(manager.modelPool.size).toBe(0)
    })

    it('opens non-editor tab and sets active', async () => {
      await manager.openTab('welcome-1', 'welcome-page', { title: '欢迎' })

      expect(manager.activeTabId.value).toBe('welcome-1')
      expect(manager.activeViewId.value).toBe('welcome-page')

      const data = manager.tabDataMap.value.get('welcome-1')
      expect(data).toBeDefined()
      expect(data!.viewId).toBe('welcome-page')
      expect(data!.title).toBe('欢迎')
    })

    it('activates existing tab', async () => {
      await manager.openTab('tab1', 'welcome-page', {})
      await manager.openTab('tab2', 'welcome-page', {})

      expect(manager.activeTabId.value).toBe('tab2')

      manager.activateTab('tab1')
      expect(manager.activeTabId.value).toBe('tab1')
    })

    it('closes tab and removes from tabDataMap', async () => {
      await manager.openTab('tab1', 'welcome-page', {})
      expect(manager.tabDataMap.value.has('tab1')).toBe(true)

      const result = await manager.closeTab('tab1')
      expect(result).toBe(true)
      expect(manager.tabDataMap.value.has('tab1')).toBe(false)
    })

    it('registers file-backed preview tab (md) with backend documentOpened', async () => {
      // ★ 切换工作区后 md tab 能恢复的前提：非 editor 文件 tab 也向后端登记文档
      await manager.openTab('markdown-preview:/docs/readme.md', 'markdown-preview', {
        filePath: '/docs/readme.md',
        title: 'readme.md',
      })

      expect(workspaceApi.documentOpened).toHaveBeenCalledWith('/docs/readme.md', expect.any(String))
      const data = manager.tabDataMap.value.get('markdown-preview:/docs/readme.md')
      expect(data).toBeDefined()
      expect(data!.documentId).toBe('doc-123')
    })

    it('does not register non-file tabs (no filePath) with documentOpened', async () => {
      await manager.openTab('welcome-1', 'welcome-page', { title: '欢迎' })
      expect(workspaceApi.documentOpened).not.toHaveBeenCalled()
    })

    it('closes preview tab and notifies backend documentClosed', async () => {
      const tabId = 'markdown-preview:/docs/readme.md'
      await manager.openTab(tabId, 'markdown-preview', {
        filePath: '/docs/readme.md',
        title: 'readme.md',
      })
      expect(manager.tabDataMap.value.get(tabId)!.documentId).toBe('doc-123')

      const result = await manager.closeTab(tabId)
      expect(result).toBe(true)
      expect(workspaceApi.documentClosed).toHaveBeenCalledWith('doc-123')
      expect(manager.tabDataMap.value.has(tabId)).toBe(false)
    })

    it('getViewData returns data for active view', async () => {
      await manager.openTab('tab1', 'welcome-page', { extra: 'data' })
      const data = manager.getViewData('welcome-page')
      expect(data).toBeDefined()
      expect(data!.extra).toBe('data')
    })

    it('getViewData returns last matching tab when not active', async () => {
      await manager.openTab('tab1', 'welcome-page', { id: 1 })
      await manager.openTab('tab2', 'editor', { filePath: '/a.rs' })

      // tab2 is active, but we request welcome-page data
      const data = manager.getViewData('welcome-page')
      expect(data).toBeDefined()
      expect(data!.id).toBe(1)
    })
  })

  describe('Editor Tab Management', () => {

    it('超过编辑阈值（20MB）重定向到只读查看器，不发起 downloadFile', async () => {
      vi.mocked(fsApi.stat).mockResolvedValue({ size: 20 * 1024 * 1024 + 1, isDirectory: false } as any)

      await manager.openTab('editor:/big.txt', 'editor', { filePath: '/big.txt', language: 'plaintext' })
      expect(downloadFile).not.toHaveBeenCalled()
      // >20MiB → tab 被重定向为 text-readonly（无缝 UX）
      const data = manager.tabDataMap.value.get('editor:/big.txt')
      expect(data?.viewId).toBe('text-readonly')
    })

    it('黑名单二进制扩展名（zip）在读取前被拒', async () => {
      await expect(
        manager.openTab('editor:/a.zip', 'editor', { filePath: '/a.zip', language: 'plaintext' }),
      ).rejects.toThrow('二进制文件')
      expect(downloadFile).not.toHaveBeenCalled()
    })

    it('stat 失败不阻断打开（后端兜底）', async () => {
      vi.mocked(fsApi.stat).mockRejectedValue(new Error('stat unavailable'))

      await manager.openTab('editor:/src/main.rs', 'editor', { filePath: '/src/main.rs', language: 'rust' })
      expect(downloadFile).toHaveBeenCalledWith('/src/main.rs')
    })

    it('opens editor tab and creates model', async () => {
      await manager.openTab('editor:/src/main.rs', 'editor', {
        filePath: '/src/main.rs',
        language: 'rust',
      })

      expect(downloadFile).toHaveBeenCalledWith('/src/main.rs')
      expect(workspaceApi.documentOpened).toHaveBeenCalled()
      expect(manager.modelPool.has('/src/main.rs')).toBe(true)
      expect(manager.activeTabId.value).toBe('editor:/src/main.rs')
    })

    it('stores file encoding returned by readFile', async () => {
      vi.mocked(downloadFile).mockResolvedValueOnce({ bytes: new TextEncoder().encode('file content'), encoding: 'gbk', bom: false, encodingSource: 'auto', size: 12, modified: 42 })

      await manager.openTab('editor:/config/app.ini', 'editor', {
        filePath: '/config/app.ini',
        language: 'ini',
      })

      const data = manager.tabDataMap.value.get('editor:/config/app.ini')
      expect(data?.encoding).toBe('gbk')
    })

    it('reopens active editor with selected encoding', async () => {
      const mockModel = {
        getValue: vi.fn(() => 'file content'),
        setValue: vi.fn(),
        onDidChangeContent: vi.fn(() => ({ dispose: vi.fn() })),
        dispose: vi.fn(),
        uri: { toString: () => 'file:///config/app.ini' },
        getLanguageId: () => 'plaintext',
      }
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      // 首块装载内容须与 mockModel.getValue() 一致（'file content'）——否则
      // reopenActiveWithEncoding 判脏进入未保存弹窗等待，用例超时
      vi.mocked(downloadFile)
        .mockResolvedValueOnce({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: false, encodingSource: 'default', size: 12, modified: 1 })
        .mockResolvedValueOnce({ bytes: new TextEncoder().encode('gbk decoded text'), encoding: 'gbk', bom: false, encodingSource: 'explicit', size: 16, modified: 43 })
        .mockResolvedValue({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: false, encodingSource: 'default', size: 12, modified: 42 })

      await manager.openTab('editor:/config/app.ini', 'editor', {
        filePath: '/config/app.ini',
        language: 'plaintext',
      })

      const reopened = await manager.reopenActiveWithEncoding('gbk')
      expect(reopened).toBe(true)
      // reloadModel（批次 7）显式编码重开：downloadFile 两参调用携带 encoding 覆盖
      expect(downloadFile).toHaveBeenLastCalledWith('/config/app.ini', { encoding: 'gbk' })
      // ASCII 字节在 gbk 下按原样解码（TextEncoder 仅产 UTF-8，CJK 断言需 GBK 字节序列）
      expect(mockModel.setValue).toHaveBeenCalledWith('gbk decoded text')
      expect(manager.tabDataMap.value.get('editor:/config/app.ini')?.encoding).toBe('gbk')
    })

    it('saves active editor with selected encoding', async () => {
      const mockModel = {
        getValue: vi.fn(() => '中文=测试'),
        setValue: vi.fn(),
        onDidChangeContent: vi.fn(() => ({ dispose: vi.fn() })),
        dispose: vi.fn(),
        uri: { toString: () => 'file:///config/app.ini' },
        getLanguageId: () => 'plaintext',
      }
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      vi.mocked(downloadFile).mockResolvedValueOnce({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: false, encodingSource: 'auto', size: 12, modified: 42 })
      vi.mocked(workspaceApi.documentSaved).mockResolvedValue(undefined)

      await manager.openTab('editor:/config/app.ini', 'editor', {
        filePath: '/config/app.ini',
        language: 'plaintext',
      })

      const saved = await manager.saveActiveWithEncoding('gbk')
      expect(saved).toBe(true)
      expect(saveFile).toHaveBeenCalledWith('/config/app.ini', '中文=测试', expect.objectContaining({ encoding: 'gbk' }))
      expect(manager.tabDataMap.value.get('editor:/config/app.ini')?.encoding).toBe('gbk')
    })

    // BOM 跟随目标编码（非独立携带）：换编码时按目标编码能力重新决策
    it('BOM 跟随目标编码：utf-8 BOM 文件另存 gbk 不前置 \\uFEFF（-32022 边界）', async () => {
      const mockModel = {
        getValue: vi.fn(() => 'text'),
        setValue: vi.fn(),
        onDidChangeContent: vi.fn(() => ({ dispose: vi.fn() })),
        dispose: vi.fn(),
        uri: { toString: () => 'file:///config/app.ini' },
        getLanguageId: () => 'plaintext',
      }
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      // 打开：utf-8 带 BOM（entry.hadBom=true）
      vi.mocked(downloadFile).mockResolvedValueOnce({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: true, encodingSource: 'bom', size: 12, modified: 42 })
      vi.mocked(workspaceApi.documentSaved).mockResolvedValue(undefined)

      await manager.openTab('editor:/config/app.ini', 'editor', {
        filePath: '/config/app.ini',
        language: 'plaintext',
      })
      expect(manager.modelPool.get('/config/app.ini')?.hadBom).toBe(true)

      const saved = await manager.saveActiveWithEncoding('gbk')
      expect(saved).toBe(true)
      // GBK 无 BOM 惯例且 U+FEFF 不可表示——前置会触发后端 -32022 拒存
      const savedContent = vi.mocked(saveFile).mock.calls[0][1]
      expect(savedContent.startsWith('\uFEFF')).toBe(false)
      expect(savedContent).toBe('text')
      // 成功后 hadBom 归一：后续普通保存不再前置
      expect(manager.modelPool.get('/config/app.ini')?.hadBom).toBe(false)
    })

    it('BOM 跟随目标编码：utf-8 BOM 文件重存 utf-8 保留 BOM', async () => {
      const mockModel = {
        getValue: vi.fn(() => 'text'),
        setValue: vi.fn(),
        onDidChangeContent: vi.fn(() => ({ dispose: vi.fn() })),
        dispose: vi.fn(),
        uri: { toString: () => 'file:///config/app.ini' },
        getLanguageId: () => 'plaintext',
      }
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      vi.mocked(downloadFile).mockResolvedValueOnce({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: true, encodingSource: 'bom', size: 12, modified: 42 })
      vi.mocked(workspaceApi.documentSaved).mockResolvedValue(undefined)

      await manager.openTab('editor:/config/app.ini', 'editor', {
        filePath: '/config/app.ini',
        language: 'plaintext',
      })

      const saved = await manager.saveActiveWithEncoding('utf-8')
      expect(saved).toBe(true)
      expect(vi.mocked(saveFile).mock.calls[0][1].startsWith('\uFEFF')).toBe(true)
      expect(manager.modelPool.get('/config/app.ini')?.hadBom).toBe(true)
    })

    it('BOM 跟随目标编码：无 BOM 文件另存 utf-16le 强制前置 BOM', async () => {
      const mockModel = {
        getValue: vi.fn(() => 'text'),
        setValue: vi.fn(),
        onDidChangeContent: vi.fn(() => ({ dispose: vi.fn() })),
        dispose: vi.fn(),
        uri: { toString: () => 'file:///config/app.ini' },
        getLanguageId: () => 'plaintext',
      }
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      vi.mocked(downloadFile).mockResolvedValueOnce({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: false, encodingSource: 'default', size: 12, modified: 42 })
      vi.mocked(workspaceApi.documentSaved).mockResolvedValue(undefined)

      await manager.openTab('editor:/config/app.ini', 'editor', {
        filePath: '/config/app.ini',
        language: 'plaintext',
      })

      const saved = await manager.saveActiveWithEncoding('utf-16le')
      expect(saved).toBe(true)
      // UTF-16 无 BOM 消费方无法判字节序——强制前置
      expect(vi.mocked(saveFile).mock.calls[0][1].startsWith('\uFEFF')).toBe(true)
      expect(manager.modelPool.get('/config/app.ini')?.hadBom).toBe(true)
    })

    it('reuses existing model for same file', async () => {
      await manager.openTab('editor:/src/main.rs', 'editor', {
        filePath: '/src/main.rs',
        language: 'rust',
      })

      vi.mocked(downloadFile).mockClear()
      vi.mocked(workspaceApi.documentOpened).mockClear()

      // Open same file with different tab id
      await manager.openTab('editor:/src/main.rs-2', 'editor', {
        filePath: '/src/main.rs',
        language: 'rust',
      })

      expect(downloadFile).not.toHaveBeenCalled()
      expect(workspaceApi.documentOpened).not.toHaveBeenCalled()
    })

    it('switches model when activating editor tab', async () => {
      // Need to set up a mock editor instance
      const mockEditor = {
        setModel: vi.fn(),
        getModel: vi.fn(),
        onDidChangeModelContent: vi.fn(() => ({ dispose: vi.fn() })),
        onDidChangeCursorPosition: vi.fn(() => ({ dispose: vi.fn() })),
        getPosition: vi.fn(() => null),
        addCommand: vi.fn(() => ({ dispose: vi.fn() })),
        trigger: vi.fn(),
        dispose: vi.fn(),
        focus: vi.fn(),
        layout: vi.fn(),
      }

      attachMockEditor(mockEditor)

      await manager.openTab('editor:/src/main.rs', 'editor', {
        filePath: '/src/main.rs',
        language: 'rust',
      })

      expect(mockEditor.setModel).toHaveBeenCalled()
    })

    it('saves editor file when content changed', async () => {
      const mockModel = {
        getValue: vi.fn(() => 'modified content'),
        setValue: vi.fn(),
        onDidChangeContent: vi.fn(() => ({ dispose: vi.fn() })),
        dispose: vi.fn(),
        uri: { toString: () => 'file:///src/main.rs' },
        getLanguageId: () => 'rust',
      }
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      vi.mocked(downloadFile).mockResolvedValue({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: false, encodingSource: 'default', size: 12, modified: 42 })
      vi.mocked(workspaceApi.documentSaved).mockResolvedValue(undefined)

      await manager.openTab('editor:/src/main.rs', 'editor', {
        filePath: '/src/main.rs',
        language: 'rust',
      })

      const saved = await manager.saveActive()
      expect(saved).toBe(true)
      expect(saveFile).toHaveBeenCalledWith('/src/main.rs', 'modified content', expect.objectContaining({ encoding: 'utf-8' }))
      expect(workspaceApi.documentSaved).toHaveBeenCalled()
    })

    it('does not save when content unchanged', async () => {
      const mockModel = {
        getValue: vi.fn(() => 'file content'),
        setValue: vi.fn(),
        onDidChangeContent: vi.fn(() => ({ dispose: vi.fn() })),
        dispose: vi.fn(),
        uri: { toString: () => 'file:///src/main.rs' },
        getLanguageId: () => 'rust',
      }
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      vi.mocked(downloadFile).mockResolvedValue({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: false, encodingSource: 'default', size: 12, modified: 42 })

      await manager.openTab('editor:/src/main.rs', 'editor', {
        filePath: '/src/main.rs',
        language: 'rust',
      })

      const saved = await manager.saveActive()
      expect(saved).toBe(false)
      expect(saveFile).not.toHaveBeenCalled()
    })

    it('disposes model when closing editor tab', async () => {
      const mockModel = {
        getValue: vi.fn(() => 'file content'),
        setValue: vi.fn(),
        onDidChangeContent: vi.fn(() => ({ dispose: vi.fn() })),
        dispose: vi.fn(),
        uri: { toString: () => 'file:///src/main.rs' },
        getLanguageId: () => 'rust',
      }
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      vi.mocked(downloadFile).mockResolvedValue({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: false, encodingSource: 'default', size: 12, modified: 42 })
      vi.mocked(workspaceApi.documentClosed).mockResolvedValue(undefined)

      await manager.openTab('editor:/src/main.rs', 'editor', {
        filePath: '/src/main.rs',
        language: 'rust',
      })

      await manager.closeTab('editor:/src/main.rs')

      expect(workspaceApi.documentClosed).toHaveBeenCalled()
      expect(mockModel.dispose).toHaveBeenCalled()
      expect(manager.modelPool.has('/src/main.rs')).toBe(false)
    })

    it('triggers debounced documentChanged on content change', async () => {
      const mockModel = {
        getValue: vi.fn(() => 'modified content'),
        setValue: vi.fn(),
        onDidChangeContent: vi.fn(() => ({ dispose: vi.fn() })),
        dispose: vi.fn(),
        uri: { toString: () => 'file:///src/main.rs' },
        getLanguageId: () => 'rust',
      }
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      vi.mocked(downloadFile).mockResolvedValue({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: false, encodingSource: 'default', size: 12, modified: 42 })

      await manager.openTab('editor:/src/main.rs', 'editor', {
        filePath: '/src/main.rs',
        language: 'rust',
      })

      manager.onEditorContentChanged('/src/main.rs')

      // Debounce timer should be set
      expect(workspaceApi.documentChanged).not.toHaveBeenCalled()

      // Advance timers to trigger debounce
      vi.advanceTimersByTime(400)
      expect(workspaceApi.documentChanged).toHaveBeenCalled()
    })

    it('ignores content change during model switch', async () => {
      const mockModel = {
        getValue: vi.fn(() => 'file content'),
        setValue: vi.fn(),
        onDidChangeContent: vi.fn(() => ({ dispose: vi.fn() })),
        dispose: vi.fn(),
        uri: { toString: () => 'file:///src/main.rs' },
        getLanguageId: () => 'rust',
      }
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      vi.mocked(downloadFile).mockResolvedValue({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: false, encodingSource: 'default', size: 12, modified: 42 })

      await manager.openTab('editor:/src/main.rs', 'editor', {
        filePath: '/src/main.rs',
        language: 'rust',
      })

      // Simulate model switch
      const mockEditor = {
        setModel: vi.fn(() => {
          // During setModel, isSwitchingModel flag is true
        }),
        getModel: vi.fn(),
        onDidChangeModelContent: vi.fn(() => ({ dispose: vi.fn() })),
        onDidChangeCursorPosition: vi.fn(() => ({ dispose: vi.fn() })),
        getPosition: vi.fn(() => null),
        addCommand: vi.fn(() => ({ dispose: vi.fn() })),
        trigger: vi.fn(),
        dispose: vi.fn(),
        focus: vi.fn(),
        layout: vi.fn(),
      }
      attachMockEditor(mockEditor)

      // Note: In real implementation, isSwitchingModel is set inside switchModelInGroup
      // Here we just verify the onEditorContentChanged doesn't throw
      manager.onEditorContentChanged('/nonexistent.rs')
      expect(workspaceApi.documentChanged).not.toHaveBeenCalled()
    })
  })

  describe('saveActive', () => {
    it('returns false when no active tab', async () => {
      const result = await manager.saveActive()
      expect(result).toBe(false)
    })

    it('dispatches panel-action save for non-editor active tab', async () => {
      const emitSpy = vi.spyOn(await import('@/composables/useEventBus'), 'emit')
      await manager.openTab('md-1', 'markdown-preview', { filePath: 'README.md', title: 'README.md' })
      const result = await manager.saveActive()
      expect(result).toBe(true)
      expect(emitSpy).toHaveBeenCalledWith('panel-action', expect.objectContaining({
        panel: 'main',
        viewId: 'markdown-preview',
        actionId: 'save',
        tabId: 'md-1',
      }))
    })

    // 回归：saveEditorFile 中 modelPool 无 entry 时应返回 false 并 warn，
    // 而非静默失败让用户以为已保存（历史 bug：Ctrl+S 看似成功实际未写盘）。
    it('saveActive returns false when active editor tab has no modelPool entry', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      // 手动构造一个 editor tab data 但不调用 openEditorTab（modelPool 不会有 entry）
      const newMap = new Map(manager.tabDataMap.value)
      newMap.set('editor:/ghost.rs', {
        tabId: 'editor:/ghost.rs',
        viewId: 'editor',
        filePath: '/ghost.rs',
        language: 'rust',
      } as any)
      // 直接修改内部状态（绕过 openTab 以制造 modelPool 缺失场景）
      ;(manager as any).tabDataMap.value = newMap
      ;(manager as any).activeTabId.value = 'editor:/ghost.rs'

      const result = await manager.saveActive()

      expect(result).toBe(false)
      expect(warnSpy).toHaveBeenCalledWith(
        '[ModelManager] saveEditorFile: no model entry for',
        '/ghost.rs',
      )
      warnSpy.mockRestore()
    })
  })

  describe('setTabModified', () => {
    it('sets modified flag on tab data', async () => {
      await manager.openTab('tab1', 'welcome-page', { title: '欢迎' })
      manager.setTabModified('tab1', true)
      expect(manager.tabDataMap.value.get('tab1')?.modified).toBe(true)
      manager.setTabModified('tab1', false)
      expect(manager.tabDataMap.value.get('tab1')?.modified).toBe(false)
    })
  })

  describe('triggerEditorAction', () => {
    it('triggers action on editor instance', () => {
      const mockEditor = {
        setModel: vi.fn(),
        getModel: vi.fn(),
        onDidChangeModelContent: vi.fn(() => ({ dispose: vi.fn() })),
        onDidChangeCursorPosition: vi.fn(() => ({ dispose: vi.fn() })),
        getPosition: vi.fn(() => null),
        addCommand: vi.fn(() => ({ dispose: vi.fn() })),
        trigger: vi.fn(),
        dispose: vi.fn(),
        focus: vi.fn(),
        layout: vi.fn(),
      }
      attachMockEditor(mockEditor)

      manager.triggerEditorAction('undo')
      expect(mockEditor.trigger).toHaveBeenCalledWith('keyboard', 'undo', null)
    })

    it('does nothing when no editor instance', () => {
      // _resetEditorGroupsForTest 后 group 0 无 editor
      // Should not throw
      manager.triggerEditorAction('undo')
    })
  })

  describe('handleExternalChange - 自身保存回声抑制', () => {
    // 回归：saveEditorFile 写盘后 OS 文件监听器会发送 modify 事件。
    // 若用户在 await writeFile 期间继续输入，savedContent 为旧值，
    // handleExternalChange 误判为外部修改并弹框。修复后通过 selfSaving 标志跳过。

    function createMockModel(initialContent: string) {
      let value = initialContent
      return {
        getValue: vi.fn(() => value),
        setValue: vi.fn((v: string) => { value = v }),
        onDidChangeContent: vi.fn(() => ({ dispose: vi.fn() })),
        dispose: vi.fn(),
        uri: { toString: () => 'file:///src/main.rs' },
        getLanguageId: () => 'rust',
      }
    }

    it('跳过自身保存触发的 modify 回声事件（不弹框）', async () => {
      const mockModel = createMockModel('modified content')
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      vi.mocked(downloadFile).mockResolvedValue({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: false, encodingSource: 'default', size: 12, modified: 42 })
      vi.mocked(workspaceApi.documentSaved).mockResolvedValue(undefined)

      await manager.openTab('editor:/src/main.rs', 'editor', {
        filePath: '/src/main.rs',
        language: 'rust',
      })

      // 保存：设置 selfSaving 标志
      await manager.saveActive()
      expect(externalChangeDialogState.value.visible).toBe(false)

      // 模拟 watcher 回声事件到达（selfSaving 仍为 true，在 500ms 窗口内）
      await manager.handleExternalChange('/src/main.rs')

      // 不应弹框
      expect(externalChangeDialogState.value.visible).toBe(false)
    })

    it('用户在保存期间继续输入时，watcher 回声不误触发外部修改弹框', async () => {
      // 构造竞态：saveEditorFile 的 await writeFile 期间 model 内容变化
      const mockModel = createMockModel('v2')
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      vi.mocked(downloadFile).mockResolvedValue({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: false, encodingSource: 'default', size: 12, modified: 42 })
      vi.mocked(workspaceApi.documentSaved).mockResolvedValue(undefined)

      // 让 writeFile 在 resolve 前模拟用户输入（model 变为 v3）
      vi.mocked(saveFile).mockImplementation(async () => {
        mockModel.setValue('v3')
        return { size: 2, encoding: 'utf-8' } as any
      })

      await manager.openTab('editor:/src/main.rs', 'editor', {
        filePath: '/src/main.rs',
        language: 'rust',
      })

      // 保存：writeFile 期间 model 变为 v3，但磁盘写入的是 v2
      const saved = await manager.saveActive()
      expect(saved).toBe(true)
      // savedContent 应为 v2（磁盘内容），model 当前为 v3 → tab 应标记为已修改
      expect(mockModel.getValue()).toBe('v3')

      // watcher 回声到达：selfSaving 为 true，应跳过，不弹框
      await manager.handleExternalChange('/src/main.rs')
      expect(externalChangeDialogState.value.visible).toBe(false)
    })

    it('selfSaving 窗口期过后，真实外部修改正常弹框', async () => {
      const mockModel = createMockModel('modified content')
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      vi.mocked(downloadFile).mockResolvedValue({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: false, encodingSource: 'default', size: 12, modified: 42 })
      vi.mocked(workspaceApi.documentSaved).mockResolvedValue(undefined)

      await manager.openTab('editor:/src/main.rs', 'editor', {
        filePath: '/src/main.rs',
        language: 'rust',
      })

      await manager.saveActive()

      // 等待 selfSaving 标志过期（500ms）
      vi.advanceTimersByTime(600)

      // 模拟用户再次输入未保存的内容
      mockModel.setValue('unsaved edit')
      // 外部修改到达：model !== savedContent → 应弹框
      // 不 await：handleExternalChange 会阻塞等待用户选择，先检查弹框状态
      const handlePromise = manager.handleExternalChange('/src/main.rs')
      // 让微任务队列刷新（设置 visible = true）
      await Promise.resolve()

      expect(externalChangeDialogState.value.visible).toBe(true)

      // 清理：resolve dialog 使 handleExternalChange 完成
      externalChangeDialogState.value.resolve?.('keep')
      await handlePromise
    })

    it('无未保存修改时，外部修改静默重载（不弹框）', async () => {
      // 重置模块级 dialog 状态（可能被前一个测试遗留）
      externalChangeDialogState.value = {
        visible: false,
        filePath: '',
        fileName: '',
        resolve: null,
      }

      // 初始值须与 downloadFile mock 装载内容一致（'file content'）——mock 的
      // createModel 不消费首参，值不回填 model；不等则判脏进弹窗等待，用例超时
      const mockModel = createMockModel('file content')
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      vi.mocked(downloadFile).mockResolvedValue({ bytes: new TextEncoder().encode('file content'), encoding: 'utf-8', bom: false, encodingSource: 'default', size: 12, modified: 42 })

      await manager.openTab('editor:/src/main.rs', 'editor', {
        filePath: '/src/main.rs',
        language: 'rust',
      })

      // model === savedContent，无 selfSaving
      vi.advanceTimersByTime(600) // 确保无遗留 selfSaving

      await manager.handleExternalChange('/src/main.rs')

      // 静默重载，不弹框
      expect(externalChangeDialogState.value.visible).toBe(false)
      expect(downloadFile).toHaveBeenCalledWith('/src/main.rs', expect.objectContaining({ encoding: 'utf-8' }))
    })
  })

  describe('openTab 占位登记（activeTabId ⇒ tabDataMap 不变量）', () => {
    /** 手动放行的延迟 promise：把 readFile 卡在窗口期内，精确制造竞态 */
    function deferred<T>() {
      let resolve!: (v: T) => void
      const promise = new Promise<T>((r) => { resolve = r })
      return { promise, resolve }
    }

    it('editor tab 加载窗口期 tabDataMap 已有占位条目（activeViewId 不闪空）', async () => {
      const gate = deferred<{ content: string; encoding: string }>()
      vi.mocked(downloadFile).mockReturnValueOnce(gate.promise as any)

      const opening = manager.openTab('editor:/src/main.rs', 'editor', {
        filePath: '/src/main.rs',
        language: 'rust',
      })
      await Promise.resolve() // 让 openTab 同步前缀执行完毕，停在 readFile 窗口期

      // 不变量：activeTabId 有值 ⇒ tabDataMap 有条目（占位：params 透传 + loading）
      expect(manager.activeTabId.value).toBe('editor:/src/main.rs')
      const provisional = manager.tabDataMap.value.get('editor:/src/main.rs')
      expect(provisional).toBeDefined()
      expect(provisional!.viewId).toBe('editor')
      expect(provisional!.filePath).toBe('/src/main.rs')
      expect(provisional!.loading).toBe(true)
      // 窗口期 activeViewId 解析为 editor（此前为 null → MainView 闪"没有打开的文档"）
      expect(manager.activeViewId.value).toBe('editor')

      gate.resolve({ content: 'hello', encoding: 'utf-8' })
      await opening

      // 完成后覆写完整字段并清 loading
      const finalData = manager.tabDataMap.value.get('editor:/src/main.rs')!
      expect(finalData.loading).toBe(false)
      expect(finalData.documentId).toBe('doc-123')
      expect(finalData.language).toBe('rust')
      expect(manager.modelPool.has('/src/main.rs')).toBe(true)
    })

    it('打开失败回滚占位条目并回退 activeTabId', async () => {
      vi.mocked(downloadFile).mockRejectedValueOnce(new Error('rpc down'))

      await expect(
        manager.openTab('editor:/x.rs', 'editor', { filePath: '/x.rs', language: 'rust' }),
      ).rejects.toThrow('rpc down')

      // 与 App.vue 失败回滚对称：不留僵尸条目、activeTabId 不悬空
      expect(manager.tabDataMap.value.has('editor:/x.rs')).toBe(false)
      expect(manager.activeTabId.value).toBeNull()
    })

    it('加载窗口期关闭 tab：完成后不写僵尸条目，新建 model 释放、后端文档关闭', async () => {
      const gate = deferred<{ content: string; encoding: string }>()
      vi.mocked(downloadFile).mockReturnValueOnce(gate.promise as any)
      // createMockModel 定义在 handleExternalChange 块内不可见，此处内联同构 mock
      const mockModel = {
        getValue: vi.fn(() => 'file content'),
        setValue: vi.fn(),
        onDidChangeContent: vi.fn(() => ({ dispose: vi.fn() })),
        dispose: vi.fn(),
        uri: { toString: () => 'file:///y.rs' },
        getLanguageId: () => 'rust',
      }
      vi.mocked(monaco.editor.createModel).mockReturnValue(mockModel as any)
      vi.mocked(workspaceApi.documentClosed).mockResolvedValue(undefined)

      const opening = manager.openTab('editor:/y.rs', 'editor', {
        filePath: '/y.rs',
        language: 'rust',
      })
      await Promise.resolve()

      // 窗口期关闭：closeTab 对池内尚无 entry 的 editor tab 放行并删除占位条目
      const closed = await manager.closeTab('editor:/y.rs')
      expect(closed).toBe(true)
      expect(manager.tabDataMap.value.has('editor:/y.rs')).toBe(false)

      gate.resolve({ content: 'content', encoding: 'utf-8' })
      await opening

      // 取消护栏：无僵尸条目；本次新建的 model 已释放；后端文档与 LSP 广播对称关闭
      expect(manager.tabDataMap.value.has('editor:/y.rs')).toBe(false)
      expect(manager.modelPool.has('/y.rs')).toBe(false)
      expect(mockModel.dispose).toHaveBeenCalled()
      expect(workspaceApi.documentClosed).toHaveBeenCalledWith('doc-123')
    })

    it('非 editor tab 无 filePath：openTab 完成后 loading 清为 false', async () => {
      await manager.openTab('welcome-1', 'welcome-page', { title: '欢迎' })
      expect(manager.tabDataMap.value.get('welcome-1')!.loading).toBe(false)
    })
  })
  // ── 工作区切换选择性重置（工作会话模式：会话/工具 tab 保留）──
  describe('resetForWorkspaceSwitch', () => {
    it('只清项目绑定 tab，保留会话/工具 tab；不发 documentClosed（per-workspace 状态保留）', async () => {
      // 三个 tab：文件预览（登记文档）、water 会话（无 filePath）、editor（modelPool）
      await manager.openTab('markdown-preview:D:/a.md', 'markdown-preview', {
        filePath: 'D:/a.md', title: 'a.md',
      })
      await manager.openTab('water-chat:s1', 'water-chat', { waterSessionId: 's1', title: '会话' })
      await manager.openTab('editor:D:/b.rs', 'editor', { filePath: 'D:/b.rs', title: 'b.rs' })
      expect(manager.tabDataMap.value.size).toBe(3)

      manager.resetForWorkspaceSwitch(['markdown-preview:D:/a.md', 'editor:D:/b.rs'])

      // 保留集：water-chat 条目原样（MainView activeViewId 推导依赖）
      expect(manager.tabDataMap.value.has('water-chat:s1')).toBe(true)
      expect(manager.tabDataMap.value.has('markdown-preview:D:/a.md')).toBe(false)
      expect(manager.tabDataMap.value.has('editor:D:/b.rs')).toBe(false)
      // 不发 documentClosed（区别单关 tab 的对称关闭——切回该项目时文档照常恢复）
      expect(workspaceApi.documentClosed).not.toHaveBeenCalled()
    })

    it('activeTabId 落在关闭集时清空（由调用方重设），保留集激活不受影响', async () => {
      await manager.openTab('water-chat:s1', 'water-chat', { waterSessionId: 's1', title: '会话' })
      await manager.openTab('editor:D:/b.rs', 'editor', { filePath: 'D:/b.rs', title: 'b.rs' })
      manager.activateTab('editor:D:/b.rs')
      manager.resetForWorkspaceSwitch(['editor:D:/b.rs'])
      expect(manager.activeTabId.value).toBeNull()
      expect(manager.tabDataMap.value.has('water-chat:s1')).toBe(true)
    })
  })
})
