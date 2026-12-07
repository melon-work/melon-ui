import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import TimelineItem from '../TimelineItem.vue'
import { waterApi, type WaterItem, type ApprovalRequest } from '@/api/water'

// ── mock waterApi：ToolCard write 完成态会拉 checkpoint 前态 ──
// （onWaterNotification：ToolCard → useProjectCreate/useWater 传递引入的运行时导出）
vi.mock('@/api/water', () => ({
  waterApi: { checkpointFileContent: vi.fn(async () => ({ content: '' })), sessionGetEntries: vi.fn(async () => ({ entries: [] })) },
  onWaterNotification: vi.fn(),
}))

function makeItem(type: string, content: any): WaterItem {
  return { itemId: 'x1', turnId: 't1', sessionId: 's1', type, status: 'completed', content, seq: 1, createdAt: 1 }
}

describe('TimelineItem 文档流', () => {
  it('user：文档流块 + @chip 渲染 + 保留 .user-bubble 别名', () => {
    const w = mount(TimelineItem, { props: { item: makeItem('user', { text: '看 @a/b.rs 下' }) } })
    expect(w.find('.user-msg').exists()).toBe(true)
    expect(w.find('.user-bubble').exists()).toBe(true) // e2e 别名
    expect(w.find('.file-chip').text()).toBe('a/b.rs')
    expect(w.find('.user-bubble').text()).toContain('看 ')
  })

  it('thinking：默认折叠，点击展开', async () => {
    const w = mount(TimelineItem, { props: { item: makeItem('thinking', { text: '想…' }) } })
    expect(w.find('.think-body').exists()).toBe(false)
    await w.find('.think-head').trigger('click')
    expect(w.find('.think-body').text()).toContain('想…')
  })

  it('usage：尾标渲染 in/out/stopReason', () => {
    const w = mount(TimelineItem, {
      props: { item: makeItem('usage', { inputTokens: 1204, outputTokens: 3412, stopReason: 'end_turn', durationMs: 4200 }) },
    })
    expect(w.find('.usage-mark').text()).toContain('1,204')
    expect(w.find('.usage-mark').text()).toContain('3,412')
    expect(w.find('.usage-mark').text()).toContain('end_turn')
    expect(w.find('.usage-mark').text()).toContain('4.2s')
  })

  it('usage：user_cancel 标橙', () => {
    const w = mount(TimelineItem, {
      props: { item: makeItem('usage', { inputTokens: 1, outputTokens: 2, stopReason: 'user_cancel' }) },
    })
    expect(w.find('.usage-mark .cancel').exists()).toBe(true)
  })

  it('usage：缓存命中率（cacheRead>0 显示 NN%；cacheRead=0 / 无缓存字段不渲染）', () => {
    // 6500 / (300 + 6500 + 200) = 92.86% → 93%；↑ 实耗含两缓存字段 = 7,000
    const w = mount(TimelineItem, {
      props: { item: makeItem('usage', { inputTokens: 300, cacheReadTokens: 6500, cacheCreationTokens: 200, outputTokens: 400, stopReason: 'end_turn' }) },
    })
    expect(w.find('.usage-mark').text()).toContain('7,000')
    expect(w.find('.usage-mark').text()).toContain('缓存 93%')
    // 网关不回报缓存字段（恒 0）：不显示 0% 以免误导
    const w0 = mount(TimelineItem, {
      props: { item: makeItem('usage', { inputTokens: 500, cacheReadTokens: 0, cacheCreationTokens: 0, outputTokens: 40, stopReason: 'end_turn' }) },
    })
    expect(w0.find('.usage-mark').exists()).toBe(true)
    expect(w0.find('.usage-mark').text()).not.toContain('缓存')
    // 旧会话无缓存字段
    const wOld = mount(TimelineItem, {
      props: { item: makeItem('usage', { inputTokens: 1204, outputTokens: 3412, stopReason: 'end_turn' }) },
    })
    expect(wOld.find('.usage-mark').text()).not.toContain('缓存')
  })

  it('interrupted：agentLost 中断标记渲染（历史重建合成）', () => {
    const w = mount(TimelineItem, {
      props: { item: makeItem('interrupted', { reason: 'agentLost' }) },
    })
    expect(w.find('.interrupted-mark').exists()).toBe(true)
    expect(w.find('.interrupted-mark').text()).toContain('本轮已中断')
  })

  it('retry：瞬态重试提示渲染（错误码/退避秒/次数；整秒不带小数、非整秒一位）', () => {
    const w = mount(TimelineItem, {
      props: { item: makeItem('retry', { attempt: 1, maxAttempts: 2, code: -32085, message: 'stream interrupted: HTTP 503', delayMs: 3000 }) },
    })
    const mark = w.find('.retry-mark')
    expect(mark.exists()).toBe(true)
    expect(mark.text()).toContain('-32085')
    expect(mark.text()).toContain('3s 后自动重试 1/2')
    expect(mark.attributes('title')).toContain('HTTP 503') // 完整错误文案进 tooltip
    const w2 = mount(TimelineItem, {
      props: { item: makeItem('retry', { attempt: 2, maxAttempts: 2, code: -32083, message: 'rate limited', delayMs: 2500 }) },
    })
    expect(w2.find('.retry-mark').text()).toContain('2.5s 后自动重试 2/2')
  })

  it('compaction：折叠卡可展开摘要', async () => {
    const w = mount(TimelineItem, { props: { item: makeItem('compaction', { summary: '摘要…', dropped: 14 }) } })
    expect(w.find('.compaction-card').exists()).toBe(true)
    expect(w.find('.compaction-body').exists()).toBe(false)
    await w.find('.compaction-head').trigger('click')
    expect(w.find('.compaction-body').text()).toContain('摘要…')
  })

  // ② 持久化/降级可观测：persisted=false 显「（临时）」；error 展开体首行警示
  it('compaction：自动未落边界显（临时），降级原因展开可见', async () => {
    const w = mount(TimelineItem, { props: { item: makeItem('compaction', {
      summary: undefined, dropped: 0, persisted: false, error: '摘要失败（含重试）: llm 摘要流错误 -1: x',
    }) } })
    expect(w.find('.compaction-head').text()).toContain('（临时）')
    await w.find('.compaction-head').trigger('click')
    expect(w.find('.compaction-err').text()).toContain('摘要失败')
    expect(w.find('.compaction-body').text()).toContain('（无摘要）')
  })

  it('compaction：落边界（persisted）与手动不显（临时）；旧载荷缺字段兼容', async () => {
    const ok = mount(TimelineItem, { props: { item: makeItem('compaction', { summary: 's', dropped: 3, persisted: true }) } })
    expect(ok.find('.compaction-head').text()).not.toContain('（临时）')
    const manual = mount(TimelineItem, { props: { item: makeItem('compaction', { summary: 's', dropped: 3, manual: true }) } })
    expect(manual.find('.compaction-head').text()).toContain('已手动压缩')
    expect(manual.find('.compaction-head').text()).not.toContain('（临时）')
    // 旧载荷（无 persisted/error 字段）→ 不显临时、不渲染 err 行
    const legacy = mount(TimelineItem, { props: { item: makeItem('compaction', { summary: 's', dropped: 3 }) } })
    expect(legacy.find('.compaction-head').text()).not.toContain('（临时）')
    await legacy.find('.compaction-head').trigger('click')
    expect(legacy.find('.compaction-err').exists()).toBe(false)
  })

  it('checkpoint：hover 动作 emit fork/restore', async () => {
    const w = mount(TimelineItem, { props: { item: makeItem('checkpoint', { checkpointId: 'cp9', filesChanged: 2 }) } })
    expect(w.find('.checkpoint-mark').text()).toContain('cp9')
    expect(w.find('.checkpoint-mark').text()).toContain('2')
    await w.find('.cp-restore').trigger('click')
    expect(w.emitted('restore')![0]).toEqual(['cp9'])
    await w.find('.cp-fork').trigger('click')
    expect(w.emitted('fork')).toHaveLength(1)
  })

  it('toolCall：转发 ToolCard open-editor 与 ApprovalCard decide', async () => {
    const approval: ApprovalRequest = { sessionId: 's1', approvalId: 'a1', tool: 'write', argsSummary: '{}', risk: 'b', receivedAt: 1 }
    const item = makeItem('toolCall', { tool: 'write', args: { path: 'src/a.rs' }, risk: 'b', result: { isOk: true, summary: 'ok', truncated: false } })
    const w = mount(TimelineItem, { props: { item, approval } })
    await w.find('.tc-open-editor').trigger('click')
    expect(w.emitted('open-editor')![0]).toEqual(['src/a.rs'])
    // ApprovalCard 第一个按钮 = 允许（decide 经 TimelineItem 转发）
    await w.find('.approval-card').findAll('button')[0].trigger('click')
    expect(w.emitted('decide')![0]).toEqual(['a1', 'allow'])
  })
})

// ── usage 展开追溯（内部计划 批1+批2：现拉 trace 轨本轮 usage+compaction+build digest）──
describe('TimelineItem usage 展开追溯', () => {
  const usageItem = makeItem('usage', { inputTokens: 1, outputTokens: 2, stopReason: 'end_turn' })
  // makeItem 的 turnId='t1'/sessionId='s1'；含他 turn 行与手动压缩行验证过滤。
  // 落账顺序=build →（压缩）→ usage；批2 build 行带 digest（segments.system 求和）
  const traceRows = [
    { op: 'build', turnId: 't1', buildId: 'wb-a', fromSeq: 1, toSeq: 40, agingBoundary: null,
      segments: { system: { 'agent:identity': 800, 'context:project-instructions': 700 }, messages: 64000, tail: 200 }, ts: 0 },
    { op: 'usage', turnId: 't1', inputTokens: 300, outputTokens: 100, cacheReadTokens: 6500, cacheCreationTokens: 200, ts: 1 },
    { op: 'build', turnId: 't1', buildId: 'wb-b', fromSeq: 1, toSeq: 42, agingBoundary: 38,
      segments: { system: { 'agent:identity': 800, 'context:project-instructions': 700 }, messages: 66000, tail: 200 }, ts: 2 },
    { op: 'compaction', turnId: 't1', tokensBefore: 132000, tokensAfter: 96000, droppedMessages: 5, ts: 3 },
    { op: 'usage', turnId: 't1', inputTokens: 200, outputTokens: 50, cacheReadTokens: 0, cacheCreationTokens: 0, ts: 4 },
    { op: 'usage', turnId: 't9', inputTokens: 999, outputTokens: 9, ts: 5 },
    { op: 'compaction', turnId: null, manual: true, tokensBefore: 1, tokensAfter: 2, ts: 6 },
  ]

  beforeEach(() => {
    vi.mocked(waterApi.sessionGetEntries).mockReset()
  })

  it('点击展开：拉 trace 轨（kinds=[usage,compaction,build]），压缩/digest 归其后首次调用行', async () => {
    vi.mocked(waterApi.sessionGetEntries).mockResolvedValueOnce({ entries: traceRows } as any)
    const w = mount(TimelineItem, { props: { item: usageItem } })
    expect(w.find('.usage-detail').exists()).toBe(false)
    await w.find('.usage-mark').trigger('click')
    await flushPromises()
    expect(waterApi.sessionGetEntries).toHaveBeenCalledWith({ sessionId: 's1', rail: 'trace', kinds: ['usage', 'compaction', 'build'] })
    expect(w.find('.usage-detail').text()).toContain('本轮 2 次调用')
    const rows = w.findAll('.u-row')
    expect(rows).toHaveLength(2) // t9 行与手动压缩行被过滤
    // #1：实耗 7,000（300+6500+200）· 缓存 93%（6500/7000）· 直通；
    // digest 子行=消费账本范围+分段 token（system 求和 800+700=1,500）
    expect(rows[0].text()).toContain('#1')
    expect(rows[0].text()).toContain('7,000')
    expect(rows[0].text()).toContain('缓存 93%')
    expect(rows[0].text()).toContain('直通')
    const sub1 = rows[0].find('.u-sub')
    expect(sub1.exists()).toBe(true)
    expect(sub1.text()).toContain('账本 1→40')
    expect(sub1.text()).not.toContain('老化@') // agingBoundary=null 不渲染
    expect(sub1.text()).toContain('system 1,500')
    expect(sub1.text()).toContain('history 64,000')
    // #2：压缩缩量归位；digest 带老化边界；cacheRead=0 不渲染缓存段
    expect(rows[1].text()).toContain('#2')
    expect(rows[1].text()).toContain('压缩 132,000→96,000')
    expect(rows[1].text()).not.toContain('缓存')
    const sub2 = rows[1].find('.u-sub')
    expect(sub2.text()).toContain('账本 1→42')
    expect(sub2.text()).toContain('老化@38')
    expect(sub2.text()).toContain('history 66,000')
  })

  it('方案 C\' 入口：build 行出「查看上下文」→ emit(turnId, buildId)；头部出「对比」', async () => {
    vi.mocked(waterApi.sessionGetEntries).mockResolvedValueOnce({ entries: traceRows } as any)
    const w = mount(TimelineItem, { props: { item: usageItem } })
    await w.find('.usage-mark').trigger('click')
    await flushPromises()
    // 头部「对比」入口（存在任一 buildId 即出）
    const cmp = w.find('.u-cmp-entry')
    expect(cmp.exists()).toBe(true)
    await cmp.trigger('click')
    expect(w.emitted('open-context-compare')).toHaveLength(1)
    expect(w.emitted('open-context-compare')![0]).toEqual(['t1'])
    // 每条带 buildId 的调用行「查看上下文」→ emit(turnId, buildId)
    const views = w.findAll('.u-view').filter(el => el.text() === '查看上下文')
    expect(views.length).toBe(2) // wb-a / wb-b 两行（t9 行被过滤）
    await views[0].trigger('click')
    expect(w.emitted('open-context-replay')![0]).toEqual(['t1', 'wb-a'])
    await views[1].trigger('click')
    expect(w.emitted('open-context-replay')![1]).toEqual(['t1', 'wb-b'])
  })

  it('批2 前旧会话：无 build 行=子行自然缺省，主体行照常渲染', async () => {
    vi.mocked(waterApi.sessionGetEntries).mockResolvedValueOnce({ entries: [
      { op: 'usage', turnId: 't1', inputTokens: 500, outputTokens: 40, cacheReadTokens: 1000, ts: 1 },
    ] } as any)
    const w = mount(TimelineItem, { props: { item: usageItem } })
    await w.find('.usage-mark').trigger('click')
    await flushPromises()
    const rows = w.findAll('.u-row')
    expect(rows).toHaveLength(1)
    expect(rows[0].text()).toContain('缓存 67%')
    expect(rows[0].find('.u-sub').exists()).toBe(false)
  })

  it('收起再展开不重复拉取；空结果空态提示（旧会话）', async () => {
    vi.mocked(waterApi.sessionGetEntries).mockResolvedValueOnce({ entries: traceRows } as any)
    const w = mount(TimelineItem, { props: { item: usageItem } })
    await w.find('.usage-mark').trigger('click')
    await flushPromises()
    await w.find('.usage-mark').trigger('click') // 收起
    await w.find('.usage-mark').trigger('click') // 再展开：用已取行不再拉
    await flushPromises()
    expect(waterApi.sessionGetEntries).toHaveBeenCalledTimes(1)
    expect(w.find('.usage-detail').text()).toContain('本轮 2 次调用')

    vi.mocked(waterApi.sessionGetEntries).mockResolvedValueOnce({ entries: [] } as any)
    const w2 = mount(TimelineItem, { props: { item: usageItem } })
    await w2.find('.usage-mark').trigger('click')
    await flushPromises()
    expect(w2.find('.usage-detail').text()).toContain('无逐调用记录')
  })

  // ── 会话按轮分叉（2026-11-30）──
  it('usage：已完成的轮次出「从此处分叉」，点击 emit fork-at(轮次 id)；中断 / 失败 / 无轮次不出', async () => {
    const ok = mount(TimelineItem, { props: { item: makeItem('usage', { inputTokens: 1, outputTokens: 2, stopReason: 'end_turn' }) } })
    const btn = ok.find('.usage-fork')
    expect(btn.exists()).toBe(true)
    expect(btn.text()).toBe('⎇ 从此处分叉')
    await btn.trigger('click')
    expect(ok.emitted('fork-at')?.[0]).toEqual(['t1'])
    // 轮次上限掐断仍是正常完成（工具调用都有结果）
    const capped = mount(TimelineItem, { props: { item: makeItem('usage', { inputTokens: 1, outputTokens: 2, stopReason: 'max_turns' }) } })
    expect(capped.find('.usage-fork').exists()).toBe(true)
    for (const stopReason of ['user_cancel', 'error', undefined]) {
      const w = mount(TimelineItem, { props: { item: makeItem('usage', { inputTokens: 1, outputTokens: 2, stopReason }) } })
      expect(w.find('.usage-fork').exists()).toBe(false)
    }
    // 没有轮次 id（旧时间线）无从指明切点
    const noTurn = mount(TimelineItem, { props: { item: { ...makeItem('usage', { stopReason: 'end_turn' }), turnId: '' } } })
    expect(noTurn.find('.usage-fork').exists()).toBe(false)
  })

  it('user：行首【会话分叉】的系统说明按「系统说明」渲染，不冒充用户发言', () => {
    const w = mount(TimelineItem, { props: { item: makeItem('user', { text: '【会话分叉】本会话分叉自「旧会话」，对话截至第 1 轮。' }) } })
    expect(w.find('.user-msg').classes()).toContain('sys-notice')
    expect(w.find('.user-meta').text()).toBe('系统说明')
    expect(w.find('.user-bubble').text()).toContain('对话截至第 1 轮')
    // 标记不在行首的不算（用户自己提到这个词）
    const plain = mount(TimelineItem, { props: { item: makeItem('user', { text: '看看【会话分叉】这个词' }) } })
    expect(plain.find('.user-msg').classes()).not.toContain('sys-notice')
    expect(plain.find('.user-meta').text()).not.toBe('系统说明')
  })

  it('每轮结束日期时间：usage / interrupted / error 展示 YYYY-MM-DD HH:mm 且 title 精确到秒', () => {
    const ts = new Date(2026, 11, 2, 14, 35, 9).getTime()
    const u = mount(TimelineItem, {
      props: { item: makeItem('usage', { inputTokens: 100, outputTokens: 20, stopReason: 'end_turn', completedAt: ts }) },
    })
    const uTime = u.find('.usage-mark .turn-time')
    expect(uTime.exists()).toBe(true)
    expect(uTime.text()).toContain('2026-12-02 14:35')
    expect(uTime.attributes('title')).toBe('2026-12-02 14:35:09')

    const intr = mount(TimelineItem, {
      props: { item: makeItem('interrupted', { reason: 'agentLost', completedAt: ts }) },
    })
    expect(intr.find('.interrupted-mark .turn-time').text()).toContain('2026-12-02 14:35')

    const errItem: WaterItem = { ...makeItem('error', { code: -32085, message: 'boom' }), createdAt: ts }
    const err = mount(TimelineItem, { props: { item: errItem } })
    expect(err.find('.error-card .e-time').text()).toContain('2026-12-02 14:35')
  })

  it('forceExpand：搜索命中折叠中的 thinking / compaction 时自动展开正文', () => {
    const t = mount(TimelineItem, {
      props: { item: makeItem('thinking', { text: '隐藏思考关键字' }), forceExpand: true },
    })
    expect(t.find('.think-body').exists()).toBe(true)
    expect(t.find('.think-body').text()).toContain('隐藏思考关键字')

    const c = mount(TimelineItem, {
      props: { item: makeItem('compaction', { summary: '隐藏压缩摘要' }), forceExpand: true },
    })
    expect(c.find('.compaction-body').exists()).toBe(true)
    expect(c.find('.compaction-body').text()).toContain('隐藏压缩摘要')
  })
})
