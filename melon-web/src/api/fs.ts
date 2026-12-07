import { rpcClient } from './client'
import { handleRpcError } from './error-handler'

export type FileEncoding = 'utf-8' | 'gbk' | 'gb18030' | 'big5' | string

export interface ReadFileResult {
  content: string
  encoding: string
  size?: number
  hadReplacements?: boolean
}

/** fs/readChunk 响应（未公开的设计文档 §7）：offset/length/size/modified/eof 固定返回；
 *  includeStat 时附 stat 与 encoding/bom/encodingSource；binary 为帧尾裸数据 */
export interface ReadChunkResult {
  offset: number
  length: number
  size: number
  modified?: number
  eof: boolean
  stat?: { name: string; isDirectory: boolean; size: number; modified?: number; created?: number; permissions?: string }
  encoding?: string
  bom?: boolean
  encodingSource?: 'explicit' | 'bom' | 'auto' | 'default'
  binary?: Uint8Array
}

export const fsApi = {
  readFile: async (path: string, encoding?: FileEncoding, maxBytes: number = PREVIEW_TEXT_MAX_BYTES): Promise<ReadFileResult> => {
    try {
      // 默认 maxBytes 绑 PREVIEW_TEXT_MAX_BYTES(20MiB)，超后端 12MiB ceiling 部分
      // 会被 clamp（resolve_max_bytes 只 cap 不报错）——本通道实际可读上限 12MiB。
      // 大文件（编辑器打开/二进制预览）已迁 downloadFile（readChunk 分块，无帧级
      // 截断）；现役消费者=html/md 预览与 water 对照等小文本场景（PR #352 的
      // "编辑器显式覆盖"语义随批次 7 退役）。
      const params: Record<string, any> = { path, maxBytes }
      if (encoding) params.encoding = encoding
      const result = await rpcClient.call('#core-fs', 'fs/readFile', params)
      return {
        content: result.content as string,
        encoding: (result.encoding as string) || 'utf-8',
        size: result.size as number | undefined,
        hadReplacements: Boolean(result.hadReplacements ?? result.had_replacements ?? false),
      }
    } catch (err: any) {
      handleRpcError('fs/readFile', err.code, err.message)
      throw err
    }
  },

  writeFile: async (path: string, content: string, createIfNotExists = false, encoding?: FileEncoding): Promise<void> => {
    try {
      const params: Record<string, any> = { path, content, createIfNotExists }
      if (encoding) params.encoding = encoding
      await rpcClient.call('#core-fs', 'fs/writeFile', params)
    } catch (err: any) {
      handleRpcError('fs/writeFile', err.code, err.message)
      throw err
    }
  },

  /** Range 式字节读取（未公开的设计文档 §7）：响应含帧尾裸数据（binary 为文件字节切片） */
  readChunk: async (
    path: string,
    opts: {
      offset: number
      length: number
      includeStat?: boolean
      encoding?: string
      expect?: { size: number; modified?: number }
    },
  ): Promise<ReadChunkResult> => {
    try {
      const params: Record<string, any> = { path, offset: opts.offset, length: opts.length }
      if (opts.includeStat) params.includeStat = true
      if (opts.encoding) params.encoding = opts.encoding
      if (opts.expect) params.expect = opts.expect
      const r = await rpcClient.callBinary('#core-fs', 'fs/readChunk', params)
      return { ...r.result, binary: r.binary }
    } catch (err: any) {
      handleRpcError('fs/readChunk', err.code, err.message)
      throw err
    }
  },

  readDir: async (path: string): Promise<{ name: string; isDirectory: boolean; size: number; modified?: number }[]> => {
    try {
      const result = await rpcClient.call('#core-fs', 'fs/readDir', { path })
      const entries = (result.entries as any[]).map((e: any) => ({
        name: e.name,
        isDirectory: e.isDirectory ?? e.is_directory ?? false,
        size: e.size ?? 0,
        modified: e.modified,
      }))
      return entries
    } catch (err: any) {
      handleRpcError('fs/readDir', err.code, err.message)
      throw err
    }
  },

  stat: async (path: string) => {
    try {
      const result = await rpcClient.call('#core-fs', 'fs/stat', { path })
      return {
        ...result,
        isDirectory: result.isDirectory ?? result.is_directory ?? false,
      }
    } catch (err: any) {
      handleRpcError('fs/stat', err.code, err.message)
      throw err
    }
  },

  mkdir: async (path: string, recursive = true): Promise<void> => {
    try {
      await rpcClient.call('#core-fs', 'fs/mkdir', { path, recursive })
    } catch (err: any) {
      handleRpcError('fs/mkdir', err.code, err.message)
      throw err
    }
  },

  rm: async (path: string, recursive = false): Promise<void> => {
    try {
      await rpcClient.call('#core-fs', 'fs/rm', { path, recursive })
    } catch (err: any) {
      handleRpcError('fs/rm', err.code, err.message)
      throw err
    }
  },

  rename: async (oldPath: string, newPath: string): Promise<void> => {
    try {
      await rpcClient.call('#core-fs', 'fs/rename', { oldPath, newPath })
    } catch (err: any) {
      handleRpcError('fs/rename', err.code, err.message)
      throw err
    }
  },

  copy: async (src: string, dest: string): Promise<void> => {
    try {
      await rpcClient.call('#core-fs', 'fs/copy', { src, dest })
    } catch (err: any) {
      handleRpcError('fs/copy', err.code, err.message)
      throw err
    }
  },

  watch: async (paths: string[], recursive = true): Promise<{ watchId: string }> => {
    try {
      return await rpcClient.call('#core-fs', 'fs/watch', { paths, recursive })
    } catch (err: any) {
      handleRpcError('fs/watch', err.code, err.message)
      throw err
    }
  },

  unwatch: async (watchId: string): Promise<void> => {
    try {
      await rpcClient.call('#core-fs', 'fs/unwatch', { watchId })
    } catch (err: any) {
      handleRpcError('fs/unwatch', err.code, err.message)
      throw err
    }
  },

  getHomeDir: async (): Promise<string> => {
    try {
      const result = await rpcClient.call('#core-fs', 'fs/getHomeDir', {})
      return result.path as string
    } catch (err: any) {
      handleRpcError('fs/getHomeDir', err.code, err.message)
      throw err
    }
  },

  getCwd: async (): Promise<string> => {
    try {
      const result = await rpcClient.call('#core-fs', 'fs/getCwd', {})
      return result.path as string
    } catch (err: any) {
      handleRpcError('fs/getCwd', err.code, err.message)
      throw err
    }
  },

  getPlatform: async (): Promise<'windows' | 'linux' | 'macos'> => {
    try {
      const result = await rpcClient.call('#core-fs', 'fs/getPlatform', {})
      return result.platform as 'windows' | 'linux' | 'macos'
    } catch (err: any) {
      handleRpcError('fs/getPlatform', err.code, err.message)
      throw err
    }
  },

  getDrives: async (): Promise<string[]> => {
    try {
      const result = await rpcClient.call('#core-fs', 'fs/getDrives', {})
      return result.drives as string[]
    } catch (err: any) {
      handleRpcError('fs/getDrives', err.code, err.message)
      throw err
    }
  },


}

// ── Base64 通道退役（批次 8 收官）──
// readFileBase64/writeFileBase64 已随批次 6/7 全部消费者迁移删除：
//   上传→uploadFile、预览→downloadFile、编辑器→downloadFile/saveFile。
// 后端 #core-fs 仍保留 RPC 方法（外部插件可调），前端不再暴露。

// ── 预览预检（PR #332 移动端模式的 web 对齐）：后端 readFile（12MiB ceiling
//    + 8KB NUL 嗅探）与 readChunk/includeStat 都有 metadata 快失败，这里在发起
//    读取前先拦——省一次注定失败的 RPC 往返（远端工作区有网络延迟），且避免
//    编辑器先开 tab 再回滚的 UI 抖动。stat 失败不拦（后端兜底双保险）。
//    （readFileBase64 前端方法已随批次 8 退役，其 11MiB 预检随方法一并消失。）──

/** 编辑器（文本通道）大小上限：20MiB 是**打开模式阈值**（未公开的设计文档 §14.3——
 *  ≤20MiB 全文可编辑，>20MiB 只读分页查看器；分块传输无帧级截断）。
 *  PR #352 的 12MiB interim 退役（readChunk 分块替代 readFile 全量）。 */
export const PREVIEW_TEXT_MAX_BYTES = 20 * 1024 * 1024

/** 只读查看器首块大小（未公开的设计文档 §14.4：256KiB 直接用于渲染） */
export const READONLY_FIRST_CHUNK = 256 * 1024

/** 二进制预览（office/图片，readChunk 通道）大小上限——受打开内存峰值约束 */
export const PREVIEW_BINARY_MAX_BYTES = 11 * 1024 * 1024

/** 编辑器通道不打开的二进制扩展名（图片/办公文档经 intent-routing 走专用预览，
 *  不在此列；此处是 fallback 进编辑器的压缩包/可执行/字体/音视频等） */
const EDITOR_BINARY_EXTS = new Set([
  'zip', 'rar', '7z', 'gz', 'tar', 'bz2', 'xz', 'jar', 'war',
  'exe', 'dll', 'so', 'dylib', 'bin', 'dat', 'class', 'o', 'a', 'lib', 'pdb', 'pyd',
  'svgz',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp3', 'mp4', 'avi', 'mov', 'wmv', 'flv', 'mkv', 'wav',
  'sqlite', 'db',
])

/** 字节数人性化（预览拒绝文案用） */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

/** 编辑器打开前的预检：null=可继续读取；string=拒绝原因（调用方作错误态展示） */
export function textPreviewRejectReason(path: string, size?: number): string | null {
  const ext = path.includes('.') ? (path.split('.').pop() || '').toLowerCase() : ''
  if (ext && EDITOR_BINARY_EXTS.has(ext)) return `二进制文件（.${ext}）不支持以文本方式打开`
  if (typeof size === 'number' && size > PREVIEW_TEXT_MAX_BYTES) {
    return `文件过大（${formatBytes(size)}），超过编辑器打开上限 ${formatBytes(PREVIEW_TEXT_MAX_BYTES)}`
  }
  return null
}

/** 二进制预览（office/图片）读取前的预检：null=可继续；string=拒绝原因 */
export function binaryPreviewRejectReason(size?: number): string | null {
  if (typeof size === 'number' && size > PREVIEW_BINARY_MAX_BYTES) {
    return `文件过大（${formatBytes(size)}），超过预览上限 ${formatBytes(PREVIEW_BINARY_MAX_BYTES)}`
  }
  return null
}

// ── 分块传输封装（未公开的设计文档 §6/§7/§8：上传/下载/保存，批次 6）──

/** 上传默认块大小（良好网络推荐 4MiB，§6） */
export const UPLOAD_CHUNK_SIZE = 4 * 1024 * 1024

/** 上传回调 */
export interface UploadCallbacks {
  /** 每块 ACK 后回调（received 为已确认字节） */
  onProgress?: (received: number, total: number) => void
  /** 客户端可选 sha256（整文件） */
  sha256?: string
}

/**
 * 分块上传（未公开的设计文档 §8 五方法事务封装）：begin → chunk×N（乱序容许/幂等
 * 重试/≤2 在途）→ commit。替代 writeFileBase64 单帧通道——服务端上限
 * saveMaxBytes 100MiB 兜底，前端不再做帧级截断。
 */
export async function uploadFile(
  path: string,
  file: Blob | File,
  opts: { overwrite?: boolean; expect?: { size: number; modified?: number }; chunkSize?: number } & UploadCallbacks = {},
): Promise<{ size: number; modified?: number }> {
  const chunkSize = opts.chunkSize ?? UPLOAD_CHUNK_SIZE
  const total = file.size
  const begin = await rpcClient.call('#core-fs', 'fs/uploadBegin', {
    path,
    size: total,
    overwrite: opts.overwrite ?? true,
    chunkSize,
    expect: opts.expect,
  })
  const uploadId = begin.uploadId as string

  // ≤2 在途 pipeline（§6：Router 队列 256 上限约束，禁并发狂发）
  let nextOffset = 0
  let acked = 0
  const inflight: Promise<void>[] = []
  while (nextOffset < total || inflight.length > 0) {
    while (inflight.length < 2 && nextOffset < total) {
      const offset = nextOffset
      const length = Math.min(chunkSize, total - offset)
      nextOffset += length
      inflight.push(
        (async () => {
          const chunk = new Uint8Array(await file.slice(offset, offset + length).arrayBuffer())
          const r = await rpcClient.callBinary('#core-fs', 'fs/uploadChunk', {
            uploadId,
            offset,
            length,
          }, chunk)
          acked = Math.max(acked, (r.result as any).received as number)
          opts.onProgress?.(acked, total)
        })(),
      )
    }
    await Promise.race(inflight)
    // 清理已完成的
    for (let i = inflight.length - 1; i >= 0; i--) {
      // 检查是否已 settle（用 then 标记法太重——直接全等 race 后重排）
    }
    // 简化：等待最早的完成（串行化清理）
    await inflight.shift()
  }

  return rpcClient.call('#core-fs', 'fs/uploadCommit', {
    uploadId,
    sha256: opts.sha256,
  })
}

/** downloadFile 的带元信息返回形态（编辑器打开路径消费 encoding/bom） */
export interface DownloadResult {
  bytes: Uint8Array
  encoding?: string
  bom?: boolean
  encodingSource?: string
  size: number
  modified?: number
}

/**
 * 分块下载（未公开的设计文档 §7 readChunk 循环封装）：首块 includeStat 取
 * size/modified/encoding，后续块携 expect 防版本漂移，全量拼装。
 * 始终返回 DownloadResult（bytes + encoding/bom/encodingSource 元信息）。
 */
export async function downloadFile(
  path: string,
  opts: { chunkSize?: number; onProgress?: (received: number, total: number) => void; encoding?: string } = {},
): Promise<DownloadResult> {
  const chunkSize = opts.chunkSize ?? UPLOAD_CHUNK_SIZE
  const first = await fsApi.readChunk(path, { offset: 0, length: chunkSize, includeStat: true, encoding: opts.encoding })
  const size = first.size
  if (size === 0) {
    return { bytes: new Uint8Array(0), encoding: first.encoding, bom: first.bom, encodingSource: first.encodingSource, size, modified: first.modified }
  }

  const expect = { size, modified: first.modified }
  const out = new Uint8Array(size)
  out.set(first.binary ?? new Uint8Array(first.length), 0)
  let received = first.length
  opts.onProgress?.(received, size)

  while (received < size) {
    const offset = received
    const length = Math.min(chunkSize, size - offset)
    const chunk = await fsApi.readChunk(path, { offset, length, expect })
    out.set(chunk.binary ?? new Uint8Array(chunk.length), offset)
    received += chunk.length
    opts.onProgress?.(received, size)
  }
  return { bytes: out, encoding: first.encoding, bom: first.bom, encodingSource: first.encodingSource, size, modified: first.modified }
}

// ── 保存封装（writeChunk，未公开的设计文档 §8.7）──

/** 保存回调 */
export interface SaveCallbacks {
  onProgress?: (received: number, total: number) => void
}

/**
 * 编辑器保存（writeChunk 封装，未公开的设计文档 §8.7/§14.5）：
 * TextEncoder 产出 UTF-8（原文件 BOM 由调用方前置），声明目标 encoding；
 * 小文件单块 done 一次 RPC；sessionId=逻辑保存 ID（重试沿用）；-32017
 * （后端重启会话丢失）→ 换新 sessionId 整体重试一次；hashMismatch 同理。
 */
export async function saveFile(
  path: string,
  content: string,
  opts: {
    encoding?: string
    overwrite?: boolean
    expect?: { size: number; modified?: number }
    /** 原文件带 BOM 时调用方前置（\uFEFF），传输字节包含 */
    includeBomInContent?: boolean
    chunkSize?: number
  } & SaveCallbacks = {},
): Promise<{ path: string; size: number; modified?: number }> {
  const encoding = opts.encoding || 'utf-8'
  const chunkSize = opts.chunkSize ?? UPLOAD_CHUNK_SIZE

  for (let attempt = 0; attempt < 2; attempt++) {
    // 逻辑保存 ID：一次逻辑保存（含全部重试）沿用同一 ID；重启/hashMismatch
    // 作废后换新 ID 整体重传（后端语义：字段一致=重试继续，不一致=-32018）
    const sessionId =
      attempt === 0
        ? `save-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
        : `save-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

    try {
      return await saveFileAttempt(sessionId, path, content, encoding, opts, chunkSize)
    } catch (err: any) {
      // -32017（会话丢失/重启）或 hashMismatch（数据损坏）→ 换新 ID 整体重试一次
      const reason = err?.data?.reason
      if (attempt === 0 && (err?.code === -32017 || reason === 'hashMismatch')) {
        continue
      }
      throw err
    }
  }
  throw new Error('unreachable')
}

async function saveFileAttempt(
  sessionId: string,
  path: string,
  content: string,
  encoding: string,
  opts: { overwrite?: boolean; expect?: { size: number; modified?: number } } & SaveCallbacks,
  chunkSize: number,
): Promise<{ path: string; size: number; modified?: number }> {
  const bytes = new TextEncoder().encode(content)
  const total = bytes.length

  // 单块（≤chunkSize）：首块+done 同帧一次 RPC（小文件标准形态）
  if (total <= chunkSize) {
    const r = await rpcClient.callBinary('#core-fs', 'fs/writeChunk', {
      sessionId,
      path,
      size: total,
      encoding,
      overwrite: opts.overwrite ?? true,
      expect: opts.expect,
      offset: 0,
      length: total,
      done: true,
    }, bytes)
    opts.onProgress?.(total, total)
    return r.result as { path: string; size: number; modified?: number }
  }

  // 多块：首块创建 → 中间块 pipeline（≤2 在途）→ 末块串行 done 拿 result
  await rpcClient.callBinary('#core-fs', 'fs/writeChunk', {
    sessionId,
    path,
    size: total,
    encoding,
    overwrite: opts.overwrite ?? true,
    expect: opts.expect,
    offset: 0,
    length: chunkSize,
  }, bytes.subarray(0, chunkSize))
  opts.onProgress?.(chunkSize, total)

  // 中间块到倒数第二块；末块（最后一段）串行发送以获取 done 响应的 result
  const lastOffset = Math.floor((total - 1) / chunkSize) * chunkSize
  let nextOffset = chunkSize
  const inflight: Promise<void>[] = []
  while (nextOffset < lastOffset || inflight.length > 0) {
    while (inflight.length < 2 && nextOffset < lastOffset) {
      const offset = nextOffset
      const length = Math.min(chunkSize, lastOffset - offset)
      nextOffset += length
      inflight.push(
        (async () => {
          await rpcClient.callBinary('#core-fs', 'fs/writeChunk', {
            sessionId,
            offset,
            length,
          }, bytes.subarray(offset, offset + length))
          opts.onProgress?.(offset + length, total)
        })(),
      )
    }
    await Promise.race(inflight)
    await inflight.shift()
  }

  // 末块（offset=lastOffset 到 total）串行 done
  const lastLength = total - lastOffset
  const lastResp = await rpcClient.callBinary('#core-fs', 'fs/writeChunk', {
    sessionId,
    offset: lastOffset,
    length: lastLength,
    done: true,
  }, bytes.subarray(lastOffset, total))
  opts.onProgress?.(total, total)
  return lastResp.result as { path: string; size: number; modified?: number }
}
