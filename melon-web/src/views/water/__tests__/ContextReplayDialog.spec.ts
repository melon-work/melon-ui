import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

// monaco mock（照 EditorView.spec 先例——jsdom 无法承载真实 monaco；
// model 须带 dispose：ContextDiffPane 的 setContent 会 disposeModels）
vi.mock('monaco-editor', () => ({
  editor: {
    createDiffEditor: vi.fn(() => ({ setModel: vi.fn(), updateOptions: vi.fn(), dispose: vi.fn() })),
    createModel: vi.fn(() => ({ dispose: vi.fn() })),
  },
}))
vi.mock('@/utils/monaco-setup', () => ({ getEditorOptions: vi.fn(() => ({})) }))
vi.mock('@/composables/useEventBus', () => ({ emitViewAction: vi.fn() }))

// waterApi mock：投影分页（两页拼装）+ trace build 清单
const projPages = new Map<string, any[]>()
vi.mock('@/api/water', () => ({
  waterApi: {
    sessionGetProjection: vi.fn(async (p: any) => {
      const all = projPages.get(p.buildId) ?? []
      const from = p.fromIdx ?? 0
      const page = all.slice(from, from + 500)
      const next = from + 500 < all.length ? from + 500 : null
      return {
        buildId: p.buildId, turnId: 't1', system: 'SYS-TEXT',
        messages: page,
        pagination: { fromIdx: from, nextIdx: next, truncated: false, totalBytes: 1024 },
      }
    }),
    sessionGetEntries: vi.fn(async () => ({ entries: [
      // ts 序：build→usage 配对两次；wb-x 为瞬态重试的失败尝试（无 usage 行）
      { op: 'build', turnId: 't1', buildId: 'wb-a', tokensBefore: 100, tokensAfter: 90, compacted: false, ts: 1 },
      { op: 'usage', turnId: 't1', inputTokens: 90, ts: 2 },
      { op: 'build', turnId: 't1', buildId: 'wb-b', tokensBefore: 130, tokensAfter: 96, compacted: true, ts: 3 },
      { op: 'usage', turnId: 't1', inputTokens: 96, ts: 4 },
      { op: 'build', turnId: 't1', buildId: 'wb-x9zzzz', tokensBefore: 90, tokensAfter: 88, compacted: false, ts: 5 },
    ] })),
  },
}))

import { waterApi } from '@/api/water'
import ContextReplayDialog from '../ContextReplayDialog.vue'
import ContextDiffPane from '../components/ContextDiffPane.vue'

function pageOf(buildId: string) {
  projPages.set(buildId, [
    { role: 'user', content: [{ type: 'text', text: '帮我排查缓存问题' }] },
    { role: 'assistant', content: [
      { type: 'toolUse', name: 'read', input: { path: 'src/a.rs' } },
      { type: 'toolResult', content: 'ok' },
    ] },
    { role: 'user', content: [{ type: 'text', text: '续问' }] },
  ])
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('ContextReplayDialog · 查看模式（结构树）', () => {
  it('按 buildId 打开：接口结构两级树（system 组 + #N role 组 + 块），默认展开可折叠', async () => {
    pageOf('wb-1')
    const w = mount(ContextReplayDialog, { props: { params: { sessionId: 's1', turnId: 't1', buildId: 'wb-1' } } })
    await flushPromises()
    // system 组 + 三条消息组（一级=接口结构；fixture 3 条消息）
    const heads = w.findAll('.g-head')
    expect(heads.length).toBe(4)
    expect(heads[0].text()).toContain('system')
    expect(heads[1].text()).toContain('#0 user')
    expect(heads[2].text()).toContain('#1 assistant')
    expect(heads[3].text()).toContain('#2 user')
    // 二级块：toolUse/toolResult 标签
    expect(w.findAll('.b-head').map(b => b.text())).toEqual(
      expect.arrayContaining([expect.stringContaining('text'), expect.stringContaining('toolUse · read'), expect.stringContaining('toolResult · ok')]))
    // 内容区纯文本（无元数据混入）
    expect(w.text()).toContain('帮我排查缓存问题')
    // 折叠：点击首组组头 → 组体隐藏
    await heads[0].trigger('click')
    expect(w.findAll('.g-body')[0].attributes('style')).toBeUndefined() // vue 的 display:none 由 .closed 类控制
    expect(heads[0].element.closest('.grp')?.classList.contains('closed')).toBe(true)
  })

  it('无存档（历史调用）：错误态 + 上线前提示', async () => {
    vi.mocked(waterApi.sessionGetProjection).mockRejectedValueOnce(new Error('投影存档不存在（buildId=wb-x）'))
    const w = mount(ContextReplayDialog, { props: { params: { sessionId: 's1', turnId: 't1', buildId: 'wb-x' } } })
    await flushPromises()
    expect(w.find('.cr-err').text()).toContain('投影存档不存在')
    expect(w.find('.cr-hint').text()).toContain('上线前')
  })

  it('分页续拉：nextIdx 循环拉全（两次请求拼 3 条）', async () => {
    // 构造 501 条触发翻页（500+1）
    const msgs = Array.from({ length: 501 }, (_, i) => ({ role: 'user', content: [{ type: 'text', text: `m${i}` }] }))
    projPages.set('wb-big', msgs)
    const w = mount(ContextReplayDialog, { props: { params: { sessionId: 's1', turnId: 't1', buildId: 'wb-big' } } })
    await flushPromises()
    expect(waterApi.sessionGetProjection).toHaveBeenCalledTimes(2)
    expect(w.findAll('.g-head').length).toBe(502) // system + 501 条
    expect(w.text()).toContain('m500')
  })
})

describe('ContextReplayDialog · 对比模式（Monaco 全托管）', () => {
  it('compare 打开：build 清单 → 选择器（已压缩标注/未压缩不标注）+ diff 面板', async () => {
    pageOf('wb-a'); pageOf('wb-b')
    const w = mount(ContextReplayDialog, { props: { params: { sessionId: 's1', turnId: 't1', compare: true } } })
    await flushPromises()
    const opts = w.findAll('option').map(o => o.text())
    // 配对编号与 usage 卡同口径：build→usage=调用#k；孤儿 build（重试失败尝试）标「尝试」
    expect(opts).toContain('调用#1 · wb-a · 90 tok')
    expect(opts).toContain('调用#2 · wb-b · 96 tok · 已压缩')
    expect(opts.some((t: string) => t.startsWith('尝试（无调用记录） · wb-x9zzzz')), '孤儿 build 标尝试').toBe(true)
    // 默认取最后两次（wb-x9zzzz ↔ wb-b）→ 两次投影拉取 + diff 面板渲染
    expect(waterApi.sessionGetProjection).toHaveBeenCalledTimes(2)
    expect(w.findComponent(ContextDiffPane).exists()).toBe(true)
  })

  it('查看模式「对比」按钮切换：预置 A=当前 buildId（须在清单内），B 自动避开', async () => {
    pageOf('wb-a'); pageOf('wb-b')
    const w = mount(ContextReplayDialog, { props: { params: { sessionId: 's1', turnId: 't1', buildId: 'wb-b' } } })
    await flushPromises()
    await w.find('.cr-btn').trigger('click')
    await flushPromises()
    const selA = w.findAll('select')[0].element as HTMLSelectElement
    const selB = w.findAll('select')[1].element as HTMLSelectElement
    expect(selA.value).toBe('wb-b')
    expect(selB.value).toBe('wb-a')
    expect(w.findComponent(ContextDiffPane).exists()).toBe(true)
  })
})
