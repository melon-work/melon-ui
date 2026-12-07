// PluginDetailView 单测（插件详情 main 区视图）
// 覆盖：
// 1. 基础渲染：name/version/id/description/category/状态徽标（数据来自 usePlugins 单例）
// 2. 状态响应式：plugin/stateChanged 到达后徽标就地更新（非快照）
// 3. data prop 切换：同一组件实例切到另一插件（MainView 单挂载点多 tab 场景）
// 4. 操作按钮：Stopped → 启动调 pluginApi.start；Running → 停止调 pluginApi.stop；重启调 restart
// 5. 卸载：点击 → ModalDialog 确认（文案含插件名）→ confirm 后调 pluginApi.unload
// 6. 自描述清单：provides 方法表 / requires 依赖表 / attributes 渲染
// 7. ui.views 贡献：hosted/url → activatePlugin(`${pluginId}/${viewId}`)；component → emitViewAction(fullId)
// 8. 空态：pluginId 不在列表（如已卸载）→ 显示提示
// 9. 未装载伪状态：Unsatisfied（无法装载）→ 原因 + 来源目录只读展示，无生命周期按钮

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import type { PluginInfo } from '@/api/plugin'
import ModalDialog from '@/components/ModalDialog.vue'

const { listInstalledMock, startMock, stopMock, restartMock, unloadMock, setEnabledMock } = vi.hoisted(() => ({
  listInstalledMock: vi.fn(),
  startMock: vi.fn(),
  stopMock: vi.fn(),
  restartMock: vi.fn(),
  unloadMock: vi.fn(),
  setEnabledMock: vi.fn(),
}))

const { marketListMock, marketUninstallMock } = vi.hoisted(() => ({
  marketListMock: vi.fn(),
  marketUninstallMock: vi.fn(),
}))

const { pushNotificationMock } = vi.hoisted(() => ({
  pushNotificationMock: vi.fn(() => 'notif-test'),
}))

const { activatePluginMock, emitViewActionMock } = vi.hoisted(() => ({
  activatePluginMock: vi.fn(),
  emitViewActionMock: vi.fn(),
}))

// plugin/stateChanged 通知 handler 捕获（usePlugins 模块级订阅一次，import 时即注册，
// 生命周期跨用例——beforeEach 不得清理，否则丢失生产 handler 变成测试自实现）
const h = vi.hoisted(() => ({
  notifHandlers: new Map<string, (p: any) => void>(),
}))

vi.mock('@/api/plugin', () => ({
  pluginApi: {
    listInstalled: listInstalledMock,
    start: startMock,
    stop: stopMock,
    restart: restartMock,
    unload: unloadMock,
    setEnabled: setEnabledMock,
    scan: vi.fn(),
    info: vi.fn(),
  },
}))

vi.mock('@/api/market', () => ({
  marketApi: {
    list: marketListMock,
    info: vi.fn(),
    plan: vi.fn(),
    install: vi.fn(),
    update: vi.fn(),
    uninstall: marketUninstallMock,
    cancelInstall: vi.fn(),
    getInstallStatus: vi.fn(),
  },
  onMarketProgress: () => () => {},
  describeMarketError: (err: unknown) => (err instanceof Error ? err.message : String(err)),
}))

vi.mock('@/api/client', () => ({
  rpcClient: {
    onNotification: vi.fn((method: string, handler: any) => {
      h.notifHandlers.set(method, handler)
      return () => {}
    }),
  },
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: pushNotificationMock,
}))

vi.mock('@/composables/usePluginManager', () => ({
  usePluginManager: () => ({ activatePlugin: activatePluginMock }),
}))

vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: emitViewActionMock,
}))

import { usePlugins, _resetForTest } from '@/composables/usePlugins'
import PluginDetailView from '../PluginDetailView.vue'

function fakePlugin(overrides: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: '#plugin-ai-claude',
    state: 'Running',
    name: 'AI Claude',
    version: '0.1.0',
    description: 'Claude Code provider',
    type: 'plugin-stdio',
    enabled: true,
    category: ['ai', 'assistant'],
    attributes: { maintainer: 'melon' },
    provides: { requests: [{ method: 'ai/newSession', description: '新建会话' }], notifications: [] },
    requires: [{ target: '#core-config', methods: ['config/get'], description: '读写配置' }],
    ...overrides,
  }
}

const AI_PLUGIN = fakePlugin({
  ui: {
    views: [
      { id: 'docs', title: 'Claude 文档', url: 'https://example.com/', defaultTarget: 'main' },
      { id: 'panel', title: '内建面板', component: 'some/Panel.vue', defaultTarget: 'right' },
    ],
  },
})

async function mountDetail(plugin: PluginInfo, pluginId = plugin.id) {
  listInstalledMock.mockResolvedValue([plugin])
  await usePlugins().refresh()
  return mount(PluginDetailView, { props: { data: { pluginId } } })
}

function btnByText(wrapper: ReturnType<typeof mount>, text: string) {
  return wrapper.findAll('button').find((b) => b.text() === text)
}

describe('PluginDetailView', () => {
  beforeEach(() => {
    _resetForTest()
    vi.clearAllMocks()
  })

  it('renders plugin basic info and state badge', async () => {
    const wrapper = await mountDetail(fakePlugin())
    expect(wrapper.find('.detail-name').text()).toBe('AI Claude')
    expect(wrapper.find('.detail-version').text()).toContain('0.1.0')
    expect(wrapper.find('.detail-id').text()).toBe('#plugin-ai-claude')
    expect(wrapper.find('.detail-desc').text()).toBe('Claude Code provider')
    expect(wrapper.findAll('.category-badge').map((b) => b.text())).toEqual(['ai', 'assistant'])
    expect(wrapper.find('.state-badge').text()).toBe('运行中')
    expect(wrapper.find('.state-badge').classes()).toContain('running')
  })

  it('updates state badge reactively on plugin/stateChanged', async () => {
    const wrapper = await mountDetail(fakePlugin())
    expect(wrapper.find('.state-badge').text()).toBe('运行中')
    h.notifHandlers.get('plugin/stateChanged')!({ id: '#plugin-ai-claude', state: 'Stopped' })
    await nextTick()
    expect(wrapper.find('.state-badge').text()).toBe('已停止')
    expect(wrapper.find('.state-badge').classes()).toContain('stopped')
  })

  it('switches displayed plugin when data.pluginId changes (same mounted instance)', async () => {
    const other = fakePlugin({ id: '#plugin-other', name: 'Other', state: 'Stopped' })
    listInstalledMock.mockResolvedValue([fakePlugin(), other])
    await usePlugins().refresh()
    const wrapper = mount(PluginDetailView, { props: { data: { pluginId: '#plugin-ai-claude' } } })
    expect(wrapper.find('.detail-name').text()).toBe('AI Claude')

    await wrapper.setProps({ data: { pluginId: '#plugin-other' } })
    expect(wrapper.find('.detail-name').text()).toBe('Other')
    expect(wrapper.find('.state-badge').text()).toBe('已停止')
  })

  it('shows 停止 for Running plugin and calls pluginApi.stop', async () => {
    const wrapper = await mountDetail(fakePlugin({ state: 'Running' }))
    const btn = btnByText(wrapper, '停止')
    expect(btn).toBeTruthy()
    await btn!.trigger('click')
    expect(stopMock).toHaveBeenCalledWith('#plugin-ai-claude')
  })

  it('shows 启动 for Stopped plugin and calls pluginApi.start', async () => {
    const wrapper = await mountDetail(fakePlugin({ state: 'Stopped' }))
    const btn = btnByText(wrapper, '启动')
    expect(btn).toBeTruthy()
    await btn!.trigger('click')
    expect(startMock).toHaveBeenCalledWith('#plugin-ai-claude')
  })

  it('restart button calls pluginApi.restart', async () => {
    const wrapper = await mountDetail(fakePlugin())
    await btnByText(wrapper, '重启')!.trigger('click')
    expect(restartMock).toHaveBeenCalledWith('#plugin-ai-claude')
  })

  it('unload requires confirmation dialog then calls pluginApi.unload', async () => {
    const wrapper = await mountDetail(fakePlugin())
    await btnByText(wrapper, '卸载')!.trigger('click')
    const dialog = wrapper.findComponent(ModalDialog)
    expect(dialog.props('visible')).toBe(true)
    // ModalDialog 内容 Teleport 到 body，组件 text() 取不到，直查 document.body
    expect(document.body.textContent).toContain('AI Claude')
    expect(unloadMock).not.toHaveBeenCalled()

    dialog.vm.$emit('confirm')
    await nextTick()
    expect(unloadMock).toHaveBeenCalledWith('#plugin-ai-claude')
  })

  it('renders provides / requires / attributes sections', async () => {
    const wrapper = await mountDetail(fakePlugin())
    const provides = wrapper.find('.section-provides')
    expect(provides.text()).toContain('ai/newSession')
    expect(provides.text()).toContain('新建会话')
    const requires = wrapper.find('.section-requires')
    expect(requires.text()).toContain('#core-config')
    expect(requires.text()).toContain('config/get')
    expect(wrapper.find('.section-attributes').text()).toContain('maintainer')
  })

  it('ui.views hosted/url item opens via activatePlugin with namespaced id', async () => {
    const wrapper = await mountDetail(AI_PLUGIN)
    const row = wrapper
      .findAll('.contrib-view-row')
      .find((r) => r.text().includes('Claude 文档'))!
    await row.find('.open-btn').trigger('click')
    expect(activatePluginMock).toHaveBeenCalledWith('#plugin-ai-claude/docs')
    expect(emitViewActionMock).not.toHaveBeenCalled()
  })

  it('ui.views component item opens via emitViewAction with namespaced id', async () => {
    const wrapper = await mountDetail(AI_PLUGIN)
    const row = wrapper
      .findAll('.contrib-view-row')
      .find((r) => r.text().includes('内建面板'))!
    await row.find('.open-btn').trigger('click')
    expect(emitViewActionMock).toHaveBeenCalledWith({
      viewId: '#plugin-ai-claude/panel',
      action: 'open',
    })
    expect(activatePluginMock).not.toHaveBeenCalled()
  })

  it('shows empty state when plugin is not in list (e.g. unloaded)', async () => {
    const wrapper = await mountDetail(fakePlugin())
    h.notifHandlers.get('plugin/stateChanged')!({ id: '#plugin-ai-claude', state: 'Unloaded' })
    await nextTick()
    expect(wrapper.find('.detail-empty').exists()).toBe(true)
    expect(wrapper.find('.detail-empty').text()).toContain('已卸载')
  })

  // ── 未装载伪状态（启动隔离 2026-11-30）：发现期被拒的插件未注册，只读展示 ──

  it('Unsatisfied plugin shows reason and source dir, without lifecycle buttons', async () => {
    const reason =
      "依赖的插件 '#plugin-a' 无法装载（#plugin-a：缺少依赖 '#plugin-b'：未发现该插件）"
    const wrapper = await mountDetail(fakePlugin({ state: 'Unsatisfied', reason, baseDir: 'C:/plugins/bad' }))
    expect(wrapper.find('.state-badge').text()).toBe('无法装载')
    expect(wrapper.find('.state-badge').classes()).toContain('error')
    const box = wrapper.find('.detail-unsatisfied')
    expect(box.find('.unsatisfied-title').text()).toBe('无法装载')
    expect(box.find('.unsatisfied-reason').text()).toBe(reason)
    expect(box.find('.unsatisfied-dir').text()).toContain('C:/plugins/bad')
    // 未注册：启动/停止/重启/卸载只会得到 plugin not found，不给操作面
    expect(wrapper.find('.detail-actions').exists()).toBe(false)
    for (const text of ['启动', '停止', '重启', '卸载']) {
      expect(btnByText(wrapper, text)).toBeUndefined()
    }
  })

  it('registered plugin has no unsatisfied box and keeps lifecycle buttons', async () => {
    const wrapper = await mountDetail(fakePlugin({ state: 'Stopped', baseDir: 'C:/plugins/ok' }))
    expect(wrapper.find('.detail-unsatisfied').exists()).toBe(false)
    expect(wrapper.find('.detail-actions').exists()).toBe(true)
    expect(btnByText(wrapper, '启动')).toBeTruthy()
  })

  it('plugin-detail is registered in viewRegistry as main-area non-singleton view', async () => {
    // 注册冒烟：views.json 条目的 component 路径写错会被 ViewRegistry 静默跳过（仅 warn）
    const { viewRegistry } = await import('@/views/ViewRegistry')
    const def = viewRegistry.get('plugin-detail')
    expect(def).toBeTruthy()
    expect(def?.defaultTarget).toBe('main')
    expect(def?.singleton).toBe(false)
    expect(def?.closable).toBe(true)
  })

  it('shows 已越过兼容声明 badge when enginesOverridden is true and 启用 when disabled', async () => {
    setEnabledMock.mockResolvedValue(undefined)
    const wrapper = await mountDetail(
      fakePlugin({ state: 'Stopped', enabled: false, enginesOverridden: true }),
    )
    expect(wrapper.find('[data-test="engines-overridden-badge"]').text()).toBe('已越过兼容声明')
    expect(btnByText(wrapper, '启动')).toBeUndefined()
    const enableBtn = btnByText(wrapper, '启用')
    expect(enableBtn).toBeTruthy()
    await enableBtn!.trigger('click')
    expect(setEnabledMock).toHaveBeenCalledWith('#plugin-ai-claude', true)
    wrapper.unmount()
  })

  it('market plugin unload dialog offers purgeConfig and calls marketApi.uninstall', async () => {
    marketUninstallMock.mockResolvedValue(undefined)
    marketListMock.mockResolvedValue({
      schemaVersion: 1,
      indexName: 'mock',
      updatedAt: '2026-12-01',
      indexUrl: 'http://127.0.0.1/index.json',
      shadowed: [],
      plugins: [],
      bundles: [],
    })
    const wrapper = await mountDetail(fakePlugin({ installSource: 'market', managed: true }))
    await btnByText(wrapper, '卸载')!.trigger('click')
    await nextTick()

    const boxes = document.body.querySelectorAll('[data-test="unload-purge-config"]')
    const checkbox = boxes[boxes.length - 1] as HTMLInputElement
    expect(checkbox).toBeTruthy()
    checkbox.click()
    await nextTick()

    const confirmBtns = document.body.querySelectorAll('.dialog-btn.primary')
    ;(confirmBtns[confirmBtns.length - 1] as HTMLButtonElement).click()
    await nextTick()

    expect(marketUninstallMock).toHaveBeenCalledWith([{ id: '#plugin-ai-claude' }], true)
    expect(unloadMock).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
