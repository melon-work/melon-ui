import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'

// Mock all child components and dependencies
vi.mock('@/components/TitleBar.vue', () => ({
  default: { name: 'TitleBar', template: '<div data-testid="title-bar">TitleBar</div>' },
}))
vi.mock('@/components/ActivityIconBar.vue', () => ({
  default: {
    name: 'ActivityIconBar',
    props: ['side', 'activeViews', 'activePluginIds'],
    template: '<div :data-testid="side + \'-icon-bar\'">IconBar</div>',
  },
}))
vi.mock('@/components/LeftPanel.vue', () => ({
  default: { name: 'LeftPanel', props: ['viewId', 'params'], template: '<div data-testid="left-panel">LeftPanel: {{ viewId }}</div>' },
}))
vi.mock('@/components/RightPanel.vue', () => ({
  default: { name: 'RightPanel', props: ['viewId', 'params'], template: '<div data-testid="right-panel">RightPanel: {{ viewId }}</div>' },
}))
vi.mock('@/components/MainArea.vue', () => ({
  default: {
    name: 'MainArea',
    props: ['tabs', 'activeTabId'],
    emits: ['activateTab', 'closeTab'],
    template: '<div data-testid="main-area">MainArea</div>',
  },
}))
vi.mock('@/components/BottomPanel.vue', () => ({
  default: { name: 'BottomPanel', props: ['leftViewId', 'rightViewId'], template: '<div data-testid="bottom-panel">BottomPanel</div>' },
}))
vi.mock('@/components/StatusBar.vue', () => ({
  default: { name: 'StatusBar', template: '<div data-testid="status-bar">StatusBar</div>' },
}))
vi.mock('@/components/DialogManager.vue', () => ({
  default: { name: 'DialogManager', props: ['dialogs'], template: '<div data-testid="dialog-manager">DialogManager</div>' },
}))
vi.mock('@/views/login/LoginView.vue', () => ({
  default: { name: 'LoginView', template: '<div data-testid="login-view">LoginView</div>' },
}))

vi.mock('@/views/boot/SplashScreen.vue', () => ({
  default: { name: 'SplashScreen', template: '<div data-testid="splash-screen">SplashScreen</div>' },
}))

vi.mock('@/composables/useBoot', async () => {
  const { reactive } = await import('vue')
  const bootState = reactive({ phase: 'booting', status: '正在连接服务...', error: '' })
  return {
    bootState,
    isDesktopMode: () => false,
    runBoot: vi.fn(async () => {
      bootState.phase = 'ready'
    }),
  }
})

vi.mock('@/theme', () => ({
  applyTheme: vi.fn(),
}))

vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: vi.fn(),
  onViewAction: vi.fn(() => vi.fn()),
  onCmdAction: vi.fn(() => vi.fn()),
  on: vi.fn(() => vi.fn()),
  emit: vi.fn(),
  emitCmdAction: vi.fn(),
  onPanelAction: vi.fn(() => vi.fn()),
}))

vi.mock('@/views/ViewRegistry', () => ({
  viewRegistry: new Map([
    ['project-panel', { id: 'project-panel', title: '项目', singleton: true, closable: true, defaultTarget: 'left' }],
    ['structure', { id: 'structure', title: '结构', singleton: true, closable: true, defaultTarget: 'right' }],
    ['wujie-plugin', { id: 'wujie-plugin', title: '插件', singleton: true, closable: true, defaultTarget: 'left' }],
    ['terminal', { id: 'terminal', title: '终端', singleton: true, closable: true, defaultTarget: 'bottom-left' }],
    ['editor', { id: 'editor', title: '编辑器', singleton: false, closable: true, defaultTarget: 'main' }],
    ['markdown-preview', { id: 'markdown-preview', title: 'Markdown 预览', singleton: false, closable: true, defaultTarget: 'main' }],
    ['welcome-page', { id: 'welcome-page', title: '欢迎', singleton: true, closable: true, defaultTarget: 'main' }],
    ['open-folder-dialog', { id: 'open-folder-dialog', title: '打开文件夹', singleton: true, closable: true, defaultTarget: 'dialog' }],
    // 与 project-panel 共用左槽（左槽被占时 project-panel params 进暂存池的回归用例）
    ['water-sessions', { id: 'water-sessions', title: '会话', singleton: true, closable: true, defaultTarget: 'left' }],
  ]),
}))

vi.mock('@/api/client', () => ({
  authState: { isAuthenticated: true, isConnected: false, isReady: false, isConnecting: false },
  rpcClient: {
    call: vi.fn().mockResolvedValue({ capabilities: {} }),
    onNotification: vi.fn(() => vi.fn()),
    dispatchNotification: vi.fn(),
  },
}))

vi.mock('@/composables/useLspClient', () => ({
  lspClient: {
    bindEvents: vi.fn(),
    initialize: vi.fn().mockResolvedValue(undefined),
    reinitialize: vi.fn().mockResolvedValue(undefined),
    reinitializeAll: vi.fn().mockResolvedValue(undefined),
    shutdown: vi.fn().mockResolvedValue(undefined),
    shutdownAll: vi.fn().mockResolvedValue(undefined),
    ensureLanguageInitialized: vi.fn().mockResolvedValue(undefined),
    isReady: vi.fn(() => false),
    getLangStates: vi.fn(() => ({})),
  },
}))

vi.mock('@/composables/usePluginManager', () => ({
  usePluginManager: () => ({
    initPlugins: vi.fn(),
    registerBackendPluginContributions: vi.fn().mockResolvedValue(undefined),
    // App.vue 面板尺寸上下文用（wujie 面板 preferred 尺寸按 pluginId 查插件仓库）
    getPluginById: () => undefined,
  }),
}))

const confirmMock = vi.hoisted(() => ({ resolve: true as boolean, lastOpts: undefined as any }))
vi.mock('@/composables/useConfirmDialog', () => ({
  confirmDialog: (opts: any) => { confirmMock.lastOpts = opts; return Promise.resolve(confirmMock.resolve) },
  // ConfirmDialogHost 依赖（真实组件经此 mock 模块导入）
  useConfirmDialog: () => ({ state: { visible: false }, onConfirm() {}, onCancel() {} }),
}))

vi.mock('@/composables/useModelManager', () => {
  return {
    modelManager: {
      activateTab: vi.fn(),
      registerTab: vi.fn(),
      openTab: vi.fn(),
      closeTab: vi.fn().mockResolvedValue(true),
      closeAllTabs: vi.fn().mockResolvedValue(true),
      saveActive: vi.fn().mockResolvedValue(true),
      reset: vi.fn(),
      resetForWorkspaceSwitch: vi.fn(),
      triggerEditorAction: vi.fn(),
      tabDataMap: { value: new Map() },
      activeTabId: { value: null },
      activeViewId: { value: null },
      getViewData: vi.fn().mockReturnValue(null),
      switchModel: vi.fn(),
      onEditorContentChanged: vi.fn(),
      handleExternalChange: vi.fn(),
      modelPool: new Map(),
    },
    unsavedDialogState: {
      visible: false,
      filePath: '',
      fileName: '',
      resolve: null,
      value: {
        visible: false,
        filePath: '',
        fileName: '',
        resolve: null,
      },
    },
    externalChangeDialogState: {
      visible: false,
      filePath: '',
      fileName: '',
      resolve: null,
      value: {
        visible: false,
        filePath: '',
        fileName: '',
        resolve: null,
      },
    },
  }
})

vi.mock('@/api/workspace', () => ({
  workspaceApi: {
    close: vi.fn().mockResolvedValue(undefined),
    getInfo: vi.fn().mockResolvedValue(null),
    getOpenDocuments: vi.fn().mockResolvedValue({ documents: [] }),
    load: vi.fn().mockResolvedValue({ rootPath: '/learn2', name: 'learn2', isOpen: true }),
    openFolder: vi.fn().mockResolvedValue({ rootPath: '/learn2', name: 'learn2', isOpen: true }),
    getRecent: vi.fn().mockResolvedValue({ projects: [] }),
  },
}))

import { authState, rpcClient } from '@/api/client'
import { bootState } from '@/composables/useBoot'
import { modelManager } from '@/composables/useModelManager'
import { workspaceApi } from '@/api/workspace'
import { emitViewAction } from '@/composables/useEventBus'
import { confirmWorkspaceSwitch, switchWorkspace } from '@/composables/useWorkspaceSwitch'
import { executeCommand } from '@/composables/useCommandRegistry'

// Dynamically import App.vue after mocks are set up
const App = (await import('@/App.vue')).default

describe('App.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // 确认框 mock 状态复位（切换器用例会置 resolve=false，防泄漏到后续用例）
    confirmMock.resolve = true
    confirmMock.lastOpts = undefined
    authState.isAuthenticated = true
    authState.isConnected = false
    bootState.phase = 'ready'
    vi.mocked(workspaceApi.getInfo).mockResolvedValue(null)
    vi.mocked(workspaceApi.getOpenDocuments).mockResolvedValue({ documents: [] })
  })

  it('shows splash while booting (before login/IDE)', () => {
    bootState.phase = 'booting'
    const wrapper = mount(App)
    expect(wrapper.find('[data-testid="splash-screen"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="login-view"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="title-bar"]').exists()).toBe(false)
  })

  it('shows LoginView when not authenticated', () => {
    authState.isAuthenticated = false
    const wrapper = mount(App)
    expect(wrapper.find('[data-testid="login-view"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="title-bar"]').exists()).toBe(false)
  })

  it('shows main layout when authenticated', () => {
    const wrapper = mount(App)
    expect(wrapper.find('[data-testid="title-bar"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="left-icon-bar"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="main-area"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="status-bar"]').exists()).toBe(true)
  })

  it('挂载时连接未就绪：不发 config/get（bar 偏好等连接就绪后再加载）', async () => {
    // 回归：main.ts 同一 tick 先 new WebSocket（仍 CONNECTING）再 mount，rpcClient.call()
    // 对非 OPEN 立即拒绝——冷启动三条 `config/get: WebSocket not connected` 的来源
    authState.isReady = false
    mount(App)
    await flushPromises()

    const sections = vi
      .mocked(rpcClient.call)
      .mock.calls.filter(([, method]) => method === 'config/get')
      .map(([, , params]) => params?.section)
    expect(sections).toEqual([])
  })

  it('启动默认收起左/右/底部面板（首屏聚焦欢迎页）', () => {
    const wrapper = mount(App)
    // 启动不展开面板：各面板 viewId 均为 null，项目/结构/终端经图标栏按需打开
    expect(wrapper.findComponent({ name: 'LeftPanel' }).props('viewId')).toBeNull()
    expect(wrapper.findComponent({ name: 'RightPanel' }).props('viewId')).toBeNull()
    const bottomPanel = wrapper.findComponent({ name: 'BottomPanel' })
    expect(bottomPanel.props('leftViewId')).toBeNull()
    expect(bottomPanel.props('rightViewId')).toBeNull()
  })

  it('renders MainArea with welcome tab by default', () => {
    const wrapper = mount(App)
    const mainArea = wrapper.findComponent({ name: 'MainArea' })
    expect(mainArea.exists()).toBe(true)
    expect(mainArea.props('tabs').length).toBe(1)
    expect(mainArea.props('tabs')[0].viewId).toBe('welcome-page')
    expect(mainArea.props('activeTabId')).toBe('welcome-page')
  })

  it('activates tab when MainArea emits activateTab', async () => {
    const wrapper = mount(App)
    const mainArea = wrapper.findComponent({ name: 'MainArea' })

    await mainArea.vm.$emit('activateTab', 'welcome-page')

    expect(modelManager.activateTab).toHaveBeenCalledWith('welcome-page')
  })

  it('closes tab when MainArea emits closeTab', async () => {
    const wrapper = mount(App)
    const mainArea = wrapper.findComponent({ name: 'MainArea' })

    await mainArea.vm.$emit('closeTab', 'welcome-page')
    await flushPromises()

    expect(modelManager.closeTab).toHaveBeenCalledWith('welcome-page')
  })

  it('calls saveActive on Ctrl+S', async () => {
    mount(App)

    const event = new KeyboardEvent('keydown', { ctrlKey: true, key: 's' })
    window.dispatchEvent(event)
    await flushPromises()

    expect(modelManager.saveActive).toHaveBeenCalled()
  })

  it('handles save command', async () => {
    const { onCmdAction } = await import('@/composables/useEventBus')
    mount(App)

    // Get the registered command handler
    const cmdHandler = vi.mocked(onCmdAction).mock.calls[0]?.[0]
    expect(cmdHandler).toBeDefined()

    if (cmdHandler) {
      await cmdHandler({ cmd: 'save' })
      expect(modelManager.saveActive).toHaveBeenCalled()
    }
  })

  it('handles undo command', async () => {
    const { onCmdAction } = await import('@/composables/useEventBus')
    mount(App)

    const cmdHandler = vi.mocked(onCmdAction).mock.calls[0]?.[0]
    if (cmdHandler) {
      await cmdHandler({ cmd: 'undo' })
      expect(modelManager.triggerEditorAction).toHaveBeenCalledWith('undo')
    }
  })

  it('handles redo command', async () => {
    const { onCmdAction } = await import('@/composables/useEventBus')
    mount(App)

    const cmdHandler = vi.mocked(onCmdAction).mock.calls[0]?.[0]
    if (cmdHandler) {
      await cmdHandler({ cmd: 'redo' })
      expect(modelManager.triggerEditorAction).toHaveBeenCalledWith('redo')
    }
  })

  it('handles close-project command', async () => {
    const { onCmdAction } = await import('@/composables/useEventBus')
    mount(App)

    const cmdHandler = vi.mocked(onCmdAction).mock.calls[0]?.[0]
    if (cmdHandler) {
      await cmdHandler({ cmd: 'close-project' })
      expect(workspaceApi.close).toHaveBeenCalled()
    }
  })

  it('handles find command', async () => {
    const { onCmdAction } = await import('@/composables/useEventBus')
    mount(App)

    const cmdHandler = vi.mocked(onCmdAction).mock.calls[0]?.[0]
    if (cmdHandler) {
      await cmdHandler({ cmd: 'find' })
      expect(modelManager.triggerEditorAction).toHaveBeenCalledWith('actions.find')
    }
  })

  it('handles replace command', async () => {
    const { onCmdAction } = await import('@/composables/useEventBus')
    mount(App)

    const cmdHandler = vi.mocked(onCmdAction).mock.calls[0]?.[0]
    if (cmdHandler) {
      await cmdHandler({ cmd: 'replace' })
      // id 对照 Monaco findModel.js FIND_IDS.StartFindReplaceAction（无尾冒号）：
      // 旧断言曾随实现固化带冒号笔误，editor.trigger 对未知 id 静默 no-op
      expect(modelManager.triggerEditorAction).toHaveBeenCalledWith('editor.action.startFindReplaceAction')
    }
  })

  it('prevents default on Ctrl+S', () => {
    mount(App)

    const event = new KeyboardEvent('keydown', { ctrlKey: true, key: 's', cancelable: true })
    const preventDefaultSpy = vi.spyOn(event, 'preventDefault')
    window.dispatchEvent(event)

    expect(preventDefaultSpy).toHaveBeenCalled()
    preventDefaultSpy.mockRestore()
  })

  it('does not auto-restore workspace on ready (shows welcome page, no load)', async () => {
    // 启动/登录后不再自动恢复工作区（修复"启动自动恢复卡死工作区导致死循环"）
    authState.isConnected = true
    authState.isReady = true
    vi.mocked(workspaceApi.getInfo).mockResolvedValue({ isOpen: true, rootPath: '/learn2' } as any)
    vi.mocked(workspaceApi.getOpenDocuments).mockResolvedValue({
      documents: [{ path: '/learn2/README.md', language: 'markdown' }],
    } as any)

    const wrapper = mount(App)
    await flushPromises()

    // 主标签区仅 welcome-page，未自动恢复文档
    const mainArea = wrapper.findComponent({ name: 'MainArea' })
    expect(mainArea.props('tabs')).toHaveLength(1)
    expect(mainArea.props('tabs')[0].viewId).toBe('welcome-page')
    // 不应调用 getOpenDocuments 自动恢复
    expect(workspaceApi.getOpenDocuments).not.toHaveBeenCalled()
  })

  it('restores documents when workspace:load event fires with restore=true', async () => {
    vi.mocked(workspaceApi.load).mockResolvedValue({ rootPath: '/learn2', name: 'learn2', isOpen: true })
    vi.mocked(workspaceApi.getOpenDocuments).mockResolvedValue({
      documents: [
        { path: '/learn2/README.md', language: 'markdown' },
        { path: '/learn2/src/main.rs', language: 'rust' },
      ],
    } as any)

    mount(App)
    await flushPromises()

    // 从 on() mock 中捕获 workspace:load 处理器（欢迎页点击最近工作区时触发）
    const { on } = await import('@/composables/useEventBus')
    const loadCall = vi.mocked(on).mock.calls.find((c: any[]) => c[0] === 'workspace:load')
    expect(loadCall).toBeDefined()
    const handler = loadCall![1] as (p: { rootPath: string; restore: boolean }) => Promise<void>
    await handler({ rootPath: '/learn2', restore: true })
    await flushPromises()

    expect(workspaceApi.load).toHaveBeenCalledWith('/learn2', true)
    expect(modelManager.openTab).toHaveBeenCalledWith(
      'markdown-preview:/learn2/README.md',
      'markdown-preview',
      { filePath: '/learn2/README.md', language: 'markdown', title: 'README.md' },
    )
    expect(modelManager.openTab).toHaveBeenCalledWith(
      'editor:/learn2/src/main.rs',
      'editor',
      { filePath: '/learn2/src/main.rs', language: 'rust', title: 'main.rs' },
    )
  })
  it('handles view-action to open panel with params', async () => {
    const { onViewAction } = await import('@/composables/useEventBus')
    const wrapper = mount(App)

    const viewHandler = vi.mocked(onViewAction).mock.calls[0]?.[0]
    expect(viewHandler).toBeDefined()

    if (viewHandler) {
      await viewHandler({
        viewId: 'project-panel',
        action: 'open',
        target: 'left',
        params: { rootPath: '/home/user/project' },
      })
      await nextTick()

      const leftPanel = wrapper.findComponent({ name: 'LeftPanel' })
      expect(leftPanel.props('viewId')).toBe('project-panel')
      expect(leftPanel.props('params')).toEqual({ rootPath: '/home/user/project' })
    }
  })

  // ── 工作区切换：未保存确认只在有 dirty 项目 tab 时弹（无 dirty 不打扰）──
  it('switch workspace without dirty tabs: no confirm dialog, switch proceeds', async () => {
    const { onViewAction } = await import('@/composables/useEventBus')
    const wrapper = mount(App)
    const viewHandler = vi.mocked(onViewAction).mock.calls[0]?.[0]
    expect(viewHandler).toBeDefined()
    if (!viewHandler) return

    await viewHandler({ viewId: 'project-panel', action: 'open', target: 'left', params: { rootPath: '/first/project' } })
    await nextTick()
    confirmMock.lastOpts = null

    await viewHandler({ viewId: 'project-panel', action: 'open', target: 'left', params: { rootPath: '/second/project' } })
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))
    // 无未保存改动：不弹确认（tabDataMap 空——App.spec mock 面），直接切换
    expect(confirmMock.lastOpts).toBeNull()
    expect(wrapper.findComponent({ name: 'LeftPanel' }).props('params')).toEqual({ rootPath: '/second/project' })
  })

  // ── 可 await 的工作区切换器（设计 §3.4）──
  it('工作区切换器已注册：App 挂载后 confirmWorkspaceSwitch 可 await（无工作区直接 true）', async () => {
    mount(App)
    await expect(confirmWorkspaceSwitch('/somewhere/else')).resolves.toBe(true)
  })

  it('切换器：有脏项目 tab 且用户取消确认时不调用 openFolder（未发任何 RPC）', async () => {
    const { on, onViewAction } = await import('@/composables/useEventBus')
    const wrapper = mount(App)
    const viewHandler = vi.mocked(onViewAction).mock.calls[0]?.[0]
    expect(viewHandler).toBeDefined()
    if (!viewHandler) return

    // 打开首个工作区（首次：无旧工作区不询问）
    await viewHandler({ viewId: 'project-panel', action: 'open', target: 'left', params: { rootPath: '/first' } })
    await nextTick()

    // 经 workspace:load 恢复文档 tab（restore 路径向 mainTabState 推入项目绑定 tab）
    modelManager.tabDataMap.value.clear()
    vi.mocked(workspaceApi.load).mockResolvedValue({ rootPath: '/first', name: 'first', isOpen: true })
    vi.mocked(workspaceApi.getOpenDocuments).mockResolvedValue({
      documents: [{ path: '/first/main.rs', language: 'rust' }],
    } as any)
    const loadCall = vi.mocked(on).mock.calls.find((c: any[]) => c[0] === 'workspace:load')
    expect(loadCall).toBeDefined()
    await loadCall![1]({ rootPath: '/first', restore: true })
    await flushPromises()

    // 标记该 tab 有未保存改动
    modelManager.tabDataMap.value.set('editor:/first/main.rs', { modified: true } as any)

    confirmMock.resolve = false
    const ok = await switchWorkspace('/second')
    expect(ok).toBe(false)
    expect(workspaceApi.openFolder).not.toHaveBeenCalled()
    // 取消后：面板 params 保持原工作区不动
    expect(wrapper.findComponent({ name: 'LeftPanel' }).props('params')).toEqual({ rootPath: '/first' })
  })

  it('左槽被其他视图占用（project-panel params 在暂存池）时仍识别当前工作区：切换前询问未保存', async () => {
    const { on, onViewAction } = await import('@/composables/useEventBus')
    mount(App)
    const viewHandler = vi.mocked(onViewAction).mock.calls[0]?.[0]
    expect(viewHandler).toBeDefined()
    if (!viewHandler) return

    await viewHandler({ viewId: 'project-panel', action: 'open', target: 'left', params: { rootPath: '/first' } })
    await nextTick()
    modelManager.tabDataMap.value.clear()
    vi.mocked(workspaceApi.load).mockResolvedValue({ rootPath: '/first', name: 'first', isOpen: true })
    vi.mocked(workspaceApi.getOpenDocuments).mockResolvedValue({
      documents: [{ path: '/first/main.rs', language: 'rust' }],
    } as any)
    const loadCall = vi.mocked(on).mock.calls.find((c: any[]) => c[0] === 'workspace:load')
    await loadCall![1]({ rootPath: '/first', restore: true })
    await flushPromises()
    modelManager.tabDataMap.value.set('editor:/first/main.rs', { modified: true } as any)

    // 左槽切到 water 会话侧栏：project-panel 的 params 被移入暂存池
    await viewHandler({ viewId: 'water-sessions', action: 'toggle', target: 'left' })
    await nextTick()

    // ① 切换器路径：仍须识别出当前工作区 /first 并询问（原实现只看槽位 params → 误判无工作区）
    confirmMock.lastOpts = null
    confirmMock.resolve = false
    await expect(switchWorkspace('/second')).resolves.toBe(false)
    expect(confirmMock.lastOpts).not.toBeNull()
    expect(workspaceApi.openFolder).not.toHaveBeenCalled()

    // ② 事件路径（handlePanelAction 原有分支）同样询问：取消则不切换、不重置
    confirmMock.lastOpts = null
    await viewHandler({ viewId: 'project-panel', action: 'open', target: 'left', params: { rootPath: '/second' } })
    await flushPromises()
    expect(confirmMock.lastOpts).not.toBeNull()
    expect(modelManager.resetForWorkspaceSwitch).not.toHaveBeenCalled()
  })

  it('切换器：confirmed 切换时调用 openFolder 并更新面板（switchConfirmed 不落 params）', async () => {
    const wrapper = mount(App)
    vi.mocked(workspaceApi.openFolder).mockResolvedValue({ rootPath: '/second', name: 'second', isOpen: true })
    confirmMock.lastOpts = null

    const ok = await switchWorkspace('/second', { confirmed: true })
    await flushPromises()

    expect(ok).toBe(true)
    expect(confirmMock.lastOpts).toBeNull() // confirmed：不再询问
    expect(workspaceApi.openFolder).toHaveBeenCalledWith('/second')
    const leftPanel = wrapper.findComponent({ name: 'LeftPanel' })
    expect(leftPanel.props('viewId')).toBe('project-panel')
    // 内部协议字段 switchConfirmed 已剔除，面板只拿到 rootPath
    expect(leftPanel.props('params')).toEqual({ rootPath: '/second' })
  })

  it('new-project 命令处理器已注册（打开 new-project 对话框）', async () => {
    mount(App)

    await executeCommand('new-project')

    expect(emitViewAction).toHaveBeenCalledWith({ viewId: 'new-project', action: 'open' })
  })

  it('updates panel params when re-opening same panel with new params', async () => {
    const { onViewAction } = await import('@/composables/useEventBus')
    const wrapper = mount(App)

    const viewHandler = vi.mocked(onViewAction).mock.calls[0]?.[0]
    expect(viewHandler).toBeDefined()

    if (viewHandler) {
      // First open
      await viewHandler({
        viewId: 'project-panel',
        action: 'open',
        target: 'left',
        params: { rootPath: '/first/project' },
      })
      await nextTick()

      // Re-open with different params
      await viewHandler({
        viewId: 'project-panel',
        action: 'open',
        target: 'left',
        params: { rootPath: '/second/project' },
      })
      await nextTick()
      // 切换工作区链路经 handlePanelAction(async) 的选择性别重置（含微任务边界）
      await new Promise((r) => setTimeout(r, 0))

      const leftPanel = wrapper.findComponent({ name: 'LeftPanel' })
      expect(leftPanel.props('viewId')).toBe('project-panel')
      expect(leftPanel.props('params')).toEqual({ rootPath: '/second/project' })
    }
  })

  it('切换到不同视图时清掉旧视图 params（wujie 插件面板的 title 不再残留）', async () => {
    const { onViewAction } = await import('@/composables/useEventBus')
    const wrapper = mount(App)

    const viewHandler = vi.mocked(onViewAction).mock.calls[0]?.[0]
    expect(viewHandler).toBeDefined()

    if (viewHandler) {
      const rightPanel = wrapper.findComponent({ name: 'RightPanel' })

      // 打开 wujie 插件面板（params.title 为插件名，共用 viewId wujie-plugin）
      await viewHandler({
        viewId: 'wujie-plugin',
        action: 'toggle',
        target: 'right',
        params: { title: '移动端', pluginId: 'cloud-tunnel/settings' },
      })
      await nextTick()
      expect(rightPanel.props('viewId')).toBe('wujie-plugin')
      expect(rightPanel.props('params')).toEqual({ title: '移动端', pluginId: 'cloud-tunnel/settings' })

      // 点静态图标切到 structure（toggle 不带 params）→ 旧 params 应被清掉，
      // 否则 RightPanel 的 params?.title 优先级会盖住 structure 的注册表标题
      await viewHandler({ viewId: 'structure', action: 'toggle', target: 'right' })
      await nextTick()
      expect(rightPanel.props('viewId')).toBe('structure')
      expect(rightPanel.props('params')).toBeUndefined()

      // 面板收起后再切到其他静态视图同样不残留：
      // 重开 wujie-plugin → 收起（params 保留）→ 切 structure（面板已收起）
      await viewHandler({
        viewId: 'wujie-plugin',
        action: 'toggle',
        target: 'right',
        params: { title: '移动端', pluginId: 'cloud-tunnel/settings' },
      })
      await viewHandler({
        viewId: 'wujie-plugin',
        action: 'toggle',
        target: 'right',
        params: { title: '移动端', pluginId: 'cloud-tunnel/settings' },
      })
      await viewHandler({ viewId: 'structure', action: 'toggle', target: 'right' })
      await nextTick()
      expect(rightPanel.props('viewId')).toBe('structure')
      expect(rightPanel.props('params')).toBeUndefined()
    }
  })

  it('同一视图收起再展开仍保留 params（恢复状态语义不受清残留影响）', async () => {
    const { onViewAction } = await import('@/composables/useEventBus')
    const wrapper = mount(App)

    const viewHandler = vi.mocked(onViewAction).mock.calls[0]?.[0]
    expect(viewHandler).toBeDefined()

    if (viewHandler) {
      const leftPanel = wrapper.findComponent({ name: 'LeftPanel' })

      await viewHandler({
        viewId: 'project-panel',
        action: 'open',
        target: 'left',
        params: { rootPath: '/keep/project' },
      })
      await nextTick()
      expect(leftPanel.props('params')).toEqual({ rootPath: '/keep/project' })

      // 图标 toggle 收起（不带 params）→ params 保留
      await viewHandler({ viewId: 'project-panel', action: 'toggle', target: 'left' })
      await nextTick()
      expect(leftPanel.props('viewId')).toBeNull()

      // 再点图标展开（不带 params）→ rootPath 恢复
      await viewHandler({ viewId: 'project-panel', action: 'toggle', target: 'left' })
      await nextTick()
      expect(leftPanel.props('viewId')).toBe('project-panel')
      expect(leftPanel.props('params')).toEqual({ rootPath: '/keep/project' })
    }
  })
})
