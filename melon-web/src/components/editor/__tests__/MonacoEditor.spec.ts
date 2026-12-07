import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import MonacoEditor from '@/components/editor/MonacoEditor.vue'

// ── 假 editor / 假 model ──
// vi.mock 的工厂会被提升到 import 之前，工厂里引用的状态必须来自 vi.hoisted。
// 各用例按需改写 fake 上的字段（行顶偏移表、scrollTop、光标、可视范围…），
// 组件暴露的方法最终都落到这同一个实例上。
/** 假 model（只实现组件会用到的两个方法） */
type FakeModel = {
  getLineCount: () => number
  getLineFirstNonWhitespaceColumn: (line: number) => number
}

/** 假 editor 的可变状态：调用记录 + 可按用例配置的返回值 */
type FakeState = {
  // create 收到的 options
  createdOptions: Record<string, any> | null
  // 各调用记录
  updateOptionsCalls: Record<string, any>[]
  setScrollTopCalls: number[]
  setPositionCalls: Array<{ lineNumber: number; column: number }>
  restoreViewStateCalls: unknown[]
  topForLineNumberCalls: number[]
  contentChangeListeners: Array<() => void>
  // 可按用例配置的返回值
  model: FakeModel | null
  // index = lineNumber - 1
  lineTops: number[]
  scrollTop: number
  // 可滚动高度与视口高度（决定最大滚动位置）
  scrollHeight: number
  layoutHeight: number
  lineHeight: number
  position: { lineNumber: number; column: number } | null
  visibleRanges: Array<{ startLineNumber: number; endLineNumber: number }>
  savedViewState: unknown
  value: string
}

const fake = vi.hoisted(() => {
  const state: FakeState = {
    // create 收到的 options
    createdOptions: null,
    // 各调用记录
    updateOptionsCalls: [],
    setScrollTopCalls: [],
    setPositionCalls: [],
    restoreViewStateCalls: [],
    topForLineNumberCalls: [],
    contentChangeListeners: [],
    // 可按用例配置的返回值
    model: null,
    // index = lineNumber - 1
    lineTops: [],
    scrollTop: 0,
    scrollHeight: 1000,
    layoutHeight: 500,
    lineHeight: 20,
    position: null,
    visibleRanges: [],
    savedViewState: null,
    value: '',
  }
  const editor = {
    getModel: () => state.model,
    getValue: () => state.value,
    setValue: (v: string) => {
      state.value = v
    },
    onDidChangeModelContent: (fn: () => void) => {
      state.contentChangeListeners.push(fn)
      return { dispose: () => {} }
    },
    addCommand: () => '',
    updateOptions: (opts: Record<string, any>) => {
      state.updateOptionsCalls.push(opts)
    },
    getScrollTop: () => state.scrollTop,
    setScrollTop: (top: number) => {
      state.setScrollTopCalls.push(top)
    },
    getTopForLineNumber: (line: number) => {
      state.topForLineNumberCalls.push(line)
      return state.lineTops[line - 1]
    },
    getScrollHeight: () => state.scrollHeight,
    getLayoutInfo: () => ({ height: state.layoutHeight }),
    getOption: (id: number) => {
      if (id === 67) return state.lineHeight
      throw new Error(`unexpected editor option: ${id}`)
    },
    getPosition: () => state.position,
    setPosition: (pos: { lineNumber: number; column: number }) => {
      state.setPositionCalls.push(pos)
    },
    getVisibleRanges: () => state.visibleRanges,
    revealLineInCenter: vi.fn(),
    saveViewState: () => state.savedViewState,
    restoreViewState: (s: unknown) => {
      state.restoreViewStateCalls.push(s)
    },
    trigger: () => {},
    executeEdits: () => false,
    dispose: () => {},
  }
  return { state, editor, getEditorOptions: vi.fn(() => ({ wordWrap: 'off', fontSize: 14 })) }
})

vi.mock('monaco-editor', () => ({
  editor: {
    create: (_container: HTMLElement, options?: Record<string, any>) => {
      fake.state.createdOptions = options ?? null
      return fake.editor
    },
    setModelLanguage: () => {},
    EditorOption: { lineHeight: 67 },
  },
  KeyMod: { CtrlCmd: 2048, Shift: 1024, Alt: 512, WinCtrl: 256 },
  KeyCode: { KeyS: 49, Enter: 3 },
  Range: class {},
}))

// monaco-setup 引了一堆 monaco 内部子路径（basic-languages 等），只留 getEditorOptions 桩。
// 组件里另一条 `monaco-editor/min/vs/editor/editor.main.css` 无法在这里 mock：vitest.config 的
// 'monaco-editor' 前缀别名会把它改写成不存在的路径，而失败发生在 import-analysis 阶段、早于 vi.mock，
// 故由 vitest.config 里的精确别名指向真实文件兜底。
vi.mock('@/utils/monaco-setup', () => ({
  getEditorOptions: fake.getEditorOptions,
}))

/** 统一 5 行、行高 20 的模型：行顶偏移 0/20/40/60/80 */
function useDefaultModel() {
  fake.state.model = {
    getLineCount: () => 5,
    getLineFirstNonWhitespaceColumn: () => 1,
  }
  fake.state.lineTops = [0, 20, 40, 60, 80]
  fake.state.lineHeight = 20
}

/** 组件在 onMounted 里等 nextTick 才创建 editor，挂载后需 flush 微任务 */
async function mountEditor(props: Record<string, unknown> = {}) {
  const wrapper = mount(MonacoEditor, {
    props: { modelValue: '', ...props },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  const s = fake.state
  s.createdOptions = null
  s.updateOptionsCalls = []
  s.setScrollTopCalls = []
  s.setPositionCalls = []
  s.restoreViewStateCalls = []
  s.topForLineNumberCalls = []
  s.contentChangeListeners = []
  s.model = null
  s.lineTops = []
  s.scrollTop = 0
  s.scrollHeight = 1000
  s.layoutHeight = 500
  s.lineHeight = 20
  s.position = null
  s.visibleRanges = []
  s.savedViewState = null
  s.value = ''
  fake.editor.revealLineInCenter.mockClear()
  fake.getEditorOptions.mockClear()
})

// ── 创建 options ──
describe('create options', () => {
  it('未传 wordWrap 时沿用 getEditorOptions() 的默认值', async () => {
    await mountEditor()
    // 值必须取自 getEditorOptions() 桩（桩被调用过），而非组件内硬编码或真实实现
    expect(fake.getEditorOptions).toHaveBeenCalledTimes(1)
    expect(fake.state.createdOptions?.wordWrap).toBe('off')
    expect(fake.state.createdOptions?.fontSize).toBe(14)
    expect(fake.state.createdOptions?.value).toBe('')
    expect(fake.state.createdOptions?.language).toBe('rust')
  })

  it('传了 wordWrap 时以 prop 为准', async () => {
    await mountEditor({ wordWrap: 'on', language: 'markdown', modelValue: '# hi' })
    expect(fake.state.createdOptions?.wordWrap).toBe('on')
    expect(fake.state.createdOptions?.language).toBe('markdown')
    expect(fake.state.createdOptions?.value).toBe('# hi')
  })

  it('options prop 的字段被合并进 create options 并覆盖 getEditorOptions() 同名字段', async () => {
    await mountEditor({
      options: { padding: { top: 40 }, fontSize: 18, wordWrap: 'wordWrapColumn' },
    })
    expect(fake.state.createdOptions?.padding).toEqual({ top: 40 })
    expect(fake.state.createdOptions?.fontSize).toBe(18)
    expect(fake.state.createdOptions?.wordWrap).toBe('wordWrapColumn')
  })

  it('wordWrap prop 优先于 options prop 里的 wordWrap', async () => {
    await mountEditor({ wordWrap: 'bounded', options: { wordWrap: 'off' } })
    expect(fake.state.createdOptions?.wordWrap).toBe('bounded')
  })

  it('options prop 变化不会触发任何编辑器调用（仅创建时生效）', async () => {
    const wrapper = await mountEditor({ options: { padding: { top: 40 } } })
    await wrapper.setProps({ options: { padding: { top: 80 }, wordWrap: 'on' } })
    expect(fake.state.updateOptionsCalls).toEqual([])
    expect(fake.state.createdOptions?.padding).toEqual({ top: 40 })
  })
})

// ── wordWrap 热切换 ──
describe('wordWrap watch', () => {
  it('改 wordWrap prop 调用 updateOptions({ wordWrap })', async () => {
    const wrapper = await mountEditor()
    await wrapper.setProps({ wordWrap: 'on' })
    expect(fake.state.updateOptionsCalls).toEqual([{ wordWrap: 'on' }])
    await wrapper.setProps({ wordWrap: 'bounded' })
    expect(fake.state.updateOptionsCalls).toEqual([{ wordWrap: 'on' }, { wordWrap: 'bounded' }])
  })

  it('挂载时已传 wordWrap 不额外调用 updateOptions（已随 create 生效）', async () => {
    await mountEditor({ wordWrap: 'on' })
    expect(fake.state.updateOptionsCalls).toEqual([])
  })

  it('改回 undefined 不调用 updateOptions', async () => {
    const wrapper = await mountEditor({ wordWrap: 'on' })
    await wrapper.setProps({ wordWrap: 'bounded' })
    await wrapper.setProps({ wordWrap: undefined })
    expect(fake.state.updateOptionsCalls).toEqual([{ wordWrap: 'bounded' }])
  })
})

// ── getTopLine ──
describe('getTopLine', () => {
  it('scrollTop 为 0 时返回 1', async () => {
    useDefaultModel()
    const wrapper = await mountEditor()
    fake.state.scrollTop = 0
    expect(wrapper.vm.getTopLine()).toBe(1)
    expect(fake.state.topForLineNumberCalls).toEqual([])
  })

  it('整数部分是顶部那一行，小数部分是该行被滚过的比例', async () => {
    useDefaultModel()
    const wrapper = await mountEditor()
    fake.state.scrollTop = 45
    expect(wrapper.vm.getTopLine()).toBe(3.25)
    fake.state.scrollTop = 20
    fake.state.topForLineNumberCalls = []
    expect(wrapper.vm.getTopLine()).toBe(2)
    fake.state.scrollTop = 79
    expect(wrapper.vm.getTopLine()).toBeCloseTo(4.95, 10)
  })

  it('越过末行行顶时停在末行', async () => {
    useDefaultModel()
    const wrapper = await mountEditor()
    fake.state.scrollTop = 95
    expect(wrapper.vm.getTopLine()).toBe(5.75)
  })

  it('换行长行（占多个行高）时小数部分被 clamp 到 [0, 1)，整数行不变', async () => {
    // 第 2 行占 3 个行高：scrollTop 远超一个行高
    fake.state.model = {
      getLineCount: () => 3,
      getLineFirstNonWhitespaceColumn: () => 1,
    }
    fake.state.lineTops = [0, 20, 80]
    const wrapper = await mountEditor()
    fake.state.scrollTop = 70
    const top = wrapper.vm.getTopLine()
    expect(top).not.toBeNull()
    // 整数部分仍是 2，小数部分接近 1 但严格小于 1
    expect(top!).toBeGreaterThan(2.9)
    expect(top!).toBeLessThan(3)
  })

  it('用二分而非逐行扫描定位顶部行', async () => {
    const lineCount = 1000
    fake.state.model = {
      getLineCount: () => lineCount,
      getLineFirstNonWhitespaceColumn: () => 1,
    }
    fake.state.lineTops = Array.from({ length: lineCount }, (_, i) => i * 20)
    const wrapper = await mountEditor()
    fake.state.scrollTop = 40 * 20 + 7
    expect(wrapper.vm.getTopLine()).toBeCloseTo(41.35, 10)
    expect(fake.state.topForLineNumberCalls.length).toBeLessThan(20)
  })

  it('无 model 时返回 null', async () => {
    const wrapper = await mountEditor()
    expect(wrapper.vm.getTopLine()).toBeNull()
  })

  it('组件卸载后返回 null', async () => {
    useDefaultModel()
    const wrapper = await mountEditor()
    fake.state.scrollTop = 45
    const vm = wrapper.vm
    wrapper.unmount()
    expect(vm.getTopLine()).toBeNull()
  })
})

// ── revealLineAtTop ──
describe('revealLineAtTop', () => {
  it('以该行行顶偏移调用 setScrollTop', async () => {
    useDefaultModel()
    const wrapper = await mountEditor()
    fake.state.scrollTop = 60
    wrapper.vm.revealLineAtTop(2)
    expect(fake.state.setScrollTopCalls).toEqual([20])
  })

  it('光标在可视范围内时不动光标', async () => {
    useDefaultModel()
    const wrapper = await mountEditor()
    fake.state.position = { lineNumber: 3, column: 1 }
    fake.state.visibleRanges = [{ startLineNumber: 2, endLineNumber: 6 }]
    wrapper.vm.revealLineAtTop(2)
    expect(fake.state.setPositionCalls).toEqual([])
  })

  it('光标不在可视范围内时落到该行首个非空白列', async () => {
    useDefaultModel()
    fake.state.model!.getLineFirstNonWhitespaceColumn = (line) => (line === 2 ? 5 : 1)
    const wrapper = await mountEditor()
    // 光标在可视范围下方之外
    fake.state.position = { lineNumber: 5, column: 9 }
    fake.state.visibleRanges = [{ startLineNumber: 2, endLineNumber: 4 }]
    wrapper.vm.revealLineAtTop(2)
    // 光标在可视范围上方之外
    fake.state.position = { lineNumber: 1, column: 9 }
    fake.state.visibleRanges = [{ startLineNumber: 3, endLineNumber: 5 }]
    wrapper.vm.revealLineAtTop(2)
    expect(fake.state.setPositionCalls).toEqual([
      { lineNumber: 2, column: 5 },
      { lineNumber: 2, column: 5 },
    ])
  })

  it('目标行是空行（首非空白列为 0）时光标落到列 1', async () => {
    useDefaultModel()
    fake.state.model!.getLineFirstNonWhitespaceColumn = () => 0
    const wrapper = await mountEditor()
    fake.state.position = { lineNumber: 4, column: 9 }
    fake.state.visibleRanges = [{ startLineNumber: 2, endLineNumber: 3 }]
    wrapper.vm.revealLineAtTop(2)
    expect(fake.state.setPositionCalls).toEqual([{ lineNumber: 2, column: 1 }])
  })

  it('越界行号被 clamp 到 [1, lineCount]', async () => {
    useDefaultModel()
    const wrapper = await mountEditor()
    wrapper.vm.revealLineAtTop(0)
    wrapper.vm.revealLineAtTop(999)
    wrapper.vm.revealLineAtTop(-3)
    expect(fake.state.setScrollTopCalls).toEqual([0, 80, 0])
  })

  it('第 1 行贴顶即滚回 0（不按行顶偏移，否则会连顶部留白一起滚掉）', async () => {
    useDefaultModel()
    // 带顶部留白的编辑器：行顶偏移从 40 起
    fake.state.lineTops = [40, 60, 80, 100, 120]
    const wrapper = await mountEditor()
    wrapper.vm.revealLineAtTop(1)
    wrapper.vm.revealLineAtTop(2)
    expect(fake.state.setScrollTopCalls).toEqual([0, 60])
  })

  it('超出当前可滚动范围时钳制到最大滚动位置', async () => {
    useDefaultModel()
    const wrapper = await mountEditor()
    // 内容不满一屏：无处可滚
    fake.state.scrollHeight = 300
    fake.state.layoutHeight = 500
    wrapper.vm.revealLineAtTop(5)
    // 可滚 70px：行 4（偏移 60）照常，行 5（偏移 80）被钳到 70
    fake.state.scrollHeight = 570
    wrapper.vm.revealLineAtTop(4)
    wrapper.vm.revealLineAtTop(5)
    expect(fake.state.setScrollTopCalls).toEqual([0, 60, 70])
  })

  it('非整数行号（分数行号回传）向下取整', async () => {
    useDefaultModel()
    const wrapper = await mountEditor()
    fake.state.position = { lineNumber: 1, column: 1 }
    fake.state.visibleRanges = [{ startLineNumber: 3, endLineNumber: 5 }]
    wrapper.vm.revealLineAtTop(3.72)
    expect(fake.state.setScrollTopCalls).toEqual([40])
    expect(fake.state.setPositionCalls).toEqual([{ lineNumber: 3, column: 1 }])
  })

  it('NaN 不调用任何编辑器方法', async () => {
    useDefaultModel()
    const wrapper = await mountEditor()
    wrapper.vm.revealLineAtTop(NaN)
    expect(fake.state.setScrollTopCalls).toEqual([])
    expect(fake.state.setPositionCalls).toEqual([])
  })

  it('无光标或无可视范围时不动光标', async () => {
    useDefaultModel()
    const wrapper = await mountEditor()
    wrapper.vm.revealLineAtTop(2)
    fake.state.position = { lineNumber: 4, column: 1 }
    wrapper.vm.revealLineAtTop(2)
    expect(fake.state.setScrollTopCalls).toEqual([20, 20])
    expect(fake.state.setPositionCalls).toEqual([])
  })

  it('无 model 时不调用任何编辑器方法', async () => {
    const wrapper = await mountEditor()
    wrapper.vm.revealLineAtTop(2)
    expect(fake.state.setScrollTopCalls).toEqual([])
    expect(fake.state.setPositionCalls).toEqual([])
  })

  it('组件卸载后无操作', async () => {
    useDefaultModel()
    const wrapper = await mountEditor()
    const vm = wrapper.vm
    wrapper.unmount()
    vm.revealLineAtTop(2)
    expect(fake.state.setScrollTopCalls).toEqual([])
  })
})

// ── 视图状态 ──
describe('view state', () => {
  /** 结构满足 ICodeEditorViewState 的最小对象 */
  const makeViewState = () => ({
    cursorState: [],
    viewState: {
      scrollLeft: 0,
      firstPosition: { lineNumber: 1, column: 1 },
      firstPositionDeltaTop: 0,
    },
    contributionsState: {},
  })

  it('getViewState 透传 editor.saveViewState()', async () => {
    const wrapper = await mountEditor()
    const saved = makeViewState()
    fake.state.savedViewState = saved
    expect(wrapper.vm.getViewState()).toBe(saved)
  })

  it('restoreViewState 透传到 editor.restoreViewState()', async () => {
    const wrapper = await mountEditor()
    const saved = makeViewState()
    wrapper.vm.restoreViewState(saved)
    expect(fake.state.restoreViewStateCalls).toEqual([saved])
  })

  it('restoreViewState(null) 不调用 editor', async () => {
    const wrapper = await mountEditor()
    wrapper.vm.restoreViewState(null)
    expect(fake.state.restoreViewStateCalls).toEqual([])
  })

  it('saveViewState 返回 null 时 getViewState 返回 null', async () => {
    const wrapper = await mountEditor()
    expect(wrapper.vm.getViewState()).toBeNull()
  })

  it('组件卸载后返回 null / 无操作', async () => {
    const wrapper = await mountEditor()
    const vm = wrapper.vm
    wrapper.unmount()
    fake.state.savedViewState = { any: true }
    expect(vm.getViewState()).toBeNull()
    vm.restoreViewState({ any: true } as any)
    expect(fake.state.restoreViewStateCalls).toEqual([])
  })
})

// ── 实例创建前后的时序 ──
// 组件在 onMounted 里等 nextTick 才调用 monaco.editor.create，这期间父组件拿到的 ref 已非空
describe('实例创建时序', () => {
  it('Monaco 实例尚未创建时四个方法都安全返回，不触达编辑器', async () => {
    const wrapper = mount(MonacoEditor, { props: { modelValue: '' } })
    expect(fake.state.createdOptions).toBeNull()

    expect(wrapper.vm.getTopLine()).toBeNull()
    expect(wrapper.vm.getViewState()).toBeNull()
    expect(() => wrapper.vm.revealLineAtTop(3)).not.toThrow()
    expect(() => wrapper.vm.restoreViewState({ any: true } as any)).not.toThrow()
    expect(fake.state.setScrollTopCalls).toEqual([])
    expect(fake.state.setPositionCalls).toEqual([])
    expect(fake.state.restoreViewStateCalls).toEqual([])

    // 让挂起的 nextTick 回调在本用例内落定，避免泄漏到后续用例
    await flushPromises()
    expect(fake.state.createdOptions).not.toBeNull()
  })

  it('实例创建并注册完快捷键后 emit ready 恰好一次，创建前为 0', async () => {
    const wrapper = mount(MonacoEditor, { props: { modelValue: '' } })
    expect(wrapper.emitted('ready') ?? []).toHaveLength(0)
    await flushPromises()
    expect(wrapper.emitted('ready')).toHaveLength(1)
  })
})

// ── 既有行为不回归 ──
describe('既有行为', () => {
  it('revealLine 仍调用 revealLineInCenter', async () => {
    const wrapper = await mountEditor()
    wrapper.vm.revealLine(42)
    expect(fake.editor.revealLineInCenter).toHaveBeenCalledWith(42)
  })

  it('内容变化仍 emit update:modelValue', async () => {
    const wrapper = await mountEditor()
    fake.state.value = 'changed'
    fake.state.contentChangeListeners.forEach((fn) => fn())
    expect(wrapper.emitted('update:modelValue')).toEqual([['changed']])
  })
})
