// #core-test API 封装
//
// 设计依据：未公开的设计文档 §5 + 未公开的设计文档 §3/§6
//
// 四 RPC：detect（按 rootPath 识别 runner，不 spawn 进程）/ run（filters 按 runner 语义：
// cargo-test 用例名 OR 过滤、vitest 文件路径过滤、raw 附加位置参数）/ cancel（进程树收割）
// / getRunning（重连恢复）。
// 四通知：test/runStarted、test/caseFinished（upsert 语义）、test/output（data 为 Base64 字节串，
// 解码复用 api/terminal 的 base64ToBytes——字节级，TextDecoder 容忍非 UTF-8 字节）、test/runFinished。

import { rpcClient } from './client'
import { base64ToBytes } from './terminal'

export type TestRunnerKind = 'cargo-test' | 'vitest' | 'raw' | null

export interface TestDetectResult {
  /** null = 未检测到测试运行器 */
  runner: TestRunnerKind
  /** manifest = .melon/test.json 显式声明；auto = 按文件探测 */
  source: 'manifest' | 'auto'
}

export interface TestTotals {
  passed: number
  failed: number
  ignored: number
  skipped: number
}

export interface TestRunInfo {
  runId: string
  rootPath: string
  runner: string
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'error'
  exitCode: number | null
  startedAt: number
  finishedAt: number | null
  totals: TestTotals
}

export interface TestLocation {
  /** 相对 rootPath 或绝对（原样透传给前端 trace-parser 解析） */
  path: string
  line?: number | null
  column?: number | null
}

export type TestCaseStatus = 'passed' | 'failed' | 'ignored' | 'skipped'

export interface TestCaseFinished {
  runId: string
  rootPath?: string
  /** cargo: "unittests src/lib.rs" / "tests/it.rs" / "Doc-tests xxx"；vitest: 文件路径；raw: "" */
  suite: string
  /** 完整用例名（cargo 模块路径 / vitest fullName） */
  name: string
  status: TestCaseStatus
  durationMs?: number | null
  /** 失败详情（panic 文本 / assertion diff），upsert 补发 */
  message?: string | null
  location?: TestLocation | null
}

export interface TestRunStarted {
  runId: string
  rootPath: string
  runner: string
  filters?: string[] | null
  startedAt?: number
}

export interface TestRunFinished {
  runId: string
  rootPath: string
  status: 'completed' | 'failed' | 'cancelled' | 'error'
  exitCode?: number | null
  /** 汇总行为权威计数（cargo `test result:` 行） */
  totals?: TestTotals | null
  durationMs?: number | null
  /** status=error 时：spawn 失败 / 解析崩溃原因 */
  error?: string | null
}

/** test/output 解码后事件（text 为 base64 解码文本，可能含多行） */
export interface TestOutputEvent {
  runId: string
  stream: 'stdout' | 'stderr'
  text: string
}

export const testApi = {
  /** 检测 rootPath 的可用测试 runner（只读文件，不 spawn 进程） */
  detect: (rootPath: string): Promise<TestDetectResult> =>
    rpcClient.call('#core-test', 'test/detect', { rootPath }),

  /** 运行测试；filters 按 runner 语义过滤（cargo 用例名 / vitest 文件路径 / raw 附加参数） */
  run: (rootPath: string, filters?: string[]): Promise<{ runId: string; runner: string }> =>
    rpcClient.call('#core-test', 'test/run', { rootPath, filters }),

  /** 取消运行中的测试（进程树收割；run 记录保留，状态 cancelled） */
  cancel: (runId: string): Promise<Record<string, never>> =>
    rpcClient.call('#core-test', 'test/cancel', { runId }),

  /** 查询运行中的测试 run（rootPath 缺省 = 全部；前端重连恢复用） */
  getRunning: (rootPath?: string): Promise<{ runs: TestRunInfo[] }> =>
    rpcClient.call('#core-test', 'test/getRunning', { rootPath }),
}

// ── 通知订阅辅助（均返回取消订阅函数）──

/** 订阅测试运行开始（runStarted 重建前端运行状态） */
export function onTestRunStarted(handler: (params: TestRunStarted) => void): () => void {
  return rpcClient.onNotification('test/runStarted', (params) => {
    handler(params as TestRunStarted)
  })
}

/** 订阅用例完成（suite+name 为前端 upsert 合并键：先发状态行，失败详情解析完再补发同键消息） */
export function onTestCaseFinished(handler: (params: TestCaseFinished) => void): () => void {
  return rpcClient.onNotification('test/caseFinished', (params) => {
    handler(params as TestCaseFinished)
  })
}

/** 订阅测试原始输出（data 为 Base64 字节串，解码同 api/terminal.ts 模式；
 *  cargo-test/raw 透传 stdout+stderr，vitest 仅 stderr） */
export function onTestOutput(handler: (event: TestOutputEvent) => void): () => void {
  // fatal 默认 false：非 UTF-8 字节用替换字符而非抛错（对齐 OutputView 解码行为）
  const decoder = new TextDecoder()
  return rpcClient.onNotification('test/output', (params) => {
    const p = params as { runId: string; stream: 'stdout' | 'stderr'; data: string }
    handler({
      runId: p.runId,
      stream: p.stream,
      text: decoder.decode(base64ToBytes(p.data)),
    })
  })
}

/** 订阅测试运行结束（totals 为权威计数，覆盖前端逐用例累计） */
export function onTestRunFinished(handler: (params: TestRunFinished) => void): () => void {
  return rpcClient.onNotification('test/runFinished', (params) => {
    handler(params as TestRunFinished)
  })
}
