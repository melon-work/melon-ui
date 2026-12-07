// MemoryEditDialog 组件测试：长正文完整提交、非空校验、同标题覆写通知。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const { emitViewAction, pushNotification, memoryMocks } = vi.hoisted(() => ({
  emitViewAction: vi.fn(),
  pushNotification: vi.fn(),
  memoryMocks: {
    save: vi.fn(),
    update: vi.fn(),
  },
}))

vi.mock('@/composables/useEventBus', () => ({ emitViewAction }))
vi.mock('@/composables/useWaterMemory', () => ({
  useWaterMemory: () => memoryMocks,
}))
vi.mock('@/composables/useNotifications', () => ({ pushNotification }))

import MemoryEditDialog from '@/views/water/MemoryEditDialog.vue'
import type { MemoryEntry } from '@/api/water'

// 25 行、949 字，覆盖原 500 字上限并包含大量换行。
const longContent = Array.from(
  { length: 25 },
  (_, i) => `第${String(i + 1).padStart(2, '0')}行：${'记忆内容'.repeat(8)}`,
).join('\n')

const editEntry: MemoryEntry = {
  id: 'mem-long',
  memoryType: 'project',
  title: '原长正文',
  content: longContent,
  createdAt: 1760000000,
  updatedAt: 1760003600,
}

function mountDialog(params?: { entry?: MemoryEntry }) {
  return mount(MemoryEditDialog, { props: { params } })
}

describe('MemoryEditDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    memoryMocks.save.mockResolvedValue(false)
    memoryMocks.update.mockResolvedValue(undefined)
  })

  it('新建：800-1200 字多行正文逐字传给 save，且不再显示上限', async () => {
    expect(longContent.length).toBeGreaterThanOrEqual(800)
    expect(longContent.length).toBeLessThanOrEqual(1200)

    const wrapper = mountDialog()
    await wrapper.find('[data-testid="memory-type-select"]').setValue('project')
    await wrapper.find('[data-testid="memory-title-input"]').setValue('长正文')
    await wrapper.find('[data-testid="memory-content-input"]').setValue(longContent)

    expect(wrapper.find('.field-hint').text()).toBe(`${longContent.length} 字（内部换行保留，首尾空白自动去除）`)
    expect(wrapper.find('.field-hint').text()).not.toContain('超限')

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(memoryMocks.save).toHaveBeenCalledTimes(1)
    expect(memoryMocks.save).toHaveBeenCalledWith({
      type: 'project',
      title: '长正文',
      content: longContent,
    })
    expect(memoryMocks.save.mock.calls[0][0].content).toBe(longContent)
    expect(memoryMocks.update).not.toHaveBeenCalled()
  })

  it('编辑：长正文调用 update，标题和完整内容不截断', async () => {
    const updatedContent = `${longContent}\n最后一行也完整保留。`
    const wrapper = mountDialog({ entry: editEntry })
    await wrapper.find('[data-testid="memory-title-input"]').setValue('更新后的长正文')
    await wrapper.find('[data-testid="memory-content-input"]').setValue(updatedContent)
    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(memoryMocks.update).toHaveBeenCalledTimes(1)
    expect(memoryMocks.update).toHaveBeenCalledWith('mem-long', {
      title: '更新后的长正文',
      content: updatedContent,
    })
    expect(memoryMocks.update.mock.calls[0][1].content).toBe(updatedContent)
    expect(memoryMocks.save).not.toHaveBeenCalled()
  })

  it('空正文：保留非空校验，不调用 save 或 update', async () => {
    const wrapper = mountDialog()
    await wrapper.find('[data-testid="memory-title-input"]').setValue('空正文')
    await wrapper.find('[data-testid="memory-content-input"]').setValue(' \n\t ')
    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(wrapper.find('.field-error').text()).toBe('内容不能为空')
    expect(memoryMocks.save).not.toHaveBeenCalled()
    expect(memoryMocks.update).not.toHaveBeenCalled()
    expect(emitViewAction).not.toHaveBeenCalled()
  })

  it('同标题覆写：save 返回 true 时保留覆写成功通知', async () => {
    memoryMocks.save.mockResolvedValue(true)
    const wrapper = mountDialog()
    await wrapper.find('[data-testid="memory-title-input"]').setValue('同标题')
    await wrapper.find('[data-testid="memory-content-input"]').setValue('覆写后的内容')
    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(pushNotification).toHaveBeenCalledWith('success', '已覆写同标题记忆', { source: 'water' })
    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: '#water-memory/memory-edit-dialog',
      action: 'close',
    })
  })
})
