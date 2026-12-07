import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import WaterUsemobileView from '../WaterUsemobileView.vue'

const api = vi.hoisted(() => ({
  devices: vi.fn(async () => ({
    devices: [
      { serial: '49ec52f0', state: 'device', model: 'MI_5', product: 'gemini', width: 1080, height: 1920 },
      { serial: 'unauth1', state: 'unauthorized' },
    ],
  })),
  liveFrame: vi.fn(async () => ({ serial: '49ec52f0', width: 480, height: 853, mediaType: 'image/jpeg', image: 'AAA' })),
  lastShot: vi.fn(),
  readShot: vi.fn(),
}))
vi.mock('@/api/water', () => ({ usemobileApi: api }))
const notify = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('@/composables/useNotifications', () => ({ pushNotification: notify.push }))

describe('WaterUsemobileView', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    api.devices.mockClear()
    api.liveFrame.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('挂载即枚举设备（仅 device 态）并拉首帧', async () => {
    const w = mount(WaterUsemobileView)
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()
    expect(api.devices).toHaveBeenCalledTimes(1)
    expect(api.liveFrame).toHaveBeenCalledWith({ serial: '49ec52f0', maxWidth: 480, overlay: false })
    // unauthorized 台不进选择器
    expect(w.findAll('option')).toHaveLength(1)
    expect(w.get('img').attributes('src')).toBe('data:image/jpeg;base64,AAA')
    expect(w.get('.um-status').text()).toContain('480x853')
    w.unmount()
  })

  it('轮询每秒拉帧，暂停后停止', async () => {
    const w = mount(WaterUsemobileView)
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
    api.devices.mockRejectedValueOnce(new Error('adb missing'))
    const w = mount(WaterUsemobileView)
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()
    expect(notify.push).toHaveBeenCalledWith('error', expect.stringContaining('设备枚举失败'))
    expect(api.liveFrame).not.toHaveBeenCalled()
    w.unmount()
  })
})
