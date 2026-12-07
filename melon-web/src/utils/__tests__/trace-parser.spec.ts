import { describe, it, expect, vi, beforeEach } from 'vitest'

// trace-parser 顶部 import fsApi → client → mock 注册中心；单测只关心 stat 行为，整体 mock。
vi.mock('@/api/fs', () => ({
  fsApi: {
    stat: vi.fn(),
  },
}))

import { fsApi } from '@/api/fs'
import { onCmdAction } from '@/composables/useEventBus'
import {
  findTraceMatches,
  resolveTraceTarget,
  jumpToTrace,
  type TraceMatch,
} from '../trace-parser'

/** 断言辅助：命中区间切回源文本必须包含 path 与行号（锚定 start/end 语义） */
function expectSliceContains(text: string, m: TraceMatch) {
  const slice = text.slice(m.start, m.end)
  expect(slice).toContain(m.path)
  expect(slice).toContain(String(m.line))
  if (m.column !== undefined) {
    expect(slice).toContain(`${m.path}:${m.line}:${m.column}`)
  } else {
    expect(slice).toContain(`${m.path}:${m.line}`)
  }
}

describe('findTraceMatches（§1.1 模式表）', () => {
  it('命中 rust panic 相对路径（含 new panic 格式行尾冒号容忍）', () => {
    const text = `thread 'main' panicked at src/lib.rs:5:9:\nassertion failed`
    const matches = findTraceMatches(text)
    expect(matches).toHaveLength(1)
    expect(matches[0].path).toBe('src/lib.rs')
    expect(matches[0].line).toBe(5)
    expect(matches[0].column).toBe(9)
    expectSliceContains(text, matches[0])
  })

  it('命中 rust panic 绝对路径', () => {
    const text = 'panicked at /abs/path/main.rs:1:1'
    const matches = findTraceMatches(text)
    expect(matches).toHaveLength(1)
    expect(matches[0].path).toBe('/abs/path/main.rs')
    expect(matches[0].line).toBe(1)
    expect(matches[0].column).toBe(1)
  })

  it('命中 rust panic Windows 盘符路径', () => {
    const text = 'panicked at E:\\proj\\src\\main.rs:3:7'
    const matches = findTraceMatches(text)
    expect(matches).toHaveLength(1)
    expect(matches[0].path).toBe('E:\\proj\\src\\main.rs')
    expect(matches[0].line).toBe(3)
    expect(matches[0].column).toBe(7)
  })

  it('命中 rustc/cargo --> 诊断箭头', () => {
    const text = 'error: expected one of `!` or `::`\n  --> src/main.rs:2:5'
    const matches = findTraceMatches(text)
    expect(matches).toHaveLength(1)
    expect(matches[0].path).toBe('src/main.rs')
    expect(matches[0].line).toBe(2)
    expect(matches[0].column).toBe(5)
    expectSliceContains(text, matches[0])
  })

  it('命中 JS 栈形态一：at fn (file.ts:12:34)', () => {
    const text = '    at doWork (app.ts:12:34)'
    const matches = findTraceMatches(text)
    expect(matches).toHaveLength(1)
    expect(matches[0].path).toBe('app.ts')
    expect(matches[0].line).toBe(12)
    expect(matches[0].column).toBe(34)
    expectSliceContains(text, matches[0])
  })

  it('命中 JS 栈形态二：at file.ts:12:34', () => {
    const text = '    at app.ts:12:34'
    const matches = findTraceMatches(text)
    expect(matches).toHaveLength(1)
    expect(matches[0].path).toBe('app.ts')
    expect(matches[0].line).toBe(12)
    expect(matches[0].column).toBe(34)
  })

  it('命中通用兜底 file.rs:1（无 column）', () => {
    const matches = findTraceMatches('see file.rs:1 for details')
    expect(matches).toHaveLength(1)
    expect(matches[0].path).toBe('file.rs')
    expect(matches[0].line).toBe(1)
    expect(matches[0].column).toBeUndefined()
  })

  it('命中通用兜底 file.rs:1:2（带 column）', () => {
    const matches = findTraceMatches('see file.rs:1:2 for details')
    expect(matches).toHaveLength(1)
    expect(matches[0].path).toBe('file.rs')
    expect(matches[0].line).toBe(1)
    expect(matches[0].column).toBe(2)
  })

  it('拒绝误报：example.com:80（com 不在白名单）', () => {
    expect(findTraceMatches('fetch http://example.com:80/x')).toHaveLength(0)
  })

  it('拒绝误报：localhost:5173（裸主机名无扩展名）', () => {
    expect(findTraceMatches('listening on localhost:5173')).toHaveLength(0)
  })

  it('拒绝误报：12:34:56（纯数字时间）', () => {
    expect(findTraceMatches('elapsed 12:34:56')).toHaveLength(0)
  })

  it('拒绝误报：v1.2.3:latest（tag 非行号）', () => {
    expect(findTraceMatches('pulled image v1.2.3:latest')).toHaveLength(0)
  })

  it('区间去重：panic 行不被兜底模式二次命中', () => {
    // 模式 1（panicked at）先命中锁定区间，模式 3（at 锚）与模式 4（file.rs:5:9 兜底）
    // 的重叠命中均让位 → 同一位置只返回一个 match
    const matches = findTraceMatches('panicked at src/lib.rs:5:9')
    expect(matches).toHaveLength(1)
    expect(matches[0].path).toBe('src/lib.rs')
  })

  it('同行多匹配（互不重叠的兜底命中各自返回）', () => {
    const text = 'error in a.rs:1:1 and b.ts:2:2'
    const matches = findTraceMatches(text)
    expect(matches).toHaveLength(2)
    expect(matches.map((m) => m.path)).toEqual(['a.rs', 'b.ts'])
    expect(matches.map((m) => m.line)).toEqual([1, 2])
    expect(matches.map((m) => m.column)).toEqual([1, 2])
    for (const m of matches) expectSliceContains(text, m)
  })
})

describe('resolveTraceTarget（§1.2 路径解析）', () => {
  beforeEach(() => {
    vi.mocked(fsApi.stat).mockReset()
    vi.mocked(fsApi.stat).mockResolvedValue({ isDirectory: false } as any)
  })

  it('绝对路径：stat 存在则返回（分隔符规范化为 /）', async () => {
    const m = findTraceMatches('panicked at E:\\proj\\src\\main.rs:3:7')[0]
    const r = await resolveTraceTarget(m, [])
    expect(r).toEqual({ filePath: 'E:/proj/src/main.rs', lineNumber: 3, column: 7 })
    expect(fsApi.stat).toHaveBeenCalledWith('E:/proj/src/main.rs')
  })

  it('绝对路径：stat 不存在（抛错）返回 null', async () => {
    vi.mocked(fsApi.stat).mockRejectedValue(new Error('文件不存在'))
    const m = findTraceMatches('panicked at /abs/main.rs:1:1')[0]
    expect(await resolveTraceTarget(m, [])).toBeNull()
  })

  it('相对路径：依序尝试 candidateRoots，第一个未命中第二个命中即返回', async () => {
    vi.mocked(fsApi.stat).mockImplementation(async (p: any) => {
      if (p === '/ws/src/lib.rs') return { isDirectory: false }
      throw new Error('文件不存在')
    })
    const m = findTraceMatches('panicked at src/lib.rs:5:9')[0]
    const r = await resolveTraceTarget(m, ['/other', '/ws'])
    expect(r).toEqual({ filePath: '/ws/src/lib.rs', lineNumber: 5, column: 9 })
    expect(fsApi.stat).toHaveBeenCalledTimes(2)
  })

  it('相对路径：命中目录（isDirectory）不算文件，继续尝试下一 root', async () => {
    vi.mocked(fsApi.stat).mockImplementation(async (p: any) => {
      if (p === '/a/src/x.ts') return { isDirectory: true }
      if (p === '/b/src/x.ts') return { isDirectory: false }
      throw new Error('文件不存在')
    })
    const m = findTraceMatches('see src/x.ts:1')[0]
    const r = await resolveTraceTarget(m, ['/a', '/b'])
    expect(r?.filePath).toBe('/b/src/x.ts')
  })

  it('相对路径：全部 root 未命中返回 null', async () => {
    vi.mocked(fsApi.stat).mockRejectedValue(new Error('文件不存在'))
    const m = findTraceMatches('panicked at src/lib.rs:5:9')[0]
    expect(await resolveTraceTarget(m, ['/a', '/b'])).toBeNull()
  })

  it('相对路径无 column 时补默认 column 1', async () => {
    const m = findTraceMatches('see file.rs:1')[0]
    expect(m.column).toBeUndefined()
    const r = await resolveTraceTarget(m, ['/ws'])
    expect(r).toEqual({ filePath: '/ws/file.rs', lineNumber: 1, column: 1 })
  })

  it('statCheck:false 跳过 stat（终端场景），相对路径 join 第一个非空 root', async () => {
    const m = findTraceMatches('panicked at src/lib.rs:5:9')[0]
    const r = await resolveTraceTarget(m, ['', '/ws', '/other'], { statCheck: false })
    expect(r).toEqual({ filePath: '/ws/src/lib.rs', lineNumber: 5, column: 9 })
    expect(fsApi.stat).not.toHaveBeenCalled()
  })

  it('statCheck:false 且无可用 root 时返回 null', async () => {
    const m = findTraceMatches('panicked at src/lib.rs:5:9')[0]
    expect(await resolveTraceTarget(m, [], { statCheck: false })).toBeNull()
  })
})

describe('jumpToTrace（§1.3 跳转唯一出口）', () => {
  it('emit open-file 命令（filePath + lineNumber + column）', () => {
    const captured: Array<Record<string, any>> = []
    const unsub = onCmdAction((p) => captured.push(p as Record<string, any>))
    try {
      jumpToTrace({ filePath: '/ws/src/lib.rs', lineNumber: 5, column: 9 })
    } finally {
      unsub()
    }
    expect(captured).toEqual([
      {
        cmd: 'open-file',
        params: { filePath: '/ws/src/lib.rs', lineNumber: 5, column: 9 },
      },
    ])
  })
})
