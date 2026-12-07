// ProviderEditDialog 组件测试：id/baseUrl 校验 / 编辑态只读 / apiKey 留空不写凭证 / 成功 close
// + 获取模型列表（草稿拉取 → 勾选多模型 / 失败摘要 / providerId 回退）
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const { emitViewAction } = vi.hoisted(() => ({ emitViewAction: vi.fn() }))
const llmMocks = vi.hoisted(() => ({
  addProvider: vi.fn(),
  updateProvider: vi.fn(),
  credentialSet: vi.fn(),
  testCredential: vi.fn(),
  fetchModels: vi.fn(),
  fetchPresets: vi.fn(),
  testResults: { value: {} as Record<string, any> },
  providers: { value: [] as any[] },
  loading: { value: false },
  llmConfig: { value: {} },
  agentConfig: { value: {} },
  opPending: { value: {} as Record<string, boolean> },
  refresh: vi.fn(),
  saveLlmConfig: vi.fn(),
  saveDefaultModel: vi.fn(),
}))

vi.mock('@/composables/useEventBus', () => ({
  emitViewAction,
  onPanelAction: vi.fn(() => () => {}),
}))
vi.mock('@/composables/useWaterLlm', () => ({ useWaterLlm: () => llmMocks }))

import ProviderEditDialog from '@/views/water/ProviderEditDialog.vue'
import type { LlmProvider } from '@/api/water'

const editProvider: LlmProvider = {
  id: 'deepseek', protocol: 'openai', baseUrl: 'https://api.deepseek.com',
  displayName: 'deepseek', configured: true, defaultModel: 'deepseek-chat',
}

async function mountDialog(params?: { provider?: typeof editProvider }) {
  const wrapper = mount(ProviderEditDialog, { props: { params } })
  await flushPromises()
  return wrapper
}

/** 填写合法表单（新建态可覆盖 id/apiKey） */
async function fillValid(wrapper: Awaited<ReturnType<typeof mountDialog>>, overrides: { id?: string; apiKey?: string } = {}) {
  // id 在新建态是第一个 form-input（编辑态为只读 div）
  const idInput = wrapper.find('input.form-input')
  if (idInput.exists() && overrides.id !== undefined) {
    await idInput.setValue(overrides.id)
  }
  await wrapper.find('input[placeholder^="https"]').setValue('https://api.example.com')
  const keyInput = wrapper.find('input[type="password"]')
  if (keyInput.exists() && overrides.apiKey !== undefined) {
    await keyInput.setValue(overrides.apiKey)
  }
}

describe('ProviderEditDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    emitViewAction.mockClear()
    llmMocks.fetchPresets.mockResolvedValue([]) // 默认无预设；具体用例覆盖
  })

  it('新建态：id 非法字符（大写/下划线）行内报错且不发 RPC', async () => {
    llmMocks.addProvider.mockResolvedValue(undefined)
    const wrapper = await mountDialog()
    await fillValid(wrapper, { id: 'Bad_Id' })
    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(wrapper.find('.field-error').text()).toContain('小写字母')
    expect(llmMocks.addProvider).not.toHaveBeenCalled()
  })

  it('新建态：baseUrl 非 http(s) 行内报错', async () => {
    const wrapper = await mountDialog()
    await fillValid(wrapper, { id: 'deepseek' })
    await wrapper.find('input[placeholder^="https"]').setValue('ftp://x')
    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()
    expect(wrapper.find('.field-error').text()).toContain('http')
    expect(llmMocks.addProvider).not.toHaveBeenCalled()
  })

  it('编辑态：id 只读展示（无 input），configured 徽标不显示明文', async () => {
    const wrapper = await mountDialog({ provider: editProvider })
    // id 只读是 div（等宽展示），新建态才是 input
    expect(wrapper.find('.id-readonly').text()).toBe('deepseek')
    expect(wrapper.find('input.form-input').exists() ? wrapper.findAll('input.form-input').some((i) => (i.element as HTMLInputElement).value === 'deepseek') : false).toBe(false)
    expect(wrapper.find('.cred-badge.ok').text()).toContain('已配置密钥')
    // 密钥输入框值恒空（不回显明文）
    expect((wrapper.find('input[type="password"]').element as HTMLInputElement).value).toBe('')
  })

  it('apiKey 留空 → 不调 credentialSet；保存成功 emit close', async () => {
    llmMocks.updateProvider.mockResolvedValue(undefined)
    const wrapper = await mountDialog({ provider: editProvider })
    await fillValid(wrapper)
    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(llmMocks.updateProvider).toHaveBeenCalledWith(expect.objectContaining({
      id: 'deepseek', protocol: 'openai', baseUrl: 'https://api.example.com',
    }))
    expect(llmMocks.credentialSet).not.toHaveBeenCalled()
    expect(emitViewAction).toHaveBeenCalledWith({ viewId: '#water-llm/provider-edit-dialog', action: 'close' })
  })

  it('API Key 眼睛图标：默认密文，点击切明文再点切回（仅草稿查看，值不变）', async () => {
    const wrapper = await mountDialog({ provider: editProvider })
    await fillValid(wrapper, { apiKey: 'sk-plain' })

    const keyInput = wrapper.find('input.key-input')
    const eyeBtn = wrapper.find('.key-visibility-btn')
    expect((keyInput.element as HTMLInputElement).type).toBe('password')
    expect(eyeBtn.attributes('title')).toBe('查看明文')

    await eyeBtn.trigger('click')
    expect((keyInput.element as HTMLInputElement).type).toBe('text')
    expect((keyInput.element as HTMLInputElement).value).toBe('sk-plain')
    expect(eyeBtn.attributes('title')).toBe('隐藏明文')

    await eyeBtn.trigger('click')
    expect((keyInput.element as HTMLInputElement).type).toBe('password')
    expect((keyInput.element as HTMLInputElement).value).toBe('sk-plain')
  })

  it('apiKey 非空 → 保存后补写凭证（write-only）', async () => {
    llmMocks.updateProvider.mockResolvedValue(undefined)
    llmMocks.credentialSet.mockResolvedValue(undefined)
    const wrapper = await mountDialog({ provider: editProvider })
    await fillValid(wrapper, { apiKey: 'sk-secret' })
    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(llmMocks.credentialSet).toHaveBeenCalledWith('deepseek', 'sk-secret')
    expect(emitViewAction).toHaveBeenCalledWith({ viewId: '#water-llm/provider-edit-dialog', action: 'close' })
  })

  it('保存失败：行内错误条且不 close', async () => {
    llmMocks.updateProvider.mockRejectedValue(new Error('provider 冲突'))
    const wrapper = await mountDialog({ provider: editProvider })
    await fillValid(wrapper)
    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(wrapper.find('.submit-error').text()).toContain('provider 冲突')
    expect(emitViewAction).not.toHaveBeenCalled()
  })

  // ── 获取模型列表（草稿拉取 → 勾选多模型） ──

  it('获取成功：下拉展示模型；连续选择添加多个并随保存提交，已添加项带 ✓ 标记', async () => {
    llmMocks.updateProvider.mockResolvedValue(undefined)
    llmMocks.fetchModels.mockResolvedValue({ models: ['deepseek-chat', 'deepseek-reasoner', 'deepseek-v3'], suggestions: [] })
    // defaultModel 置空：models 初始为空，选择行为从零开始可断言
    const wrapper = await mountDialog({ provider: { ...editProvider, defaultModel: null } })
    await fillValid(wrapper)

    await wrapper.find('.fetch-btn').trigger('click')
    await flushPromises()
    expect(llmMocks.fetchModels).toHaveBeenCalledWith(expect.objectContaining({
      protocol: 'openai', baseUrl: 'https://api.example.com', providerId: 'deepseek',
    }))
    expect(wrapper.find('.fetch-summary').text()).toContain('3 个模型')
    // 下拉渲染全部模型 option（完整名，含占位项）
    const select = wrapper.find('[data-testid="model-pick-select"]')
    const options = select.findAll('option')
    expect(options.map((o) => o.text())).toEqual([
      '选择模型添加…', 'deepseek-chat', 'deepseek-reasoner', 'deepseek-v3',
    ])

    // 连续选择两个模型 → models 集合 + tag 编辑器同步
    await select.setValue('deepseek-chat')
    await select.setValue('deepseek-v3')
    expect(wrapper.findAll('.model-tag').map((t) => t.text().replace('×', '').trim()))
      .toEqual(['deepseek-chat', 'deepseek-v3'])

    // 已添加项带 ✓ 标记（选中即添加后 watch 重置回占位项，可继续选择）
    expect(options[1].text()).toContain('✓')
    expect(options[1].text()).toContain('deepseek-chat')

    // tag × 删除一个
    await wrapper.findAll('.model-tag-remove')[0].trigger('click')
    expect(wrapper.findAll('.model-tag').map((t) => t.text().replace('×', '').trim()))
      .toEqual(['deepseek-v3'])

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()
    expect(llmMocks.updateProvider).toHaveBeenCalledWith(expect.objectContaining({
      models: ['deepseek-v3'],
    }))
  })

  it('新建态填了草稿密钥：fetch 带 apiKey、不带 providerId', async () => {
    llmMocks.fetchModels.mockResolvedValue({ models: ['m1'], suggestions: [] })
    const wrapper = await mountDialog()
    await fillValid(wrapper, { id: 'my-provider', apiKey: 'sk-draft' })

    await wrapper.find('.fetch-btn').trigger('click')
    await flushPromises()
    expect(llmMocks.fetchModels).toHaveBeenCalledWith(expect.objectContaining({
      apiKey: 'sk-draft', protocol: 'openai', baseUrl: 'https://api.example.com',
    })
    )
    expect(llmMocks.fetchModels.mock.calls[0][0].providerId).toBeUndefined()
  })

  it('获取失败：行内错误摘要，不弹勾选列表', async () => {
    llmMocks.fetchModels.mockRejectedValue(new Error('HTTP 401'))
    const wrapper = await mountDialog({ provider: editProvider })
    await fillValid(wrapper)

    await wrapper.find('.fetch-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('.fetch-summary.err').text()).toContain('HTTP 401')
    expect(wrapper.find('.models-picker').exists()).toBe(false)
  })

  it('baseUrl 非法时点获取：不发 RPC，行内报错', async () => {
    const wrapper = await mountDialog({ provider: editProvider })
    await wrapper.find('input[placeholder^="https"]').setValue('ftp://x')
    await wrapper.find('.fetch-btn').trigger('click')
    await flushPromises()

    expect(llmMocks.fetchModels).not.toHaveBeenCalled()
    expect(wrapper.find('.field-error').text()).toContain('http')
  })

  it('过滤：按关键字过滤下拉选项，无匹配显示空态', async () => {
    llmMocks.fetchModels.mockResolvedValue({ models: ['deepseek-chat', 'deepseek-reasoner', 'kimi-k2'], suggestions: [] })
    const wrapper = await mountDialog({ provider: editProvider })
    await fillValid(wrapper)
    await wrapper.find('.fetch-btn').trigger('click')
    await flushPromises()

    await wrapper.find('.models-filter').setValue('deepseek')
    const select = wrapper.find('[data-testid="model-pick-select"]')
    // editProvider 自带 defaultModel=deepseek-chat（已在 models）→ 该项带 ✓ 标记
    expect(select.findAll('option').map((o) => o.text())).toEqual([
      '选择模型添加…', '✓ deepseek-chat（已添加）', 'deepseek-reasoner',
    ])

    await wrapper.find('.models-filter').setValue('gpt-99')
    expect(select.findAll('option')).toHaveLength(1) // 仅占位项
    expect(wrapper.find('.models-empty').text()).toContain('无匹配')
  })

  // ── 供应商预设（config 驱动；新建态选择器） ──

  const presetList = [
    {
      id: 'glm-coding-plan', label: 'GLM Coding Plan（智谱）', protocol: 'anthropic',
      baseUrl: 'https://open.bigmodel.cn/api/anthropic', models: ['glm-4.6'],
      keyUrl: 'https://bigmodel.cn/console/apikey',
    },
    {
      id: 'deepseek', label: 'DeepSeek 官方', protocol: 'openai',
      baseUrl: 'https://api.deepseek.com', models: ['deepseek-chat'], keyUrl: null,
    },
  ]

  it('新建态选预设：填充协议/URL/模型/默认模型/实例ID + keyUrl 外链', async () => {
    llmMocks.fetchPresets.mockResolvedValue(presetList)
    const wrapper = await mountDialog()

    const select = wrapper.find('[data-testid="preset-select"]')
    expect(select.exists()).toBe(true)
    expect(select.findAll('option').map((o) => o.text())).toEqual(['手动配置', 'GLM Coding Plan（智谱）', 'DeepSeek 官方'])

    await select.setValue('glm-coding-plan')
    expect((wrapper.find('input[placeholder^="https"]').element as HTMLInputElement).value)
      .toBe('https://open.bigmodel.cn/api/anthropic')
    // 协议 select 值为 anthropic
    expect((wrapper.find('[data-testid="protocol-select"]').element as HTMLSelectElement).value).toBe('anthropic')
    // 模型 tag + 默认模型预填
    expect(wrapper.findAll('.model-tag').map((t) => t.text().replace('×', '').trim())).toEqual(['glm-4.6'])
    expect((wrapper.find('[data-testid="default-model-select"]').element as HTMLSelectElement).value).toBe('glm-4.6')
    // 实例 ID 自动填
    expect((wrapper.find('input.form-input').element as HTMLInputElement).value).toBe('glm-coding-plan')
    // 获取密钥外链
    const link = wrapper.find('.key-url-link')
    expect(link.attributes('href')).toBe('https://bigmodel.cn/console/apikey')

    // 预设填充后直接保存成功（校验全过）
    llmMocks.addProvider.mockResolvedValue(undefined)
    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()
    expect(llmMocks.addProvider).toHaveBeenCalledWith(expect.objectContaining({
      id: 'glm-coding-plan', protocol: 'anthropic',
      baseUrl: 'https://open.bigmodel.cn/api/anthropic', models: ['glm-4.6'],
    }))
  })

  it('编辑态不显示预设选择器', async () => {
    llmMocks.fetchPresets.mockResolvedValue(presetList)
    const wrapper = await mountDialog({ provider: editProvider })
    expect(wrapper.find('[data-testid="preset-select"]').exists()).toBe(false)
  })

  it('预设为空/拉取失败：预设行整体隐藏，表单照常可用（纯 config 语义）', async () => {
    // 拉取失败 → 预设列表空 → 行隐藏
    llmMocks.fetchPresets.mockRejectedValue(new Error('rpc down'))
    const wrapper = await mountDialog()
    expect(wrapper.find('[data-testid="preset-select"]').exists()).toBe(false)
    // 手动填表保存不受影响（新建态需至少一个模型）
    llmMocks.addProvider.mockResolvedValue(undefined)
    await fillValid(wrapper, { id: 'manual' })
    const modelsInput = wrapper.find('input.models-input')
    await modelsInput.setValue('some-model')
    await modelsInput.trigger('keydown', { key: 'Enter' })
    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()
    expect(llmMocks.addProvider).toHaveBeenCalledWith(expect.objectContaining({
      id: 'manual', models: ['some-model'],
    }))

    // config 显式空数组（未配置预设）→ 同样隐藏
    llmMocks.fetchPresets.mockResolvedValue([])
    const wrapper2 = await mountDialog()
    expect(wrapper2.find('[data-testid="preset-select"]').exists()).toBe(false)
  })

  it('切回手动配置：已填内容保留不清空', async () => {
    llmMocks.fetchPresets.mockResolvedValue(presetList)
    const wrapper = await mountDialog()
    const select = wrapper.find('[data-testid="preset-select"]')
    await select.setValue('glm-coding-plan')
    await select.setValue('')
    expect((wrapper.find('input[placeholder^="https"]').element as HTMLInputElement).value)
      .toBe('https://open.bigmodel.cn/api/anthropic')
  })

  it('认证方式：anthropic 时显示（默认自动），锁定值随保存/获取透传，openai 族隐藏', async () => {
    llmMocks.updateProvider.mockResolvedValue(undefined)
    llmMocks.fetchModels.mockResolvedValue({ models: ['m1'], suggestions: [] })
    const wrapper = await mountDialog({ provider: { ...editProvider, protocol: 'anthropic', defaultModel: null } })
    // anthropic 协议 → 显示，默认 auto
    const select = wrapper.find('[data-testid="auth-style-select"]')
    expect(select.exists()).toBe(true)
    expect((select.element as HTMLSelectElement).value).toBe('auto')
    expect(select.findAll('option').map((o) => o.attributes('value')))
      .toEqual(['auto', 'x-api-key', 'bearer', 'dual'])

    // 锁定 bearer → 获取模型列表透传 + 保存透传
    await select.setValue('bearer')
    await wrapper.find('.fetch-btn').trigger('click')
    await flushPromises()
    expect(llmMocks.fetchModels).toHaveBeenCalledWith(expect.objectContaining({ authStyle: 'bearer' }))
    const modelsInput = wrapper.find('input.models-input')
    await modelsInput.setValue('m1')
    await modelsInput.trigger('keydown', { key: 'Enter' })
    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()
    expect(llmMocks.updateProvider).toHaveBeenCalledWith(expect.objectContaining({
      protocol: 'anthropic', authStyle: 'bearer',
    }))

    // openai 族 → 隐藏认证方式行
    const wrapper2 = await mountDialog()
    const protocolSelect = wrapper2.find('[data-testid="protocol-select"]')
    await protocolSelect.setValue('openai')
    expect(wrapper2.find('[data-testid="auth-style-select"]').exists()).toBe(false)
  })

  it('openai-responses 协议：下拉可选项 + 编辑态保留已知协议值', async () => {
    // 编辑已配置 openai-responses 的 provider：协议不被重置为 openai
    const wrapper = await mountDialog({ provider: { ...editProvider, protocol: 'openai-responses' } })
    const protocolSelect = wrapper.find('[data-testid="protocol-select"]')
    expect((protocolSelect.element as HTMLSelectElement).value).toBe('openai-responses')
    // 下拉含三族协议选项
    expect(protocolSelect.findAll('option').map((o) => o.attributes('value')))
      .toEqual(['anthropic', 'openai', 'openai-responses'])
  })

  // ── 模型限额（每模型 contextWindow/maxOutputTokens，可选） ──

  it('模型限额：编辑态预填 → 修改/清空随保存提交，空值条目不落 wire', async () => {
    llmMocks.updateProvider.mockResolvedValue(undefined)
    const provider: LlmProvider = {
      ...editProvider,
      models: ['deepseek-chat', 'deepseek-reasoner'],
      modelLimits: { 'deepseek-chat': { contextWindow: 128_000, maxOutputTokens: 8_192 } },
    }
    const wrapper = await mountDialog({ provider })
    await fillValid(wrapper)

    // 预填：每模型一行，deepseek-chat 两输入框带存量值
    const row = wrapper.find('[data-testid="limits-deepseek-chat"]')
    expect(row.exists()).toBe(true)
    const inputs = row.findAll('input.limits-input')
    expect((inputs[0].element as HTMLInputElement).value).toBe('128000')
    expect((inputs[1].element as HTMLInputElement).value).toBe('8192')

    // 修改 contextWindow；清空 maxOutputTokens（保存时应剔除该字段）
    await inputs[0].setValue('200000')
    await inputs[1].setValue('')

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()
    expect(llmMocks.updateProvider).toHaveBeenCalledWith(expect.objectContaining({
      modelLimits: {
        'deepseek-chat': { contextWindow: 200_000 }, // maxOutputTokens 清空 → 不落
      },
    }))
  })

  it('模型限额：非法输入（0/负数/非数字）不落 wire；移除模型后其限额条目随之剔除', async () => {
    llmMocks.updateProvider.mockResolvedValue(undefined)
    const provider: LlmProvider = {
      ...editProvider,
      models: ['deepseek-chat', 'deepseek-reasoner'],
      modelLimits: {
        'deepseek-chat': { contextWindow: 128_000 },
        'deepseek-reasoner': { maxOutputTokens: 4_096 },
      },
    }
    const wrapper = await mountDialog({ provider })
    await fillValid(wrapper)

    // deepseek-chat 的窗口改成 0（非法）；移除 deepseek-reasoner（其限额成孤儿）
    const row = wrapper.find('[data-testid="limits-deepseek-chat"]')
    await row.find('input.limits-input').setValue('0')
    await wrapper.findAll('.model-tag-remove')[1].trigger('click')

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()
    expect(llmMocks.updateProvider).toHaveBeenCalledWith(expect.objectContaining({
      models: ['deepseek-chat'],
      modelLimits: {}, // 0 非法 + reasoner 已移除 → 空表
    }))
  })
})
