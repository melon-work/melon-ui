import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── vi.hoisted：供 vi.mock 工厂引用的共享状态 ──
const { createdEditors } = vi.hoisted(() => ({
  createdEditors: [] as any[],
}))

function makeMockEditor() {
  let model: any = null
  const listeners: Record<string, Array<(...args: any[]) => void>> = {}
  return {
    setModel: vi.fn((m: any) => { model = m }),
    getModel: vi.fn(() => model),
    onDidChangeModelContent: vi.fn((fn: any) => {
      ;(listeners.content ??= []).push(fn)
      return { dispose: vi.fn() }
    }),
    onDidChangeCursorPosition: vi.fn((fn: any) => {
      ;(listeners.cursor ??= []).push(fn)
      return { dispose: vi.fn() }
    }),
    getPosition: vi.fn(() => null),
    setPosition: vi.fn(),
    revealLineInCenter: vi.fn(),
    addCommand: vi.fn(() => ({ dispose: vi.fn() })),
    updateOptions: vi.fn(),
    executeEdits: vi.fn(),
    trigger: vi.fn(),
    dispose: vi.fn(),
    focus: vi.fn(),
    // 测试辅助：模拟 Monaco 光标移动事件
    _fireCursor(position: { lineNumber: number; column: number }) {
      ;(listeners.cursor ?? []).forEach(fn => fn({ position }))
    },
  }
}

vi.mock('monaco-editor', () => ({
  editor: {
    create: vi.fn((_el: any, _opts?: any) => {
      const ed = makeMockEditor()
      createdEditors.push(ed)
      return ed
    }),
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
  KeyMod: { CtrlCmd: 2048, Shift: 1024 },
  KeyCode: { KeyS: 49, Enter: 3 },
}))

vi.mock('@/api/fs', () => ({
  fsApi: {
    readFile: vi.fn(),
    writeFile: vi.fn(),
  },
  // openEditorTab（大文件批次 7）经模块级 downloadFile 分块读取打开；
  // 返回 DownloadResult 形态（openTab 消费 dl.bytes/dl.encoding/dl.bom）
  downloadFile: vi.fn(async () => ({
    bytes: new TextEncoder().encode('mock content'),
    encoding: 'utf-8',
    bom: false,
    encodingSource: 'default',
    size: 12,
    modified: 1,
  })),
}))

vi.mock('@/api/workspace', () => ({
  workspaceApi: {
    documentOpened: vi.fn(),
    documentChanged: vi.fn(),
    documentSaved: vi.fn(),
    documentClosed: vi.fn(),
  },
}))

// 阶段7：useEditorConfig 经 useSettings 中枢（registerApply / registerEditorsGetter），
// 配置变更热应用由 useSettings.triggerApply 驱动（不再监听 eventBus 外部接线）。
// 提供 configApi + workspaceKey（useSettings import 所需）；triggerApply 路径不实际调用 RPC。
vi.mock('@/api/config', () => ({
  configApi: { get: vi.fn(), set: vi.fn(), delete: vi.fn() },
  workspaceKey: () => 'mock-wskey',
}))
vi.mock('@/api/client', () => ({
  rpcClient: { onNotification: vi.fn(() => () => {}) },
}))

import * as monaco from 'monaco-editor'
import { fsApi } from '@/api/fs'
import { workspaceApi } from '@/api/workspace'
import { on } from '@/composables/useEventBus'
import {
  useEditorGroups,
  setGroupElement,
  splitEditor,
  closeGroup,
  focusGroup,
  focusNextGroup,
  focusPrevGroup,
  switchModelInGroup,
  MAX_GROUPS,
  _resetEditorGroupsForTest,
} from '../useEditorGroups'
import { modelManager } from '../useModelManager'
import { useSettings } from '../useSettings'

/** 构造只含必要字段的 pool entry（switchModelInGroup 的结构化 pool 参数） */
function fakePoolEntry(uri: string) {
  return {
    model: { uri: { toString: () => uri } },
    language: 'rust',
    encoding: 'utf-8',
  }
}

describe('useEditorGroups', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    createdEditors.length = 0
    _resetEditorGroupsForTest()
    modelManager.reset()
    _resetEditorGroupsForTest()
    vi.mocked(fsApi.readFile).mockResolvedValue({ content: 'file content', encoding: 'utf-8' })
    vi.mocked(workspaceApi.documentOpened).mockResolvedValue({ documentId: 'doc-1' })
    vi.mocked(workspaceApi.documentClosed).mockResolvedValue(undefined)
  })

  describe('初始状态', () => {
    it('单 group、焦点 0、比例 [1]', () => {
      const { groups, activeGroupId, splitRatios } = useEditorGroups()
      expect(groups.value.length).toBe(1)
      expect(groups.value[0].id).toBe(0)
      expect(activeGroupId.value).toBe(0)
      expect(splitRatios.value).toEqual([1])
    })
  })

  describe('splitEditor', () => {
    it('拆分焦点 group 的活跃文件到新 group 并聚焦', () => {
      const { groups, activeGroupId, splitRatios } = useEditorGroups()
      groups.value[0].activeFilePath = '/a.rs'

      splitEditor()

      expect(groups.value.length).toBe(2)
      expect(groups.value[1].activeFilePath).toBe('/a.rs')
      expect(activeGroupId.value).toBe(groups.value[1].id)
      expect(splitRatios.value).toEqual([0.5, 0.5])
    })

    it('无活跃文件时 no-op', () => {
      const { groups } = useEditorGroups()
      splitEditor()
      expect(groups.value.length).toBe(1)
    })

    it('上限 MAX_GROUPS=2，重复拆分不生效', () => {
      const { groups } = useEditorGroups()
      groups.value[0].activeFilePath = '/a.rs'

      splitEditor()
      expect(groups.value.length).toBe(2)

      splitEditor()
      expect(groups.value.length).toBe(MAX_GROUPS)
      expect(MAX_GROUPS).toBe(2)
    })
  })

  describe('closeGroup', () => {
    it('关闭焦点 group 后焦点回落到剩余 group 并广播', () => {
      const { groups, activeGroupId, splitRatios } = useEditorGroups()
      groups.value[0].activeFilePath = '/a.rs'
      const ed = makeMockEditor()
      groups.value[0].editor = ed as any

      splitEditor()
      const closedId = groups.value[1].id
      const ed2 = makeMockEditor()
      groups.value[1].editor = ed2 as any

      const events: any[] = []
      const unsub = on('active-file-changed', (p: any) => events.push(p))

      closeGroup(closedId)

      expect(groups.value.length).toBe(1)
      expect(ed2.dispose).toHaveBeenCalled()
      expect(activeGroupId.value).toBe(0)
      expect(splitRatios.value).toEqual([1])
      // 焦点回落经 focusGroup 广播 active-file-changed（groupId 0）
      expect(events.some(e => e.filePath === '/a.rs' && e.groupId === 0)).toBe(true)
      unsub()
    })

    it('仅剩一个 group 时 no-op', () => {
      const { groups } = useEditorGroups()
      closeGroup(0)
      expect(groups.value.length).toBe(1)
    })
  })

  describe('focusGroup / focusNextGroup / focusPrevGroup', () => {
    it('focusNextGroup/focusPrevGroup 在 group 间循环切换焦点', () => {
      const { groups, activeGroupId } = useEditorGroups()
      groups.value[0].activeFilePath = '/a.rs'
      splitEditor()
      expect(activeGroupId.value).toBe(1)

      focusNextGroup() // 1 → 0（循环）
      expect(activeGroupId.value).toBe(0)

      focusPrevGroup() // 0 → 1（循环）
      expect(activeGroupId.value).toBe(1)
    })

    it('focusGroup 广播 active-file-changed 携带 groupId', () => {
      const { groups } = useEditorGroups()
      groups.value[0].activeFilePath = '/a.rs'
      const pool = new Map([['/a.rs', fakePoolEntry('file:///a.rs') as any]])
      // 让 modelManager 单例 pool 也有该 entry（focusGroup 经 modelManager.modelPool 取 uri）
      switchModelInGroup(0, '/a.rs', pool)

      splitEditor() // 焦点 → group1
      const events: any[] = []
      const unsub = on('active-file-changed', (p: any) => events.push(p))

      focusGroup(0)
      expect(events[events.length - 1]).toMatchObject({ filePath: '/a.rs', groupId: 0 })
      unsub()
    })
  })

  describe('switchModelInGroup', () => {
    it('焦点 group 切换：setModel + 广播 active-file-changed（带 groupId）与语言模式', () => {
      const { groups } = useEditorGroups()
      const ed = makeMockEditor()
      groups.value[0].editor = ed as any

      const activeEvents: any[] = []
      const langEvents: any[] = []
      const unsub1 = on('active-file-changed', (p: any) => activeEvents.push(p))
      const unsub2 = on('language-mode-update', (p: any) => langEvents.push(p))

      const entry = fakePoolEntry('file:///a.rs')
      switchModelInGroup(0, '/a.rs', new Map([['/a.rs', entry as any]]))

      expect(ed.setModel).toHaveBeenCalledWith(entry.model)
      expect(groups.value[0].activeFilePath).toBe('/a.rs')
      expect(activeEvents[activeEvents.length - 1]).toEqual({
        filePath: '/a.rs',
        uri: 'file:///a.rs',
        groupId: 0,
      })
      expect(langEvents[langEvents.length - 1]).toEqual({ language: 'rust' })
      unsub1()
      unsub2()
    })

    it('非焦点 group 切换不广播 active-file-changed', () => {
      const { groups } = useEditorGroups()
      groups.value[0].activeFilePath = '/x.rs'
      splitEditor() // 焦点 → group1

      const events: any[] = []
      const unsub = on('active-file-changed', (p: any) => events.push(p))

      const entry = fakePoolEntry('file:///b.rs')
      switchModelInGroup(0, '/b.rs', new Map([['/b.rs', entry as any]]))

      expect(groups.value[0].activeFilePath).toBe('/b.rs')
      expect(events.length).toBe(0)
      unsub()
    })

    it('editor 未创建时仅记录 activeFilePath，setGroupElement 后可补 setModel', () => {
      const { groups } = useEditorGroups()
      const entry = fakePoolEntry('file:///a.rs')
      const pool = new Map([['/a.rs', entry as any]])

      switchModelInGroup(0, '/a.rs', pool)
      expect(groups.value[0].activeFilePath).toBe('/a.rs')
      expect(groups.value[0].editor).toBeNull()

      // EditorPane mount：setGroupElement 创建 editor 后再次切换即 setModel
      setGroupElement(0, document.createElement('div'))
      expect(monaco.editor.create).toHaveBeenCalled()
      switchModelInGroup(0, '/a.rs', pool)
      expect(groups.value[0].editor!.setModel).toHaveBeenCalledWith(entry.model)
    })
  })

  describe('setGroupElement', () => {
    it('创建 editor 并注册 Ctrl+S 命令；同一容器重复调用幂等', () => {
      // ★ 元素须挂到 document：setGroupElement 会检测旧容器是否已脱离文档
      //   （登出重登修复：app 卸载后旧 pane DOM detached，需销毁重建 editor，
      //   否则 model 挂到渲染进 detached DOM 的旧实例上，可见编辑区空白）。
      //   jsdom 的 createElement 元素永不 connected，不挂载会被判为需重建。
      const el = document.createElement('div')
      document.body.appendChild(el)
      setGroupElement(0, el)
      expect(monaco.editor.create).toHaveBeenCalledTimes(1)
      const ed = createdEditors[0]
      expect(ed.addCommand).toHaveBeenCalled()

      // 同一容器重复调用：幂等，不重建
      setGroupElement(0, el)
      expect(monaco.editor.create).toHaveBeenCalledTimes(1)
    })

    it('旧容器脱离文档（登出重登）时销毁旧 editor 并在新容器重建', () => {
      const el1 = document.createElement('div')
      document.body.appendChild(el1)
      setGroupElement(0, el1)
      expect(monaco.editor.create).toHaveBeenCalledTimes(1)
      const oldEditor = createdEditors[0]
      expect(oldEditor.dispose).not.toHaveBeenCalled()

      // 旧容器脱离文档（模拟 app 卸载后 pane remount 带新元素）
      el1.remove()
      const el2 = document.createElement('div')
      document.body.appendChild(el2)
      setGroupElement(0, el2)
      expect(oldEditor.dispose).toHaveBeenCalled()
      expect(monaco.editor.create).toHaveBeenCalledTimes(2)
    })

    it('焦点 group 光标移动广播 cursor-position-update（含 line/column/position/groupId）', () => {
      setGroupElement(0, document.createElement('div'))
      const ed = createdEditors[0]

      const events: any[] = []
      const unsub = on('cursor-position-update', (p: any) => events.push(p))

      ed._fireCursor({ lineNumber: 3, column: 5 })
      expect(events[events.length - 1]).toEqual({
        line: 3,
        column: 5,
        position: { line: 2, character: 4 },
        groupId: 0,
      })
      unsub()
    })

    it('非焦点 group 光标移动不广播', () => {
      const { groups } = useEditorGroups()
      groups.value[0].activeFilePath = '/a.rs'
      splitEditor() // 焦点 → group1
      setGroupElement(0, document.createElement('div'))
      const ed0 = createdEditors[0]

      const events: any[] = []
      const unsub = on('cursor-position-update', (p: any) => events.push(p))

      ed0._fireCursor({ lineNumber: 1, column: 1 })
      expect(events.length).toBe(0)
      unsub()
    })
  })

  describe('§6.3 配置变更热应用（阶段7 apply 内聚）', () => {
    it('配置变更后所有 group editor 收到 updateOptions（经 registerEditorsGetter + useSettings apply 注册表）', () => {
      const { groups } = useEditorGroups()
      groups.value[0].activeFilePath = '/a.rs'
      setGroupElement(0, document.createElement('div'))
      splitEditor()
      setGroupElement(1, document.createElement('div'))
      expect(createdEditors.length).toBe(2)

      // 未公开的设计文档 §4.2：不再经 eventBus 外部接线。useEditorGroups 模块级 registerEditorsGetter，
      // useEditorConfig 的 apply handler 在 triggerApply 时经该 getter 应用到所有 group editor。
      useSettings().triggerApply('editor', { fontSize: 18 })

      for (const ed of createdEditors) {
        expect(ed.updateOptions).toHaveBeenCalled()
      }
    })
  })

  describe('closeEditorTab 跨 group 保护（§5.2 评审修正）', () => {
    it('关闭被两个 group 引用的 tab：group 先切到剩余 tab，再 dispose model', async () => {
      const { groups } = useEditorGroups()
      const ed0 = makeMockEditor()
      groups.value[0].editor = ed0 as any

      await modelManager.openTab('editor:/a.rs', 'editor', { filePath: '/a.rs' })
      await modelManager.openTab('editor:/b.rs', 'editor', { filePath: '/b.rs' })
      // 此时焦点 group0 显示 /b.rs；拆分后 group1 也显示 /b.rs
      splitEditor()
      const ed1 = makeMockEditor()
      groups.value[1].editor = ed1 as any
      // group1 切到 /a.rs（两个 group 分别引用 a/b）
      switchModelInGroup(1, '/a.rs')
      expect(groups.value[1].activeFilePath).toBe('/a.rs')

      const modelA = modelManager.modelPool.get('/a.rs')!.model as any

      const closed = await modelManager.closeTab('editor:/a.rs')

      expect(closed).toBe(true)
      // group1 已切到剩余 tab /b.rs（dispose 前摘除引用）
      expect(groups.value[1].activeFilePath).toBe('/b.rs')
      expect(ed1.setModel).toHaveBeenLastCalledWith(modelManager.modelPool.get('/b.rs')!.model)
      // model 在无 group 引用后被 dispose
      expect(modelA.dispose).toHaveBeenCalled()
      expect(modelManager.modelPool.has('/a.rs')).toBe(false)
    })

    it('关闭唯一 tab：引用 group 置空（setModel(null) + activeFilePath=null）', async () => {
      const { groups } = useEditorGroups()
      const ed0 = makeMockEditor()
      groups.value[0].editor = ed0 as any

      await modelManager.openTab('editor:/a.rs', 'editor', { filePath: '/a.rs' })
      expect(groups.value[0].activeFilePath).toBe('/a.rs')

      await modelManager.closeTab('editor:/a.rs')

      expect(groups.value[0].activeFilePath).toBeNull()
      expect(ed0.setModel).toHaveBeenLastCalledWith(null)
      expect(modelManager.modelPool.has('/a.rs')).toBe(false)
    })
  })
})
