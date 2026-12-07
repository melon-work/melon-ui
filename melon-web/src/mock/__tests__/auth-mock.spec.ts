// 登录/会话 mock 端到端单测（未公开的设计文档 §9 表格逐条）
// 走真实 mockCall + mockHandlers（不经任何 client mock），验证 mock 登录链路可用：
// client/prepare 固定 salt → client/authorize 接受 secret/token 任一形态并签发假 token →
// user/sessionList 两条假会话 → sessionRevoke/sessionRevokeSelf 删除对应假会话 →
// user/authenticate / user/updatePassword 参数语义对齐派生值（不校验透传）。

import { describe, it, expect, vi, afterEach } from 'vitest'
import { mockCall } from '@/mock'
import { mockSessions } from '@/mock/user'

vi.mock('@/api/client', () => ({
  rpcClient: {
    call: vi.fn(),
    onNotification: vi.fn(() => vi.fn()),
    dispatchNotification: vi.fn(),
  },
}))

const NOW = Math.floor(Date.now() / 1000)

afterEach(() => {
  // 假会话表回填（吊销用例会删条目，避免污染后续用例）
  mockSessions.splice(0, mockSessions.length,
    {
      sessionId: 'a1b2c3d4e5f6',
      token: 'mock-token-desktop-0001',
      device: '本地桌面',
      deviceId: 'mock-device-0002',
      username: 'admin',
      createdAt: NOW - 3600,
      expiresAt: NOW + 90 * 86400,
      lastActiveAt: NOW - 1800,
    },
    {
      sessionId: 'b2c3d4e5f6a1',
      token: 'mock-token-browser-0001',
      device: '浏览器',
      deviceId: 'mock-device-0001',
      username: 'admin',
      createdAt: NOW - 600,
      expiresAt: NOW + 90 * 86400,
      lastActiveAt: NOW - 60,
    },
  )
})

describe('mock 登录链路（未公开的设计文档 §9）', () => {
  it('client/prepare：返回固定 salt（"mock-salt" hex，前端派生照常执行）', async () => {
    const res = await mockCall('client/prepare', { username: 'admin' })
    expect(res).toEqual({ salt: '6d6f636b2d73616c74' })
  })

  it('client/authorize：接受 secret 形态（密码登录派生值）并签发假 token', async () => {
    const res = await mockCall('client/authorize', {
      username: 'admin',
      secret: 'derived-hex-value',
    })
    expect(res.routingId).toBe('admin')
    expect(res.services).toEqual({ http: 'mock://hosted' })
    expect(res.token).toMatch(/^mock-token-/)
  })

  it('client/authorize：接受 token 形态（静默登录/断线重连）同样放行', async () => {
    const res = await mockCall('client/authorize', { username: 'admin', token: 'tok-1' })
    expect(res.routingId).toBe('admin')
    expect(res.token).toMatch(/^mock-token-/)
  })

  it('client/authorize：无任何凭据形态 → -32044（登录页错误文案分支可达）', async () => {
    await expect(mockCall('client/authorize', { username: 'admin' })).rejects.toMatchObject({
      code: -32044,
    })
  })
})

describe('mock 会话系列（未公开的设计文档 §9）', () => {
  it('user/sessionList：返回两条假会话（本地桌面 + 浏览器，时间相对 now）', async () => {
    const { sessions } = await mockCall('user/sessionList', { username: 'admin' })
    expect(sessions.length).toBe(2)
    expect(sessions.map((s: any) => s.device)).toEqual(['本地桌面', '浏览器'])
    for (const s of sessions) {
      expect(s.createdAt).toBeGreaterThan(NOW - 7200)
      expect(s.createdAt).toBeLessThanOrEqual(NOW)
      expect(s.expiresAt).toBeGreaterThan(NOW)
    }
  })

  it('user/sessionList：缺省 username = 自己（admin）', async () => {
    const { sessions } = await mockCall('user/sessionList', {})
    expect(sessions.length).toBe(2)
  })

  it('user/sessionRevoke：删除对应假会话；再吊销同一条 → -32112', async () => {
    await expect(
      mockCall('user/sessionRevoke', { username: 'admin', sessionId: 'a1b2c3d4e5f6' }),
    ).resolves.toEqual({ revoked: true })

    const { sessions } = await mockCall('user/sessionList', { username: 'admin' })
    expect(sessions.length).toBe(1)

    await expect(
      mockCall('user/sessionRevoke', { username: 'admin', sessionId: 'a1b2c3d4e5f6' }),
    ).rejects.toMatchObject({ code: -32112 })
  })

  it('user/sessionRevokeSelf：按 token 吊销（logout 链路），无匹配静默成功', async () => {
    await expect(
      mockCall('user/sessionRevokeSelf', { token: 'mock-token-browser-0001' }),
    ).resolves.toEqual({ revoked: true })

    const { sessions } = await mockCall('user/sessionList', { username: 'admin' })
    expect(sessions.length).toBe(1)

    // 无匹配 token（logout 容错：本地凭据照清）
    await expect(
      mockCall('user/sessionRevokeSelf', { token: 'unknown-token' }),
    ).resolves.toEqual({ revoked: true })
  })
})

describe('mock 参数语义对齐派生值（未公开的设计文档 §9：不校验，透传）', () => {
  it('user/authenticate：派生值形态恒 valid（改密两步流程可走通）', async () => {
    const res = await mockCall('user/authenticate', {
      username: 'admin',
      password: 'derived-old-pass-hex',
    })
    expect(res.valid).toBe(true)
  })

  it('user/updatePassword：自服务改密（对象=调用方，mock 恒为 admin）接受派生值并全吊销其会话（未公开的设计文档 §4.2 语义）', async () => {
    const res = await mockCall('user/updatePassword', {
      newPassword: 'derived-new-pass-hex',
    })
    expect(res.updated).toBe(true)

    const { sessions } = await mockCall('user/sessionList')
    expect(sessions.length).toBe(0)
  })

  it('useradmin/createUser：password 透传存放（不校验明文/派生形态）', async () => {
    // 权限体系 PR-2：user/create 移除，生命周期编排迁至 #core-auth useradmin/*
    const res = await mockCall('useradmin/createUser', {
      username: 'derived-user-1',
      password: 'derived-hex',
    })
    expect(res.username).toBe('derived-user-1')
    await mockCall('useradmin/removeUser', { username: 'derived-user-1' })
  })
})
