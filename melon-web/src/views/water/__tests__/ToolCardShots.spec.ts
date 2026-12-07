import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ToolCard from '../components/ToolCard.vue'
import { clearShotCache } from '../components/shotCache'
import type { WaterItem } from '@/api/water'

beforeEach(() => { api.readShot.mockClear(); clearShotCache() })

const api = vi.hoisted(() => ({
  readShot: vi.fn(async () => ({ mediaType: 'image/jpeg', data: 'QUJD' })),
  checkpointFileContent: vi.fn(),
}))
// onWaterNotification：ToolCard → useProjectCreate/useWater 传递引入的运行时导出
vi.mock('@/api/water', () => ({
  usecomputerApi: api,
  waterApi: { checkpointFileContent: api.checkpointFileContent },
  onWaterNotification: vi.fn(),
}))

function toolItem(images?: unknown[]): WaterItem {
  return {
    itemId: 'i1', turnId: 't1', sessionId: 's1', type: 'toolCall', status: 'completed',
    seq: 0, createdAt: Date.now(),
    content: {
      tool: 'computer_click', args: { x: 1, y: 2 }, risk: 'c',
      result: { isOk: true, summary: 'click ✓ (+screenshot)', truncated: false, images },
    },
  }
}

describe('ToolCard 结果截图', () => {
  it('结果带图：readShot 拉图渲染小图，点击放大', async () => {
    const w = mount(ToolCard, { props: { item: toolItem([{ path: 'X:/1.jpg', mediaType: 'image/jpeg', width: 1366, height: 768 }]) } })
    await flushPromises()
    expect(api.readShot).toHaveBeenCalledWith('X:/1.jpg')
    expect(w.find('.tc-shot').attributes('src')).toBe('data:image/jpeg;base64,QUJD')
    await w.find('.tc-shot').trigger('click')
    expect(w.find('.tc-shot').classes()).toContain('big')
  })

  it('读取失败（TTL 过期）：降级为不可用 chip', async () => {
    api.readShot.mockRejectedValueOnce(new Error('gone'))
    const w = mount(ToolCard, { props: { item: toolItem([{ path: 'X:/2.jpg', mediaType: 'image/jpeg', width: 1, height: 1 }]) } })
    await flushPromises()
    expect(w.find('.tc-shot-miss').text()).toContain('截图不可用')
  })

  it('无图结果不渲染截图条；同路径命中缓存只拉一次', async () => {
    const w0 = mount(ToolCard, { props: { item: toolItem() } })
    expect(w0.find('.tc-shots').exists()).toBe(false)
    const item = toolItem([{ path: 'X:/c.jpg', mediaType: 'image/jpeg', width: 2, height: 2 }])
    const w1 = mount(ToolCard, { props: { item } })
    const w2 = mount(ToolCard, { props: { item } })
    await flushPromises()
    expect(api.readShot).toHaveBeenCalledTimes(1)
    expect(w1.find('.tc-shot').exists()).toBe(true)
    expect(w2.find('.tc-shot').exists()).toBe(true)
  })
})
