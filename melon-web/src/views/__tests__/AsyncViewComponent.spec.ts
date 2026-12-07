// createAsyncViewComponent：自愈异步视图组件单测。
// 锁定与 defineAsyncComponent 的关键差异：
// - 连接未就绪（isReady=false）不发起加载（module map 负面缓存不可逆，预防为先）
// - 加载失败不缓存——新实例（boundary epoch 重挂载 / 视图切换）触发重新加载
// - 失败后 cache-busting URL 兜底（绕 module map 负面缓存）+ 退避自动重试
// - 成功结果缓存 + 并发去重保持不变

import { describe, it, expect, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createAsyncViewComponent } from '../AsyncViewComponent'

vi.mock('@/api/client', async () => {
  const { reactive } = await import('vue')
  return { authState: reactive({ isConnected: true, isReady: true }) }
})
import { authState } from '@/api/client'

const Ok = defineComponent({
  name: 'Ok',
  setup: () => () => h('div', { class: 'ok' }, 'loaded'),
})

/** 宿主：errorCaptured 捕获渲染期错误；epoch 变化以 key 换实例（模拟 ViewErrorBoundary 重挂载） */
function makeHost(C: ReturnType<typeof createAsyncViewComponent>, captured: unknown[], epoch: { value: number }) {
  return defineComponent({
    name: 'Host',
    setup() {
      return () => h('div', [h(C, { key: epoch.value })])
    },
    errorCaptured(err: unknown) {
      captured.push(err)
      return false
    },
  })
}

/**
 * 模拟 specifier 拉取失败的 loader：错误消息带完整模块 URL（Chromium 动态
 * import 失败的真实形态，兜底 URL 即从此提取）
 */
function failingLoaderWithUrl(url = 'http://test.local/assets/FooView-hash123.js') {
  return () => Promise.reject(new Error(`Failed to fetch dynamically imported module: ${url}`))
}

/** 取兜底 importer 实际收到的 URL */
function bustArg(importer: ReturnType<typeof vi.fn>): string {
  return importer.mock.calls[importer.mock.calls.length - 1][0] as string
}

describe('createAsyncViewComponent', () => {
  it('加载成功：渲染目标组件；成功结果模块级缓存（第二实例不再调 loader）', async () => {
    const loader = vi.fn(async () => ({ default: Ok }))
    const C = createAsyncViewComponent(loader)
    const w1 = mount(C)
    await flushPromises()
    expect(w1.find('.ok').exists()).toBe(true)

    const w2 = mount(C)
    await flushPromises()
    expect(w2.find('.ok').exists()).toBe(true)
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('无 URL 防御分支（loader 无可提取 import 说明符的形态异常保险）：specifier 失败后不再重试（防负面缓存空转），错误渲染期始终可见', async () => {
    const loader = vi.fn(() => Promise.reject(new Error('Failed to fetch dynamically imported module')))
    const C = createAsyncViewComponent(loader)
    const captured: unknown[] = []
    const epoch = ref(0)
    mount(makeHost(C, captured, epoch))
    await flushPromises()
    expect(captured.length).toBe(1)
    expect(loader).toHaveBeenCalledTimes(1)

    epoch.value++ // boundary 重挂载：新实例再抛（fallback 无 url 错误），但不再碰 specifier
    await flushPromises()
    expect(loader).toHaveBeenCalledTimes(1)
    expect(captured.length).toBe(2)
  })

  it('连接未就绪：不发起加载（不产生 module map 负面缓存）；就绪后自动加载', async () => {
    const wasReady = authState.isReady
    authState.isReady = false
    try {
      const loader = vi.fn(async () => ({ default: Ok }))
      const C = createAsyncViewComponent(loader)
      const wrapper = mount(C)
      await flushPromises()
      // 挂起：loader 未被调用、无错误（渲染占位，不是渲染异常）
      expect(loader).not.toHaveBeenCalled()
      expect(wrapper.find('.ok').exists()).toBe(false)

      authState.isReady = true // 连接恢复 → 自动发起加载
      await flushPromises()
      expect(loader).toHaveBeenCalledTimes(1)
      expect(wrapper.find('.ok').exists()).toBe(true)
    } finally {
      authState.isReady = wasReady
    }
  })

  it('cache-busting 兜底：specifier 失败后自动以 错误消息URL?rs=1 重载（绕负面缓存），单次加载内自愈', async () => {
    const loader = vi.fn(failingLoaderWithUrl())
    const importer = vi.fn(async () => ({ default: Ok }))
    const C = createAsyncViewComponent(loader, importer)
    const wrapper = mount(makeHost(C, [], ref(0)))
    await flushPromises()
    // 兜底以带 query 的新 URL 发起（module map 视为全新 entry，重新走网络）
    expect(importer).toHaveBeenCalledTimes(1)
    expect(bustArg(importer)).toBe('http://test.local/assets/FooView-hash123.js?rs=1')
    expect(wrapper.find('.ok').exists()).toBe(true)
  })

  it('兜底也失败：渲染期抛出进 boundary；重挂载后 bust 递增再试且不再重试已负面缓存的 specifier', async () => {
    vi.useFakeTimers()
    try {
      const loader = vi.fn(failingLoaderWithUrl())
      const importer = vi.fn((): Promise<unknown> => Promise.reject(new Error('net still down')))
      const C = createAsyncViewComponent(loader, importer)
      const captured: unknown[] = []
      const epoch = ref(0)
      const wrapper = mount(makeHost(C, captured, epoch))
      await vi.advanceTimersByTimeAsync(0)
      expect(captured.length).toBe(1)
      expect(bustArg(importer)).toBe('http://test.local/assets/FooView-hash123.js?rs=1')

      importer.mockImplementation(async () => ({ default: Ok }))
      epoch.value++ // boundary 重挂载 → 新实例
      await vi.advanceTimersByTimeAsync(0)
      expect(bustArg(importer)).toMatch(/rs=2$/) // bust 递增
      expect(loader).toHaveBeenCalledTimes(1) // specifier 只碰过一次（负面缓存，不再重试）
      expect(wrapper.find('.ok').exists()).toBe(true)
      expect(captured.length).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('退避自动重试：失败后 5s 自动换 bust 再试，网络恢复即自愈（无人工介入）', async () => {
    vi.useFakeTimers()
    try {
      const loader = vi.fn(failingLoaderWithUrl())
      let netOk = false
      const importer = vi.fn((): Promise<unknown> =>
        netOk ? Promise.resolve({ default: Ok }) : Promise.reject(new Error('net down')),
      )
      const C = createAsyncViewComponent(loader, importer)
      const wrapper = mount(makeHost(C, [], ref(0)))
      await vi.advanceTimersByTimeAsync(0)
      expect(bustArg(importer)).toBe('http://test.local/assets/FooView-hash123.js?rs=1')

      netOk = true // 网络恢复（无全局信号，isReady 不变）
      await vi.advanceTimersByTimeAsync(5000) // 退避 5s 到点，自动重试（bust 递增）
      expect(bustArg(importer)).toBe('http://test.local/assets/FooView-hash123.js?rs=2')
      expect(wrapper.find('.ok').exists()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})
