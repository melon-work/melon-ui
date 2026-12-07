// TitleBar 勾选态（✓）渲染组件测试：声明 checked 的菜单项按合并快照实时求值显示 ✓
// 验证链路：title-bar.json checked 表达式 → contextKeysState ∪ configContextState → evalWhen → 渲染
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('@/api/index', () => ({ api: { minimize: vi.fn(), maximize: vi.fn(), close: vi.fn() } }))

// useTitleBarAreas 返回三个 shallowRef（真实形态），mock 为空 ref 避免挂载真实区域组件
vi.mock('@/composables/useTitleBarRegistry', async () => {
  const { shallowRef } = await import('vue')
  return {
    useTitleBarAreas: () => ({
      left: shallowRef([]),
      center: shallowRef([]),
      right: shallowRef([]),
    }),
  }
})

// title-bar.json 换为无 areas 的最小副本（视图菜单含 checked 声明项）：
// areas 的异步组件（search-box 等）在并行全量下加载慢于 unmount/env 卸载，
// 其模块链会撞 useLanguageRegistry 的 DEV window 钩子产生 unhandled rejection
vi.mock('@/config/title-bar.json', () => ({
  default: {
    logo: { icon: '🍈', text: 'Melon' },
    menus: [
      {
        id: 'view',
        label: '视图',
        items: [
          { label: '命令面板', action: 'cmd:open-command-palette' },
          { separator: true },
          { label: '左面板悬浮显示', action: 'cmd:panel.left-mode-toggle', checked: "layout.panelLeftDisplayMode == 'floating'" },
          { label: '右面板悬浮显示', action: 'cmd:panel.right-mode-toggle', checked: "layout.panelRightDisplayMode == 'floating'" },
          { label: '底部面板悬浮显示', action: 'cmd:panel.bottom-mode-toggle', checked: "layout.panelBottomDisplayMode == 'floating'" },
          { separator: true },
          { label: '全屏', action: 'cmd:toggle-fullscreen', checked: 'isFullscreen' },
        ],
      },
    ],
    toolbar: [],
    areas: { left: [], center: [], right: [] },
  },
}))

import TitleBar from '@/components/TitleBar.vue'
import { setContext, _resetContextKeysForTest } from '@/composables/useContextKeys'
import { mirrorDomainValues, _resetSettingsContextForTest } from '@/composables/settings-context'

/** 展开菜单并 hover 到"视图"组，返回子菜单 popup 内的条目元素列表 */
async function openViewMenuItems(wrapper: ReturnType<typeof mount>) {
  await wrapper.find('.menu-toggle').trigger('click')
  const groups = wrapper.findAll('.menu-group')
  const viewGroup = groups.find((g) => g.text() === '视图')!
  await viewGroup.trigger('mouseenter')
  return wrapper.findAll('.submenu-item')
}

beforeEach(() => {
  _resetContextKeysForTest()
  _resetSettingsContextForTest()
})

describe('TitleBar 勾选态渲染（computed 实时）', () => {
  it('面板模式悬浮时：勾选项槽内显示 ✓，声明 checked 未勾选项恒占位留空', async () => {
    mirrorDomainValues('layout', {
      panelLeftDisplayMode: 'floating',
      panelRightDisplayMode: 'embedded',
      panelBottomDisplayMode: 'floating',
    })
    const wrapper = mount(TitleBar)
    const items = await openViewMenuItems(wrapper)

    const byLabel = (label: string) => items.find((el) => el.text().includes(label))!
    // 勾选项：占位槽内显示 ✓，label 带 flex 类（✓ 紧贴 label 布局的锚点）
    const left = byLabel('左面板悬浮显示')
    expect(left.find('.submenu-check').text()).toBe('✓')
    expect(left.find('.submenu-label').exists()).toBe(true)
    expect(byLabel('底部面板悬浮显示').find('.submenu-check').text()).toBe('✓')
    // 声明 checked 但未勾选：槽恒渲染但留空（勾选/未勾选项 label 起始位置对齐）
    const right = byLabel('右面板悬浮显示').find('.submenu-check')
    expect(right.exists()).toBe(true)
    expect(right.text()).toBe('')
    // 未声明 checked 的条目不渲染 ✓ 槽
    expect(byLabel('命令面板').find('.submenu-check').exists()).toBe(false)
    wrapper.unmount()
  })

  it('全屏项随 isFullscreen 瞬态键实时变化（子菜单打开期间状态变更反映）', async () => {
    setContext('isFullscreen', false)
    const wrapper = mount(TitleBar)
    const items = await openViewMenuItems(wrapper)
    const full = items.find((el) => el.text().includes('全屏'))!
    // 未勾选：占位槽存在但为空
    expect(full.find('.submenu-check').exists()).toBe(true)
    expect(full.find('.submenu-check').text()).toBe('')

    // computed 实时语义：菜单保持打开，后台状态变化即时反映（与打开定格的右键菜单相异）
    setContext('isFullscreen', true)
    await wrapper.vm.$nextTick()
    const fullAfter = wrapper.findAll('.submenu-item').find((el) => el.text().includes('全屏'))!
    expect(fullAfter.find('.submenu-check').text()).toBe('✓')
    wrapper.unmount()
  })
})
