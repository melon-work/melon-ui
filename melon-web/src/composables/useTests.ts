// useTests —— 阶段9 测试面板 composable（未公开的设计文档 §6）
//
// 模块级响应式单例（useTasks 同款模式）：
// - runs：rootPath → TestRunState（分键；当前单激活工作区模型下实际只有一项，
//   分键是零成本的未来兼容）
// - runStarted 重建该 rootPath 的 state（新一轮清旧树）；runFinished 置终态
//   （totals 取汇总行权威计数）
// - caseFinished upsert：key = `${suite}::${name}`，同 key 已存在 → 合并
//   （message/location 非空才覆盖），新用例才计入 totals（补发不重复计数）
// - rawLines：test/output 解码聚合，封顶 5000 行滚动
// - 重连/刷新恢复：refreshRunning → getRunning 存在 running run 则恢复运行中骨架
//   （用例树丢失可接受，未公开的设计文档 D9）
//
// 通知订阅由 App.vue 全局接线（useTasks().subscribe() 同款），
// 保证视图关闭期间 runFinished/caseFinished 不丢失。

import { reactive } from 'vue'
import {
  testApi,
  onTestRunStarted,
  onTestCaseFinished,
  onTestOutput,
  onTestRunFinished,
  type TestTotals,
  type TestLocation,
  type TestCaseFinished,
  type TestCaseStatus,
} from '@/api/test'

/** 原始输出行（test/output 解码后按行拆分聚合） */
export interface RawOutputLine {
  id: number
  text: string
  stream: 'stdout' | 'stderr'
}

export interface TestCaseState {
  suite: string
  name: string
  status: TestCaseStatus
  durationMs?: number | null
  message?: string | null
  location?: TestLocation | null
}

export type TestRunStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'error'

export interface TestRunState {
  runId: string
  rootPath: string
  runner: string
  status: TestRunStatus
  totals: TestTotals
  exitCode?: number | null
  durationMs?: number | null
  error?: string | null
  /** key = `${suite}::${name}`（caseFinished upsert 合并键） */
  cases: Map<string, TestCaseState>
  /** test/output 解码聚合（封顶 5000 行滚动） */
  rawLines: RawOutputLine[]
  /** detect 结果（runner=null 表示未检测到运行器） */
  detected?: { runner: string | null; source: string }
}

/** rawLines 封顶（滚动裁最旧） */
const RAW_LINES_MAX = 5000

function emptyTotals(): TestTotals {
  return { passed: 0, failed: 0, ignored: 0, skipped: 0 }
}

/** caseFinished 合并键 */
export function testCaseKey(suite: string, name: string): string {
  return `${suite}::${name}`
}

function createState(rootPath: string): TestRunState {
  return {
    runId: '',
    rootPath,
    runner: '',
    status: 'completed',
    totals: emptyTotals(),
    cases: new Map(),
    rawLines: [],
  }
}

const state = reactive({
  /** rootPath → TestRunState（分键；单激活工作区实际只有一项） */
  runs: new Map<string, TestRunState>(),
  /** 最近一次 workspace/opened 的根路径（TestView 展示定位用） */
  currentRootPath: '',
  error: '' as string,
})

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** 取（或惰性建）该 rootPath 的 state（保留既有内容；重建用 rebuildState） */
function getOrCreate(rootPath: string): TestRunState {
  let s = state.runs.get(rootPath)
  if (!s) {
    s = reactive(createState(rootPath))
    state.runs.set(rootPath, s)
  }
  return s
}

/** 重建该 rootPath 的 state（runStarted / refreshRunning 恢复用）：清旧树，保留 detected */
function rebuildState(rootPath: string): TestRunState {
  const detected = state.runs.get(rootPath)?.detected
  const s = reactive(createState(rootPath))
  s.detected = detected
  state.runs.set(rootPath, s)
  return s
}

/** 按 runId 反查运行状态（rootPath 分键模型下线性扫，规模为 1） */
function findByRunId(runId: string): TestRunState | undefined {
  if (!runId) return undefined
  for (const s of state.runs.values()) {
    if (s.runId === runId) return s
  }
  return undefined
}

function bumpTotals(totals: TestTotals, status: TestCaseStatus, delta: number): void {
  if (status === 'passed') totals.passed += delta
  else if (status === 'failed') totals.failed += delta
  else if (status === 'ignored') totals.ignored += delta
  else totals.skipped += delta
}

/** caseFinished upsert：同 key 已存在 → 合并（message/location 非空才覆盖）；新用例计入 totals */
function upsertCase(s: TestRunState, c: TestCaseFinished): void {
  const key = testCaseKey(c.suite, c.name)
  const prev = s.cases.get(key)
  if (prev) {
    if (c.message) prev.message = c.message
    if (c.location) prev.location = c.location
    if (c.durationMs != null) prev.durationMs = c.durationMs
    // 契约上 upsert 不改状态；防御性修正计数（状态翻转时增减对冲）
    if (c.status !== prev.status) {
      bumpTotals(s.totals, prev.status, -1)
      bumpTotals(s.totals, c.status, 1)
      prev.status = c.status
    }
    return
  }
  s.cases.set(
    key,
    reactive({
      suite: c.suite,
      name: c.name,
      status: c.status,
      durationMs: c.durationMs ?? null,
      message: c.message ?? null,
      location: c.location ?? null,
    }),
  )
  bumpTotals(s.totals, c.status, 1)
}

let rawLineIdCounter = 0

/** test/output 解码文本按行聚合进 rawLines（封顶滚动） */
function appendRawLines(s: TestRunState, stream: 'stdout' | 'stderr', text: string): void {
  for (const line of text.split('\n')) {
    if (line === '') continue
    s.rawLines.push({ id: ++rawLineIdCounter, text: line, stream })
  }
  const excess = s.rawLines.length - RAW_LINES_MAX
  if (excess > 0) s.rawLines.splice(0, excess)
}

export function useTests() {
  /** 检测 rootPath 的可用 runner（刷新 runner 徽标；失败 warn 不阻塞） */
  async function detect(rootPath: string): Promise<void> {
    try {
      const res = await testApi.detect(rootPath)
      const s = getOrCreate(rootPath)
      s.detected = { runner: res?.runner ?? null, source: res?.source ?? 'auto' }
      state.error = ''
    } catch (e) {
      state.error = errorMessage(e)
      console.warn('[Tests] detect failed:', e)
    }
  }

  /** 运行测试（filters 按 runner 语义：cargo 用例名 / vitest 文件路径）；错误向视图冒泡（toast） */
  async function runTests(rootPath: string, filters?: string[]): Promise<void> {
    await testApi.run(rootPath, filters)
  }

  /** 停止运行中的测试（进程树收割，runFinished 由后端收尾路径广播） */
  async function cancelTests(runId: string): Promise<void> {
    await testApi.cancel(runId)
  }

  /** 清空该 rootPath 的运行状态（保留 detected 徽标） */
  function clearTests(rootPath: string): void {
    const preserved = state.runs.get(rootPath)?.detected
    const s = reactive(createState(rootPath))
    s.detected = preserved
    state.runs.set(rootPath, s)
  }

  /** 重连/视图打开时恢复：getRunning 存在 running run 则恢复运行中骨架（用例树丢失可接受） */
  async function refreshRunning(rootPath: string): Promise<void> {
    try {
      const res = await testApi.getRunning(rootPath)
      const running = (res?.runs ?? []).find((r) => r.status === 'running')
      if (!running) return
      // 仅在该 rootPath 无进行中状态时恢复（避免覆盖实时通知建立的 state）
      if (state.runs.get(rootPath)?.runId === running.runId) return
      const s = rebuildState(rootPath)
      s.runId = running.runId
      s.runner = running.runner
      s.status = 'running'
      s.totals = { ...emptyTotals(), ...(running.totals ?? {}) }
    } catch (e) {
      console.warn('[Tests] refreshRunning failed:', e)
    }
  }

  /** workspace/opened 联动：重置状态 + test/detect 刷新徽标（App.vue 权威分发点调用） */
  function onWorkspaceOpened(rootPath: string): void {
    state.currentRootPath = rootPath
    state.runs.clear()
    state.error = ''
    void detect(rootPath)
  }

  /**
   * 订阅测试系统四通知，返回退订函数（App 级订阅管理）：
   * - runStarted → 重建该 rootPath state（新一轮清旧树）
   * - caseFinished → cases upsert + totals 实时累计（新用例才计数）
   * - output → rawLines 聚合（封顶滚动）
   * - runFinished → 置终态（totals 取汇总行权威计数）
   */
  function subscribe(): () => void {
    const offStarted = onTestRunStarted((p) => {
      if (!p?.rootPath || !p?.runId) return
      const s = rebuildState(p.rootPath)
      s.runId = p.runId
      s.runner = p.runner ?? ''
      s.status = 'running'
    })
    const offCase = onTestCaseFinished((p) => {
      if (!p?.runId || !p?.name) return
      const s = findByRunId(p.runId)
      if (!s) return
      upsertCase(s, p)
    })
    const offOutput = onTestOutput(({ runId, stream, text }) => {
      const s = findByRunId(runId)
      if (!s) return
      appendRawLines(s, stream, text)
    })
    const offFinished = onTestRunFinished((p) => {
      if (!p?.runId) return
      const s = findByRunId(p.runId)
      if (!s) return
      s.status = p.status
      s.exitCode = p.exitCode ?? null
      s.durationMs = p.durationMs ?? null
      s.error = p.error ?? null
      if (p.totals) s.totals = { ...emptyTotals(), ...p.totals }
    })
    return () => {
      offStarted()
      offCase()
      offOutput()
      offFinished()
    }
  }

  return {
    state,
    detect,
    runTests,
    cancelTests,
    clearTests,
    refreshRunning,
    onWorkspaceOpened,
    subscribe,
  }
}

/** 测试辅助：重置模块级单例状态（对齐 useTasks._resetForTest 惯例） */
export function _resetForTest(): void {
  state.runs.clear()
  state.currentRootPath = ''
  state.error = ''
}
