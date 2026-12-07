// WaterMemoryView 组件测试（water-detail-p2 点击行为变更）：
// 清单+操作留面板、详情进 main——行点击 emitViewAction 打开 memory-detail；
// 行内编辑/删除（click.stop 不触发行点击）；type 过滤 tabs。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const { emitViewAction, spies, state } = vi.hoisted(() => ({
  emitViewAction: vi.fn(),
  spies: { refresh: vi.fn(), remove: vi.fn() },
  state: {} as Record<string, any>,
}))

vi.mock('@/composables/useEventBus', () => ({
  emitViewAction,
  onPanelAction: vi.fn(() => () => {}),
}))
vi.mock('@/composables/useWaterMemory', async () => {
  const { ref } = await import('vue')
  state.entries = ref([] as any[])
  state.loading = ref(false)
  state.rootPath = ref('D:/mock')
  return {
    useWaterMemory: () => ({
      entries: state.entries, loading: state.loading, rootPath: state.rootPath,
      refresh: spies.refresh, remove: spies.remove,
    }),
  }
})
vi.mock('@/composables/useNotifications', () => ({ pushNotification: vi.fn() }))

import WaterMemoryView from '@/views/water/WaterMemoryView.vue'

const entries = () => ([
  { id: 'mem-1', memoryType: 'user', title: '回复用中文', content: '用户偏好用中文交流。', createdAt: 1000, updatedAt: 1000 },
  { id: 'mem-2', memoryType: 'project', title: '端口约定', content: '前端 5173。', createdAt: 2000, updatedAt: 3000 },
])

describe('WaterMemoryView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.entries.value = entries()
    state.loading.value = false
  })

  it('渲染行：type 徽标 / title / 摘要单行截断（全文不再面板内展开）', async () => {
    const wrapper = mount(WaterMemoryView)
    await flushPromises()
    expect(wrapper.findAll('.memory-row')).toHaveLength(2)
    expect(wrapper.find('.type-badge').text()).toBe('用户偏好')
    expect(wrapper.find('.memory-summary').text()).toContain('用户偏好用中文交流')
    // 点击行不再有展开态全文
    await wrapper.find('.memory-row').trigger('click')
    expect(wrapper.find('.memory-content').exists()).toBe(false)
  })

  it('行点击 → emitViewAction 打开 memory-detail（memoryId/detailId/title）', async () => {
    const wrapper = mount(WaterMemoryView)
    await flushPromises()
    await wrapper.findAll('.memory-row')[1].trigger('click')
    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: '#water-memory/memory-detail',
      action: 'open',
      params: { memoryId: 'mem-2', detailId: 'mem-2', title: '端口约定' },
    })
  })

  it('行内 编辑/删除按钮：编辑开 memory-edit-dialog；按钮点击不触发行点击', async () => {
    const wrapper = mount(WaterMemoryView)
    await flushPromises()
    const row = wrapper.findAll('.memory-row')[0]
    await row.findAll('.row-actions .op-btn')[0].trigger('click')
    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: '#water-memory/memory-edit-dialog',
      action: 'open',
      params: { entry: entries()[0] },
    })
    const detailCalls = emitViewAction.mock.calls.filter(
      (c: any[]) => c[0]?.viewId === '#water-memory/memory-detail')
    expect(detailCalls).toHaveLength(0)
  })

  it('type 过滤 tabs：项目 tab 仅显示 project 条目', async () => {
    const wrapper = mount(WaterMemoryView)
    await flushPromises()
    await wrapper.find('.filter-tab[data-type="project"]').trigger('click')
    expect(wrapper.findAll('.memory-row')).toHaveLength(1)
    expect(wrapper.find('.memory-title').text()).toBe('端口约定')
  })
})
