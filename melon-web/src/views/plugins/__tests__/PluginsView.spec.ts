// PluginsView 卡片点击接线与阶段 12C 增量单测
// 覆盖：
// 1. 点击插件卡片 → emitViewAction({ viewId:'plugin-detail', action:'open', params:{ pluginId, title } })
// 2. 点击卡片内操作按钮（启动/停止/重启/卸载）不触发卡片点击（事件阻断），操作本身仍生效
// 3-6. 未装载伪状态（Unsatisfied/Conflict）与生效条目的 ID 冲突徽标
// 7-11. 12C：停用/启用开关、enginesOverridden 徽标、market/manual 卸载清配置与 bundled 回归

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { PluginInfo } from '@/api/plugin'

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

const { emitViewActionMock } = vi.hoisted(() => ({
  emitViewActionMock: vi.fn(),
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
  rpcClient: { onNotification: vi.fn(() => () => {}) },
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: vi.fn(() => 'notif-test'),
}))

vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: emitViewActionMock,
  onPanelAction: vi.fn(() => () => {}),
}))

import { usePlugins, _resetForTest } from '@/composables/usePlugins'
import { _resetForTest as resetMarketForTest } from '@/composables/useMarket'
import PluginsView from '../PluginsView.vue'

function fakePlugin(overrides: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: '#plugin-ai-claude',
    state: 'Stopped',
    name: 'AI Claude',
    version: '0.1.0',
    description: 'Claude Code provider',
    type: 'plugin-stdio',
    enabled: true,
    category: ['ai'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    ...overrides,
  }
}

const mountedWrappers: ReturnType<typeof mount>[] = []

async function mountPanel(plugin: PluginInfo) {
  listInstalledMock.mockResolvedValue([plugin])
  await usePlugins().refresh()
  const wrapper = mount(PluginsView)
  mountedWrappers.push(wrapper)
  return wrapper
}

describe('PluginsView 卡片点击', () => {
  beforeEach(() => {
    _resetForTest()
    resetMarketForTest()
    vi.clearAllMocks()
    marketListMock.mockResolvedValue({
      schemaVersion: 1,
      indexName: 'mock',
      updatedAt: '2026-12-01',
      indexUrl: 'http://127.0.0.1/index.json',
      shadowed: [],
      plugins: [],
      bundles: [],
    })
  })

  afterEach(() => {
    while (mountedWrappers.length > 0) {
      mountedWrappers.pop()!.unmount()
    }
  })

  it('clicking a card opens plugin-detail in main area', async () => {
    const wrapper = await mountPanel(fakePlugin())
    await wrapper.find('.plugin-card').trigger('click')
    expect(emitViewActionMock).toHaveBeenCalledWith({
      viewId: 'plugin-detail',
      action: 'open',
      params: { pluginId: '#plugin-ai-claude', title: 'AI Claude' },
    })
  })

  it('clicking an action button does not trigger card click, action still works', async () => {
    const wrapper = await mountPanel(fakePlugin({ state: 'Stopped' }))
    const startBtn = wrapper.findAll('button').find((b) => b.text() === '启动')!
    await startBtn.trigger('click')
    expect(startMock).toHaveBeenCalledWith('#plugin-ai-claude')
    expect(emitViewActionMock).not.toHaveBeenCalled()
  })

  it('clicking unload button does not trigger card click', async () => {
    const wrapper = await mountPanel(fakePlugin())
    const unloadBtn = wrapper.findAll('button').find((b) => b.text() === '卸载')!
    await unloadBtn.trigger('click')
    expect(emitViewActionMock).not.toHaveBeenCalled()
    // 卸载确认框弹出（ModalDialog teleport 到 body）
    expect(document.body.textContent).toContain('确定卸载插件')
  })

  // ── 未装载伪状态（启动隔离 2026-11-30）：未经注册的条目没有操作面 ──

  it('Unsatisfied card shows 无法装载 badge and reason, without action buttons', async () => {
    const reason = "缺少依赖 '#plugin-missing'：未发现该插件"
    const wrapper = await mountPanel(
      fakePlugin({ id: '#plugin-bad', state: 'Unsatisfied', name: 'Bad Plugin', reason }),
    )
    const badge = wrapper.find('.state-badge')
    expect(badge.text()).toBe('无法装载')
    expect(badge.classes()).toContain('error')
    expect(wrapper.find('.card-reason').text()).toBe(reason)
    expect(wrapper.find('.card-actions').exists()).toBe(false)
    expect(wrapper.findAll('button')).toHaveLength(0)
    // 卡片仍可点开详情查看原因
    await wrapper.find('.plugin-card').trigger('click')
    expect(emitViewActionMock).toHaveBeenCalledWith({
      viewId: 'plugin-detail',
      action: 'open',
      params: { pluginId: '#plugin-bad', title: 'Bad Plugin' },
    })
  })

  it('Conflict card keeps ID 冲突 badge and has no action buttons', async () => {
    const wrapper = await mountPanel(
      fakePlugin({ id: '#demo-conflict', state: 'Conflict', name: 'Dup', conflictSource: 'C:/plugins/b-copy' }),
    )
    expect(wrapper.find('.state-badge').text()).toBe('ID 冲突')
    expect(wrapper.find('.state-badge').classes()).toContain('error')
    expect(wrapper.find('.card-actions').exists()).toBe(false)
    expect(wrapper.findAll('button')).toHaveLength(0)
  })

  it('生效条目带着同名后到者的来源目录时，运行态不变并显示 ID 冲突徽标', async () => {
    const wrapper = await mountPanel(
      fakePlugin({ id: '#plugin-dup', state: 'Running', name: 'Dup One', conflictSource: 'C:/plugins/dup-2' }),
    )
    expect(wrapper.find('.state-badge').text()).toBe('运行中')
    const badge = wrapper.find('.conflict-badge')
    expect(badge.text()).toBe('ID 冲突')
    expect(badge.attributes('title')).toContain('dup-2')
    // 先到者已注册生效：操作面照常
    expect(wrapper.find('.card-actions').exists()).toBe(true)
  })

  // ── 阶段 12C 增量：停用/启用、enginesOverridden、卸载清配置 ──

  it('已停用插件将「启动」换为「启用」，点击调用 setEnabled(id, true)', async () => {
    setEnabledMock.mockResolvedValue(undefined)
    const wrapper = await mountPanel(fakePlugin({ state: 'Stopped', enabled: false }))

    expect(wrapper.find('[data-test="plugin-disabled-badge"]').text()).toBe('已停用')
    expect(wrapper.findAll('button').find((b) => b.text() === '启动')).toBeUndefined()
    const enableBtn = wrapper.find('[data-test="plugin-enable"]')
    expect(enableBtn.text()).toBe('启用')

    await enableBtn.trigger('click')
    await flushPromises()
    expect(setEnabledMock).toHaveBeenCalledWith('#plugin-ai-claude', true)
  })

  it('已启用插件提供「停用」按钮：Stopped 直接停用，Running 先确认再停用', async () => {
    setEnabledMock.mockResolvedValue(undefined)
    // Stopped 态：直接调用 setEnabled(id, false)
    const wStopped = await mountPanel(fakePlugin({ state: 'Stopped', enabled: true }))
    await wStopped.find('[data-test="plugin-disable"]').trigger('click')
    await flushPromises()
    expect(setEnabledMock).toHaveBeenCalledWith('#plugin-ai-claude', false)
    wStopped.unmount()

    // Running 态：先弹窗确认
    setEnabledMock.mockClear()
    const wRunning = await mountPanel(fakePlugin({ state: 'Running', enabled: true }))
    await wRunning.find('[data-test="plugin-disable"]').trigger('click')
    await flushPromises()
    expect(setEnabledMock).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('确定停用正在运行的插件')

    const confirmBtn = document.body.querySelector('.dialog-btn.primary') as HTMLButtonElement
    confirmBtn.click()
    await flushPromises()
    expect(setEnabledMock).toHaveBeenCalledWith('#plugin-ai-claude', false)
  })

  it('enginesOverridden 插件显示「已越过兼容声明」徽标', async () => {
    const wrapper = await mountPanel(fakePlugin({ enginesOverridden: true }))
    const badge = wrapper.find('[data-test="engines-overridden-badge"]')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toBe('已越过兼容声明')
  })

  it('market/manual 安装来源卸载弹窗提供「同时清除插件配置」并走 marketApi.uninstall 刷新两处列表', async () => {
    marketUninstallMock.mockResolvedValue(undefined)
    const wrapper = await mountPanel(fakePlugin({ installSource: 'market', managed: true }))
    listInstalledMock.mockClear()

    const unloadBtn = wrapper.findAll('button').find((b) => b.text() === '卸载')!
    await unloadBtn.trigger('click')
    await flushPromises()

    const checkbox = document.body.querySelector('[data-test="unload-purge-config"]') as HTMLInputElement
    expect(checkbox).toBeTruthy()
    checkbox.click()
    await flushPromises()

    const confirmBtn = document.body.querySelector('.dialog-btn.primary') as HTMLButtonElement
    confirmBtn.click()
    await flushPromises()

    expect(marketUninstallMock).toHaveBeenCalledWith([{ id: '#plugin-ai-claude' }], true)
    expect(unloadMock).not.toHaveBeenCalled()
    expect(marketListMock).toHaveBeenCalledWith(false)
    expect(listInstalledMock).toHaveBeenCalledTimes(1)
  })

  it('bundled 来源卸载弹窗无清配置勾选且仍走 pluginApi.unload', async () => {
    unloadMock.mockResolvedValue(undefined)
    const wrapper = await mountPanel(fakePlugin({ installSource: 'bundled' }))

    const unloadBtn = wrapper.findAll('button').find((b) => b.text() === '卸载')!
    await unloadBtn.trigger('click')
    await flushPromises()

    expect(document.body.querySelector('[data-test="unload-purge-config"]')).toBeNull()
    ;(document.body.querySelector('.dialog-btn.primary') as HTMLButtonElement).click()
    await flushPromises()

    expect(unloadMock).toHaveBeenCalledWith('#plugin-ai-claude')
    expect(marketUninstallMock).not.toHaveBeenCalled()
  })
})
