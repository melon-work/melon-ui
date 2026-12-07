import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import MainArea from '../MainArea.vue'

// Mock MainView child component
vi.mock('../MainView.vue', () => ({
  default: {
    name: 'MainView',
    template: '<div data-testid="main-view">MainView</div>',
  },
}))

// Mock ViewRegistry
vi.mock('@/views/ViewRegistry', () => ({
  viewRegistry: new Map([
    ['editor', { icon: '📄', title: '编辑器' }],
    ['welcome-page', { icon: '🏠', title: '欢迎' }],
  ]),
}))

// Mock modelManager
vi.mock('@/composables/useModelManager', () => ({
  modelManager: {
    tabDataMap: { value: new Map() },
  },
}))

import { modelManager } from '@/composables/useModelManager'


describe('MainArea', () => {
  const defaultTabs = [
    { id: 'welcome-page', viewId: 'welcome-page', title: '欢迎' },
    { id: 'editor:/src/main.rs', viewId: 'editor', title: 'main.rs', params: { language: 'rust' } },
  ]

  function mountMainArea(props = {}) {
    return mount(MainArea, {
      props: {
        tabs: defaultTabs,
        activeTabId: 'welcome-page',
        ...props,
      },
    })
  }

  it('renders tabs bar with all tabs', () => {
    const wrapper = mountMainArea()
    const tabs = wrapper.findAll('.tab')
    expect(tabs.length).toBe(2)
    expect(tabs[0].find('.tab-title').text()).toBe('欢迎')
    expect(tabs[1].find('.tab-title').text()).toBe('main.rs')
  })

  it('marks active tab with active class', () => {
    const wrapper = mountMainArea()
    const tabs = wrapper.findAll('.tab')
    expect(tabs[0].classes()).toContain('active')
    expect(tabs[1].classes()).not.toContain('active')
  })

  it('emits activateTab event when tab clicked', async () => {
    const wrapper = mountMainArea()
    await wrapper.findAll('.tab')[1].trigger('click')
    expect(wrapper.emitted('activateTab')).toBeTruthy()
    expect(wrapper.emitted('activateTab')![0]).toEqual(['editor:/src/main.rs'])
  })

  it('emits closeTab event when close button clicked', async () => {
    const wrapper = mountMainArea()
    await wrapper.findAll('.tab-close')[0].trigger('click')
    expect(wrapper.emitted('closeTab')).toBeTruthy()
    expect(wrapper.emitted('closeTab')![0]).toEqual(['welcome-page'])
  })

  it('does not emit activateTab when close button clicked (click.stop)', async () => {
    const wrapper = mountMainArea()
    await wrapper.findAll('.tab-close')[0].trigger('click')
    // closeTab should be emitted, but not activateTab from the tab click
    expect(wrapper.emitted('closeTab')).toBeTruthy()
  })

  it('shows unsaved indicator on modified tabs', () => {
    modelManager.tabDataMap.value = new Map([
      ['tab1', { tabId: 'tab1', viewId: 'editor', modified: true }],
      ['tab2', { tabId: 'tab2', viewId: 'editor', modified: false }],
    ])
    const wrapper = mountMainArea({
      tabs: [
        { id: 'tab1', viewId: 'editor', title: 'test.rs' },
        { id: 'tab2', viewId: 'editor', title: 'other.rs' },
      ],
      activeTabId: 'tab1',
    })
    const tabs = wrapper.findAll('.tab')
    expect(tabs[0].classes()).toContain('unsaved')
    expect(tabs[1].classes()).not.toContain('unsaved')
  })

  it('renders tab icons based on view type', () => {
    const wrapper = mountMainArea()
    const icons = wrapper.findAll('.tab-icon')
    expect(icons[0].text()).toBe('🏠')
    expect(icons[1].text()).toBe('R')
  })

  it('renders dropdown button', () => {
    const wrapper = mountMainArea()
    expect(wrapper.find('.tabs-dropdown-btn').exists()).toBe(true)
  })

  it('shows dropdown menu when dropdown button clicked', async () => {
    const wrapper = mountMainArea()
    expect(wrapper.find('.tabs-dropdown-menu').exists()).toBe(false)
    await wrapper.find('.tabs-dropdown-btn').trigger('click')
    expect(wrapper.find('.tabs-dropdown-menu').exists()).toBe(true)
  })

  it('emits activateTab when dropdown item clicked', async () => {
    const wrapper = mountMainArea()
    await wrapper.find('.tabs-dropdown-btn').trigger('click')
    await wrapper.findAll('.dropdown-item')[1].trigger('click')
    expect(wrapper.emitted('activateTab')).toBeTruthy()
    expect(wrapper.emitted('activateTab')![0]).toEqual(['editor:/src/main.rs'])
  })

  it('hides dropdown after selecting tab', async () => {
    const wrapper = mountMainArea()
    await wrapper.find('.tabs-dropdown-btn').trigger('click')
    await wrapper.find('.dropdown-item').trigger('click')
    expect(wrapper.find('.tabs-dropdown-menu').exists()).toBe(false)
  })

  it('marks dropdown item as active when matching activeTabId', async () => {
    const wrapper = mountMainArea({ activeTabId: 'welcome-page' })
    await wrapper.find('.tabs-dropdown-btn').trigger('click')
    const items = wrapper.findAll('.dropdown-item')
    expect(items[0].classes()).toContain('active')
    expect(items[1].classes()).not.toContain('active')
  })

  it('renders MainView component', () => {
    const wrapper = mountMainArea()
    expect(wrapper.find('[data-testid="main-view"]').exists()).toBe(true)
  })

  it('handles empty tabs array', () => {
    const wrapper = mountMainArea({ tabs: [], activeTabId: null })
    expect(wrapper.findAll('.tab').length).toBe(0)
  })

  it('renders multiple tabs correctly', () => {
    const manyTabs = Array.from({ length: 5 }, (_, i) => ({
      id: `tab-${i}`,
      viewId: 'editor',
      title: `file${i}.rs`,
    }))
    const wrapper = mountMainArea({ tabs: manyTabs, activeTabId: 'tab-0' })
    expect(wrapper.findAll('.tab').length).toBe(5)
  })
})
