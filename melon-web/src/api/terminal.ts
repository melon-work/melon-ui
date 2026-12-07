// #core-terminal API 封装
//
// 设计依据：未公开的设计文档 §1.1 + 未公开的设计文档 §6.1
//
// 终端 I/O 通过 Base64 传输（字节级），保留任意字节（ANSI 转义、非 UTF-8）。
// 编解码工具（bytesToBase64 / base64ToBytes）刻意避免 btoa(unescape(encodeURIComponent)) 老式 hack
// —— 它对非 UTF-8 字节会抛错。这里用 Uint8Array ↔ binary string，把原始字节交给 xterm.js 渲染。

import { rpcClient } from './client'

export const terminalApi = {
  /** 创建终端会话。交互终端只传 cwd（TerminalView 用）；任务执行传 command/args（#core-task 用） */
  create: (options?: {
    shell?: string
    cwd?: string
    command?: string
    args?: string[]
    env?: Record<string, string>
    size?: { cols: number; rows: number }
  }) =>
    rpcClient.call('#core-terminal', 'terminal/create', {
        shell: options?.shell,
        cwd: options?.cwd,
        command: options?.command,
        args: options?.args,
        env: options?.env,
        size: options?.size || { cols: 80, rows: 24 },
      }),

  /** 向终端写入数据（data 为已 Base64 编码的字节串） */
  write: (sessionId: string, data: string) =>
    rpcClient.call('#core-terminal', 'terminal/write', { sessionId, data }),

  /** 调整终端尺寸 */
  resize: (sessionId: string, cols: number, rows: number) =>
    rpcClient.call('#core-terminal', 'terminal/resize', { sessionId, cols, rows }),

  /** 终止终端会话 */
  kill: (sessionId: string) =>
    rpcClient.call('#core-terminal', 'terminal/kill', { sessionId }),

  /** 列出所有活跃会话 */
  list: () => rpcClient.call('#core-terminal', 'terminal/list', {}),
}

// ── 字节级 Base64 工具（兼容任意字节，不用 btoa(unescape) 老式 hack） ──

/** Uint8Array → Base64 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

/** Base64 → Uint8Array（保留原始字节，不做 UTF-8 解码；交给 xterm.js 渲染） */
export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

// ── 通知订阅辅助 ──

/** 订阅终端输出数据（后端 PTY → Base64 → notification） */
export function onTerminalData(
  handler: (params: { sessionId: string; data: string }) => void,
): () => void {
  return rpcClient.onNotification('terminal/onData', (params) => {
    handler(params as { sessionId: string; data: string })
  })
}

/** 订阅终端退出事件 */
export function onTerminalExit(
  handler: (params: { sessionId: string; exitCode: number | null }) => void,
): () => void {
  return rpcClient.onNotification('terminal/onExit', (params) => {
    handler(params as { sessionId: string; exitCode: number | null })
  })
}
