import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import type { VueWrapper } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  readFileMock: vi.fn(),
  writeFileMock: vi.fn(),
  pushNotificationMock: vi.fn(),
  setTabModifiedMock: vi.fn(),
  // 每个挂载过的 MonacoEditor 桩实例暴露的方法（按挂载顺序）
  monacoInstances: [] as Array<Record<string, ReturnType<typeof vi.fn>>>,
  panelActionCallbacks: [] as Array<(payload: any) => void>,
  // 由下方 mock 工厂赋值（vi.hoisted 里不能 import vue）
  tabDataMap: null as any,
  editorConfig: null as any,
}))

vi.mock('@/api/fs', () => ({
  fsApi: {
    readFile: h.readFileMock,
    writeFile: h.writeFileMock,
  },
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: h.pushNotificationMock,
}))

vi.mock('@/components/editor/MonacoEditor.vue', () => ({
  default: {
    name: 'MonacoEditor',
    props: ['modelValue', 'language', 'onSave', 'wordWrap', 'options'],
    emits: ['update:modelValue', 'ready'],
    template: '<div class="monaco-editor-stub" data-testid="monaco-editor">{{ modelValue }}</div>',
    setup() {
      const api = {
        revealLine: vi.fn(),
        revealLineAtTop: vi.fn(),
        getViewState: vi.fn(() => null),
        getTopLine: vi.fn(() => 1),
        restoreViewState: vi.fn(),
      }
      h.monacoInstances.push(api)
      return api
    },
  },
}))

vi.mock('@/composables/useModelManager', async () => {
  const { shallowRef } = await import('vue')
  h.tabDataMap = shallowRef(new Map<string, any>())
  return {
    modelManager: {
      setTabModified: h.setTabModifiedMock,
      tabDataMap: h.tabDataMap,
    },
  }
})

vi.mock('@/composables/useEditorConfig', async () => {
  const { ref } = await import('vue')
  h.editorConfig = ref({ wordWrap: 'off' })
  return {
    useEditorConfig: () => ({ editorConfig: h.editorConfig }),
  }
})

vi.mock('@/composables/useEventBus', () => ({
  onPanelAction: (cb: (payload: any) => void) => {
    h.panelActionCallbacks.push(cb)
    return () => {
      const idx = h.panelActionCallbacks.indexOf(cb)
      if (idx >= 0) h.panelActionCallbacks.splice(idx, 1)
    }
  },
}))

import MarkdownPreview from '../MarkdownPreview.vue'

const DEFAULT_CONTENT = '# Hello\n\n## Section A\n\nContent A\n\n## Section B\n\nContent B'

type Tab = { tabId: string; filePath: string; title: string; lineNumber?: number }

// 标签页数据对象。真实运行中 modelManager 的 tabDataMap 里存的就是传给视图的同一个对象
// （标签页状态挂在这个对象上），所以每个用例都用新对象、并以同一引用登记到 mock 的表里；
// 再次激活同一标签页须传回同一个对象，modelManager 重新 open / 重命名则是它的浅拷贝。
let TAB_A: Tab
let TAB_B: Tab
// 位置同步用例：恰好三个顶层块（源码行 1 / 3 / 5）
let TAB_P: Tab

const FILES: Record<string, string> = {
  '/a.md': DEFAULT_CONTENT,
  '/b.md': '# B\n\ncontent of b',
  '/pos.md': '# Title\n\n## Section A\n\n## Section B\n',
}

const lastEditor = () => h.monacoInstances[h.monacoInstances.length - 1]
const editorStub = (wrapper: VueWrapper<any>) => wrapper.findComponent({ name: 'MonacoEditor' })
const isShown = (wrapper: VueWrapper<any>, selector: string) =>
  (wrapper.find(selector).element as HTMLElement).style.display !== 'none'

/** jsdom 没有布局：按需给元素钉一个矩形（只用到 top/height） */
function pinRect(el: Element, top: number, height = 0) {
  el.getBoundingClientRect = () =>
    ({ top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top }) as DOMRect
}

/** jsdom 没有布局，clientHeight 恒为 0（组件据此判断容器是否可见）：让容器「有布局」，滚动位置才会被记录 */
function pinVisibleHeight(el: Element, height = 400) {
  Object.defineProperty(el, 'clientHeight', { value: height, configurable: true })
}

describe('MarkdownPreview', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    h.monacoInstances.length = 0
    h.panelActionCallbacks.length = 0
    TAB_A = { tabId: 'markdown-preview:/a.md', filePath: '/a.md', title: 'a.md' }
    TAB_B = { tabId: 'markdown-preview:/b.md', filePath: '/b.md', title: 'b.md' }
    TAB_P = { tabId: 'markdown-preview:/pos.md', filePath: '/pos.md', title: 'pos.md' }
    h.tabDataMap.value = new Map([TAB_A, TAB_B, TAB_P].map((t) => [t.tabId, t]))
    h.editorConfig.value = { wordWrap: 'off' }
    FILES['/a.md'] = DEFAULT_CONTENT
    FILES['/b.md'] = '# B\n\ncontent of b'
    h.readFileMock.mockImplementation(async (path: string) => ({ content: FILES[path] ?? '' }))
    h.writeFileMock.mockResolvedValue(undefined)
  })

  it('renders preview mode by default', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    expect(wrapper.find('.markdown-body').exists()).toBe(true)
    expect(wrapper.find('.markdown-body').text()).toContain('Hello')
    expect((wrapper.find('.markdown-editor').element as HTMLElement).style.display).toBe('none')
  })

  // 回归：预览模式不得挂载 MonacoEditor。
  // 旧实现 v-if="filePath" 在预览模式也创建 MonacoEditor，其 addCommand(Ctrl+S)
  // 会抢占代码编辑器的 Ctrl+S（多 monaco 实例 keybinding 冲突），导致用户在代码
  // 编辑器按 Ctrl+S 实际触发的是隐藏 markdown 编辑器的保存，代码文件未保存。
  it('does not mount MonacoEditor in preview mode', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    expect(wrapper.find('.monaco-editor-stub').exists()).toBe(false)
  })

  it('loads file content on mount', async () => {
    mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    expect(h.readFileMock).toHaveBeenCalledWith('/a.md')
  })

  it('shows error when file path is missing', async () => {
    const wrapper = mount(MarkdownPreview, {
      props: { data: null },
    })
    await flushPromises()

    expect(wrapper.find('.preview-error').exists()).toBe(true)
    expect(wrapper.find('.preview-error').text()).toContain('未指定文件路径')
  })

  it('shows error when file load fails', async () => {
    h.readFileMock.mockRejectedValue(new Error('文件不存在'))
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    expect(wrapper.find('.preview-error').exists()).toBe(true)
    expect(wrapper.find('.preview-error').text()).toContain('文件不存在')
  })

  it('renders outline in preview mode', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    expect(wrapper.find('.markdown-outline').exists()).toBe(true)
    const items = wrapper.findAll('.outline-item')
    expect(items.length).toBe(3)
    expect(items[0].text()).toContain('Hello')
    expect(items[1].text()).toContain('Section A')
    expect(items[2].text()).toContain('Section B')
  })

  it('renders all heading levels in outline', async () => {
    h.readFileMock.mockResolvedValue({ content: [
      '# 一级',
      '## 二级',
      '### 三级',
      '#### 四级',
      '##### 五级',
      '###### 六级',
    ].join('\n') })
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    const items = wrapper.findAll('.outline-item')
    expect(items.length).toBe(6)
    expect(items.map((item) => item.text())).toEqual(['一级', '二级', '三级', '四级', '五级', '六级'])
    expect(items[0].classes()).toContain('level-1')
    expect(items[5].classes()).toContain('level-6')
  })

  // 回归：CRLF 换行的 Markdown 文件，outline 必须识别出全部 H1-H6 标题。
  it('renders complete outline for CRLF line endings', async () => {
    h.readFileMock.mockResolvedValue({ content: '## 标题A\r\n### 标题B\r\n' })
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    const items = wrapper.findAll('.outline-item')
    expect(items.length).toBe(2)
    expect(items[0].text()).toContain('标题A')
    expect(items[1].text()).toContain('标题B')
  })

  // 回归：空 Markdown 文件仍应显示目录入口，并在目录面板中提示如何生成目录。
  it('renders empty outline state for empty markdown file', async () => {
    h.readFileMock.mockResolvedValue({ content: '' })
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    expect(wrapper.find('.outline-toggle').exists()).toBe(true)
    expect(wrapper.find('.markdown-outline').exists()).toBe(true)
    expect(wrapper.find('.outline-empty').exists()).toBe(true)
    expect(wrapper.find('.outline-empty').text()).toContain('暂无目录')
    expect(wrapper.find('.outline-empty').text()).toContain('添加 # 到 ###### 标题后将在这里显示')
    expect(wrapper.findAll('.outline-item').length).toBe(0)
  })

  it('toggles outline visibility when outline button is clicked', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    const toggleBtn = wrapper.find('.outline-toggle')
    expect(toggleBtn.exists()).toBe(true)
    expect(wrapper.find('.markdown-outline').exists()).toBe(true)

    await toggleBtn.trigger('click')
    await nextTick()
    expect(wrapper.find('.markdown-outline').exists()).toBe(false)

    await toggleBtn.trigger('click')
    await nextTick()
    expect(wrapper.find('.markdown-outline').exists()).toBe(true)
  })

  it('keeps outline toggle visible in edit mode', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()

    const toggleBtn = wrapper.find('.outline-toggle')
    expect(toggleBtn.exists()).toBe(true)
    expect(toggleBtn.text()).toContain('隐藏目录')
  })

  it('shows outline in edit mode when toggle is on', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()

    expect(wrapper.find('.markdown-outline').exists()).toBe(true)
    expect(wrapper.findAll('.outline-item').length).toBe(3)
  })

  it('hides outline in edit mode when toggle is off', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()

    await wrapper.find('.outline-toggle').trigger('click')
    await nextTick()

    expect(wrapper.find('.markdown-outline').exists()).toBe(false)
  })

  it('stays in edit mode and reveals heading line when outline item is clicked in edit mode', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    // Monaco 实例在挂载后的下一个 tick 才创建，就绪前定位是空操作
    await editorStub(wrapper).vm.$emit('ready')

    const items = wrapper.findAll('.outline-item')
    expect(items.length).toBe(3)
    await items[2].trigger('click')
    await nextTick()

    expect((wrapper.find('.markdown-editor').element as HTMLElement).style.display).not.toBe('none')
    expect((wrapper.find('.markdown-content').element as HTMLElement).style.display).toBe('none')

    expect(lastEditor().revealLine).toHaveBeenCalledWith(7)
  })

  it('switches to edit mode and renders editor with content', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    const editBtn = wrapper.find('.markdown-mode-toggle button[title="编辑"]')
    await editBtn.trigger('click')
    await nextTick()

    expect(wrapper.find('.monaco-editor-stub').exists()).toBe(true)
    expect(wrapper.find('.monaco-editor-stub').text()).toContain('Section A')
  })

  it('updates raw markdown when editor content changes', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()

    const editor = editorStub(wrapper)
    await editor.vm.$emit('update:modelValue', '# Updated')
    await nextTick()

    await wrapper.find('.markdown-mode-toggle button[title="预览"]').trigger('click')
    await nextTick()

    expect(wrapper.find('.markdown-body').text()).toContain('Updated')
  })

  it('marks tab as modified when editor content changes', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()

    const editor = editorStub(wrapper)
    await editor.vm.$emit('update:modelValue', '# Updated')
    await nextTick()

    expect(h.setTabModifiedMock).toHaveBeenCalledWith(TAB_A.tabId, true)
  })

  it('calls save callback on Ctrl+S via MonacoEditor onSave', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()

    const editor = editorStub(wrapper)
    expect(editor.props('onSave')).toBeDefined()

    editor.props('onSave')()
    await flushPromises()

    expect(h.writeFileMock).toHaveBeenCalled()
  })

  it('saves content via panel save action', async () => {
    mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    for (const cb of h.panelActionCallbacks) {
      cb({ viewId: 'markdown-preview', actionId: 'save' })
    }
    await flushPromises()

    expect(h.writeFileMock).toHaveBeenCalledWith('/a.md', DEFAULT_CONTENT)
  })

  it('reacts to panel preview/edit actions', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    for (const cb of h.panelActionCallbacks) {
      cb({ viewId: 'markdown-preview', actionId: 'edit' })
    }
    await nextTick()
    expect((wrapper.find('.markdown-editor').element as HTMLElement).style.display).not.toBe('none')

    for (const cb of h.panelActionCallbacks) {
      cb({ viewId: 'markdown-preview', actionId: 'preview' })
    }
    await nextTick()
    expect((wrapper.find('.markdown-editor').element as HTMLElement).style.display).toBe('none')
  })

  it('reloads content when file path changes', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    h.readFileMock.mockClear()
    h.readFileMock.mockResolvedValue({ content: '# Other' })

    await wrapper.setProps({ data: { ...TAB_A, filePath: '/OTHER.md' } })
    await flushPromises()

    expect(h.readFileMock).toHaveBeenCalledWith('/OTHER.md')
    expect(editorStub(wrapper).exists()).toBe(false)
    expect(wrapper.find('.markdown-body').text()).toContain('Other')
  })

  // ── 模式/草稿按标签页独立 ──
  // 回归：MainView 每个 viewId 只渲染一个实例，所有 md 标签页共用。旧实现把 mode 放在实例 ref 上，
  // 一个文件切到编辑，其余 md 标签页全都跟着变；且切走再切回会重读磁盘，未保存的修改直接丢失。
  it('keeps the mode per tab: switching tabs does not carry edit mode over', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    expect(wrapper.find('.monaco-editor-stub').exists()).toBe(true)

    await wrapper.setProps({ data: TAB_B })
    await flushPromises()
    // B 仍是默认的预览模式，显示的是 B 的内容
    expect(wrapper.find('.monaco-editor-stub').exists()).toBe(false)
    expect(isShown(wrapper, '.markdown-content')).toBe(true)
    expect(wrapper.find('.markdown-body').text()).toContain('content of b')

    await wrapper.setProps({ data: TAB_A })
    await nextTick()
    // 切回 A：仍是编辑模式，且是 A 的内容
    expect(wrapper.find('.monaco-editor-stub').exists()).toBe(true)
    expect(wrapper.find('.monaco-editor-stub').text()).toContain('Section A')
  })

  it('retains unsaved edits when switching tabs and back', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    await editorStub(wrapper).vm.$emit('update:modelValue', '# Draft A')
    await nextTick()

    await wrapper.setProps({ data: TAB_B })
    await flushPromises()
    h.setTabModifiedMock.mockClear()

    await wrapper.setProps({ data: TAB_A })
    await flushPromises()

    expect(editorStub(wrapper).props('modelValue')).toBe('# Draft A')
    // 有未保存修改的标签页重新激活时不重读磁盘（否则草稿被覆盖）
    expect(h.readFileMock.mock.calls.filter((call) => call[0] === '/a.md').length).toBe(1)
    // 未保存标记与草稿一致
    expect(h.setTabModifiedMock).toHaveBeenCalledWith(TAB_A.tabId, true)
  })

  it('refreshes a clean tab from disk on re-activation but never overwrites a dirty draft', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    // 干净标签页：磁盘被外部修改 → 重新激活时跟随
    FILES['/a.md'] = '# Changed on disk'
    await wrapper.setProps({ data: TAB_B })
    await flushPromises()
    await wrapper.setProps({ data: TAB_A })
    await flushPromises()
    expect(wrapper.find('.markdown-body').text()).toContain('Changed on disk')

    // 有未保存修改：磁盘再变也不覆盖草稿
    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    await editorStub(wrapper).vm.$emit('update:modelValue', '# My draft')
    await nextTick()
    const readsBefore = h.readFileMock.mock.calls.filter((call) => call[0] === '/a.md').length
    FILES['/a.md'] = '# Changed again'

    await wrapper.setProps({ data: TAB_B })
    await flushPromises()
    await wrapper.setProps({ data: TAB_A })
    await flushPromises()

    expect(h.readFileMock.mock.calls.filter((call) => call[0] === '/a.md').length).toBe(readsBefore)
    expect(editorStub(wrapper).props('modelValue')).toBe('# My draft')
  })

  it('ignores an outdated read response that arrives after a newer one', async () => {
    const pending: Array<(value: { content: string }) => void> = []
    h.readFileMock.mockImplementation(
      (_path: string) => new Promise<{ content: string }>((resolve) => pending.push(resolve)),
    )

    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    // A 的首次读取还没回来就切走再切回：A 发起第二次读取
    await wrapper.setProps({ data: TAB_B })
    await wrapper.setProps({ data: TAB_A })

    // 先回最新的那次，再回过期的那次
    pending[2]({ content: '# Fresh' })
    await flushPromises()
    pending[0]({ content: '# Stale' })
    await flushPromises()

    expect(wrapper.find('.markdown-body').text()).toContain('Fresh')
  })

  it('does not record the previous tab\'s scroll position when the first load of a tab completes', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    const container = wrapper.find('.markdown-content').element as HTMLElement
    pinVisibleHeight(container)
    container.scrollTop = 320
    await wrapper.find('.markdown-content').trigger('scroll')

    // 切到 B 的首次读取先于「还原滚动位置」回来：B 不能把 A 的滚动值记成自己的
    await wrapper.setProps({ data: TAB_B })
    await flushPromises()
    expect(container.scrollTop).toBe(0)

    await wrapper.setProps({ data: TAB_A })
    await nextTick()
    expect(container.scrollTop).toBe(320)
  })

  it('saves the tab identified by tabId, not whichever tab is on screen', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    await editorStub(wrapper).vm.$emit('update:modelValue', '# Draft A')
    await nextTick()

    // 当前显示 B，关闭流程对 A 发出保存（modelManager.closeTab 携带 tabId）
    await wrapper.setProps({ data: TAB_B })
    await flushPromises()
    for (const cb of h.panelActionCallbacks) {
      cb({ viewId: 'markdown-preview', actionId: 'save', tabId: TAB_A.tabId })
    }
    await flushPromises()

    expect(h.writeFileMock).toHaveBeenCalledWith('/a.md', '# Draft A')
    expect(h.setTabModifiedMock).toHaveBeenCalledWith(TAB_A.tabId, false)
  })

  it('does not write anything when the save action names a tab that no longer exists', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    await editorStub(wrapper).vm.$emit('update:modelValue', '# Draft A')
    await nextTick()

    // 不能退化成「保存屏幕上的标签页」
    for (const cb of h.panelActionCallbacks) {
      cb({ viewId: 'markdown-preview', actionId: 'save', tabId: 'markdown-preview:/gone.md' })
    }
    await flushPromises()

    expect(h.writeFileMock).not.toHaveBeenCalled()
  })

  it('applies panel mode actions only to the tab they are addressed to', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.setProps({ data: TAB_B })
    await flushPromises()
    for (const cb of h.panelActionCallbacks) {
      cb({ viewId: 'markdown-preview', actionId: 'edit', tabId: TAB_A.tabId })
    }
    await nextTick()
    // 当前显示的 B 不受影响
    expect(wrapper.find('.monaco-editor-stub').exists()).toBe(false)

    await wrapper.setProps({ data: TAB_A })
    await nextTick()
    expect(wrapper.find('.monaco-editor-stub').exists()).toBe(true)
  })

  it('starts fresh when a closed tab is reopened', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    await editorStub(wrapper).vm.$emit('update:modelValue', '# Discarded')
    await nextTick()

    await wrapper.setProps({ data: TAB_B })
    await flushPromises()
    // 关闭后重新打开：modelManager 里是一条全新的标签页数据（没有带旧状态）
    h.readFileMock.mockClear()
    await wrapper.setProps({ data: { tabId: TAB_A.tabId, filePath: TAB_A.filePath, title: TAB_A.title } })
    await flushPromises()

    expect(wrapper.find('.monaco-editor-stub').exists()).toBe(false)
    expect(h.readFileMock).toHaveBeenCalledWith('/a.md')
    expect(wrapper.find('.markdown-body').text()).not.toContain('Discarded')
  })

  // 重命名：modelManager 用 { ...data } 生成新数据对象（tabId 随路径变化），
  // 状态挂在数据对象上随浅拷贝带过去
  it('keeps mode, draft and view state when the file is renamed', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    await editorStub(wrapper).vm.$emit('update:modelValue', '# Draft A')
    await nextTick()
    lastEditor().getViewState.mockReturnValue({ cursorState: [{ lineNumber: 3, column: 1 }] })

    const RENAMED = { ...TAB_A, tabId: 'markdown-preview:/renamed.md', filePath: '/renamed.md', title: 'renamed.md' }
    await wrapper.setProps({ data: RENAMED })
    await nextTick()
    await editorStub(wrapper).vm.$emit('ready')
    await nextTick()

    // 仍是编辑模式、草稿还在、光标位置还原；未保存标记记到新 tabId 上
    expect(wrapper.find('.monaco-editor-stub').exists()).toBe(true)
    expect(editorStub(wrapper).props('modelValue')).toBe('# Draft A')
    expect(lastEditor().restoreViewState).toHaveBeenCalledWith({ cursorState: [{ lineNumber: 3, column: 1 }] })
    expect(h.setTabModifiedMock).toHaveBeenCalledWith(RENAMED.tabId, true)
  })

  it('follows a renamed file: keeps the mode and reloads from the new path when clean', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    h.readFileMock.mockClear()
    h.readFileMock.mockResolvedValue({ content: '# Renamed content' })

    await wrapper.setProps({
      data: { ...TAB_A, tabId: 'markdown-preview:/renamed.md', filePath: '/renamed.md' },
    })
    await flushPromises()

    expect(h.readFileMock).toHaveBeenCalledWith('/renamed.md')
    expect(editorStub(wrapper).exists()).toBe(true)
    expect(editorStub(wrapper).props('modelValue')).toBe('# Renamed content')
  })

  // ── 搜索跳行 ──
  it('jumps to lineNumber once the content is loaded, and again only for a new line number', async () => {
    const firstOpen = { ...TAB_A, lineNumber: 3 }
    const wrapper = mount(MarkdownPreview, { props: { data: firstOpen } })
    await flushPromises()
    // 内容就绪后才切到编辑模式并定位
    expect(wrapper.find('.monaco-editor-stub').exists()).toBe(true)
    expect(lastEditor().revealLine).not.toHaveBeenCalled()
    await editorStub(wrapper).vm.$emit('ready')
    expect(lastEditor().revealLine).toHaveBeenCalledWith(3)

    // 切走再切回（modelManager 传回同一个数据对象）：同一行号不重复跳
    await wrapper.setProps({ data: TAB_B })
    await flushPromises()
    await wrapper.setProps({ data: firstOpen })
    await flushPromises()
    lastEditor().revealLine.mockClear()
    await editorStub(wrapper).vm.$emit('ready')
    expect(lastEditor().revealLine).not.toHaveBeenCalled()

    // 已打开的标签页被再次打开并带了新的行号（搜索结果跳转）→ 重新定位
    await wrapper.setProps({ data: { ...firstOpen, lineNumber: 8 } })
    expect(lastEditor().revealLine).toHaveBeenCalledWith(8)
  })

  // ── 大纲与渲染同源 ──
  it('anchors headings that contain inline markup', async () => {
    h.readFileMock.mockResolvedValue({ content: '## Use `npm i`\n\n## **Bold** title\n' })
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    // 大纲显示去掉行内标记的纯文本，渲染出的标题带同名 id（点击大纲能定位）
    expect(wrapper.findAll('.outline-item').map((item) => item.text())).toEqual(['Use npm i', 'Bold title'])
    expect(wrapper.find('.markdown-body h2').attributes('id')).toBe('heading-use-npm-i')
  })

  it('wraps top-level blocks with their source line for scroll sync', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    const lines = wrapper.findAll('.markdown-body > .md-block').map((el) => el.attributes('data-line'))
    expect(lines).toEqual(['1', '3', '5', '7', '9'])
  })

  // ── 预览 ↔ 编辑 的位置同步 ──
  // 三个块：源码行 1 / 3 / 5，纵向偏移 0 / 600 / 1200，内容总高 2000
  async function pinLayout(wrapper: VueWrapper<any>, scrollTop: number) {
    const container = wrapper.find('.markdown-content').element as HTMLElement
    pinRect(container, 500)
    Object.defineProperty(container, 'scrollHeight', { value: 2000, configurable: true })
    wrapper.findAll('.markdown-body > .md-block').forEach((block, i) => {
      pinRect(block.element, 500 - scrollTop + i * 600)
    })
    container.scrollTop = scrollTop
  }

  it('reveals the source line at the preview top when switching to edit', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_P } })
    await flushPromises()
    // 滚到第一块（行 1）与第二块（行 3）之间 3/4 处 → 行 2.5
    await pinLayout(wrapper, 450)

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    await editorStub(wrapper).vm.$emit('ready')

    expect(lastEditor().revealLineAtTop).toHaveBeenCalledWith(3)
  })

  it('scrolls the preview to the source line at the editor top when switching back', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_P } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    lastEditor().getTopLine.mockReturnValue(5.5)
    await pinLayout(wrapper, 0)

    await wrapper.find('.markdown-mode-toggle button[title="预览"]').trigger('click')
    await nextTick()

    // 行 5（偏移 1200）与文档末尾（行 7，偏移 2000）之间 1/4 处
    expect((wrapper.find('.markdown-content').element as HTMLElement).scrollTop).toBe(1400)
  })

  it('round-trips the reading position through a preview → edit → preview toggle', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_P } })
    await flushPromises()
    await pinLayout(wrapper, 450)

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    await editorStub(wrapper).vm.$emit('ready')
    // 编辑器停在行 3 顶部 → 切回预览应落在第二块开头
    lastEditor().getTopLine.mockReturnValue(3)
    await pinLayout(wrapper, 0)

    await wrapper.find('.markdown-mode-toggle button[title="预览"]').trigger('click')
    await nextTick()

    expect((wrapper.find('.markdown-content').element as HTMLElement).scrollTop).toBe(600)
  })

  it('does not consume a pending reveal before the editor is ready', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_P } })
    await flushPromises()
    await pinLayout(wrapper, 450)

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    await nextTick()
    // 编辑器已挂载但 Monaco 实例未创建：此刻不能调用，也不能把待定位项清掉
    expect(lastEditor().revealLineAtTop).not.toHaveBeenCalled()

    await editorStub(wrapper).vm.$emit('ready')
    expect(lastEditor().revealLineAtTop).toHaveBeenCalledWith(3)
  })

  it('restores each tab\'s cursor state when returning to a tab in edit mode', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    lastEditor().getViewState.mockReturnValue({ cursorState: [{ lineNumber: 4, column: 2 }] })
    lastEditor().getTopLine.mockReturnValue(4)

    await wrapper.setProps({ data: TAB_B })
    await flushPromises()
    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    expect(lastEditor().restoreViewState).not.toHaveBeenCalled()

    await wrapper.setProps({ data: TAB_A })
    await nextTick()
    await editorStub(wrapper).vm.$emit('ready')

    expect(lastEditor().restoreViewState).toHaveBeenCalledWith({ cursorState: [{ lineNumber: 4, column: 2 }] })
  })

  it('restores the preview scroll position when returning to a tab', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    const container = wrapper.find('.markdown-content').element as HTMLElement
    pinVisibleHeight(container)
    container.scrollTop = 320
    await wrapper.find('.markdown-content').trigger('scroll')

    await wrapper.setProps({ data: TAB_B })
    await flushPromises()
    expect(container.scrollTop).toBe(0)

    await wrapper.setProps({ data: TAB_A })
    await nextTick()
    expect(container.scrollTop).toBe(320)
  })

  // 回归：从非 md 标签页直接切到另一个 md 标签页时，md 视图整体处于隐藏态，
  // 此刻容器的 scrollTop 读到 0，会把上一个标签页记好的位置冲掉。
  it('keeps a tab\'s recorded scroll position when the view is hidden while switching tabs', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    // 模拟浏览器：视图 display:none 时容器没有布局、scrollTop 读到 0，恢复显示后读回原值
    const container = wrapper.find('.markdown-content').element as HTMLElement
    let realScrollTop = 0
    let laidOut = true
    Object.defineProperty(container, 'clientHeight', { get: () => (laidOut ? 400 : 0), configurable: true })
    Object.defineProperty(container, 'scrollTop', {
      get: () => (laidOut ? realScrollTop : 0),
      set: (v: number) => { realScrollTop = v },
      configurable: true,
    })

    realScrollTop = 320
    await wrapper.find('.markdown-content').trigger('scroll')

    // 视图隐藏着切到另一个 md 标签页（此刻才重新显示），再切回
    laidOut = false
    await wrapper.setProps({ data: TAB_B })
    await flushPromises()
    laidOut = true
    await wrapper.setProps({ data: TAB_A })
    await nextTick()

    expect(realScrollTop).toBe(320)
  })

  it('notifies the user when saving fails', async () => {
    h.writeFileMock.mockRejectedValueOnce(new Error('磁盘已满'))
    mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    for (const cb of h.panelActionCallbacks) {
      cb({ viewId: 'markdown-preview', actionId: 'save' })
    }
    await flushPromises()

    expect(h.pushNotificationMock).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('磁盘已满'),
      expect.objectContaining({ source: 'markdown-preview' }),
    )
  })

  it('clears a load error once the tab has been saved successfully', async () => {
    h.readFileMock.mockRejectedValueOnce(new Error('文件不存在'))
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()
    expect(wrapper.find('.preview-error').text()).toContain('文件不存在')

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    await editorStub(wrapper).vm.$emit('update:modelValue', '# New content')
    await nextTick()
    editorStub(wrapper).props('onSave')()
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="预览"]').trigger('click')
    await nextTick()
    // 只看预览区：编辑区在预览模式下本来就有常驻的隐藏占位
    expect(wrapper.find('.markdown-content .preview-error').exists()).toBe(false)
    expect(wrapper.find('.markdown-body').text()).toContain('New content')
  })

  // ── 自动换行 ──
  it('follows the editor.wordWrap setting and lets the toolbar toggle override it', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    // 预览模式下不显示换行开关
    expect(wrapper.find('.wrap-toggle').exists()).toBe(false)

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()
    // 缺省跟随设置页
    expect(editorStub(wrapper).props('wordWrap')).toBe('off')
    expect(wrapper.find('.wrap-toggle').classes()).not.toContain('active')

    h.editorConfig.value = { wordWrap: 'on' }
    await nextTick()
    expect(editorStub(wrapper).props('wordWrap')).toBe('on')

    // 工具栏上关掉 → 本地覆盖并记住
    await wrapper.find('.wrap-toggle').trigger('click')
    await nextTick()
    expect(editorStub(wrapper).props('wordWrap')).toBe('off')
    expect(localStorage.getItem('melon.markdown.wordWrap')).toBe('off')

    // 设置页再改也不影响已手动覆盖的选择
    h.editorConfig.value = { wordWrap: 'wordWrapColumn' }
    await nextTick()
    expect(editorStub(wrapper).props('wordWrap')).toBe('off')

    await wrapper.find('.wrap-toggle').trigger('click')
    await nextTick()
    expect(editorStub(wrapper).props('wordWrap')).toBe('on')
    expect(wrapper.find('.wrap-toggle').classes()).toContain('active')
  })

  it('remembers the word-wrap choice across sessions', async () => {
    localStorage.setItem('melon.markdown.wordWrap', 'on')
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()

    expect(editorStub(wrapper).props('wordWrap')).toBe('on')
  })

  it('leaves room above the first editor line for the floating toolbar', async () => {
    const wrapper = mount(MarkdownPreview, { props: { data: TAB_A } })
    await flushPromises()

    await wrapper.find('.markdown-mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()

    expect(editorStub(wrapper).props('options')).toEqual({ padding: { top: 40 } })
  })
})
