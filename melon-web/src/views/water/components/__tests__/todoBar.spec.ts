import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import TodoBar from '../TodoBar.vue'
import type { TodoItem } from '@/api/water'
import type { SubagentTaskInfo } from '@/composables/waterSubagents'

const todos: TodoItem[] = [
  { content: '探索代码', status: 'completed', priority: 'high' },
  { content: '实现看板', status: 'in_progress', priority: 'medium' },
]

function agent(over: Partial<SubagentTaskInfo>): SubagentTaskInfo {
  return {
    key: 'd-1', seq: 1, kind: 'explore', task: '扫描会话模块', background: true,
    status: 'running', startedAt: 1_000, ...over,
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('TodoBar 两段：todo 清单 + 分派中子代理看板', () => {
  it('max_turns 掐断条目：状态标签显示「✔上限」而非冒充完整完成（评审 P2-6）', async () => {
    const w = mount(TodoBar, {
      props: { items: todos, agents: [agent({ status: 'done', stopReason: 'max_turns', doneAt: 61_000 })] },
    })
    // 已结束条目收进展开区：先展开再看板断言（与既有展开用例同法）
    await w.find('[data-test="agent-board-head"]').trigger('click')
    const states = w.findAll('.tb-agent-state').map(x => x.text())
    expect(states).toContain('✔上限')
  })

  it('仅 todo：第一段照旧（摘要行 + 进度），不渲染看板段', () => {
    const w = mount(TodoBar, { props: { items: todos } })
    expect(w.find('.tb-progress').exists()).toBe(true)
    expect(w.find('.tb-count').text()).toBe('1/2')
    expect(w.find('.tb-current').text()).toBe('实现看板')
    expect(w.find('[data-test="agent-board"]').exists()).toBe(false)
  })

  it('仅分派条目：不渲染 todo 段；执行中条目常显，已结束条目收于展开', async () => {
    const agents = [
      agent({ key: 'd-1', status: 'running', task: '扫描会话模块', subSessionId: 'sub-1' }),
      agent({ key: 'd-2', kind: 'review', status: 'done', task: '审查改动', background: false, startedAt: 1_000, doneAt: 66_000 }),
      agent({ key: 'd-3', status: 'failed', task: '诊断失败', startedAt: 2_000, doneAt: 14_000, stopReason: 'error' }),
    ]
    const w = mount(TodoBar, { props: { items: [], agents } })
    expect(w.find('.tb-progress').exists()).toBe(false)
    const board = w.find('[data-test="agent-board"]')
    expect(board.exists()).toBe(true)
    expect(board.find('.tb-agents-label').text()).toContain('分派中子代理')
    expect(board.find('.tb-count').text()).toBe('2/3') // 已结束/总数
    expect(board.find('.tb-agents-active').text()).toBe('1 执行中')
    expect(board.find('.tb-agents-failed').text()).toBe('✗ 1')
    // 收起：只列执行中
    let rows = board.findAll('.tb-agent')
    expect(rows).toHaveLength(1)
    expect(rows[0].text()).toContain('◆ explore')
    expect(rows[0].text()).toContain('扫描会话模块')
    expect(rows[0].text()).toContain('⏳执行中')
    expect(rows[0].find('.tb-agent-bg').exists()).toBe(true) // 后台派发小标
    // 展开：全部条目（✔完成 / ✗失败 + 耗时）
    await board.find('[data-test="agent-board-head"]').trigger('click')
    rows = w.findAll('.tb-agent')
    expect(rows).toHaveLength(3)
    expect(rows[1].text()).toContain('◆ review')
    expect(rows[1].text()).toContain('✔完成')
    expect(rows[1].find('.tb-agent-dur').text()).toBe('1m05s')
    expect(rows[1].find('.tb-agent-bg').exists()).toBe(false) // 同步派发无后台小标
    expect(rows[2].text()).toContain('✗失败')
    expect(rows[2].find('.tb-agent-dur').text()).toBe('12s')
    expect(rows[2].attributes('title')).toContain('stopReason=error')
  })

  it('全部结束：标题回落「分派子代理」，收起态无条目行', () => {
    const w = mount(TodoBar, { props: { items: [], agents: [agent({ status: 'done', doneAt: 5_000 })] } })
    expect(w.find('.tb-agents-label').text()).toContain('分派子代理')
    expect(w.find('.tb-agents-label').text()).not.toContain('分派中')
    expect(w.findAll('.tb-agent')).toHaveLength(0)
  })

  it('续作条目（M3）带「续作」小标；后台续作后台/续作两个小标并列；首跑条目不带续作小标', () => {
    const w = mount(TodoBar, {
      props: { items: [], agents: [
        agent({ key: 'd-2', resume: true, background: false, task: '按审查意见返工' }),
        agent({ key: 'd-3', resume: true, task: '后台续作' }),
      ] },
    })
    const rows = w.findAll('.tb-agent')
    expect(rows[0].findAll('.tb-agent-bg').map((x) => x.text())).toEqual(['续作'])
    expect(rows[0].text()).toContain('按审查意见返工')
    expect(rows[1].findAll('.tb-agent-bg').map((x) => x.text())).toEqual(['后台', '续作'])
    const plain = mount(TodoBar, { props: { items: [], agents: [agent({})] } })
    expect(plain.findAll('.tb-agent-bg').map((x) => x.text())).toEqual(['后台'])
  })

  it('fork 派发条目（M2）带「fork」小标；后台 fork 后台/fork 并列', () => {
    const w = mount(TodoBar, { props: { items: [], agents: [
      agent({ key: 'd-2', fork: true, background: false, task: '实现方案' }),
      agent({ key: 'd-3', fork: true, task: '后台 fork' }),
    ] } })
    const rows = w.findAll('.tb-agent')
    expect(rows[0].findAll('.tb-agent-bg').map((x) => x.text())).toEqual(['fork'])
    expect(rows[1].findAll('.tb-agent-bg').map((x) => x.text())).toEqual(['后台', 'fork'])
  })

  it('fork 快照边界（M4）：行悬浮信息带「承接父会话至 <turn>」；无边界 / 非 fork 条目不带', () => {
    const w = mount(TodoBar, { props: { items: [], agents: [
      agent({ key: 'd-2', fork: true, sourceTurnId: 'p-turn-1', background: false, task: '实现方案' }),
      agent({ key: 'd-3', fork: true, background: false, task: '无历史被复制' }),
      agent({ key: 'd-4', sourceTurnId: 'p-turn-9', background: false, task: 'isolated 却带边界（不显示）' }),
    ] } })
    const rows = w.findAll('.tb-agent')
    expect(rows[0].attributes('title')).toContain('fork：承接父会话至 p-turn-1 的历史快照')
    expect(rows[1].attributes('title')).toContain('fork：承接父会话已完成 turn 的历史快照')
    expect(rows[2].attributes('title')).not.toContain('p-turn-9')
  })

  it('todo 与分派并存：两段同时渲染（分隔线样式类）', () => {
    const w = mount(TodoBar, { props: { items: todos, agents: [agent({})] } })
    expect(w.find('.tb-progress').exists()).toBe(true)
    expect(w.find('.tb-agents.split').exists()).toBe(true)
  })

  it('子会话已知的条目点击 emit open-session（子会话 id + 标题提示）；未知的不 emit', async () => {
    const agents = [
      agent({ key: 'd-1', subSessionId: 'sub-1', title: 'explore: 扫描会话模块' }),
      agent({ key: 'd-2', status: 'spawning' }),
    ]
    const w = mount(TodoBar, { props: { items: [], agents } })
    const rows = w.findAll('.tb-agent')
    expect(rows[0].classes()).toContain('link')
    expect(rows[0].attributes('role')).toBe('button')
    await rows[0].trigger('click')
    expect(w.emitted('open-session')?.[0]).toEqual(['sub-1', 'explore: 扫描会话模块'])
    await rows[1].trigger('click')
    expect(w.emitted('open-session')).toHaveLength(1)
    expect(rows[1].attributes('role')).toBeUndefined()
  })

  it('执行中条目耗时逐秒走表', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
    const w = mount(TodoBar, { props: { items: [], agents: [agent({ startedAt: 7_000 })] } })
    expect(w.find('.tb-agent-dur').text()).toBe('3s')
    await vi.advanceTimersByTimeAsync(2_000)
    await nextTick()
    expect(w.find('.tb-agent-dur').text()).toBe('5s')
    w.unmount()
  })

  it('重连对账降级：◦失联 / ◦未知 不算执行中——停表（计时器清除、不给耗时），收于展开区，头部 ◦ n', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
    const w = mount(TodoBar, { props: { items: [], agents: [agent({ key: 'd-1', status: 'running', startedAt: 7_000 })] } })
    expect(w.find('.tb-agent-dur').text()).toBe('3s')
    expect(vi.getTimerCount()).toBe(1) // 执行中：逐秒走表
    // agent/taskStatus 回报 lost；无 taskId 条目降级 unknown
    await w.setProps({ agents: [
      agent({ key: 'd-1', status: 'lost', startedAt: 7_000, taskId: 'bg-0000000a', subSessionId: 'sub-a' }),
      agent({ key: 'd-2', status: 'unknown', startedAt: 8_000 }),
    ] })
    expect(vi.getTimerCount()).toBe(0) // 停表
    const board = w.find('[data-test="agent-board"]')
    expect(board.find('.tb-agents-label').text()).not.toContain('分派中') // 不冒充执行中
    expect(board.find('.tb-agents-active').exists()).toBe(false)
    expect(board.find('.tb-agents-lost').text()).toBe('◦ 2')
    expect(board.find('.tb-count').text()).toBe('2/2')
    expect(w.findAll('.tb-agent')).toHaveLength(0) // 收于展开区
    await board.find('[data-test="agent-board-head"]').trigger('click')
    const rows = w.findAll('.tb-agent')
    expect(rows.map((r) => r.find('.tb-agent-state').text())).toEqual(['◦失联', '◦未知'])
    expect(rows[0].classes()).toContain('lost')
    expect(rows[0].find('.tb-agent-dur').exists()).toBe(false) // 终点未知：不给耗时
    expect(rows[0].attributes('title')).toContain('已后台派发（后端重启，任务已丢失）')
    expect(rows[1].attributes('title')).toContain('已后台派发（状态未知）')
    await rows[0].trigger('click') // 失联条目子会话已知：仍可跳转查看子代理留痕
    expect(w.emitted('open-session')?.[0]).toEqual(['sub-a', undefined])
    await vi.advanceTimersByTimeAsync(3_000)
    expect(w.findAll('.tb-agent-dur')).toHaveLength(0)
    w.unmount()
  })

  it('任务书摘要：超长截断（60 字符 + …）；孤儿 taskDone 条目回落「后台任务 bg-*」且不给耗时', async () => {
    const long = '很'.repeat(80)
    const w = mount(TodoBar, {
      props: {
        items: [],
        agents: [
          agent({ key: 'd-1', task: long }),
          agent({ key: 't-bg-1', seq: undefined, task: '', taskId: 'bg-1a2b3c4d', status: 'done', startedAt: 9_000 }),
        ],
      },
    })
    await w.find('[data-test="agent-board-head"]').trigger('click')
    const rows = w.findAll('.tb-agent')
    expect(rows[0].find('.tb-agent-task').text()).toBe('很'.repeat(60) + '…')
    expect(rows[0].attributes('title')).toContain(long) // title 悬浮看全文
    expect(rows[1].find('.tb-agent-task').text()).toBe('后台任务 bg-1a2b3c4d')
    expect(rows[1].find('.tb-agent-dur').exists()).toBe(false)
  })
})

// ── 待确认（needs_input；内部计划 §5.2 / §6.3）：子代理请求人工确认——终态但可续跑 ──
describe('TodoBar 看板：待确认（needs_input，Phase 2a）', () => {
  const question = {
    kind: 'choice' as const, title: '采用哪种迁移方案？', context: '两套方案都可行',
    options: [{ id: 'a', label: '渐进迁移' }, { id: 'b', label: '一次性切换' }],
    recommendedOptionId: 'a',
  }

  it('待确认条目：头部「❓ n 待确认」；不计入执行中；收起态常显并带问题单行；悬浮 title 列问题全文', async () => {
    const w = mount(TodoBar, { props: { items: [], agents: [
      agent({ key: 'd-1', status: 'needs_input', task: '迁移旧接口', subSessionId: 'sub-6', stopReason: 'needs_input', doneAt: 61_000, question }),
      agent({ key: 'd-2', status: 'done', task: '审查改动', doneAt: 66_000 }),
    ] } })
    const board = w.find('[data-test="agent-board"]')
    expect(board.find('[data-test="agent-board-needs"]').text()).toBe('❓ 1 待确认')
    expect(board.find('.tb-agents-active').exists()).toBe(false) // 不算执行中
    expect(board.find('.tb-agents-failed').exists()).toBe(false) // 也不算失败
    expect(board.find('.tb-agents-label').text()).toContain('分派子代理') // 无执行中：不带「分派中」
    expect(board.find('.tb-count').text()).toBe('2/2')
    // 收起态：待确认条目常显（需用户跟进），已结束条目收起
    const rows = board.findAll('.tb-agent')
    expect(rows).toHaveLength(1)
    expect(rows[0].classes()).toContain('needs_input')
    expect(rows[0].find('.tb-agent-state').text()).toBe('❓待确认')
    expect(rows[0].find('[data-test="agent-question"]').text()).toBe('❓ 采用哪种迁移方案？（渐进迁移 / 一次性切换）')
    expect(rows[0].find('.tb-agent-dur').text()).toBe('1m00s') // 终态：按终点计耗时
    const title = rows[0].attributes('title')
    expect(title).toContain('问题：采用哪种迁移方案？')
    expect(title).toContain('  - a：渐进迁移 ← 子代理推荐')
    expect(title).toContain('  - b：一次性切换')
    expect(title).toContain('task_resume')
    // 点击仍可打开子会话
    await rows[0].trigger('click')
    expect(w.emitted('open-session')?.[0]).toEqual(['sub-6', undefined])
  })

  it('问题结构缺失（旧后端/对账未带 question）：仍显示待确认状态与小标计数，不渲染问题行', () => {
    const w = mount(TodoBar, { props: { items: [], agents: [
      agent({ key: 'd-1', status: 'needs_input', task: '迁移旧接口', doneAt: 61_000 }),
    ] } })
    expect(w.find('[data-test="agent-board-needs"]').text()).toBe('❓ 1 待确认')
    expect(w.find('.tb-agent-state').text()).toBe('❓待确认')
    expect(w.find('[data-test="agent-question"]').exists()).toBe(false)
  })
})
