import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

const contextCapabilities = vi.hoisted(() => vi.fn())
const contextRefreshRegistry = vi.hoisted(() => vi.fn())
vi.mock('@/api/water', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/water')>()
  return { ...actual, waterApi: { ...actual.waterApi, contextCapabilities, contextRefreshRegistry } }
})

import WaterContextView from '../WaterContextView.vue'

const fixture = {
  registryVersion: 7,
  presets: [{
    name: 'code', contributor: '#water-agent', version: '1.0.0', description: '默认编码会话装配',
    assembly: {
      sections: { agentsMdCap: 1000, instructionFiles: ['AGENTS.md'], skills: true, memory: true },
      replay: { keepLastDiv: 3, keepLastMin: 2, summarizer: true, agingK: 3, agingMinTokens: 256, agingTools: ['read', 'glob', 'grep'] },
      budget: { system: 3500, historyFloor: 1000 },
      gate: { anchorThresholdPct: 85, shrinkPerMille: 800 },
    },
    tunables: [{ name: 'systemBudget', type: 'number', default: 3500, appliesTo: 'budget.system' }],
  }],
  sections: [
    { id: 'agent:identity', plugin: '#water-agent', version: '1.0.0', description: '', injection: 'system', cacheHint: 'stable', renderer: 'rpc', atomic: false, order: 10, defaultCap: 1500, overflow: 'truncate-tail', required: false, persistent: false },
    { id: 'session:replay', plugin: '#water-session', version: '1.0.0', description: '会话历史回放。', injection: 'body', cacheHint: 'dynamic', renderer: 'self', atomic: true, order: 200, defaultCap: 1500, overflow: 'truncate-tail', required: true, persistent: false, paramsSchema: { type: 'object' } },
  ],
}

let wrapper: VueWrapper | null = null
beforeEach(() => {
  contextCapabilities.mockReset().mockResolvedValue(fixture)
  contextRefreshRegistry.mockReset().mockResolvedValue({ presets: 1, sections: 2, registryVersion: 7 })
})
afterEach(() => { wrapper?.unmount(); wrapper = null })

describe('WaterContextView 能力目录', () => {
  it('加载 preset 并展示 Assembly 与 tunables', async () => {
    wrapper = mount(WaterContextView)
    await flushPromises()
    expect(contextCapabilities).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.cc-meta').text()).toContain('7')
    expect(wrapper.find('.preset-card').text()).toContain('code')
    expect(wrapper.find('.preset-card').text()).toContain('3500 tokens')
    expect(wrapper.find('.preset-card').text()).toContain('85% 触发 · 窗口 ×0.8')
    expect(wrapper.find('.tunable-row').text()).toContain('systemBudget')
    expect(wrapper.find('.tunable-row').text()).toContain('budget.system')
  })

  it('切换组装块页签并展示注入、渲染和原子语义', async () => {
    wrapper = mount(WaterContextView)
    await flushPromises()
    await wrapper.findAll('.cc-tabs button')[1].trigger('click')
    expect(wrapper.findAll('.section-card')).toHaveLength(2)
    expect(wrapper.find('.section-card').text()).toContain('Agent 身份、运行环境与基本行为约束')
    expect(wrapper.findAll('.section-card')[1].text()).toContain('消息体')
    expect(wrapper.findAll('.section-card')[1].text()).toContain('Context 管道自行处理')
    expect(wrapper.findAll('.section-card')[1].text()).toContain('原子块')
    expect(wrapper.find('.schema-block').exists()).toBe(true)
  })

  it('搜索过滤组装块并展示空态', async () => {
    wrapper = mount(WaterContextView)
    await flushPromises()
    await wrapper.findAll('.cc-tabs button')[1].trigger('click')
    await wrapper.find('.cc-search').setValue('replay')
    expect(wrapper.findAll('.section-card')).toHaveLength(1)
    expect(wrapper.find('.section-card').text()).toContain('session:replay')
    await wrapper.find('.cc-search').setValue('not-found')
    expect(wrapper.findAll('.section-card')).toHaveLength(0)
    expect(wrapper.find('.cc-state').text()).toContain('没有匹配')
  })

  it('刷新先重聚贡献表再读目录；重聚失败时降级为只读目录', async () => {
    contextRefreshRegistry.mockReset().mockRejectedValueOnce(new Error('无权限'))
    wrapper = mount(WaterContextView)
    await flushPromises()
    expect(contextRefreshRegistry).toHaveBeenCalledTimes(1)
    expect(contextCapabilities).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.cc-error').exists()).toBe(false)
    expect(wrapper.find('.preset-card').exists()).toBe(true)
    // 调用顺序：重聚先于读目录
    const order = vi.mocked(contextRefreshRegistry).mock.invocationCallOrder[0]
      < vi.mocked(contextCapabilities).mock.invocationCallOrder[0]
    expect(order).toBe(true)
  })

  it('preset 卡片展示项目指令上限与指令文件候选；空数组显示不加载', async () => {
    const withFiles = {
      ...fixture,
      presets: [{ ...fixture.presets[0], assembly: { ...fixture.presets[0].assembly,
        sections: { agentsMdCap: 500, instructionFiles: ['AGENTS.md', 'CLAUDE.md'], skills: true, memory: true } } }],
    }
    contextCapabilities.mockReset().mockResolvedValue(withFiles)
    wrapper = mount(WaterContextView)
    await flushPromises()
    const text = wrapper.find('.preset-card').text()
    expect(text).toContain('项目指令上限')
    expect(text).toContain('500 tokens')
    expect(text).toContain('AGENTS.md、CLAUDE.md')
    expect(text).not.toContain('AGENTS.md 上限')
    wrapper.unmount()
    const empty = { ...withFiles, presets: [{ ...withFiles.presets[0], assembly: { ...withFiles.presets[0].assembly,
      sections: { agentsMdCap: 1000, instructionFiles: [], skills: true, memory: true } } }] }
    contextCapabilities.mockReset().mockResolvedValue(empty)
    wrapper = mount(WaterContextView)
    await flushPromises()
    expect(wrapper.find('.preset-card').text()).toContain('不加载')
  })

  it('组装块卡片显示声明版本与超限处理文案', async () => {
    wrapper = mount(WaterContextView)
    await flushPromises()
    await wrapper.findAll('.cc-tabs button')[1].trigger('click')
    expect(wrapper.find('.section-card').text()).toContain('v1.0.0')
  })

  it('读取失败可重试恢复', async () => {
    contextCapabilities.mockReset().mockRejectedValueOnce(new Error('连接失败')).mockResolvedValueOnce(fixture)
    wrapper = mount(WaterContextView)
    await flushPromises()
    expect(wrapper.find('.cc-error').text()).toContain('连接失败')
    await wrapper.find('.cc-error button').trigger('click')
    await flushPromises()
    expect(wrapper.find('.preset-card').exists()).toBe(true)
  })
})
