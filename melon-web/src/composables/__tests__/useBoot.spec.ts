// useBoot 三分支状态机单测（未公开的设计文档 §5 / §12）
// 覆盖：
// 1. local + desktop：现状路径——connect 桥地址 → skipAuth → registerLocal('本地') → ready
// 2. local + web：connect(默认推导) → ready 落登录页（registerLocal 未调用）
// 3. local + web connect 失败不致命：仍 ready（现状语义）
// 4. remote 无 token：connect(profile.url) → ready 落登录页（loginWithToken 未调用）
// 5. remote 有 token：loginWithToken(username, token) 成功 → ready 直接进 IDE
// 6. remote token 失败（-32111）：清该 profile 落盘 token → ready 落登录页
// 7. remote connect 失败：splash error + 重试兜底（错误文案含 profile 名）
// 8. splash 文案带目标 profile 名（「正在连接 远程A…」，D2 无感切换体验）
// 9. 桌面证书确认（wss 首连 TOFU）：dialog 事件放宽 boot 兜底超时 + 转发 client；
//    trusted 事件在 error 态自动重跑 boot（信任已持久化，等价自动按下「重试」）
//
// profiles 用真实实现（纯 localStorage，测试直接种数据）；rpcClient/authState mock。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const m = vi.hoisted(() => ({
  connect: vi.fn(),
  registerLocal: vi.fn(),
  loginWithToken: vi.fn(),
  handleDesktopCertEvent: vi.fn(),
  authState: {
    isConnected: false,
    isAuthenticated: false,
    isReady: false,
    isConnecting: false,
    lastError: undefined as string | undefined,
  },
}))

vi.mock('@/api/client', () => ({
  rpcClient: {
    connect: m.connect,
    registerLocal: m.registerLocal,
    loginWithToken: m.loginWithToken,
    handleDesktopCertEvent: m.handleDesktopCertEvent,
  },
  authState: m.authState,
}))

import { runBoot, bootState } from '../useBoot'
import { setToken, getToken } from '@/api/profiles'

/** 种 localStorage 的 profile 数据（绕过播种，直接构造目标场景） */
function seedProfiles(profiles: Array<Record<string, any>>, activeId: string): void {
  localStorage.setItem('melon.profiles', JSON.stringify(profiles))
  localStorage.setItem('melon.activeProfile', activeId)
}

const LOCAL: Record<string, any> = { id: 'p-local', name: '本地', type: 'local' }
const REMOTE: Record<string, any> = { id: 'p-remote', name: '远程A', type: 'remote', url: 'ws://remote-a:9001' }

/** 跑完一次 boot（fake timers 推进 MIN_SPLASH_MS=500ms 守卫） */
async function bootDone(): Promise<void> {
  const p = runBoot()
  await vi.advanceTimersByTimeAsync(600)
  await p
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  localStorage.clear()
  delete (window as any).melon
  m.authState.isConnected = false
  m.authState.isAuthenticated = false
  m.authState.isReady = false
  m.authState.lastError = undefined
  m.connect.mockResolvedValue(undefined)
  m.registerLocal.mockResolvedValue({ routingId: '本地' })
  m.loginWithToken.mockResolvedValue({ routingId: 'admin' })
  // 默认 connect 后视为已连接（runBoot 据此决定是否走 token 静默登录）
  m.connect.mockImplementation(async () => {
    m.authState.isConnected = true
  })
})

afterEach(() => {
  vi.useRealTimers()
  delete (window as any).melon
})

describe('useBoot 三分支状态机（未公开的设计文档 §5）', () => {
  it('local + desktop：connect → skipAuth registerLocal(本地) → ready', async () => {
    seedProfiles([LOCAL], 'p-local')
    ;(window as any).melon = { isDesktop: true, skipAuth: true }

    await bootDone()

    expect(m.connect).toHaveBeenCalledWith(undefined)
    expect(m.registerLocal).toHaveBeenCalledWith('本地')
    expect(bootState.phase).toBe('ready')
    expect(bootState.error).toBe('')
  })

  it('local + desktop：registerLocal 失败 → splash error（无登录页兜底）', async () => {
    seedProfiles([LOCAL], 'p-local')
    ;(window as any).melon = { isDesktop: true, skipAuth: true }
    m.registerLocal.mockRejectedValue(new Error('bridge broken'))

    await bootDone()

    expect(bootState.phase).toBe('error')
    expect(bootState.error).toContain('桌面端初始化失败')
  })

  it('local + web：connect 成功 → ready 落登录页（registerLocal 未调用）', async () => {
    seedProfiles([LOCAL], 'p-local')

    await bootDone()

    expect(m.connect).toHaveBeenCalledWith(undefined)
    expect(m.registerLocal).not.toHaveBeenCalled()
    expect(m.loginWithToken).not.toHaveBeenCalled()
    expect(bootState.phase).toBe('ready')
  })

  it('local + web：connect 失败不致命 → 仍 ready（现状语义）', async () => {
    seedProfiles([LOCAL], 'p-local')
    m.connect.mockRejectedValue(new Error('ECONNREFUSED'))

    await bootDone()

    expect(bootState.phase).toBe('ready')
    expect(bootState.error).toBe('')
  })

  it('remote 无 token：connect(profile.url) → ready 落登录页（不尝试 token 登录）', async () => {
    seedProfiles([LOCAL, REMOTE], 'p-remote')

    await bootDone()

    expect(m.connect).toHaveBeenCalledWith('ws://remote-a:9001')
    expect(m.loginWithToken).not.toHaveBeenCalled()
    expect(bootState.phase).toBe('ready')
  })

  it('remote 有 token：loginWithToken 静默登录成功 → ready 直接进 IDE', async () => {
    seedProfiles([LOCAL, REMOTE], 'p-remote')
    setToken('p-remote', { username: 'admin', token: 'tok-1' })

    await bootDone()

    expect(m.loginWithToken).toHaveBeenCalledWith('admin', 'tok-1')
    expect(bootState.phase).toBe('ready')
    // token 保留（下次 boot 仍可静默登录）
    expect(getToken('p-remote')).toEqual({ username: 'admin', token: 'tok-1' })
  })

  it('remote token 失败（-32111）：清该 profile 落盘 token → ready 落登录页', async () => {
    seedProfiles([LOCAL, REMOTE], 'p-remote')
    setToken('p-remote', { username: 'admin', token: 'tok-stale' })
    const err: any = Object.assign(new Error('token invalid'), { code: -32111 })
    m.loginWithToken.mockRejectedValue(err)

    await bootDone()

    expect(m.loginWithToken).toHaveBeenCalledWith('admin', 'tok-stale')
    expect(getToken('p-remote')).toBeNull()
    expect(bootState.phase).toBe('ready')
  })

  it('remote connect 失败：splash error + 重试兜底，错误文案含 profile 名', async () => {
    seedProfiles([LOCAL, REMOTE], 'p-remote')
    m.connect.mockRejectedValue(new Error('connect ECONNREFUSED'))

    await bootDone()

    expect(bootState.phase).toBe('error')
    expect(bootState.error).toContain('远程A')
    expect(bootState.error).toContain('无法连接')
  })

  it('splash 文案带目标 profile 名（「正在连接 远程A…」，D2 无感切换体验）', async () => {
    seedProfiles([LOCAL, REMOTE], 'p-remote')
    let statusDuringBoot = ''
    m.connect.mockImplementation(async () => {
      statusDuringBoot = bootState.status
      m.authState.isConnected = true
    })

    await bootDone()

    expect(statusDuringBoot).toBe('正在连接 远程A...')
  })

  // desktop + remote（修复回归）：桌面壳无条件注入 window.melon（skipAuth 仍在），
  // 但 activeProfile=remote 时不得走本地桥注册——否则 registerLocal 盖过远程握手
  // （徽章仍「本地」、token 静默登录被 isAuthenticated=true 短路、连接被
  // auth_timeout 踢掉进重连循环）。remote 分支须与 web 同构。
  it('desktop + remote：skipAuth 桥注入仍在但 registerLocal 不生效，token 静默登录照常', async () => {
    seedProfiles([LOCAL, REMOTE], 'p-remote')
    ;(window as any).melon = { isDesktop: true, skipAuth: true }
    setToken('p-remote', { username: 'admin', token: 'tok-desktop' })

    await bootDone()

    expect(m.connect).toHaveBeenCalledWith('ws://remote-a:9001')
    expect(m.registerLocal).not.toHaveBeenCalled()
    expect(m.loginWithToken).toHaveBeenCalledWith('admin', 'tok-desktop')
    expect(bootState.phase).toBe('ready')
  })

  it('desktop + remote 无 token：落登录页（不走本地桥）', async () => {
    seedProfiles([LOCAL, REMOTE], 'p-remote')
    ;(window as any).melon = { isDesktop: true, skipAuth: true }

    await bootDone()

    expect(m.connect).toHaveBeenCalledWith('ws://remote-a:9001')
    expect(m.registerLocal).not.toHaveBeenCalled()
    expect(m.loginWithToken).not.toHaveBeenCalled()
    expect(bootState.phase).toBe('ready')
  })
})

describe('useBoot 桌面证书确认事件接线（wss 首连 TOFU）', () => {
  /** 构造 preload cert.onEvent 桩：收集回调供测试模拟主进程 cert:event */
  function stubCertApi(): Array<(ev: { type: string; host: string }) => void> {
    const callbacks: Array<(ev: { type: string; host: string }) => void> = []
    ;(window as any).melon = {
      cert: {
        onEvent: (cb: (ev: { type: string; host: string }) => void) => {
          callbacks.push(cb)
          return () => {}
        },
      },
    }
    return callbacks
  }

  it('dialog：转发 client 放宽握手超时，且 boot 兜底同步放宽（不落 error）', async () => {
    seedProfiles([LOCAL, REMOTE], 'p-remote')
    const certEvents = stubCertApi()
    // connect 悬挂（握手指纹确认中），由测试手动放行
    let resolveConnect!: () => void
    m.connect.mockImplementation(
      () =>
        new Promise<void>((r) => {
          resolveConnect = r
        }),
    )

    const boot = runBoot()
    await vi.advanceTimersByTimeAsync(9_000) // 接近 10s 兜底
    certEvents.forEach((cb) => cb({ type: 'dialog', host: 'remote-a' }))
    expect(m.handleDesktopCertEvent).toHaveBeenCalledWith({ type: 'dialog', host: 'remote-a' })
    // 越过原 10s 兜底点：已放宽，splash 维持 booting 而非先报「无法连接」
    await vi.advanceTimersByTimeAsync(2_000)
    expect(bootState.phase).toBe('booting')

    m.authState.isConnected = true
    resolveConnect()
    await vi.advanceTimersByTimeAsync(600)
    await boot
    expect(bootState.phase).toBe('ready')
  })

  it('trusted：boot 已因确认耗时落 error 时自动重跑（信任已持久化，直连成功）', async () => {
    seedProfiles([LOCAL, REMOTE], 'p-remote')
    const certEvents = stubCertApi()
    // 第一轮：证书确认耗时超 10s 兜底，connect 判负 → error（用户还没来得及点信任）
    m.connect.mockRejectedValueOnce(new Error('连接超时'))

    const boot1 = runBoot()
    await vi.advanceTimersByTimeAsync(600)
    await boot1
    expect(bootState.phase).toBe('error')
    expect(bootState.error).toContain('远程A')

    // 用户点「信任」：事件唤醒自动重跑（等价自动按下「重试」）
    certEvents.forEach((cb) => cb({ type: 'trusted', host: 'remote-a' }))
    await vi.advanceTimersByTimeAsync(600)
    expect(m.connect).toHaveBeenCalledTimes(2)
    expect(m.handleDesktopCertEvent).toHaveBeenCalledWith({ type: 'trusted', host: 'remote-a' })
    expect(bootState.phase).toBe('ready')
  })

  it('web 形态（无 cert API）：接线跳过，boot 流程不受影响', async () => {
    seedProfiles([LOCAL], 'p-local')
    await bootDone()
    expect(bootState.phase).toBe('ready')
    expect(m.handleDesktopCertEvent).not.toHaveBeenCalled()
  })
})

describe('useBoot 桌面后端退出事件接线（backend:exited，后端强杀显式提示）', () => {
  /** 构造 preload backend.onExited 桩：收集回调供测试模拟主进程 backend:exited */
  function stubBackendApi(): Array<(info: { code: number | null }) => void> {
    const callbacks: Array<(info: { code: number | null }) => void> = []
    ;(window as any).melon = {
      backend: {
        onExited: (cb: (info: { code: number | null }) => void) => {
          callbacks.push(cb)
          return () => {}
        },
      },
    }
    return callbacks
  }

  it('onExited：ready 后后端被杀 → 显式落 error 提示重启（不再无限「正在重连」）', async () => {
    seedProfiles([LOCAL], 'p-local')
    const exited = stubBackendApi()
    await bootDone()
    expect(bootState.phase).toBe('ready')

    // 模拟后端子进程被外部 taskkill 强杀（2026-11-18 事故场景：桥仍在但无应答）
    exited.forEach((cb) => cb({ code: 1 }))
    expect(bootState.phase).toBe('error')
    expect(bootState.error).toContain('后端进程已退出')
    expect(bootState.error).toContain('code=1')
    expect(bootState.error).toContain('重启')
  })

  it('code=null（信号杀死）：文案兜底显示 ?，不抛异常', async () => {
    seedProfiles([LOCAL], 'p-local')
    const exited = stubBackendApi()
    await bootDone()
    exited.forEach((cb) => cb({ code: null }))
    expect(bootState.phase).toBe('error')
    expect(bootState.error).toContain('code=?')
  })

  it('web 形态（无 backend API）：接线跳过，boot 流程不受影响', async () => {
    seedProfiles([LOCAL], 'p-local')
    await bootDone()
    expect(bootState.phase).toBe('ready')
  })
})
