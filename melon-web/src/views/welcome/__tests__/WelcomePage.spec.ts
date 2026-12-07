import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import WelcomePage from '../WelcomePage.vue'

// Mock event bus
vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: vi.fn(),
  emit: vi.fn(),
}))

// Mock workspace API（WelcomePage onMounted 调 getRecent 获取最近工作区）
vi.mock('@/api/workspace', () => ({
  workspaceApi: {
    getRecent: vi.fn().mockResolvedValue({ projects: [] }),
    removeRecent: vi.fn().mockResolvedValue({ removed: 1, projects: [] }),
  },
}))

import { emitViewAction, emit } from '@/composables/useEventBus'
import { workspaceApi } from '@/api/workspace'
import { MELON_VERSION, MELON_BUILD_ID } from '@/version'

describe('WelcomePage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(workspaceApi.getRecent).mockResolvedValue({ projects: [] })
    vi.mocked(workspaceApi.removeRecent).mockResolvedValue({ removed: 1, projects: [] })
  })

  it('renders welcome page with logo', () => {
    const wrapper = mount(WelcomePage)
    expect(wrapper.find('.logo-text').text()).toBe('Melon Work')
    // #203 起 logo-icon 为图片（吉祥物/西瓜），不再有字母 M 文本
    expect(wrapper.find('img.logo-icon').attributes('src')).toBeTruthy()
  })

  it('displays version number', () => {
    const wrapper = mount(WelcomePage)
    const text = wrapper.find('.welcome-version').text()
    expect(text).toContain('版本')
    // 版本号与构建标识是构建时注入的（scripts/version.mjs），数值随提交变化，这里只断言形状
    // 与来源：形如「版本 0.1.1281（7e7078b54）」，dirty 时构建标识带 .dirty
    expect(text).toMatch(/^版本 \d+\.\d+\.\d+（(?:[0-9a-f]{9}|unknown)(?:\.dirty)?）$/)
    expect(text).toBe(`版本 ${MELON_VERSION}（${MELON_BUILD_ID}）`)
  })

  it('displays description text', () => {
    const wrapper = mount(WelcomePage)
    const desc = wrapper.find('.welcome-desc')
    expect(desc.exists()).toBe(true)
    expect(desc.text()).toContain('AI Harness')
    expect(desc.text()).toContain('插件化')
  })

  it('renders action buttons', () => {
    const wrapper = mount(WelcomePage)
    const buttons = wrapper.findAll('.welcome-btn')
    expect(buttons.length).toBe(2)
    expect(buttons[0].text()).toContain('新建项目')
    expect(buttons[1].text()).toContain('打开文件夹')
  })

  it('emits view action when clicking new project button', async () => {
    const wrapper = mount(WelcomePage)
    const newProjectBtn = wrapper.findAll('.welcome-btn')[0]
    await newProjectBtn.trigger('click')
    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: 'new-project',
      action: 'open',
    })
  })

  it('emits view action when clicking open folder button', async () => {
    const wrapper = mount(WelcomePage)
    const openFolderBtn = wrapper.findAll('.welcome-btn')[1]
    await openFolderBtn.trigger('click')
    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: 'open-folder-dialog',
      action: 'open',
    })
  })

  it('renders recent workspaces from getRecent', async () => {
    vi.mocked(workspaceApi.getRecent).mockResolvedValue({
      projects: [
        { path: '/home/user/melon', name: 'melon', lastOpened: Date.now() - 3600000 },
        { path: '/home/user/web-app', name: 'web-app', lastOpened: Date.now() - 86400000 },
      ],
    })
    const wrapper = mount(WelcomePage)
    await flushPromises()

    const items = wrapper.findAll('.recent-item')
    expect(items.length).toBe(2)
    expect(items[0].find('.recent-name').text()).toBe('melon')
  })

  it('emits workspace:load with restore=true when clicking a recent workspace', async () => {
    vi.mocked(workspaceApi.getRecent).mockResolvedValue({
      projects: [
        { path: '/home/user/melon', name: 'melon', lastOpened: Date.now() },
      ],
    })
    const wrapper = mount(WelcomePage)
    await flushPromises()

    await wrapper.find('.recent-item').trigger('click')
    expect(emit).toHaveBeenCalledWith('workspace:load', {
      rootPath: '/home/user/melon',
      restore: true,
    })
  })

  it('renders a remove button on each recent workspace', async () => {
    vi.mocked(workspaceApi.getRecent).mockResolvedValue({
      projects: [
        { path: '/home/user/melon', name: 'melon', lastOpened: Date.now() - 3600000 },
        { path: '/home/user/web-app', name: 'web-app', lastOpened: Date.now() - 86400000 },
      ],
    })
    const wrapper = mount(WelcomePage)
    await flushPromises()

    const removeButtons = wrapper.findAll('.recent-remove')
    expect(removeButtons.length).toBe(2)
  })

  it('calls removeRecent and does not trigger openRecent when clicking the remove button', async () => {
    vi.mocked(workspaceApi.getRecent).mockResolvedValue({
      projects: [
        { path: '/home/user/melon', name: 'melon', lastOpened: Date.now() },
      ],
    })
    const wrapper = mount(WelcomePage)
    await flushPromises()

    await wrapper.find('.recent-remove').trigger('click')
    await flushPromises()

    expect(workspaceApi.removeRecent).toHaveBeenCalledWith('/home/user/melon')
    // @click.stop 阻止冒泡到父级 .recent-item 的 openRecent
    expect(emit).not.toHaveBeenCalledWith('workspace:load', expect.anything())
  })

  it('removes the recent workspace from the list after removeRecent resolves', async () => {
    vi.mocked(workspaceApi.getRecent).mockResolvedValue({
      projects: [
        { path: '/home/user/melon', name: 'melon', lastOpened: Date.now() - 3600000 },
        { path: '/home/user/web-app', name: 'web-app', lastOpened: Date.now() - 86400000 },
      ],
    })
    const wrapper = mount(WelcomePage)
    await flushPromises()

    expect(wrapper.findAll('.recent-item').length).toBe(2)

    // 找到 melon 那条的删除按钮
    const items = wrapper.findAll('.recent-item')
    const melonItem = items.find(i => i.find('.recent-name').text() === 'melon')!
    await melonItem.find('.recent-remove').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.recent-item').length).toBe(1)
    expect(wrapper.find('.recent-name').text()).toBe('web-app')
  })
})
