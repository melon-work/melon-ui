import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'

const { readFileMock, writeFileMock, setTabModifiedMock } = vi.hoisted(() => ({
  readFileMock: vi.fn(),
  writeFileMock: vi.fn(),
  setTabModifiedMock: vi.fn(),
}))

vi.mock('@/api/fs', () => ({
  fsApi: {
    readFile: readFileMock,
    writeFile: writeFileMock,
  },
}))

vi.mock('@/components/editor/MonacoEditor.vue', () => ({
  default: {
    props: ['modelValue', 'language', 'onSave'],
    emits: ['update:modelValue'],
    name: 'MonacoEditor',
    template: '<div class="monaco-editor-stub" data-testid="monaco-editor">{{ modelValue }}</div>',
  },
}))

vi.mock('@/composables/useModelManager', () => ({
  modelManager: {
    setTabModified: setTabModifiedMock,
  },
}))

const panelActionCallbacks: Array<(payload: any) => void> = []
vi.mock('@/composables/useEventBus', () => ({
  onPanelAction: (cb: (payload: any) => void) => {
    panelActionCallbacks.push(cb)
    return () => {
      const idx = panelActionCallbacks.indexOf(cb)
      if (idx >= 0) panelActionCallbacks.splice(idx, 1)
    }
  },
}))

import HtmlPreview from '../HtmlPreview.vue'

// jsdom 没有 ResizeObserver，提供一个无操作 stub
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

Object.defineProperty(globalThis, 'ResizeObserver', {
  value: ResizeObserverStub,
  writable: true,
})

const SAMPLE_HTML = '<!DOCTYPE html><html><body><h1>Hello</h1></body></html>'

describe('HtmlPreview', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setTabModifiedMock.mockClear()
    panelActionCallbacks.length = 0
    readFileMock.mockResolvedValue({ content: SAMPLE_HTML })
    writeFileMock.mockResolvedValue(undefined)
  })

  it('renders preview mode by default with iframe srcdoc', async () => {
    const wrapper = mount(HtmlPreview, {
      props: { data: { tabId: 'html-1', filePath: 'page.html', title: 'page.html' } },
    })
    await flushPromises()

    const iframe = wrapper.find('.html-preview-stage iframe')
    expect(iframe.exists()).toBe(true)
    expect(iframe.attributes('srcdoc')).toBe(SAMPLE_HTML)
    expect(iframe.attributes('sandbox')).toBe('allow-scripts')
    expect((wrapper.find('.html-editor').element as HTMLElement).style.display).toBe('none')
  })

  it('loads file content on mount', async () => {
    mount(HtmlPreview, {
      props: { data: { tabId: 'html-1', filePath: 'page.html', title: 'page.html' } },
    })
    await flushPromises()

    expect(readFileMock).toHaveBeenCalledWith('page.html')
  })

  it('shows error when file path is missing', async () => {
    const wrapper = mount(HtmlPreview, {
      props: { data: null },
    })
    await flushPromises()

    expect(wrapper.find('.preview-error').exists()).toBe(true)
    expect(wrapper.find('.preview-error').text()).toContain('未指定文件路径')
  })

  it('shows error when file load fails', async () => {
    readFileMock.mockRejectedValue(new Error('文件不存在'))
    const wrapper = mount(HtmlPreview, {
      props: { data: { tabId: 'html-1', filePath: 'missing.html', title: 'missing.html' } },
    })
    await flushPromises()

    expect(wrapper.find('.preview-error').exists()).toBe(true)
    expect(wrapper.find('.preview-error').text()).toContain('文件不存在')
  })

  it('switches to edit mode and renders editor with content', async () => {
    const wrapper = mount(HtmlPreview, {
      props: { data: { tabId: 'html-1', filePath: 'page.html', title: 'page.html' } },
    })
    await flushPromises()

    await wrapper.find('.mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()

    expect((wrapper.find('.monaco-editor-stub').element as HTMLElement).style.display).not.toBe('none')
    expect(wrapper.find('.monaco-editor-stub').text()).toContain('Hello')
    expect((wrapper.find('.html-preview-stage').element as HTMLElement).style.display).toBe('none')
  })

  it('updates iframe srcdoc when editor content changes', async () => {
    const wrapper = mount(HtmlPreview, {
      props: { data: { tabId: 'html-1', filePath: 'page.html', title: 'page.html' } },
    })
    await flushPromises()

    await wrapper.find('.mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()

    const editor = wrapper.findComponent({ name: 'MonacoEditor' })
    await editor.vm.$emit('update:modelValue', '<h1>Updated</h1>')
    await nextTick()

    await wrapper.find('.mode-toggle button[title="预览"]').trigger('click')
    await nextTick()

    expect(wrapper.find('.html-preview-stage iframe').attributes('srcdoc')).toBe('<h1>Updated</h1>')
  })

  it('marks tab as modified when editor content changes', async () => {
    const wrapper = mount(HtmlPreview, {
      props: { data: { tabId: 'html-1', filePath: 'page.html', title: 'page.html' } },
    })
    await flushPromises()

    await wrapper.find('.mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()

    const editor = wrapper.findComponent({ name: 'MonacoEditor' })
    await editor.vm.$emit('update:modelValue', '<h1>Updated</h1>')
    await nextTick()

    expect(setTabModifiedMock).toHaveBeenCalledWith('html-1', true)
  })

  it('saves content via panel save action', async () => {
    mount(HtmlPreview, {
      props: { data: { tabId: 'html-1', filePath: 'page.html', title: 'page.html' } },
    })
    await flushPromises()

    for (const cb of panelActionCallbacks) {
      cb({ viewId: 'html-preview', actionId: 'save' })
    }
    await flushPromises()

    expect(writeFileMock).toHaveBeenCalledWith('page.html', SAMPLE_HTML)
  })

  it('binds onSave callback for Ctrl+S in editor', async () => {
    const wrapper = mount(HtmlPreview, {
      props: { data: { tabId: 'html-1', filePath: 'page.html', title: 'page.html' } },
    })
    await flushPromises()

    await wrapper.find('.mode-toggle button[title="编辑"]').trigger('click')
    await nextTick()

    const editor = wrapper.findComponent({ name: 'MonacoEditor' })
    expect(editor.props('onSave')).toBeDefined()

    editor.props('onSave')()
    await flushPromises()

    expect(writeFileMock).toHaveBeenCalled()
  })

  it('reloads content when file path changes', async () => {
    const wrapper = mount(HtmlPreview, {
      props: { data: { tabId: 'html-1', filePath: 'page.html', title: 'page.html' } },
    })
    await flushPromises()

    readFileMock.mockClear()
    readFileMock.mockResolvedValue({ content: '<h1>Other</h1>' })

    await wrapper.setProps({ data: { tabId: 'html-1', filePath: 'other.html', title: 'other.html' } })
    await flushPromises()

    expect(readFileMock).toHaveBeenCalledWith('other.html')
  })
})
