// useMarket 单测（阶段 12B）
// 覆盖：
// 1. refresh(force) → items/bundles/indexMeta/shadowed 填充 + loading 切换 + hasLoaded
// 2. refresh 失败 → error 置位 + 错误 toast
// 3. install(targets) → marketApi.install 调用 + 每个 target 预置 downloading 进度
// 4. install 前置失败（-3207x 同步错误）→ 不建进度 + 错误 toast
// 5. market/onProgress 推进：downloading 就地更新；done → 同时刷新 market/list(false)
//    与 usePlugins().refresh()（12B-09）+ 成功 toast + 进度清理
// 6. error/cancelled → 进度清理还原 + 错误 toast

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { InstallProgress, MarketList } from '@/api/market'

// vi.hoisted 确保 mock 变量在 vi.mock 工厂中可访问
const {
  listMock,
  infoMock,
  planMock,
  installMock,
  updateMock,
  uninstallMock,
  cancelInstallMock,
  getInstallStatusMock,
} = vi.hoisted(() => ({
  listMock: vi.fn(),
  infoMock: vi.fn(),
  planMock: vi.fn(),
  installMock: vi.fn(),
  updateMock: vi.fn(),
  uninstallMock: vi.fn(),
  cancelInstallMock: vi.fn(),
  getInstallStatusMock: vi.fn(),
}))

const { pushNotificationMock } = vi.hoisted(() => ({
  pushNotificationMock: vi.fn(() => 'notif-test'),
}))

const { listInstalledMock } = vi.hoisted(() => ({
  listInstalledMock: vi.fn(),
}))

// market/onProgress 的模块级订阅 handler 捕获（useMarket 模块加载时订阅一次）
const h = vi.hoisted(() => ({
  marketProgress: null as null | ((p: any) => void),
}))

vi.mock('@/api/market', () => ({
  marketApi: {
    list: listMock,
    info: infoMock,
    plan: planMock,
    install: installMock,
    update: updateMock,
    uninstall: uninstallMock,
    cancelInstall: cancelInstallMock,
    getInstallStatus: getInstallStatusMock,
  },
  onMarketProgress: (cb: (p: any) => void) => {
    h.marketProgress = cb
    return () => {}
  },
}))

vi.mock('@/api/plugin', () => ({
  pluginApi: {
    listInstalled: listInstalledMock,
    info: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    restart: vi.fn(),
    unload: vi.fn(),
    setEnabled: vi.fn(),
    scan: vi.fn(),
  },
}))

// 避免拉起真实 client.ts 依赖链（usePlugins 模块级订阅 plugin/stateChanged 也走这里）
vi.mock('@/api/client', () => ({
  rpcClient: { onNotification: vi.fn(() => () => {}) },
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: pushNotificationMock,
}))

import { useMarket, _resetForTest } from '../useMarket'



function fakeList(overrides: Partial<MarketList> = {}): MarketList {
  return {
    schemaVersion: 1,
    indexName: 'melon-official-mock-index',
    updatedAt: '2026-12-01T08:00:00Z',
    indexUrl: 'http://127.0.0.1:8080/market/index.json',
    shadowed: [{ id: '#plugin-stale', userVersion: '0.2.0', effectiveVersion: '0.3.0' }],
    plugins: [
      {
        id: '#plugin-market-demo',
        name: 'Market Demo',
        category: ['demo'],
        description: '演示插件',
        latestVersion: '1.2.0',
        installableVersion: '1.2.0',
        installed: null,
        updateAvailable: false,
        compatible: true,
        incompatibilityReason: null,
      },
    ],
    bundles: [
      {
        id: 'water-suite',
        name: 'Water 套件',
        category: ['water'],
        description: '一键装齐',
        members: [],
        memberCount: 0,
        installedCount: 0,
        updateAvailable: false,
      },
    ],
    ...overrides,
  }
}

/** 冲刷微任务（refresh/usePlugins().refresh 是 async，等一拍宏任务让微任务队列清空） */
function flush(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0))
}

describe('useMarket', () => {
  beforeEach(() => {
    _resetForTest()
    listMock.mockReset()
    infoMock.mockReset()
    planMock.mockReset()
    installMock.mockReset()
    updateMock.mockReset()
    uninstallMock.mockReset()
    cancelInstallMock.mockReset()
    getInstallStatusMock.mockReset()
    listInstalledMock.mockReset().mockResolvedValue([])
    pushNotificationMock.mockClear()
  })

  it('refresh(force) 填充 items/bundles/indexMeta/shadowed，loading 切换', async () => {
    listMock.mockResolvedValue(fakeList())

    const m = useMarket()
    const p = m.refresh(true)
    expect(m.loading.value).toBe(true)
    await p

    expect(listMock).toHaveBeenCalledTimes(1)
    expect(listMock).toHaveBeenCalledWith(true)
    expect(m.loading.value).toBe(false)
    expect(m.items.value).toHaveLength(1)
    expect(m.items.value[0].id).toBe('#plugin-market-demo')
    expect(m.bundles.value).toHaveLength(1)
    expect(m.indexMeta.value).toEqual({
      indexName: 'melon-official-mock-index',
      updatedAt: '2026-12-01T08:00:00Z',
      indexUrl: 'http://127.0.0.1:8080/market/index.json',
    })
    expect(m.shadowed.value).toHaveLength(1)
    expect(m.hasLoaded()).toBe(true)
  })

  it('refresh 失败 → error 置位 + 错误 toast，loading 复位', async () => {
    listMock.mockRejectedValue(new Error('fetch failed'))

    const m = useMarket()
    await m.refresh(false)

    expect(listMock).toHaveBeenCalledWith(false)
    expect(m.loading.value).toBe(false)
    expect(m.error.value).toBe('fetch failed')
    expect(m.items.value).toHaveLength(0)
    expect(m.hasLoaded()).toBe(false)
    expect(pushNotificationMock).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('fetch failed'),
      expect.anything(),
    )
  })

  it('install(targets) 调 marketApi.install 并为每个 target 预置 downloading 进度', async () => {
    installMock.mockResolvedValue({ installId: 'inst-1' })

    const m = useMarket()
    await m.install([{ id: '#plugin-market-demo' }, { id: '#plugin-second' }])

    expect(installMock).toHaveBeenCalledTimes(1)
    expect(installMock.mock.calls[0][0]).toEqual([
      { id: '#plugin-market-demo' },
      { id: '#plugin-second' },
    ])
    expect(m.installs.value.get('#plugin-market-demo')).toMatchObject({
      installId: 'inst-1',
      id: '#plugin-market-demo',
      phase: 'downloading',
    })
    expect(m.installs.value.get('#plugin-second')).toMatchObject({
      installId: 'inst-1',
      phase: 'downloading',
    })
  })

  it('install 前置失败（-3207x 同步错误）→ 不建进度 + 错误 toast', async () => {
    installMock.mockRejectedValue(Object.assign(new Error('InstallBusy'), { code: -32078 }))

    const m = useMarket()
    await m.install([{ id: '#plugin-market-demo' }])

    expect(m.installs.value.size).toBe(0)
    expect(pushNotificationMock).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('InstallBusy'),
      expect.anything(),
    )
  })

  describe('market/onProgress 订阅', () => {
    it('模块加载时订阅一次', () => {
      expect(typeof h.marketProgress).toBe('function')
    })

    it('downloading 就地更新 installs', async () => {
      installMock.mockResolvedValue({ installId: 'inst-1' })
      const m = useMarket()
      await m.install([{ id: '#plugin-market-demo' }])

      const p: InstallProgress = {
        installId: 'inst-1',
        id: '#plugin-market-demo',
        phase: 'downloading',
        downloaded: 1_048_576,
        total: 2_097_152,
      }
      h.marketProgress!(p)
      await flush()

      expect(m.installs.value.get('#plugin-market-demo')).toMatchObject({
        phase: 'downloading',
        downloaded: 1_048_576,
        total: 2_097_152,
      })
    })

    it('done → 清进度 + 同时刷新 market/list(false) 与 usePlugins + 成功 toast', async () => {
      listMock.mockResolvedValue(fakeList())
      installMock.mockResolvedValue({ installId: 'inst-1' })
      const m = useMarket()
      await m.refresh(true)
      await m.install([{ id: '#plugin-market-demo' }])
      listMock.mockClear()

      h.marketProgress!({
        installId: 'inst-1',
        id: '#plugin-market-demo',
        phase: 'done',
        version: '1.2.0',
      })
      await flush()

      // 进度清理（卡片还原）
      expect(m.installs.value.has('#plugin-market-demo')).toBe(false)
      // 同时刷新市场（refresh(false)）与已安装清单（usePlugins().refresh()）——12B-09
      expect(listMock).toHaveBeenCalledTimes(1)
      expect(listMock).toHaveBeenCalledWith(false)
      expect(listInstalledMock).toHaveBeenCalledTimes(1)
      // 成功 toast
      expect(pushNotificationMock).toHaveBeenCalledWith(
        'success',
        expect.stringContaining('1.2.0'),
        expect.anything(),
      )
    })

    it('批量 done（versions[]）清理全部涉及目标', async () => {
      installMock.mockResolvedValue({ installId: 'inst-2' })
      const m = useMarket()
      await m.install([{ id: '#plugin-a' }, { id: '#plugin-b' }])
      expect(m.installs.value.size).toBe(2)

      h.marketProgress!({
        installId: 'inst-2',
        id: '#plugin-b',
        phase: 'done',
        versions: [
          { id: '#plugin-a', version: '1.0.0' },
          { id: '#plugin-b', version: '2.0.0' },
        ],
      })
      await flush()

      expect(m.installs.value.size).toBe(0)
    })

    // 2026-12-04 实测后端的真实形态：逐包阶段带 id，整组级 installing / done 只带 installId。
    // 旧实现遇到不带 id 的事件直接丢弃，页面因此永远停在「解压中」。
    it('整组级阶段不带 id：installing 作用到该次安装的全部条目，done 清理并刷新', async () => {
      listMock.mockResolvedValue(fakeList())
      installMock.mockResolvedValue({ installId: 'inst-5' })
      const m = useMarket()
      await m.install([{ id: '#plugin-a' }, { id: '#plugin-b' }])
      listMock.mockClear()

      h.marketProgress!({ installId: 'inst-5', id: '#plugin-a', phase: 'extracting', position: 1, count: 2 })
      h.marketProgress!({ installId: 'inst-5', phase: 'installing', count: 2 })
      await flush()
      expect(m.installs.value.get('#plugin-a')?.phase).toBe('installing')
      expect(m.installs.value.get('#plugin-b')?.phase).toBe('installing')

      h.marketProgress!({
        installId: 'inst-5',
        phase: 'done',
        versions: [
          { id: '#plugin-a', version: '1.0.0' },
          { id: '#plugin-b', version: '2.0.0' },
        ],
      })
      await flush()
      expect(m.installs.value.size).toBe(0)
      expect(listMock).toHaveBeenCalledWith(false)
      expect(listInstalledMock).toHaveBeenCalledTimes(1)
      expect(pushNotificationMock).toHaveBeenCalledWith(
        'success',
        expect.stringContaining('#plugin-a v1.0.0'),
        expect.anything(),
      )
    })

    it('done 不带 id 且本页没有登记进度（别处发起的安装）仍刷新列表', async () => {
      listMock.mockResolvedValue(fakeList())
      useMarket()
      listMock.mockClear()

      h.marketProgress!({
        installId: 'inst-elsewhere',
        phase: 'done',
        versions: [{ id: '#plugin-x', version: '3.0.0' }],
      })
      await flush()
      expect(listMock).toHaveBeenCalledWith(false)
      expect(listInstalledMock).toHaveBeenCalledTimes(1)
    })

    it('error / cancelled 不带 id：按 installId 清理该次安装的全部条目', async () => {
      installMock.mockResolvedValue({ installId: 'inst-6' })
      const m = useMarket()
      await m.install([{ id: '#plugin-a' }, { id: '#plugin-b' }])
      h.marketProgress!({ installId: 'inst-6', phase: 'cancelled' })
      await flush()
      expect(m.installs.value.size).toBe(0)

      installMock.mockResolvedValue({ installId: 'inst-7' })
      await m.install([{ id: '#plugin-a' }])
      h.marketProgress!({
        installId: 'inst-7',
        phase: 'error',
        error: { code: -32076, message: 'PackageInvalid: 包校验失败' },
      })
      await flush()
      expect(m.installs.value.size).toBe(0)
      expect(pushNotificationMock).toHaveBeenCalledWith(
        'error',
        expect.stringContaining('#plugin-a'),
        expect.anything(),
      )
    })

    it('error → 清进度还原 + 错误 toast（透出后端 message 原文）', async () => {
      installMock.mockResolvedValue({ installId: 'inst-3' })
      const m = useMarket()
      await m.install([{ id: '#plugin-market-demo' }])

      h.marketProgress!({
        installId: 'inst-3',
        id: '#plugin-market-demo',
        phase: 'error',
        error: { code: -32074, message: 'ChecksumMismatch: 工件 sha256 校验失败' },
      })
      await flush()

      expect(m.installs.value.has('#plugin-market-demo')).toBe(false)
      // error 不触发刷新（done 才刷）
      expect(listMock).not.toHaveBeenCalled()
      expect(pushNotificationMock).toHaveBeenCalledWith(
        'error',
        expect.stringContaining('sha256'),
        expect.anything(),
      )
    })

    it('cancelled → 清进度还原 + 错误 toast', async () => {
      installMock.mockResolvedValue({ installId: 'inst-4' })
      const m = useMarket()
      await m.install([{ id: '#plugin-market-demo' }])

      h.marketProgress!({ installId: 'inst-4', id: '#plugin-market-demo', phase: 'cancelled' })
      await flush()

      expect(m.installs.value.has('#plugin-market-demo')).toBe(false)
      expect(pushNotificationMock).toHaveBeenCalledWith(
        'error',
        expect.stringContaining('取消'),
        expect.anything(),
      )
    })
  })

  it('_resetForTest 复位全部模块级状态', async () => {
    listMock.mockResolvedValue(fakeList())
    installMock.mockResolvedValue({ installId: 'inst-5' })
    const m = useMarket()
    await m.refresh(true)
    await m.install([{ id: '#plugin-market-demo' }])
    expect(m.items.value).toHaveLength(1)
    expect(m.installs.value.size).toBe(1)

    _resetForTest()
    expect(m.items.value).toHaveLength(0)
    expect(m.bundles.value).toHaveLength(0)
    expect(m.installs.value.size).toBe(0)
    expect(m.error.value).toBeNull()
    expect(m.loading.value).toBe(false)
    expect(m.indexMeta.value).toEqual({ indexName: '', updatedAt: '', indexUrl: '' })
    expect(m.shadowed.value).toHaveLength(0)
    expect(m.hasLoaded()).toBe(false)
  })

  // ── 阶段 12C 扩展 ──

  it('plan(targets, mode) 调用 marketApi.plan 并返回结果；失败返回 null 并推错误 toast', async () => {
    const mockPlan = {
      items: [
        { id: '#plugin-market-demo', version: '1.2.0', action: 'install', origin: 'target', running: false },
      ],
      missing: [],
      dependents: [],
    }
    planMock.mockResolvedValue(mockPlan)

    const m = useMarket()
    const res = await m.plan([{ id: '#plugin-market-demo' }], 'install')
    expect(planMock).toHaveBeenCalledWith([{ id: '#plugin-market-demo' }], 'install')
    expect(res).toEqual(mockPlan)

    planMock.mockRejectedValue(new Error('plan failed'))
    const errRes = await m.plan([{ id: '#plugin-x' }], 'update')
    expect(errRes).toBeNull()
    expect(pushNotificationMock).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('plan failed'),
      expect.anything(),
    )
  })

  it('update(targets) 调 marketApi.update 并预置 downloading 进度', async () => {
    updateMock.mockResolvedValue({ installId: 'upd-1' })

    const m = useMarket()
    await m.update([{ id: '#plugin-ai-claude' }])

    expect(updateMock).toHaveBeenCalledWith([{ id: '#plugin-ai-claude' }])
    expect(m.installs.value.get('#plugin-ai-claude')).toMatchObject({
      installId: 'upd-1',
      id: '#plugin-ai-claude',
      phase: 'downloading',
    })
  })

  it('updateAll() 收集所有 updateAvailable 插件一次调用 update(targets)', async () => {
    listMock.mockResolvedValue(
      fakeList({
        plugins: [
          {
            id: '#plugin-a',
            name: 'A',
            category: ['demo'],
            description: '',
            latestVersion: '2.0.0',
            installableVersion: '2.0.0',
            installed: { version: '1.0.0', source: 'market', managed: true },
            updateAvailable: true,
            compatible: true,
            incompatibilityReason: null,
          },
          {
            id: '#plugin-b',
            name: 'B',
            category: ['demo'],
            description: '',
            latestVersion: '1.0.0',
            installableVersion: '1.0.0',
            installed: { version: '1.0.0', source: 'market', managed: true },
            updateAvailable: false,
            compatible: true,
            incompatibilityReason: null,
          },
          {
            id: '#plugin-c',
            name: 'C',
            category: ['demo'],
            description: '',
            latestVersion: '3.0.0',
            installableVersion: '3.0.0',
            installed: { version: '2.0.0', source: 'bundled', managed: false },
            updateAvailable: true,
            compatible: true,
            incompatibilityReason: null,
          },
        ],
        bundles: [],
      }),
    )
    updateMock.mockResolvedValue({ installId: 'upd-all' })

    const m = useMarket()
    await m.refresh(true)
    await m.updateAll()

    expect(updateMock).toHaveBeenCalledTimes(1)
    expect(updateMock).toHaveBeenCalledWith([{ id: '#plugin-a' }, { id: '#plugin-c' }])
  })

  it('uninstall(targets, purgeConfig) 调 marketApi.uninstall 并刷新两处列表', async () => {
    uninstallMock.mockResolvedValue(undefined)
    listMock.mockResolvedValue(fakeList())

    const m = useMarket()
    const ok = await m.uninstall([{ id: '#plugin-market-demo' }], true)

    expect(ok).toBe(true)
    expect(uninstallMock).toHaveBeenCalledWith([{ id: '#plugin-market-demo' }], true)
    expect(listMock).toHaveBeenCalledWith(false)
    expect(listInstalledMock).toHaveBeenCalledTimes(1)
    expect(pushNotificationMock).toHaveBeenCalledWith(
      'success',
      expect.stringContaining('#plugin-market-demo'),
      expect.anything(),
    )
  })

  it('cancelInstall(installId) 调 marketApi.cancelInstall；批量 cancelled 清理同 installId 全部项', async () => {
    installMock.mockResolvedValue({ installId: 'inst-batch' })
    cancelInstallMock.mockResolvedValue(undefined)

    const m = useMarket()
    await m.install([{ id: '#plugin-a' }, { id: '#plugin-b' }])
    await m.cancelInstall('inst-batch')
    expect(cancelInstallMock).toHaveBeenCalledWith('inst-batch')

    h.marketProgress!({ installId: 'inst-batch', id: '#plugin-a', phase: 'cancelled' })
    await flush()
    expect(m.installs.value.size).toBe(0)
  })
})
