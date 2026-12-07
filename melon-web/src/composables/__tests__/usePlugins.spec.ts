// usePlugins 单测（阶段8a 未公开的设计文档 §3.1）
// 覆盖：
// 1. refresh 填充 plugins
// 2. unload 成功后该项从列表移除
// 3. scan 设置 lastScan 并触发 refresh（loaded>0 → success toast）
// 4. matches 按 name/id/description/category 过滤
// 5. 操作失败时 pushNotification error
// 附：plugin/stateChanged 订阅（更新 state / Unloaded 移除 / 未知 id 触发 refresh）

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { PluginInfo } from '@/api/plugin'

// vi.hoisted 确保 mock 变量在 vi.mock 工厂中可访问（避免 hoisting 问题）
const { listInstalledMock, startMock, stopMock, restartMock, unloadMock, setEnabledMock, scanMock, infoMock } =
  vi.hoisted(() => ({
    listInstalledMock: vi.fn(),
    startMock: vi.fn(),
    stopMock: vi.fn(),
    restartMock: vi.fn(),
    unloadMock: vi.fn(),
    setEnabledMock: vi.fn(),
    scanMock: vi.fn(),
    infoMock: vi.fn(),
  }))

const { pushNotificationMock } = vi.hoisted(() => ({
  pushNotificationMock: vi.fn(() => 'notif-test'),
}))

// plugin/stateChanged 通知 handler 捕获（模块级订阅一次）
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
    scan: scanMock,
    info: infoMock,
  },
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: pushNotificationMock,
}))

// 避免拉起真实 client.ts 依赖链；捕获 onNotification 订阅
vi.mock('@/api/client', () => ({
  rpcClient: {
    onNotification: vi.fn((method: string, handler: any) => {
      h.notifHandlers.set(method, handler)
      return () => {}
    }),
  },
}))

import { usePlugins, _resetForTest } from '../usePlugins'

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
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    ...overrides,
  }
}

describe('usePlugins', () => {
  beforeEach(() => {
    _resetForTest()
    listInstalledMock.mockReset()
    startMock.mockReset()
    stopMock.mockReset()
    restartMock.mockReset()
    unloadMock.mockReset()
    setEnabledMock.mockReset()
    scanMock.mockReset()
    infoMock.mockReset()
    pushNotificationMock.mockClear()
  })

  it('refresh 填充 plugins', async () => {
    const list = [fakePlugin(), fakePlugin({ id: '#core-config', name: 'Config' })]
    listInstalledMock.mockResolvedValue(list)

    const { plugins, loading } = usePlugins()
    const p = refresh_()
    expect(loading.value).toBe(true)
    await p

    expect(listInstalledMock).toHaveBeenCalledTimes(1)
    expect(plugins.value).toHaveLength(2)
    expect(plugins.value[0].id).toBe('#plugin-ai-claude')
    expect(loading.value).toBe(false)
  })

  it('unload 成功后该项从列表移除', async () => {
    listInstalledMock.mockResolvedValue([
      fakePlugin(),
      fakePlugin({ id: '#core-config', name: 'Config' }),
    ])
    unloadMock.mockResolvedValue(undefined)

    const { plugins, unload } = usePlugins()
    await refresh_()
    await unload('#plugin-ai-claude')

    expect(unloadMock).toHaveBeenCalledWith('#plugin-ai-claude')
    expect(plugins.value).toHaveLength(1)
    expect(plugins.value[0].id).toBe('#core-config')
  })

  it('scan 设置 lastScan 并触发 refresh，loaded>0 推 success toast', async () => {
    scanMock.mockResolvedValue({ loaded: ['#plugin-x'], failed: [] })
    listInstalledMock.mockResolvedValue([fakePlugin({ id: '#plugin-x' })])

    const { lastScan, plugins, scan, scanning } = usePlugins()
    const p = scan()
    expect(scanning.value).toBe(true)
    await p

    expect(scanning.value).toBe(false)
    expect(lastScan.value).toEqual({ loaded: ['#plugin-x'], failed: [] })
    // scan 后触发 refresh
    expect(listInstalledMock).toHaveBeenCalledTimes(1)
    expect(plugins.value).toHaveLength(1)
    expect(pushNotificationMock).toHaveBeenCalledWith(
      'success',
      expect.any(String),
      expect.anything(),
    )
  })

  it('scan 有 failed 项时推 warning toast', async () => {
    scanMock.mockResolvedValue({ loaded: [], failed: [{ id: '#plugin-bad', reason: 'boom' }] })
    listInstalledMock.mockResolvedValue([])

    const { scan } = usePlugins()
    await scan()

    expect(pushNotificationMock).toHaveBeenCalledWith(
      'warning',
      expect.any(String),
      expect.anything(),
    )
  })

  it('matches 按 name/id/description/category 过滤', () => {
    const { matches } = usePlugins()
    const p = fakePlugin()

    expect(matches(p, 'claude')).toBe(true) // name（大小写不敏感）
    expect(matches(p, 'CLAUDE')).toBe(true)
    expect(matches(p, '#plugin-ai')).toBe(true) // id
    expect(matches(p, 'provider')).toBe(true) // description
    expect(matches(p, 'assistant')).toBe(true) // category
    expect(matches(p, 'git')).toBe(false)
    expect(matches(p, '')).toBe(true) // 空关键字匹配全部
  })

  it('操作失败时 pushNotification error', async () => {
    startMock.mockRejectedValue(new Error('plugin busy'))

    const { start } = usePlugins()
    await start('#plugin-ai-claude')

    expect(pushNotificationMock).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('plugin busy'),
      expect.anything(),
    )
  })

  it('setEnabled 调用 pluginApi.setEnabled 并刷新列表', async () => {
    setEnabledMock.mockResolvedValue(undefined)
    listInstalledMock.mockResolvedValue([fakePlugin({ enabled: false, state: 'Stopped' })])

    const { plugins, setEnabled } = usePlugins()
    await setEnabled('#plugin-ai-claude', false)

    expect(setEnabledMock).toHaveBeenCalledWith('#plugin-ai-claude', false)
    expect(listInstalledMock).toHaveBeenCalledTimes(1)
    expect(plugins.value[0].enabled).toBe(false)
  })

  describe('plugin/stateChanged 订阅', () => {
    it('模块加载时订阅一次', () => {
      expect(h.notifHandlers.has('plugin/stateChanged')).toBe(true)
    })

    it('Running/Stopped 更新对应项 state', async () => {
      listInstalledMock.mockResolvedValue([fakePlugin({ state: 'Running' })])
      const { plugins } = usePlugins()
      await refresh_()

      h.notifHandlers.get('plugin/stateChanged')!({ id: '#plugin-ai-claude', state: 'Stopped' })
      expect(plugins.value[0].state).toBe('Stopped')
    })

    it('Unloaded 移除该项', async () => {
      listInstalledMock.mockResolvedValue([fakePlugin()])
      const { plugins } = usePlugins()
      await refresh_()

      h.notifHandlers.get('plugin/stateChanged')!({
        id: '#plugin-ai-claude',
        state: 'Unloaded',
      })
      expect(plugins.value).toHaveLength(0)
    })

    it('未知 id 触发 refresh', async () => {
      listInstalledMock.mockResolvedValue([])
      await refresh_()
      listInstalledMock.mockClear()
      listInstalledMock.mockResolvedValue([fakePlugin({ id: '#plugin-new' })])

      h.notifHandlers.get('plugin/stateChanged')!({ id: '#plugin-new', state: 'Running' })
      // refresh 是 async，冲刷微任务
      await new Promise((r) => setTimeout(r, 0))

      expect(listInstalledMock).toHaveBeenCalledTimes(1)
    })
  })
})

// 便捷包装：从 usePlugins 取 refresh（保持各用例书写一致）
function refresh_() {
  return usePlugins().refresh()
}
