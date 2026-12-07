// usePluginManager ContributionApplier 单测（插件贡献点 v2）
// 覆盖：
// 1. ui.views 三形态注册：hosted（wujie + URL 编码）/ url（直载）/ component（ViewRegistry）
// 2. ui.commands 注册动态命令（openView + RPC handler）；ui.titleBar menus/toolbar 分发
// 3. ui.leftIconBar/rightIconBar 贡献合并（cmd: 拼全）
// 4. 非 Running 插件不注册，视图 id 进 pluginViewsDisabled，贡献置灰
// 5. stateChanged：Unloaded → 全贡献对称注销；Stopped → 置灰；Running → 重新应用
// 附：三选一校验容错；注册冲突先注册者优先

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { PluginInfo } from '@/api/plugin'
import { rpcClient } from '@/api/client'

const { listInstalledMock, infoMock } = vi.hoisted(() => ({
  listInstalledMock: vi.fn(),
  infoMock: vi.fn(),
}))

const { emitViewActionMock } = vi.hoisted(() => ({
  emitViewActionMock: vi.fn(),
}))

const { titleBarRegisterMock, titleBarUnregisterPrefixMock } = vi.hoisted(() => ({
  titleBarRegisterMock: vi.fn(),
  titleBarUnregisterPrefixMock: vi.fn(),
}))

const { intentRouteAddMock, intentRouteRemoveMock, statusBarAddMock, statusBarRemoveMock } = vi.hoisted(() => ({
  intentRouteAddMock: vi.fn(),
  intentRouteRemoveMock: vi.fn(),
  statusBarAddMock: vi.fn(),
  statusBarRemoveMock: vi.fn(),
}))

// plugin/stateChanged 通知 handler 捕获（模块级订阅一次）
const h = vi.hoisted(() => ({
  notifHandlers: new Map<string, (p: any) => void>(),
  httpBaseUrl: 'http://127.0.0.1:9100',
  // ViewRegistry mock 状态
  registeredViews: new Map<string, any>(),
}))

vi.mock('@/api/plugin', () => ({
  pluginApi: {
    listInstalled: listInstalledMock,
    info: infoMock,
  },
}))

vi.mock('@/api/client', () => ({
  authState: { isAuthenticated: true },
  rpcClient: {
    get httpBaseUrl() {
      return h.httpBaseUrl
    },
    call: vi.fn().mockResolvedValue({}),
    onNotification: vi.fn((method: string, handler: any) => {
      h.notifHandlers.set(method, handler)
      return () => {}
    }),
  },
}))

const { confirmMock, promptMock } = vi.hoisted(() => ({
  confirmMock: vi.fn(),
  promptMock: vi.fn(),
}))
vi.mock('@/composables/useConfirmDialog', () => ({
  confirmDialog: confirmMock,
  promptDialog: promptMock,
}))

vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: emitViewActionMock,
}))

vi.mock('@/composables/useTitleBarRegistry', () => ({
  registerTitleBarComponent: titleBarRegisterMock,
  unregisterTitleBarComponentsByPrefix: titleBarUnregisterPrefixMock,
}))

vi.mock('@/composables/useIntentRouting', () => ({
  addIntentRouteContribution: intentRouteAddMock,
  removeIntentRouteContribution: intentRouteRemoveMock,
}))

vi.mock('@/composables/useStatusBarRegistry', () => ({
  addStatusBarContribution: statusBarAddMock,
  removeStatusBarContribution: statusBarRemoveMock,
}))

vi.mock('@/views/ViewRegistry', () => ({
  registerView: vi.fn((id: string, decl: any) => {
    h.registeredViews.set(id, decl)
    return true
  }),
  unregisterView: vi.fn((id: string) => {
    h.registeredViews.delete(id)
  }),
  viewRegistry: {
    get: (id: string) => h.registeredViews.get(id),
    // isKnownLocation（contextMenus/statusBar 贡献校验）用 has 判视图存在性
    has: (id: string) => h.registeredViews.has(id),
  },
}))

import { usePluginManager, _resetForTest } from '../usePluginManager'
import { settingsRegistry } from '../settings-registry'
import { getCommand, unregisterCommand } from '../useCommandRegistry'
import { executeCommand } from '../useCommandRegistry'
import { mergedMenus, mergedToolbar, _resetMenuRegistryForTest } from '../useMenuRegistry'
import { mergedRightBar, mergedLeftBar, _resetIconBarRegistryForTest } from '../useIconBarRegistry'
import { getItems, _resetContextMenuRegistryForTest } from '../useContextMenuRegistry'
import { notifications } from '../useNotifications'

function fakePlugin(overrides: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: '#plugin-ai-claude',
    state: 'Running',
    name: 'AI Claude',
    version: '0.1.0',
    description: 'Claude Code provider',
    type: 'plugin-stdio',
    enabled: true,
    category: ['ai'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    ui: { views: [{ id: 'main', title: 'AI 助手', hosted: 'ui/', panelSize: { width: 420 } }] },
    ...overrides,
  } as PluginInfo
}

function fireStateChanged(id: string, state: string) {
  h.notifHandlers.get('plugin/stateChanged')!({ id, state })
}

describe('usePluginManager ContributionApplier', () => {
  beforeEach(() => {
    _resetForTest()
    _resetMenuRegistryForTest()
    _resetIconBarRegistryForTest()
    _resetContextMenuRegistryForTest()
    h.registeredViews.clear()
    listInstalledMock.mockReset()
    infoMock.mockReset()
    emitViewActionMock.mockClear()
    titleBarRegisterMock.mockClear()
    titleBarUnregisterPrefixMock.mockClear()
    intentRouteAddMock.mockClear()
    intentRouteRemoveMock.mockClear()
    statusBarAddMock.mockClear()
    statusBarRemoveMock.mockClear()
    vi.mocked(rpcClient.call).mockClear()
    confirmMock.mockReset().mockResolvedValue(true)
    promptMock.mockReset().mockResolvedValue(null)
    notifications.value = []
  })

  afterEach(() => {
    // 动态命令清理（真实 CommandRegistry 是模块级单例）
    unregisterCommand('#plugin-ai-claude/newSession')
    unregisterCommand('#plugin-ai-claude/act')
  })

  it('模块加载时订阅 plugin/stateChanged 一次', () => {
    expect(h.notifHandlers.has('plugin/stateChanged')).toBe(true)
  })

  describe('ui.views 三形态', () => {
    it('hosted：注册 wujie 清单，URL 用 httpBaseUrl + encodeURIComponent(id)（%23 编码）', async () => {
      listInstalledMock.mockResolvedValue([fakePlugin()])

      const { registerBackendPluginContributions, getPluginById } = usePluginManager()
      await registerBackendPluginContributions()

      const loaded = getPluginById('#plugin-ai-claude/main')
      expect(loaded).toBeDefined()
      expect(loaded!.manifest.entry.type).toBe('wujie')
      // 后端契约：URL 剩余路径相对「base_dir + hosted」根，入口取 index.html
      expect(loaded!.manifest.entry.url).toBe(
        'http://127.0.0.1:9100/plugins/%23plugin-ai-claude/index.html',
      )
      // 图标栏入口已解耦：不再从 views 生成 slots
      expect(loaded!.manifest.slots).toEqual([])
      // 面板首选尺寸经插件清单携带（wujie 面板打开时按 pluginId 查）
      expect(loaded!.manifest.panelSize).toEqual({ width: 420 })
    })

    it('url：原样直载', async () => {
      listInstalledMock.mockResolvedValue([
        fakePlugin({ ui: { views: [{ id: 'docs', title: 'Docs', url: 'https://example.com/x' }] } }),
      ])

      const { registerBackendPluginContributions, getPluginById } = usePluginManager()
      await registerBackendPluginContributions()

      expect(getPluginById('#plugin-ai-claude/docs')!.manifest.entry.url).toBe(
        'https://example.com/x',
      )
    })

    it('component：注册进 ViewRegistry（内建组件引用）', async () => {
      listInstalledMock.mockResolvedValue([
        fakePlugin({
          ui: {
            views: [
              {
                id: 'panel',
                title: '面板',
                component: 'ai-assistant/AiAssistantView.vue',
                defaultTarget: 'right',
                dialog: { width: '480px', closeOnOverlay: false },
                panelSize: { width: 360 },
                editable: true,
                contextMenu: 'custom',
              },
            ],
          },
        }),
      ])

      const { registerBackendPluginContributions, getPluginById } = usePluginManager()
      await registerBackendPluginContributions()

      const reg = h.registeredViews.get('#plugin-ai-claude/panel')
      expect(reg).toBeDefined()
      expect(reg.component).toBe('ai-assistant/AiAssistantView.vue')
      expect(reg.defaultTarget).toBe('right')
      // views.json 对齐字段面：dialog/panelSize/editable/contextMenu 透传到注册层（缺省值由 normalizeViewDecl 归一）
      expect(reg.dialog).toEqual({ width: '480px', closeOnOverlay: false })
      expect(reg.panelSize).toEqual({ width: 360 })
      expect(reg.editable).toBe(true)
      expect(reg.contextMenu).toBe('custom')
      // component 形态不进 wujie 清单
      expect(getPluginById('#plugin-ai-claude/panel')).toBeUndefined()
    })

    it('三选一校验容错：缺 title / 零加载方式 / 双加载方式均跳过，合法项仍注册', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      listInstalledMock.mockResolvedValue([
        fakePlugin({
          ui: {
            views: [
              { id: 'ok', title: 'OK', hosted: 'ui/' },
              { id: 'no-title', hosted: 'ui/' } as any,
              { id: 'no-entry', title: 'x' } as any,
              { id: 'two-forms', title: 'y', hosted: 'ui/', url: 'https://a.com' } as any,
            ],
          },
        }),
      ])

      const { registerBackendPluginContributions, getPluginById } = usePluginManager()
      await registerBackendPluginContributions()

      expect(getPluginById('#plugin-ai-claude/ok')).toBeDefined()
      expect(getPluginById('#plugin-ai-claude/no-title')).toBeUndefined()
      expect(getPluginById('#plugin-ai-claude/no-entry')).toBeUndefined()
      expect(getPluginById('#plugin-ai-claude/two-forms')).toBeUndefined()
      expect(warnSpy).toHaveBeenCalled()
      warnSpy.mockRestore()
    })
  })

  describe('ui.commands + ui.titleBar', () => {
    function aiPluginWithCommands(): PluginInfo {
      return fakePlugin({
        ui: {
          commands: [
            {
              id: 'newSession',
              title: '新建会话',
              category: 'AI',
              method: 'ai/newSession',
              openView: 'ai-assistant',
            },
          ],
          titleBar: {
            menus: {
              tools: [{ command: 'newSession', group: 'ai' }],
              $self: [{ command: 'newSession' }],
            },
            topLevelMenu: { title: 'AI' },
            toolbar: [{ icon: '🤖', title: '新建会话', action: 'cmd:newSession' }],
          },
        },
      })
    }

    it('注册动态命令（source=pluginId，handler 含 openView）', async () => {
      listInstalledMock.mockResolvedValue([aiPluginWithCommands()])

      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      const cmd = getCommand('#plugin-ai-claude/newSession')
      expect(cmd).toBeDefined()
      expect(cmd!.label).toBe('新建会话')
      expect(cmd!.source).toBe('#plugin-ai-claude')
    })

    it('menus 分发：宿主菜单 tools + 专属一级菜单 AI（插帮助前）', async () => {
      listInstalledMock.mockResolvedValue([aiPluginWithCommands()])

      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      const tools = mergedMenus.value.find((g) => g.id === 'tools')!
      expect(tools.items.some((i) => i.label === '新建会话' && i.action === 'cmd:#plugin-ai-claude/newSession')).toBe(true)

      const labels = mergedMenus.value.map((g) => g.label)
      expect(labels).toContain('AI')
      expect(labels.indexOf('AI')).toBe(labels.indexOf('帮助') - 1)
    })

    it('toolbar 分发：cmd: 短 id 拼全', async () => {
      listInstalledMock.mockResolvedValue([aiPluginWithCommands()])

      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      const item = mergedToolbar.value.find((t) => t.icon === '🤖')
      expect(item).toBeDefined()
      expect(item!.action).toBe('cmd:#plugin-ai-claude/newSession')
    })
  })

  describe('ui.iconBar', () => {
    it('rightIconBar 贡献合并进右栏；cmd: 拼全', async () => {
      listInstalledMock.mockResolvedValue([
        fakePlugin({
          ui: {
            rightIconBar: {
              top: [{ icon: '📱', title: '移动端', action: 'view:#plugin-ai-claude/main', order: 30 }],
              bottom: [{ icon: '🤖', title: '新建', action: 'cmd:newSession' }],
            },
          },
        }),
      ])

      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      const top = mergedRightBar.value.top
      expect(top.some((i) => i.title === '移动端' && i.action === 'view:#plugin-ai-claude/main')).toBe(true)
      const bottom = mergedRightBar.value.bottom
      expect(bottom.some((i) => i.action === 'cmd:#plugin-ai-claude/newSession')).toBe(true)
      // 左栏不受影响
      expect(mergedLeftBar.value.top.some((i) => i.pluginId === '#plugin-ai-claude')).toBe(false)
    })
  })

  describe('ui.titleBar.areas', () => {
    const FakeAreaComp = { name: 'FakeAreaComp' }

    function pluginWithAreas(): PluginInfo {
      return fakePlugin({
        ui: {
          titleBar: {
            areas: {
              left: [{ id: 'badge', viewId: 'search-box', order: 20 }],
              right: [{ id: 'status', viewId: 'search-box' }],
            },
          },
        },
      })
    }

    it('合法条目 → 注册 `${pluginId}/${id}` 命名空间条目（viewRegistry 有定义的视图）', async () => {
      h.registeredViews.set('search-box', { id: 'search-box', component: FakeAreaComp, title: '搜索' })
      listInstalledMock.mockResolvedValue([pluginWithAreas()])

      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      expect(titleBarRegisterMock).toHaveBeenCalledTimes(2)
      expect(titleBarRegisterMock).toHaveBeenCalledWith('left', '#plugin-ai-claude/badge', FakeAreaComp, 20)
      expect(titleBarRegisterMock).toHaveBeenCalledWith('right', '#plugin-ai-claude/status', FakeAreaComp, 0)
    })

    it('viewId 不在 viewRegistry（hosted/url 或未知视图）→ warn 跳过', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      listInstalledMock.mockResolvedValue([pluginWithAreas()])

      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      expect(titleBarRegisterMock).not.toHaveBeenCalled()
      expect(warnSpy).toHaveBeenCalled()
      warnSpy.mockRestore()
    })

    it('Unloaded → 前缀批量注销', async () => {
      h.registeredViews.set('search-box', { id: 'search-box', component: FakeAreaComp, title: '搜索' })
      listInstalledMock.mockResolvedValue([pluginWithAreas()])

      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      fireStateChanged('#plugin-ai-claude', 'Unloaded')

      expect(titleBarUnregisterPrefixMock).toHaveBeenCalledWith('#plugin-ai-claude/')
    })
  })

  describe('ui.intentRouting + ui.statusBar（P4）', () => {
    it('intentRouting：声明透传到 IntentRouter 贡献合并（过滤缺 intent 的条目）', async () => {
      listInstalledMock.mockResolvedValue([
        fakePlugin({
          ui: {
            intentRouting: [
              { intent: 'open-file', routes: { '.ipynb': '#plugin-ai-claude/notebook' } },
              { routes: { '.x': 'y' } } as any,
            ],
          },
        }),
      ])

      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      expect(intentRouteAddMock).toHaveBeenCalledTimes(1)
      expect(intentRouteAddMock).toHaveBeenCalledWith('#plugin-ai-claude', [
        { intent: 'open-file', routes: { '.ipynb': '#plugin-ai-claude/notebook' } },
      ])
    })

    it('statusBar：合法条目（viewRegistry 有定义）经 registry 应用；非法条目 warn 跳过', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      h.registeredViews.set('lsp-status', { id: 'lsp-status', component: { name: 'LspStatus' }, title: 'LSP' })
      listInstalledMock.mockResolvedValue([
        fakePlugin({
          ui: {
            statusBar: {
              left: [
                { id: 'ai-lsp', viewId: 'lsp-status', order: 5 },
                { id: 'bad', viewId: '#plugin-ai-claude/ghost' },
              ],
            },
          },
        }),
      ])

      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      expect(statusBarAddMock).toHaveBeenCalledWith('#plugin-ai-claude', {
        left: [{ id: 'ai-lsp', viewId: 'lsp-status', order: 5 }],
        right: [],
      })
      expect(warnSpy).toHaveBeenCalled()
      warnSpy.mockRestore()
    })

    it('Unloaded → intentRouting/statusBar 对称注销', async () => {
      h.registeredViews.set('lsp-status', { id: 'lsp-status', component: { name: 'LspStatus' }, title: 'LSP' })
      listInstalledMock.mockResolvedValue([
        fakePlugin({
          ui: {
            intentRouting: [{ intent: 'open-file', routes: { '.ipynb': '#plugin-ai-claude/notebook' } }],
            statusBar: { right: [{ id: 'ai-status', viewId: 'lsp-status' }] },
          },
        }),
      ])

      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      fireStateChanged('#plugin-ai-claude', 'Unloaded')

      expect(intentRouteRemoveMock).toHaveBeenCalledWith('#plugin-ai-claude')
      expect(statusBarRemoveMock).toHaveBeenCalledWith('#plugin-ai-claude')
    })
  })

  describe('activatePlugin（沿用）', () => {
    it('wujie entry -> wujie-plugin + params.pluginId，面板区 toggle 语义', async () => {
      listInstalledMock.mockResolvedValue([fakePlugin()])
      const { registerBackendPluginContributions, activatePlugin } = usePluginManager()
      await registerBackendPluginContributions()

      activatePlugin('#plugin-ai-claude/main', 'right')

      expect(emitViewActionMock).toHaveBeenCalledWith({
        viewId: 'wujie-plugin',
        action: 'toggle',
        target: 'right',
        params: expect.objectContaining({ pluginId: '#plugin-ai-claude/main' }),
      })
    })

    it('internal entry：面板区 target -> toggle；main -> open 聚焦', async () => {
      const { registerPlugin, activatePlugin } = usePluginManager()
      registerPlugin({
        id: '#plugin-x/main',
        name: 'X',
        version: '0.1.0',
        entry: { type: 'internal', viewId: 'structure' },
        defaultTarget: 'main',
        slots: [],
      })

      activatePlugin('#plugin-x/main', 'left')
      expect(emitViewActionMock).toHaveBeenCalledWith({
        viewId: 'structure',
        action: 'toggle',
        target: 'left',
      })

      emitViewActionMock.mockClear()
      activatePlugin('#plugin-x/main')
      expect(emitViewActionMock).toHaveBeenCalledWith({
        viewId: 'structure',
        action: 'open',
        target: 'main',
      })
    })
  })

  describe('非 Running 与生命周期', () => {
    it('非 Running 插件不注册视图，id 进 pluginViewsDisabled，iconBar/菜单贡献置灰', async () => {
      listInstalledMock.mockResolvedValue([
        fakePlugin({
          state: 'Stopped',
          ui: {
            views: [{ id: 'main', title: 'AI 助手', hosted: 'ui/' }],
            rightIconBar: { top: [{ icon: '📱', title: '移动端', action: 'view:#plugin-ai-claude/main' }] },
          },
        }),
      ])

      const { registerBackendPluginContributions, getPluginById, pluginViewsDisabled } =
        usePluginManager()
      await registerBackendPluginContributions()

      expect(getPluginById('#plugin-ai-claude/main')).toBeUndefined()
      expect(pluginViewsDisabled.value.has('#plugin-ai-claude/main')).toBe(true)
      // 非 Running 时贡献未应用（iconBar 无该项）
      expect(mergedRightBar.value.top.some((i) => i.pluginId === '#plugin-ai-claude')).toBe(false)
    })

    it('注册冲突：先注册者优先（warn，不覆盖）', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { registerPlugin, registerBackendPluginContributions, getPluginById } =
        usePluginManager()
      registerPlugin({
        id: '#plugin-ai-claude/main',
        name: 'Static',
        version: '9.9.9',
        entry: { type: 'internal', viewId: 'structure' },
        slots: [],
      })
      listInstalledMock.mockResolvedValue([fakePlugin()])

      await registerBackendPluginContributions()

      expect(getPluginById('#plugin-ai-claude/main')!.manifest.name).toBe('Static')
      expect(warnSpy).toHaveBeenCalled()
      warnSpy.mockRestore()
    })
  })

  describe('stateChanged 联动', () => {
    it('Stopped/Error → 视图 id 进 pluginViewsDisabled + iconBar 置灰', async () => {
      listInstalledMock.mockResolvedValue([
        fakePlugin({
          ui: {
            views: [{ id: 'main', title: 'AI 助手', hosted: 'ui/' }],
            rightIconBar: { top: [{ icon: '📱', title: '移动端', action: 'view:#plugin-ai-claude/main' }] },
          },
        }),
      ])
      const { registerBackendPluginContributions, pluginViewsDisabled } = usePluginManager()
      await registerBackendPluginContributions()
      expect(pluginViewsDisabled.value.has('#plugin-ai-claude/main')).toBe(false)

      fireStateChanged('#plugin-ai-claude', 'Stopped')

      expect(pluginViewsDisabled.value.has('#plugin-ai-claude/main')).toBe(true)
      expect(
        mergedRightBar.value.top.find((i) => i.pluginId === '#plugin-ai-claude')!.disabled,
      ).toBe(true)
    })

    it('Running → info 重新应用贡献 + 移出 disabled', async () => {
      listInstalledMock.mockResolvedValue([fakePlugin({ state: 'Stopped' })])
      const { registerBackendPluginContributions, getPluginById, pluginViewsDisabled } =
        usePluginManager()
      await registerBackendPluginContributions()
      expect(pluginViewsDisabled.value.has('#plugin-ai-claude/main')).toBe(true)

      infoMock.mockResolvedValue(fakePlugin({ state: 'Running' }))
      fireStateChanged('#plugin-ai-claude', 'Running')
      await new Promise((r) => setTimeout(r, 0))

      expect(infoMock).toHaveBeenCalledWith('#plugin-ai-claude')
      expect(getPluginById('#plugin-ai-claude/main')).toBeDefined()
      expect(pluginViewsDisabled.value.has('#plugin-ai-claude/main')).toBe(false)
    })

    it('Unloaded → 全贡献对称注销（视图移除 + 关 tab + 命令/菜单/iconBar 移除）', async () => {
      listInstalledMock.mockResolvedValue([
        fakePlugin({
          ui: {
            views: [
              { id: 'main', title: 'AI 助手', hosted: 'ui/' },
              { id: 'panel', title: '面板', component: 'ai-assistant/AiAssistantView.vue' },
            ],
            commands: [{ id: 'newSession', title: '新建会话', method: 'ai/newSession' }],
            titleBar: { menus: { tools: [{ command: 'newSession' }] } },
            rightIconBar: { top: [{ icon: '📱', title: '移动端', action: 'view:#plugin-ai-claude/main' }] },
          },
        }),
      ])
      const { registerBackendPluginContributions, getPluginById } = usePluginManager()
      await registerBackendPluginContributions()
      expect(getPluginById('#plugin-ai-claude/main')).toBeDefined()
      expect(getCommand('#plugin-ai-claude/newSession')).toBeDefined()
      expect(h.registeredViews.has('#plugin-ai-claude/panel')).toBe(true)

      fireStateChanged('#plugin-ai-claude', 'Unloaded')

      // wujie 视图移除 + 关 tab
      expect(getPluginById('#plugin-ai-claude/main')).toBeUndefined()
      expect(emitViewActionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          viewId: 'wujie-plugin',
          action: 'close',
          params: expect.objectContaining({ pluginId: '#plugin-ai-claude/main' }),
        }),
      )
      // component 视图从 ViewRegistry 注销 + 发 close
      expect(h.registeredViews.has('#plugin-ai-claude/panel')).toBe(false)
      expect(emitViewActionMock).toHaveBeenCalledWith(
        expect.objectContaining({ viewId: '#plugin-ai-claude/panel', action: 'close' }),
      )
      // 命令注销
      expect(getCommand('#plugin-ai-claude/newSession')).toBeUndefined()
      // 菜单贡献移除
      const tools = mergedMenus.value.find((g) => g.id === 'tools')!
      expect(tools.items.some((i) => i.action === 'cmd:#plugin-ai-claude/newSession')).toBe(false)
      // iconBar 贡献移除
      expect(mergedRightBar.value.top.some((i) => i.pluginId === '#plugin-ai-claude')).toBe(false)
    })

    it('Unloaded 后视图 id 移出 disabled', async () => {
      listInstalledMock.mockResolvedValue([fakePlugin({ state: 'Stopped' })])
      const { registerBackendPluginContributions, pluginViewsDisabled } = usePluginManager()
      await registerBackendPluginContributions()
      expect(pluginViewsDisabled.value.has('#plugin-ai-claude/main')).toBe(true)

      fireStateChanged('#plugin-ai-claude', 'Unloaded')

      expect(pluginViewsDisabled.value.has('#plugin-ai-claude/main')).toBe(false)
    })
  })

  // ── phase15：ui.contextMenus + 插件命令 args 透传 ──

  describe('ui.contextMenus（phase15 15D）', () => {
    const ctxPlugin = () =>
      fakePlugin({
        ui: {
          commands: [{ id: 'newSession', title: '新建会话', method: 'ai/newSession', params: {} }],
          contextMenus: {
            'view/ai-sessions/item/context': [
              { command: 'newSession', group: '9_plugin' },
              { command: 'renameSession' }, // 内建命令（非本插件）→ warn 跳过
            ],
            'menu/not-exist': [{ command: 'newSession' }], // 未知 location → registry warn 跳过整 key
          },
        },
      })

    it('own command 拼全 `${pluginId}/${id}` 应用贡献；引用他人/内建命令与未知 location 跳过', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      listInstalledMock.mockResolvedValue([ctxPlugin()])
      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      const items = getItems('view/ai-sessions/item/context')
      const pluginItem = items.find((i) => i.command === '#plugin-ai-claude/newSession')
      expect(pluginItem).toBeDefined()
      expect(pluginItem!.label).toBe('新建会话')
      expect(pluginItem!.group).toBe('9_plugin') // 沉底末组
      // 内建命令引用未混入
      expect(items.some((i) => i.command === '#plugin-ai-claude/renameSession')).toBe(false)
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('非本插件命令'),
      )
      warn.mockRestore()
    })

    it('Stopped 置灰 / Running 恢复 / Unloaded 注销（生命周期对称）', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      listInstalledMock.mockResolvedValue([ctxPlugin()])
      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      const findPluginItem = () =>
        getItems('view/ai-sessions/item/context').find(
          (i) => i.command === '#plugin-ai-claude/newSession',
        )!

      expect(findPluginItem().disabled).toBe(false)

      fireStateChanged('#plugin-ai-claude', 'Stopped')
      expect(findPluginItem().disabled).toBe(true)

      infoMock.mockResolvedValue(ctxPlugin())
      fireStateChanged('#plugin-ai-claude', 'Running')
      await vi.waitFor(() => expect(findPluginItem().disabled).toBe(false))

      fireStateChanged('#plugin-ai-claude', 'Unloaded')
      expect(findPluginItem()).toBeUndefined()
      warn.mockRestore()
    })
  })

  describe('插件命令 args 透传（phase15 命中上下文 → RPC context 字段）', () => {
    const cmdPlugin = () =>
      fakePlugin({
        ui: {
          commands: [
            { id: 'act', title: '动作', method: 'ai/act', params: { static: 1 } },
          ],
        },
      })

    it('payload.context 承载 args、静态 params 不污染', async () => {
      listInstalledMock.mockResolvedValue([cmdPlugin()])
      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      await executeCommand('#plugin-ai-claude/act', { args: { tabId: 't1', viewId: 'editor' } })

      expect(rpcClient.call).toHaveBeenCalledWith('#plugin-ai-claude', 'ai/act', {
        static: 1,
        context: { tabId: 't1', viewId: 'editor' },
      })
    })

    it('无 args（命令面板/快捷键路径）payload 不含 context、静态 params 原样', async () => {
      listInstalledMock.mockResolvedValue([cmdPlugin()])
      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      await executeCommand('#plugin-ai-claude/act')

      expect(rpcClient.call).toHaveBeenCalledWith('#plugin-ai-claude', 'ai/act', { static: 1 })
    })

    it('args 非 JSON 可序列化 → warn + 通知 + 不发 RPC', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      listInstalledMock.mockResolvedValue([cmdPlugin()])
      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      const cyclic: any = { node: {} }
      cyclic.node.parent = cyclic // 循环引用：JSON.stringify 抛错
      await executeCommand('#plugin-ai-claude/act', { args: cyclic })

      expect(rpcClient.call).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('不可 JSON 序列化'))
      expect(notifications.value.length).toBeGreaterThan(0)
      expect(notifications.value[0].message).toContain('不可序列化')
      warn.mockRestore()
    })
  })
})

  // ── ui.settings 贡献（声明式设置域 → settingsRegistry）──

  describe('ui.settings 声明式设置域', () => {
    /** 真实 settingsRegistry 是模块级单例：本 describe 内注册的域测试后清理 */
    const pluginDomains = () =>
      settingsRegistry.getAll().filter((r) => r.id.includes('/')).map((r) => r.id)

    afterEach(() => {
      for (const id of pluginDomains()) settingsRegistry.unregister(id)
    })

    it('Running → 注册进 settingsRegistry：id 拼命名空间、category 回退插件名、order 基址 1000、scope 缺省 global', async () => {
      listInstalledMock.mockResolvedValue([
        fakePlugin({
          ui: {
            settings: [
              {
                id: 'models',
                label: '模型配置',
                icon: '🤖',
                order: 5,
                schema: { m: { type: 'string', default: 'kimi', description: '默认模型' } },
              },
            ],
          },
        }),
      ])

      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      const reg = settingsRegistry.getById('#plugin-ai-claude/models')
      expect(reg).toBeDefined()
      expect(reg!.label).toBe('模型配置')
      expect(reg!.category).toBe('AI Claude') // 缺省回退插件显示名
      expect(reg!.icon).toBe('🤖')
      expect(reg!.order).toBe(1005) // 基址 + manifest order
      expect(reg!.scope).toBe('global') // 缺省保守 global
      expect(reg!.schema.m).toEqual({ type: 'string', default: 'kimi', description: '默认模型' })
    })

    it('非法声明跳过（缺 label / id 含 / / schema 非法），合法域仍注册', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      listInstalledMock.mockResolvedValue([
        fakePlugin({
          ui: {
            settings: [
              { id: 'ok', label: 'OK', schema: { f: { type: 'boolean', default: true } } },
              { id: 'no-label', schema: { f: { type: 'boolean', default: true } } } as any,
              { id: 'a/b', label: '路径逃逸', schema: { f: { type: 'boolean', default: true } } } as any,
              { id: 'bad-schema', label: '坏 schema', schema: { f: { type: 'color', default: 1 } } } as any,
            ],
          },
        }),
      ])

      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      expect(settingsRegistry.getById('#plugin-ai-claude/ok')).toBeDefined()
      expect(settingsRegistry.getById('#plugin-ai-claude/no-label')).toBeUndefined()
      // id 含 / 拒绝：不可能拼出逃逸插件命名空间的 section
      expect(settingsRegistry.getById('#plugin-ai-claude/a/b')).toBeUndefined()
      expect(settingsRegistry.getById('#plugin-ai-claude/bad-schema')).toBeUndefined()
      expect(warnSpy).toHaveBeenCalled()
      warnSpy.mockRestore()
    })

    it('首次注册 ensure：section 不存在时写 DEFAULT 到 shared（section 名即域全 id）', async () => {
      // config/get 返回 null（section 不存在）→ ensure 走 config/set 写 DEFAULT。
      // mockReset 清残留 once 队列（mockClear 不清，前面用例可能遗留）再编排本用例序列
      const callMock = vi.mocked(rpcClient.call)
      callMock.mockReset()
      callMock.mockResolvedValueOnce(null).mockResolvedValueOnce(undefined).mockResolvedValue({})
      listInstalledMock.mockResolvedValue([
        fakePlugin({
          ui: {
            settings: [
              {
                id: 'fresh',
                label: '新域',
                schema: { a: { type: 'boolean', default: true }, n: { type: 'number', default: 3 } },
              },
            ],
          },
        }),
      ])

      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      // 声明式域也带来源标识字段（§3.3：所有插件域都带；不改变链路行为）
      const reg = settingsRegistry.getById('#plugin-ai-claude/fresh')!
      expect(reg.pluginId).toBe('#plugin-ai-claude')
      expect(reg.pluginName).toBe(fakePlugin({}).name)
      expect(reg.view).toBeUndefined()

      await vi.waitFor(() => {
        expect(rpcClient.call).toHaveBeenCalledWith('#core-config', 'config/set', {
          section: '#plugin-ai-claude/fresh',
          value: { a: true, n: 3 },
          scope: 'shared',
        })
      })
    })

    it('section 已存在时不写（幂等 ensure）', async () => {
      // mockReset 清残留 once 队列后统一返回非 null（已有值）→ 不触发 config/set
      const callMock = vi.mocked(rpcClient.call)
      callMock.mockReset()
      callMock.mockResolvedValue({ existing: 1 })
      listInstalledMock.mockResolvedValue([
        fakePlugin({
          ui: {
            settings: [{ id: 'exists', label: '已有', schema: { f: { type: 'boolean', default: false } } }],
          },
        }),
      ])

      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()
      await new Promise((r) => setTimeout(r, 10))

      const setCalls = vi.mocked(rpcClient.call).mock.calls.filter(
        (c) => c[1] === 'config/set',
      )
      expect(setCalls.length).toBe(0)
    })

    it('stateChanged Unloaded → 设置域对称注销（落盘 section 不清理）', async () => {
      listInstalledMock.mockResolvedValue([
        fakePlugin({
          ui: {
            settings: [{ id: 'rm', label: '待注销', schema: { f: { type: 'boolean', default: true } } }],
          },
        }),
      ])
      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()
      expect(settingsRegistry.getById('#plugin-ai-claude/rm')).toBeDefined()

      fireStateChanged('#plugin-ai-claude', 'Unloaded')
      expect(settingsRegistry.getById('#plugin-ai-claude/rm')).toBeUndefined()
    })

    it('重复应用（插件重启 Running）幂等：duplicate-warn 吸收，域保持首次注册', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const decl = {
        ui: {
          settings: [{ id: 'idem', label: '幂等', schema: { f: { type: 'string', default: 'v' } } }],
        },
      }
      listInstalledMock.mockResolvedValue([fakePlugin(decl)])
      const { registerBackendPluginContributions } = usePluginManager()
      await registerBackendPluginContributions()

      infoMock.mockResolvedValue(fakePlugin(decl))
      fireStateChanged('#plugin-ai-claude', 'Running')
      await vi.waitFor(() => expect(infoMock).toHaveBeenCalled())

      expect(settingsRegistry.getById('#plugin-ai-claude/idem')).toBeDefined()
      warnSpy.mockRestore()
    })
  })

// ── ui.settings page 型域（未公开的设计文档 §3.3：设置子页面贡献，本批只做数据层）──

describe('ui.settings page 型域（view 声明）', () => {
  // 顶层 describe 不享外层 beforeEach——自带清理（照 §4.4 describe）
  beforeEach(() => {
    _resetForTest()
    _resetMenuRegistryForTest()
    _resetIconBarRegistryForTest()
    _resetContextMenuRegistryForTest()
    h.registeredViews.clear()
    listInstalledMock.mockReset()
    infoMock.mockReset()
    emitViewActionMock.mockClear()
    // mockReset 清 once 队列后重置兜底实现（ensure 断言依赖干净的调用记录）
    vi.mocked(rpcClient.call).mockReset().mockResolvedValue({})
    notifications.value = []
  })
  afterEach(() => {
    // 真实 settingsRegistry 是模块级单例：注销本 describe 注册的插件域
    for (const r of settingsRegistry.getAll()) {
      if (r.id.includes('/')) settingsRegistry.unregister(r.id)
    }
  })

  it('注册成功：携带 view/keywords/pluginId/pluginName，schema 归一 {}、scope 归一 global，不做 ensure（无 config/get/set）', async () => {
    listInstalledMock.mockResolvedValue([
      fakePlugin({
        ui: {
          settings: [
            {
              id: 'assistant-page',
              label: 'AI 助手页面',
              category: 'AI Claude',
              icon: '🤖',
              order: 2,
              view: '#plugin-ai-claude/ai-assistant-hosted',
              keywords: ['助手页面'],
            },
          ],
        },
      }),
    ])

    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()
    // ensure 是注册后异步 void 发起：等一拍再断言未发任何 config RPC
    await new Promise((r) => setTimeout(r, 10))

    const reg = settingsRegistry.getById('#plugin-ai-claude/assistant-page')
    expect(reg).toBeDefined()
    expect(reg!.view).toBe('#plugin-ai-claude/ai-assistant-hosted')
    expect(reg!.keywords).toEqual(['助手页面'])
    expect(reg!.pluginId).toBe('#plugin-ai-claude')
    expect(reg!.pluginName).toBe('AI Claude')
    expect(reg!.schema).toEqual({}) // 归一化空 schema（SettingsRegistration.schema 必填）
    expect(reg!.scope).toBe('global') // page 域无 scope 概念，归一 global
    // 不 ensure：无 DEFAULT 层、不产生落盘 section（config/get 与 config/set 均不发）
    const configCalls = vi.mocked(rpcClient.call).mock.calls.filter(
      (c) => c[1] === 'config/get' || c[1] === 'config/set',
    )
    expect(configCalls).toHaveLength(0)
  })

  it('schema 为空对象视为未声明（协议层 #[serde(default)] map 下发即 {}）：照常注册', async () => {
    listInstalledMock.mockResolvedValue([
      fakePlugin({
        ui: {
          settings: [
            {
              id: 'page-empty',
              label: '空 schema 页面域',
              view: '#plugin-ai-claude/ai-docs',
              schema: {},
            },
          ],
        },
      }),
    ])

    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()

    const reg = settingsRegistry.getById('#plugin-ai-claude/page-empty')
    expect(reg).toBeDefined()
    expect(reg!.view).toBe('#plugin-ai-claude/ai-docs')
    expect(reg!.schema).toEqual({})
  })

  it('防自嵌套：view 引用内建设置视图自身（"settings"）拒绝，warn 且不注册', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    listInstalledMock.mockResolvedValue([
      fakePlugin({
        ui: {
          settings: [
            // 非法域在前：验证跳过不阻塞后续合法域
            { id: 'self-nest', label: '自嵌套', view: 'settings' },
            { id: 'ok-page', label: '合法页面域', view: '#plugin-ai-claude/ai-docs' },
          ],
        },
      }),
    ])

    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()

    expect(settingsRegistry.getById('#plugin-ai-claude/self-nest')).toBeUndefined()
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('设置视图自身'))
    // 不阻塞其他域
    expect(settingsRegistry.getById('#plugin-ai-claude/ok-page')).toBeDefined()
    warnSpy.mockRestore()
  })

  it('域内单形态：view + 非空 schema 拒绝，warn 文案提示拆为字段域+页面域两个域', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    listInstalledMock.mockResolvedValue([
      fakePlugin({
        ui: {
          settings: [
            {
              id: 'mixed',
              label: '混排域',
              view: '#plugin-ai-claude/ai-docs',
              schema: { f: { type: 'boolean', default: true } },
            },
          ],
        },
      }),
    ])

    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()

    expect(settingsRegistry.getById('#plugin-ai-claude/mixed')).toBeUndefined()
    // warn 第二参为原始声明（同 isValidSettingsDecl 的 (文案, 声明) 形态）
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('拆为两个域'), expect.anything())
    warnSpy.mockRestore()
  })

  it('keywords 越界剔除（条数>8 / 非字符串项 / 长度>32）：warn + 剔除字段，不拒域', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    listInstalledMock.mockResolvedValue([
      fakePlugin({
        ui: {
          settings: [
            { id: 'k-many', label: '超条数', view: '#plugin-ai-claude/ai-docs', keywords: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] },
            { id: 'k-type', label: '非字符串', view: '#plugin-ai-claude/ai-docs', keywords: ['ok', 42] as any },
            { id: 'k-long', label: '超长', view: '#plugin-ai-claude/ai-docs', keywords: ['x'.repeat(33)] },
            { id: 'k-good', label: '合法', view: '#plugin-ai-claude/ai-docs', keywords: ['助手页面'] },
          ],
        },
      }),
    ])

    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()

    for (const id of ['k-many', 'k-type', 'k-long']) {
      const reg = settingsRegistry.getById(`#plugin-ai-claude/${id}`)
      expect(reg).toBeDefined() // 不拒域
      expect(reg!.keywords).toBeUndefined() // 整字段剔除
    }
    expect(settingsRegistry.getById('#plugin-ai-claude/k-good')!.keywords).toEqual(['助手页面'])
    // 三个越界域各 warn 一次（第二参为原始 keywords 值）
    const kwWarns = warnSpy.mock.calls.filter(
      (c) => typeof c[0] === 'string' && c[0].includes('keywords 非法'),
    )
    expect(kwWarns).toHaveLength(3)
    warnSpy.mockRestore()
  })

  it('Unloaded 注销后重注册（Running）：page 域与声明式域同链路，幂等', async () => {
    const decl = {
      ui: {
        settings: [{ id: 'page-rm', label: '待注销页面域', view: '#plugin-ai-claude/ai-docs' }],
      },
    }
    listInstalledMock.mockResolvedValue([fakePlugin(decl)])
    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()
    expect(settingsRegistry.getById('#plugin-ai-claude/page-rm')).toBeDefined()

    fireStateChanged('#plugin-ai-claude', 'Unloaded')
    expect(settingsRegistry.getById('#plugin-ai-claude/page-rm')).toBeUndefined()

    infoMock.mockResolvedValue(fakePlugin(decl))
    fireStateChanged('#plugin-ai-claude', 'Running')
    await vi.waitFor(() => expect(settingsRegistry.getById('#plugin-ai-claude/page-rm')).toBeDefined())
  })
})

// ── UI 贡献点迁移批 0：#water-mcp 试点（未公开的设计文档 §7）──
// 迁移后形态 = manifest 贡献 views(component) + leftIconBar，宿主 config 条目已删。
// 三态断言：Running 应用 / Stopped 置灰 / Unloaded 对称注销。

describe('water-mcp 迁移试点（批 0）', () => {
  const mcpPlugin = (state = 'Running'): PluginInfo =>
    fakePlugin({
      id: '#water-mcp',
      name: 'Water MCP',
      state,
      ui: {
        views: [
          {
            id: 'mcp-settings',
            title: 'Water MCP',
            icon: '🔌',
            component: 'water/WaterMcpView.vue',
            singleton: true,
            closable: true,
            defaultTarget: 'left',
            showHeader: true,
            headerActions: [
              { id: 'new', icon: '＋', tooltip: '添加 Server' },
              { id: 'refresh', icon: '↻', tooltip: '刷新' },
            ],
          },
        ],
        leftIconBar: {
          top: [{ icon: '🔌', title: 'Water MCP', action: 'view:#water-mcp/mcp-settings', order: 43 }],
        },
      },
    })

  it('Running：视图注册 fullId（含 headerActions 透传）+ 🔌 进 mergedLeftBar 插件区', async () => {
    listInstalledMock.mockResolvedValue([mcpPlugin()])
    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()

    const reg = h.registeredViews.get('#water-mcp/mcp-settings')
    expect(reg).toBeDefined()
    expect(reg.component).toBe('water/WaterMcpView.vue')
    expect(reg.singleton).toBe(true)
    expect(reg.defaultTarget).toBe('left')
    expect(reg.headerActions).toHaveLength(2)

    const top = mergedLeftBar.value.top
    const item = top.find((i) => i.pluginId === '#water-mcp')
    expect(item).toBeDefined()
    expect(item!.action).toBe('view:#water-mcp/mcp-settings')
    // 合并语义：静态组整体在前、插件项按 order 追加在后
    const lastStaticIdx = top.reduce((acc, i, k) => (i.pluginId ? acc : k), -1)
    expect(top.findIndex((i) => i.pluginId === '#water-mcp')).toBeGreaterThan(lastStaticIdx)
  })

  it('Stopped：视图进 disabled 集 + 图标置灰（入口保留）', async () => {
    listInstalledMock.mockResolvedValue([mcpPlugin('Stopped')])
    const { registerBackendPluginContributions, pluginViewsDisabled } = usePluginManager()
    await registerBackendPluginContributions()

    expect(pluginViewsDisabled.value.has('#water-mcp/mcp-settings')).toBe(true)
    const item = mergedLeftBar.value.top.find((i) => i.pluginId === '#water-mcp')!
    expect(item).toBeDefined()
    expect(item.disabled).toBe(true)
  })

  it('Unloaded：对称注销（视图注销 + close + 图标移除）', async () => {
    listInstalledMock.mockResolvedValue([mcpPlugin()])
    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()
    expect(h.registeredViews.has('#water-mcp/mcp-settings')).toBe(true)

    fireStateChanged('#water-mcp', 'Unloaded')

    expect(h.registeredViews.has('#water-mcp/mcp-settings')).toBe(false)
    expect(emitViewActionMock).toHaveBeenCalledWith(
      expect.objectContaining({ viewId: '#water-mcp/mcp-settings', action: 'close' }),
    )
    expect(mergedLeftBar.value.top.some((i) => i.pluginId === '#water-mcp')).toBe(false)
  })
})

// ── §4.4 机制微增强：命令 confirm/prompt 声明（批 U0）──

describe('命令 confirm/prompt 交互声明（§4.4）', () => {
  // 顶层 describe 不享外层 beforeEach——自带清理（照 water-mcp 迁移试点 describe）
  beforeEach(() => {
    _resetForTest()
    _resetMenuRegistryForTest()
    _resetIconBarRegistryForTest()
    _resetContextMenuRegistryForTest()
    h.registeredViews.clear()
    listInstalledMock.mockReset()
    infoMock.mockReset()
    emitViewActionMock.mockClear()
    vi.mocked(rpcClient.call).mockClear()
    confirmMock.mockReset().mockResolvedValue(true)
    promptMock.mockReset().mockResolvedValue(null)
    notifications.value = []
  })
  afterEach(() => {
    unregisterCommand('#plugin-ai-claude/act')
  })

  const cmdPlugin = (command: Record<string, unknown>): PluginInfo =>
    fakePlugin({
      ui: {
        commands: [{ id: 'act', title: '动作', method: 'ai/act', params: { keep: 1 }, ...command }],
      },
    })

  it('confirm 取消 → 不发 RPC；确认 → 发（静态 params 保留）', async () => {
    listInstalledMock.mockResolvedValue([cmdPlugin({ confirm: { message: '确定？', confirmText: '删' } })])
    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()

    confirmMock.mockResolvedValueOnce(false)
    await executeCommand('#plugin-ai-claude/act')
    expect(rpcClient.call).not.toHaveBeenCalledWith('#plugin-ai-claude', 'ai/act', expect.anything())

    confirmMock.mockResolvedValueOnce(true)
    await executeCommand('#plugin-ai-claude/act', { args: { tabId: 't1' } })
    expect(rpcClient.call).toHaveBeenCalledWith(
      '#plugin-ai-claude', 'ai/act',
      expect.objectContaining({ keep: 1, context: { tabId: 't1' } }),
    )
    // 弹窗文案与菜单命中上下文模板
    expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({ message: '确定？', confirmText: '删' }))
  })

  it('prompt：输入值按 param 并入顶层；defaultValue 支持 ${context.xxx}', async () => {
    listInstalledMock.mockResolvedValue([cmdPlugin({
      prompt: { message: '新标题', defaultValue: '${context.title}', param: 'title' },
    })])
    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()

    promptMock.mockResolvedValueOnce('新名字')
    await executeCommand('#plugin-ai-claude/act', { args: { title: '旧名字' } })
    expect(promptMock).toHaveBeenCalledWith(expect.objectContaining({ defaultValue: '旧名字' }))
    expect(rpcClient.call).toHaveBeenCalledWith(
      '#plugin-ai-claude', 'ai/act',
      expect.objectContaining({ keep: 1, title: '新名字', context: { title: '旧名字' } }),
    )
  })

  it('prompt 空输入/未变更 → 不发 RPC（照 WaterSessionsView 语义）', async () => {
    listInstalledMock.mockResolvedValue([cmdPlugin({
      prompt: { message: '新标题', defaultValue: '旧名字', param: 'title' },
    })])
    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()

    promptMock.mockResolvedValueOnce('   ') // 空白
    await executeCommand('#plugin-ai-claude/act')
    promptMock.mockResolvedValueOnce('旧名字') // 与 default 相同
    await executeCommand('#plugin-ai-claude/act')
    expect(rpcClient.call).not.toHaveBeenCalledWith('#plugin-ai-claude', 'ai/act', expect.anything())
  })

  it('prompt 声明非法（param 非标识符）→ 忽略交互直接发 RPC', async () => {
    listInstalledMock.mockResolvedValue([cmdPlugin({
      prompt: { message: 'm', param: 'a-b' },
    })])
    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()

    await executeCommand('#plugin-ai-claude/act')
    expect(promptMock).not.toHaveBeenCalled()
    expect(rpcClient.call).toHaveBeenCalledWith('#plugin-ai-claude', 'ai/act', expect.anything())
  })
})

// ── UI 贡献点迁移批 1：#water-session 会话面入口（未公开的设计文档 §4.1/§7）──
// 三图标+状态栏+3 命令+右键菜单经 manifest 贡献；三命令流全链（U0 confirm/prompt 首个消费者）

describe('water-session 迁移批 1（会话面入口）', () => {
  const sessionUi = () => ({
    leftIconBar: {
      top: [{ icon: '💧', title: 'Water 会话', action: 'view:water-sessions', order: 40 }],
      bottom: [{ icon: '🌊', title: 'Water 活动', action: 'view:water-activity', order: 40 }],
    },
    rightIconBar: {
      top: [{ icon: '📊', title: 'Context 组装能力', action: 'view:water-context', order: 40 }],
    },
    statusBar: {
      right: [{ id: 'water-status', viewId: 'water-status', order: 10 }],
    },
    commands: [
      {
        id: 'renameSession', title: '重命名会话', category: 'water', method: 'session/rename',
        prompt: {
          message: '会话「${context.title}」', hint: '输入新标题。',
          defaultValue: '${context.title}', param: 'title', confirmText: '重命名',
        },
      },
      { id: 'forkSession', title: '⎇ 分叉新会话', category: 'water', method: 'session/fork' },
      {
        id: 'deleteSession', title: '删除会话', category: 'water', method: 'session/delete',
        confirm: { message: '确定删除会话「${context.title}」？', hint: '消息记录软删，不可恢复显示。', confirmText: '删除' },
      },
    ],
    contextMenus: {
      'view/water-sessions/item/context': [
        { command: 'renameSession', group: '0_modify' },
        { command: 'forkSession', group: '1_session' },
        { command: 'deleteSession', group: '2_danger' },
      ],
    },
  })

  const sessionPlugin = (state = 'Running'): PluginInfo =>
    fakePlugin({ id: '#water-session', name: 'Water Session', state, ui: sessionUi() })

  beforeEach(() => {
    _resetForTest()
    _resetMenuRegistryForTest()
    _resetIconBarRegistryForTest()
    _resetContextMenuRegistryForTest()
    h.registeredViews.clear()
    listInstalledMock.mockReset()
    infoMock.mockReset()
    emitViewActionMock.mockClear()
    statusBarAddMock.mockClear()
    statusBarRemoveMock.mockClear()
    vi.mocked(rpcClient.call).mockClear()
    confirmMock.mockReset().mockResolvedValue(true)
    promptMock.mockReset().mockResolvedValue(null)
    notifications.value = []
  })
  afterEach(() => {
    for (const id of ['renameSession', 'forkSession', 'deleteSession']) {
      unregisterCommand(`#water-session/${id}`)
    }
  })

  it('Running：三图标进栏（left top/bottom + right）+ 状态栏贡献 + 右键菜单注册', async () => {
    // statusBar（viewId=water-status）与 contextMenus location（water-sessions）
    // 校验依赖视图在册——视图声明保持内建（批1 不迁），此处种子注册表
    h.registeredViews.set('water-sessions', { component: 'water/WaterSessionsView.vue' })
    h.registeredViews.set('water-status', { component: 'statusbar/WaterStatus.vue' })
    listInstalledMock.mockResolvedValue([sessionPlugin()])
    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()

    const leftTop = mergedLeftBar.value.top.find((i) => i.pluginId === '#water-session' && i.title === 'Water 会话')
    expect(leftTop).toBeDefined()
    expect(leftTop!.action).toBe('view:water-sessions')
    expect(mergedLeftBar.value.bottom.some((i) => i.title === 'Water 活动')).toBe(true)
    expect(mergedRightBar.value.top.some((i) => i.title === 'Context 组装能力')).toBe(true)
    expect(statusBarAddMock).toHaveBeenCalledWith('#water-session',
      expect.objectContaining({ right: [expect.objectContaining({ id: 'water-status', viewId: 'water-status' })] }))
    const items = getItems('view/water-sessions/item/context')
    expect(items.map((i) => i.label)).toEqual(['重命名会话', '⎇ 分叉新会话', '删除会话'])
    expect(items[0].command).toBe('#water-session/renameSession')
  })

  it('rename 三命令流：prompt 预填 ${context.title}，输入并入 title，RPC 带上下文', async () => {
    listInstalledMock.mockResolvedValue([sessionPlugin()])
    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()

    promptMock.mockResolvedValueOnce('新名字')
    await executeCommand('#water-session/renameSession', { args: { sessionId: 'ws-1', title: '会话一' } })
    expect(promptMock).toHaveBeenCalledWith(expect.objectContaining({
      message: '会话「会话一」',
      defaultValue: '会话一',
      confirmText: '重命名',
    }))
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/rename',
      expect.objectContaining({ title: '新名字', context: { sessionId: 'ws-1', title: '会话一' } }))
  })

  it('delete 三命令流：confirm 文案含 ${context.title} 插值，取消不发/确认发', async () => {
    listInstalledMock.mockResolvedValue([sessionPlugin()])
    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()

    confirmMock.mockResolvedValueOnce(false)
    await executeCommand('#water-session/deleteSession', { args: { sessionId: 'ws-1', title: '会话一' } })
    expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({
      message: '确定删除会话「会话一」？',
      confirmText: '删除',
    }))
    expect(rpcClient.call).not.toHaveBeenCalledWith('#water-session', 'session/delete', expect.anything())

    confirmMock.mockResolvedValueOnce(true)
    await executeCommand('#water-session/deleteSession', { args: { sessionId: 'ws-1', title: '会话一' } })
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/delete',
      expect.objectContaining({ context: { sessionId: 'ws-1', title: '会话一' } }))
  })

  it('fork 命令流：无交互直发 RPC（fire-and-forget，无响应处理）', async () => {
    listInstalledMock.mockResolvedValue([sessionPlugin()])
    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()

    await executeCommand('#water-session/forkSession', { args: { sessionId: 'ws-1', title: '会话一' } })
    expect(confirmMock).not.toHaveBeenCalled()
    expect(promptMock).not.toHaveBeenCalled()
    expect(rpcClient.call).toHaveBeenCalledWith('#water-session', 'session/fork',
      expect.objectContaining({ context: { sessionId: 'ws-1', title: '会话一' } }))
  })

  it('Unloaded：图标/状态栏/菜单/命令对称注销', async () => {
    listInstalledMock.mockResolvedValue([sessionPlugin()])
    const { registerBackendPluginContributions } = usePluginManager()
    await registerBackendPluginContributions()
    expect(getCommand('#water-session/renameSession')).toBeDefined()

    fireStateChanged('#water-session', 'Unloaded')

    expect(mergedLeftBar.value.top.some((i) => i.pluginId === '#water-session')).toBe(false)
    expect(mergedRightBar.value.top.some((i) => i.pluginId === '#water-session')).toBe(false)
    expect(statusBarRemoveMock).toHaveBeenCalledWith('#water-session')
    expect(getCommand('#water-session/renameSession')).toBeUndefined()
    expect(getItems('view/water-sessions/item/context').length).toBe(0)
  })
})
