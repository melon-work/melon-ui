// useBarPrefsBoot 单测：等连接就绪再加载 / 每个页面生命周期只成功加载一次 / 加载落空后重试
// configApi 全量 mock，不发真实 RPC；authState 用响应式替身驱动就绪切换。

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'

vi.mock('@/api/config', () => ({
  configApi: {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  },
}))

vi.mock('@/api/client', async () => {
  const { reactive } = await import('vue')
  return {
    authState: reactive({ isAuthenticated: false, isConnected: false, isReady: false, isConnecting: false }),
    rpcClient: {},
  }
})

import { configApi } from '@/api/config'
import { authState } from '@/api/client'
import { loadBarPrefsOnReady, _resetBarPrefsBootForTest } from '../useBarPrefsBoot'

const mockedGet = vi.mocked(configApi.get)

const BAR_SECTIONS = ['layout/activitybar', 'layout/statusbar', 'layout/titlebar']

/** 迄今加载过的 section（按调用顺序） */
function requestedSections(): string[] {
  return mockedGet.mock.calls.map(([section]) => section)
}

/** 切换连接就绪状态，并让 watch 回调跑到发请求为止 */
async function setReady(ready: boolean): Promise<void> {
  authState.isConnected = ready
  authState.isReady = ready
  await nextTick()
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  mockedGet.mockResolvedValue(null)
  _resetBarPrefsBootForTest()
  authState.isConnected = false
  authState.isReady = false
})

describe('useBarPrefsBoot 加载时序', () => {
  it('未就绪时不发请求；就绪后加载三段', async () => {
    loadBarPrefsOnReady()
    expect(requestedSections()).toEqual([])

    await setReady(true)
    expect(requestedSections()).toEqual(BAR_SECTIONS)
  })

  it('调用时已就绪（mock 模式 connect() 同步置就绪）：立即加载', async () => {
    await setReady(true)
    loadBarPrefsOnReady()
    await flushPromises()

    expect(requestedSections()).toEqual(BAR_SECTIONS)
  })

  it('重复调用幂等：只注册一个监听，不重复加载', async () => {
    loadBarPrefsOnReady()
    loadBarPrefsOnReady()

    await setReady(true)
    expect(requestedSections()).toEqual(BAR_SECTIONS)
  })
})

describe('useBarPrefsBoot 只成功加载一次', () => {
  it('重连（就绪 → 断开 → 就绪）不重拉：保住断连期间未落盘的本地切换', async () => {
    loadBarPrefsOnReady()
    await setReady(true)
    expect(requestedSections()).toEqual(BAR_SECTIONS)

    await setReady(false)
    await setReady(true)
    expect(requestedSections()).toEqual(BAR_SECTIONS)
  })

  it('首次加载期间断线（落空）→ 下一次就绪重试，成功后不再重拉', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    mockedGet.mockImplementation(() => gate.then(() => null))

    loadBarPrefsOnReady()
    await setReady(true) // 发起加载，响应挂在 gate 上
    expect(requestedSections()).toEqual(BAR_SECTIONS)

    await setReady(false) // 响应回来之前连接断开
    release()
    await flushPromises()
    // 本次落空（loader 已回落默认），不能算加载成功
    await setReady(true)
    expect(requestedSections()).toEqual([...BAR_SECTIONS, ...BAR_SECTIONS])

    // 重试成功后停止监听
    await setReady(false)
    await setReady(true)
    expect(requestedSections()).toEqual([...BAR_SECTIONS, ...BAR_SECTIONS])
  })
})
