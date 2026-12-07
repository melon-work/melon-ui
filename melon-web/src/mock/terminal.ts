// #core-terminal Mock 处理器
//
// 设计依据：未公开的设计文档 §6.1
// 修正：设计文档的 mock 用 btoa(unescape(encodeURIComponent(...))) 老式 hack（对非 UTF-8 字节抛错），
//      正文已明确禁止。这里统一用 @/api/terminal 的 bytesToBase64（字节级，兼容任意字节）。

import { bytesToBase64, base64ToBytes } from '@/api/terminal'

// 模拟命令输出（输入命令 → 预设输出行）
const MOCK_COMMANDS: Record<string, string[]> = {
  ls: ['Cargo.toml', 'src/', 'tests/', 'README.md', '.gitignore'],
  pwd: ['/home/user/project'],
  'cargo build': [
    '   Compiling melon-sys v0.1.0 (/home/user/project)',
    '    Finished dev [unoptimized + debuginfo] target(s) in 2.34s',
  ],
  'cargo test': [
    'running 12 tests',
    'test tests::it_works ... ok',
    'test tests::another_test ... ok',
    '',
    'test result: ok. 12 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out',
  ],
  'cargo run': [
    '   Compiling melon-sys v0.1.0 (/home/user/project)',
    '    Finished dev [unoptimized + debuginfo] target(s) in 1.23s',
    '     Running `target/debug/melon-sys`',
    '[INFO] Server started on 127.0.0.1:9001',
  ],
  'cargo clean': ['Removed 128 files, 45.6MB'],
  'echo hello': ['hello'],
}

interface MockSession {
  cwd: string
  shell: string
  createdAt: number
}

let mockSessionCounter = 0
const mockSessions = new Map<string, MockSession>()

// Mock 通知回调：TerminalView 通过 onTerminalData 订阅，Mock 模式下由 client.ts 桥接
const mockTerminalDataCallbacks = new Set<(params: { sessionId: string; data: string }) => void>()

function emitMockTerminalData(sessionId: string, data: string): void {
  const encoded = bytesToBase64(new TextEncoder().encode(data))
  for (const cb of mockTerminalDataCallbacks) {
    cb({ sessionId, data: encoded })
  }
}

/** 订阅 Mock 终端输出（client.ts 在 Mock 模式下桥接到 dispatchNotification） */
export function subscribeMockTerminalData(
  callback: (params: { sessionId: string; data: string }) => void,
): () => void {
  mockTerminalDataCallbacks.add(callback)
  return () => mockTerminalDataCallbacks.delete(callback)
}

export function createMock(params: any): { sessionId: string } {
  const sessionId = `mock-term-${++mockSessionCounter}`
  mockSessions.set(sessionId, {
    cwd: params?.cwd || '/mock/project',
    shell: params?.shell || 'bash',
    createdAt: Date.now(),
  })

  // 延迟发送欢迎提示 + 提示符
  setTimeout(() => {
    const welcome = `${params?.shell || 'bash'}: 欢迎使用 Mock 终端\r\n$ `
    emitMockTerminalData(sessionId, welcome)
  }, 100)

  return { sessionId }
}

export function writeMock(params: any): Record<string, never> {
  const { sessionId, data } = params
  if (!mockSessions.has(sessionId)) return {}

  // 解码 Base64 获取用户输入（字节级）
  let input: string
  try {
    input = new TextDecoder().decode(base64ToBytes(data))
  } catch {
    input = data
  }

  const trimmed = input.trim()

  // 空输入（仅回车）→ 仅回显提示符
  if (trimmed === '') {
    setTimeout(() => emitMockTerminalData(sessionId, '\n$ '), 50)
    return {}
  }

  const lines = MOCK_COMMANDS[trimmed]
  if (lines) {
    // 逐行输出，模拟编译延迟
    let delay = 120
    for (const line of lines) {
      setTimeout(() => emitMockTerminalData(sessionId, line + '\n'), delay)
      delay += 90
    }
    setTimeout(() => emitMockTerminalData(sessionId, '$ '), delay)
  } else {
    setTimeout(() => {
      emitMockTerminalData(sessionId, `bash: ${trimmed}: command not found\n$ `)
    }, 100)
  }

  return {}
}

export function resizeMock(): Record<string, never> {
  return {}
}

export function killMock(params: any): Record<string, never> {
  mockSessions.delete(params?.sessionId)
  return {}
}

export function listMock(): { sessions: any[] } {
  return {
    sessions: Array.from(mockSessions.entries()).map(([id, s]) => ({
      sessionId: id,
      shell: s.shell,
      cwd: s.cwd,
      pid: null,
      createdAt: s.createdAt,
      isAlive: true,
    })),
  }
}
