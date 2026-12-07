// WaterToolsView 组件测试（water-detail-p2 点击行为变更）：
// 清单+开关留面板、详情进 main——行点击 emitViewAction 打开 tool-detail；
// custom 行内编辑/删除（click.stop 不触发行点击）；静态条目行内开关。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const { emitViewAction, spies, state } = vi.hoisted(() => ({
  emitViewAction: vi.fn(),
  spies: {
    refresh: vi.fn(),
    saveCustom: vi.fn(),
    clearCustom: vi.fn(),
    setDisabled: vi.fn(),
  },
  state: {} as Record<string, any>,
}))

vi.mock('@/composables/useEventBus', () => ({
  emitViewAction,
  onPanelAction: vi.fn(() => () => {}),
}))
vi.mock('@/composables/useWaterTools', async () => {
  const { ref, computed } = await import('vue')
  state.impls = ref([] as any[])
  state.loading = ref(false)
  const customTools = computed(() =>
    state.impls.value.filter((t: any) => !t.isStatic && t.source === 'custom'))
  return {
    useWaterTools: () => ({
      impls: state.impls, loading: state.loading, customTools,
      refresh: spies.refresh, saveCustom: spies.saveCustom,
      clearCustom: spies.clearCustom, setDisabled: spies.setDisabled,
    }),
  }
})
vi.mock('@/composables/useNotifications', () => ({ pushNotification: vi.fn() }))

import WaterToolsView from '@/views/water/WaterToolsView.vue'

function fakeImpls(): any[] {
  return [
    {
      name: 'read', version: '0.1.0', source: 'builtin', contributor: '#water-tools',
      description: '读取文件内容', parametersSchema: { type: 'object' },
      risk: { level: 'a', refineable: false }, effective: true, disabled: false, isStatic: true,
    },
    {
      name: 'custom_git_branch_create', version: '0.1.0', source: 'custom', contributor: 'custom',
      description: '创建 git 分支', parametersSchema: { type: 'object' },
      risk: { level: 'c', refineable: false }, effective: true, disabled: false, isStatic: false,
      execution: { target: '#core-git', method: 'git/branch' },
    },
  ]
}

describe('WaterToolsView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.impls.value = fakeImpls()
    state.loading.value = false
  })

  it('分组渲染：自定义/内置组带计数；行含 risk 徽标与 description 单行截断', async () => {
    const wrapper = mount(WaterToolsView)
    await flushPromises()
    const titles = wrapper.findAll('.group-title').map((t) => t.text())
    expect(titles).toContain('自定义')
    expect(titles).toContain('内置')
    expect(wrapper.findAll('.tool-row')).toHaveLength(2)
    expect(wrapper.find('.tool-name').text()).toBe('custom_git_branch_create')
    // description 单行截断保留（首行=custom 组条目）
    expect(wrapper.find('.tool-desc').text()).toContain('创建 git 分支')
  })

  it('行点击 → emitViewAction 打开 tool-detail（name/contributor/detailId/title）', async () => {
    const wrapper = mount(WaterToolsView)
    await flushPromises()
    // 分组排序 custom(0) → builtin(1)：首行即自定义条目
    await wrapper.findAll('.tool-row')[0].trigger('click')
    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: '#water-tools/tool-detail',
      action: 'open',
      params: {
        name: 'custom_git_branch_create', contributor: 'custom',
        detailId: 'custom_git_branch_create@custom', title: 'custom_git_branch_create',
      },
    })
  })

  it('行内不再有面板内展开（无 schema/绑定块），全文进详情页', async () => {
    const wrapper = mount(WaterToolsView)
    await flushPromises()
    await wrapper.findAll('.tool-row')[0].trigger('click')
    expect(wrapper.find('.schema-block').exists()).toBe(false)
    expect(wrapper.find('.exec-block').exists()).toBe(false)
  })

  it('custom 行内 编辑/删除按钮：编辑开 tool-edit-dialog；按钮点击不触发行点击', async () => {
    const wrapper = mount(WaterToolsView)
    await flushPromises()
    const customRow = wrapper.findAll('.tool-row')[0]
    await customRow.findAll('.row-actions .op-btn')[0].trigger('click')
    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: '#water-tools/tool-edit-dialog',
      action: 'open',
      params: { tool: state.impls.value.find((t: any) => t.source === 'custom') },
    })
    const detailCalls = emitViewAction.mock.calls.filter(
      (c: any[]) => c[0]?.viewId === '#water-tools/tool-detail')
    expect(detailCalls).toHaveLength(0)
  })

  it('静态条目行内开关（ToggleSwitch 自带 .stop 不触发行点击）', async () => {
    const wrapper = mount(WaterToolsView)
    await flushPromises()
    // builtin 组排在 custom 组之后
    const builtinRow = wrapper.findAll('.tool-row')[1]
    expect(builtinRow.find('.row-switch').exists()).toBe(true)
    // custom（动态通道）条目无开关
    expect(wrapper.findAll('.tool-row')[0].find('.row-switch').exists()).toBe(false)
    await builtinRow.find('.row-switch').trigger('click')
    expect(spies.setDisabled).toHaveBeenCalledWith('read', '#water-tools', true)
    const detailCalls = emitViewAction.mock.calls.filter(
      (c: any[]) => c[0]?.viewId === '#water-tools/tool-detail')
    expect(detailCalls).toHaveLength(0)
  })
})
