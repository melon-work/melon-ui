import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import OpenFolderDialog from '../OpenFolderDialog.vue'

// Mock fs API
vi.mock('@/api/fs', () => ({
  fsApi: {
    readDir: vi.fn(),
    mkdir: vi.fn(),
    getHomeDir: vi.fn().mockResolvedValue('.'),
    getPlatform: vi.fn().mockResolvedValue('linux'),
    getDrives: vi.fn().mockResolvedValue([]),
  },
}))

// Mock workspace API
vi.mock('@/api/workspace', () => ({
  workspaceApi: {
    getRecent: vi.fn(),
    openFolder: vi.fn(),
  },
}))

// Mock 工作区切换器（打开模式经 switchWorkspace 完成确认前置 + openFolder + 面板切换）
vi.mock('@/composables/useWorkspaceSwitch', () => ({
  switchWorkspace: vi.fn(),
}))

// Mock event bus
vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: vi.fn(),
  emit: vi.fn(),
}))

import { fsApi } from '@/api/fs'
import { workspaceApi } from '@/api/workspace'
import { emitViewAction, emit } from '@/composables/useEventBus'
import { switchWorkspace } from '@/composables/useWorkspaceSwitch'

describe('OpenFolderDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(workspaceApi.getRecent).mockResolvedValue({ projects: [] })
    vi.mocked(fsApi.getHomeDir).mockResolvedValue('.')
    vi.mocked(fsApi.getPlatform).mockResolvedValue('linux')
    vi.mocked(fsApi.getDrives).mockResolvedValue([])
  })

  it('renders file browser with sidebar and initial directory', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'src', isDirectory: true, size: 0 },
      { name: 'Cargo.toml', isDirectory: false, size: 128 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    // Should show sidebar with Home
    expect(wrapper.find('.sidebar').exists()).toBe(true)
    expect(wrapper.find('.sidebar-item').text()).toContain('Home')

    // Should show breadcrumb
    expect(wrapper.find('.breadcrumb-bar').exists()).toBe(true)
    expect(wrapper.find('.breadcrumb-segment').text()).toBe('🏠')

    // Should show file entries
    const items = wrapper.findAll('.file-item')
    expect(items.length).toBe(2)
    expect(items[0].find('.file-name').text()).toBe('src')
    expect(items[1].find('.file-name').text()).toBe('Cargo.toml')
  })

  it('navigates into folder on double click', async () => {
    vi.mocked(fsApi.readDir)
      .mockResolvedValueOnce([
        { name: 'projects', isDirectory: true, size: 0 },
      ])
      .mockResolvedValueOnce([
        { name: 'web-app', isDirectory: true, size: 0 },
        { name: 'docs', isDirectory: true, size: 0 },
      ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    await wrapper.find('.file-item').trigger('dblclick')
    await flushPromises()

    expect(fsApi.readDir).toHaveBeenLastCalledWith('projects')
    const items = wrapper.findAll('.file-item')
    expect(items.length).toBe(2)
    expect(items[0].find('.file-name').text()).toBe('docs')
    expect(items[1].find('.file-name').text()).toBe('web-app')
  })

  it('navigates up via breadcrumb click', async () => {
    vi.mocked(fsApi.readDir)
      .mockResolvedValueOnce([
        { name: 'projects', isDirectory: true, size: 0 },
      ])
      .mockResolvedValueOnce([
        { name: 'web-app', isDirectory: true, size: 0 },
      ])
      .mockResolvedValueOnce([
        { name: 'projects', isDirectory: true, size: 0 },
      ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    await wrapper.find('.file-item').trigger('dblclick')
    await flushPromises()

    const segments = wrapper.findAll('.breadcrumb-segment')
    await segments[0].trigger('click')
    await flushPromises()

    expect(fsApi.readDir).toHaveBeenLastCalledWith('.')
  })

  it('navigates up via up button', async () => {
    vi.mocked(fsApi.readDir)
      .mockResolvedValueOnce([
        { name: 'projects', isDirectory: true, size: 0 },
      ])
      .mockResolvedValueOnce([
        { name: 'web-app', isDirectory: true, size: 0 },
      ])
      .mockResolvedValueOnce([
        { name: 'projects', isDirectory: true, size: 0 },
      ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    await wrapper.find('.file-item').trigger('dblclick')
    await flushPromises()

    const upBtn = wrapper.find('.tool-btn[title="上级目录"]')
    await upBtn.trigger('click')
    await flushPromises()

    expect(fsApi.readDir).toHaveBeenLastCalledWith('.')
  })

  it('disables up button at root', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'src', isDirectory: true, size: 0 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    const upBtn = wrapper.find('.tool-btn[title="上级目录"]')
    expect(upBtn.attributes('disabled')).toBeDefined()
  })

  it('selects entry on single click', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'src', isDirectory: true, size: 0 },
      { name: 'Cargo.toml', isDirectory: false, size: 128 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    const items = wrapper.findAll('.file-item')
    await items[0].trigger('click')

    expect(items[0].classes()).toContain('selected')
    expect(items[1].classes()).not.toContain('selected')
  })

  it('shows error state with refined message when directory fails to load', async () => {
    vi.mocked(fsApi.readDir).mockRejectedValue(new Error('目录不存在: badpath'))

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    expect(wrapper.find('.error-state').exists()).toBe(true)
    expect(wrapper.find('.error-state').text()).toContain('目录不存在')
  })

  it('shows permission error with refined message', async () => {
    vi.mocked(fsApi.readDir).mockRejectedValue(new Error('permission denied'))

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    expect(wrapper.find('.error-state').exists()).toBe(true)
    expect(wrapper.find('.error-state').text()).toContain('权限不足')
  })

  it('shows empty state for empty directory', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    expect(wrapper.find('.empty-state').exists()).toBe(true)
    expect(wrapper.find('.empty-state').text()).toBe('(空文件夹)')
  })

  it('confirm switches workspace via switchWorkspace (open mode)', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'src', isDirectory: true, size: 0 },
    ])
    vi.mocked(switchWorkspace).mockResolvedValue(true)

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    // 打开模式走可 await 的切换器：currentPath 原样传入，成功后关闭对话框
    // （openFolder 与 project-panel 面板打开均由切换器/App.vue 完成，不在本组件断言）
    expect(switchWorkspace).toHaveBeenCalledWith('.')
    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: 'open-folder-dialog',
      action: 'close',
    })
  })

  it('switch cancel (user declined discard) keeps dialog open', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'src', isDirectory: true, size: 0 },
    ])
    vi.mocked(switchWorkspace).mockResolvedValue(false)

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(switchWorkspace).toHaveBeenCalledWith('.')
    expect(emitViewAction).not.toHaveBeenCalledWith(
      expect.objectContaining({ viewId: 'open-folder-dialog', action: 'close' }),
    )
  })

  it('confirm shows refined error on switch failure', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'src', isDirectory: true, size: 0 },
    ])
    vi.mocked(switchWorkspace).mockRejectedValue(new Error('目录不存在'))

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('无法打开')
    expect(emitViewAction).not.toHaveBeenCalledWith(
      expect.objectContaining({ viewId: 'open-folder-dialog', action: 'close' }),
    )
  })

  it('select mode emits the caller-provided resultEvent', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'src', isDirectory: true, size: 0 },
    ])

    const wrapper = mount(OpenFolderDialog, {
      props: { params: { mode: 'select', resultEvent: 'new-project:dir-selected' } },
    })
    await flushPromises()

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(emit).toHaveBeenCalledWith('new-project:dir-selected', '.')
    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: 'open-folder-dialog',
      action: 'close',
    })
  })

  it('select mode requires an explicit resultEvent', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'src', isDirectory: true, size: 0 },
    ])

    const wrapper = mount(OpenFolderDialog, {
      props: { params: { mode: 'select' } },
    })
    await flushPromises()

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('目录选择缺少 resultEvent 回传事件')
    expect(emit).not.toHaveBeenCalled()
    expect(emitViewAction).not.toHaveBeenCalledWith({
      viewId: 'open-folder-dialog',
      action: 'close',
    })
  })

  it('sorts folders before files by default', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'zzz.txt', isDirectory: false, size: 10 },
      { name: 'aaa', isDirectory: true, size: 0 },
      { name: 'bbb.txt', isDirectory: false, size: 10 },
      { name: 'ccc', isDirectory: true, size: 0 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    const names = wrapper.findAll('.file-item').map((item) =>
      item.find('.file-name').text()
    )
    expect(names).toEqual(['aaa', 'ccc', 'bbb.txt', 'zzz.txt'])
  })

  it('shows recent projects in sidebar', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([])
    vi.mocked(workspaceApi.getRecent).mockResolvedValue({
      projects: [
        { path: 'projects/alpha', name: 'alpha', lastOpened: Date.now() },
        { path: 'projects/beta', name: 'beta', lastOpened: Date.now() },
      ],
    })

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    const sidebarItems = wrapper.findAll('.sidebar-item')
    // Home + 2 recent projects
    expect(sidebarItems.length).toBe(3)
    expect(sidebarItems[1].text()).toContain('alpha')
    expect(sidebarItems[2].text()).toContain('beta')
  })

  it('navigates to recent project via sidebar click', async () => {
    vi.mocked(fsApi.readDir)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { name: 'src', isDirectory: true, size: 0 },
      ])

    vi.mocked(workspaceApi.getRecent).mockResolvedValue({
      projects: [
        { path: 'home/user/projects/melon-gui', name: 'melon-gui', lastOpened: Date.now() },
      ],
    })

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    const sidebarItems = wrapper.findAll('.sidebar-item')
    await sidebarItems[1].trigger('click')
    await flushPromises()

    expect(fsApi.readDir).toHaveBeenLastCalledWith('home/user/projects/melon-gui')
  })

  it('navigates via path input', async () => {
    vi.mocked(fsApi.readDir)
      .mockResolvedValueOnce([
        { name: 'src', isDirectory: true, size: 0 },
      ])
      .mockResolvedValueOnce([
        { name: 'web-app', isDirectory: true, size: 0 },
      ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    const pathInput = wrapper.find('.path-input')
    await pathInput.setValue('projects')
    await pathInput.trigger('keydown.enter')
    await flushPromises()

    expect(fsApi.readDir).toHaveBeenLastCalledWith('projects')
  })

  it('refreshes directory on refresh button click', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'src', isDirectory: true, size: 0 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    const refreshBtn = wrapper.find('.tool-btn[title="刷新"]')
    await refreshBtn.trigger('click')
    await flushPromises()

    expect(fsApi.readDir).toHaveBeenCalledTimes(2)
    expect(fsApi.readDir).toHaveBeenLastCalledWith('.')
  })

  it('creates new folder and refreshes list', async () => {
    vi.mocked(fsApi.readDir)
      .mockResolvedValueOnce([
        { name: 'src', isDirectory: true, size: 0 },
      ])
      .mockResolvedValueOnce([
        { name: 'src', isDirectory: true, size: 0 },
        { name: 'new-folder', isDirectory: true, size: 0 },
      ])

    vi.mocked(fsApi.mkdir).mockResolvedValue(undefined)

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    // Click new folder button
    const newFolderBtn = wrapper.find('.tool-btn[title="新建文件夹"]')
    await newFolderBtn.trigger('click')
    await flushPromises()

    expect(wrapper.find('.new-folder-row').exists()).toBe(true)

    // Type folder name and press enter
    const newFolderInput = wrapper.find('.new-folder-input')
    await newFolderInput.setValue('new-folder')
    await newFolderInput.trigger('keydown.enter')
    await flushPromises()

    expect(fsApi.mkdir).toHaveBeenCalledWith('new-folder')
    expect(fsApi.readDir).toHaveBeenCalledTimes(2)
  })

  it('cancels new folder on escape', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'src', isDirectory: true, size: 0 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    const newFolderBtn = wrapper.find('.tool-btn[title="新建文件夹"]')
    await newFolderBtn.trigger('click')
    await flushPromises()

    expect(wrapper.find('.new-folder-row').exists()).toBe(true)

    const newFolderInput = wrapper.find('.new-folder-input')
    await newFolderInput.trigger('keydown.esc')
    await flushPromises()

    expect(wrapper.find('.new-folder-row').exists()).toBe(false)
    expect(fsApi.mkdir).not.toHaveBeenCalled()
  })

  it('filters entries via search input', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'src', isDirectory: true, size: 0 },
      { name: 'tests', isDirectory: true, size: 0 },
      { name: 'Cargo.toml', isDirectory: false, size: 128 },
      { name: 'README.md', isDirectory: false, size: 64 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    let items = wrapper.findAll('.file-item')
    expect(items.length).toBe(4)

    // Search for "src"
    const searchInput = wrapper.find('.search-input')
    await searchInput.setValue('src')
    await flushPromises()

    items = wrapper.findAll('.file-item')
    expect(items.length).toBe(1)
    expect(items[0].find('.file-name').text()).toBe('src')

    // Clear search
    await searchInput.setValue('')
    await flushPromises()

    items = wrapper.findAll('.file-item')
    expect(items.length).toBe(4)
  })

  it('keyboard navigation with arrow keys in file list', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'aaa', isDirectory: true, size: 0 },
      { name: 'bbb', isDirectory: true, size: 0 },
      { name: 'ccc', isDirectory: false, size: 128 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    const fileList = wrapper.find('.file-list')

    // Press ArrowDown to select first item
    await fileList.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.findAll('.file-item')[0].classes()).toContain('selected')

    // Press ArrowDown again to select second
    await fileList.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.findAll('.file-item')[1].classes()).toContain('selected')

    // Press ArrowUp to go back
    await fileList.trigger('keydown', { key: 'ArrowUp' })
    expect(wrapper.findAll('.file-item')[0].classes()).toContain('selected')
  })

  it('keyboard Enter navigates into selected folder', async () => {
    vi.mocked(fsApi.readDir)
      .mockResolvedValueOnce([
        { name: 'projects', isDirectory: true, size: 0 },
      ])
      .mockResolvedValueOnce([
        { name: 'web-app', isDirectory: true, size: 0 },
      ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    // Select first item
    const fileList = wrapper.find('.file-list')
    await fileList.trigger('keydown', { key: 'ArrowDown' })

    // Press Enter to navigate
    await fileList.trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(fsApi.readDir).toHaveBeenLastCalledWith('projects')
  })

  it('keyboard Backspace navigates up in file list', async () => {
    vi.mocked(fsApi.readDir)
      .mockResolvedValueOnce([
        { name: 'projects', isDirectory: true, size: 0 },
      ])
      .mockResolvedValueOnce([
        { name: 'web-app', isDirectory: true, size: 0 },
      ])
      .mockResolvedValueOnce([
        { name: 'projects', isDirectory: true, size: 0 },
      ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    // Navigate into projects
    await wrapper.find('.file-item').trigger('dblclick')
    await flushPromises()

    // Press Backspace in file list
    const fileList = wrapper.find('.file-list')
    await fileList.trigger('keydown', { key: 'Backspace' })
    await flushPromises()

    expect(fsApi.readDir).toHaveBeenLastCalledWith('.')
  })

  it('search clears via escape and returns focus to list', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'src', isDirectory: true, size: 0 },
      { name: 'tests', isDirectory: true, size: 0 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    const searchInput = wrapper.find('.search-input')
    await searchInput.setValue('src')
    await flushPromises()

    expect(wrapper.findAll('.file-item').length).toBe(1)

    await searchInput.trigger('keydown', { key: 'Escape' })
    await flushPromises()

    expect(wrapper.findAll('.file-item').length).toBe(2)
  })

  it('toggles sort on column header click', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'bbb', isDirectory: false, size: 200, modified: 1000 },
      { name: 'aaa', isDirectory: false, size: 100, modified: 2000 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    // Default sort by name ascending
    let names = wrapper.findAll('.file-item').map((item) => item.find('.file-name').text())
    expect(names).toEqual(['aaa', 'bbb'])

    // Click size header to sort by size
    const sizeHeader = wrapper.find('.header-size')
    await sizeHeader.trigger('click')
    await flushPromises()

    names = wrapper.findAll('.file-item').map((item) => item.find('.file-name').text())
    expect(names).toEqual(['aaa', 'bbb'])

    // Click size header again to reverse
    await sizeHeader.trigger('click')
    await flushPromises()

    names = wrapper.findAll('.file-item').map((item) => item.find('.file-name').text())
    expect(names).toEqual(['bbb', 'aaa'])
  })

  it('formats file sizes correctly', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'small.txt', isDirectory: false, size: 512 },
      { name: 'large.bin', isDirectory: false, size: 2048 },
      { name: 'folder', isDirectory: true, size: 0 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    const items = wrapper.findAll('.file-item')
    // Default sort: folders first, then by name
    expect(items[0].find('.file-size-cell').text()).toBe('—') // folder
    expect(items[1].find('.file-size-cell').text()).toBe('2.0 KB') // large.bin
    expect(items[2].find('.file-size-cell').text()).toBe('512 B') // small.txt
  })

  it('shows status bar with item count and selection', async () => {
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'src', isDirectory: true, size: 0 },
      { name: 'tests', isDirectory: true, size: 0 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    expect(wrapper.find('.status-bar').text()).toContain('2 个项目')

    // Select an item
    await wrapper.findAll('.file-item')[0].trigger('click')
    await flushPromises()

    expect(wrapper.find('.status-bar').text()).toContain('已选择: src')
  })

  it('normalizes Windows paths with backslashes', async () => {
    vi.mocked(fsApi.readDir)
      .mockResolvedValueOnce([
        { name: 'src', isDirectory: true, size: 0 },
      ])
      .mockResolvedValueOnce([
        { name: 'main.rs', isDirectory: false, size: 128 },
      ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    // Enter Windows-style path
    const pathInput = wrapper.find('.path-input')
    await pathInput.setValue('projects\\web-app')
    await pathInput.trigger('keydown.enter')
    await flushPromises()

    expect(fsApi.readDir).toHaveBeenLastCalledWith('projects/web-app')
  })

  it('shows root breadcrumb as slash on Linux absolute path', async () => {
    vi.mocked(fsApi.getHomeDir).mockResolvedValue('/home/user')
    vi.mocked(fsApi.getPlatform).mockResolvedValue('linux')
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'projects', isDirectory: true, size: 0 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    const segments = wrapper.findAll('.breadcrumb-segment')
    expect(segments[0].text()).toBe('/')
    expect(segments[1].text()).toBe('home')
    expect(segments[2].text()).toBe('user')
  })

  it('shows disk list and Windows-style breadcrumb on Windows', async () => {
    vi.mocked(fsApi.getHomeDir).mockResolvedValue('C:/Users/Alice')
    vi.mocked(fsApi.getPlatform).mockResolvedValue('windows')
    vi.mocked(fsApi.getDrives).mockResolvedValue(['C:', 'D:'])
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'projects', isDirectory: true, size: 0 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    // Breadcrumb should show 💻 > C: > Users > Alice
    const segments = wrapper.findAll('.breadcrumb-segment')
    expect(segments[0].text()).toBe('💻')
    expect(segments[1].text()).toBe('C:')
    expect(segments[2].text()).toBe('Users')
    expect(segments[3].text()).toBe('Alice')
  })

  it('navigates to disk list when clicking root on Windows', async () => {
    vi.mocked(fsApi.getHomeDir).mockResolvedValue('C:/Users/Alice')
    vi.mocked(fsApi.getPlatform).mockResolvedValue('windows')
    vi.mocked(fsApi.getDrives).mockResolvedValue(['C:', 'D:'])
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'projects', isDirectory: true, size: 0 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    // Click root segment (💻)
    const segments = wrapper.findAll('.breadcrumb-segment')
    await segments[0].trigger('click')
    await flushPromises()

    // Should show drives as entries
    const items = wrapper.findAll('.file-item')
    expect(items.length).toBe(2)
    expect(items[0].find('.file-name').text()).toBe('C:')
    expect(items[1].find('.file-name').text()).toBe('D:')
    expect(items[0].find('.file-icon').classes()).toContain('folder')
  })

  it('navigates into drive from disk list on Windows', async () => {
    vi.mocked(fsApi.getHomeDir).mockResolvedValue('C:/Users/Alice')
    vi.mocked(fsApi.getPlatform).mockResolvedValue('windows')
    vi.mocked(fsApi.getDrives).mockResolvedValue(['C:', 'D:'])
    vi.mocked(fsApi.readDir)
      .mockResolvedValueOnce([
        { name: 'projects', isDirectory: true, size: 0 },
      ])
      .mockResolvedValueOnce([
        { name: 'Users', isDirectory: true, size: 0 },
      ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    // Click root to go to disk list
    const segments = wrapper.findAll('.breadcrumb-segment')
    await segments[0].trigger('click')
    await flushPromises()

    // Double-click C: drive
    const items = wrapper.findAll('.file-item')
    await items[0].trigger('dblclick')
    await flushPromises()

    expect(fsApi.readDir).toHaveBeenLastCalledWith('C:/')
  })

  it('disables up button at Windows drive root', async () => {
    vi.mocked(fsApi.getHomeDir).mockResolvedValue('C:/Users/Alice')
    vi.mocked(fsApi.getPlatform).mockResolvedValue('windows')
    vi.mocked(fsApi.getDrives).mockResolvedValue(['C:', 'D:'])
    vi.mocked(fsApi.readDir).mockResolvedValue([
      { name: 'Users', isDirectory: true, size: 0 },
    ])

    const wrapper = mount(OpenFolderDialog)
    await flushPromises()

    // Navigate to C: drive root via path input
    const pathInput = wrapper.find('.path-input')
    await pathInput.setValue('C:/')
    await pathInput.trigger('keydown.enter')
    await flushPromises()

    const upBtn = wrapper.find('.tool-btn[title="上级目录"]')
    expect(upBtn.attributes('disabled')).toBeDefined()
  })
})
