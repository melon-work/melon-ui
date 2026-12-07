// WaterAgentDetailView 单测（main 区 Agent 详情页，#water-agent/agent-detail）
// 覆盖：
// 1. 基础渲染：头部（name/version/id/visibility 徽标）+ 描述 + 五维度分区
// 2. 五维度字段投影：persona 空 → 身份由 context 承担；context.params 布尔 → 开/关；
//    tools allow 空 → 全量可用；deny 列表；loop handoff 千分比 → ×0.8；其他 spawn/ledger
// 3. data prop 切换：同一实例切到另一 agent（MainView 单挂载点多 tab 场景）
// 4. 空态：agentId 不在注册表（已注销/无效）→ 提示
// 5. 加载态：loading 且无数据 → 整区提示
//
// 数据源 = useWaterAgents 模块级单例（与面板共享），此处直接 mock 该 composable。

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  // useWaterAgents 替身状态（工厂内经 vue 动态 import 创建，holder 暴露给用例）
  state: null as null | { agents: { value: any[] }; loading: { value: boolean } },
  refreshMock: vi.fn(),
}))

vi.mock('@/composables/useWaterAgents', async () => {
  const { ref } = await import('vue')
  h.state = { agents: ref<any[]>([]), loading: ref(false) }
  return {
    useWaterAgents: () => ({ agents: h.state!.agents, loading: h.state!.loading, refresh: h.refreshMock }),
  }
})

import WaterAgentDetailView from '@/views/water/WaterAgentDetailView.vue'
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
    spawn: ['explore', 'review'],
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

function mountDetail(agentId?: string) {
  return mount(WaterAgentDetailView, { props: { data: agentId ? { agentId } : {} } })
}

describe('WaterAgentDetailView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.state!.agents.value = [CODE, EXPLORE]
    h.state!.loading.value = false
  })

  it('渲染头部与描述：name/version/id/visibility 徽标', () => {
    const w = mountDetail('water-agent:code')
    expect(w.find('.detail-name').text()).toBe('code')
    expect(w.find('.detail-version').text()).toContain('1.0.0')
    expect(w.find('.detail-id').text()).toBe('water-agent:code')
    expect(w.find('.visibility-badge').text()).toBe('主会话')
    expect(w.find('.detail-desc').text()).toContain('主编程 agent')
  })

  it('渲染五维度分区与字段投影', () => {
    const w = mountDetail('water-agent:code')
    const sections = w.findAll('.detail-section')
    expect(sections).toHaveLength(6) // 描述 + persona + context + tools + loop + 其他
    // persona 空 → 身份由 context 承担
    expect(w.find('.persona-text').text()).toBe('（身份由 context 承担）')
    const text = w.text()
    // context：preset=code、无覆盖参数提示
    expect(text).toContain('code')
    expect(text).toContain('（无覆盖参数，preset 缺省装配）')
    // tools：allow 空 = 全量可用；deny 无
    expect(text).toContain('全量可用')
    expect(text).toContain('（无）')
    // loop：agentic / 50 / handoff ×0.8
    expect(text).toContain('agentic')
    expect(text).toContain('50')
    expect(text).toContain('×0.8')
    // 其他：approval auto / defaultModel 继承全局 / spawn / ledger
    expect(text).toContain('auto')
    expect(text).toContain('（继承全局）')
    expect(text).toContain('explore')
    expect(text).toContain('review')
    expect(text).toContain('shared')
  })

  it('context.params 布尔投影为 开/关；tools 白名单 + deny 红色列表', () => {
    const w = mountDetail('water-agent:explore')
    const text = w.text()
    expect(text).toContain('subagent')
    expect(text).toContain('skills')
    expect(text).toContain('memory')
    expect(text).toContain('关')
    expect(text).toContain('read')
    expect(text).toContain('grep')
    expect(text).toContain('glob')
    const denyVal = w.findAll('.info-value.deny-list')
    expect(denyVal).toHaveLength(1)
    expect(denyVal[0].text()).toContain('write')
  })

  it('data.agentId 切换时同一实例响应式更新（MainView 单挂载点）', async () => {
    const w = mountDetail('water-agent:code')
    expect(w.find('.detail-name').text()).toBe('code')
    await w.setProps({ data: { agentId: 'water-agent:explore' } })
    expect(w.find('.detail-name').text()).toBe('explore')
    expect(w.find('.detail-id').text()).toBe('water-agent:explore')
  })

  it('空态：agentId 不在注册表 → 已注销提示', () => {
    const w = mountDetail('water-agent:ghost')
    expect(w.find('.detail-empty').exists()).toBe(true)
    expect(w.find('.detail-empty').text()).toContain('已注销或不存在')
    expect(w.find('.detail-empty').text()).toContain('water-agent:ghost')
  })

  it('加载态：loading 且注册表为空 → 整区提示', async () => {
    h.state!.agents.value = []
    h.state!.loading.value = true
    const w = mountDetail('water-agent:code')
    expect(w.find('.loading-hint').exists()).toBe(true)
    expect(w.find('.detail-empty').exists()).toBe(false)
  })
})
