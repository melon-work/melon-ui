// ── taskSnapshotsOf 纯函数（TaskTimeline 派生：时间线 todo_write 卡 → 每 turn 快照）──
import { describe, it, expect } from 'vitest'
import { taskSnapshotsOf } from '../taskTimeline'
import type { WaterItem } from '../../../../api/water'

function todoCard(itemId: string, turnId: string, seq: number, ts: number, items: any[], status = 'completed'): WaterItem {
  return {
    itemId, turnId, sessionId: 's1', type: 'toolCall', status, seq, createdAt: ts,
    content: { tool: 'todo_write', args: { items }, risk: 'a', result: { summary: 'todo' } },
  }
}

describe('taskSnapshotsOf', () => {
  it('空时间线 / 无 todo_write 卡 → 空快照', () => {
    expect(taskSnapshotsOf([])).toEqual([])
    const items = [
      { itemId: 'a', turnId: 't1', sessionId: 's1', type: 'user', status: 'completed', content: {}, seq: 1, createdAt: 1 },
    ] as WaterItem[]
    expect(taskSnapshotsOf(items)).toEqual([])
  })

  it('同 turn 多次写入取末次（全量覆写语义）；跨 turn 内容不同各成一组', () => {
    const items = [
      todoCard('ev-3', 't1', 3, 10, [{ content: '旧步骤', status: 'pending', priority: 'low' }]),
      todoCard('ev-4', 't1', 4, 20, [{ content: 'a', status: 'completed', priority: 'medium' }]),
      todoCard('ev-9', 't2', 9, 30, [{ content: 'b', status: 'in_progress', priority: 'medium' }]),
    ]
    const out = taskSnapshotsOf(items)
    expect(out).toHaveLength(2)
    expect(out[0].turnId).toBe('t2') // 倒序：新 → 旧
    expect(out[1].turnId).toBe('t1')
    expect(out[1].items[0].content).toBe('a') // 末次覆写，非首写
    expect(out[1].itemId).toBe('ev-4') // 跳转锚=末次写入卡
  })

  it('跨 turn 内容相同（同份清单续写）合并为一组，锚随末次写入', () => {
    const items = [
      todoCard('ev-3', 't1', 3, 10, [{ content: 'a', status: 'in_progress', priority: 'medium' }]),
      todoCard('ev-4', 't2', 4, 20, [{ content: 'a', status: 'in_progress', priority: 'medium' }]),
      todoCard('ev-9', 't3', 9, 30, [{ content: 'a', status: 'completed', priority: 'medium' }]),
    ]
    const out = taskSnapshotsOf(items)
    expect(out).toHaveLength(2)
    expect(out[0].turnId).toBe('t3') // 倒序：新 → 旧
    expect(out[1].turnId).toBe('t2') // t1+t2 末态相同合并，锚=末次
    expect(out[1].itemId).toBe('ev-4')
    expect(out[1].ts).toBe(20)
  })

  it('仅状态推进（内容相同状态不同）不合并——进度档位各自成组', () => {
    const items = [
      todoCard('ev-3', 't1', 3, 10, [{ content: 'a', status: 'in_progress', priority: 'medium' }]),
      todoCard('ev-4', 't2', 4, 20, [{ content: 'a', status: 'completed', priority: 'medium' }]),
    ]
    const out = taskSnapshotsOf(items)
    expect(out).toHaveLength(2)
  })

  it('清空写入（空 items）不立组；args 缺失/畸形跳过不炸', () => {
    const items = [
      todoCard('ev-3', 't1', 3, 10, []), // 清空
      todoCard('ev-4', 't1', 4, 20, [{ content: 'a', status: 'pending', priority: 'low' }]),
      { ...todoCard('ev-5', 't2', 5, 30, [{ content: 'x', status: 'pending', priority: 'low' }]), content: { tool: 'todo_write' } }, // 无 args
    ]
    const out = taskSnapshotsOf(items)
    expect(out).toHaveLength(1)
    expect(out[0].turnId).toBe('t1')
  })

  it('无 turnId 的写入落空串组（分组键容错）', () => {
    const items = [todoCard('ev-3', '', 3, 10, [{ content: 'a', status: 'pending', priority: 'low' }])]
    const out = taskSnapshotsOf(items)
    expect(out).toHaveLength(1)
    expect(out[0].turnId).toBe('')
  })
})
