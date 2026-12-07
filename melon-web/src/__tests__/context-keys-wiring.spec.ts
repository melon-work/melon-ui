// 上下文键持续键接线测试（phase15 15A）
//
// 设计依据：未公开的设计文档 §6/§7
// 覆盖四个持续键的接线点：
//   tabCount        —— App.vue watch mainTabState.tabs.length（挂载 App 验证）
//   connected       —— App.vue watch authState.isConnected（reactive mock authState）
//   activeTabDirty  —— useModelManager watch（真实单例 + setTabModified）
//   isGitRepo       —— useGit.applyStatus（mock gitApi.initialize）
// 瞬时键（resource*）在 15B ProjectPanel 迁移的测试中覆盖。

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

// ── App.vue 子组件/依赖 mock（取自 App.spec.ts 的成熟组合） ──

vi.mock('@/components/TitleBar.vue', () => ({
  default: { name: 'TitleBar', template: '<div />' },
}))
vi.mock('@/components/ActivityIconBar.vue', () => ({
  default: { name: 'ActivityIconBar', props: ['side', 'activeViews', 'activePluginIds'], template: '<div />' },
}))
vi.mock('@/components/LeftPanel.vue', () => ({
  default: { name: 'LeftPanel', props: ['viewId', 'params'], template: '<div />' },
}))
vi.mock('@/components/RightPanel.vue', () => ({
  default: { name: 'RightPanel', props: ['viewId', 'params'], template: '<div />' },
}))
vi.mock('@/components/MainArea.vue', () => ({
  default: {
    name: 'MainArea',
    props: ['tabs', 'activeTabId'],
    emits: ['activateTab', 'closeTab'],
    template: '<div />',
  },
}))
vi.mock('@/components/BottomPanel.vue', () => ({
  default: { name: 'BottomPanel', props: ['leftViewId', 'rightViewId'], template: '<div />' },
}))
vi.mock('@/components/StatusBar.vue', () => ({
  default: { name: 'StatusBar', template: '<div />' },
}))
vi.mock('@/components/DialogManager.vue', () => ({
  default: { name: 'DialogManager', props: ['dialogs'], template: '<div />' },
}))
vi.mock('@/components/ModalDialog.vue', () => ({
  default: { name: 'ModalDialog', props: ['dialog'], template: '<div />' },
}))
vi.mock('@/components/ConfirmDialogHost.vue', () => ({
  default: { name: 'ConfirmDialogHost', template: '<div />' },
}))
vi.mock('@/components/SplitterHandle.vue', () => ({
  default: { name: 'SplitterHandle', template: '<div />' },
}))
vi.mock('@/components/NotificationToast.vue', () => ({
  default: { name: 'NotificationToast', template: '<div />' },
}))
vi.mock('@/views/login/LoginView.vue', () => ({
  default: { name: 'LoginView', template: '<div />' },
}))
vi.mock('@/views/boot/SplashScreen.vue', () => ({
  default: { name: 'SplashScreen', template: '<div />' },
}))

vi.mock('@/composables/useBoot', async () => {
  const { reactive } = await import('vue')
  const bootState = reactive({ phase: 'ready', status: '', error: '' })
  return { bootState, isDesktopMode: () => false, runBoot: vi.fn(async () => {}) }
})

vi.mock('@/theme', () => ({ applyTheme: vi.fn() }))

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
    ['welcome-page', { id: 'welcome-page', title: '欢迎', singleton: true, closable: true, defaultTarget: 'main' }],
  ]),
}))

// authState 用 reactive mock：connected 键的 watch 需要真实响应性（普通对象 mock 不触发 watch）
vi.mock('@/api/client', async () => {
  const { reactive } = await import('vue')
  return {
    authState: reactive({
      isAuthenticated: true,
      isConnected: false,
      isReady: false,
      isConnecting: false,
    }),
    rpcClient: {
      call: vi.fn().mockResolvedValue({ capabilities: {} }),
      onNotification: vi.fn(() => vi.fn()),
      dispatchNotification: vi.fn(),
    },
  }
})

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

vi.mock('@/api/workspace', () => ({
  workspaceApi: {
    close: vi.fn().mockResolvedValue(undefined),
    getInfo: vi.fn().mockResolvedValue(null),
    getOpenDocuments: vi.fn().mockResolvedValue({ documents: [] }),
    load: vi.fn().mockResolvedValue(null),
    openFolder: vi.fn().mockResolvedValue(null),
    getRecent: vi.fn().mockResolvedValue({ projects: [] }),
    documentOpened: vi.fn().mockResolvedValue({ documentId: 'doc-1' }),
  },
}))

// git：mock gitApi，让 useGit.applyStatus 走 initialize 路径（isGitRepo 接线点）
vi.mock('@/api/git', () => ({
  gitApi: {
    initialize: vi.fn().mockResolvedValue({
      isRepo: true,
      branch: 'main',
      ahead: 0,
      behind: 0,
      statusMap: {},
      changesCount: 0,
    }),
    getStatus: vi.fn().mockResolvedValue(null),
  },
  onGitStatusChanged: vi.fn(() => vi.fn()),
}))

import { authState } from '@/api/client'
import { gitApi } from '@/api/git'
import { modelManager } from '@/composables/useModelManager'
import { useGit } from '@/composables/useGit'
import { getContext, _resetContextKeysForTest } from '@/composables/useContextKeys'

const App = (await import('@/App.vue')).default

describe('上下文键持续键接线（15A）', () => {
  beforeEach(() => {
    _resetContextKeysForTest()
    vi.clearAllMocks()
  })

  it('tabCount：初始即存在（immediate）', async () => {
    const wrapper = mount(App, { attachTo: document.body })
    await nextTick()
    // 欢迎页 tab：初始 tabs.length = 1
    expect(getContext('tabCount')).toBe(1)
    wrapper.unmount()
  })

  it('connected：随 authState.isConnected 变化', async () => {
    const wrapper = mount(App, { attachTo: document.body })
    await nextTick()
    expect(getContext('connected')).toBe(false)
    authState.isConnected = true
    await nextTick()
    expect(getContext('connected')).toBe(true)
    authState.isConnected = false
    await nextTick()
    expect(getContext('connected')).toBe(false)
    wrapper.unmount()
  })

  it('activeTabDirty：随 setTabModified 与激活 tab 切换（权威源 tabDataMap）', async () => {
    const wrapper = mount(App, { attachTo: document.body })
    await nextTick()

    // 非 editor 视图的 openTab 是纯状态操作（不触碰 fsApi/monaco）。
    // 注：watch 源是布尔表达式，未修改 tab 间切换（false→false）不触发回调——
    // 生产无影响（immediate 已置初值 false），断言从首次真值翻转开始。
    await modelManager.openTab('wiring-t1', 'welcome-page', {})
    expect(modelManager.activeTabId.value).toBe('wiring-t1')
    modelManager.setTabModified('wiring-t1', true)
    await nextTick()
    expect(getContext('activeTabDirty')).toBe(true)

    modelManager.setTabModified('wiring-t1', false)
    await nextTick()
    expect(getContext('activeTabDirty')).toBe(false)

    // 非激活 tab 变脏不影响键；切换激活后键随权威源重算
    await modelManager.openTab('wiring-t2', 'welcome-page', {})
    modelManager.setTabModified('wiring-t1', true)
    await nextTick()
    expect(getContext('activeTabDirty')).toBe(false)
    modelManager.activateTab('wiring-t1')
    await nextTick()
    expect(getContext('activeTabDirty')).toBe(true)

    // 清场：切回 t2 并复位
    modelManager.setTabModified('wiring-t1', false)
    modelManager.activateTab('wiring-t2')
    wrapper.unmount()
  })

  it('isGitRepo：随 useGit.applyStatus（initialize 触发）', async () => {
    const wrapper = mount(App, { attachTo: document.body })
    const git = useGit()
    await git.initialize('/fake/root')
    expect(gitApi.initialize).toHaveBeenCalledWith('/fake/root')
    expect(getContext('isGitRepo')).toBe(true)
    wrapper.unmount()
  })
})
