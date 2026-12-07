import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import ProjectPanel from '../ProjectPanel.vue'
import ContextMenuHost from '@/components/ContextMenuHost.vue'

// Mock API modules
vi.mock('@/api/fs', () => ({
  fsApi: {
    readDir: vi.fn(),
    writeFile: vi.fn(),
    mkdir: vi.fn(),
    rm: vi.fn(),
    rename: vi.fn(),
    stat: vi.fn(),
  },
}))

vi.mock('@/api/client', () => ({
  rpcClient: {
    onNotification: vi.fn(() => vi.fn()),
    call: vi.fn(),
  },
}))

vi.mock('@/composables/useModelManager', () => ({
  modelManager: {
    handleExternalChange: vi.fn(),
  },
}))

// confirmDialog：ProjectPanel 仅用于删除确认；这里桩为「总是确认」
vi.mock('@/composables/useConfirmDialog', () => ({
  confirmDialog: vi.fn().mockResolvedValue(true),
  promptDialog: vi.fn().mockResolvedValue(''),
}))

// 面板状态缓存隔离：afterEach 卸载会触发 savePanelState，避免 filterText 等
// 状态跨用例经 restorePanelState 污染下一次挂载
vi.mock('@/composables/usePanelState', () => ({
  savePanelState: vi.fn(),
  getPanelState: vi.fn(() => null),
}))

import { fsApi } from '@/api/fs'
import { rpcClient } from '@/api/client'
import { onViewAction, onCmdAction } from '@/composables/useEventBus'
import { executeCommand } from '@/composables/useCommandRegistry'
import { closeMenu } from '@/composables/useContextMenuService'
import { snapshot, _resetContextKeysForTest } from '@/composables/useContextKeys'
import { notifications } from '@/composables/useNotifications'

/**
 * 挂载 ProjectPanel + 统一菜单 Host（真实渲染管线：openMenu → registry 求值 →
 * Teleport 浮层 → 点击 → cmd-action → executeCommand → 面板注册的 handler）。
 */
const PanelWithHost = defineComponent({
  components: { ProjectPanel, ContextMenuHost },
  props: { params: { type: Object, default: () => ({}) } },
  template: '<div><ProjectPanel :params="params" /><ContextMenuHost /></div>',
})

/** 本用例内挂载的全部 wrapper（Host 渲染共享 menuState，多个并存会成倍渲染菜单项；用后即卸） */
const mounted: VueWrapper[] = []

function mountPanel(props: { params?: Record<string, unknown> } = {}): VueWrapper {
  const wrapper = mount(PanelWithHost, {
    props: { params: { ...props.params } },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

/** ProjectPanel 组件实例（wrapper 根是 PanelWithHost，面板状态在子组件） */
function panelVm(wrapper: VueWrapper): any {
  return wrapper.findComponent(ProjectPanel).vm
}

/** 目录树桩数据 */
const mockEntries = [
  { name: 'src', isDirectory: true, size: 0 },
  { name: 'Cargo.toml', isDirectory: false, size: 100 },
  { name: 'README.md', isDirectory: false, size: 50 },
]

/** 当前 body 中统一菜单的项文案列表（浮层 Teleport 到 body） */
function menuLabels(): string[] {
  return Array.from(document.querySelectorAll('.ctx-item .ctx-item-label')).map(
    (el) => el.textContent ?? '',
  )
}

/** 在 body 菜单中点击指定文案项 */
async function clickMenuItem(label: string) {
  const el = Array.from(document.querySelectorAll('.ctx-item')).find(
    (n) => n.querySelector('.ctx-item-label')?.textContent === label,
  )
  expect(el, `菜单项「${label}」应存在（实际：${menuLabels().join('、')}）`).toBeTruthy()
  el!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await flushPromises()
}

/** 触发某名称节点的右键（TreeNode 上抛 {node, event}） */
async function rightClickNode(wrapper: VueWrapper, name: string) {
  const treeNode = wrapper.findAllComponents({ name: 'TreeNode' }).find((n: any) => n.props().node?.name === name)
  expect(treeNode, `树节点「${name}」应存在`).toBeDefined()
  treeNode!.vm.$emit('contextmenu', {
    node: treeNode!.props().node,
    event: new MouseEvent('contextmenu', { clientX: 10, clientY: 10 }),
  })
  await flushPromises()
}

let unsubBus: (() => void) | null = null

beforeEach(() => {
  vi.clearAllMocks()
  closeMenu()
  _resetContextKeysForTest()
  vi.mocked(fsApi.readDir).mockResolvedValue(mockEntries)
  // 命令分发订阅（生产由 App.vue 的 onCmdAction → executeCommand 兜底）
  unsubBus = onCmdAction((p) => void executeCommand(p.cmd, p.params))
})

afterEach(() => {
  closeMenu()
  while (mounted.length) mounted.pop()?.unmount()
  unsubBus?.()
  unsubBus = null
})

describe('ProjectPanel', () => {
  it('shows empty state when no rootPath', () => {
    const wrapper = mountPanel()
    expect(wrapper.find('.empty-state').exists()).toBe(true)
    expect(wrapper.find('.empty-title').text()).toBe('没有打开的项目')
  })

  it('shows open button in empty state', () => {
    const wrapper = mountPanel()
    expect(wrapper.find('.open-btn').exists()).toBe(true)
    expect(wrapper.find('.open-btn').text()).toBe('打开项目')
  })

  it('emits view action to open folder dialog when open button clicked', async () => {
    const wrapper = mountPanel()
    const received: any[] = []
    const off = onViewAction((p) => received.push(p))
    await wrapper.find('.open-btn').trigger('click')
    off()
    expect(received).toEqual([{ viewId: 'open-folder-dialog', action: 'open' }])
  })

  it('loads and displays file tree when rootPath is provided', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()

    expect(fsApi.readDir).toHaveBeenCalledWith('/project')
    expect(wrapper.find('.tree-content').exists()).toBe(true)

    const treeNodes = wrapper.findAllComponents({ name: 'TreeNode' })
    // Root node + 3 children entries = 4 total TreeNode components
    expect(treeNodes.length).toBe(4)
  })

  it('renders FilterInput when tree is loaded', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    expect(wrapper.findComponent({ name: 'FilterInput' }).exists()).toBe(true)
  })

  it('filters tree nodes when filter text changes', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()

    const filterInput = wrapper.findComponent({ name: 'FilterInput' })
    await filterInput.vm.$emit('update:modelValue', 'cargo')
    await nextTick()

    expect(wrapper.find('.no-results').exists()).toBe(false)
  })

  it('shows no results when filter matches nothing', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()

    const filterInput = wrapper.findComponent({ name: 'FilterInput' })
    await filterInput.vm.$emit('update:modelValue', 'xyznonexistent')
    await nextTick()

    expect(wrapper.find('.no-results').exists()).toBe(true)
    expect(wrapper.find('.no-results').text()).toBe('无匹配结果')
  })

  it('subscribes to workspace watch events on mount', async () => {
    mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    expect(rpcClient.onNotification).toHaveBeenCalledWith('workspace/fsWatchEvent', expect.any(Function))
  })

  it('emits view action when file is selected', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()

    const received: any[] = []
    const off = onViewAction((p) => received.push(p))

    const treeNodes = wrapper.findAllComponents({ name: 'TreeNode' })
    const fileNode = treeNodes.find((n) => n.props().node?.name === 'Cargo.toml')
    expect(fileNode).toBeDefined()

    await fileNode!.vm.$emit('select', {
      name: 'Cargo.toml',
      type: 'file',
      path: '/project/Cargo.toml',
      language: 'toml',
    })

    expect(received).toEqual([
      {
        viewId: 'editor',
        action: 'open',
        target: 'main',
        params: {
          title: 'Cargo.toml',
          filePath: '/project/Cargo.toml',
          language: 'toml',
        },
      },
    ])
    off()
  })

  it('handles file creation via watch event', async () => {
    mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()

    const watchHandler = vi.mocked(rpcClient.onNotification).mock.calls
      .find(([method]) => method === 'workspace/fsWatchEvent')?.[1]

    expect(watchHandler).toBeDefined()

    watchHandler!({ events: [{ kind: 'create', path: '/project/new_file.rs' }] }, {})
    expect(fsApi.readDir).toHaveBeenCalled()
  })

  it('computes rootPath from props.params.rootPath', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/my/project' } })
    await flushPromises()
    expect(fsApi.readDir).toHaveBeenCalledWith('/my/project')
    expect(wrapper.find('.tree-content').exists()).toBe(true)
  })

  it('watches for props.params.rootPath changes', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project1' } })
    await flushPromises()
    expect(fsApi.readDir).toHaveBeenCalledWith('/project1')

    vi.mocked(fsApi.readDir).mockClear()
    await wrapper.setProps({ params: { rootPath: '/project2' } })
    await flushPromises()
    expect(fsApi.readDir).toHaveBeenCalledWith('/project2')
  })
})

// ── 统一右键菜单四态等价（phase15 15B 迁移验收：文件/文件夹/根目录/空白区）──

describe('ProjectPanel context menu（统一服务四态）', () => {
  it('文件节点：打开/复制路径/重命名/删除（无新建/展开/监听项）', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    await rightClickNode(wrapper, 'Cargo.toml')

    expect(menuLabels()).toEqual(['打开', '复制路径', '重命名', '删除'])
    // 瞬时键取自 payload.node（右键不改选中态）
    expect(snapshot().resourceIsFolder).toBe(false)
    expect(snapshot().resourceIsRoot).toBe(false)
    expect(snapshot().resourcePath).toBe('/project/Cargo.toml')
    expect(panelVm(wrapper).selectedPath).toBe('')
  })

  it('文件节点「打开」→ selectFile 等价（view-action 开 editor）', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    const received: any[] = []
    const off = onViewAction((p) => received.push(p))
    await rightClickNode(wrapper, 'Cargo.toml')
    await clickMenuItem('打开')
    off()

    expect(received.some(
      (p) => p.viewId === 'editor' && p.action === 'open' && p.params?.filePath === '/project/Cargo.toml',
    )).toBe(true)
  })

  it('文件夹节点：展开/复制路径/新建×3/重命名/删除', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    await rightClickNode(wrapper, 'src')

    expect(menuLabels()).toEqual([
      '展开', '复制路径', '新建文件...', '新建文件夹...', '上传文件...', '重命名', '删除',
    ])
    expect(snapshot().resourceIsFolder).toBe(true)
    expect(snapshot().resourceIsRoot).toBe(false)
  })

  it('根目录节点：无重命名/删除（!resourceIsRoot）且无监听项', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    const treeNode = wrapper
      .findAllComponents({ name: 'TreeNode' })
      .find((n: any) => n.props().node?.path === '/project')
    expect(treeNode).toBeDefined()
    treeNode!.vm.$emit('contextmenu', {
      node: treeNode!.props().node,
      event: new MouseEvent('contextmenu', { clientX: 10, clientY: 10 }),
    })
    await flushPromises()

    expect(snapshot().resourceIsRoot).toBe(true)
    expect(menuLabels()).toEqual([
      '展开', '复制路径', '新建文件...', '新建文件夹...', '上传文件...',
    ])
  })

  it('空白区：新建×3（目标目录回退项目根）', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    await wrapper.find('.tree-content').trigger('contextmenu')
    await flushPromises()

    expect(menuLabels()).toEqual(['新建文件...', '新建文件夹...', '上传文件...'])
  })

  it('空白区「新建文件...」→ 输入弹窗目标为项目根', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    await wrapper.find('.tree-content').trigger('contextmenu')
    await flushPromises()
    await clickMenuItem('新建文件...')

    const vm = panelVm(wrapper)
    expect(vm.inputDialog.visible).toBe(true)
    expect(vm.inputDialog.action).toBe('new-file')
    // 回退到项目根目录
    expect(vm.inputDialog.targetPath).toBe('/project')
  })

  it('空白区「新建文件...」确认 → 根目录建文件', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    await wrapper.find('.tree-content').trigger('contextmenu')
    await flushPromises()
    await clickMenuItem('新建文件...')

    const vm = panelVm(wrapper)
    vm.inputDialog.value = 'main.rs'
    await vm.confirmInputDialog()
    await flushPromises()

    expect(fsApi.writeFile).toHaveBeenCalledWith('/project/main.rs', '', true)
  })

  it('空白区「新建文件夹...」确认 → 根目录建文件夹', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    await wrapper.find('.tree-content').trigger('contextmenu')
    await flushPromises()
    await clickMenuItem('新建文件夹...')

    const vm = panelVm(wrapper)
    vm.inputDialog.value = 'lib'
    await vm.confirmInputDialog()
    await flushPromises()

    expect(fsApi.mkdir).toHaveBeenCalledWith('/project/lib', true)
  })

  it('空白区「上传文件...」→ 文件选择器目标为项目根', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    const vm = panelVm(wrapper)
    const clickSpy = vi.spyOn(vm.fileInputRef, 'click').mockImplementation(() => {})
    await wrapper.find('.tree-content').trigger('contextmenu')
    await flushPromises()
    await clickMenuItem('上传文件...')

    expect(clickSpy).toHaveBeenCalled()
    expect(vm.pendingUploadDir).toBe('/project')
  })

  it('文件夹节点「重命名」→ 输入弹窗携带原名', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    await rightClickNode(wrapper, 'src')
    await clickMenuItem('重命名')

    const vm = panelVm(wrapper)
    expect(vm.inputDialog.visible).toBe(true)
    expect(vm.inputDialog.action).toBe('rename')
    expect(vm.inputDialog.targetPath).toBe('/project/src')
    expect(vm.inputDialog.value).toBe('src')
  })

  it('文件节点「删除」→ 确认后 fsApi.rm', async () => {
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    await rightClickNode(wrapper, 'Cargo.toml')
    await clickMenuItem('删除')
    await flushPromises()

    expect(fsApi.rm).toHaveBeenCalledWith('/project/Cargo.toml', false)
  })

  it('「复制路径」→ 剪贴板', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    await rightClickNode(wrapper, 'src')
    await clickMenuItem('复制路径')

    expect(writeText).toHaveBeenCalledWith('/project/src')
  })
})

// ── 监听排除（fs/watch 排除机制 L2 项目差量；phase15 预取+订阅数据流）──

describe('ProjectPanel watch exclude', () => {
  /** 挂载并右键 src 目录（挂载期预取即用 getExcludeResult） */
  async function mountAndRightClickSrc(getExcludeResult: unknown) {
    vi.mocked(rpcClient.call).mockReset()
    vi.mocked(rpcClient.call).mockResolvedValue(getExcludeResult)
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    // 挂载期预取（fetchWatchExclude）
    expect(rpcClient.call).toHaveBeenCalledWith(
      '#core-workspace',
      'workspace/getWatchExclude',
      { rootPath: '/project' },
    )
    vi.mocked(rpcClient.call).mockClear()
    await rightClickNode(wrapper, 'src')
    return wrapper
  }

  it('预取结果未排除 → 互斥显示"从监听中排除"，点击后 setWatchExclude（mode=append + 根锚定）', async () => {
    await mountAndRightClickSrc({
      effective: ['node_modules/'],
      layers: {
        builtin: ['node_modules/'],
        gitignore: [],
        global: { add: [], remove: [] },
        project: { add: [], remove: [] },
      },
    })
    expect(menuLabels()).toContain('从监听中排除')
    await clickMenuItem('从监听中排除')
    expect(rpcClient.call).toHaveBeenCalledWith(
      '#core-workspace',
      'workspace/setWatchExclude',
      { rootPath: '/project', mode: 'append', add: ['/src/'] },
    )
  })

  it('已排除目录（project.add 含根锚定 pattern）显示"取消排除"，点击后 append 到 remove', async () => {
    await mountAndRightClickSrc({
      effective: ['/src/'],
      layers: { project: { add: ['/src/'], remove: [] } },
    })
    expect(menuLabels()).toContain('取消排除')
    await clickMenuItem('取消排除')
    expect(rpcClient.call).toHaveBeenCalledWith(
      '#core-workspace',
      'workspace/setWatchExclude',
      { rootPath: '/project', mode: 'append', remove: ['/src/'] },
    )
  })

  it('内置/全局层排除的目录（effective 含非锚定 pattern）也判定为已排除', async () => {
    await mountAndRightClickSrc({
      effective: ['src/'],
      layers: { project: { add: [], remove: [] } },
    })
    expect(menuLabels()).toContain('取消排除')
  })

  it('project.remove 显式取消优先于 project.add（排除→取消排除 往返场景）', async () => {
    await mountAndRightClickSrc({
      effective: [],
      layers: { project: { add: ['/src/'], remove: ['/src/'] } },
    })
    expect(menuLabels()).toContain('从监听中排除')
  })

  it('预取失败时（结果 null）不显示监听排除项', async () => {
    vi.mocked(rpcClient.call).mockReset()
    vi.mocked(rpcClient.call).mockRejectedValue(new Error('rpc down'))
    const wrapper = mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    await rightClickNode(wrapper, 'src')
    expect(menuLabels()).not.toContain('从监听中排除')
    expect(menuLabels()).not.toContain('取消排除')
  })

  it('右键工作区根节点不显示监听排除项', async () => {
    const wrapper = await mountAndRightClickSrc({
      effective: [],
      layers: { project: { add: [], remove: [] } },
    })
    closeMenu()
    const rootTreeNode = wrapper
      .findAllComponents({ name: 'TreeNode' })
      .find((n: any) => n.props().node?.path === '/project')
    rootTreeNode!.vm.$emit('contextmenu', {
      node: rootTreeNode!.props().node,
      event: new MouseEvent('contextmenu', { clientX: 10, clientY: 10 }),
    })
    await flushPromises()
    expect(menuLabels()).not.toContain('从监听中排除')
  })

  it('setWatchExclude 失败时推送错误通知（复用现有通知机制）', async () => {
    await mountAndRightClickSrc({
      effective: [],
      layers: { project: { add: [], remove: [] } },
    })
    const before = notifications.value.length
    vi.mocked(rpcClient.call).mockClear()
    vi.mocked(rpcClient.call).mockRejectedValueOnce({ code: -32602, message: 'invalid pattern' })
    await clickMenuItem('从监听中排除')
    expect(rpcClient.call).toHaveBeenCalledWith(
      '#core-workspace',
      'workspace/setWatchExclude',
      expect.objectContaining({ mode: 'append' }),
    )
    expect(notifications.value.length).toBeGreaterThan(before)
    expect(notifications.value[0].message).toContain('失败')
  })

  it('fsWatchEvent 含 rescan 事件时放弃增量并全量刷新整树', async () => {
    mountPanel({ params: { rootPath: '/project' } })
    await flushPromises()
    const handler = vi.mocked(rpcClient.onNotification).mock.calls
      .find(([method]) => method === 'workspace/fsWatchEvent')?.[1]
    expect(handler).toBeDefined()
    const callsBefore = vi.mocked(fsApi.readDir).mock.calls.length
    handler!({ events: [{ kind: 'rescan', path: '/project' }] }, {})
    await flushPromises()
    expect(vi.mocked(fsApi.readDir).mock.calls.length).toBeGreaterThan(callsBefore)
  })

  it('订阅 watchExcludeChanged：rootPath 为当前工作区时重取本地排除结果', async () => {
    await mountAndRightClickSrc({
      effective: [],
      layers: { project: { add: [], remove: [] } },
    })
    expect(rpcClient.onNotification).toHaveBeenCalledWith(
      'workspace/watchExcludeChanged',
      expect.any(Function),
    )
    vi.mocked(rpcClient.call).mockClear()
    const handler = vi.mocked(rpcClient.onNotification).mock.calls
      .find(([method]) => method === 'workspace/watchExcludeChanged')?.[1]
    expect(handler).toBeDefined()
    handler!({ rootPath: '/project' }, {})
    await flushPromises()
    expect(rpcClient.call).toHaveBeenCalledWith(
      '#core-workspace',
      'workspace/getWatchExclude',
      { rootPath: '/project' },
    )
  })

  it('watchExcludeChanged 的 rootPath 非当前工作区时忽略', async () => {
    await mountAndRightClickSrc({
      effective: [],
      layers: { project: { add: [], remove: [] } },
    })
    vi.mocked(rpcClient.call).mockClear()
    const handler = vi.mocked(rpcClient.onNotification).mock.calls
      .find(([method]) => method === 'workspace/watchExcludeChanged')?.[1]
    expect(handler).toBeDefined()
    handler!({ rootPath: '/other/project' }, {})
    await flushPromises()
    expect(rpcClient.call).not.toHaveBeenCalled()
  })
})
