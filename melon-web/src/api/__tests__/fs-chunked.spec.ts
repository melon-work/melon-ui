// 分块传输封装单测（架构 08 批次 6：uploadFile/downloadFile/saveFile）
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// 统一 mock rpcClient：call 与 callBinary 共享调用记录与预设
const h = vi.hoisted(() => {
  const calls: Array<{ method: string; params: any; binary?: Uint8Array }> = []
  let handlers: Record<string, (p: any, b?: Uint8Array) => any> = {}
  return {
    calls,
    setHandlers: (x: Record<string, (p: any, b?: Uint8Array) => any>) => { handlers = x },
    getHandler: (m: string) => handlers[m],
  }
})
vi.mock('../client', () => ({
  rpcClient: {
    call: vi.fn(async (_t: string, method: string, params: any) => {
      h.calls.push({ method, params })
      const fn = h.getHandler(method)
      if (!fn) throw new Error(`no mock handler: ${method}`)
      return fn(params)
    }),
    callBinary: vi.fn(async (_t: string, method: string, params: any, binary?: Uint8Array) => {
      h.calls.push({ method, params, binary })
      const fn = h.getHandler(method)
      if (!fn) throw new Error(`no mock handler: ${method}`)
      const out = fn(params, binary)
      return out && out.result !== undefined ? out : { result: out, binary: undefined }
    }),
  },
}))

import { uploadFile, downloadFile, saveFile } from '../fs'

let origSlice: typeof Blob.prototype.slice | null = null
beforeEach(() => {
  h.calls.length = 0
})
afterEach(() => {
  if (origSlice) {
    Blob.prototype.slice = origSlice as typeof Blob.prototype.slice
    origSlice = null
  }
})

describe('uploadFile（分块上传封装）', () => {
  it('begin → 多块 chunk → commit；进度回调推进', async () => {
    const progress: number[] = []
    h.setHandlers({
      'fs/uploadBegin': () => ({ uploadId: 'u1', chunkSize: 4, expiresIn: 3600 }),
      'fs/uploadChunk': (p: any) => ({ offset: p.offset, length: p.length, received: p.offset + p.length }),
      'fs/uploadCommit': () => ({ path: '/a.bin', size: 10, modified: 1 }),
    })
    const data = new Uint8Array(10)
    // jsdom Blob.slice 无 arrayBuffer——直接给 Blob 原型打桩（同路径单点）
    origSlice = Blob.prototype.slice
    Blob.prototype.slice = function (this: Blob, start?: number, end?: number) {
      const sliced = (origSlice as typeof Blob.prototype.slice).call(this, start, end)
      ;(sliced as any).arrayBuffer = async () => {
        const ab = new ArrayBuffer((end ?? this.size) - (start ?? 0))
        new Uint8Array(ab).set(data.subarray(start ?? 0, end ?? data.length))
        return ab
      }
      return sliced
    }
    const result = await uploadFile('/a.bin', new Blob([data]), {
      chunkSize: 4,
      onProgress: (r) => progress.push(r),
    })
    expect(result.size).toBe(10)
    const ops = h.calls.map((c) => c.method)
    expect(ops[0]).toBe('fs/uploadBegin')
    expect(ops.filter((m) => m === 'fs/uploadChunk').length).toBe(3) // 4+4+2
    expect(ops[ops.length - 1]).toBe('fs/uploadCommit')
    expect(progress[progress.length - 1]).toBe(10)
  })
})

describe('downloadFile（分块下载封装）', () => {
  it('首块 includeStat → expect 携带 → 拼装完整字节', async () => {
    const full = new Uint8Array(6)
    for (let i = 0; i < 6; i++) full[i] = i
    h.setHandlers({
      'fs/readChunk': (p: any) => {
        const offset = p.offset as number
        const length = p.length as number
        return {
          result: { offset, length, size: 6, modified: 42, eof: offset + length >= 6 },
          binary: full.slice(offset, offset + length),
        }
      },
    })
    const dl = await downloadFile('/f.bin', { chunkSize: 4 })
    expect(Array.from(dl.bytes)).toEqual([0, 1, 2, 3, 4, 5])
    const first = h.calls.find((c) => c.method === 'fs/readChunk')
    expect(first?.params?.includeStat).toBe(true)
    const second = h.calls.filter((c) => c.method === 'fs/readChunk')[1]
    expect(second?.params?.expect).toEqual({ size: 6, modified: 42 })
  })
})

describe('saveFile（writeChunk 保存封装）', () => {
  it('小文件单块 done 一次 RPC', async () => {
    let captured: any
    h.setHandlers({
      'fs/writeChunk': (p: any, b?: Uint8Array) => {
        captured = { params: p, binary: b }
        return { result: { path: '/s.txt', size: p.size, modified: 99 } }
      },
    })
    const r = await saveFile('/s.txt', 'hello', { encoding: 'utf-8', overwrite: true })
    expect(r.size).toBe(5)
    expect(captured.params.done).toBe(true)
    expect(captured.params.encoding).toBe('utf-8')
    expect(captured.params.length).toBe(5)
    expect(new TextDecoder().decode(captured.binary)).toBe('hello')
  })

  it('大文件：首块创建+中间块+末块串行 done 拿 result', async () => {
    h.setHandlers({
      'fs/writeChunk': (p: any) => {
        if (p.done) return { result: { path: '/big.txt', size: 100, modified: 1 } }
        return { offset: p.offset, length: p.length, received: p.offset + p.length }
      },
    })
    const progress: number[] = []
    const r = await saveFile('/big.txt', 'x'.repeat(100), { chunkSize: 40, onProgress: (rec) => progress.push(rec) })
    expect(r.path).toBe('/big.txt')
    const dones = h.calls.filter((c) => c.method === 'fs/writeChunk' && c.params?.done)
    expect(dones.length).toBe(1)
    expect(dones[0]?.params?.offset).toBe(80)
    expect(progress[progress.length - 1]).toBe(100)
  })

  it('-32017（后端重启）→ 换新 sessionId 整体重试一次', async () => {
    let attempt = 0
    h.setHandlers({
      'fs/writeChunk': () => {
        attempt++
        if (attempt === 1) {
          const e: any = new Error('session lost')
          e.code = -32017
          throw e
        }
        return { result: { path: '/r.txt', size: 3, modified: 1 } }
      },
    })
    const r = await saveFile('/r.txt', 'abc')
    expect(r.path).toBe('/r.txt')
    expect(attempt).toBe(2)
    const sids = h.calls.filter((c) => c.method === 'fs/writeChunk').map((c) => c.params?.sessionId)
    expect(sids[0]).not.toBe(sids[1])
  })
})
