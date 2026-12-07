// ViewErrorBoundary：视图级错误边界单测。
// 场景对应真实事故：某视图渲染抛错（如 state 被污染）不得拖垮宿主 App——
// 边界先自动重挂载一次（瞬时错误自愈），再次失败则占位隔离 + 手动重试。
// 另锁定：后端重启窗口的瞬态失败（面板 chunk 首载失败）粘性后，连接恢复
// （authState.isReady false→true）自动重挂载自愈；健康面板不受边沿影响。

import { describe, it, expect, vi } from 'vitest'
import { defineComponent, h, ref, nextTick, vShow, withDirectives } from 'vue'
import { mount } from '@vue/test-utils'
import ViewErrorBoundary from '../ViewErrorBoundary.vue'
import { createAsyncViewComponent } from '@/views/AsyncViewComponent'

// mock client：boundary 仅依赖 authState.isReady 边沿；受控 reactive 避免拉起真实 WS 客户端模块
vi.mock('@/api/client', async () => {
  const { reactive } = await import('vue')
  return { authState: reactive({ isConnected: false, isReady: false }) }
})
import { authState } from '@/api/client'

/** 可控抛错组件：shouldThrow=true 时 render 必抛 */
function makeBomb(shouldThrow: { value: boolean }) {
  return defineComponent({
    name: 'Bomb',
    setup() {
      return () => {
        if (shouldThrow.value) throw new Error('boom')
        return h('div', { class: 'ok' }, 'alive')
      }
    },
  })
}

/** 宿主：模拟 App——同级还有一个健康视图，验证边界外不受影响 */
function makeHost(shouldThrow: { value: boolean }) {
  return defineComponent({
    setup() {
      return () =>
        h('div', [
          h(ViewErrorBoundary, { label: '测试面板' }, () => h(makeBomb(shouldThrow))),
          h('div', { class: 'sibling' }, 'sibling-ok'),
        ])
    },
  })
}

describe('ViewErrorBoundary', () => {
  it('子树渲染抛错：先自动重挂载一次，再失败则占位隔离，兄弟节点不受影响', async () => {
    const shouldThrow = ref(true)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const wrapper = mount(makeHost(shouldThrow))
    await nextTick()
    await nextTick()

    // 再次失败 → 占位：错误信息可见 + 重试按钮
    expect(wrapper.find('.view-error-boundary').exists()).toBe(true)
    expect(wrapper.text()).toContain('测试面板')
    expect(wrapper.text()).toContain('渲染异常')
    expect(wrapper.text()).toContain('boom')
    expect(wrapper.find('.veb-retry').exists()).toBe(true)
    // 边界外的兄弟节点健康渲染（未拖垮宿主）
    expect(wrapper.find('.sibling').exists()).toBe(true)
    expect(wrapper.find('.sibling').text()).toBe('sibling-ok')
  })

  it('瞬时错误：自动重挂载后自愈（第二次渲染成功则不占位）', async () => {
    // shouldThrow 初始 true，首次挂载抛错；自动重挂载前置 false → 第二次成功
    const shouldThrow = ref(true)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const Bomb = defineComponent({
      setup() {
        let first = true
        return () => {
          if (first && shouldThrow.value) {
            first = false
            shouldThrow.value = false // 重挂载时恢复
            throw new Error('transient')
          }
          return h('div', { class: 'ok' }, 'alive')
        }
      },
    })
    const wrapper = mount(defineComponent({
      setup() {
        return () => h(ViewErrorBoundary, () => h(Bomb))
      },
    }))
    await nextTick()
    await nextTick()

    expect(wrapper.find('.view-error-boundary').exists()).toBe(false)
    expect(wrapper.find('.ok').exists()).toBe(true)
  })

  it('手动「重新加载」：清除占位并重挂载子树', async () => {
    const shouldThrow = ref(true)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const wrapper = mount(makeHost(shouldThrow))
    await nextTick()
    await nextTick()
    expect(wrapper.find('.view-error-boundary').exists()).toBe(true)

    // 故障消除后点重试 → 子树恢复渲染
    shouldThrow.value = false
    await wrapper.find('.veb-retry').trigger('click')
    await nextTick()
    expect(wrapper.find('.view-error-boundary').exists()).toBe(false)
    expect(wrapper.find('.ok').exists()).toBe(true)
  })

  it('连接恢复自愈：粘性占位后 isReady false→true 自动重挂载（后端重启瞬态失败场景）', async () => {
    authState.isReady = false
    const shouldThrow = ref(true)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const wrapper = mount(makeHost(shouldThrow))
    await nextTick()
    await nextTick()
    expect(wrapper.find('.view-error-boundary').exists()).toBe(true)

    // 故障消除（后端重启完成）+ 重连边沿 → 自动恢复，无需人工点「重新加载」
    shouldThrow.value = false
    authState.isReady = true
    await nextTick()
    await nextTick()
    expect(wrapper.find('.view-error-boundary').exists()).toBe(false)
    expect(wrapper.find('.ok').exists()).toBe(true)
    authState.isReady = false
  })

  it('健康稳定复位：占位隔离期间 AsyncView 兜底自愈，稳定 2s 后自动恢复显示（无需人工）', async () => {
    vi.useFakeTimers()
    authState.isReady = true // 前序用例可能置 false：本用例需就绪态驱动 AsyncView 加载
    try {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const loader = () =>
        Promise.reject(new Error('Failed to fetch dynamically imported module: http://t.local/A.js'))
      let netOk = false
      const importer = (): Promise<unknown> =>
        netOk ? Promise.resolve({ default: { render: () => h('div', { class: 'ok' }, 'alive') } })
              : Promise.reject(new Error('net down'))
      const Async = createAsyncViewComponent(loader, importer)
      const wrapper = mount(defineComponent({
        setup: () => () => h(ViewErrorBoundary, { label: '测试面板' }, () => h(Async)),
      }))
      await vi.advanceTimersByTimeAsync(0)
      expect(wrapper.find('.view-error-boundary').exists()).toBe(true)

      // 网络恢复：退避 5s 到点 → 兜底重载成功 → VIEW_HEALTHY_PING 上报
      netOk = true
      await vi.advanceTimersByTimeAsync(5000)
      // 防自旋窗口内仍占位
      expect(wrapper.find('.view-error-boundary').exists()).toBe(true)

      await vi.advanceTimersByTimeAsync(2000)
      await nextTick()
      expect(wrapper.find('.view-error-boundary').exists()).toBe(false)
      expect(wrapper.find('.ok').exists()).toBe(true)
    } finally {
      authState.isReady = false
      vi.useRealTimers()
    }
  })

  it('健康面板：未捕获过错误时 isReady 边沿不触发重挂载（mount 计数不变）', async () => {
    authState.isReady = false
    let mounts = 0
    const Counter = defineComponent({
      setup() {
        mounts++
        return () => h('div', { class: 'ok' }, 'alive')
      },
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mount(defineComponent({
      setup: () => () =>
        h('div', [
          h(ViewErrorBoundary, { label: '健康面板' }, () => h(Counter)),
          h('div', { class: 'sibling' }, 'sibling-ok'),
        ]),
    }))
    await nextTick()
    expect(mounts).toBe(1)

    authState.isReady = true
    await nextTick()
    await nextTick()
    expect(mounts).toBe(1) // everFailed=false：边沿不动作
    authState.isReady = false
  })

  it('单根回归：宿主 v-show 指令必须透传生效（MainView 视图切换依赖组件单根）', async () => {
    // 事故（2026-10-22 21.7）：模板双根（v-if 占位 + v-show 内容壳并列）→ 组件成
    // fragment → MainView 挂在 <ViewErrorBoundary v-show> 上的切换指令静默失效 →
    // 所有常驻主区视图同显挤压。断言根为单元素、显隐指令作用于根元素。
    // （jsdom 下 v-show 的 isVisible 断言不可靠，直接断内联 display。）
    const show = ref(false)
    const wrapper = mount(defineComponent({
      setup: () => () =>
        withDirectives(
          h(ViewErrorBoundary, { label: '视图A' }, () => h('div', { class: 'ok' }, 'alive')),
          [[vShow, show.value]],
        ),
    }))
    await nextTick()
    const root = wrapper.find('.view-boundary')
    expect(root.exists()).toBe(true)
    expect((root.element as HTMLElement).style.display).toBe('none')

    show.value = true
    await nextTick()
    expect((wrapper.find('.view-boundary').element as HTMLElement).style.display).not.toBe('none')
  })
})
