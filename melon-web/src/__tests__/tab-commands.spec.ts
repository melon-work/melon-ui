// tab 命令测试（phase15 15B）：closeTab/closeOtherTabs/closeRightTabs/copyTabPath
//
// 设计依据：未公开的设计文档 §7 —— closeOtherTabs/closeRightTabs handler
// 关闭集合正确 + dirty tab 确认逻辑复用（modelManager.closeTab 的未保存确认）。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

// ── App.vue 子组件/依赖 mock（App.spec.ts 成熟组合） ──

vi.mock('@/components/TitleBar.vue', () => ({ default: { name: 'TitleBar', template: '<div />' } }))
vi.mock('@/components/ActivityIconBar.vue', () => ({
  default: { name: 'ActivityIconBar', props: ['side', 'activeViews', 'activePluginIds'], template: '<div />' },
}))
vi.mock('@/components/LeftPanel.vue', () => ({
  default: { name: 'LeftPanel', props: ['viewId', 'params'], template: '<div />' },
}))
vi.mock('@/components/RightPanel.vue', () => ({
  default: { name: 'RightPanel', props: ['viewId', 'params'], template: '<div />' },
}))
// MainArea：经 data 属性暴露 tabs/activeTabId 供断言
vi.mock('@/components/MainArea.vue', () => ({
  default: {
    name: 'MainArea',
    props: ['tabs', 'activeTabId'],
    emits: ['activateTab', 'closeTab'],
    template: `<div data-testid="main-area" :data-tab-ids="(tabs||[]).map(t=>t.id).join('|')" :data-active="activeTabId" />`,
  },
}))
vi.mock('@/components/BottomPanel.vue', () => ({
  default: { name: 'BottomPanel', props: ['leftViewId', 'rightViewId'], template: '<div />' },
}))
vi.mock('@/components/StatusBar.vue', () => ({ default: { name: 'StatusBar', template: '<div />' } }))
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
vi.mock('@/components/ContextMenuHost.vue', () => ({
  default: { name: 'ContextMenuHost', template: '<div />' },
}))
vi.mock('@/views/login/LoginView.vue', () => ({ default: { name: 'LoginView', template: '<div />' } }))
vi.mock('@/views/boot/SplashScreen.vue', () => ({
  default: { name: 'SplashScreen', template: '<div />' },
}))

vi.mock('@/composables/useBoot', async () => {
  const { reactive } = await import('vue')
  const bootState = reactive({ phase: 'ready', status: '', error: '' })
  return { bootState, isDesktopMode: () => false, runBoot: vi.fn(async () => {}) }
})

vi.mock('@/theme', () => ({ applyTheme: vi.fn() }))

vi.mock('@/views/ViewRegistry', () => ({
  viewRegistry: new Map([
    ['welcome-page', { id: 'welcome-page', title: '欢迎', singleton: true, closable: true, defaultTarget: 'main' }],
    ['editor', { id: 'editor', title: '编辑器', singleton: false, closable: true, defaultTarget: 'main' }],
  ]),
}))

vi.mock('@/api/client', async () => {
  const { reactive } = await import('vue')
  return {
    authState: reactive({ isAuthenticated: true, isConnected: true, isReady: true, isConnecting: false }),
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

// modelManager：closeTab 桩（true=可关 / false=用户在 dirty 确认中取消）；tabDataMap 供 copyTabPath
const mocks = vi.hoisted(() => ({
  closeTab: vi.fn().mockResolvedValue(true),
  tabDataMap: { value: new Map<string, any>() },
}))
vi.mock('@/composables/useModelManager', () => ({
  modelManager: {
    activateTab: vi.fn(),
    registerTab: vi.fn(),
    openTab: vi.fn().mockResolvedValue(undefined),
    closeTab: mocks.closeTab,
    closeAllTabs: vi.fn().mockResolvedValue(true),
    saveActive: vi.fn().mockResolvedValue(true),
    reset: vi.fn(),
    triggerEditorAction: vi.fn(),
    tabDataMap: mocks.tabDataMap,
    activeTabId: { value: null },
    activeViewId: { value: null },
    getViewData: vi.fn().mockReturnValue(null),
    switchModel: vi.fn(),
    onEditorContentChanged: vi.fn(),
    handleExternalChange: vi.fn(),
    modelPool: new Map(),
  },
  unsavedDialogState: { visible: false, value: { visible: false } },
  externalChangeDialogState: { visible: false, value: { visible: false } },
}))

vi.mock('@/api/workspace', () => ({
  workspaceApi: {
    close: vi.fn().mockResolvedValue(undefined),
    getInfo: vi.fn().mockResolvedValue(null),
    getOpenDocuments: vi.fn().mockResolvedValue({ documents: [] }),
    load: vi.fn().mockResolvedValue(null),
    openFolder: vi.fn().mockResolvedValue(null),
    getRecent: vi.fn().mockResolvedValue({ projects: [] }),
    documentOpened: vi.fn().mockResolvedValue({ documentId: 'doc' }),
  },
}))

import { emitViewAction } from '@/composables/useEventBus'
import { executeCommand } from '@/composables/useCommandRegistry'
import { _resetContextKeysForTest } from '@/composables/useContextKeys'

const App = (await import('@/App.vue')).default

let wrapper: ReturnType<typeof mount> | null = null

function mountApp() {
  wrapper = mount(App, { attachTo: document.body })
  return wrapper
}

function tabIds(): string[] {
  const el = document.querySelector('[data-testid="main-area"]')!
  return (el.getAttribute('data-tab-ids') || '').split('|').filter(Boolean)
}

async function openEditorTab(filePath: string) {
  emitViewAction({
    viewId: 'editor',
    action: 'open',
    target: 'main',
    params: { title: filePath, filePath, language: 'rust' },
  })
  await flushPromises()
}

beforeEach(() => {
  mocks.closeTab.mockReset().mockResolvedValue(true)
  mocks.tabDataMap.value = new Map()
  _resetContextKeysForTest()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('editor/tab/context 命令（App.vue 注册的 handler）', () => {
  it('closeTab：args.tabId 关指定 tab；无 args 关当前激活 tab', async () => {
    mountApp()
    await openEditorTab('/a.rs') // welcome-page + editor:/a.rs，激活 editor:/a.rs
    await openEditorTab('/b.rs')
    expect(tabIds()).toEqual(['welcome-page', 'editor:/a.rs', 'editor:/b.rs'])

    await executeCommand('closeTab', { args: { tabId: 'editor:/a.rs' } })
    expect(tabIds()).toEqual(['welcome-page', 'editor:/b.rs'])

    // 无 args → 关当前激活（b）
    await executeCommand('closeTab')
    expect(tabIds()).toEqual(['welcome-page'])
  })

  it('closeOtherTabs：关闭除命中 tab 外全部（含 dirty 确认逐个复用）', async () => {
    mountApp()
    await openEditorTab('/a.rs')
    await openEditorTab('/b.rs')
    await openEditorTab('/c.rs')

    await executeCommand('closeOtherTabs', { args: { tabId: 'editor:/b.rs' } })

    expect(tabIds()).toEqual(['editor:/b.rs'])
    // 每个 tab 独立过 modelManager.closeTab（dirty 确认逻辑）
    expect(mocks.closeTab).toHaveBeenCalledTimes(3)
    expect(mocks.closeTab).toHaveBeenCalledWith('welcome-page')
    expect(mocks.closeTab).toHaveBeenCalledWith('editor:/a.rs')
    expect(mocks.closeTab).toHaveBeenCalledWith('editor:/c.rs')
  })

  it('closeRightTabs：只关命中 tab 右侧', async () => {
    mountApp()
    await openEditorTab('/a.rs')
    await openEditorTab('/b.rs')
    await openEditorTab('/c.rs')

    await executeCommand('closeRightTabs', { args: { tabId: 'editor:/a.rs' } })

    expect(tabIds()).toEqual(['welcome-page', 'editor:/a.rs'])
    expect(mocks.closeTab).toHaveBeenCalledTimes(2)
    expect(mocks.closeTab).toHaveBeenCalledWith('editor:/b.rs')
    expect(mocks.closeTab).toHaveBeenCalledWith('editor:/c.rs')
  })

  it('dirty 确认取消（closeTab 返回 false）的 tab 不移除', async () => {
    mountApp()
    await openEditorTab('/a.rs')
    await openEditorTab('/b.rs')
    // editor:/a.rs 的关闭被用户取消（modelManager.closeTab false = 未保存弹窗点取消）
    mocks.closeTab.mockImplementation(async (id: string) => id !== 'editor:/a.rs')

    await executeCommand('closeOtherTabs', { args: { tabId: 'editor:/b.rs' } })

    expect(tabIds()).toEqual(['editor:/a.rs', 'editor:/b.rs'])
  })

  it('copyTabPath：从 tabDataMap 权威源取 filePath 写剪贴板；无路径 tab 不动作', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    mountApp()
    await openEditorTab('/a.rs')
    mocks.tabDataMap.value.set('editor:/a.rs', { tabId: 'editor:/a.rs', viewId: 'editor', filePath: '/a.rs' })

    await executeCommand('copyTabPath', { args: { tabId: 'editor:/a.rs' } })
    expect(writeText).toHaveBeenCalledWith('/a.rs')

    // 无 filePath 的 tab（welcome-page）：不写剪贴板
    writeText.mockClear()
    await executeCommand('copyTabPath', { args: { tabId: 'welcome-page' } })
    expect(writeText).not.toHaveBeenCalled()
  })
})
