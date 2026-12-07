// useTests 单测（阶段9 未公开的设计文档 §6）
// 覆盖：
// 1. runStarted 重建该 rootPath state（清旧树，保留 detected）
// 2. caseFinished upsert：同 key 合并（message/location 非空才覆盖）+ totals 仅新用例计数
// 3. output → rawLines 解码聚合 + 封顶 5000 行滚动
// 4. runFinished 置终态 + totals 权威覆盖（汇总行为准）
// 5. detect → detected 徽标；onWorkspaceOpened → 重置状态 + detect 刷新
// 6. refreshRunning：存在 running run → 恢复运行中骨架（保留 detected，用例树丢失可接受）
// 7. clearTests 清运行状态保留 detected；subscribe 返回退订函数

import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  testApi: {
    detect: vi.fn(),
    run: vi.fn(),
    cancel: vi.fn(),
    getRunning: vi.fn(),
  },
  startedHandlers: new Set<(p: any) => void>(),
  caseHandlers: new Set<(p: any) => void>(),
  outputHandlers: new Set<(e: any) => void>(),
  finishedHandlers: new Set<(p: any) => void>(),
}))

vi.mock('@/api/test', () => ({
  testApi: h.testApi,
  onTestRunStarted: (handler: (p: any) => void) => {
    h.startedHandlers.add(handler)
    return () => {
      h.startedHandlers.delete(handler)
    }
  },
  onTestCaseFinished: (handler: (p: any) => void) => {
    h.caseHandlers.add(handler)
    return () => {
      h.caseHandlers.delete(handler)
    }
  },
  onTestOutput: (handler: (e: any) => void) => {
    h.outputHandlers.add(handler)
    return () => {
      h.outputHandlers.delete(handler)
    }
  },
  onTestRunFinished: (handler: (p: any) => void) => {
    h.finishedHandlers.add(handler)
    return () => {
      h.finishedHandlers.delete(handler)
    }
  },
}))

import { useTests, _resetForTest } from '../useTests'

const ROOT = '/mock/project'

function fireStarted(p: any) {
  h.startedHandlers.forEach((fn) => fn(p))
}

function fireCase(p: any) {
  h.caseHandlers.forEach((fn) => fn(p))
}

function fireOutput(e: { runId: string; stream: 'stdout' | 'stderr'; text: string }) {
  h.outputHandlers.forEach((fn) => fn(e))
}

function fireFinished(p: any) {
  h.finishedHandlers.forEach((fn) => fn(p))
}

beforeEach(() => {
  h.startedHandlers.clear()
  h.caseHandlers.clear()
  h.outputHandlers.clear()
  h.finishedHandlers.clear()
  vi.clearAllMocks()
  _resetForTest()
})

describe('useTests - runStarted / caseFinished', () => {
  it('runStarted 重建该 rootPath state（清旧树，保留 detected）', async () => {
    const tests = useTests()
    tests.subscribe()
    h.testApi.detect.mockResolvedValue({ runner: 'cargo-test', source: 'auto' })
    await tests.detect(ROOT)
    const s0 = tests.state.runs.get(ROOT)!

    // 旧一轮：有用例
    fireStarted({ runId: 'r1', rootPath: ROOT, runner: 'cargo-test' })
    fireCase({ runId: 'r1', suite: 'unittests src/lib.rs', name: 'tests::a', status: 'passed' })
    expect(tests.state.runs.get(ROOT)!.cases.size).toBe(1)
    expect(tests.state.runs.get(ROOT)).not.toBe(s0) // 重建（新对象）

    // 新一轮 runStarted：清旧树
    fireStarted({ runId: 'r2', rootPath: ROOT, runner: 'cargo-test' })
    const s = tests.state.runs.get(ROOT)!
    expect(s.runId).toBe('r2')
    expect(s.runner).toBe('cargo-test')
    expect(s.status).toBe('running')
    expect(s.cases.size).toBe(0)
    expect(s.detected).toEqual({ runner: 'cargo-test', source: 'auto' }) // 徽标保留
    expect(s.rawLines.length).toBe(0)
  })

  it('caseFinished upsert：同 key 合并（message/location 非空才覆盖），补发不重复计数', () => {
    const tests = useTests()
    tests.subscribe()
    fireStarted({ runId: 'r1', rootPath: ROOT, runner: 'cargo-test' })

    // 第一条：状态行（无 message）
    fireCase({
      runId: 'r1',
      rootPath: ROOT,
      suite: 'unittests src/lib.rs',
      name: 'tests::buggy',
      status: 'failed',
      durationMs: 4,
    })
    // 第二条：同 key upsert 补发（带 message + location）
    fireCase({
      runId: 'r1',
      rootPath: ROOT,
      suite: 'unittests src/lib.rs',
      name: 'tests::buggy',
      status: 'failed',
      durationMs: 4,
      message: 'thread panicked at src/lib.rs:5:9:\nassertion failed',
      location: { path: 'src/lib.rs', line: 5, column: 9 },
    })

    const s = tests.state.runs.get(ROOT)!
    expect(s.cases.size).toBe(1)
    const c = s.cases.get('unittests src/lib.rs::tests::buggy')!
    expect(c.status).toBe('failed')
    expect(c.message).toBe('thread panicked at src/lib.rs:5:9:\nassertion failed')
    expect(c.location).toEqual({ path: 'src/lib.rs', line: 5, column: 9 })
    // upsert 补发不重复计数
    expect(s.totals.failed).toBe(1)
  })

  it('caseFinished 合并：空 message/location 不覆盖既有值', () => {
    const tests = useTests()
    tests.subscribe()
    fireStarted({ runId: 'r1', rootPath: ROOT, runner: 'cargo-test' })
    fireCase({
      runId: 'r1',
      suite: 's',
      name: 'n',
      status: 'failed',
      message: 'detail',
      location: { path: 'a.rs', line: 1 },
    })
    // 后到的空补发不覆盖
    fireCase({ runId: 'r1', suite: 's', name: 'n', status: 'failed', message: null, location: null })
    const c = tests.state.runs.get(ROOT)!.cases.get('s::n')!
    expect(c.message).toBe('detail')
    expect(c.location).toEqual({ path: 'a.rs', line: 1 })
  })

  it('caseFinished 未知 runId 安全忽略；totals 分类计数', () => {
    const tests = useTests()
    tests.subscribe()
    fireCase({ runId: 'unknown', suite: 's', name: 'n', status: 'passed' }) // 无状态可挂
    fireStarted({ runId: 'r1', rootPath: ROOT, runner: 'cargo-test' })
    fireCase({ runId: 'r1', suite: 's', name: 'p1', status: 'passed' })
    fireCase({ runId: 'r1', suite: 's', name: 'f1', status: 'failed' })
    fireCase({ runId: 'r1', suite: 's', name: 'i1', status: 'ignored' })
    fireCase({ runId: 'r1', suite: 's', name: 'k1', status: 'skipped' })
    const s = tests.state.runs.get(ROOT)!
    expect(s.totals).toEqual({ passed: 1, failed: 1, ignored: 1, skipped: 1 })
    expect(tests.state.runs.size).toBe(1) // unknown 不建状态
  })
})

describe('useTests - output 聚合', () => {
  it('rawLines 按行聚合（跳过空行）', () => {
    const tests = useTests()
    tests.subscribe()
    fireStarted({ runId: 'r1', rootPath: ROOT, runner: 'cargo-test' })
    fireOutput({ runId: 'r1', stream: 'stdout', text: 'line1\nline2\n' })
    fireOutput({ runId: 'r1', stream: 'stderr', text: 'err-line' })
    const s = tests.state.runs.get(ROOT)!
    expect(s.rawLines.map((l) => l.text)).toEqual(['line1', 'line2', 'err-line'])
    expect(s.rawLines.map((l) => l.stream)).toEqual(['stdout', 'stdout', 'stderr'])
  })

  it('rawLines 封顶 5000 行滚动（裁最旧）', () => {
    const tests = useTests()
    tests.subscribe()
    fireStarted({ runId: 'r1', rootPath: ROOT, runner: 'cargo-test' })
    fireOutput({ runId: 'r1', stream: 'stdout', text: 'old-1\nold-2\nold-3\n' })
    fireOutput({ runId: 'r1', stream: 'stdout', text: Array.from({ length: 5002 }, (_, i) => `y${i}`).join('\n') })
    const s = tests.state.runs.get(ROOT)!
    expect(s.rawLines.length).toBe(5000)
    expect(s.rawLines[0].text).toBe('y2') // 裁掉最旧 5 行：old-1..3 + y0 + y1
  })
})

describe('useTests - runFinished', () => {
  it('置终态 + totals 权威覆盖（汇总行为准）', () => {
    const tests = useTests()
    tests.subscribe()
    fireStarted({ runId: 'r1', rootPath: ROOT, runner: 'cargo-test' })
    fireCase({ runId: 'r1', suite: 's', name: 'n1', status: 'passed' })
    fireFinished({
      runId: 'r1',
      rootPath: ROOT,
      status: 'failed',
      exitCode: 101,
      totals: { passed: 12, failed: 2, ignored: 1, skipped: 0 },
      durationMs: 4231,
      error: null,
    })
    const s = tests.state.runs.get(ROOT)!
    expect(s.status).toBe('failed')
    expect(s.exitCode).toBe(101)
    expect(s.durationMs).toBe(4231)
    expect(s.totals).toEqual({ passed: 12, failed: 2, ignored: 1, skipped: 0 }) // 覆盖前端累计
  })

  it('error 状态携带后端错误信息', () => {
    const tests = useTests()
    tests.subscribe()
    fireStarted({ runId: 'r1', rootPath: ROOT, runner: 'cargo-test' })
    fireFinished({
      runId: 'r1',
      rootPath: ROOT,
      status: 'error',
      error: 'spawn 失败: cargo 不存在',
      totals: null,
    })
    const s = tests.state.runs.get(ROOT)!
    expect(s.status).toBe('error')
    expect(s.error).toBe('spawn 失败: cargo 不存在')
  })
})

describe('useTests - detect / 工作区联动 / 恢复', () => {
  it('detect 失败容错：warn 不抛、error 记录', async () => {
    const tests = useTests()
    h.testApi.detect.mockRejectedValue(new Error('boom'))
    await tests.detect(ROOT)
    expect(tests.state.error).toBe('boom')
    expect(tests.state.runs.size).toBe(0) // 未建状态（视图走检测失败文案）
  })

  it('onWorkspaceOpened：重置状态 + detect 刷新', async () => {
    const tests = useTests()
    tests.subscribe()
    // 旧运行状态
    fireStarted({ runId: 'r1', rootPath: ROOT, runner: 'cargo-test' })
    fireCase({ runId: 'r1', suite: 's', name: 'n', status: 'passed' })
    expect(tests.state.runs.size).toBe(1)

    h.testApi.detect.mockResolvedValue({ runner: 'vitest', source: 'auto' })
    tests.onWorkspaceOpened(ROOT)
    // 同步重置
    expect(tests.state.runs.size).toBe(0)
    expect(tests.state.currentRootPath).toBe(ROOT)
    // 异步 detect 重建徽标
    await new Promise((r) => setTimeout(r, 0))
    const s = tests.state.runs.get(ROOT)!
    expect(s.detected).toEqual({ runner: 'vitest', source: 'auto' })
    expect(s.cases.size).toBe(0)
  })

  it('refreshRunning：存在 running run → 恢复运行中骨架（保留 detected）', async () => {
    const tests = useTests()
    h.testApi.detect.mockResolvedValue({ runner: 'cargo-test', source: 'auto' })
    await tests.detect(ROOT)

    h.testApi.getRunning.mockResolvedValue({
      runs: [
        {
          runId: 'r9',
          rootPath: ROOT,
          runner: 'cargo-test',
          status: 'running',
          exitCode: null,
          startedAt: 1000,
          finishedAt: null,
          totals: { passed: 2, failed: 0, ignored: 0, skipped: 0 },
        },
      ],
    })
    await tests.refreshRunning(ROOT)
    const s = tests.state.runs.get(ROOT)!
    expect(s.runId).toBe('r9')
    expect(s.status).toBe('running')
    expect(s.totals.passed).toBe(2)
    expect(s.detected).toEqual({ runner: 'cargo-test', source: 'auto' }) // 骨架保留徽标
    expect(s.cases.size).toBe(0) // 用例树丢失可接受（未公开的设计文档 D9）
  })

  it('refreshRunning：无 running run 不动既有状态', async () => {
    const tests = useTests()
    h.testApi.detect.mockResolvedValue({ runner: 'cargo-test', source: 'auto' })
    await tests.detect(ROOT)
    h.testApi.getRunning.mockResolvedValue({ runs: [] })
    await tests.refreshRunning(ROOT)
    const s = tests.state.runs.get(ROOT)!
    expect(s.runId).toBe('') // 保持 idle
  })

  it('clearTests：清运行状态，保留 detected', async () => {
    const tests = useTests()
    tests.subscribe()
    h.testApi.detect.mockResolvedValue({ runner: 'cargo-test', source: 'auto' })
    await tests.detect(ROOT)
    fireStarted({ runId: 'r1', rootPath: ROOT, runner: 'cargo-test' })
    fireCase({ runId: 'r1', suite: 's', name: 'n', status: 'failed' })
    fireOutput({ runId: 'r1', stream: 'stdout', text: 'out' })

    tests.clearTests(ROOT)
    const s = tests.state.runs.get(ROOT)!
    expect(s.runId).toBe('')
    expect(s.cases.size).toBe(0)
    expect(s.rawLines.length).toBe(0)
    expect(s.detected).toEqual({ runner: 'cargo-test', source: 'auto' })
  })

  it('runTests/cancelTests 透传参数', async () => {
    const tests = useTests()
    h.testApi.run.mockResolvedValue({ runId: 'r1', runner: 'cargo-test' })
    h.testApi.cancel.mockResolvedValue({})
    await tests.runTests(ROOT, ['tests::buggy'])
    await tests.cancelTests('r1')
    expect(h.testApi.run).toHaveBeenCalledWith(ROOT, ['tests::buggy'])
    expect(h.testApi.cancel).toHaveBeenCalledWith('r1')
  })
})

describe('useTests - subscribe', () => {
  it('退订后通知不再更新状态', () => {
    const tests = useTests()
    const off = tests.subscribe()
    fireStarted({ runId: 'r1', rootPath: ROOT, runner: 'cargo-test' })
    expect(tests.state.runs.get(ROOT)!.runId).toBe('r1')

    off()
    fireStarted({ runId: 'r2', rootPath: ROOT, runner: 'cargo-test' })
    expect(tests.state.runs.get(ROOT)!.runId).toBe('r1') // 未被 r2 重建
  })
})
