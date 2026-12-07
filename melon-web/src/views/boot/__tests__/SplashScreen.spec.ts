// SplashScreen 单测（error 态出口按钮改造后）
// 覆盖：
// 1. error 态按钮组：重试 / 返回登录 恒有；关闭 仅 desktop 显示
// 2. 返回登录：rpcClient.disconnect（停后台自动重连）+ bootState.phase 置 ready
// 3. 关闭：api.close()（desktop 走 Electron 关窗）
// 4. 重试：runBoot()（沿用原行为）
// 5. booting 态：不渲染任何按钮（spinner + status）

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { reactive } from 'vue'

const m = vi.hoisted(() => ({
  disconnect: vi.fn(),
  apiClose: vi.fn(),
  // 组件内 runBoot().catch(...) 直接链 then——mock 须返回 Promise
  runBoot: vi.fn(() => Promise.resolve()),
  isDesktop: false,
}))

vi.mock('@/api/index', () => ({
  rpcClient: { disconnect: m.disconnect },
  api: { close: m.apiClose },
}))

vi.mock('@/composables/useBoot', () => ({
  // 直接替换组件读取/写入的共享状态对象（普通 reactive，断言可见组件副作用）
  bootState: reactive({ phase: 'error', status: '', error: '无法连接 远程A' }),
  isDesktopMode: vi.fn(() => m.isDesktop),
  runBoot: m.runBoot,
}))

import SplashScreen from '../SplashScreen.vue'

/** 共享 mock bootState（模块级单例），逐例复位到 error 态 */
async function bootStateRef() {
  return (await import('@/composables/useBoot')).bootState
}

beforeEach(async () => {
  vi.clearAllMocks()
  ;(await bootStateRef()).phase = 'error'
})

function buttons(wrapper: ReturnType<typeof mount>) {
  return wrapper.findAll('button').map((b) => b.text())
}

describe('SplashScreen', () => {
  it('error 态渲染重试/返回登录（web 模式无关闭）', () => {
    const wrapper = mount(SplashScreen)
    expect(buttons(wrapper)).toEqual(['重试', '返回登录'])
  })

  it('error 态渲染关闭按钮（desktop 模式）', () => {
    m.isDesktop = true
    const wrapper = mount(SplashScreen)
    expect(buttons(wrapper)).toEqual(['重试', '返回登录', '关闭'])
    m.isDesktop = false
  })

  it('返回登录：disconnect 停后台重连并置 phase=ready（App.vue 据此挂载 LoginView）', async () => {
    const { bootState } = await import('@/composables/useBoot')
    bootState.phase = 'error'
    const wrapper = mount(SplashScreen)
    await wrapper.findAll('button').find((b) => b.text() === '返回登录')!.trigger('click')
    expect(m.disconnect).toHaveBeenCalledTimes(1)
    expect(bootState.phase).toBe('ready')
  })

  it('关闭：调用 api.close()', async () => {
    m.isDesktop = true
    const wrapper = mount(SplashScreen)
    await wrapper.findAll('button').find((b) => b.text() === '关闭')!.trigger('click')
    expect(m.apiClose).toHaveBeenCalledTimes(1)
    m.isDesktop = false
  })

  it('重试：调用 runBoot()', async () => {
    const wrapper = mount(SplashScreen)
    await wrapper.findAll('button').find((b) => b.text() === '重试')!.trigger('click')
    expect(m.runBoot).toHaveBeenCalledTimes(1)
  })

  it('booting 态不渲染按钮', async () => {
    const { bootState } = await import('@/composables/useBoot')
    bootState.phase = 'booting'
    bootState.status = '正在连接 远程A...'
    const wrapper = mount(SplashScreen)
    expect(wrapper.findAll('button')).toHaveLength(0)
    expect(wrapper.text()).toContain('正在连接')
    bootState.phase = 'error'
  })
})
