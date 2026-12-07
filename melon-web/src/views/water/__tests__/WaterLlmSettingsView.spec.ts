// WaterLlmSettingsView 组件测试：列表渲染 / builtin 行操作裁剪 / 编辑 emit / 删除确认流
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const { emitViewAction, spies, state } = vi.hoisted(() => ({
  emitViewAction: vi.fn(),
  spies: {
    refresh: vi.fn(),
    removeProvider: vi.fn(),
    testCredential: vi.fn(),
    saveLlmConfig: vi.fn(),
    saveDefaultModel: vi.fn(),
  },
  // 真正的 ref 在 vi.mock factory 内创建（组件 watch(llmConfig) 需要真响应式），
  // 经此容器暴露给测试直接改值
  state: {} as Record<string, any>,
}))

vi.mock('@/composables/useEventBus', () => ({
  emitViewAction,
  onPanelAction: vi.fn(() => () => {}),
}))
vi.mock('@/composables/useWaterLlm', async () => {
  const { ref } = await import('vue')
  state.providers = ref([] as any[])
  state.loading = ref(false)
  state.llmConfig = ref({} as any)
  state.agentConfig = ref({} as any)
  state.opPending = ref({} as Record<string, boolean>)
  state.testResults = ref({} as Record<string, any>)
  state.modelOptions = ref([] as any[])
  return {
    useWaterLlm: () => ({
      providers: state.providers, loading: state.loading,
      llmConfig: state.llmConfig, agentConfig: state.agentConfig,
      opPending: state.opPending, testResults: state.testResults,
      modelOptions: state.modelOptions,
      refresh: spies.refresh, removeProvider: spies.removeProvider,
      testCredential: spies.testCredential,
      saveLlmConfig: spies.saveLlmConfig, saveDefaultModel: spies.saveDefaultModel,
    }),
  }
})
vi.mock('@/composables/useNotifications', () => ({ pushNotification: vi.fn() }))
vi.mock('@/api/water', () => ({
  waterApi: { listModels: vi.fn().mockResolvedValue([]) },
}))

import WaterLlmSettingsView from '@/views/water/WaterLlmSettingsView.vue'

const customProvider = {
  id: 'deepseek', protocol: 'openai', baseUrl: 'https://api.deepseek.com',
  displayName: 'deepseek', configured: true, defaultModel: 'deepseek-chat',
}
const otherProvider = {
  id: 'zai', protocol: 'anthropic', baseUrl: 'https://api.example.com',
  displayName: 'zai', configured: false, defaultModel: null,
}

async function mountView() {
  const wrapper = mount(WaterLlmSettingsView)
  await flushPromises()
  return wrapper
}

describe('WaterLlmSettingsView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.providers.value = [customProvider, otherProvider]
    state.testResults.value = {}
    state.modelOptions.value = []
    state.agentConfig.value = { defaultModel: 'deepseek/deepseek-chat' }
    state.llmConfig.value = { auxiliaryModel: null, timeouts: { firstByteMs: 60000, idleMs: 120000 } }
  })

  it('渲染 provider 行：configured 圆点 / protocol 徽标 / 默认模型', async () => {
    const wrapper = await mountView()
    const rows = wrapper.findAll('.provider-row')
    expect(rows).toHaveLength(2)
    expect(rows[0].find('.provider-id').text()).toBe('deepseek')
    expect(rows[0].find('.protocol-tag').text()).toBe('openai')
    expect(rows[0].find('.configured-dot.on').exists()).toBe(true)
    expect(rows[1].find('.configured-dot.off').exists()).toBe(true)
  })

  it('模型 datalist 用 provider/model 前缀形式（与 resolve_model 前缀路由及会话下拉一致）', async () => {
    state.modelOptions.value = [
      { id: 'deepseek-chat', provider: 'deepseek' },
      { id: 'claude-sonnet-4.5', provider: 'zai' },
    ]
    const wrapper = await mountView()
    const options = wrapper.findAll('#water-model-options option')
    expect(options.map((o) => o.attributes('value'))).toEqual([
      'deepseek/deepseek-chat', 'zai/claude-sonnet-4.5',
    ])
  })

  it('所有行均有 编辑/测试/删除 三按钮（无 builtin 裁剪）', async () => {
    const wrapper = await mountView()
    for (const row of wrapper.findAll('.provider-row')) {
      const btnTexts = row.findAll('.row-actions .op-btn').map((b) => b.text())
      expect(btnTexts).toEqual(['编辑', '测试', '删除'])
    }
  })

  it('编辑行 → emitViewAction 打开 water-provider-edit-dialog 并携带 provider', async () => {
    const wrapper = await mountView()
    const [customRow] = wrapper.findAll('.provider-row')
    await customRow.findAll('.row-actions .op-btn')[0].trigger('click')
    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: '#water-llm/provider-edit-dialog',
      action: 'open',
      params: { provider: customProvider },
    })
  })

  it('行点击 → emitViewAction 打开 provider-detail（providerId/detailId/title）', async () => {
    const wrapper = await mountView()
    await wrapper.findAll('.provider-row')[1].trigger('click')
    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: '#water-llm/provider-detail',
      action: 'open',
      params: { providerId: 'zai', detailId: 'zai', title: 'zai' },
    })
  })

  it('行内按钮 click.stop：编辑/测试/删除不触发行点击（不打开详情页）', async () => {
    const wrapper = await mountView()
    const [customRow] = wrapper.findAll('.provider-row')
    for (const btn of customRow.findAll('.row-actions .op-btn')) {
      await btn.trigger('click')
    }
    const calls = emitViewAction.mock.calls.filter(
      (c: any[]) => c[0]?.viewId === '#water-llm/provider-detail')
    expect(calls).toHaveLength(0)
  })

  it('删除确认流：点删除弹 ModalDialog，confirm 才调 removeProvider', async () => {
    spies.removeProvider.mockResolvedValue(undefined)
    const wrapper = await mountView()
    const [customRow] = wrapper.findAll('.provider-row')
    await customRow.findAll('.row-actions .op-btn')[2].trigger('click') // 删除

    expect(spies.removeProvider).not.toHaveBeenCalled()
    // ModalDialog v-model:visible 置真后 confirm
    await wrapper.findComponent({ name: 'ModalDialog' }).vm.$emit('confirm')
    await flushPromises()
    expect(spies.removeProvider).toHaveBeenCalledWith('deepseek')
  })

  it('测试结果行内展示：延迟/模型数 或 错误', async () => {
    state.testResults.value = {
      deepseek: { ok: true, latencyMs: 120, models: 3 },
      zai: { error: '401 unauthorized' },
    }
    const wrapper = await mountView()
    const results = wrapper.findAll('.test-result')
    expect(results[0].text()).toContain('延迟 120ms')
    expect(results[0].text()).toContain('3 个模型')
    expect(results[1].text()).toContain('测试失败：401 unauthorized')
    expect(results[1].classes()).toContain('error')
  })

  it('全局参数区由 agentConfig/llmConfig 预填（defaultModel + 超时）', async () => {
    const wrapper = await mountView()
    const inputs = wrapper.findAll('.param-input')
    expect((inputs[0].element as HTMLInputElement).value).toBe('deepseek/deepseek-chat')
    expect((inputs.find((i) => i.classes().includes('num') && (i.element as HTMLInputElement).value === '60000')!.element as HTMLInputElement).value).toBe('60000')
  })
})
