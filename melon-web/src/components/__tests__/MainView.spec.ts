import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import { mount } from '@vue/test-utils'
import MainView from '../MainView.vue'

// Mock ViewRegistry（viewRegistryVersion：注册表版本号——mainViewIds 依赖其触发响应）
vi.mock('@/views/ViewRegistry', () => ({
  viewRegistry: new Map([
    ['editor', { id: 'editor', defaultTarget: 'main', component: vi.fn() }],
    ['welcome-page', { id: 'welcome-page', defaultTarget: 'main', component: vi.fn() }],
    ['project-panel', { id: 'project-panel', defaultTarget: 'left', component: vi.fn() }],
  ]),
  viewRegistryVersion: ref(0),
}))

// Mock modelManager
vi.mock('@/composables/useModelManager', () => ({
  modelManager: {
    activeViewId: { value: 'welcome-page' },
    getViewData: vi.fn(),
  },
}))

import { modelManager } from '@/composables/useModelManager'

describe('MainView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders empty state when no active view', () => {
    ;(modelManager.activeViewId as any).value = null
    const wrapper = mount(MainView)
    expect(wrapper.find('.empty').exists()).toBe(true)
    expect(wrapper.find('.empty').text()).toContain('没有打开的文档')
  })

  it('does not render empty state when there is an active view', () => {
    ;(modelManager.activeViewId as any).value = 'welcome-page'
    const wrapper = mount(MainView)
    expect(wrapper.find('.empty').exists()).toBe(false)
  })

  it('renders main-target views', () => {
    ;(modelManager.activeViewId as any).value = 'welcome-page'
    const wrapper = mount(MainView)
    expect(wrapper.find('.main-view').exists()).toBe(true)
  })

  it('passes data to active view component', () => {
    ;(modelManager.activeViewId as any).value = 'editor'
    vi.mocked(modelManager.getViewData).mockReturnValue({
      tabId: 'editor:/src/main.rs',
      viewId: 'editor',
      filePath: '/src/main.rs',
      language: 'rust',
    })
    mount(MainView)
    expect(modelManager.getViewData).toHaveBeenCalled()
  })
})
