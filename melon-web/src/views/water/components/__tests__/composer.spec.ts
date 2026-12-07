import { mount } from '@vue/test-utils'
import { describe, it, expect, vi } from 'vitest'
import Composer from '../Composer.vue'

// agent pill 数据源（agent/list 惰性拉取）——单测环境无 WS，打桩空注册表（pill 显示「默认」）
vi.mock('@/composables/useWaterAgents', async () => {
  const { ref } = await import('vue')
  return {
    useWaterAgents: () => ({ agents: ref([]), loading: ref(false), refresh: vi.fn() }),
  }
})

describe('Composer v2', () => {
  const base = { generating: false, queueItems: [], posture: 'agent', model: 'claude-sonnet-5',
    modelGroups: [{ provider: 'Anthropic', models: [{ id: 'claude-sonnet-5', label: 'claude-sonnet-5' }, { id: 'claude-opus-5', label: 'claude-opus-5' }] },
      { provider: 'OpenCode 网关', models: [{ id: 'glm-5.3-flash', label: 'glm-5.3-flash' }] }],
    budget: { estTokens: 18200, total: 200000, systemUsed: 3200, historyUsed: 12400, outputReserve: 2600 }, statusChip: '' as const }

  it('姿态 pill 下拉选择 emit select-posture', async () => {
    const w = mount(Composer, { props: base })
    await w.find('[data-pill="posture"]').trigger('click')
    await w.find('[data-opt="editAll"]').trigger('click')
    expect(w.emitted('select-posture')![0]).toEqual(['editAll'])
  })
  it('模型 pill 分组渲染 + 选择 emit select-model + 当前 ✓', async () => {
    const w = mount(Composer, { props: base })
    await w.find('[data-pill="model"]').trigger('click')
    expect(w.find('.pd-group').text()).toBe('Anthropic')
    expect(w.find('[data-opt="claude-sonnet-5"]').classes()).toContain('sel')
    await w.find('[data-opt="glm-5.3-flash"]').trigger('click')
    expect(w.emitted('select-model')![0]).toEqual(['glm-5.3-flash'])
  })
  it('队列 chips 渲染条目 + .queue-hint 文案（e2e 别名）', () => {
    const w = mount(Composer, { props: { ...base, generating: true, queueItems: ['任务甲', '任务乙'] } })
    expect(w.findAll('.queue-chip')).toHaveLength(2)
    expect(w.find('.queue-hint').text()).toBe('队列：2')
  })
  it('Enter 发送 / 生成中 Enter 排队 / Ctrl+Enter steer（行为回归）', async () => {
    const w = mount(Composer, { props: base })
    await w.find('textarea').setValue('hi')
    await w.find('textarea').trigger('keydown', { key: 'Enter' })
    expect(w.emitted('send')![0]).toEqual(['hi'])
    const w2 = mount(Composer, { props: { ...base, generating: true } })
    await w2.find('textarea').setValue('q1')
    await w2.find('textarea').trigger('keydown', { key: 'Enter' })
    expect(w2.emitted('queue')![0]).toEqual(['q1'])
    await w2.find('textarea').setValue('s1')
    await w2.find('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
    expect(w2.emitted('steer')![0]).toEqual(['s1'])
    expect(w2.find('.steer-flash').isVisible()).toBe(true)
  })
  it('⋯ 菜单三项 emit menu-action', async () => {
    const w = mount(Composer, { props: base })
    await w.find('[data-more]').trigger('click')
    await w.find('[data-menu="export"]').trigger('click')
    expect(w.emitted('menu-action')![0]).toEqual(['export'])
  })
  it('工具行按钮 emit fork/toggle-checkpoints/review；预算环渲染', async () => {
    const w = mount(Composer, { props: base })
    expect(w.find('.budget-ring').exists()).toBe(true)
    expect(w.find('.budget-pct').text()).toBe('9')
    await w.find('[data-tool="fork"]').trigger('click'); expect(w.emitted('fork')).toHaveLength(1)
    await w.find('[data-tool="checkpoints"]').trigger('click'); expect(w.emitted('toggle-checkpoints')).toHaveLength(1)
    await w.find('[data-tool="review"]').trigger('click'); expect(w.emitted('review')).toHaveLength(1)
  })
  it('预算主数用估算口径——usedTokens 在缺缓存计费的 provider 上严重低估，不采用', () => {
    // bigmodel anthropic 端点 usage 缺 cache 字段：132k 真实占用只记 11k
    // （缓存掉的 system 大头不计入）——环/数字统一 estTokens 口径
    const w = mount(Composer, { props: { ...base, budget: { ...base.budget, usedTokens: 64000 } } })
    expect(w.find('.budget-pct').text()).toBe('9') // 主数仍按 estTokens 18.2k
    expect(w.find('.budget-tip').text()).toContain('64.0k') // 实耗保留为参考行
    expect(w.find('.budget-tip').text()).toContain('上次调用实耗')
    const w2 = mount(Composer, { props: { ...base, budget: { ...base.budget, usedTokens: null } } })
    expect(w2.find('.budget-pct').text()).toBe('9')
    expect(w2.find('.budget-tip').text()).toContain('18.2k / 200.0k')
    expect(w2.find('.budget-tip').text()).not.toContain('上次调用实耗')
  })
  it('会话上下文摘要展示消息数与压缩历史', () => {
    const w = mount(Composer, { props: { ...base, budget: { ...base.budget, messageCount: 12, compactionCount: 2 } } })
    expect(w.find('.budget-tip').text()).toContain('消息数')
    expect(w.find('.budget-tip').text()).toContain('12')
    expect(w.find('.budget-tip').text()).toContain('压缩历史')
    expect(w.find('.budget-tip').text()).toContain('2 次')
  })
  it('预算环分级变色（预告 85% 自动压缩门）：常态/≥75% 橙/≥90% 红', () => {
    const at = (est: number) => mount(Composer, {
      props: { ...base, budget: { ...base.budget, estTokens: est } } }).find('.budget')
    expect(at(100_000).classes()).not.toContain('lvl-warn')
    expect(at(152_000).classes()).toContain('lvl-warn')
    expect(at(152_000).classes()).not.toContain('lvl-red')
    expect(at(182_000).classes()).toContain('lvl-red')
  })
  it('悬停卡手动压缩按钮：点击 emit compact；compacting/generating 态禁用', async () => {
    const w = mount(Composer, { props: base })
    const btn = w.find('.bt-compact')
    expect(btn.text()).toContain('压缩上下文')
    await btn.trigger('click')
    expect(w.emitted('compact')).toHaveLength(1)
    const w2 = mount(Composer, { props: { ...base, compacting: true } })
    expect((w2.find('.bt-compact').element as HTMLButtonElement).disabled).toBe(true)
    expect(w2.find('.bt-compact').text()).toContain('压缩中')
    // turn 进行中后端必拒（SessionBusy）——前端先行禁用防误导
    const w3 = mount(Composer, { props: { ...base, generating: true } })
    expect((w3.find('.bt-compact').element as HTMLButtonElement).disabled).toBe(true)
  })
  it('statusChip gen/appr 显示', () => {
    expect(mount(Composer, { props: { ...base, statusChip: 'appr' } }).find('.st-chip').text()).toContain('等待审批')
  })
  it('兼容别名 queueCount：未传 queueItems 时回退渲染 .queue-hint 无 chips', () => {
    const w = mount(Composer, { props: { generating: true, queueCount: 3, posture: 'agent', model: 'm', modelGroups: [], budget: null, statusChip: '' } })
    expect(w.find('.queue-hint').text()).toBe('队列：3')
    expect(w.findAll('.queue-chip')).toHaveLength(0)
  })
})


// ── 目录 pill（工作会话模式）：创建后只读，不提供最近项目/指定目录/无目录切换 ──
describe('Composer 目录 pill（只读）', () => {
  const base = { generating: false, queueItems: [], posture: 'agent', model: 'claude-sonnet-5',
    modelGroups: [{ provider: 'Anthropic', models: [{ id: 'claude-sonnet-5', label: 'claude-sonnet-5' }] }],
    budget: null, statusChip: '' as const }

  it('有目录：label=尾段，悬停展示完整路径与不可变说明，无按钮或下拉', async () => {
    const w = mount(Composer, { props: { ...base, sessionRoot: 'E:/work/melon' } })
    const pill = w.find('[data-pill="dir"]')
    expect(pill.element.tagName).toBe('SPAN')
    expect(pill.text()).toContain('melon')
    expect(pill.attributes('title')).toContain('E:/work/melon')
    expect(pill.attributes('title')).toContain('创建后不可修改')
    expect(w.find('.pd-pop').exists()).toBe(false)
    await pill.trigger('click')
    expect(w.emitted('select-root')).toBeUndefined()

    // Windows 反斜杠路径同取尾段（转义回归：正则须同时匹配两种分隔符）
    const wb = mount(Composer, { props: { ...base, sessionRoot: 'E:\\work\\melon' } })
    expect(wb.find('[data-pill="dir"]').text()).toContain('melon')
  })

  it('无目录：只读展示当前状态，不渲染最近项目、浏览目录或目录选项', async () => {
    const w = mount(Composer, { props: { ...base, sessionRoot: '' } })
    const pill = w.find('[data-pill="dir"]')
    expect(pill.text()).toContain('无目录')
    expect(pill.attributes('title')).toContain('创建后不可修改')
    await pill.trigger('click')
    expect(w.find('[data-opt="__custom__"]').exists()).toBe(false)
    expect(w.find('[data-opt="__none__"]').exists()).toBe(false)
    expect(w.find('.dir-input').exists()).toBe(false)
    expect(w.emitted('select-root')).toBeUndefined()
  })
})
