// WaterAgentSettingsView 单测（main 区 Agent 运行参数页，#water-agent/agent-settings）
// 覆盖：
// 1. 表单渲染：configGet 五件回填；promptCache 旧布尔 wire 兼容（true→auto / false→off）
// 2. 空态：配置为空对象 → 表单填后端缺省值（200000/code/auto）
// 3. 保存 get-merge-set：set 是整文件覆写语义——断言 set 收到合并了非表单字段
//    （如 customField）的完整对象 + 表单新值（直接 set 表单五件会丢字段）
// 4. 保存失败：错误 toast，不抛出（saving 复位）
// 5. 加载错误态：get reject → 错误提示 + 重试按钮
// 6. contextWindow 校验：非正数 → 不发请求
//
// 直接 mock @/api/water（waterApi.configGet/configSet）与 useNotifications。

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

const mocks = vi.hoisted(() => ({
  configGet: vi.fn(),
  configSet: vi.fn(),
  pushNotification: vi.fn(),
}))

vi.mock('@/api/water', () => ({ waterApi: mocks }))
vi.mock('@/composables/useNotifications', () => ({ pushNotification: mocks.pushNotification }))

import WaterAgentSettingsView from '@/views/water/WaterAgentSettingsView.vue'

const FULL_CONFIG = {
  contextWindow: 128000,
  preset: 'subagent',
  promptCache: 'explicit',
  subagentModel: 'deepseek/deepseek-chat',
  defaultModel: 'mock/mock-model',
}

async function mountView() {
  const w = mount(WaterAgentSettingsView)
  // onMounted 的 load 是异步：等首个 get resolve + 视图更新
  await flush()
  return w
}

/** 等待微任务队列排空（load/save 的 await 链） */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await nextTick()
}

function inputAt(w: any, index: number) {
  return w.findAll('.param-row input, .param-row select')[index]
}

describe('WaterAgentSettingsView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.configGet.mockResolvedValue({ ...FULL_CONFIG })
    mocks.configSet.mockResolvedValue({ ok: true })
  })

  it('表单渲染：五件回填（0-4 = contextWindow/preset/promptCache/subagentModel/defaultModel）', async () => {
    const w = await mountView()
    const inputs = w.findAll('.param-row input, .param-row select')
    expect(inputs).toHaveLength(5)
    expect((inputs[0].element as HTMLInputElement).value).toBe('128000')
    expect((inputs[1].element as HTMLInputElement).value).toBe('subagent')
    expect((inputs[2].element as HTMLSelectElement).value).toBe('explicit')
    expect((inputs[3].element as HTMLInputElement).value).toBe('deepseek/deepseek-chat')
    expect((inputs[4].element as HTMLInputElement).value).toBe('mock/mock-model')
  })

  it('promptCache 旧布尔 wire 兼容：true→auto / false→off', async () => {
    mocks.configGet.mockResolvedValue({ promptCache: false })
    let w = await mountView()
    expect((w.findAll('.param-row select')[0].element as HTMLSelectElement).value).toBe('off')

    mocks.configGet.mockResolvedValue({ promptCache: true })
    w = await mountView()
    expect((w.findAll('.param-row select')[0].element as HTMLSelectElement).value).toBe('auto')
  })

  it('空态：配置为空对象 → 表单填后端缺省值', async () => {
    mocks.configGet.mockResolvedValue({})
    const w = await mountView()
    const inputs = w.findAll('.param-row input, .param-row select')
    expect((inputs[0].element as HTMLInputElement).value).toBe('200000')
    expect((inputs[1].element as HTMLInputElement).value).toBe('code')
    expect((inputs[2].element as HTMLSelectElement).value).toBe('auto')
    expect((inputs[3].element as HTMLInputElement).value).toBe('')
    expect((inputs[4].element as HTMLInputElement).value).toBe('')
  })

  it('保存走 get-merge-set：set 收到合并了非表单字段的完整对象', async () => {
    // 首载与保存前的最新 get 均含非表单字段 customField——直接 set 五件会丢掉它
    mocks.configGet.mockResolvedValue({ ...FULL_CONFIG, customField: 'keep-me' })
    const w = await mountView()

    await inputAt(w, 0).setValue('256000')
    await inputAt(w, 3).setValue('glm/glm-5.3-flash')
    await w.find('.save-btn').trigger('click')
    await flush()

    // get 调用两次：onMounted 首载 + 保存前重读最新
    expect(mocks.configGet).toHaveBeenCalledTimes(2)
    expect(mocks.configSet).toHaveBeenCalledTimes(1)
    expect(mocks.configSet).toHaveBeenCalledWith({
      contextWindow: 256000,
      preset: 'subagent',
      promptCache: 'explicit',
      subagentModel: 'glm/glm-5.3-flash',
      defaultModel: 'mock/mock-model',
      customField: 'keep-me', // 非表单字段经 get-merge-set 保留
    })
    expect(mocks.pushNotification).toHaveBeenCalledWith(
      'success',
      expect.stringContaining('已保存'),
      expect.anything(),
    )
  })

  it('保存失败：错误 toast，saving 复位', async () => {
    const w = await mountView()
    mocks.configSet.mockRejectedValue(new Error('disk full'))
    await w.find('.save-btn').trigger('click')
    await flush()

    expect(mocks.configSet).toHaveBeenCalledTimes(1)
    expect(mocks.pushNotification).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('disk full'),
      expect.anything(),
    )
    expect((w.find('.save-btn').element as HTMLButtonElement).disabled).toBe(false)
  })

  it('加载错误态：get reject → 错误提示 + 重试', async () => {
    mocks.configGet.mockRejectedValue(new Error('agent down'))
    const w = await mountView()
    expect(w.find('.error-hint').exists()).toBe(true)
    expect(w.find('.error-text').text()).toContain('agent down')
    expect(w.find('.retry-btn').exists()).toBe(true)

    // 重试成功 → 回到表单
    mocks.configGet.mockResolvedValue({ ...FULL_CONFIG })
    await w.find('.retry-btn').trigger('click')
    await flush()
    expect(w.find('.error-hint').exists()).toBe(false)
    const inputs = w.findAll('.param-row input, .param-row select')
    expect((inputs[0].element as HTMLInputElement).value).toBe('128000')
  })

  it('contextWindow 非正数 → 校验失败不发 set', async () => {
    const w = await mountView()
    await inputAt(w, 0).setValue('0')
    await w.find('.save-btn').trigger('click')
    await flush()

    expect(mocks.configSet).not.toHaveBeenCalled()
    expect(mocks.pushNotification).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('contextWindow'),
      expect.anything(),
    )
  })
})
