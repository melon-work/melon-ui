import { describe, it, expect, beforeAll } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import DialogManager from '../DialogManager.vue'
import { viewRegistry } from '@/views/ViewRegistry'

const Dummy = defineComponent({ setup: () => () => h('div', 'dummy') })

beforeAll(() => {
  viewRegistry.set('test-plain-dialog', {
    id: 'test-plain-dialog',
    component: Dummy,
    title: '测试 Dialog',
    singleton: true,
    closable: true,
    defaultTarget: 'dialog',
  })
  viewRegistry.set('test-sized-dialog', {
    id: 'test-sized-dialog',
    component: Dummy,
    title: '定宽 Dialog',
    singleton: true,
    closable: true,
    defaultTarget: 'dialog',
    dialog: { width: '640px', height: '70vh' },
  })
  viewRegistry.set('test-sticky-dialog', {
    id: 'test-sticky-dialog',
    component: Dummy,
    title: '防误关 Dialog',
    singleton: true,
    closable: true,
    defaultTarget: 'dialog',
    dialog: { closeOnOverlay: false },
  })
})

function mountManager(viewId: string) {
  return mount(DialogManager, {
    props: { dialogs: [{ id: `${viewId}-1`, viewId }] },
    global: { stubs: { Teleport: true } },
  })
}

describe('DialogManager（裸壳化）', () => {
  it('view dialog 不渲染 footer 按钮', async () => {
    const wrapper = mountManager('test-plain-dialog')
    await flushPromises()
    expect(wrapper.find('.dialog-box').exists()).toBe(true)
    expect(wrapper.find('.dialog-footer').exists()).toBe(false)
    expect(wrapper.find('.dialog-btn').exists()).toBe(false)
  })

  it('宽高来自 views.json dialog 声明', async () => {
    const wrapper = mountManager('test-sized-dialog')
    await flushPromises()
    const style = wrapper.find('.dialog-box').attributes('style') || ''
    expect(style).toContain('width: 640px')
    expect(style).toContain('height: 70vh')
  })

  it('点关闭按钮 emit close', async () => {
    const wrapper = mountManager('test-plain-dialog')
    await flushPromises()
    await wrapper.find('.dialog-close').trigger('click')
    expect(wrapper.emitted('close')).toEqual([['test-plain-dialog-1']])
  })

  it('未声明 closeOnOverlay：点遮罩默认关闭（现状行为不变）', async () => {
    const wrapper = mountManager('test-plain-dialog')
    await flushPromises()
    await wrapper.find('.dialog-overlay').trigger('click')
    expect(wrapper.emitted('close')).toEqual([['test-plain-dialog-1']])
  })

  it('dialog.closeOnOverlay=false：点遮罩不关闭，✕ 仍可关', async () => {
    const wrapper = mountManager('test-sticky-dialog')
    await flushPromises()
    await wrapper.find('.dialog-overlay').trigger('click')
    expect(wrapper.emitted('close')).toBeUndefined()
    await wrapper.find('.dialog-close').trigger('click')
    expect(wrapper.emitted('close')).toEqual([['test-sticky-dialog-1']])
  })
})
