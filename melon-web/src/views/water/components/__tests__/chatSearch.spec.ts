import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import ChatSearchBar from '../ChatSearchBar.vue'
import { splitHighlightParts, searchKindLabel } from '../chatSearch'
import { formatDateTime, formatDateTimeFull, formatShortDateTime } from '../formatTime'
import type { TimelineSearchHit } from '@/api/water'

describe('formatTime & chatSearch helpers', () => {
  it('formatDateTime / formatDateTimeFull / formatShortDateTime 格式化与非法值兜底', () => {
    const ts = new Date(2026, 11, 2, 9, 5, 7).getTime() // 2026-12-02 09:05:07 本地时区
    expect(formatDateTime(ts)).toBe('2026-12-02 09:05')
    expect(formatDateTimeFull(ts)).toBe('2026-12-02 09:05:07')
    expect(formatShortDateTime(ts, 2026)).toBe('12-02 09:05')
    expect(formatShortDateTime(ts, 2027)).toBe('2026-12-02 09:05')
    expect(formatDateTime(0)).toBe('')
    expect(formatDateTime(undefined)).toBe('')
    expect(formatDateTimeFull(NaN)).toBe('')
  })

  it('splitHighlightParts 大小写不敏感多处拆分并保留原文大小写', () => {
    expect(splitHighlightParts('检查 WebSocket 和 websocket 重连', 'WEBSOCKET')).toEqual([
      { text: '检查 ', hit: false },
      { text: 'WebSocket', hit: true },
      { text: ' 和 ', hit: false },
      { text: 'websocket', hit: true },
      { text: ' 重连', hit: false },
    ])
    expect(searchKindLabel('thinking')).toBe('思考')
    expect(searchKindLabel('toolCall')).toBe('工具')
  })
})

describe('ChatSearchBar.vue', () => {
  const hits: TimelineSearchHit[] = [
    { eventSeq: 12, kind: 'user', ts: new Date(2026, 11, 2, 10, 0).getTime(), snippet: '请检查 WebSocket 重连', matchCount: 1 },
    { eventSeq: 88, kind: 'thinking', ts: new Date(2026, 11, 2, 10, 1).getTime(), snippet: '分析 websocket 心跳超时', matchCount: 2 },
  ]

  it('输入、计数、键盘导航（Enter/Shift+Enter/Esc）与命中列表展开点击', async () => {
    const w = mount(ChatSearchBar, {
      props: {
        open: true,
        query: 'websocket',
        matches: hits,
        totalMatches: 2,
        activeIndex: 0,
        searching: false,
      },
    })
    expect(w.find('[data-test="chat-search-count"]').text()).toBe('1 / 2')

    const input = w.find('[data-test="chat-search-input"]')
    await input.setValue('ws')
    expect(w.emitted('update:query')?.[0]).toEqual(['ws'])

    await input.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('next')).toHaveLength(1)
    await input.trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(w.emitted('prev')).toHaveLength(1)

    // 展开命中列表并校验关键词高亮 + 点击选择
    expect(w.find('[data-test="chat-search-results"]').exists()).toBe(false)
    await w.find('[data-test="chat-search-toggle-list"]').trigger('click')
    const rows = w.findAll('.sr-item')
    expect(rows).toHaveLength(2)
    expect(rows[0].find('.sr-mark').text()).toBe('WebSocket')
    expect(rows[1].text()).toContain('×2')
    await rows[1].trigger('click')
    expect(w.emitted('select')?.[0]).toEqual([1])

    // Esc 关闭
    await input.trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(1)
  })
})
