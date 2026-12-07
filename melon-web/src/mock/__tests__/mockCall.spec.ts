// mockCall 与真实后端 rpcClient.call 错误行为一致性测试（阶段5 B 评审 Important 项）
// handler 返回 JSON-RPC error 形状 { error: { code, message } } 时，mockCall 应 reject
// （与 client.ts handleResponse 遇 error reject 行为一致），否则 -32058 静默降级路径
// 在 Mock 模式下不可达。

import { describe, it, expect, vi, afterEach } from 'vitest'
import { mockCall, mockHandlers } from '@/mock'

vi.mock('@/api/client', () => ({
  rpcClient: {
    call: vi.fn(),
    onNotification: vi.fn(() => vi.fn()),
    dispatchNotification: vi.fn(),
  },
}))

describe('mockCall error 行为', () => {
  afterEach(() => {
    delete mockHandlers['test/errorResult']
    delete mockHandlers['test/normalResult']
  })

  it('handler 返回 { error: { code, message } } 时 reject，err.code/message 与 error 一致', async () => {
    mockHandlers['test/errorResult'] = () => ({
      error: { code: -32058, message: '不支持的语言: go' },
    })
    await expect(mockCall('test/errorResult', {})).rejects.toMatchObject({
      code: -32058,
      message: '不支持的语言: go',
    })
  })

  it('handler 返回正常结果时 resolve 原值（含带 error 字段名但非 error 形状的对象）', async () => {
    mockHandlers['test/normalResult'] = () => ({ ok: true })
    await expect(mockCall('test/normalResult', {})).resolves.toEqual({ ok: true })

    // 仅当 error.code 为 number 才视为 JSON-RPC error；否则按正常结果 resolve
    mockHandlers['test/normalResult'] = () => ({ error: 'not-an-rpc-error' })
    await expect(mockCall('test/normalResult', {})).resolves.toEqual({
      error: 'not-an-rpc-error',
    })
  })

  it('handler 抛异常时 reject 原异常', async () => {
    mockHandlers['test/errorResult'] = () => {
      throw new Error('boom')
    }
    await expect(mockCall('test/errorResult', {})).rejects.toThrow('boom')
  })

  it('未注册方法 reject -32601', async () => {
    await expect(mockCall('test/notRegistered', {})).rejects.toMatchObject({ code: -32601 })
  })

  it('lsp/initialize 对不支持的语言（go）reject -32058（静默降级路径 Mock 可达）', async () => {
    await expect(
      mockCall('lsp/initialize', { rootPath: 'E:/proj', languageId: 'go' }),
    ).rejects.toMatchObject({ code: -32058 })
  })
})
