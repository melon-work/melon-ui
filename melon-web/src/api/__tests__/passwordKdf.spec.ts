// @vitest-environment node
// 未公开的设计文档 §2：passwordKdf 单测——golden vector（三端一致性的前端锚点）+ prepareAndDerive 行为。
//
// - 向量文件唯一拷贝在 melon-sys/test-tools/kdf-vector.json（纯测试资产，应用运行时零读取）。
//   以 JSON 静态 import 引入（项目未装 @types/node，readFileSync+path 拼接路线无类型支撑；
//   resolveJsonModule 已开，且 spec 不进 vite build 产物图）。
// - 环境用 node 而非默认 jsdom：jsdom 的 crypto 无 WebCrypto subtle，node ≥19 全局自带。

import { describe, it, expect, vi, beforeEach } from 'vitest'
import vector from '../../../../test-tools/kdf-vector.json'

const h = vi.hoisted(() => ({
  callMock: vi.fn(),
  saltCache: new Map<string, string>(),
  authState: { isAuthenticated: false },
}))

vi.mock('@/api/client', () => ({
  rpcClient: {
    call: h.callMock,
    getCachedSalt: vi.fn((username: string) => h.saltCache.get(username)),
    cacheSalt: vi.fn((username: string, salt: string) => h.saltCache.set(username, salt)),
  },
  authState: h.authState,
}))

import { KDF, derive, prepareAndDerive } from '@/api/passwordKdf'

describe('passwordKdf golden vector（三端一致性锚点）', () => {
  it('KDF 常量与向量文件同源锁定（改值必须重生成向量）', () => {
    expect(vector.algorithm).toBe('PBKDF2-HMAC-SHA256')
    expect(KDF.iterations).toBe(vector.iterations)
    expect(KDF.dkLen).toBe(vector.dkLen)
    expect(KDF.hash).toBe('SHA-256')
  })

  for (const v of vector.vectors) {
    it(`derive 逐条断言 golden vector（password="${v.password}"）`, async () => {
      const derived = await derive(v.password, v.salt)
      expect(derived).toBe(v.derived)
      expect(derived).toMatch(/^[0-9a-f]{64}$/)
    })
  }
})

describe('prepareAndDerive', () => {
  beforeEach(() => {
    h.callMock.mockReset()
    h.saltCache.clear()
    h.authState.isAuthenticated = false
  })

  it('未认证（登录中）未缓存时发 client/prepare 握手帧，按返回 salt 派生并回填缓存', async () => {
    const v = vector.vectors[1] // password "admin"
    h.callMock.mockResolvedValueOnce({ salt: v.salt })
    const secret = await prepareAndDerive('admin', v.password)
    expect(secret).toBe(v.derived) // 派生结果与 golden vector 一致
    expect(h.callMock).toHaveBeenCalledWith('#host', 'client/prepare', { username: 'admin' })
    expect(h.saltCache.get('admin')).toBe(v.salt)
  })

  it('已认证未缓存时改走 #core-user user/prepare（重置他人/新建用户的 salt 不在登录缓存）', async () => {
    const v = vector.vectors[1]
    h.authState.isAuthenticated = true
    h.callMock.mockResolvedValueOnce({ salt: v.salt })
    const secret = await prepareAndDerive('someone-else', v.password)
    expect(secret).toBe(v.derived)
    expect(h.callMock).toHaveBeenCalledWith('#core-user', 'user/prepare', { username: 'someone-else' })
    expect(h.saltCache.get('someone-else')).toBe(v.salt)
  })

  it('缓存命中时不再发 prepare（改密两步提交同 username 复用 salt）', async () => {
    const v = vector.vectors[1]
    h.saltCache.set('admin', v.salt)
    const secret = await prepareAndDerive('admin', v.password)
    expect(secret).toBe(v.derived)
    expect(h.callMock).not.toHaveBeenCalled()
  })

  it('prepare 未返回有效 salt 时报错', async () => {
    h.callMock.mockResolvedValueOnce({})
    await expect(prepareAndDerive('admin', 'pw')).rejects.toThrow('prepare 未返回有效 salt')
    expect(h.saltCache.size).toBe(0)
  })
})

describe('derive 输入校验', () => {
  it('非法 salt hex（空 / 奇数长度 / 非 hex 字符）抛错', async () => {
    await expect(derive('pw', '')).rejects.toThrow('无效的 salt hex')
    await expect(derive('pw', 'abc')).rejects.toThrow('无效的 salt hex')
    await expect(derive('pw', 'zz')).rejects.toThrow('无效的 salt hex')
  })
})
