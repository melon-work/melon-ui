import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'

// 收集 addCommand 注册的回调，用于测试 Ctrl+S 触发
// 使用 vi.hoisted 确保 vi.mock 工厂能引用这些变量（vi.mock 会被 hoist 到文件顶部）
const { registeredCommands, createdEditors, saveActiveMock, saveEditorFileMock, switchModelMock, onEditorContentChangedMock } = vi.hoisted(() => ({
  registeredCommands: [] as Array<{ keybinding: number; handler: () => void }>,
  createdEditors: [] as any[],
  saveActiveMock: vi.fn(),
  saveEditorFileMock: vi.fn(),
  switchModelMock: vi.fn(),
  onEditorContentChangedMock: vi.fn(),
}))

function makeHoistedMockEditor() {
  let model: any = null
  const contentCallbacks: Array<() => void> = []
  const ed = {
    setModel: vi.fn((m: any) => { model = m }),
    getModel: vi.fn(() => model),
    onDidChangeModelContent: vi.fn((fn: () => void) => {
      contentCallbacks.push(fn)
      return { dispose: vi.fn() }
    }),
    onDidChangeCursorPosition: vi.fn(() => ({ dispose: vi.fn() })),
    getPosition: vi.fn(() => null),
    setPosition: vi.fn(),
    revealLineInCenter: vi.fn(),
    addCommand: vi.fn((keybinding: number, handler: () => void) => {
      registeredCommands.push({ keybinding, handler })
      return { dispose: vi.fn() }
    }),
    updateOptions: vi.fn(),
    executeEdits: vi.fn(),
    trigger: vi.fn(),
    dispose: vi.fn(),
    focus: vi.fn(),
    _fireContentChange() {
      contentCallbacks.forEach(fn => fn())
    },
  }
  return ed
}

vi.mock('monaco-editor', () => {
  const KeyMod = { CtrlCmd: 2048, Shift: 1024, Alt: 512, WinCtrl: 256 }
  const KeyCode = { KeyS: 49, Enter: 3 }
  return {
    editor: {
      create: vi.fn((_container: HTMLElement, _options?: any) => {
        const ed = makeHoistedMockEditor()
        createdEditors.push(ed)
        return ed
      }),
      createModel: vi.fn(),
      getModel: vi.fn(() => null),
      setModelLanguage: vi.fn(),
    },
    KeyMod,
    KeyCode,
    Uri: {
      file: (path: string) => ({ toString: () => path, path }),
    },
    Range: class {},
  }
})

// modelManager mock — saveActive/switchModel 可控；useEditorGroups 经其访问 modelPool 等
vi.mock('@/composables/useModelManager', () => ({
  modelManager: {
    modelPool: new Map(),
    setModelSwitching: vi.fn(),
    switchModel: switchModelMock,
    onEditorContentChanged: onEditorContentChangedMock,
    saveActive: saveActiveMock,
    saveEditorFile: saveEditorFileMock,
  },
  emitActiveFileStatus: vi.fn(),
}))

// useEditorConfig 依赖（模块级 rpcClient.onNotification 订阅 config/changed）
vi.mock('@/api/config', () => ({
  configApi: { get: vi.fn(), set: vi.fn() },
}))
vi.mock('@/api/client', () => ({
  rpcClient: { onNotification: vi.fn(() => () => {}) },
}))

import * as monaco from 'monaco-editor'
import EditorView from '../EditorView.vue'
import SplitterHandle from '@/components/SplitterHandle.vue'
import { useEditorGroups, splitEditor, _resetEditorGroupsForTest } from '@/composables/useEditorGroups'

describe('EditorView.vue（分屏容器）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    registeredCommands.length = 0
    createdEditors.length = 0
    saveActiveMock.mockReset()
    saveEditorFileMock.mockReset()
    switchModelMock.mockReset()
    onEditorContentChangedMock.mockReset()
    _resetEditorGroupsForTest()
  })

  it('mounts and creates Monaco editor for group 0', async () => {
    mount(EditorView, {
      props: { data: { filePath: '/test.rs', language: 'rust' } },
    })
    await flushPromises()

    expect(monaco.editor.create).toHaveBeenCalledTimes(1)
    expect(createdEditors.length).toBe(1)
  })

  it('registers Ctrl+S command on mount', async () => {
    mount(EditorView, {
      props: { data: { filePath: '/test.rs', language: 'rust' } },
    })
    await flushPromises()

    // 至少注册了一个命令（Ctrl+S）
    expect(registeredCommands.length).toBeGreaterThanOrEqual(1)
  })

  it('Ctrl+S handler calls modelManager.saveEditorFile() for focused group active file', async () => {
    saveEditorFileMock.mockResolvedValue(true)
    mount(EditorView, {
      props: { data: { filePath: '/test.rs', language: 'rust' } },
    })
    await flushPromises()

    // 设置焦点 group 的活跃文件
    useEditorGroups().groups.value[0].activeFilePath = '/test.rs'

    const saveCommand = registeredCommands[0]
    expect(saveCommand).toBeDefined()
    await saveCommand.handler()

    expect(saveEditorFileMock).toHaveBeenCalledWith('/test.rs')
  })

  it('Ctrl+S handler catches async errors from saveEditorFile (regression: 静默吞错 bug)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    saveEditorFileMock.mockRejectedValue(new Error('writeFile failed'))

    mount(EditorView, {
      props: { data: { filePath: '/test.rs', language: 'rust' } },
    })
    await flushPromises()

    // 设置焦点 group 的活跃文件
    useEditorGroups().groups.value[0].activeFilePath = '/test.rs'

    const saveCommand = registeredCommands[0]
    await saveCommand.handler()
    await flushPromises()

    expect(saveEditorFileMock).toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith(
      '[EditorGroup] Ctrl+S save failed:',
      expect.any(Error),
    )
    errorSpy.mockRestore()
  })

  it('Ctrl+S handler logs debug when saveEditorFile returns false (no save)', async () => {
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {})
    saveEditorFileMock.mockResolvedValue(false)

    mount(EditorView, {
      props: { data: { filePath: '/test.rs', language: 'rust' } },
    })
    await flushPromises()

    // 设置焦点 group 的活跃文件
    useEditorGroups().groups.value[0].activeFilePath = '/test.rs'

    const saveCommand = registeredCommands[0]
    await saveCommand.handler()
    await flushPromises()

    expect(saveEditorFileMock).toHaveBeenCalled()
    expect(debugSpy).toHaveBeenCalledWith(
      expect.stringContaining('saveEditorFile returned false'),
    )
    debugSpy.mockRestore()
  })

  it('calls switchModel when filePath is provided on mount', async () => {
    mount(EditorView, {
      props: { data: { filePath: '/test.rs', language: 'rust' } },
    })
    await flushPromises()

    expect(switchModelMock).toHaveBeenCalledWith('/test.rs')
  })

  it('does not call switchModel when filePath is missing', async () => {
    mount(EditorView, {
      props: { data: null },
    })
    await flushPromises()

    expect(switchModelMock).not.toHaveBeenCalled()
  })

  it('switches model when props.data.filePath changes', async () => {
    const wrapper = mount(EditorView, {
      props: { data: { filePath: '/a.rs', language: 'rust' } },
    })
    await flushPromises()

    switchModelMock.mockClear()
    await wrapper.setProps({ data: { filePath: '/b.rs', language: 'rust' } })
    await nextTick()

    expect(switchModelMock).toHaveBeenCalledWith('/b.rs')
  })

  it('reveals target line when lineNumber is provided (搜索结果跳转)', async () => {
    const wrapper = mount(EditorView, {
      props: { data: { filePath: '/a.rs', language: 'rust' } },
    })
    await flushPromises()

    await wrapper.setProps({ data: { filePath: '/a.rs', language: 'rust', lineNumber: 42 } })
    await nextTick()

    const ed = createdEditors[0]
    expect(ed.revealLineInCenter).toHaveBeenCalledWith(42)
    expect(ed.setPosition).toHaveBeenCalledWith({ lineNumber: 42, column: 1 })
  })

  it('positions at provided column when column is provided (D5: column 透传)', async () => {
    const wrapper = mount(EditorView, {
      props: { data: { filePath: '/a.rs', language: 'rust' } },
    })
    await flushPromises()

    await wrapper.setProps({ data: { filePath: '/a.rs', language: 'rust', lineNumber: 12, column: 34 } })
    await nextTick()

    const ed = createdEditors[0]
    expect(ed.revealLineInCenter).toHaveBeenCalledWith(12)
    expect(ed.setPosition).toHaveBeenCalledWith({ lineNumber: 12, column: 34 })
    expect(ed.focus).toHaveBeenCalled()
  })

  it('triggers onEditorContentChanged with group activeFilePath on model content change', async () => {
    mount(EditorView, {
      props: { data: { filePath: '/test.rs', language: 'rust' } },
    })
    await flushPromises()

    // switchModel 被 mock（不维护 group 状态），手动设置焦点 group 活跃文件
    useEditorGroups().groups.value[0].activeFilePath = '/test.rs'

    createdEditors[0]._fireContentChange()
    expect(onEditorContentChangedMock).toHaveBeenCalledWith('/test.rs')
  })

  it('renders SplitterHandle and second pane after splitEditor', async () => {
    const wrapper = mount(EditorView, {
      props: { data: { filePath: '/test.rs', language: 'rust' } },
    })
    await flushPromises()

    expect(wrapper.findComponent(SplitterHandle).exists()).toBe(false)

    // 拆分：焦点 group 需有活跃文件
    useEditorGroups().groups.value[0].activeFilePath = '/test.rs'
    splitEditor()
    await nextTick()
    await flushPromises()

    expect(wrapper.findComponent(SplitterHandle).exists()).toBe(true)
    // 第二个 pane mount 后创建第二个 editor：业务结果断言 groups[1].editor 非空。
    // （既有隔离缺陷：mock 环境下 split 触发的连锁渲染会让 create 调用计数被
    // 前序用例的残余 wrapper 污染——基线即失败 12 次——改断言业务状态而非调用次数）
    const g1 = useEditorGroups().groups.value.find(g => g.id === 1)
    expect(g1?.editor).toBeTruthy()
    expect(createdEditors.length).toBeGreaterThanOrEqual(2)
  })
})
