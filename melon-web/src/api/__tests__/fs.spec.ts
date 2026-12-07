import { describe, it, expect } from 'vitest'
import {
  PREVIEW_TEXT_MAX_BYTES,
  PREVIEW_BINARY_MAX_BYTES,
  formatBytes,
  textPreviewRejectReason,
  binaryPreviewRejectReason,
} from '../fs'

// ── 预览预检纯函数（PR #332 移动端模式的 web 对齐；上限值与后端对齐）──

describe('textPreviewRejectReason（编辑器通道）', () => {
  it('压缩包/可执行等黑名单扩展名直接拒绝（大小写不敏感）', () => {
    expect(textPreviewRejectReason('a.zip')).toContain('二进制文件（.zip）')
    expect(textPreviewRejectReason('dist/app.EXE')).toContain('二进制文件（.exe）')
  })

  it('图片/办公文档不在编辑器黑名单（intent-routing 走专用预览通道）', () => {
    expect(textPreviewRejectReason('logo.png', 1000)).toBeNull()
    expect(textPreviewRejectReason('doc.docx', 1000)).toBeNull()
  })

  it('大小等于文本上限放行，超出拒绝', () => {
    expect(textPreviewRejectReason('big.txt', PREVIEW_TEXT_MAX_BYTES)).toBeNull()
    const reason = textPreviewRejectReason('big.txt', PREVIEW_TEXT_MAX_BYTES + 1)
    expect(reason).toContain('文件过大')
    expect(reason).toContain(formatBytes(PREVIEW_TEXT_MAX_BYTES))
  })

  it('无扩展名与常规源码文件放行', () => {
    expect(textPreviewRejectReason('Makefile', 100)).toBeNull()
    expect(textPreviewRejectReason('src/main.rs', 100)).toBeNull()
  })

  it('size 缺失（stat 失败路径）不拦大小', () => {
    expect(textPreviewRejectReason('a.txt')).toBeNull()
  })
})

describe('binaryPreviewRejectReason（office/图片 base64 通道）', () => {
  it('大小等于二进制上限放行，超出拒绝', () => {
    expect(binaryPreviewRejectReason(PREVIEW_BINARY_MAX_BYTES)).toBeNull()
    const reason = binaryPreviewRejectReason(PREVIEW_BINARY_MAX_BYTES + 1)
    expect(reason).toContain('文件过大')
    expect(reason).toContain(formatBytes(PREVIEW_BINARY_MAX_BYTES))
  })

  it('size 缺失不拦', () => {
    expect(binaryPreviewRejectReason(undefined)).toBeNull()
  })
})

describe('上限常量与后端对齐', () => {
  it('文本 20MB（= 未公开的设计文档 §14.3 编辑器打开模式阈值）/ 二进制 11MiB（内存峰值约束）', () => {
    expect(PREVIEW_TEXT_MAX_BYTES).toBe(20 * 1024 * 1024)
    expect(PREVIEW_BINARY_MAX_BYTES).toBe(11 * 1024 * 1024)
  })
})

describe('formatBytes', () => {
  it('三级人性化', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2 KB')
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB')
  })
})

// ── fsApi.readChunk 封装（未公开的设计文档 §7：参数透传 + binary 交付）──
// 纯 mock 层测试：验证封装的参数组装（includeStat/encoding/expect 可选项）
// 与 {result, binary} 展开契约；帧层解析由 client.spec 的二进制帧用例覆盖

import { vi } from 'vitest'

vi.mock('../client', () => ({
  rpcClient: {
    callBinary: vi.fn(async (_t: string, _m: string, params: any) => ({
      result: { offset: params.offset, length: params.length, size: 100, eof: true },
      binary: new Uint8Array([1, 2, 3]),
    })),
  },
}))

describe('fsApi.readChunk 封装（参数透传与 binary 交付）', () => {
  it('透传 offset/length 与可选项，展开 result 并携带 binary', async () => {
    const { fsApi } = await import('../fs')
    const { rpcClient } = await import('../client')
    const r = await fsApi.readChunk('a.bin', {
      offset: 3,
      length: 8,
      includeStat: true,
      encoding: 'gbk',
      expect: { size: 100 },
    })
    expect(r.offset).toBe(3)
    expect(r.eof).toBe(true)
    expect(Array.from(r.binary!)).toEqual([1, 2, 3])
    const params = (rpcClient.callBinary as any).mock.calls[0][2]
    expect(params.includeStat).toBe(true)
    expect(params.encoding).toBe('gbk')
    expect(params.expect).toEqual({ size: 100 })
  })

  it('缺省可选项不进 params（后端默认行为）', async () => {
    const { fsApi } = await import('../fs')
    const { rpcClient } = await import('../client')
    ;(rpcClient.callBinary as any).mockClear()
    await fsApi.readChunk('a.bin', { offset: 0, length: 4 })
    const params = (rpcClient.callBinary as any).mock.calls[0][2]
    expect(params.includeStat).toBeUndefined()
    expect(params.encoding).toBeUndefined()
    expect(params.expect).toBeUndefined()
  })
})
