// TasksView 单测（阶段10 未公开的设计文档 §3）
// 覆盖（task-11-brief Step 1）：
// 1. 三区块渲染（项目任务 / 运行历史 / 通用任务库）
// 2. 项目任务空态提示 + "从通用任务导入" 引导
// 3. 项目任务运行 → runTask + 成功 toast
// 4. DAG 状态树节点图标（pending○ running▶ completed✔ failed✖ skipped⊘ cancelled■）
// 5. 单节点停止 → taskApi.stop(runId)；停止整个编排 → stopDag(dagRunId)
// 6. 导入重名 → 确认弹窗（"将覆盖项目中的同名任务"）；无重名直接导入
// 7. 删除通用任务确认文案含"不影响已导入到项目的副本"
// 8. tasks:refresh 面板动作 → 三个 refresh 全调
// 9. D12-2 运行历史：终态折叠行（label/图标/退出码/时间/重跑）、running 置顶、
//    点击开输出面板+清空、20 条上限裁最旧终态（running 永不删）

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { reactive, nextTick } from 'vue'
import type { TaskDefinition, DagRunInfo } from '@/api/task'

const mocks = vi.hoisted(() => ({
  state: undefined as any,
  refreshTasks: vi.fn(),
  refreshDags: vi.fn(),
  refreshGeneric: vi.fn(),
  runTask: vi.fn(),
  stopDag: vi.fn(),
  importGeneric: vi.fn(),
  saveGeneric: vi.fn(),
  removeGeneric: vi.fn(),
  taskStop: vi.fn(),
  taskGetOutput: vi.fn().mockResolvedValue({ output: 'line-1\nline-2', truncated: false }),
  confirmDialog: vi.fn(),
  pushNotification: vi.fn(),
}))

vi.mock('@/composables/useTasks', () => ({
  useTasks: () => ({
    state: mocks.state,
    refreshTasks: mocks.refreshTasks,
    refreshDags: mocks.refreshDags,
    refreshGeneric: mocks.refreshGeneric,
    runTask: mocks.runTask,
    stopDag: mocks.stopDag,
    importGeneric: mocks.importGeneric,
    saveGeneric: mocks.saveGeneric,
    removeGeneric: mocks.removeGeneric,
    subscribe: () => () => {},
  }),
}))

vi.mock('@/api/task', () => ({
  taskApi: { stop: mocks.taskStop, getOutput: mocks.taskGetOutput },
}))

vi.mock('@/composables/useConfirmDialog', () => ({
  confirmDialog: mocks.confirmDialog,
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: mocks.pushNotification,
}))

import TasksView from '../TasksView.vue'
import { emitPanelAction, onPanelAction, onViewAction } from '@/composables/useEventBus'

function projectTask(overrides: Partial<TaskDefinition> = {}): TaskDefinition {
  return {
    id: 'build',
    label: '构建项目',
    command: 'cargo',
    args: ['build'],
    dependsOn: ['clean'],
    ...overrides,
  }
}

function genericTask(overrides: Partial<TaskDefinition> = {}): TaskDefinition {
  return {
    id: 'lint',
    label: '代码检查',
    command: 'cargo',
    args: ['clippy'],
    ...overrides,
  }
}

function dagWithStatuses(overrides: Partial<DagRunInfo> = {}): DagRunInfo {
  return {
    dagRunId: 'dag-abc123',
    rootTaskId: 'test',
    status: 'running',
    nodes: [
      { taskId: 'n-pending', label: '待运行', status: 'pending', runId: null, dependsOn: ['n-running'] },
      { taskId: 'n-running', label: '运行中', status: 'running', runId: 'run-1', dependsOn: [] },
      { taskId: 'n-completed', label: '已完成', status: 'completed', runId: 'run-0', dependsOn: [] },
      { taskId: 'n-failed', label: '已失败', status: 'failed', runId: 'run-2', dependsOn: [] },
      { taskId: 'n-skipped', label: '已跳过', status: 'skipped', runId: null, dependsOn: ['n-failed'] },
      { taskId: 'n-cancelled', label: '已取消', status: 'cancelled', runId: 'run-3', dependsOn: [] },
    ],
    startedAt: 1000,
    finishedAt: null,
    ...overrides,
  }
}

/** 终态 DagRun（历史折叠行用）：root=test，失败节点 run-2 / 根节点 run-9，起始 03:04:05 */
function terminalDag(overrides: Partial<DagRunInfo> = {}): DagRunInfo {
  return {
    dagRunId: 'dag-done',
    rootTaskId: 'test',
    status: 'failed',
    nodes: [
      { taskId: 'clean', label: '清理', status: 'completed', runId: 'run-1', dependsOn: [] },
      { taskId: 'test', label: '测试任务', status: 'failed', runId: 'run-2', dependsOn: ['clean'] },
    ],
    startedAt: new Date(2026, 0, 2, 3, 4, 5).getTime(),
    finishedAt: new Date(2026, 0, 2, 3, 4, 6).getTime(),
    ...overrides,
  }
}

function mountView() {
  return mount(TasksView, { global: { stubs: { Teleport: true } } })
}

beforeEach(() => {
  mocks.state = reactive({
    tasks: [] as TaskDefinition[],
    dags: new Map<string, DagRunInfo>(),
    exitCodes: new Map<string, number | null>(),
    genericTasks: [] as TaskDefinition[],
    loading: false,
    error: '',
  })
  vi.clearAllMocks()
  mocks.runTask.mockResolvedValue({ dagRunId: 'dag-1', runIds: {} })
  mocks.taskStop.mockResolvedValue(undefined)
  mocks.confirmDialog.mockResolvedValue(true)
})

describe('TasksView - 区块渲染', () => {
  it('三区块渲染：项目任务 / 运行历史 / 通用任务库', () => {
    const wrapper = mountView()
    const text = wrapper.text()
    expect(text).toContain('项目任务')
    expect(text).toContain('运行历史')
    expect(text).toContain('通用任务库')
    wrapper.unmount()
  })

  it('项目任务空态提示 + "从通用任务导入" 引导', () => {
    const wrapper = mountView()
    const empty = wrapper.find('.tasks-empty')
    expect(empty.exists()).toBe(true)
    expect(empty.text()).toContain('暂无项目任务')
    expect(empty.text()).toContain('从通用任务导入')
    wrapper.unmount()
  })

  it('项目任务列表渲染 label 与依赖信息', () => {
    mocks.state.tasks = [projectTask()]
    const wrapper = mountView()
    const row = wrapper.find('[data-task-id="build"]')
    expect(row.exists()).toBe(true)
    expect(row.text()).toContain('构建项目')
    expect(row.text()).toContain('依赖: clean')
    wrapper.unmount()
  })

  it('项目任务按名称排序渲染', () => {
    mocks.state.tasks = [
      projectTask({ id: 'z-task', label: 'Zulu task' }),
      projectTask({ id: 'a-task', label: 'Alpha task' }),
    ]
    const wrapper = mountView()
    const ids = wrapper.findAll('[data-task-id]').map((w) => w.attributes('data-task-id'))
    expect(ids).toEqual(['a-task', 'z-task'])
    wrapper.unmount()
  })
})

describe('TasksView - 项目任务运行', () => {
  it('点击运行 → runTask(taskId) + 成功 toast', async () => {
    mocks.state.tasks = [projectTask()]
    const wrapper = mountView()
    await wrapper.find('[data-task-id="build"] .task-run-btn').trigger('click')
    await nextTick()
    expect(mocks.runTask).toHaveBeenCalledTimes(1)
    expect(mocks.runTask.mock.calls[0][0]).toBe('build')
    expect(mocks.pushNotification).toHaveBeenCalledTimes(1)
    expect(mocks.pushNotification.mock.calls[0][0]).toBe('success')
    wrapper.unmount()
  })

  it('运行失败 → 错误 toast，无成功提示', async () => {
    mocks.runTask.mockRejectedValue(new Error('boom'))
    mocks.state.tasks = [projectTask()]
    const wrapper = mountView()
    await wrapper.find('[data-task-id="build"] .task-run-btn').trigger('click')
    await nextTick()
    await nextTick()
    expect(mocks.pushNotification).toHaveBeenCalledTimes(1)
    expect(mocks.pushNotification.mock.calls[0][0]).toBe('error')
    wrapper.unmount()
  })
})

describe('TasksView - DAG 状态树', () => {
  it('节点状态图标：pending○ running▶ completed✔ failed✖ skipped⊘ cancelled■', () => {
    mocks.state.dags.set('dag-abc123', dagWithStatuses())
    const wrapper = mountView()
    const expectIcon = (taskId: string, icon: string) => {
      const row = wrapper.find(`[data-node-id="${taskId}"]`)
      expect(row.exists()).toBe(true)
      expect(row.find('.node-icon').text()).toBe(icon)
    }
    expectIcon('n-pending', '○')
    expectIcon('n-running', '▶')
    expectIcon('n-completed', '✔')
    expectIcon('n-failed', '✖')
    expectIcon('n-skipped', '⊘')
    expectIcon('n-cancelled', '■')
    wrapper.unmount()
  })

  it('running 节点行内停止 → taskApi.stop(runId)', async () => {
    mocks.state.dags.set('dag-abc123', dagWithStatuses())
    const wrapper = mountView()
    const btn = wrapper.find('[data-node-id="n-running"] .node-stop-btn')
    expect(btn.exists()).toBe(true)
    await btn.trigger('click')
    expect(mocks.taskStop).toHaveBeenCalledWith('run-1')
    wrapper.unmount()
  })

  it('非 running 节点不显示行内停止按钮', () => {
    mocks.state.dags.set('dag-abc123', dagWithStatuses())
    const wrapper = mountView()
    expect(wrapper.find('[data-node-id="n-pending"] .node-stop-btn').exists()).toBe(false)
    expect(wrapper.find('[data-node-id="n-completed"] .node-stop-btn').exists()).toBe(false)
    wrapper.unmount()
  })

  it('停止整个编排 → stopDag(dagRunId)', async () => {
    mocks.state.dags.set('dag-abc123', dagWithStatuses())
    const wrapper = mountView()
    const btn = wrapper.find('[data-dag-id="dag-abc123"] .dag-stop-btn')
    expect(btn.exists()).toBe(true)
    await btn.trigger('click')
    expect(mocks.stopDag).toHaveBeenCalledWith('dag-abc123')
    wrapper.unmount()
  })

  it('终态编排不显示"停止整个编排"按钮', () => {
    mocks.state.dags.set('dag-abc123', { ...dagWithStatuses(), status: 'completed' })
    const wrapper = mountView()
    expect(wrapper.find('[data-dag-id="dag-abc123"] .dag-stop-btn').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('TasksView - 运行历史（D12-2）', () => {
  it('终态折叠单行：rootTaskId 对应 label + 状态图标 + 退出码 + 起始时间 + 重跑按钮', () => {
    mocks.state.dags.set('dag-done', terminalDag())
    // 失败节点优先：run-2（failed）的退出码
    mocks.state.exitCodes.set('run-1', 0)
    mocks.state.exitCodes.set('run-2', 1)
    const wrapper = mountView()
    const row = wrapper.find('[data-dag-id="dag-done"]')
    expect(row.classes()).toContain('hist-row')
    expect(row.text()).toContain('测试任务') // rootTaskId=test 对应节点 label
    expect(row.find('.dag-status').text()).toBe('✖') // failed
    expect(row.text()).toContain('退出码 1')
    expect(row.text()).toContain('03:04:05')
    expect(row.find('.hist-rerun-btn').exists()).toBe(true)
    // 折叠行不渲染节点状态树
    expect(row.find('.dag-node').exists()).toBe(false)
    wrapper.unmount()
  })

  it('退出码不可得（exitCodes 未捕获）时省略', () => {
    mocks.state.dags.set('dag-done', terminalDag({ status: 'completed', nodes: [
      { taskId: 'test', label: '测试任务', status: 'completed', runId: 'run-9', dependsOn: [] },
    ] }))
    const wrapper = mountView()
    expect(wrapper.find('[data-dag-id="dag-done"] .hist-exit').exists()).toBe(false)
    wrapper.unmount()
  })

  it('running 置顶展开（即使启动更早），终态按启动时间倒序', () => {
    const t0 = new Date(2026, 0, 2, 3, 4, 5).getTime()
    mocks.state.dags.set('dag-run', dagWithStatuses({ dagRunId: 'dag-run', startedAt: t0 }))
    mocks.state.dags.set('dag-new-done', terminalDag({ dagRunId: 'dag-new-done', startedAt: t0 + 5000 }))
    mocks.state.dags.set('dag-old-done', terminalDag({ dagRunId: 'dag-old-done', startedAt: t0 + 1000 }))
    const wrapper = mountView()
    const ids = wrapper.findAll('[data-dag-id]').map((w) => w.attributes('data-dag-id'))
    expect(ids).toEqual(['dag-run', 'dag-new-done', 'dag-old-done'])
    // running 仍是展开的状态树卡片
    expect(wrapper.find('[data-dag-id="dag-run"]').classes()).toContain('dag-card')
    wrapper.unmount()
  })

  it('重跑按钮 → runTask(rootTaskId)', async () => {
    mocks.state.dags.set('dag-done', terminalDag())
    const wrapper = mountView()
    await wrapper.find('[data-dag-id="dag-done"] .hist-rerun-btn').trigger('click')
    await nextTick()
    expect(mocks.runTask).toHaveBeenCalledTimes(1)
    expect(mocks.runTask).toHaveBeenCalledWith('test')
    expect(mocks.pushNotification.mock.calls[0][0]).toBe('success')
    wrapper.unmount()
  })

  it('历史条目点击（非按钮区）-> 清空输出面板 + 打开输出面板', async () => {
    mocks.state.dags.set('dag-done', terminalDag())
    const panelPayloads: unknown[] = []
    const viewPayloads: unknown[] = []
    const offPanel = onPanelAction((p) => panelPayloads.push(p))
    const offView = onViewAction((p) => viewPayloads.push(p))
    try {
      const wrapper = mountView()
      await wrapper.find('[data-dag-id="dag-done"]').trigger('click')
      expect(panelPayloads).toContainEqual({
        panel: 'bottomLeft',
        viewId: 'output',
        actionId: 'clear',
      })
      expect(viewPayloads).toContainEqual({
        viewId: 'output',
        action: 'open',
        target: 'bottom-left',
      })
      wrapper.unmount()
    } finally {
      offPanel()
      offView()
    }
  })

  it('20 条上限：超出裁最旧终态条目', () => {
    for (let i = 1; i <= 21; i++) {
      mocks.state.dags.set(`dag-${i}`, terminalDag({ dagRunId: `dag-${i}`, startedAt: i * 1000 }))
    }
    const wrapper = mountView()
    expect(mocks.state.dags.size).toBe(20)
    expect(mocks.state.dags.has('dag-1')).toBe(false) // 最旧被裁
    expect(mocks.state.dags.has('dag-2')).toBe(true)
    expect(mocks.state.dags.has('dag-21')).toBe(true) // 最新保留
    wrapper.unmount()
  })

  it('20 条上限：running 永不删（超额只删终态）', () => {
    for (let i = 1; i <= 19; i++) {
      mocks.state.dags.set(`done-${i}`, terminalDag({ dagRunId: `done-${i}`, startedAt: i * 1000 }))
    }
    mocks.state.dags.set('run-a', dagWithStatuses({ dagRunId: 'run-a', startedAt: 22000 }))
    mocks.state.dags.set('run-b', dagWithStatuses({ dagRunId: 'run-b', startedAt: 23000 }))
    const wrapper = mountView()
    expect(mocks.state.dags.size).toBe(20)
    expect(mocks.state.dags.has('done-1')).toBe(false) // 只删最旧终态
    expect(mocks.state.dags.has('run-a')).toBe(true)
    expect(mocks.state.dags.has('run-b')).toBe(true)
    wrapper.unmount()
  })
})

describe('TasksView - 通用任务库', () => {
  it('按名称排序：未分组任务按 label 排序渲染（后端 HashMap 顺序不稳定）', () => {
    mocks.state.genericTasks = [
      genericTask({ id: 'c-task', label: 'Charlie task' }),
      genericTask({ id: 'a-task', label: 'Alpha task' }),
      genericTask({ id: 'b-task', label: 'Bravo task' }),
    ]
    const wrapper = mountView()
    const ids = wrapper.findAll('[data-generic-id]').map((w) => w.attributes('data-generic-id'))
    expect(ids).toEqual(['a-task', 'b-task', 'c-task'])
    wrapper.unmount()
  })

  it('按 group 分组：组间按组名排序、组内按 label 排序，未分组（含占位值 none）平铺最前', () => {
    mocks.state.genericTasks = [
      genericTask({ id: 'npm-build', label: 'npm build', group: 'build' }),
      genericTask({ id: 'cargo-build', label: 'cargo build', group: 'build' }),
      genericTask({ id: 'misc', label: 'misc' }), // 无 group
      genericTask({ id: 'git-status', label: 'git status', group: 'none' }), // 存量占位值 → 未分组
      genericTask({ id: 'npm-test', label: 'npm test', group: 'test' }),
    ]
    const wrapper = mountView()
    // 未分组（含 'none'）平铺最前，组间按组名、组内按 label
    const ids = wrapper.findAll('[data-generic-id]').map((w) => w.attributes('data-generic-id'))
    expect(ids).toEqual(['git-status', 'misc', 'cargo-build', 'npm-build', 'npm-test'])
    // 组标题按组名排序，带计数
    const names = wrapper.findAll('.task-group-header .group-name').map((w) => w.text())
    expect(names).toEqual(['build', 'test'])
    expect(wrapper.findAll('.task-group-header')[0].text()).toContain('2')
    // 组内行有缩进标记、未分组行没有
    expect(wrapper.find('[data-generic-id="cargo-build"]').classes()).toContain('task-row-grouped')
    expect(wrapper.find('[data-generic-id="misc"]').classes()).not.toContain('task-row-grouped')
    wrapper.unmount()
  })

  it('全部无分组时不渲染任何组标题', () => {
    mocks.state.genericTasks = [genericTask()]
    const wrapper = mountView()
    expect(wrapper.find('.task-group-header').exists()).toBe(false)
    expect(wrapper.find('[data-generic-id="lint"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('导入无重名 → 直接 importGeneric，不弹确认', async () => {
    mocks.state.genericTasks = [genericTask()]
    const wrapper = mountView()
    await wrapper.find('[data-generic-id="lint"] .generic-import-btn').trigger('click')
    await nextTick()
    expect(mocks.confirmDialog).not.toHaveBeenCalled()
    expect(mocks.importGeneric).toHaveBeenCalledTimes(1)
    expect(mocks.importGeneric.mock.calls[0][0].id).toBe('lint')
    wrapper.unmount()
  })

  it('导入重名 → 确认弹窗（"将覆盖项目中的同名任务"），确认后 importGeneric', async () => {
    mocks.state.tasks = [projectTask({ id: 'lint', label: '项目内 lint' })]
    mocks.state.genericTasks = [genericTask()]
    const wrapper = mountView()
    await wrapper.find('[data-generic-id="lint"] .generic-import-btn').trigger('click')
    await nextTick()
    expect(mocks.confirmDialog).toHaveBeenCalledTimes(1)
    const opts = mocks.confirmDialog.mock.calls[0][0]
    expect(opts.message + (opts.hint || '')).toContain('将覆盖项目中的同名任务')
    await Promise.resolve()
    expect(mocks.importGeneric).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('导入重名但取消 → 不导入', async () => {
    mocks.confirmDialog.mockResolvedValue(false)
    mocks.state.tasks = [projectTask({ id: 'lint' })]
    mocks.state.genericTasks = [genericTask()]
    const wrapper = mountView()
    await wrapper.find('[data-generic-id="lint"] .generic-import-btn').trigger('click')
    await nextTick()
    await Promise.resolve()
    expect(mocks.importGeneric).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('删除通用任务 → 确认文案含"不影响已导入到项目的副本"，确认后 removeGeneric', async () => {
    mocks.state.genericTasks = [genericTask()]
    const wrapper = mountView()
    await wrapper.find('[data-generic-id="lint"] .generic-delete-btn').trigger('click')
    await nextTick()
    expect(mocks.confirmDialog).toHaveBeenCalledTimes(1)
    const opts = mocks.confirmDialog.mock.calls[0][0]
    expect(opts.message + (opts.hint || '')).toContain('不影响已导入到项目的副本')
    await Promise.resolve()
    expect(mocks.removeGeneric).toHaveBeenCalledWith('lint')
    wrapper.unmount()
  })
})

describe('TasksView - 面板动作', () => {
  it('tasks:refresh → refreshTasks + refreshDags + refreshGeneric', async () => {
    const wrapper = mountView()
    // 挂载时 onMounted 已做初始 refreshAll，清 spy 后单独验证面板动作链路
    mocks.refreshTasks.mockClear()
    mocks.refreshDags.mockClear()
    mocks.refreshGeneric.mockClear()
    emitPanelAction({ panel: 'right', viewId: 'tasks', actionId: 'refresh' })
    await nextTick()
    expect(mocks.refreshTasks).toHaveBeenCalledTimes(1)
    expect(mocks.refreshDags).toHaveBeenCalledTimes(1)
    expect(mocks.refreshGeneric).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
})
