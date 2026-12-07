// #core-test Mock 处理器
//
// 设计依据：未公开的设计文档 §9 + 未公开的设计文档 §3/§6
//
// 四 RPC：testDetectMock / testRunMock / testCancelMock / testGetRunningMock。
// testRunMock 起 200ms 节奏的剧本化通知链（setTimeout），经通知桥接
// （mock/index.ts initMockNotificationBridge → rpcClient.dispatchNotification）下发，
// 走与真实 WebSocket 通知相同的派发路径，Mock 模式全流程可测。
//
// 剧本（对齐设计 §9 的 upsert 演示语义）：
//   runStarted → caseFinished(it_works, passed)
//   → caseFinished(buggy, failed 无 message)
//   → caseFinished(buggy, failed 带 message + location)   // upsert 合并
//   → test/output(stdout, base64)
//   → runFinished(failed, totals, exitCode=101)
//
// panic 路径指向 mock fs 已知文件 src/lib.rs（见 mock/fs.ts 的 mockFileSystem），
// 使 trace-jump 在 Mock 模式可端到端验证（statMock 命中 → 链接可点击）。

import { bytesToBase64 } from '@/api/terminal'

/** 剧本步进节奏（ms），与 mockCall 的 100-300ms 延迟同量级 */
const SCRIPT_STEP_MS = 200

interface MockTestRun {
  runId: string
  rootPath: string
  runner: string
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'error'
  startedAt: number
  /** 剧本定时器（cancel 时清理） */
  timers: ReturnType<typeof setTimeout>[]
}

let mockTestRunCounter = 0
const mockTestRuns = new Map<string, MockTestRun>()

// ── Mock 通知回调（client.ts Mock 模式桥接到 test/* notification）──

const mockTestNotificationCallbacks = new Set<(payload: { method: string; params: any }) => void>()

/** 订阅 Mock 测试通知（mock/index.ts 桥接层调用，转 rpcClient.dispatchNotification） */
export function subscribeMockTestNotification(
  cb: (payload: { method: string; params: any }) => void,
): () => void {
  mockTestNotificationCallbacks.add(cb)
  return () => mockTestNotificationCallbacks.delete(cb)
}

function dispatch(method: string, params: any): void {
  for (const cb of mockTestNotificationCallbacks) cb({ method, params })
}

// ── 四 RPC handler ──

export function testDetectMock(): { runner: string; source: string } {
  // Mock 工作区（/mock/project）有 Cargo.toml → cargo-test 自动探测
  return { runner: 'cargo-test', source: 'auto' }
}

export function testRunMock(params: any): { runId: string; runner: string } {
  const rootPath = params?.rootPath ?? '/mock/project'
  const runId = `mock-testrun-${++mockTestRunCounter}`
  const run: MockTestRun = {
    runId,
    rootPath,
    runner: 'cargo-test',
    status: 'running',
    startedAt: Date.now(),
    timers: [],
  }
  mockTestRuns.set(runId, run)

  const suite = 'unittests src/lib.rs'
  const startedAt = run.startedAt

  dispatch('test/runStarted', {
    runId,
    rootPath,
    runner: 'cargo-test',
    filters: params?.filters ?? null,
    startedAt,
  })

  const at = (step: number, fn: () => void): void => {
    run.timers.push(setTimeout(fn, step * SCRIPT_STEP_MS))
  }

  // 1. 通过用例
  at(1, () => {
    dispatch('test/caseFinished', {
      runId,
      rootPath,
      suite,
      name: 'tests::it_works',
      status: 'passed',
      durationMs: 3,
    })
  })

  // 2. 失败用例：先发状态行（无 message）
  at(2, () => {
    dispatch('test/caseFinished', {
      runId,
      rootPath,
      suite,
      name: 'tests::buggy',
      status: 'failed',
      durationMs: 4,
    })
  })

  // 3. 同 key upsert 补发：带 message + location（panic 指向 mock fs 已知文件 src/lib.rs）
  at(3, () => {
    dispatch('test/caseFinished', {
      runId,
      rootPath,
      suite,
      name: 'tests::buggy',
      status: 'failed',
      durationMs: 4,
      message:
        'thread panicked at src/lib.rs:5:9:\nassertion `left == right` failed\n  left: 2\n right: 3',
      location: { path: 'src/lib.rs', line: 5, column: 9 },
    })
  })

  // 4. 原始输出（stdout，Base64 字节串）
  at(4, () => {
    dispatch('test/output', {
      runId,
      stream: 'stdout',
      data: bytesToBase64(
        new TextEncoder().encode(
          'running 2 tests\ntest tests::it_works ... ok\ntest tests::buggy ... FAILED\n\nfailures:\n\n---- tests::buggy stdout ----\nthread panicked at src/lib.rs:5:9:\nassertion `left == right` failed\n\n\nfailures:\n    tests::buggy\n\ntest result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out\n',
        ),
      ),
    })
  })

  // 5. 终态：failed（exitCode 101 为 cargo test 失败约定退出码）
  at(5, () => {
    run.status = 'failed'
    mockTestRuns.delete(runId)
    dispatch('test/runFinished', {
      runId,
      rootPath,
      status: 'failed',
      exitCode: 101,
      totals: { passed: 1, failed: 1, ignored: 0, skipped: 0 },
      durationMs: 5 * SCRIPT_STEP_MS,
      error: null,
    })
  })

  return { runId, runner: 'cargo-test' }
}

/** 取消：清剧本定时器 + 广播 runFinished(cancelled)（对齐后端"cancel 后由收尾路径发终态"语义） */
export function testCancelMock(params: any): Record<string, never> | { error: { code: number; message: string } } {
  const run = mockTestRuns.get(params?.runId)
  if (!run) {
    return { error: { code: -32037, message: `测试运行不存在: ${params?.runId}` } }
  }
  for (const t of run.timers) clearTimeout(t)
  run.timers = []
  run.status = 'cancelled'
  mockTestRuns.delete(run.runId)
  dispatch('test/runFinished', {
    runId: run.runId,
    rootPath: run.rootPath,
    status: 'cancelled',
    exitCode: null,
    totals: { passed: 0, failed: 0, ignored: 0, skipped: 0 },
    durationMs: Date.now() - run.startedAt,
    error: null,
  })
  return {}
}

/** 查询运行中的测试（重连恢复用；终态 run 已从表中移除） */
export function testGetRunningMock(params: any): { runs: any[] } {
  const rootPath = params?.rootPath
  return {
    runs: Array.from(mockTestRuns.values())
      .filter((r) => !rootPath || r.rootPath === rootPath)
      .map((r) => ({
        runId: r.runId,
        rootPath: r.rootPath,
        runner: r.runner,
        status: r.status,
        exitCode: null,
        startedAt: r.startedAt,
        finishedAt: null,
        totals: { passed: 0, failed: 0, ignored: 0, skipped: 0 },
      })),
  }
}

/** 测试辅助：清空剧本状态与定时器（防跨用例泄漏） */
export function _resetForTest(): void {
  for (const run of mockTestRuns.values()) {
    for (const t of run.timers) clearTimeout(t)
  }
  mockTestRuns.clear()
}
