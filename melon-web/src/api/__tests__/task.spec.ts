// 阶段10 Task 8：api 层扩展单测（未公开的设计文档 §1.1/§1.2）
// 覆盖：
// 1. 新导出存在性：taskApi.importTask/stopDag/getDagStatus/listDags、onDagStatusChanged、
//    genericTaskApi.list/save/remove、onGenericTaskChanged；类型 NodeStatus/DagNodeInfo/DagRunInfo（编译期断言）
// 2. taskApi.run 返回 {dagRunId, runIds} 透传（runIds 仅首波就绪节点，不假定 runIds[taskId] 存在）
// 3. onDagStatusChanged 订阅转发 + 退订
// 4. genericTaskApi.list：config/list 裸 string[] + 前缀 tasks/generic/ 过滤 + config/get 裸值聚合
// 5. genericTaskApi.save/remove：section=tasks/generic/{id}、scope=shared
// 6. onGenericTaskChanged：仅 scope==='shared' 且 section 前缀匹配时触发

import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  notifHandlers: new Map<string, (p: any) => void>(),
  callMock: vi.fn(),
}))

vi.mock('@/api/client', () => ({
  rpcClient: {
    call: h.callMock,
    onNotification: vi.fn((method: string, handler: any) => {
      h.notifHandlers.set(method, handler)
      return () => {
        h.notifHandlers.delete(method)
      }
    }),
  },
}))

vi.mock('@/api/error-handler', () => ({
  handleRpcError: vi.fn(),
}))

import { taskApi, onDagStatusChanged } from '@/api/task'
import type {
  TaskDefinition,
  TaskRunInfo,
  NodeStatus,
  DagNodeInfo,
  DagRunInfo,
} from '@/api/task'
import { genericTaskApi, onGenericTaskChanged } from '@/api/config'

describe('阶段10 api 层扩展', () => {
  beforeEach(() => {
    h.notifHandlers.clear()
    h.callMock.mockReset()
  })

  it('新导出存在：4 个新 RPC + onDagStatusChanged + genericTaskApi + onGenericTaskChanged', () => {
    expect(typeof taskApi.importTask).toBe('function')
    expect(typeof taskApi.stopDag).toBe('function')
    expect(typeof taskApi.getDagStatus).toBe('function')
    expect(typeof taskApi.listDags).toBe('function')
    expect(typeof onDagStatusChanged).toBe('function')
    expect(typeof genericTaskApi.list).toBe('function')
    expect(typeof genericTaskApi.save).toBe('function')
    expect(typeof genericTaskApi.remove).toBe('function')
    expect(typeof onGenericTaskChanged).toBe('function')
  })

  it('类型编译期断言：NodeStatus/DagNodeInfo/DagRunInfo + TaskDefinition 收窄 + TaskRunInfo.dagRunId', () => {
    const status: NodeStatus = 'skipped'
    const node: DagNodeInfo = {
      taskId: 'build',
      label: '构建',
      status,
      runId: null,
      dependsOn: ['prepare'],
    }
    const dag: DagRunInfo = {
      dagRunId: 'dag-1',
      rootTaskId: 'build',
      status: 'running',
      nodes: [node],
      startedAt: 1,
      finishedAt: null,
    }
    const def: TaskDefinition = {
      id: 'build',
      label: '构建',
      type: 'process',
      command: 'make',
      args: [],
      presentation: { focus: true, clear: false }, // D11：panel 字段已废弃
      dependsOn: ['prepare'],
    }
    const runInfo: TaskRunInfo = {
      runId: 'r1',
      taskId: 'build',
      taskLabel: '构建',
      status: 'running',
      exitCode: null,
      startedAt: 1,
      finishedAt: null,
      dagRunId: 'dag-1',
    }
    expect(dag.nodes[0].dependsOn).toEqual(['prepare'])
    expect(def.presentation?.focus).toBe(true)
    expect(runInfo.dagRunId).toBe('dag-1')
  })

  it('taskApi.run 透传 {dagRunId, runIds}（runIds 仅首波就绪节点）', async () => {
    h.callMock.mockResolvedValueOnce({ dagRunId: 'dag-1', runIds: { prepare: 'r1' } })
    const result = await taskApi.run('build', '/ws')
    expect(h.callMock).toHaveBeenCalledWith('#core-task', 'task/run', { taskId: 'build', rootPath: '/ws', file: undefined })
    expect(result).toEqual({ dagRunId: 'dag-1', runIds: { prepare: 'r1' } })
    // 不得假定 runIds[taskId] 存在
    expect(result.runIds['build']).toBeUndefined()
  })

  it('4 个新 RPC 参数/目标透传', async () => {
    const def: TaskDefinition = { id: 't1', label: 'T1', command: 'echo', args: [] }
    h.callMock.mockResolvedValue({ taskId: 't1' })
    await taskApi.importTask(def, '/ws')
    expect(h.callMock).toHaveBeenCalledWith('#core-task', 'task/import', { definition: def, rootPath: '/ws' })

    await taskApi.stopDag('dag-1')
    expect(h.callMock).toHaveBeenCalledWith('#core-task', 'task/stopDag', { dagRunId: 'dag-1' })

    h.callMock.mockResolvedValueOnce({ dagRunId: 'dag-1' })
    await taskApi.getDagStatus('dag-1')
    expect(h.callMock).toHaveBeenCalledWith('#core-task', 'task/getDagStatus', { dagRunId: 'dag-1' })

    h.callMock.mockResolvedValueOnce({ dags: [] })
    await taskApi.listDags('/ws')
    expect(h.callMock).toHaveBeenCalledWith('#core-task', 'task/listDags', { rootPath: '/ws' })
  })

  it('onDagStatusChanged 订阅转发全量 DagRunInfo，退订后不再触发', () => {
    const received: DagRunInfo[] = []
    const off = onDagStatusChanged((info) => received.push(info))
    const handler = h.notifHandlers.get('task/onDagStatusChanged')
    expect(handler).toBeDefined()
    const dag: DagRunInfo = {
      dagRunId: 'dag-1',
      rootTaskId: 'build',
      status: 'completed',
      nodes: [],
      startedAt: 1,
      finishedAt: 2,
    }
    handler!(dag)
    expect(received).toEqual([dag])
    off()
    expect(h.notifHandlers.has('task/onDagStatusChanged')).toBe(false)
  })

  it('genericTaskApi.list：config/list 裸 string[] + 前缀过滤 + config/get 裸值聚合', async () => {
    const defA: TaskDefinition = { id: 'a', label: 'A', command: 'echo', args: ['a'] }
    const defB: TaskDefinition = { id: 'b', label: 'B', command: 'echo', args: ['b'] }
    h.callMock.mockImplementation(async (_target: string, method: string, params: any) => {
      if (method === 'config/list') return ['tasks/generic/a', 'tasks/generic/b', 'workspace.recent']
      if (method === 'config/get') {
        if (params.section === 'tasks/generic/a') return defA
        if (params.section === 'tasks/generic/b') return defB
        return null
      }
      return null
    })
    const defs = await genericTaskApi.list()
    expect(defs).toEqual([defA, defB])
    // 未对非前缀 section 发起 config/get
    const getSections = h.callMock.mock.calls
      .filter((c) => c[1] === 'config/get')
      .map((c) => c[2].section)
    expect(getSections).toEqual(['tasks/generic/a', 'tasks/generic/b'])
  })

  it('genericTaskApi.save/remove：section=tasks/generic/{id}、scope=shared', async () => {
    h.callMock.mockResolvedValue(undefined)
    const def: TaskDefinition = { id: 'lint', label: 'Lint', command: 'eslint', args: ['.'] }
    await genericTaskApi.save(def)
    expect(h.callMock).toHaveBeenCalledWith('#core-config', 'config/set', {
      section: 'tasks/generic/lint',
      scope: 'shared',
      value: def,
    })
    await genericTaskApi.remove('lint')
    expect(h.callMock).toHaveBeenCalledWith('#core-config', 'config/delete', {
      section: 'tasks/generic/lint',
      scope: 'shared',
    })
  })

  it('onGenericTaskChanged：仅 shared + tasks/generic/ 前缀触发', () => {
    let hits = 0
    onGenericTaskChanged(() => hits++)
    const handler = h.notifHandlers.get('config/changed')
    expect(handler).toBeDefined()
    handler!({ section: 'tasks/generic/a', scope: 'shared' })
    expect(hits).toBe(1)
    handler!({ section: 'tasks/generic/a', scope: 'private' })
    handler!({ section: 'workspace.recent', scope: 'shared' })
    handler!({ scope: 'shared' })
    handler!(null)
    expect(hits).toBe(1)
  })
})
