// Composer 队列交互：chips 序号/✕ 移除 emit、预算估算/上限/百分比行
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import Composer from '@/views/water/components/Composer.vue'

// agent pill 数据源（agent/list 惰性拉取）——单测环境无 WS，打桩种子：
// code/review=visibility session（下拉可选），explore=spawned（不入下拉）
const agentSeed = vi.hoisted(() => ([
  { id: 'water-agent:code', name: 'code', visibility: 'session', description: '主会话编码 agent' },
  { id: 'water-agent:explore', name: 'explore', visibility: 'spawned', description: '探索子代理' },
  { id: 'water-agent:review', name: 'review', visibility: 'session', description: '审查子代理' },
]))
vi.mock('@/composables/useWaterAgents', async () => {
  const { ref } = await import('vue')
  return {
    useWaterAgents: () => ({ agents: ref(agentSeed), loading: ref(false), refresh: vi.fn() }),
  }
})

const baseProps = {
  generating: false,
  queueItems: ['第一条排队消息', '第二条排队消息'],
  posture: 'agent',
  model: 'mock/m',
  modelGroups: [],
  budget: { estTokens: 18200, total: 200000, systemUsed: 3200, historyUsed: 12400, outputReserve: 2600 },
  statusChip: '' as const,
}

describe('Composer 队列与预算', () => {
  it('队列 chips：序号 + 文本 + ✕ 按序 emit queue-remove', async () => {
    const w = mount(Composer, { props: baseProps })
    const chips = w.findAll('.queue-chip')
    expect(chips).toHaveLength(2)
    expect(chips[0].find('.q-n').text()).toBe('队列 1')
    expect(chips[1].find('.q-t').text()).toBe('第二条排队消息')
    const xs = w.findAll('.q-x')
    await xs[1].trigger('click')
    expect(w.emitted('queue-remove')?.[0]).toEqual([1])
    await xs[0].trigger('click')
    expect(w.emitted('queue-remove')?.[1]).toEqual([0])
  })

  it('队列编辑按钮：点击 ✎ 按序 emit queue-edit；restoreText 支持空填入与已有草稿换行合并', async () => {
    const w = mount(Composer, { props: baseProps })
    const edits = w.findAll('.q-edit')
    expect(edits).toHaveLength(2)
    await edits[1].trigger('click')
    expect(w.emitted('queue-edit')?.[0]).toEqual([1])

    const ta = w.find('textarea')
    // 空输入框：直接填入
    ;(w.vm as any).restoreText('第一条排队消息')
    await w.vm.$nextTick()
    expect((ta.element as HTMLTextAreaElement).value).toBe('第一条排队消息')

    // 输入框已有草稿：换行合并保留原有草稿，不静默覆盖丢字
    ;(w.vm as any).restoreText('第二条排队消息')
    await w.vm.$nextTick()
    expect((ta.element as HTMLTextAreaElement).value).toBe('第一条排队消息\n第二条排队消息')
  })

  it('预算 tooltip：估算/上限/百分比行（18.2k / 200.0k (9%)）', () => {
    const w = mount(Composer, { props: baseProps })
    const total = w.find('.bt-total')
    expect(total.text()).toContain('估算 / 上限')
    expect(total.text()).toContain('18.2k')
    expect(total.text()).toContain('200.0k')
    expect(total.text()).toContain('9%')
    // 常显环形+百分比（绝对值收进悬停卡）；estTokens 回归锚点在 tooltip 行
    expect(w.find('.budget-ring').exists()).toBe(true)
    expect(w.find('.budget-pct').text()).toBe('9')
  })
})

describe('Composer agent pill（决策 11：换 agent 如换模型）', () => {
  it('选项=默认+session 可见 agent（code/review；explore=spawned 不入）；emit select-agent', async () => {
    const w = mount(Composer, { props: { ...baseProps, agentTarget: 'water-agent:code' } })
    const pill = w.find('[data-pill="agent"]')
    expect(pill.text()).toContain('code') // 在册 id → 短名 name
    await pill.trigger('click')
    const opts = w.findAll('.pd-item')
    expect(opts.map((o) => o.attributes('data-opt'))).toEqual(['', 'water-agent:code', 'water-agent:review'])
    // 选项副文本带 description 小字；title 悬浮完整 id
    expect(w.find('[data-opt="water-agent:review"]').text()).toContain('审查子代理')
    expect(w.find('[data-opt="water-agent:review"]').attributes('title')).toBe('water-agent:review')
    await w.find('[data-opt="water-agent:review"]').trigger('click')
    expect(w.emitted('select-agent')?.[0]).toEqual(['water-agent:review'])
  })

  it('当前值解析：空/旧式 #water-agent → 默认；未在册「贡献者:name」→ 尾段短名；选默认 emit 空串', async () => {
    const w1 = mount(Composer, { props: { ...baseProps } })
    expect(w1.find('[data-pill="agent"]').text()).toContain('默认')
    const w2 = mount(Composer, { props: { ...baseProps, agentTarget: '#water-agent' } })
    expect(w2.find('[data-pill="agent"]').text()).toContain('默认')
    const w3 = mount(Composer, { props: { ...baseProps, agentTarget: 'other:foo' } })
    expect(w3.find('[data-pill="agent"]').text()).toContain('foo')
    // 选「默认」→ emit 空串（WaterChatView 侧转 undefined 清回默认）
    await w3.find('[data-pill="agent"]').trigger('click')
    await w3.find('[data-opt=""]').trigger('click')
    expect(w3.emitted('select-agent')?.[0]).toEqual([''])
  })
})
