// useWaterLlm composable 测试：三源聚合 / CRUD 后 refresh / saveDefaultModel 读-改-写合并 / 错误透传
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  listProviders: vi.fn(),
  listModels: vi.fn(),
  llmConfigGet: vi.fn(),
  llmConfigSet: vi.fn(),
  configGet: vi.fn(),
  configSet: vi.fn(),
  providerAdd: vi.fn(),
  providerUpdate: vi.fn(),
  providerRemove: vi.fn(),
  credentialSet: vi.fn(),
  credentialTest: vi.fn(),
}))

vi.mock('@/api/water', () => ({ waterApi: mocks }))

describe('useWaterLlm', () => {
  let useWaterLlm: (typeof import('@/composables/useWaterLlm'))['useWaterLlm']

  beforeEach(async () => {
    vi.clearAllMocks()
    vi.resetModules()
    ;({ useWaterLlm } = await import('@/composables/useWaterLlm'))
  })

  it('refresh 聚合四源：providers + llm/config + water/config + 模型表', async () => {
    mocks.listProviders.mockResolvedValue([{ id: 'deepseek', protocol: 'openai', baseUrl: 'https://x', displayName: 'deepseek', configured: true, defaultModel: 'd-chat', models: ['d-chat'] }])
    mocks.llmConfigGet.mockResolvedValue({ auxiliaryModel: 'mock/aux', timeouts: { firstByteMs: 30000, idleMs: 60000 } })
    mocks.configGet.mockResolvedValue({ defaultModel: 'mock/mock-model', subagentModel: 'sub' })
    mocks.listModels.mockResolvedValue([{ id: 'd-chat', provider: 'deepseek' }, { id: 'glm-5.3-flash', provider: 'opencode-go' }])

    const { providers, llmConfig, agentConfig, modelOptions, refresh } = useWaterLlm()
    await refresh()

    expect(providers.value).toHaveLength(1)
    expect(providers.value[0].id).toBe('deepseek')
    expect(llmConfig.value.auxiliaryModel).toBe('mock/aux')
    expect(agentConfig.value.defaultModel).toBe('mock/mock-model')
    expect(agentConfig.value.subagentModel).toBe('sub')
    // 模型表随 refresh 联动（会话下拉/全局参数 datalist 共享源）
    expect(modelOptions.value).toHaveLength(2)
    expect(modelOptions.value[1]).toEqual({ id: 'glm-5.3-flash', provider: 'opencode-go' })
  })

  it('listModels 失败降级：模型表保持旧值不阻断 refresh', async () => {
    mocks.listProviders.mockResolvedValue([])
    mocks.llmConfigGet.mockResolvedValue({})
    mocks.configGet.mockResolvedValue({})
    mocks.listModels.mockRejectedValue(new Error('llm down'))

    const { modelOptions, refresh } = useWaterLlm()
    modelOptions.value = [{ id: 'old', provider: 'p' }]
    await refresh()
    expect(modelOptions.value).toEqual([{ id: 'old', provider: 'p' }])
  })

  it('contextWindowOf：按 "provider/model" 解析登记窗口；未配置/未加载返回 null', async () => {
    mocks.listProviders.mockResolvedValue([])
    mocks.llmConfigGet.mockResolvedValue({})
    mocks.configGet.mockResolvedValue({})
    mocks.listModels.mockResolvedValue([
      { id: 'glm-5.3-flash', provider: 'glm', contextWindow: 1000000 },
      { id: 'no-limit', provider: 'glm', contextWindow: null },
    ])
    const { contextWindowOf, refresh } = useWaterLlm()
    await refresh()
    expect(contextWindowOf('glm/glm-5.3-flash')).toBe(1000000)
    expect(contextWindowOf('glm/no-limit')).toBeNull() // 未配限额 → 调用方回落后端窗口
    expect(contextWindowOf('glm/ghost')).toBeNull() // 不在登记表
    expect(contextWindowOf('')).toBeNull()
    expect(contextWindowOf(undefined)).toBeNull()
  })

  it('water/config 失败不阻断 provider 列表（agent 域降级为空）', async () => {
    mocks.listProviders.mockResolvedValue([{ id: 'p', protocol: 'openai', baseUrl: 'https://x', displayName: 'p', configured: false }])
    mocks.llmConfigGet.mockResolvedValue({})
    mocks.configGet.mockRejectedValue(new Error('agent down'))

    const { providers, agentConfig, refresh } = useWaterLlm()
    await refresh()
    expect(providers.value).toHaveLength(1)
    expect(agentConfig.value).toEqual({})
  })

  it('saveDefaultModel 读-改-写合并：不丢 agent-config 其他字段', async () => {
    mocks.configGet.mockResolvedValue({ defaultModel: 'old', subagentModel: 'sub', contextWindow: 200 })
    mocks.configSet.mockResolvedValue({ ok: true })
    mocks.listProviders.mockResolvedValue([])
    mocks.llmConfigGet.mockResolvedValue({})

    const { saveDefaultModel } = useWaterLlm()
    await saveDefaultModel('new')

    expect(mocks.configSet).toHaveBeenCalledWith({
      defaultModel: 'new', subagentModel: 'sub', contextWindow: 200,
    })
  })

  it('provider CRUD 成功后 refresh 联动', async () => {
    mocks.listProviders.mockResolvedValue([])
    mocks.llmConfigGet.mockResolvedValue({})
    mocks.configGet.mockResolvedValue({})
    mocks.providerAdd.mockResolvedValue({ ok: true })
    mocks.providerUpdate.mockResolvedValue({ ok: true })
    mocks.providerRemove.mockResolvedValue({ ok: true })

    const { addProvider, updateProvider, removeProvider } = useWaterLlm()
    await addProvider({ id: 'a', protocol: 'openai', baseUrl: 'https://x', models: ['m'] })
    await updateProvider({ id: 'a', protocol: 'openai', baseUrl: 'https://y', models: ['m'] })
    await removeProvider('a')

    // 首次 refresh（惰性 onMounted 不触发，非组件上下文）+ 每次 CRUD 后各一次 = 3
    expect(mocks.listProviders).toHaveBeenCalledTimes(3)
  })

  it('credentialSet 后 refresh（configured 徽标联动）', async () => {
    mocks.listProviders.mockResolvedValue([])
    mocks.llmConfigGet.mockResolvedValue({})
    mocks.configGet.mockResolvedValue({})
    mocks.credentialSet.mockResolvedValue({ ok: true })

    const { credentialSet } = useWaterLlm()
    await credentialSet('a', 'sk-x')
    expect(mocks.credentialSet).toHaveBeenCalledWith('a', 'sk-x')
    expect(mocks.listProviders).toHaveBeenCalledTimes(1)
  })

  it('错误不吞：CRUD 失败原样 throw', async () => {
    const err = Object.assign(new Error('conflict'), { code: -32080 })
    mocks.providerAdd.mockRejectedValue(err)

    const { addProvider } = useWaterLlm()
    await expect(addProvider({ id: 'a', protocol: 'openai', baseUrl: 'https://x', models: ['m'] }))
      .rejects.toBe(err)
  })
})
