// WaterToolDetailView 单测（main 区工具实现详情页，#water-tools/tool-detail）
// 覆盖：
// 1. 元信息区段（来源/贡献者/通道/生效/禁用/风险级）+ description 全文 + parametersSchema pretty JSON
// 2. custom 条目：执行绑定展示 + 编辑开既有 tool-edit-dialog（params.tool）+ 删除确认流（saveCustom 过滤重发）
// 3. 非 custom 条目：无操作按钮 + 「治理开关在面板行内」提示
// 4. 空态：条目不存在 / 未指定 name
// 5. data 原地切换（MainView 单挂载点多 tab 场景）：computed 响应
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const { emitViewAction, spies, state } = vi.hoisted(() => ({
  emitViewAction: vi.fn(),
  spies: { saveCustom: vi.fn() },
  state: {} as Record<string, any>,
}))

vi.mock('@/composables/useEventBus', () => ({ emitViewAction }))
vi.mock('@/composables/useWaterTools', async () => {
  const { ref, computed } = await import('vue')
  state.impls = ref([] as any[])
  state.loading = ref(false)
  const customTools = computed(() =>
    state.impls.value.filter((t: any) => !t.isStatic && t.source === 'custom'))
  return {
    useWaterTools: () => ({
      impls: state.impls, loading: state.loading, customTools,
      saveCustom: spies.saveCustom,
    }),
  }
})
vi.mock('@/composables/useNotifications', () => ({ pushNotification: vi.fn() }))

import WaterToolDetailView from '@/views/water/WaterToolDetailView.vue'

function fakeImpls(): any[] {
  return [
    {
      name: 'read', version: '0.1.0', source: 'builtin', contributor: '#water-tools',
      description: '读取文件内容（支持分页）',
      parametersSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      risk: { level: 'a', refineable: false }, effective: true, disabled: false, isStatic: true,
    },
    {
      name: 'custom_git_branch_create', version: '0.1.0', source: 'custom', contributor: 'custom',
      description: '创建 git 分支（透传 #core-git）',
      parametersSchema: { type: 'object', properties: { name: { type: 'string' } } },
      risk: { level: 'c', refineable: false }, effective: true, disabled: false, isStatic: false,
      execution: { target: '#core-git', method: 'git/branch' },
    },
  ]
}

function mountDetail(data?: { name?: string; contributor?: string }) {
  return mount(WaterToolDetailView, { props: { data } })
}

describe('WaterToolDetailView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.impls.value = fakeImpls()
    state.loading.value = false
  })

  it('渲染元信息 / description / schema pretty JSON / custom 执行绑定', async () => {
    const w = mountDetail({ name: 'custom_git_branch_create', contributor: 'custom' })
    await flushPromises()
    expect(w.find('.detail-name').text()).toBe('custom_git_branch_create')
    // 元信息：来源/贡献者/通道/生效/禁用/风险级
    const meta = w.find('.detail-section')
    expect(meta.text()).toContain('custom')
    expect(meta.text()).toContain('动态（随 register/unregister 生命周期）')
    expect(meta.text()).toContain('生效（链首胜者）')
    expect(meta.text()).toContain('风险 c 级（每次调用审批）')
    // description 全文
    expect(w.text()).toContain('创建 git 分支（透传 #core-git）')
    // schema pretty-print（两空格缩进）
    const pre = w.find('pre.schema-block')
    expect(pre.exists()).toBe(true)
    expect(pre.text()).toContain('"type": "object"')
    // custom 执行绑定
    const exec = w.find('.exec-block')
    expect(exec.text()).toContain('#core-git')
    expect(exec.text()).toContain('git/branch')
  })

  it('custom 编辑 → emitViewAction 打开 tool-edit-dialog（params.tool）', async () => {
    const w = mountDetail({ name: 'custom_git_branch_create', contributor: 'custom' })
    await flushPromises()
    await w.find('.detail-actions .op-btn').trigger('click')
    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: '#water-tools/tool-edit-dialog',
      action: 'open',
      params: { tool: fakeImpls()[1] },
    })
  })

  it('custom 删除确认流：confirm 才 saveCustom（本地数组去掉该条 → 整组重发）', async () => {
    spies.saveCustom.mockResolvedValue(undefined)
    const w = mountDetail({ name: 'custom_git_branch_create', contributor: 'custom' })
    await flushPromises()
    await w.find('.detail-actions .op-btn.danger').trigger('click')
    expect(spies.saveCustom).not.toHaveBeenCalled()
    await w.findComponent({ name: 'ModalDialog' }).vm.$emit('confirm')
    await flushPromises()
    expect(spies.saveCustom).toHaveBeenCalledWith([])
  })

  it('非 custom 条目：无操作按钮 + 治理开关在面板行内提示', async () => {
    const w = mountDetail({ name: 'read', contributor: '#water-tools' })
    await flushPromises()
    expect(w.find('.detail-actions .op-btn').exists()).toBe(false)
    expect(w.text()).toContain('治理（启用/禁用开关）在「Water 工具」面板行内操作')
    // builtin 条目无执行绑定区段
    expect(w.find('.exec-block').exists()).toBe(false)
  })

  it('data 原地切换条目（MainView 单挂载点）：computed 响应不快照', async () => {
    const w = mountDetail({ name: 'read', contributor: '#water-tools' })
    await flushPromises()
    expect(w.find('.detail-name').text()).toBe('read')
    await w.setProps({ data: { name: 'custom_git_branch_create', contributor: 'custom' } })
    await flushPromises()
    expect(w.find('.detail-name').text()).toBe('custom_git_branch_create')
  })

  it('空态：条目不存在 / 未指定 name', async () => {
    const w = mountDetail({ name: 'gone', contributor: 'custom' })
    await flushPromises()
    expect(w.find('.detail-empty').exists()).toBe(true)
    expect(w.find('.detail-empty').text()).toContain('已删除或不存在')
    const w2 = mountDetail(undefined)
    await flushPromises()
    expect(w2.find('.detail-empty').exists()).toBe(true)
  })
})
