// WaterAgentView 面板单测（清单+开关留面板、详情进 main 改造后）
// 覆盖：
// 1. 基础渲染：agent 卡片清单（name/id/description + kind/visibility 徽标）
// 2. 行点击 → emitViewAction open '#water-agent/agent-detail'（params agentId/detailId/title）
// 3. 面板无展开态：点击后不渲染五维度分组（详情已迁 main 区详情页）
// 4. 空态：注册表为空 → 整区提示
// 5. headerActions：refresh → 重拉 agent/list
//
// 说明：改造前本面板行点击为面板内展开五维度详情；本 spec 锁定新契约
// （点击发 view action），面板展开逻辑已删除。

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  agentListMock: vi.fn(),
  pushNotificationMock: vi.fn(),
  emitViewActionMock: vi.fn(),
  onPanelActionMock: vi.fn((_handler: (p: any) => void) => () => {}),
}))

vi.mock('@/api/water', () => ({
  waterApi: { agentList: h.agentListMock },
}))
vi.mock('@/composables/useNotifications', () => ({ pushNotification: h.pushNotificationMock }))
vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: h.emitViewActionMock,
  onPanelAction: h.onPanelActionMock,
}))

import WaterAgentView from '@/views/water/WaterAgentView.vue'
import { useWaterAgents } from '@/composables/useWaterAgents'
import type { AgentDefinition } from '@/api/water'

function fakeAgent(overrides: Partial<AgentDefinition> = {}): AgentDefinition {
  return {
    id: 'water-agent:code',
    name: 'code',
    version: '1.0.0',
    description: '主编程 agent（直接执行风格）',
    kind: 'json',
    visibility: 'session',
    persona: '',
    context: { preset: 'code' },
    tools: { allow: [], deny: [] },
    loop: { mode: 'agentic', maxTurns: 50, oscillation: 5, handoffPerMille: 800 },
    approval: 'auto',
    defaultModel: '',
    spawn: ['explore'],
    ledger: 'shared',
    ...overrides,
  }
}

const CODE = fakeAgent()
const EXPLORE = fakeAgent({
  id: 'water-agent:explore',
  name: 'explore',
  description: '只读探索子代理',
  visibility: 'spawned',
  context: { preset: 'subagent', params: { skills: false, memory: false } },
  tools: { allow: ['read', 'grep', 'glob'], deny: ['write', 'edit', 'bash'] },
  loop: { mode: 'agentic', maxTurns: 20, oscillation: 3, handoffPerMille: 0 },
  spawn: [],
})

async function mountView() {
  const wrapper = mount(WaterAgentView)
  await flushPromises()
  return wrapper
}

describe('WaterAgentView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.agentListMock.mockResolvedValue({ agents: [CODE, EXPLORE] })
  })

  it('渲染卡片清单：name/id/description/徽标', async () => {
    const w = await mountView()
    const cards = w.findAll('.agent-card')
    expect(cards).toHaveLength(2)
    expect(cards[0].find('.agent-name').text()).toBe('code')
    expect(cards[0].find('.agent-id').text()).toBe('water-agent:code')
    expect(cards[0].find('.agent-desc').text()).toContain('主编程 agent')
    expect(cards[0].find('.visibility-badge').text()).toBe('主会话')
    expect(cards[1].find('.visibility-badge').text()).toBe('子代理')
  })

  it('行点击发出 view action：open #water-agent/agent-detail，params 带 agentId/detailId/title', async () => {
    const w = await mountView()
    await w.findAll('.agent-card')[0].trigger('click')
    expect(h.emitViewActionMock).toHaveBeenCalledTimes(1)
    expect(h.emitViewActionMock).toHaveBeenCalledWith({
      viewId: '#water-agent/agent-detail',
      action: 'open',
      params: { agentId: 'water-agent:code', detailId: 'water-agent:code', title: 'code' },
    })
  })

  it('面板无展开态：点击后不出现五维度分组（详情迁 main 区）', async () => {
    const w = await mountView()
    await w.findAll('.agent-card')[1].trigger('click')
    expect(w.find('.detail-group').exists()).toBe(false)
    // 再点同一张也不产生展开态（每次都是发 view action）
    await w.findAll('.agent-card')[1].trigger('click')
    expect(h.emitViewActionMock).toHaveBeenCalledTimes(2)
    expect(w.find('.detail-group').exists()).toBe(false)
  })

  it('空态：注册表为空 → 整区提示', async () => {
    h.agentListMock.mockResolvedValue({ agents: [] })
    await useWaterAgents().refresh()
    const w = await mountView()
    expect(w.find('.empty-title').text()).toContain('暂无 Agent 定义')
    expect(w.findAll('.agent-card')).toHaveLength(0)
  })

  it('headerActions refresh → 重拉 agent/list', async () => {
    const w = await mountView()
    const handler = h.onPanelActionMock.mock.calls[0][0]
    h.agentListMock.mockClear()
    handler({ viewId: '#water-agent/agent-panel', actionId: 'refresh' })
    await flushPromises()
    expect(h.agentListMock).toHaveBeenCalledTimes(1)
    expect(w.findAll('.agent-card')).toHaveLength(2)
  })
})
