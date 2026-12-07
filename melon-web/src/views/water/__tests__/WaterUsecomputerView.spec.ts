import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import WaterUsecomputerView from '../WaterUsecomputerView.vue'

const api = vi.hoisted(() => ({
  displays: vi.fn(async () => ({
    displays: [
      { index: 0, origin: { x: 0, y: 0 }, width: 1366, height: 768, scale: 1, primary: true },
      { index: 1, origin: { x: -120, y: -1080 }, width: 1920, height: 1080, scale: 1, primary: false },
    ],
  })),
  liveFrame: vi.fn(async () => ({ display: 0, width: 960, height: 540, mediaType: 'image/png', image: 'AAA' })),
  lastShot: vi.fn(),
  readShot: vi.fn(),
}))
vi.mock('@/api/water', () => ({ usecomputerApi: api }))
const notify = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('@/composables/useNotifications', () => ({ pushNotification: notify.push }))

describe('WaterUsecomputerView', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    api.displays.mockClear()
    api.liveFrame.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('挂载即枚举显示器并拉首帧（主屏缺省）', async () => {
    const w = mount(WaterUsecomputerView)
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()
    expect(api.displays).toHaveBeenCalledTimes(1)
    expect(api.liveFrame).toHaveBeenCalledWith({ display: 0, maxWidth: 960, overlay: false })
    expect(w.findAll('option')).toHaveLength(2)
    expect(w.get('img').attributes('src')).toBe('data:image/png;base64,AAA')
    expect(w.get('.uc-status').text()).toContain('960x540')
    w.unmount()
  })

  it('轮询每秒拉帧，暂停后停止', async () => {
    const w = mount(WaterUsecomputerView)
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()
    const calls0 = api.liveFrame.mock.calls.length
    await vi.advanceTimersByTimeAsync(2100)
    expect(api.liveFrame.mock.calls.length).toBeGreaterThanOrEqual(calls0 + 2)
    await w.get('.btn').trigger('click') // 暂停
    const paused = api.liveFrame.mock.calls.length
    await vi.advanceTimersByTimeAsync(2100)
    expect(api.liveFrame.mock.calls.length).toBe(paused)
    w.unmount()
  })

  it('枚举失败提示一次且不轮询', async () => {
    api.displays.mockRejectedValueOnce(new Error('no desktop'))
    const w = mount(WaterUsecomputerView)
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()
    expect(notify.push).toHaveBeenCalledWith('error', expect.stringContaining('显示器枚举失败'))
    expect(api.liveFrame).not.toHaveBeenCalled()
    w.unmount()
  })
})
