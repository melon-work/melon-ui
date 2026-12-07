import { describe, expect, it } from 'vitest'
import {
  projectBashJobs, restoreBashJobTrace, trackBashJobDone,
  type BashJobStatus, type BashJobTrack,
} from '../waterBashJobs'
import type { TimelineEvent } from '../../api/water'

function bashCard(
  outcome?: string,
  args: Record<string, unknown> = { background: true },
  result: Record<string, unknown> = {},
): TimelineEvent {
  return {
    sessionId: 's1', eventSeq: 7, turnId: 't1', kind: 'toolCall', phase: 'completed', revision: 1,
    payload: {
      status: 'completed',
      content: {
        toolUseId: 'tu-1', tool: 'bash', args: { command: 'npm test', ...args },
        result: {
          isOk: true, summary: 'bash 后台启动 ✓',
          ...(outcome ? { outcome } : {}), ...result,
        },
      },
    },
    ts: 100,
  }
}

function done(status: BashJobStatus, ts = 200) {
  return {
    op: 'bashJobDone', kind: 'bashJobDone', jobId: 'job-1', sessionId: 's1', turnId: 't1',
    callId: 'wa-s1-tu-1', status, exitCode: status === 'succeeded' ? 0 : 1,
    next: 42, attachmentPath: 'D:/tmp/job-1.log', ts,
  }
}

describe('waterBashJobs 后台 bash 投影', () => {
  it('成功启动仅投影 running；live/持久终态按 callId 接管且 jobId 幂等', () => {
    const running = projectBashJobs('s1', [bashCard()], {})
    expect(running).toHaveLength(1)
    expect(running[0]).toMatchObject({
      status: 'running', callId: 'wa-s1-tu-1', seq: 7, exitCode: null,
    })
    expect(running[0].jobId).toBeUndefined()

    const first = trackBashJobDone({}, done('succeeded'), 999)
    expect(first.inserted).toBe(true)
    const duplicate = trackBashJobDone(first.track, { ...done('failed'), status: 'failed' }, 1_000)
    expect(duplicate.inserted).toBe(false)
    expect(duplicate.track).toBe(first.track)
    const projected = projectBashJobs('s1', [bashCard()], duplicate.track)
    expect(projected).toHaveLength(1)
    expect(projected[0]).toMatchObject({
      jobId: 'job-1', status: 'succeeded', exitCode: 0, next: 42, seq: 7,
      startedAt: 100, doneAt: 200,
    })
  })

  it('软等待按实际启动结果 promotion：结构化 running/jobId 优先，旧 summary 兼容', () => {
    const structured = bashCard(
      undefined,
      { foregroundWaitSecs: 1 },
      { summary: 'bash ✓（0）', running: true, jobId: 'job-soft' },
    )
    expect(projectBashJobs('s1', [structured], {})[0]).toMatchObject({
      key: 'job-soft', jobId: 'job-soft', status: 'running', callId: 'wa-s1-tu-1', seq: 7,
    })

    const legacy = bashCard(undefined, { foregroundWaitSecs: 1 })
    expect(projectBashJobs('s1', [legacy], {})[0]).toMatchObject({
      status: 'running', callId: 'wa-s1-tu-1', seq: 7,
    })
  })

  it('foregroundWaitSecs 普通快退不投影 running；调用参数或冲突旧 summary 都不能压过实际结果', () => {
    const quick = bashCard(
      undefined,
      { foregroundWaitSecs: 1 },
      { summary: 'bash ✓（0）' },
    )
    expect(projectBashJobs('s1', [quick], {})).toEqual([])

    const backgroundArgOnly = bashCard(
      undefined,
      { background: true },
      { summary: 'bash ✓（0）' },
    )
    expect(projectBashJobs('s1', [backgroundArgOnly], {})).toEqual([])

    const structuredNotRunning = bashCard(
      undefined,
      { foregroundWaitSecs: 1 },
      { summary: 'bash 后台启动 ✓', running: false, jobId: 'job-already-done' },
    )
    expect(projectBashJobs('s1', [structuredNotRunning], {})).toEqual([])
  })

  it('running + 五种权威终态完整可投影，不读取模型文本', () => {
    for (const status of ['succeeded', 'failed', 'timeout', 'stopped', 'lost'] as const) {
      const reduced = trackBashJobDone({}, done(status), 300)
      const jobs = projectBashJobs('s1', [bashCard(undefined, { foregroundWaitSecs: 1 })], reduced.track)
      expect(jobs[0].status).toBe(status)
    }
  })

  it('重连 trace 先恢复孤儿终态，软等待卡随后载入仍精确接续', () => {
    const track: BashJobTrack = restoreBashJobTrace({}, [done('timeout', 500), { op: 'usage' }], 999)
    const orphan = projectBashJobs('s1', [], track)
    expect(orphan[0]).toMatchObject({ jobId: 'job-1', status: 'timeout' })
    expect(orphan[0].seq).toBeUndefined()
    const restored = projectBashJobs('s1', [bashCard(undefined, { foregroundWaitSecs: 1 })], track)
    expect(restored[0]).toMatchObject({ jobId: 'job-1', status: 'timeout', seq: 7 })
  })

  it('outcomeUnknown 不伪造 running；软等待独立终态仍前移关联供上层安全提示优先处理', () => {
    const unknown = bashCard('outcomeUnknown', { foregroundWaitSecs: 1 })
    expect(projectBashJobs('s1', [unknown], {})).toEqual([])
    const reduced = trackBashJobDone({}, done('failed'), 300)
    expect(projectBashJobs('s1', [unknown], reduced.track)[0]).toMatchObject({
      status: 'failed', seq: 7,
    })
  })
})
