// useTasks 单测（阶段10 未公开的设计文档 §2）
// 覆盖：
// 1. schema 校验全部分支（id 空/含 /\:*?"<>| 非法字符、label/command 空、
//    args/dependsOn 非 string[]、type 非 'process'）——校验失败抛错且不发 RPC
// 2. subscribe 返回退订函数；onDagStatusChanged → state.dags upsert（终态保留）
// 3. onGenericTaskChanged → refreshGeneric 被调（genericTaskApi.list 再次触发）
// 4. refresh* 填充 state；runTask → taskApi.run + presentation clear/focus（D12-1 搬家自 RunView）
//    + 成功后 emitViewAction 打开 output 输出面板；onTaskStatusChanged 终态捕获 exitCodes

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { TaskDefinition, TaskRunInfo, DagRunInfo } from '@/api/task'

const h = vi.hoisted(() => ({
  taskApi: {
    list: vi.fn(),
    listDags: vi.fn(),
    run: vi.fn(),
    stopDag: vi.fn(),
    importTask: vi.fn(),
  },
  genericTaskApi: {
    list: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
  },
  dagHandlers: new Set<(info: DagRunInfo) => void>(),
  statusHandlers: new Set<(info: TaskRunInfo) => void>(),
  genericHandlers: new Set<() => void>(),
  emitViewAction: vi.fn(),
  emitPanelAction: vi.fn(),
}))

vi.mock('@/api/task', () => ({
  taskApi: h.taskApi,
  onDagStatusChanged: (handler: (info: DagRunInfo) => void) => {
    h.dagHandlers.add(handler)
    return () => {
      h.dagHandlers.delete(handler)
    }
  },
  onTaskStatusChanged: (handler: (info: TaskRunInfo) => void) => {
    h.statusHandlers.add(handler)
    return () => {
      h.statusHandlers.delete(handler)
    }
  },
}))

vi.mock('@/api/config', () => ({
  genericTaskApi: h.genericTaskApi,
  onGenericTaskChanged: (handler: () => void) => {
    h.genericHandlers.add(handler)
    return () => {
      h.genericHandlers.delete(handler)
    }
  },
}))

vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: h.emitViewAction,
  emitPanelAction: h.emitPanelAction,
}))

import { useTasks, validateTaskDefinition, _resetForTest } from '../useTasks'

function validDef(overrides: Partial<TaskDefinition> = {}): TaskDefinition {
  return {
    id: 'lint',
    label: 'Lint',
    command: 'npm',
    args: ['run', 'lint'],
    ...overrides,
  }
}

function fakeDag(overrides: Partial<DagRunInfo> = {}): DagRunInfo {
  return {
    dagRunId: 'dag-1',
    rootTaskId: 'build',
    status: 'running',
    nodes: [
      { taskId: 'clean', label: 'Clean', status: 'completed', runId: 'run-1', dependsOn: [] },
      { taskId: 'build', label: 'Build', status: 'running', runId: 'run-2', dependsOn: ['clean'] },
    ],
    startedAt: 1000,
    finishedAt: null,
    ...overrides,
  }
}

function fireDagStatus(info: DagRunInfo) {
  h.dagHandlers.forEach((fn) => fn(info))
}

function fireGenericChanged() {
  h.genericHandlers.forEach((fn) => fn())
}

function fakeRun(overrides: Partial<TaskRunInfo> = {}): TaskRunInfo {
  return {
    runId: 'run-1',
    taskId: 'build',
    taskLabel: 'Build',
    status: 'completed',
    exitCode: 0,
    startedAt: 1000,
    finishedAt: 2000,
    ...overrides,
  }
}

function fireTaskStatus(info: TaskRunInfo) {
  h.statusHandlers.forEach((fn) => fn(info))
}

describe('validateTaskDefinition schema 校验', () => {
  it('合法定义（含可选字段全量）通过', () => {
    expect(
      validateTaskDefinition(
        validDef({ type: 'process', dependsOn: ['clean'], cwd: '.', env: { A: '1' } }),
      ),
    ).toBeNull()
  })

  it('合法定义（省略 type/dependsOn）通过', () => {
    expect(validateTaskDefinition(validDef())).toBeNull()
  })

  it('id 为空 / 纯空白 → 报错', () => {
    expect(validateTaskDefinition(validDef({ id: '' }))).toBeTruthy()
    expect(validateTaskDefinition(validDef({ id: '   ' }))).toBeTruthy()
  })

  it.each(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])('id 含非法字符 %s → 报错', (ch) => {
    expect(validateTaskDefinition(validDef({ id: `a${ch}b` }))).toBeTruthy()
  })

  it('label 为空 → 报错', () => {
    expect(validateTaskDefinition(validDef({ label: '' }))).toBeTruthy()
    expect(validateTaskDefinition(validDef({ label: '  ' }))).toBeTruthy()
  })

  it('command 为空 → 报错', () => {
    expect(validateTaskDefinition(validDef({ command: '' }))).toBeTruthy()
    expect(validateTaskDefinition(validDef({ command: '  ' }))).toBeTruthy()
  })

  it('args 非 string[] → 报错', () => {
    expect(validateTaskDefinition(validDef({ args: 'run' as any }))).toBeTruthy()
    expect(validateTaskDefinition(validDef({ args: [1, 2] as any }))).toBeTruthy()
    expect(validateTaskDefinition(validDef({ args: ['a', 1] as any }))).toBeTruthy()
  })

  it('dependsOn 非 string[] → 报错', () => {
    expect(validateTaskDefinition(validDef({ dependsOn: 'clean' as any }))).toBeTruthy()
    expect(validateTaskDefinition(validDef({ dependsOn: ['clean', 1] as any }))).toBeTruthy()
  })

  it("type 非 'process' → 报错", () => {
    expect(validateTaskDefinition(validDef({ type: 'shell' as any }))).toBeTruthy()
    expect(validateTaskDefinition(validDef({ type: 'npm' as any }))).toBeTruthy()
  })
})

describe('useTasks', () => {
  beforeEach(() => {
    _resetForTest()
    // rootPath 显式必传契约（2026-09-17）：用例先注入工作区再触发 RPC
    const { setRootPath } = useTasks()
    setRootPath('C:\mock-ws')
    vi.clearAllMocks()
    h.dagHandlers.clear()
    h.statusHandlers.clear()
    h.genericHandlers.clear()
    h.taskApi.list.mockResolvedValue({ tasks: [] })
    h.taskApi.listDags.mockResolvedValue({ dags: [] })
    h.genericTaskApi.list.mockResolvedValue([])
    h.genericTaskApi.save.mockResolvedValue(undefined)
    h.genericTaskApi.remove.mockResolvedValue(undefined)
    h.taskApi.importTask.mockResolvedValue({ taskId: 'lint' })
  })

  // ── refresh* ──

  it('refreshTasks 填充 state.tasks', async () => {
    h.taskApi.list.mockResolvedValue({ tasks: [validDef()] })
    const { state, refreshTasks } = useTasks()
    await refreshTasks()
    expect(h.taskApi.list).toHaveBeenCalledTimes(1)
    expect(state.tasks).toHaveLength(1)
    expect(state.tasks[0].id).toBe('lint')
    expect(state.error).toBe('')
  })

  it('refreshTasks 失败：error 落 state 且不抛出（不阻塞工作区链路）', async () => {
    h.taskApi.list.mockRejectedValue(new Error('boom'))
    const { state, refreshTasks } = useTasks()
    await expect(refreshTasks()).resolves.toBeUndefined()
    expect(state.error).toBe('boom')
  })

  it('refreshDags 将 listDags 结果 upsert 进 state.dags', async () => {
    h.taskApi.listDags.mockResolvedValue({ dags: [fakeDag()] })
    const { state, refreshDags } = useTasks()
    await refreshDags()
    expect(state.dags.get('dag-1')?.status).toBe('running')
  })

  it('setRootPath 切换工作区：清空历史残留 + refreshDags/onDagStatusChanged 按 root 过滤', async () => {
    // 项目 A 运行历史在库（模拟上个项目的残留）
    const { state, setRootPath, refreshDags, subscribe } = useTasks()
    state.dags.set('dag-old', fakeDag({ dagRunId: 'dag-old', rootPath: 'E:/ws/a' }))
    subscribe()

    // 切到项目 B：残留清空，后续数据按 root=B 过滤
    setRootPath('E:\\ws\\b')
    expect(state.dags.size).toBe(0)

    h.taskApi.listDags.mockResolvedValue({
      dags: [
        fakeDag({ dagRunId: 'dag-b1', rootPath: 'E:/ws/b' }),
        fakeDag({ dagRunId: 'dag-a1', rootPath: 'E:/ws/a' }),
      ],
    })
    await refreshDags()
    expect(state.dags.has('dag-b1')).toBe(true)
    expect(state.dags.has('dag-a1')).toBe(false)

    // 实时广播（无差别投递）同样按 root 过滤
    fireDagStatus(fakeDag({ dagRunId: 'dag-b2', rootPath: 'e:/WS/b' }))
    fireDagStatus(fakeDag({ dagRunId: 'dag-a2', rootPath: 'E:/ws/a' }))
    expect(state.dags.has('dag-b2')).toBe(true)
    expect(state.dags.has('dag-a2')).toBe(false)
  })

  it('setRootPath 同 root 重复注入不重复清空（幂等）', () => {
    const { state, setRootPath } = useTasks()
    setRootPath('E:/ws/a')
    state.dags.set('dag-1', fakeDag())
    setRootPath('e:/ws/a') // 大小写不同的同一 root：归一后相同，不清空
    expect(state.dags.size).toBe(1)
  })

  it('refreshGeneric 填充 state.genericTasks', async () => {
    h.genericTaskApi.list.mockResolvedValue([validDef()])
    const { state, refreshGeneric } = useTasks()
    await refreshGeneric()
    expect(state.genericTasks).toHaveLength(1)
  })

  // ── runTask / stopDag ──

  it('runTask 调 taskApi.run 并 emitViewAction 打开 output 输出面板（D12）', async () => {
    h.taskApi.run.mockResolvedValue({ dagRunId: 'dag-1', runIds: { clean: 'run-1' } })
    const { runTask } = useTasks()
    const res = await runTask('build', 'src/main.ts')
    expect(h.taskApi.run).toHaveBeenCalledWith('build', 'C:\mock-ws', 'src/main.ts')
    expect(res.dagRunId).toBe('dag-1')
    expect(h.emitViewAction).toHaveBeenCalledWith({
      viewId: 'output',
      action: 'open',
      target: 'bottom-left',
    })
  })

  it('runTask：presentation clear/focus → 运行前清空并聚焦输出面板（D12-1 搬家自 RunView）', async () => {
    h.taskApi.run.mockResolvedValue({ dagRunId: 'dag-1', runIds: {} })
    const { state, runTask } = useTasks()
    state.tasks = [validDef({ presentation: { focus: true, clear: true } })]
    await runTask('lint')
    // clear：panel-action 的 panel 用驼峰
    expect(h.emitPanelAction).toHaveBeenCalledWith({
      panel: 'bottomLeft',
      viewId: 'output',
      actionId: 'clear',
    })
    // focus：view-action 的 target 用连字符
    expect(h.emitViewAction).toHaveBeenCalledWith({
      viewId: 'output',
      action: 'open',
      target: 'bottom-left',
    })
    // clear/focus 均先于 run RPC（执行前清空，为输出腾干净视图）
    expect(h.emitPanelAction.mock.invocationCallOrder[0]).toBeLessThan(
      h.taskApi.run.mock.invocationCallOrder[0],
    )
    expect(h.emitViewAction.mock.invocationCallOrder[0]).toBeLessThan(
      h.taskApi.run.mock.invocationCallOrder[0],
    )
  })

  it('runTask：presentation clear/focus 均 false → 不发面板动作，仅成功后开输出面板', async () => {
    h.taskApi.run.mockResolvedValue({ dagRunId: 'dag-1', runIds: {} })
    const { state, runTask } = useTasks()
    state.tasks = [validDef({ presentation: { focus: false, clear: false } })]
    await runTask('lint')
    expect(h.emitPanelAction).not.toHaveBeenCalled()
    expect(h.emitViewAction).toHaveBeenCalledTimes(1)
    expect(h.emitViewAction).toHaveBeenCalledWith({
      viewId: 'output',
      action: 'open',
      target: 'bottom-left',
    })
  })

  it('runTask 失败：error 落 state 并向上抛，不发 viewAction', async () => {
    h.taskApi.run.mockRejectedValue(new Error('run failed'))
    const { state, runTask } = useTasks()
    await expect(runTask('build')).rejects.toThrow('run failed')
    expect(state.error).toBe('run failed')
    expect(h.emitViewAction).not.toHaveBeenCalled()
    expect(h.emitPanelAction).not.toHaveBeenCalled()
  })

  it('stopDag 调 taskApi.stopDag', async () => {
    h.taskApi.stopDag.mockResolvedValue(undefined)
    const { stopDag } = useTasks()
    await stopDag('dag-1')
    expect(h.taskApi.stopDag).toHaveBeenCalledWith('dag-1')
  })

  // ── importGeneric / saveGeneric（schema 校验前置） ──

  it('importGeneric 合法定义 → taskApi.importTask + refreshTasks', async () => {
    const { state, importGeneric } = useTasks()
    await importGeneric(validDef())
    expect(h.taskApi.importTask).toHaveBeenCalledTimes(1)
    expect(h.taskApi.list).toHaveBeenCalledTimes(1) // refreshTasks 被触发
    expect(state.error).toBe('')
  })

  it('importGeneric 非法定义 → 抛错且不发 RPC', async () => {
    const { state, importGeneric } = useTasks()
    await expect(importGeneric(validDef({ id: 'a/b' }))).rejects.toThrow()
    expect(h.taskApi.importTask).not.toHaveBeenCalled()
    expect(h.taskApi.list).not.toHaveBeenCalled()
    expect(state.error).toBeTruthy()
  })

  it('saveGeneric 合法定义 → genericTaskApi.save + refreshGeneric', async () => {
    const { saveGeneric } = useTasks()
    await saveGeneric(validDef())
    expect(h.genericTaskApi.save).toHaveBeenCalledWith(validDef())
    expect(h.genericTaskApi.list).toHaveBeenCalledTimes(1) // refreshGeneric 被触发
  })

  it.each([
    ['id 空', { id: '' }],
    ['id 含 |', { id: 'a|b' }],
    ['label 空', { label: '' }],
    ['command 空', { command: '' }],
    ['args 非 string[]', { args: [1] as any }],
    ['dependsOn 非 string[]', { dependsOn: [1] as any }],
    ['type 非法', { type: 'shell' as any }],
  ])('saveGeneric %s → 抛错且不发 RPC', async (_name, bad) => {
    const { saveGeneric } = useTasks()
    await expect(saveGeneric(validDef(bad))).rejects.toThrow()
    expect(h.genericTaskApi.save).not.toHaveBeenCalled()
    expect(h.genericTaskApi.list).not.toHaveBeenCalled()
  })

  it('removeGeneric → genericTaskApi.remove + refreshGeneric', async () => {
    const { removeGeneric } = useTasks()
    await removeGeneric('lint')
    expect(h.genericTaskApi.remove).toHaveBeenCalledWith('lint')
    expect(h.genericTaskApi.list).toHaveBeenCalledTimes(1)
  })

  // ── subscribe ──

  it('subscribe：onDagStatusChanged → state.dags upsert（running → completed 覆盖，终态保留）', async () => {
    const { state, subscribe } = useTasks()
    const off = subscribe()

    fireDagStatus(fakeDag())
    expect(state.dags.get('dag-1')?.status).toBe('running')

    // 全量覆盖：同一 dagRunId 的后续通知 upsert
    fireDagStatus(fakeDag({ status: 'completed', finishedAt: 2000 }))
    const dag = state.dags.get('dag-1')
    expect(dag?.status).toBe('completed')
    expect(dag?.finishedAt).toBe(2000)

    // 终态保留：再来一条其他 dag 的通知不清空已完成 dag
    fireDagStatus(fakeDag({ dagRunId: 'dag-2', status: 'failed' }))
    expect(state.dags.get('dag-1')?.status).toBe('completed')
    expect(state.dags.get('dag-2')?.status).toBe('failed')

    off()
  })

  it('subscribe：onGenericTaskChanged → refreshGeneric 被调', async () => {
    h.genericTaskApi.list.mockResolvedValue([validDef()])
    const { state, subscribe } = useTasks()
    const off = subscribe()

    fireGenericChanged()
    await vi.waitFor(() => expect(h.genericTaskApi.list).toHaveBeenCalledTimes(1))
    expect(state.genericTasks).toHaveLength(1)

    off()
  })

  it('subscribe 返回退订函数：退订后通知不再生效', async () => {
    const { state, subscribe } = useTasks()
    const off = subscribe()
    off()

    fireDagStatus(fakeDag())
    expect(state.dags.size).toBe(0)

    fireGenericChanged()
    await Promise.resolve()
    expect(h.genericTaskApi.list).not.toHaveBeenCalled()
  })

  it('subscribe：onTaskStatusChanged 终态 → state.exitCodes 捕获退出码（running 不记，D12-2）', () => {
    const { state, subscribe } = useTasks()
    const off = subscribe()

    // running 不记（exitCode 尚不可得）
    fireTaskStatus(fakeRun({ status: 'running', exitCode: null, finishedAt: null }))
    expect(state.exitCodes.size).toBe(0)

    // 终态捕获：completed=0 / failed=1
    fireTaskStatus(fakeRun({ runId: 'run-1', status: 'completed', exitCode: 0 }))
    fireTaskStatus(
      fakeRun({ runId: 'run-2', taskId: 'test', taskLabel: 'Test', status: 'failed', exitCode: 1 }),
    )
    expect(state.exitCodes.get('run-1')).toBe(0)
    expect(state.exitCodes.get('run-2')).toBe(1)

    off()
    fireTaskStatus(fakeRun({ runId: 'run-3', status: 'failed', exitCode: 2 }))
    expect(state.exitCodes.has('run-3')).toBe(false)
  })
})
