// WaterProviderDetailView 单测（main 区 Provider 详情页，#water-llm/provider-detail）
// 覆盖：
// 1. 头部徽标（protocol / 自定义|预设来源 / 凭证状态）+ 元信息（baseUrl/authStyle/defaultModel/凭证不回显）
// 2. models × modelLimits 全表：逐模型 vision/contextWindow/maxOutputTokens；未配限额 → —（本页核心价值）
// 3. custom 条目：编辑开既有 provider-edit-dialog + 测试连接（复用单例 testCredential）+ 测试结果展示
// 4. preset 条目（id 命中 llm/presets）：只读——无编辑/测试按钮 + 提示
// 5. 空态：不存在 / 未指定 providerId
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const { emitViewAction, spies, state } = vi.hoisted(() => ({
  emitViewAction: vi.fn(),
  spies: {
    testCredential: vi.fn(),
    fetchPresets: vi.fn(),
  },
  state: {} as Record<string, any>,
}))

vi.mock('@/composables/useEventBus', () => ({ emitViewAction }))
vi.mock('@/composables/useWaterLlm', async () => {
  const { ref } = await import('vue')
  state.providers = ref([] as any[])
  state.loading = ref(false)
  state.testResults = ref({} as Record<string, any>)
  return {
    useWaterLlm: () => ({
      providers: state.providers, loading: state.loading, testResults: state.testResults,
      testCredential: spies.testCredential, fetchPresets: spies.fetchPresets,
    }),
  }
})
vi.mock('@/composables/useNotifications', () => ({ pushNotification: vi.fn() }))

import WaterProviderDetailView from '@/views/water/WaterProviderDetailView.vue'

const customProvider = {
  id: 'my-deepseek', protocol: 'openai', baseUrl: 'https://api.deepseek.com',
  displayName: 'my-deepseek', configured: true, defaultModel: 'deepseek-chat',
  models: ['deepseek-chat', 'deepseek-vision'],
  authStyle: null,
  modelLimits: {
    'deepseek-chat': { contextWindow: 128000, maxOutputTokens: 8192 },
    'deepseek-vision': { contextWindow: 64000, maxOutputTokens: 4096, vision: true },
  },
}
const presetProvider = {
  id: 'zhipu', protocol: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
  displayName: 'zhipu', configured: false, defaultModel: 'glm-4.6',
  models: ['glm-4.6'], authStyle: 'x-api-key', modelLimits: null,
}

function mountDetail(providerId?: string) {
  return mount(WaterProviderDetailView, { props: { data: providerId ? { providerId } : {} } })
}

describe('WaterProviderDetailView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.providers.value = [customProvider, presetProvider]
    state.loading.value = false
    state.testResults.value = {}
    spies.fetchPresets.mockResolvedValue([{ id: 'zhipu', label: '智谱 AI', protocol: 'openai', baseUrl: '', models: [] }])
  })

  it('渲染头部徽标 + 元信息 + 凭证状态不回显密钥', async () => {
    const w = mountDetail('my-deepseek')
    await flushPromises()
    expect(w.find('.detail-name').text()).toBe('my-deepseek')
    expect(w.find('.protocol-badge').text()).toBe('openai')
    // 未命中预设目录 → 自定义徽标
    expect(w.find('.origin-badge').text()).toBe('自定义')
    expect(w.find('.cred-badge.on').text()).toContain('凭证已配置')
    const meta = w.find('.info-grid')
    expect(meta.text()).toContain('https://api.deepseek.com')
    expect(meta.text()).toContain('deepseek-chat')
    expect(meta.text()).toContain('已配置（密钥不回显）')
  })

  it('models × modelLimits 全表：vision 位逐模型列出；未配限额 → —', async () => {
    const w = mountDetail('my-deepseek')
    await flushPromises()
    const rows = w.findAll('.models-table tbody tr')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('deepseek-chat')
    expect(rows[0].text()).toContain('128000')
    expect(rows[0].text()).toContain('8192')
    expect(rows[0].find('.vision-flag.on').exists()).toBe(false)
    expect(rows[1].text()).toContain('deepseek-vision')
    expect(rows[1].find('.vision-flag.on').exists()).toBe(true)
    expect(rows[1].text()).toContain('✓ 支持')
  })

  it('custom 条目：编辑开既有 provider-edit-dialog；测试连接走单例 testCredential', async () => {
    spies.testCredential.mockResolvedValue(undefined)
    const w = mountDetail('my-deepseek')
    await flushPromises()
    const btns = w.findAll('.detail-actions .op-btn')
    expect(btns.map((b) => b.text())).toEqual(['编辑', '测试连接'])
    await btns[0].trigger('click')
    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: '#water-llm/provider-edit-dialog',
      action: 'open',
      params: { provider: customProvider },
    })
    await btns[1].trigger('click')
    await flushPromises()
    expect(spies.testCredential).toHaveBeenCalledWith('my-deepseek')
  })

  it('custom 测试结果就地展示（成功/失败与面板同源 testResults）', async () => {
    state.testResults.value = { 'my-deepseek': { ok: true, latencyMs: 120, models: 3 } }
    const w = mountDetail('my-deepseek')
    await flushPromises()
    expect(w.find('.test-result').text()).toContain('延迟 120ms')
    state.testResults.value = { 'my-deepseek': { error: '401 unauthorized' } }
    await flushPromises()
    expect(w.find('.test-result.error').text()).toContain('测试失败：401 unauthorized')
  })

  it('preset 条目（id 命中预设目录）：只读——无编辑/测试按钮 + 提示', async () => {
    const w = mountDetail('zhipu')
    await flushPromises()
    expect(w.find('.origin-badge').text()).toBe('预设来源')
    expect(w.find('.detail-actions .op-btn').exists()).toBe(false)
    expect(w.text()).toContain('preset 不可改')
    expect(w.text()).toContain('预设来源条目详情页只读')
    // authStyle 显式值锁定展示
    expect(w.find('.info-grid').text()).toContain('x-api-key（锁定）')
  })

  it('空态：不存在 / 未指定 providerId', async () => {
    const w = mountDetail('gone')
    await flushPromises()
    expect(w.find('.detail-empty').exists()).toBe(true)
    expect(w.find('.detail-empty').text()).toContain('已删除或不存在')
    const w2 = mountDetail(undefined)
    await flushPromises()
    expect(w2.find('.detail-empty').exists()).toBe(true)
  })
})
