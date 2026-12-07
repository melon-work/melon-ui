// WujiePluginView 桥改造单测（未公开的设计文档 §3.4/§3.6 批 3）
//
// 覆盖：
//  - instanceName 覆盖实例名 / 缺省回退 plugin-<pluginId>（面板语义零变化）
//  - surface/domainId 透传进 wujie props（hosted 页经 window.$wujie.props 可读）
//  - alive=false 卸载 → 显式 destroyApp(实例名)；alive=true 不销毁（面板保活现状）
//  - bus.$offAll(handleEmit) 补 wujie-vue3 Vue2 beforeDestroy 不执行的清理
//    （经模板 ref 取 options API 组件实例的 handleEmit——本测试同时验证可达性）
//  - 桥 onNotification 通道订阅按实例记录、销毁路径统一退订；保活路径不退订
//    （面板关闭后订阅继续生效是既有行为）
vi.mock('wujie', () => ({
  bus: {
    $onAll: vi.fn(),
    $offAll: vi.fn(),
    $emit: vi.fn(),
  },
  destroyApp: vi.fn(),
}))

// 仿真 wujie-vue3：options API 组件（与真组件同构——methods.handleEmit 挂在实例上、
// mounted 里 bus.$onAll(this.handleEmit) 注册转发器），供 ref 可达性与 $offAll 断言
vi.mock('wujie-vue3', async () => {
  const { defineComponent } = await import('vue')
  const { bus } = await import('wujie')
  return {
    default: defineComponent({
      name: 'WujieVue',
      props: {
        name: { type: String, default: '' },
        url: { type: String, default: '' },
        sync: { type: Boolean, default: undefined },
        alive: { type: Boolean, default: undefined },
        props: { type: Object, default: undefined },
        fetch: { type: Function, default: undefined },
      },
      emits: ['message'],
      mounted() {
        bus.$onAll(this.handleEmit)
      },
      methods: {
        handleEmit(...args: unknown[]) {
          ;(this.$emit as (ev: string, ...rest: unknown[]) => void)(
            args[0] as string,
            ...args.slice(1),
          )
        },
      },
      template: '<div class="wujie-fake" />',
    }),
  }
})

// 可控假 rpcClient：onNotification 注册表（method -> handler 列表），供桥退订断言
const h = vi.hoisted(() => ({
  notifHandlers: new Map<string, Array<(params: any) => void>>(),
}))

vi.mock('@/api/client', () => ({
  rpcClient: {
    call: vi.fn(async () => ({})),
    onNotification: vi.fn((method: string, handler: (params: any) => void) => {
      const list = h.notifHandlers.get(method) ?? []
      list.push(handler)
      h.notifHandlers.set(method, list)
      return () => {
        const arr = h.notifHandlers.get(method) ?? []
        const idx = arr.indexOf(handler)
        if (idx >= 0) arr.splice(idx, 1)
      }
    }),
  },
}))

vi.mock('@/composables/useConfirmDialog', () => ({
  confirmDialog: vi.fn(async () => true),
  promptDialog: vi.fn(async () => null),
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: vi.fn(),
}))

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { bus, destroyApp } from 'wujie'
import WujiePluginView from '../WujiePluginView.vue'

/** 取挂载的仿真 WujieVue 组件包装 */
function getWujieVue(wrapper: ReturnType<typeof mount>) {
  const fake = wrapper.findComponent({ name: 'WujieVue' })
  expect(fake.exists()).toBe(true)
  return fake
}

describe('WujiePluginView：实例名与桥 props（未公开的设计文档 §3.4）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.notifHandlers.clear()
  })

  it('instanceName 优先作 wujie 实例名', () => {
    const wrapper = mount(WujiePluginView, {
      props: {
        pluginId: '#plugin-cloud-tunnel',
        url: 'http://host/plugins/cloud-tunnel/index.html',
        instanceName: 'settings:7:#plugin-cloud-tunnel/tunnel-page',
      },
    })
    expect(getWujieVue(wrapper).props('name')).toBe('settings:7:#plugin-cloud-tunnel/tunnel-page')
    wrapper.unmount()
  })

  it('缺省 instanceName 回退 plugin-<pluginId>（面板语义不变）', () => {
    const wrapper = mount(WujiePluginView, {
      props: { pluginId: '#plugin-cloud-tunnel', url: 'http://host/x/index.html' },
    })
    expect(getWujieVue(wrapper).props('name')).toBe('plugin-#plugin-cloud-tunnel')
    wrapper.unmount()
  })

  it('surface/domainId 透传进 wujie props；未传时为 undefined（面板挂载无此上下文）', () => {
    const withCtx = mount(WujiePluginView, {
      props: {
        pluginId: '#plugin-cloud-tunnel',
        url: 'http://host/x/index.html',
        surface: 'settings',
        domainId: '#plugin-cloud-tunnel/tunnel-page',
      },
    })
    const wujieProps = getWujieVue(withCtx).props('props') as Record<string, unknown>
    expect(wujieProps.surface).toBe('settings')
    expect(wujieProps.domainId).toBe('#plugin-cloud-tunnel/tunnel-page')
    expect(wujieProps.pluginId).toBe('#plugin-cloud-tunnel')
    // 桥函数仍在（透传不破坏既有桥面）
    expect(typeof wujieProps.callRpc).toBe('function')
    expect(typeof wujieProps.onNotification).toBe('function')
    withCtx.unmount()

    const panel = mount(WujiePluginView, {
      props: { pluginId: '#plugin-cloud-tunnel', url: 'http://host/x/index.html' },
    })
    const panelProps = getWujieVue(panel).props('props') as Record<string, unknown>
    expect(panelProps.surface).toBeUndefined()
    expect(panelProps.domainId).toBeUndefined()
    panel.unmount()
  })
})

describe('WujiePluginView：卸载清理（未公开的设计文档 §3.6）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.notifHandlers.clear()
  })

  it('alive=false 卸载：显式 destroyApp(实例名) + bus.$offAll(handleEmit)', () => {
    const wrapper = mount(WujiePluginView, {
      props: {
        pluginId: '#plugin-cloud-tunnel',
        url: 'http://host/x/index.html',
        instanceName: 'settings:1:#plugin-cloud-tunnel/tunnel-page',
        alive: false,
      },
    })
    const fake = getWujieVue(wrapper)
    // 挂载即注册 bus 转发器（真组件行为）
    expect(bus.$onAll).toHaveBeenCalledTimes(1)

    const handleEmit = (fake.vm as unknown as { handleEmit: (...args: unknown[]) => void })
      .handleEmit
    expect(typeof handleEmit).toBe('function')

    wrapper.unmount()

    // ① 非保活：显式销毁沙箱，销毁名 = 实际实例名（instanceName 优先）
    expect(destroyApp).toHaveBeenCalledTimes(1)
    expect(destroyApp).toHaveBeenCalledWith('settings:1:#plugin-cloud-tunnel/tunnel-page')
    // ② bus 转发器退订：$offAll 收到的正是 mounted 时 $onAll 注册的那个 handleEmit（ref 可达性成立）
    expect(bus.$offAll).toHaveBeenCalledTimes(1)
    expect(bus.$offAll).toHaveBeenCalledWith(handleEmit)
    expect(bus.$onAll).toHaveBeenCalledWith(handleEmit)
  })

  it('alive=true 卸载：不 destroyApp（面板保活现状），bus.$offAll 补清理仍执行', () => {
    const wrapper = mount(WujiePluginView, {
      props: { pluginId: '#plugin-x', url: 'http://host/x/index.html', alive: true },
    })
    wrapper.unmount()

    expect(destroyApp).not.toHaveBeenCalled()
    // 组件级清理与保活无关（补的是 Vue2 beforeDestroy 本该执行的钩子，无行为影响）
    expect(bus.$offAll).toHaveBeenCalledTimes(1)
  })

  it('桥 onNotification 订阅：alive=false 销毁路径统一退订；alive=true 不退订（面板既有行为）', () => {
    // 非保活：子应用经桥注册的宿主侧订阅，随实例销毁统一退订
    const w1 = mount(WujiePluginView, {
      props: { pluginId: '#plugin-x', url: 'http://host/x/index.html', alive: false },
    })
    const props1 = getWujieVue(w1).props('props') as {
      onNotification: (m: string, h: (p: any) => void) => () => void
    }
    const off = props1.onNotification('tunnel/status', () => {})
    expect(h.notifHandlers.get('tunnel/status')?.length).toBe(1)
    // 子应用主动退订（回传句柄）也移除且不重复
    off()
    expect(h.notifHandlers.get('tunnel/status')?.length).toBe(0)
    const off2 = props1.onNotification('tunnel/status', () => {})
    off2() // 再次主动退订幂等
    expect(h.notifHandlers.get('tunnel/status')?.length).toBe(0)
    props1.onNotification('tunnel/status', () => {})
    expect(h.notifHandlers.get('tunnel/status')?.length).toBe(1)
    w1.unmount() // 未主动退订的：卸载统一退订
    expect(h.notifHandlers.get('tunnel/status')?.length ?? 0).toBe(0)
    expect(destroyApp).toHaveBeenCalledTimes(1)

    // 保活：卸载后订阅保留（alive 实例仍在后台运行，订阅继续生效是面板既有语义）
    const w2 = mount(WujiePluginView, {
      props: { pluginId: '#plugin-y', url: 'http://host/y/index.html', alive: true },
    })
    const props2 = getWujieVue(w2).props('props') as {
      onNotification: (m: string, h: (p: any) => void) => () => void
    }
    props2.onNotification('tunnel/status', () => {})
    expect(h.notifHandlers.get('tunnel/status')?.length).toBe(1)
    w2.unmount()
    expect(h.notifHandlers.get('tunnel/status')?.length).toBe(1)
    expect(destroyApp).toHaveBeenCalledTimes(1) // 仍只有 w1 的一次
  })
})
