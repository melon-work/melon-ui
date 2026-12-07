// ── 后台 bash 任务投影（纯逻辑）：启动 ToolResult running + bashJobDone 权威终态 ──
// 不读取模型文本，不改写原 ToolResult；callId 关联工具卡，jobId 去重终态。
// background=true 与 foregroundWaitSecs 软等待 promotion 共用实际启动结果判据。

import type { TimelineEvent } from '../api/water'

export type BashJobStatus = 'running' | 'succeeded' | 'failed' | 'timeout' | 'stopped' | 'lost'

export interface BashJobInfo {
  key: string
  jobId?: string
  sessionId: string
  turnId: string
  /** agent 执行链 callId：wa-<sessionId>-<toolUseId>；与通知原字段一致 */
  callId: string
  status: BashJobStatus
  exitCode: number | null
  next?: number
  attachmentPath?: string
  resumeOnComplete?: boolean
  startedAt: number
  doneAt?: number
  /** 关联时间线工具卡 eventSeq；孤儿完成事件在卡片载入后自动接续 */
  seq?: number
}

export type BashJobTrack = Record<string, BashJobInfo>

const TERMINAL = new Set<BashJobStatus>(['succeeded', 'failed', 'timeout', 'stopped', 'lost'])

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** live 通知与持久 bashJobDone trace 共用的幂等 reducer。重复终态不翻转、不重复通知。 */
export function trackBashJobDone(
  track: BashJobTrack,
  payload: any,
  now: number,
): { track: BashJobTrack; inserted: boolean; job?: BashJobInfo } {
  const jobId = str(payload?.jobId)
  const sessionId = str(payload?.sessionId)
  const turnId = str(payload?.turnId)
  const callId = str(payload?.callId)
  const status = str(payload?.status) as BashJobStatus
  const next = payload?.next
  if (!jobId || !sessionId || !turnId || !callId || !TERMINAL.has(status)
    || typeof next !== 'number' || !Number.isFinite(next) || next < 0) {
    return { track, inserted: false }
  }
  if (track[jobId]) return { track, inserted: false, job: track[jobId] }
  const at = typeof payload?.ts === 'number' && Number.isFinite(payload.ts) ? payload.ts : now
  const exitCode = typeof payload?.exitCode === 'number' && Number.isFinite(payload.exitCode)
    ? payload.exitCode
    : null
  const job: BashJobInfo = {
    key: jobId,
    jobId,
    sessionId,
    turnId,
    callId,
    status,
    exitCode,
    next,
    startedAt: at,
    doneAt: at,
    ...(str(payload?.attachmentPath) ? { attachmentPath: str(payload.attachmentPath) } : {}),
    ...(payload?.resumeOnComplete === true ? { resumeOnComplete: true } : {}),
  }
  return { track: { ...track, [jobId]: job }, inserted: true, job }
}

/** session/getEntries(rail=trace, kinds=[bashJobDone]) → 同一事实账；冷刷新不弹历史通知。 */
export function restoreBashJobTrace(track: BashJobTrack, entries: any[], now: number): BashJobTrack {
  let next = track
  for (const entry of entries) {
    if (entry?.op !== 'bashJobDone') continue
    const reduced = trackBashJobDone(next, entry, now)
    next = reduced.track
  }
  return next
}

export interface BashJobLaunch {
  jobId?: string
}

/**
 * 仅由 bash 的实际启动结果识别后台化，不能由调用参数（尤其 foregroundWaitSecs）推断。
 * 新协议优先使用结构化 running=true + jobId；字段一旦出现但不完整/非 running，不再
 * 用 summary 猜测。当前 wire 尚无这两个字段时，精确兼容启动 summary；普通前台快退
 * 的 `bash ✓（0）` 与软等待参数本身都不会被误判为 running。
 */
export function bashJobLaunchOf(content: any): BashJobLaunch | null {
  if (content?.tool !== 'bash') return null
  const result = content?.result ?? {}
  if (result.isOk !== true || result.outcome === 'failure' || result.outcome === 'outcomeUnknown') {
    return null
  }
  const jobId = str(result.jobId).trim()
  if (typeof result.running === 'boolean' || jobId) {
    return result.running === true && jobId ? { jobId } : null
  }
  return str(result.summary).trim() === 'bash 后台启动 ✓' ? {} : null
}

/**
 * 当前已加载时间线 + 完成事实 → 卡片任务状态。
 * - 启动 ToolResult 只能证明 running；不能证明 succeeded。
 * - outcomeUnknown 不合成 running；若其后收到独立完成事件，仍可关联，但 ToolCard
 *   会继续优先显示批次3的人工对账提示。
 * - 完成事件先到/卡片尚未加载时保留孤儿条目，后续快照载入按 callId 自动关联。
 */
export function projectBashJobs(
  sessionId: string,
  events: TimelineEvent[],
  track: BashJobTrack | undefined,
): BashJobInfo[] {
  const done = Object.values(track ?? {})
  const doneByCall = new Map(done.map((job) => [job.callId, job]))
  const attached = new Set<string>()
  const out: BashJobInfo[] = []
  for (const e of events) {
    if (e.kind !== 'toolCall') continue
    const c = e.payload?.content ?? {}
    if (c.tool !== 'bash') continue
    const toolUseId = str(c.toolUseId)
    const callId = str(c.callId) || (toolUseId ? `wa-${sessionId}-${toolUseId}` : '')
    if (!callId) continue
    // 权威终态关联必须先于启动结果/promotion 判据：软等待卡没有 background=true，
    // outcomeUnknown 或旧历史启动字段缺失时也不能丢掉已恢复/先到的 bashJobDone。
    const terminal = doneByCall.get(callId)
    if (terminal?.jobId) {
      attached.add(terminal.jobId)
      out.push({
        ...terminal,
        seq: e.eventSeq,
        startedAt: Math.min(terminal.startedAt, e.ts || terminal.startedAt),
      })
      continue
    }
    if (e.payload?.status !== 'completed') continue
    const launch = bashJobLaunchOf(c)
    if (!launch) continue
    out.push({
      key: launch.jobId ?? `running-${e.eventSeq}`,
      ...(launch.jobId ? { jobId: launch.jobId } : {}),
      sessionId,
      turnId: e.turnId ?? '',
      callId,
      status: 'running',
      exitCode: null,
      startedAt: e.ts,
      seq: e.eventSeq,
    })
  }
  for (const job of done) {
    if (!job.jobId || attached.has(job.jobId)) continue
    out.push(job)
  }
  return out.sort((a, b) => a.startedAt - b.startedAt || (a.seq ?? 0) - (b.seq ?? 0))
}

export const BASH_JOB_STATUS_TEXT: Record<BashJobStatus, string> = {
  running: '后台执行中',
  succeeded: '成功',
  failed: '失败',
  timeout: '超时',
  stopped: '已停止',
  lost: 'lost（任务失联）',
}

export function bashJobNotification(job: BashJobInfo): { kind: 'success' | 'error' | 'info'; text: string } {
  const label = BASH_JOB_STATUS_TEXT[job.status]
  const exit = job.exitCode == null ? '' : ` · exitCode=${job.exitCode}`
  const kind = job.status === 'succeeded' ? 'success'
    : job.status === 'failed' || job.status === 'timeout' || job.status === 'lost' ? 'error' : 'info'
  return { kind, text: `后台 bash ${label} · ${job.jobId ?? job.callId}${exit}` }
}
