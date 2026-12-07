// 阶段10 Task 9：task DAG 剧本 mock + config mock 测试
//
// 契约依据：未公开的设计文档 §3/§5
// - task/run → { dagRunId, runIds }；runIds 仅含首波就绪节点（无依赖者），入口任务可能不在其中
// - task/onDagStatusChanged → 全量 DagRunInfo（camelCase），节点六态小写
// - 级联跳过：节点 failed → 后继 pending 传递闭包置 skipped → DagRun 判 failed
// - config/set|delete（shared）后广播 config/changed {section, scope:'shared'}
//
// 失败剧本约定：节点 taskId 以 'fail-' 前缀者运行失败（mock 表内置
// fail-build(dependsOn clean) / fail-test(dependsOn fail-build) 失败链）。

import { describe, it, expect, vi, beforeAll } from 'vitest'

// 内存版 rpcClient：call 路由到 mockCall，onNotification/dispatchNotification 互通，
// 使 mock 通知桥接（initMockNotificationBridge）与 config/changed 桥接在测试中生效。
vi.mock('@/api/client', () => {
  const handlers = new Map<string, Set<(p: any) => void>>()
  return {
    rpcClient: {
      call: async (_target: string, method: string, params: any) => {
        const { mockCall } = await import('@/mock/index')
        return mockCall(method, params)
      },
      onNotification: (method: string, h: (p: any) => void) => {
        let set = handlers.get(method)
        if (!set) {
          set = new Set()
          handlers.set(method, set)
        }
        set.add(h)
        return () => {
          set!.delete(h)
        }
      },
      dispatchNotification: (method: string, params: any) => {
        for (const h of handlers.get(method) ?? []) h(params)
      },
    },
  }
})

import { rpcClient } from '@/api/client'
import { taskApi, onDagStatusChanged, onTaskStatusChanged, type DagRunInfo } from '@/api/task'
import { configApi, genericTaskApi } from '@/api/config'
import { initMockNotificationBridge } from '@/mock/index'

beforeAll(() => {
  initMockNotificationBridge()
})

async function waitFor(cond: () => boolean, timeout = 8000): Promise<void> {
  const start = Date.now()
  while (!cond()) {
    if (Date.now() - start > timeout) throw new Error('waitFor 超时')
    await new Promise((r) => setTimeout(r, 10))
  }
}

/** 提取节点状态迁移序列（相邻事件去重），如 ['clean:pending', ..., 'clean:running', ...] */
function nodeTransitions(events: DagRunInfo[]): string[] {
  const seq: string[] = []
  let prev = new Map<string, string>()
  for (const e of events) {
    for (const n of e.nodes) {
      if (prev.get(n.taskId) !== n.status) seq.push(`${n.taskId}:${n.status}`)
    }
    prev = new Map(e.nodes.map((n) => [n.taskId, n.status]))
  }
  return seq
}

function assertOrder(seq: string[], ...expected: string[]): void {
  let last = -1
  for (const item of expected) {
    const idx = seq.indexOf(item, last + 1)
    expect(idx, `序列中应存在 ${item}（实际: ${seq.join(', ')}）`).toBeGreaterThan(last)
    last = idx
  }
}

describe('task DAG 剧本 mock', () => {
  it('成功链：run(test) → clean→build→test 依次 completed，DagRun completed', async () => {
    const dagEvents: DagRunInfo[] = []
    const off = onDagStatusChanged((info) => dagEvents.push(info))
    try {
      const res = await taskApi.run('test', '/ws')
      expect(res.dagRunId).toMatch(/^mock-dag-/)
      // runIds 仅含首波就绪节点：clean 是唯一无依赖者；入口 test 不在其中
      expect(Object.keys(res.runIds)).toEqual(['clean'])
      expect(res.runIds['test']).toBeUndefined()

      const mine = () => dagEvents.filter((e) => e.dagRunId === res.dagRunId)
      await waitFor(() => mine().some((e) => e.status === 'completed'))

      const events = mine()
      // 首次广播：dag running + 全节点 pending（后端 §5.1 步骤5）
      expect(events[0].status).toBe('running')
      expect(events[0].nodes.every((n) => n.status === 'pending')).toBe(true)

      const final = events[events.length - 1]
      expect(final.status).toBe('completed')
      expect(final.finishedAt).toEqual(expect.any(Number))
      for (const id of ['clean', 'build', 'test']) {
        const node = final.nodes.find((n) => n.taskId === id)
        expect(node?.status).toBe('completed')
        expect(node?.runId).toBeTruthy()
      }

      assertOrder(
        nodeTransitions(events),
        'clean:running',
        'clean:completed',
        'build:running',
        'build:completed',
        'test:running',
        'test:completed',
      )
    } finally {
      off()
    }
  })

  it('失败链：run(fail-test) → clean completed → fail-build failed → fail-test skipped → dag failed', async () => {
    const dagEvents: DagRunInfo[] = []
    const nodeEvents: any[] = []
    const offDag = onDagStatusChanged((info) => dagEvents.push(info))
    const offNode = onTaskStatusChanged((info) => nodeEvents.push(info))
    try {
      const res = await taskApi.run('fail-test', '/ws')
      expect(Object.keys(res.runIds)).toEqual(['clean'])

      const mine = () => dagEvents.filter((e) => e.dagRunId === res.dagRunId)
      await waitFor(() => mine().some((e) => e.status === 'failed'))

      const events = mine()
      const final = events[events.length - 1]
      expect(final.status).toBe('failed')
      expect(final.finishedAt).toEqual(expect.any(Number))

      const byId = (id: string) => final.nodes.find((n) => n.taskId === id)
      expect(byId('clean')?.status).toBe('completed')
      expect(byId('fail-build')?.status).toBe('failed')
      expect(byId('fail-test')?.status).toBe('skipped')
      // skipped 节点从未启动，无 runId（后端：未启动节点无 TaskRun）
      expect(byId('fail-test')?.runId).toBeNull()

      assertOrder(
        nodeTransitions(events),
        'clean:running',
        'clean:completed',
        'fail-build:running',
        'fail-build:failed',
        'fail-test:skipped',
      )

      // 节点级 onStatusChanged 携带 dagRunId（TaskRunInfo 扩展字段）
      const myNodeEvents = nodeEvents.filter((e) => e.dagRunId === res.dagRunId)
      expect(myNodeEvents.some((e) => e.taskId === 'fail-build' && e.status === 'failed')).toBe(true)
    } finally {
      offDag()
      offNode()
    }
  })

  it('无依赖任务：run(lint) → 单节点 DAG，runIds 含入口任务', async () => {
    const dagEvents: DagRunInfo[] = []
    const off = onDagStatusChanged((info) => dagEvents.push(info))
    try {
      const res = await taskApi.run('lint', '/ws')
      expect(Object.keys(res.runIds)).toEqual(['lint'])
      const mine = () => dagEvents.filter((e) => e.dagRunId === res.dagRunId)
      await waitFor(() => mine().some((e) => e.status === 'completed'))
      const final = mine()[mine().length - 1]
      expect(final.nodes).toHaveLength(1)
      expect(final.nodes[0].taskId).toBe('lint')
      expect(final.nodes[0].status).toBe('completed')
    } finally {
      off()
    }
  })

  it('stopDag：运行中停止 → running/pending 节点 cancelled，DagRun cancelled；getDagStatus/listDags 可查终态', async () => {
    const dagEvents: DagRunInfo[] = []
    const off = onDagStatusChanged((info) => dagEvents.push(info))
    try {
      // watch 为长运行任务（5s 完成时点），保证停止窗口确定
      const res = await taskApi.run('watch', '/ws')
      const mine = () => dagEvents.filter((e) => e.dagRunId === res.dagRunId)
      await waitFor(() =>
        mine().some((e) => e.nodes.some((n) => n.taskId === 'watch' && n.status === 'running')),
      )

      await taskApi.stopDag(res.dagRunId)
      await waitFor(() => mine().some((e) => e.status === 'cancelled'))

      const final = mine()[mine().length - 1]
      expect(final.status).toBe('cancelled')
      expect(final.finishedAt).toEqual(expect.any(Number))
      expect(final.nodes.every((n) => n.status === 'cancelled')).toBe(true)

      // 终态后可查询（含 listDags 重连恢复语义）
      const info = await taskApi.getDagStatus(res.dagRunId)
      expect(info.status).toBe('cancelled')
      const { dags } = await taskApi.listDags('/ws')
      expect(dags.some((d) => d.dagRunId === res.dagRunId)).toBe(true)

      // 未知 dagRunId → -32050
      await expect(taskApi.getDagStatus('mock-dag-nonexistent')).rejects.toMatchObject({
        code: -32050,
      })
    } finally {
      off()
    }
  })

  it('task/import：合法定义 upsert 后 list 可见；非法定义 -32602', async () => {
    const def = {
      id: 'imported-task',
      label: '导入的任务',
      type: 'process' as const,
      command: 'echo',
      args: ['hi'],
    }
    await expect(taskApi.importTask(def, '/ws')).resolves.toEqual({ taskId: 'imported-task' })
    const { tasks } = await taskApi.list('/ws')
    expect(tasks.some((t) => t.id === 'imported-task')).toBe(true)

    // 空 command → -32602
    await expect(
      taskApi.importTask({ ...def, id: 'bad-1', command: '' }, '/ws'),
    ).rejects.toMatchObject({ code: -32602 })
    // 非法字符 id → -32602
    await expect(
      taskApi.importTask({ ...def, id: 'bad/id' }, '/ws'),
    ).rejects.toMatchObject({ code: -32602 })
    // 未知 type → -32602
    await expect(
      taskApi.importTask({ ...def, id: 'bad-2', type: 'shell' as any }, '/ws'),
    ).rejects.toMatchObject({ code: -32602 })
  })

  it('依赖校验：dependsOn 未知任务 -32602；依赖成环 -32051', async () => {
    await taskApi.importTask({
      id: 'bad-dep',
      label: '坏依赖',
      command: 'echo',
      args: [],
      dependsOn: ['nonexistent-task'],
    }, '/ws')
    await expect(taskApi.run('bad-dep', '/ws')).rejects.toMatchObject({ code: -32602 })

    await taskApi.importTask({
      id: 'cycle-a',
      label: '环A',
      command: 'echo',
      args: [],
      dependsOn: ['cycle-b'],
    }, '/ws')
    await taskApi.importTask({
      id: 'cycle-b',
      label: '环B',
      command: 'echo',
      args: [],
      dependsOn: ['cycle-a'],
    }, '/ws')
    await expect(taskApi.run('cycle-a', '/ws')).rejects.toMatchObject({ code: -32051 })
  })
})

describe('config mock（通用任务存储）', () => {
  it('set 后广播 config/changed 且 get/list 可见；delete 后再广播', async () => {
    const changed: any[] = []
    const off = rpcClient.onNotification('config/changed', (p: any) => changed.push(p))
    try {
      const def = {
        id: 'lint',
        label: 'Lint',
        type: 'process' as const,
        command: 'eslint',
        args: ['.'],
      }
      await configApi.set('tasks/generic/lint', def, 'shared')
      await waitFor(() =>
        changed.some((p) => p.section === 'tasks/generic/lint' && p.scope === 'shared'),
      )

      await expect(configApi.get('tasks/generic/lint', 'shared')).resolves.toEqual(def)
      const sections = await configApi.list('shared')
      expect(sections).toContain('tasks/generic/lint')

      await configApi.delete('tasks/generic/lint', 'shared')
      await waitFor(() => changed.filter((p) => p.section === 'tasks/generic/lint').length >= 2)
      await expect(configApi.get('tasks/generic/lint', 'shared')).resolves.toBeNull()
    } finally {
      off()
    }
  })

  it('genericTaskApi：save → list 聚合可见 → remove 后消失', async () => {
    const def = {
      id: 'format',
      label: '格式化',
      type: 'process' as const,
      command: 'prettier',
      args: ['--write', '.'],
    }
    await genericTaskApi.save(def)
    const defs = await genericTaskApi.list()
    expect(defs.some((d) => d.id === 'format' && d.command === 'prettier')).toBe(true)

    await genericTaskApi.remove('format')
    const after = await genericTaskApi.list()
    expect(after.some((d) => d.id === 'format')).toBe(false)
  })
})
