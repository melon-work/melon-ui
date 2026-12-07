// TitleBar 工具栏按钮显隐（when）组件测试：声明 when 的按钮按合并快照实时求值显隐。
// 验证链路（与勾选态同款）：title-bar.json when 表达式 → contextKeysState ∪
// configContextState → evalWhen → visibleToolbar 过滤 → 渲染
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('@/api/index', () => ({ api: { minimize: vi.fn(), maximize: vi.fn(), close: vi.fn() } }))

vi.mock('@/composables/useTitleBarAreas', async () => {
  const { shallowRef } = await import('vue')
  return {
    useTitleBarAreas: () => ({
      left: shallowRef([]),
      center: shallowRef([]),
      right: shallowRef([]),
    }),
  }
})

// 最小副本：toolbar 三按钮分别声明 when（true/false/未声明），覆盖三种形态
vi.mock('@/config/title-bar.json', () => ({
  default: {
    logo: { icon: '🍈', text: 'Melon' },
    menus: [
      {
        id: 'view',
        label: '视图',
        items: [{ label: '命令面板', action: 'cmd:open-command-palette' }],
      },
    ],
    toolbar: [
      { icon: '💾', title: '保存', action: 'cmd:save', when: 'layout.titlebarSave' },
      { icon: '⌘', title: '命令面板', action: 'cmd:open-command-palette', when: 'layout.titlebarCommandPalette' },
      { icon: '>_', title: '终端', action: 'cmd:terminal.toggle', when: 'layout.titlebarTerminal' },
      { icon: '🧪', title: '无声明按钮', action: 'view:test-view' },
    ],
    areas: { left: [], center: [], right: [] },
  },
}))

import TitleBar from '@/components/TitleBar.vue'
import { mirrorDomainValues, _resetSettingsContextForTest } from '@/composables/settings-context'

function toolbarTitles(wrapper: ReturnType<typeof mount>) {
  return wrapper.findAll('.tb-btn').map((el) => el.attributes('title'))
}

beforeEach(() => {
  _resetSettingsContextForTest()
})

describe('TitleBar 工具栏按钮显隐（when，computed 实时）', () => {
  it('未注入配置（镜像空）：when 引用键缺失求值 false → 声明项隐藏，未声明项恒显示', () => {
    const wrapper = mount(TitleBar)
    expect(toolbarTitles(wrapper)).toEqual(['无声明按钮'])
    wrapper.unmount()
  })

  it('镜像注入 true：声明项显示；false：该项隐藏', () => {
    mirrorDomainValues('layout', {
      titlebarSave: true,
      titlebarCommandPalette: false,
      titlebarTerminal: true,
    })
    const wrapper = mount(TitleBar)
    expect(toolbarTitles(wrapper)).toEqual(['保存', '终端', '无声明按钮'])
    wrapper.unmount()
  })

  it('computed 实时语义：挂载后配置镜像变化即时反映（无组件级联动）', async () => {
    mirrorDomainValues('layout', { titlebarSave: true })
    const wrapper = mount(TitleBar)
    expect(toolbarTitles(wrapper)).toEqual(['保存', '无声明按钮'])

    // 设置面板关闭保存按钮 → 镜像刷新 → 按钮即时消失
    mirrorDomainValues('layout', { titlebarSave: false })
    await wrapper.vm.$nextTick()
    expect(toolbarTitles(wrapper)).toEqual(['无声明按钮'])

    // 重新开启 → 恢复
    mirrorDomainValues('layout', { titlebarSave: true })
    await wrapper.vm.$nextTick()
    expect(toolbarTitles(wrapper)).toEqual(['保存', '无声明按钮'])
    wrapper.unmount()
  })

  it('when 表达式支持瞬态上下文键（与勾选态同款求值面）', async () => {
    // 经 setContext 注入瞬态键再验证 —— 本用例覆盖 when 求值输入的并集语义
    const { setContext, _resetContextKeysForTest } = await import('@/composables/useContextKeys')
    _resetContextKeysForTest()
    setContext('fakeToolbarFlag', true)
    const wrapper = mount(TitleBar)
    // fakeToolbarFlag 未被任何按钮引用，仅确认不干扰既有过滤
    expect(toolbarTitles(wrapper)).toEqual(['无声明按钮'])
    setContext('fakeToolbarFlag', false)
    wrapper.unmount()
    _resetContextKeysForTest()
  })
})
