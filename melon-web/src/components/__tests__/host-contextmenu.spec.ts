// 宿主面接线测试（phase15 15C）：tab 条 / panel 头部 / iconbar / statusbar
//
// 设计依据：未公开的设计文档 §2/§3 —— 各宿主右键出菜单且 when 生效
// （tab 单/多差异）；空菜单 location（activitybar/statusbar）抑制不弹。

import { describe, it, expect, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, nextTick, h } from 'vue'

import MainArea from '@/components/MainArea.vue'
import PanelContainer from '@/components/PanelContainer.vue'
import StatusBar from '@/components/StatusBar.vue'
import ContextMenuHost from '@/components/ContextMenuHost.vue'
import { openMenu, closeMenu, menuState } from '@/composables/useContextMenuService'
import { setContext, _resetContextKeysForTest } from '@/composables/useContextKeys'
import { _resetContextMenuRegistryForTest } from '@/composables/useContextMenuRegistry'
import type { MainTab } from '@/types/config'

const tabs: MainTab[] = [
  { id: 'welcome-page', viewId: 'welcome-page', title: '欢迎' },
  { id: 'editor:/a.rs', viewId: 'editor', title: 'a.rs' },
]

/** 宿主 + ContextMenuHost 同挂（生产 Host 挂 App.vue 全局单例） */
function mountWithHost(HostComponent: any, props?: Record<string, unknown>) {
  const Wrapper = defineComponent({
    render() {
      return h('div', [h(HostComponent, props), h(ContextMenuHost)])
    },
  })
  const w = mount(Wrapper, { attachTo: document.body })
  mounted.push(w)
  return w
}

function menuLabels(): string[] {
  return Array.from(document.querySelectorAll('.ctx-item .ctx-item-label')).map(
    (el) => el.textContent ?? '',
  )
}

const mounted: ReturnType<typeof mount>[] = []

afterEach(() => {
  closeMenu()
  while (mounted.length) mounted.pop()?.unmount()
})

describe('MainArea tab 条（editor/tab/context）', () => {
  function mountArea() {
    return mountWithHost(MainArea, { tabs, activeTabId: 'welcome-page' })
  }

  it('右键 tab → 菜单打开，args 契约 {tabId, viewId, params}', async () => {
    const wrapper = mountArea()
    const tab = wrapper.findAll('.tab')[1]
    await tab.trigger('contextmenu')
    await nextTick()
    expect(menuLabels()).toEqual(['关闭标签页', '复制标签页文件路径'])
    expect(menuState.value?.args).toEqual({
      tabId: 'editor:/a.rs',
      viewId: 'editor',
      params: undefined,
    })
  })

  it('when 生效：tabCount=3 出现关闭其他/右侧；tabCount=1 隐藏', async () => {
    const wrapper = mountArea()
    setContext('tabCount', 3)
    await wrapper.findAll('.tab')[0].trigger('contextmenu')
    await nextTick()
    expect(menuLabels()).toEqual([
      '关闭标签页', '关闭其他标签页', '关闭右侧标签页', '复制标签页文件路径',
    ])

    closeMenu()
    setContext('tabCount', 1)
    await wrapper.findAll('.tab')[0].trigger('contextmenu')
    await nextTick()
    expect(menuLabels()).toEqual(['关闭标签页', '复制标签页文件路径'])
  })

  it('右键不触发激活（右键不改选中态）', async () => {
    const wrapper = mountArea()
    await wrapper.findAll('.tab')[1].trigger('contextmenu')
    const emitted = wrapper.emitted('activateTab')
    expect(emitted).toBeUndefined()
  })
})

describe('PanelContainer 头部（panel/header/context）', () => {
  it('右键头部 → 菜单（关闭面板），args 契约 {viewId, position}', async () => {
    // showHeader 为 boolean prop（缺省即 false），显式传 true（生产经 ViewRegistry 默认 true）
    const wrapper = mountWithHost(PanelContainer, {
      title: '项目',
      showHeader: true,
      position: 'left',
      viewId: 'project-panel',
    })
    await wrapper.find('.panel-header').trigger('contextmenu')
    await nextTick()

    expect(menuLabels()).toEqual(['关闭面板'])
    expect(menuState.value?.args).toEqual({ viewId: 'project-panel', position: 'left' })
  })

  it('底部面板 position 透传（bottomLeft）', async () => {
    const wrapper = mountWithHost(PanelContainer, {
      title: '终端',
      showHeader: true,
      position: 'bottomLeft',
      viewId: 'terminal',
    })
    await wrapper.find('.panel-header').trigger('contextmenu')
    expect(menuState.value?.args).toEqual({ viewId: 'terminal', position: 'bottomLeft' })
  })
})

describe('StatusBar 项（statusbar/item/context，v1 空菜单抑制）', () => {
  it('右键项：空菜单抑制（menuState 保持 null，原生菜单已由 .prevent 抑制）', async () => {
    const wrapper = mountWithHost(StatusBar)
    // statusbar 条目为动态组件（视图解析后渲染）；至少容器存在
    expect(wrapper.find('.statusbar').exists()).toBe(true)

    // 直接对 location 断言抑制语义（组件解析依赖 viewRegistry 全量组件，此处不重复挂载）
    openMenu({ x: 10, y: 10, locationId: 'statusbar/item/context', args: { id: 'git-branch' } })
    expect(menuState.value).toBeNull()
    expect(document.querySelector('.ctx-host-menu')).toBeNull()
  })
})

describe('IconBar 图标（activitybar/*/item/context，v1 空菜单抑制）', () => {
  it('空菜单抑制：两个 activitybar location 均不弹', () => {
    openMenu({ x: 10, y: 10, locationId: 'activitybar/left/item/context', args: { itemKey: 'k', side: 'left' } })
    expect(menuState.value).toBeNull()
    openMenu({ x: 10, y: 10, locationId: 'activitybar/right/item/context', args: { itemKey: 'k', side: 'right' } })
    expect(menuState.value).toBeNull()
  })
})
