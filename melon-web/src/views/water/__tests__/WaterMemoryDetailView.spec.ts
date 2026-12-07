// WaterMemoryDetailView 单测（main 区记忆详情页，#water-memory/memory-detail）
// 覆盖：
// 1. 元信息（id/分类/创建与更新时间）+ content 全文 pre
// 2. 编辑开既有 memory-edit-dialog（params.entry 预填）
// 3. 删除确认流（confirm 才 memory/delete——经 composable remove）
// 4. 空态：条目不存在 / 未指定 memoryId
// 5. data 原地切换条目（MainView 单挂载点多 tab）：computed 响应
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const { emitViewAction, spies, state } = vi.hoisted(() => ({
  emitViewAction: vi.fn(),
  spies: { remove: vi.fn() },
  state: {} as Record<string, any>,
}))

vi.mock('@/composables/useEventBus', () => ({ emitViewAction }))
vi.mock('@/composables/useWaterMemory', async () => {
  const { ref } = await import('vue')
  state.entries = ref([] as any[])
  state.loading = ref(false)
  state.rootPath = ref('D:/mock')
  return {
    useWaterMemory: () => ({
      entries: state.entries, loading: state.loading, rootPath: state.rootPath,
      remove: spies.remove,
    }),
  }
})
vi.mock('@/composables/useNotifications', () => ({ pushNotification: vi.fn() }))

import WaterMemoryDetailView from '@/views/water/WaterMemoryDetailView.vue'

const entries = () => ([
  { id: 'mem-1', memoryType: 'project', title: '端口约定', content: '前端 5173。\n后端 WS 9001。', createdAt: 1760000000, updatedAt: 1760003600 },
  { id: 'mem-2', memoryType: 'user', title: '回复用中文', content: '用户偏好用中文。', createdAt: 1760000000, updatedAt: 1760000000 },
])

function mountDetail(memoryId?: string) {
  return mount(WaterMemoryDetailView, { props: { data: memoryId ? { memoryId } : {} } })
}

describe('WaterMemoryDetailView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.entries.value = entries()
    state.loading.value = false
  })

  it('渲染元信息 + content 全文 pre（保留换行）', async () => {
    const w = mountDetail('mem-1')
    await flushPromises()
    expect(w.find('.detail-name').text()).toBe('端口约定')
    expect(w.find('.type-badge').text()).toBe('项目')
    const meta = w.find('.info-grid')
    expect(meta.text()).toContain('mem-1')
    // updatedAt > createdAt → 标注编辑过
    expect(meta.text()).toContain('（编辑过）')
    const pre = w.find('pre.memory-content')
    expect(pre.exists()).toBe(true)
    expect(pre.text()).toContain('前端 5173。')
    expect(pre.text()).toContain('后端 WS 9001。')
  })

  it('编辑 → emitViewAction 打开 memory-edit-dialog（params.entry 预填）', async () => {
    const w = mountDetail('mem-1')
    await flushPromises()
    await w.find('.detail-actions .op-btn').trigger('click')
    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: '#water-memory/memory-edit-dialog',
      action: 'open',
      params: { entry: entries()[0] },
    })
  })

  it('删除确认流：confirm 才 remove(id)', async () => {
    spies.remove.mockResolvedValue(undefined)
    const w = mountDetail('mem-1')
    await flushPromises()
    await w.find('.detail-actions .op-btn.danger').trigger('click')
    expect(spies.remove).not.toHaveBeenCalled()
    await w.findComponent({ name: 'ModalDialog' }).vm.$emit('confirm')
    await flushPromises()
    expect(spies.remove).toHaveBeenCalledWith('mem-1')
  })

  it('data 原地切换条目（MainView 单挂载点）：computed 响应不快照', async () => {
    const w = mountDetail('mem-1')
    await flushPromises()
    expect(w.find('.detail-name').text()).toBe('端口约定')
    await w.setProps({ data: { memoryId: 'mem-2' } })
    await flushPromises()
    expect(w.find('.detail-name').text()).toBe('回复用中文')
  })

  it('空态：条目不存在 / 未指定 memoryId', async () => {
    const w = mountDetail('mem-gone')
    await flushPromises()
    expect(w.find('.detail-empty').exists()).toBe(true)
    expect(w.find('.detail-empty').text()).toContain('已删除或不存在')
    const w2 = mountDetail(undefined)
    await flushPromises()
    expect(w2.find('.detail-empty').exists()).toBe(true)
  })
})
