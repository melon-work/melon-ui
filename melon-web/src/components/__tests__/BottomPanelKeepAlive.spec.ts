// BottomPanel KeepAlive 保活单测：
// 声明 keepAlive: true 的视图（如终端）在"切到其他视图 / 收起面板"时仅失活不卸载，
// 切回时同一实例复用（终端会话、滚动缓冲不丢）；未声明的视图保持 v-if 卸载语义。
// 背景 bug：终端面板切走再切回，原会话消失、每次重开新终端——
// 根因是 BottomPanel 的 v-if 卸载 TerminalView 并 dispose 全部 xterm 实例。

import { describe, it, expect, afterEach } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import BottomPanel from '../BottomPanel.vue'
import { viewRegistry } from '@/views/ViewRegistry'

// 生命周期事件流水（组件名 + 实例序号），断言"同一实例复用 vs 重建"就靠它
const events: string[] = []
let instanceSeq = 0

function makeProbe(name: string) {
  return defineComponent({
    name,
    setup() {
      const token = `${name}#${++instanceSeq}`
      events.push(`mount:${token}`)
      return () => h('div', { class: `probe-${name}` }, token)
    },
  })
}

const KaProbe = makeProbe('ka')
const NormalProbe = makeProbe('normal')

function registerTestViews() {
  viewRegistry.set('ka-test-a', {
    id: 'ka-test-a',
    component: KaProbe,
    title: '保活视图',
    singleton: true,
    closable: true,
    showHeader: false,
    keepAlive: true,
  })
  viewRegistry.set('ka-test-normal', {
    id: 'ka-test-normal',
    component: NormalProbe,
    title: '普通视图',
    singleton: true,
    closable: true,
    showHeader: false,
  })
}

async function mountPanel(leftViewId: string | null) {
  const wrapper = mount(BottomPanel, {
    props: { leftViewId, rightViewId: null, height: 200 },
  })
  await nextTick()
  return wrapper
}

describe('BottomPanel keepAlive 视图保活', () => {
  afterEach(() => {
    viewRegistry.delete('ka-test-a')
    viewRegistry.delete('ka-test-normal')
    events.length = 0
    instanceSeq = 0
  })

  it('keepAlive 视图切到普通视图再切回：不卸载、同一实例复用', async () => {
    registerTestViews()
    const wrapper = await mountPanel('ka-test-a')
    expect(wrapper.find('.probe-ka').text()).toBe('ka#1')

    // 切到普通视图：保活视图应只失活不卸载
    await wrapper.setProps({ leftViewId: 'ka-test-normal' })
    expect(wrapper.find('.probe-normal').exists()).toBe(true)
    expect(wrapper.find('.probe-ka').exists()).toBe(false) // DOM 摘除
    expect(events.filter((e) => e.startsWith('mount:ka'))).toHaveLength(1)

    // 切回：同一实例（无新 mount，序号不变）
    await wrapper.setProps({ leftViewId: 'ka-test-a' })
    expect(wrapper.find('.probe-ka').text()).toBe('ka#1')
    expect(events.filter((e) => e.startsWith('mount:ka'))).toHaveLength(1)

    wrapper.unmount()
  })

  it('keepAlive 视图收起面板（leftViewId=null）再展开：不卸载、同一实例复用', async () => {
    registerTestViews()
    const wrapper = await mountPanel('ka-test-a')

    await wrapper.setProps({ leftViewId: null })
    expect(wrapper.find('.probe-ka').exists()).toBe(false)
    expect(events.filter((e) => e.startsWith('mount:ka'))).toHaveLength(1)

    await wrapper.setProps({ leftViewId: 'ka-test-a' })
    expect(wrapper.find('.probe-ka').text()).toBe('ka#1')
    expect(events.filter((e) => e.startsWith('mount:ka'))).toHaveLength(1)

    wrapper.unmount()
  })

  it('未声明 keepAlive 的视图切走即卸载（原 v-if 语义不变）', async () => {
    registerTestViews()
    const wrapper = await mountPanel('ka-test-normal')
    expect(wrapper.find('.probe-normal').text()).toBe('normal#1')

    await wrapper.setProps({ leftViewId: 'ka-test-a' })
    // normal 切走即卸载（无缓存）
    expect(events.filter((e) => e.startsWith('mount:normal'))).toHaveLength(1)
    expect(wrapper.find('.probe-normal').exists()).toBe(false)

    await wrapper.setProps({ leftViewId: 'ka-test-normal' })
    // 切回后重新挂载：mount 计数 +1，且是新实例（token 变化）
    expect(events.filter((e) => e.startsWith('mount:normal'))).toHaveLength(2)
    expect(wrapper.find('.probe-normal').text()).not.toBe('normal#1')

    wrapper.unmount()
  })
})
