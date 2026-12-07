// PanelContainer 勾选态迁移试点测试（统一勾选态二期）：
// PanelAction.checked 表达式经合并快照求值驱动按钮高亮（视图态上行瞬态键路径），
// 未声明 checked 的行为走 toggleState 遗留路径不受影响
import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import PanelContainer from '@/components/PanelContainer.vue'
import { setContext, _resetContextKeysForTest } from '@/composables/useContextKeys'
import { _resetSettingsContextForTest, mirrorDomainValues } from '@/composables/settings-context'

const ACTIONS = [
  { id: 'show-hidden', icon: '👁', event: 'tree:show-hidden', checked: 'showHiddenFiles' },
  { id: 'legacy', icon: '↻', event: 'tree:refresh', toggleable: true },
]

function mountPanel() {
  return mount(PanelContainer, {
    props: {
      title: '项目',
      // Vue 对缺省 boolean prop 转换为 false：显式传 true 才渲染标题栏
      showHeader: true,
      position: 'left',
      viewId: 'project-panel',
      headerActions: ACTIONS,
    },
    slots: { default: '<div>body</div>' },
  })
}

beforeEach(() => {
  _resetContextKeysForTest()
  _resetSettingsContextForTest()
})

describe('PanelContainer 勾选态（PanelAction.checked 表达式）', () => {
  it('声明 checked 的按钮：随瞬态键实时高亮/熄灭（视图态上行单源）', async () => {
    setContext('showHiddenFiles', false)
    const wrapper = mountPanel()
    const buttons = wrapper.findAll('.panel-action-btn')
    expect(buttons[0].classes()).not.toContain('active')

    setContext('showHiddenFiles', true)
    await wrapper.vm.$nextTick()
    expect(buttons[0].classes()).toContain('active')

    setContext('showHiddenFiles', false)
    await wrapper.vm.$nextTick()
    expect(buttons[0].classes()).not.toContain('active')
    wrapper.unmount()
  })

  it('checked 表达式可引用配置上下文键（合并快照求值）', async () => {
    mirrorDomainValues('layout', { panelLeftDisplayMode: 'floating' })
    const wrapper = mount(PanelContainer, {
      props: {
        title: 'T',
        showHeader: true,
        position: 'right',
        viewId: 'structure',
        headerActions: [{ id: 'mode', icon: '▦', event: 'x:mode', checked: "layout.panelLeftDisplayMode == 'floating'" }],
      },
      slots: { default: '<div>body</div>' },
    })
    expect(wrapper.find('.panel-action-btn').classes()).toContain('active')
    wrapper.unmount()
  })

  it('未声明 checked 的 toggleable 按钮走 toggleState 遗留路径：点击本地翻转', async () => {
    const wrapper = mountPanel()
    const legacy = wrapper.findAll('.panel-action-btn')[1]
    expect(legacy.classes()).not.toContain('active')

    await legacy.trigger('click')
    expect(legacy.classes()).toContain('active')
    wrapper.unmount()
  })
})
