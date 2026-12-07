import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { currentDotIndex, currentPromptIndex } from '../navDots'
import NavDots from '../NavDots.vue'
import type { TimelinePromptEntry, WaterItem } from '@/api/water'

afterEach(() => {
  vi.useRealTimers()
})

describe('navDots.currentDotIndex & currentPromptIndex', () => {
  it('视口 30% 线上方最后一个点', () => {
    expect(currentDotIndex([100, 500, 900], 0, 800)).toBe(0)      // y=240
    expect(currentDotIndex([100, 500, 900], 400, 800)).toBe(1)    // y=640
    expect(currentDotIndex([100, 500, 900], 900, 800)).toBe(2)    // y=1140
  })

  it('空列表恒 0；滚动到首个点之上回退 0', () => {
    expect(currentDotIndex([], 100, 800)).toBe(0)
    expect(currentDotIndex([100, 500], 0, 100)).toBe(0) // y=30，无点命中
  })

  it('currentPromptIndex：早期未加载条目为 null 时仍返回全量列表精确下标', () => {
    // 前 3 条未加载（null），后 2 条已加载（100, 600）
    expect(currentPromptIndex([null, null, null, 100, 600], 0, 800)).toBe(3)
    expect(currentPromptIndex([null, null, null, 100, 600], 500, 800)).toBe(4)
    // 视口停在所有已加载项之上 → 回落首个已加载下标 3（而非错位到 0）
    expect(currentPromptIndex([null, null, null, 500, 900], 0, 100)).toBe(3)
    expect(currentPromptIndex([null, null], 0, 800)).toBe(0)
  })
})

describe('NavDots.vue Kimi 风格完整目录与停靠侧切换', () => {
  const fullPrompts: TimelinePromptEntry[] = [
    { eventSeq: 1, text: '最早的历史提问一', ts: new Date(2026, 10, 1, 9, 15).getTime() },
    { eventSeq: 15, text: '中期的历史提问二', ts: new Date(2026, 10, 2, 10, 30).getTime() },
    { eventSeq: 120, text: '最近已加载提问三', ts: new Date(2026, 10, 3, 14, 45).getTime() },
  ]
  const loadedItems: WaterItem[] = [
    { itemId: 'ev-120', turnId: 't3', sessionId: 's1', type: 'user', status: 'completed', content: { text: '最近已加载提问三' }, seq: 120, createdAt: fullPrompts[2].ts },
  ]

  it('展示全部历史提问圆点（含未加载早期项），悬停展开完整目录列表而非单条 tooltip', async () => {
    vi.useFakeTimers()
    const w = mount(NavDots, {
      props: { items: loadedItems, prompts: fullPrompts, scrollEl: null, side: 'left' },
    })
    expect(w.find('.nav-dots').classes()).toContain('side-left')
    // 全量 3 个圆点全部展示（其中前 2 个为未加载的早期历史）
    const dots = w.findAll('.nd')
    expect(dots).toHaveLength(3)
    expect(dots[0].classes()).toContain('unloaded')
    expect(dots[2].classes()).not.toContain('unloaded')

    // 初始浮层未渲染；悬停后一次性展示全部 3 条完整目录项
    expect(w.find('.nav-popover').exists()).toBe(false)
    await w.find('.nav-dots').trigger('mouseenter')
    expect(w.find('.nav-popover').exists()).toBe(true)
    const rows = w.findAll('.np-item')
    expect(rows).toHaveLength(3)
    expect(rows[0].text()).toContain('Q1')
    expect(rows[0].text()).toContain('最早的历史提问一')
    expect(rows[0].text()).toContain('早期')
    expect(rows[2].text()).toContain('Q3')
    expect(rows[2].text()).toContain('最近已加载提问三')

    // 点击早期提问 → emit jump 携带精确 eventSeq 并收起浮层
    await rows[0].trigger('click')
    expect(w.emitted('jump')?.[0]).toEqual([expect.objectContaining({ eventSeq: 1, itemId: 'ev-1', loaded: false })])
    expect(w.find('.nav-popover').exists()).toBe(false)

    // 悬停后移出 200ms 延迟收起（hover-intent）
    await w.find('.nav-dots').trigger('mouseenter')
    expect(w.find('.nav-popover').exists()).toBe(true)
    await w.find('.nav-dots').trigger('mouseleave')
    vi.advanceTimersByTime(100)
    expect(w.find('.nav-popover').exists()).toBe(true)
    vi.advanceTimersByTime(150)
    await w.vm.$nextTick()
    expect(w.find('.nav-popover').exists()).toBe(false)
  })

  it('支持在目录标题栏点击一键切换左/右停靠', async () => {
    const w = mount(NavDots, {
      props: { items: loadedItems, prompts: fullPrompts, scrollEl: null, side: 'left' },
    })
    await w.find('.nav-dots').trigger('mouseenter')
    await w.find('[data-test="nav-toggle-side"]').trigger('click')
    expect(w.emitted('toggle-side')).toHaveLength(1)
  })
})
