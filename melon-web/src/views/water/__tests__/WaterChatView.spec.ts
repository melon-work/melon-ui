// WaterChatView v2 总装冒烟：无 header、NavDots/ApprovalFloat/Composer 工具行挂载、菜单动作
// mock 模式参照 WaterSessionsView.spec.ts（vi.hoisted 只放 vi.fn；响应式 state 在 mock factory 内建）
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { notifications } from '@/composables/useNotifications'

// ResizeObserver 可控测试桩：jsdom 无实现；实例缓存供用例 trigger() 主动回调
const resizeMock = vi.hoisted(() => ({
  instances: [] as Array<{
    callback: ResizeObserverCallback
    observe: ReturnType<typeof vi.fn>
    disconnect: ReturnType<typeof vi.fn>
    trigger: () => void
  }>,
}))

function installResizeObserver() {
  resizeMock.instances = []
  vi.stubGlobal('ResizeObserver', class {
    callback: ResizeObserverCallback
    observe = vi.fn()
    disconnect = vi.fn()
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback
      resizeMock.instances.push(this)
    }
    trigger() {
      this.callback([], this as unknown as ResizeObserver)
    }
  })
}

const mocks = vi.hoisted(() => ({
  // 响应式 state 由下方 vi.mock factory 填充（factory 内才能安全使用 vue 的 ref）
  state: null as unknown as {
    sessions: ReturnType<typeof ref<any[]>>
    items: ReturnType<typeof ref<any[]>>
    pendingApprovals: ReturnType<typeof ref<any[]>>
    queue: ReturnType<typeof ref<string[]>>
    errors: ReturnType<typeof ref<Record<string, string>>>
    hasMoreOlder: ReturnType<typeof ref<boolean>>
    todos: ReturnType<typeof ref<any[]>>
    agentTasks: ReturnType<typeof ref<any[]>>
    bashJobs: ReturnType<typeof ref<any[]>>
    // turn 纪元三访问器（TodoBar 退场判据；缺省 0===0 恒当前 turn——历史用例不受影响）
    turnSeq: ReturnType<typeof ref<number>>
    todoTurn: ReturnType<typeof ref<number>>
    todosClosed: ReturnType<typeof ref<boolean>>
    agentTurn: ReturnType<typeof ref<number>>
    draftSession: ReturnType<typeof ref<any>>
    directoryCandidates: ReturnType<typeof ref<string[]>>
    prompts: ReturnType<typeof ref<any[]>>
  },
  openSession: vi.fn().mockResolvedValue(undefined),
  materializeDraft: vi.fn().mockResolvedValue('s-new'),
  setDraftRoot: vi.fn(),
  rename: vi.fn().mockResolvedValue(undefined),
  remove: vi.fn().mockResolvedValue(undefined),
  updateSession: vi.fn().mockResolvedValue(undefined),
  decide: vi.fn().mockResolvedValue(undefined),
  send: vi.fn().mockResolvedValue(undefined),
  fork: vi.fn(),
  openSessionTab: vi.fn(),
  loadOlder: vi.fn().mockResolvedValue(undefined),
  loadUntilSeq: vi.fn().mockResolvedValue(true),
  loadTimelinePrompts: vi.fn().mockResolvedValue(undefined),
  searchTimeline: vi.fn().mockResolvedValue({ matches: [], totalMatches: 0 }),
  removeQueued: vi.fn().mockImplementation(async (_sid: string, idx: number) => {
    const q = mocks.state.queue.value ?? []
    const removed = q[idx]
    mocks.state.queue.value = q.filter((_, i) => i !== idx)
    return removed
  }),
}))

vi.mock('@/composables/useWater', async () => {
  const { ref } = await import('vue')
  const state = {
    sessions: ref([
      { sessionId: 's1', rootPath: '/w', title: '会话一', posture: 'agent', model: 'glm/m', createdAt: 1, lastActiveAt: 2, state: 'idle', isSubagent: false },
    ]),
    items: ref([
      { itemId: 'i1', turnId: 't1', sessionId: 's1', type: 'user', status: 'completed', content: { text: '问题一' }, seq: 1, createdAt: 1 },
      { itemId: 'i2', turnId: 't1', sessionId: 's1', type: 'user', status: 'completed', content: { text: '问题二' }, seq: 2, createdAt: 2 },
    ]),
    pendingApprovals: ref([] as any[]),
    queue: ref([] as string[]),
    errors: ref<Record<string, string>>({}),
    hasMoreOlder: ref(false),
    todos: ref([] as any[]),
    // 分派子代理派生视图（useWater.subagentTasksOf：TodoBar 第二段 + 后台 task 卡）
    agentTasks: ref([] as any[]),
    bashJobs: ref([] as any[]),
    turnSeq: ref(0),
    todoTurn: ref(0),
    todosClosed: ref(false),
    agentTurn: ref(0),
    // 懒创建草稿面（新会话零 RPC；sessionMetaOf=meta 查找表统一入口）
    draftSession: ref<any>(null),
    directoryCandidates: ref<string[]>(['/w', '/projB']),
    prompts: ref<any[]>([]),
  }
  mocks.state = state
  return {
    useWater: () => ({
      sessions: state.sessions,
      pendingApprovals: state.pendingApprovals,
      activeSessionId: ref('s1'),
      rootPath: ref('/w'),
      errorBySession: state.errors,
      generatingOf: () => false,
      itemsOf: () => state.items.value,
      promptsOf: () => state.prompts.value,
      queueOf: () => state.queue.value,
      todosOf: () => state.todos.value,
      turnSeqOf: () => state.turnSeq.value,
      todoTurnOf: () => state.todoTurn.value,
      // 镜像真实判据（useWater.todosVisibleOf）：打戳恒显/未完成跨轮保留/作废不显
      todosVisibleOf: () => {
        const list = state.todos.value
        if (!list.length || state.todosClosed.value) return false
        if (state.todoTurn.value === state.turnSeq.value) return true
        return !list.every((i: any) => i.status === 'completed')
      },
      closeTodos: () => { state.todosClosed.value = true },
      agentTurnOf: () => state.agentTurn.value,
      subagentTasksOf: () => state.agentTasks.value,
      bashJobsOf: () => state.bashJobs.value,
      hasMoreOlderOf: () => state.hasMoreOlder.value,
      loadingOlderOf: () => false,
      // meta 查找表：镜像真实实现（列表行优先 + 草稿伪 meta；缓存兜底在 useWater 单测覆盖）
      sessionMetaOf: (id: string) => {
        if (id === 'draft') {
          const d = state.draftSession.value
          if (!d) return undefined
          return { sessionId: 'draft', title: '新会话', rootPath: d.rootPath, posture: d.posture, model: d.model, agentTarget: d.agentTarget, createdAt: 1, lastActiveAt: 2, state: 'idle', isSubagent: false }
        }
        return state.sessions.value.find((s: any) => s.sessionId === id)
      },
      DRAFT_ID: 'draft',
      draftSession: state.draftSession,
      startDraft: vi.fn(),
      setDraftRoot: mocks.setDraftRoot,
      materializeDraft: mocks.materializeDraft,
      directoryCandidates: state.directoryCandidates,
      ensureSubscribed: vi.fn(),
      openSession: mocks.openSession,
      openSessionTab: mocks.openSessionTab,
      send: mocks.send,
      interrupt: vi.fn(),
      steer: vi.fn(),
      queue: vi.fn(),
      removeQueued: mocks.removeQueued,
      fork: mocks.fork,
      rename: mocks.rename,
      remove: mocks.remove,
      updateSession: mocks.updateSession,
      decide: mocks.decide,
      loadOlder: mocks.loadOlder,
      loadUntilSeq: mocks.loadUntilSeq,
      loadTimelinePrompts: mocks.loadTimelinePrompts,
      searchTimeline: mocks.searchTimeline,
    }),
  }
})

vi.mock('@/composables/useWaterLlm', () => ({
  // contextWindowOf 缺省会致 budgetForComposer computed 抛 unhandled error（main 既有缺口，随批2 补齐）
  useWaterLlm: () => ({ modelOptions: ref([]), contextWindowOf: () => null }),
}))

// Composer agent pill 数据源（agent/list 惰性拉取）——单测环境无 WS，打桩种子
// code/review=visibility session（explore=spawned 不入下拉）
const agentSeed = vi.hoisted(() => ([
  { id: 'water-agent:code', name: 'code', visibility: 'session', description: '主会话编码 agent' },
  { id: 'water-agent:explore', name: 'explore', visibility: 'spawned', description: '探索子代理' },
  { id: 'water-agent:review', name: 'review', visibility: 'session', description: '审查子代理' },
]))
vi.mock('@/composables/useWaterAgents', async () => {
  const { ref } = await import('vue')
  return {
    useWaterAgents: () => ({ agents: ref(agentSeed), loading: ref(false), refresh: vi.fn() }),
  }
})

// waterApi 非关键路径（contextStatus/checkpointList）打桩，避免真实 rpcClient 悬挂/未处理拒绝
vi.mock('@/api/water', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/water')>()
  return {
    ...actual,
    waterApi: {
      ...actual.waterApi,
      contextStatus: vi.fn().mockResolvedValue({
        budget: { estTokens: 1234, total: 200000, system: { used: 100 }, history: { used: 200 }, outputReserve: 50 },
        messageCount: 8,
        compactions: [{}, {}],
      }),
      checkpointList: vi.fn().mockResolvedValue({ items: [] }),
    },
  }
})

import WaterChatView from '../WaterChatView.vue'

let wrapper: VueWrapper | null = null

beforeEach(() => {
  installResizeObserver()
  mocks.state.pendingApprovals.value = []
  mocks.state.queue.value = []
  mocks.state.errors.value = {}
  mocks.state.hasMoreOlder.value = false
    mocks.state.todos.value = []
    mocks.state.todosClosed.value = false
    mocks.state.agentTasks.value = []
    mocks.state.bashJobs.value = []
  mocks.state.turnSeq.value = 0
  mocks.state.todoTurn.value = 0
  mocks.state.agentTurn.value = 0
  mocks.state.prompts.value = []
  localStorage.removeItem('water:navDockSide')
  vi.mocked(mocks.loadOlder).mockClear()
  vi.mocked(mocks.loadUntilSeq).mockClear()
  vi.mocked(mocks.searchTimeline).mockClear()
  vi.mocked(mocks.removeQueued).mockClear()
  vi.mocked(mocks.openSessionTab).mockClear()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.unstubAllGlobals()
})

describe('WaterChatView v2 总装冒烟', () => {
  it('无 header；NavDots/ApprovalFloat/Composer 工具行挂载', async () => {
    mocks.state.pendingApprovals.value = [
      { sessionId: 's1', approvalId: 'ap1', tool: 'Bash', argsSummary: 'ls', risk: 'b', receivedAt: Date.now() },
    ]
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    expect(wrapper.find('.wc-header').exists()).toBe(false)
    expect(wrapper.find('.nav-dots').exists()).toBe(true)
    expect(wrapper.find('.approval-float').exists()).toBe(true)
    expect(wrapper.find('.composer .c-toolbar').exists()).toBe(true)
  })

  it('会话页预算悬停卡合并原独立面板的消息数与压缩次数', async () => {
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    expect(wrapper.find('.budget-tip').text()).toContain('消息数')
    expect(wrapper.find('.budget-tip').text()).toContain('8')
    expect(wrapper.find('.budget-tip').text()).toContain('压缩历史')
    expect(wrapper.find('.budget-tip').text()).toContain('2 次')
  })

  it('agent pill：切 review 调 updateSession({agentTarget})；选「默认」空串显式清除（configure 清除语义）', async () => {
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    const pill = wrapper.find('[data-pill="agent"]')
    expect(pill.exists()).toBe(true)
    expect(pill.text()).toContain('默认') // s1 无 agentTarget → 默认
    // 打开下拉选 review → updateSession 透传完整定义 id
    await pill.trigger('click')
    await wrapper.find('[data-opt="water-agent:review"]').trigger('click')
    expect(mocks.updateSession).toHaveBeenCalledWith('s1', { agentTarget: 'water-agent:review' })
    // 选「默认」（data-opt=""）→ 空串显式清除（2026-11-02 修正：configure 空串=回出厂缺省，
    // 持久化的非默认 agent 真正清掉——此前 undefined 跳过远端导致切默认不生效）
    await pill.trigger('click')
    await wrapper.find('[data-opt=""]').trigger('click')
    expect(mocks.updateSession).toHaveBeenCalledWith('s1', { agentTarget: '' })
  })

  it('⋯ 菜单导出：createObjectURL 触发 download', async () => {
    const origCreate = URL.createObjectURL
    const origRevoke = URL.revokeObjectURL
    const createUrl = vi.fn(() => 'blob:mock')
    URL.createObjectURL = createUrl as any
    URL.revokeObjectURL = vi.fn() as any
    try {
      wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
      await flushPromises()
      await wrapper.find('[data-more]').trigger('click')
      await wrapper.find('[data-menu="export"]').trigger('click')
      expect(createUrl).toHaveBeenCalledTimes(1)
      // WaterChatView 的 revoke 是 setTimeout(...,0) 延迟撤销：须等 timer 在 mock 仍就位时先触发，
      // 否则 finally 把 revokeObjectURL 恢复为 undefined 后回调命中 → TypeError 致 vitest exit=1（终审 Critical#1）
      await new Promise((r) => setTimeout(r, 10))
    } finally {
      URL.createObjectURL = origCreate
      URL.revokeObjectURL = origRevoke
    }
  })

  it('checkpoints 弹层：点击 document 外部 / Esc 关闭（终审 Important#2）', async () => {
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    await wrapper.find('[data-tool="checkpoints"]').trigger('click')
    expect(wrapper.find('.cp-popover').exists()).toBe(true)
    // 点击 document 外部 → 关闭
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()
    expect(wrapper.find('.cp-popover').exists()).toBe(false)
    // 再打开后按 Esc → 关闭
    await wrapper.find('[data-tool="checkpoints"]').trigger('click')
    expect(wrapper.find('.cp-popover').exists()).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(wrapper.find('.cp-popover').exists()).toBe(false)
  })

  it('悬浮底座包含 Composer，ResizeObserver 同步时间线与回到底部偏移', async () => {
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()

    const dock = wrapper.find('.wc-floating-dock')
    expect(dock.exists()).toBe(true)
    expect(dock.find('.composer').exists()).toBe(true)
    expect(resizeMock.instances).toHaveLength(1)

    const timeline = wrapper.find('.wc-timeline')
    const el = timeline.element as HTMLElement
    Object.defineProperty(el, 'scrollTo', { value: vi.fn(), configurable: true })
    Object.defineProperty(dock.element, 'offsetHeight', { value: 168, configurable: true })
    resizeMock.instances[0].trigger()
    await nextTick()
    expect((timeline.element as HTMLElement).style.paddingBottom).toBe('184px')

    Object.defineProperties(el, {
      scrollHeight: { value: 1000, configurable: true },
      clientHeight: { value: 300, configurable: true },
      scrollTop: { value: 0, configurable: true, writable: true },
    })
    await timeline.trigger('scroll')
    expect((wrapper.find('.bottom-pill').element as HTMLElement).style.bottom).toBe('176px')

    Object.defineProperty(dock.element, 'offsetHeight', { value: 92, configurable: true })
    resizeMock.instances[0].trigger()
    await nextTick()
    expect((timeline.element as HTMLElement).style.paddingBottom).toBe('108px')
    expect((wrapper.find('.bottom-pill').element as HTMLElement).style.bottom).toBe('100px')
  })

  it('上滚加载更早：hasMore 时出入口，点击调 loadOlder 并保持滚动位置', async () => {
    mocks.state.hasMoreOlder.value = true
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()

    const btn = wrapper.find('[data-test="load-older"]')
    expect(btn.exists()).toBe(true)
    expect(btn.text()).toContain('加载更早的消息')

    // 视口定位：加载前 scrollHeight=1000、scrollTop=40；loadOlder 插入更早内容后
    // 高度 1600——回填差值保持用户正在读的内容在原视觉位置（600 + 40 = 640）
    const timeline = wrapper.find('.wc-timeline')
    const el = timeline.element as HTMLElement
    Object.defineProperty(el, 'scrollTo', { value: vi.fn(), configurable: true })
    Object.defineProperties(el, {
      scrollHeight: { value: 1000, configurable: true, writable: true },
      clientHeight: { value: 300, configurable: true },
      scrollTop: { value: 40, configurable: true, writable: true },
    })
    vi.mocked(mocks.loadOlder).mockImplementation(async () => {
      // 模拟更早内容插入后总高度增长（在组件回读 scrollHeight 前生效）
      Object.defineProperty(el, 'scrollHeight', { value: 1600, configurable: true })
    })
    await btn.trigger('click')
    await nextTick()
    await nextTick()
    expect(mocks.loadOlder).toHaveBeenCalledWith('s1')
    expect(el.scrollTop).toBe(640)
  })

  it('会话级错误条：旧后端升级提示展示且可清除', async () => {
    mocks.state.errors.value = { s1: '后端不支持统一时间线，请升级' }
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()

    const err = wrapper.find('[data-test="session-error"]')
    expect(err.exists()).toBe(true)
    expect(err.text()).toContain('后端不支持统一时间线，请升级')
    await err.trigger('click')
    expect(wrapper.find('[data-test="session-error"]').exists()).toBe(false)
  })
})

// ── 子代理可见性：分派看板（TodoBar 第二段）+ 后台 task 卡实时化 + 子会话跳转 ──
describe('WaterChatView 分派子代理', () => {
  const bgTaskItem = {
    itemId: 'ev-5', turnId: 't1', sessionId: 's1', type: 'toolCall', status: 'completed', seq: 5, createdAt: 3,
    content: {
      tool: 'task', args: { type: 'explore', task: '扫描会话模块', background: true }, risk: 'a',
      result: { isOk: true, summary: '后台派发 explore', truncated: false },
    },
  }
  const runningTask = {
    key: 'd-5', seq: 5, kind: 'explore', task: '扫描会话模块', background: true, status: 'running',
    startedAt: Date.now() - 3000, subSessionId: 'sub-1', title: 'explore: 扫描会话模块',
  }

  it('todo 与分派条目均空：不渲染 TodoBar', async () => {
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    expect(wrapper.find('.todo-bar').exists()).toBe(false)
  })

  it('无 todo 仅有分派条目：TodoBar 只渲染看板段；条目点击打开子会话（带标题提示）', async () => {
    mocks.state.agentTasks.value = [runningTask]
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    const bar = wrapper.find('.wc-floating-dock .todo-bar')
    expect(bar.exists()).toBe(true)
    expect(bar.find('.tb-progress').exists()).toBe(false) // 第一段（todo 进度条）不渲染
    const board = bar.find('[data-test="agent-board"]')
    expect(board.exists()).toBe(true)
    const row = board.find('[data-agent-key="d-5"]')
    expect(row.text()).toContain('explore')
    expect(row.text()).toContain('扫描会话模块')
    expect(row.text()).toContain('⏳执行中')
    await row.trigger('click')
    expect(mocks.openSessionTab).toHaveBeenCalledWith('sub-1', 'explore: 扫描会话模块')
  })

  it('todo 与分派条目并存：两段同时渲染', async () => {
    mocks.state.todos.value = [{ content: '实现', status: 'in_progress', priority: 'high' }]
    mocks.state.agentTasks.value = [runningTask]
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    const bar = wrapper.find('.todo-bar')
    expect(bar.find('.tb-progress').exists()).toBe(true)
    expect(bar.find('[data-test="agent-board"]').exists()).toBe(true)
  })

  it('后台 task 卡按 eventSeq 关联分派条目：后台执行中 → 完成；「子会话 ↗」跳转', async () => {
    const prevItems = mocks.state.items.value
    try {
      mocks.state.items.value = [bgTaskItem]
      mocks.state.agentTasks.value = [runningTask]
      wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
      await flushPromises()
      const card = wrapper.find('.wc-timeline .tool-card')
      expect(card.find('.tc-state').text()).toBe('后台执行中') // 不再「瞬间假完成」
      expect(card.find('.tc-bg').exists()).toBe(true)
      await card.find('.tc-open-sub').trigger('click')
      expect(mocks.openSessionTab).toHaveBeenCalledWith('sub-1', 'explore: 扫描会话模块')
      // taskDone/subagentDone 到达 → 派生条目终态（响应式联动卡片）
      mocks.state.agentTasks.value = [{ ...runningTask, status: 'done', doneAt: runningTask.startedAt + 65_000 }]
      await nextTick()
      expect(wrapper.find('.wc-timeline .tool-card .tc-state').text()).toBe('完成')
      expect(wrapper.find('.wc-timeline .tool-card .tc-dur').text()).toBe('1m05s')
    } finally {
      // 先卸载再还原 items：挂载中改 items 会触发 deep watch → stickToBottom（jsdom 无 scrollTo）
      wrapper?.unmount()
      wrapper = null
      mocks.state.items.value = prevItems
    }
  })
})

// ── TodoBar 按 turn 退场（turn 纪元判据）+ 任务时间线弹层 ──
describe('WaterChatView TodoBar 退场与任务时间线', () => {
  const todoItems = [
    { content: '分析根因', status: 'completed', priority: 'medium' },
    { content: '实现修复', status: 'in_progress', priority: 'medium' },
  ]

  it('未完成清单跨 turn 保留；全部完成随新 turn 退场；新 todo_write（戳追平）照常显示', async () => {
    mocks.state.todos.value = todoItems
    // 默认 turnSeq=todoTurn=0：当前 turn，TodoBar 第一段在
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    expect(wrapper.find('.todo-bar .tb-progress').exists()).toBe(true)
    // 新 turn 开始（onTurnStarted +1）而清单未完成 → 跨轮保留
    mocks.state.turnSeq.value = 1
    await nextTick()
    expect(wrapper.find('.todo-bar .tb-progress').exists()).toBe(true)
    // 全部完成 → 随新 turn 退场
    mocks.state.todos.value = todoItems.map((i) => ({ ...i, status: 'completed' }))
    await nextTick()
    expect(wrapper.find('.todo-bar').exists()).toBe(false)
    // 新 turn 内首次 todo_write（戳追平）→ 照常显示
    mocks.state.todos.value = todoItems
    mocks.state.todoTurn.value = 1
    await nextTick()
    expect(wrapper.find('.todo-bar .tb-progress').exists()).toBe(true)
  })

  it('× 手动关闭任务清单（作废即隐，不影响看板段独立判据）', async () => {
    mocks.state.todos.value = todoItems
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    await wrapper.find('[data-test="todo-close"]').trigger('click')
    await nextTick()
    expect(wrapper.find('.todo-bar .tb-progress').exists()).toBe(false)
  })

  it('看板：全终态且属于更早 turn 退场；执行中条目压倒（跨 turn 后台任务仍展示）', async () => {
    const done = { key: 'd-5', seq: 5, kind: 'explore', task: '扫描', background: true, status: 'done', startedAt: 1, doneAt: 2 }
    mocks.state.agentTasks.value = [done]
    mocks.state.turnSeq.value = 1
    mocks.state.agentTurn.value = 0 // 派发于旧 turn 且已终态 → 退场
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    expect(wrapper.find('.todo-bar').exists()).toBe(false)
    // 同一条目改为执行中 → 压倒退场判据（后台任务可活过 turn）
    mocks.state.agentTasks.value = [{ ...done, status: 'running', doneAt: undefined }]
    await nextTick()
    expect(wrapper.find('[data-test="agent-board"]').exists()).toBe(true)
  })

  it('看板退场不影响时间线后台卡实时状态（后台卡消费全量派生，非看板段）', async () => {
    const bgItem = {
      itemId: 'ev-5', turnId: 't1', sessionId: 's1', type: 'toolCall', status: 'completed', seq: 5, createdAt: 3,
      content: { tool: 'task', args: { type: 'explore', task: '扫描', background: true }, risk: 'a',
        result: { isOk: true, summary: '后台派发 explore', truncated: false } },
    }
    const running = { key: 'd-5', seq: 5, kind: 'explore', task: '扫描', background: true, status: 'running', startedAt: 1 }
    const prevItems = mocks.state.items.value
    try {
      mocks.state.items.value = [bgItem]
      mocks.state.agentTasks.value = [running]
      mocks.state.turnSeq.value = 1
      mocks.state.agentTurn.value = 0
      wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
      await flushPromises()
      // 执行中 → 看板在；跨 turn 全终态 → 看板退场但后台卡状态仍实时
      mocks.state.agentTasks.value = [{ ...running, status: 'done', doneAt: 2 }]
      await nextTick()
      expect(wrapper.find('[data-test="agent-board"]').exists()).toBe(false)
      expect(wrapper.find('.wc-timeline .tool-card .tc-state').text()).toBe('完成')
    } finally {
      wrapper?.unmount()
      wrapper = null
      mocks.state.items.value = prevItems
    }
  })

  it('☑ 任务时间线：todo_write 工具卡派生组快照（按 turn 末次覆写）；空态文案', async () => {
    const prevItems = mocks.state.items.value
    try {
      mocks.state.items.value = [
        { itemId: 'ev-3', turnId: 't1', sessionId: 's1', type: 'toolCall', status: 'completed', seq: 3, createdAt: 1,
          content: { tool: 'todo_write', args: { items: [{ content: '旧步骤', status: 'pending', priority: 'low' }] } } },
        { itemId: 'ev-4', turnId: 't1', sessionId: 's1', type: 'toolCall', status: 'completed', seq: 4, createdAt: 2,
          content: { tool: 'todo_write', args: { items: todoItems } } }, // 同 turn 末次覆写生效
      ]
      wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
      await flushPromises()
      await wrapper.find('[data-tool="tasks"]').trigger('click')
      const pop = wrapper.find('[data-test="task-popover"]')
      expect(pop.exists()).toBe(true)
      const groups = pop.findAll('[data-test="task-group"]')
      expect(groups).toHaveLength(1)
      expect(groups[0].text()).toContain('1/2')
      expect(groups[0].text()).toContain('分析根因')
      expect(groups[0].text()).not.toContain('旧步骤') // 末次写入覆盖
      // 组头点击 → jump 定位（此处仅断言按钮在；滚动行为由 e2e 覆盖）
      expect(groups[0].find('.tt-head').exists()).toBe(true)
    } finally {
      wrapper?.unmount()
      wrapper = null
      mocks.state.items.value = prevItems
    }
  })

  it('任务时间线空态：无 todo_write 卡时提示文案', async () => {
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    await wrapper.find('[data-tool="tasks"]').trigger('click')
    expect(wrapper.find('[data-test="task-popover"]').text()).toContain('本会话尚未建立任务清单')
  })
})

describe('WaterChatView 草稿会话（懒创建）', () => {
  beforeEach(() => {
    mocks.state.draftSession.value = null
    mocks.materializeDraft.mockReset().mockResolvedValue('s-new')
    mocks.setDraftRoot.mockClear()
    mocks.send.mockClear()
    mocks.updateSession.mockClear()
    mocks.fork.mockClear()
  })

  it('草稿发送：materializeDraft → send(新 sid, 文本)；真实 send 不带草稿 id', async () => {
    mocks.state.draftSession.value = { rootPath: '/w', posture: 'agent', model: '', agentTarget: undefined }
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 'draft' } } })
    await flushPromises()
    const ta = wrapper.find('textarea')
    await ta.setValue('你好草稿')
    await ta.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(mocks.materializeDraft).toHaveBeenCalledTimes(1)
    expect(mocks.send).toHaveBeenCalledWith('s-new', '你好草稿')
    expect(mocks.send).not.toHaveBeenCalledWith('draft', expect.anything())
  })

  it('草稿发送失败：错误不外抛 + 输入文本回填可重试', async () => {
    mocks.state.draftSession.value = { rootPath: '', posture: 'agent', model: '', agentTarget: undefined }
    mocks.materializeDraft.mockRejectedValueOnce(new Error('后端不可达'))
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 'draft' } } })
    await flushPromises()
    const ta = wrapper.find('textarea')
    await ta.setValue('重试我')
    await ta.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(mocks.send).not.toHaveBeenCalled() // materialize 失败不得走到 submit
    expect((ta.element as HTMLTextAreaElement).value).toBe('重试我') // setText 回填
  })

  it('草稿目录 pill：可选（含候选与无目录）；切换走 setDraftRoot；真实会话仍只读 span', async () => {
    // 草稿态：PillDropdown 渲染（button[data-pill="dir"]），选项含候选目录与无目录
    mocks.state.draftSession.value = { rootPath: '/w', posture: 'agent', model: '', agentTarget: undefined }
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 'draft' } } })
    await flushPromises()
    const pill = wrapper.find('button[data-pill="dir"]')
    expect(pill.exists()).toBe(true)
    expect(wrapper.find('.dir-readonly').exists()).toBe(false)
    await pill.trigger('click')
    await wrapper.find('[data-opt="/projB"]').trigger('click')
    expect(mocks.setDraftRoot).toHaveBeenCalledWith('/projB')
    // 切无目录（data-opt=""）
    await pill.trigger('click')
    await wrapper.find('[data-opt=""]').trigger('click')
    expect(mocks.setDraftRoot).toHaveBeenCalledWith('')
    wrapper?.unmount()
    wrapper = null
    // 真实会话：只读 span（创建后不可修改——后端规则不变）
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    expect(wrapper.find('.dir-readonly').exists()).toBe(true)
    expect(wrapper.find('button[data-pill="dir"]').exists()).toBe(false)
  })

  it('草稿期 RPC 入口守卫：fork 走不进（无后端会话）；pill 变更落草稿本地（updateSession 仍被调但由 useWater 分支吸收）', async () => {
    mocks.state.draftSession.value = { rootPath: '/w', posture: 'agent', model: '', agentTarget: undefined }
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 'draft' } } })
    await flushPromises()
    await wrapper.findComponent({ name: 'Composer' }).vm.$emit('fork')
    await flushPromises()
    expect(mocks.fork).not.toHaveBeenCalled() // 草稿守卫在视图层拦截
    // posture pill 草稿期照常可用（真实路径经 updateSession 的 draft 分支本地落草稿）
    const pill = wrapper.find('[data-pill="posture"]')
    await pill.trigger('click')
    await wrapper.find('[data-opt="ask"]').trigger('click')
    expect(mocks.updateSession).toHaveBeenCalledWith('draft', { posture: 'ask' })
  })

  it('排队消息编辑按钮：移出队列并回填到输入框（后端失败时不误填）', async () => {
    mocks.state.queue.value = ['第一条排队', '第二条排队']
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    const ta = wrapper.find('.composer textarea')
    await ta.setValue('已有草稿')

    // 点击第二条编辑：先移出队列，再换行合并回输入框
    await wrapper.findAll('.q-edit')[1].trigger('click')
    await flushPromises()
    expect(mocks.removeQueued).toHaveBeenCalledWith('s1', 1)
    expect(mocks.state.queue.value).toEqual(['第一条排队'])
    expect((ta.element as HTMLTextAreaElement).value).toBe('已有草稿\n第二条排队')

    // 后端移除失败时：队列保留且不污染输入框
    mocks.removeQueued.mockRejectedValueOnce(new Error('already relayed'))
    await wrapper.findAll('.q-edit')[0].trigger('click')
    await flushPromises()
    expect(mocks.state.queue.value).toEqual(['第一条排队'])
    expect((ta.element as HTMLTextAreaElement).value).toBe('已有草稿\n第二条排队')
  })

  it('提问导航默认靠左可切换靠右；点击未加载早期提问自动调用 loadUntilSeq', async () => {
    mocks.state.items.value = [
      { itemId: 'ev-100', turnId: 't2', sessionId: 's1', type: 'user', status: 'completed', content: { text: '最新提问' }, seq: 100, createdAt: Date.now() },
    ]
    mocks.state.prompts.value = [
      { eventSeq: 1, text: '早期未加载提问', ts: Date.now() - 60000 },
      { eventSeq: 100, text: '最新提问', ts: Date.now() },
    ]
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    expect(wrapper.find('.nav-dots').classes()).toContain('side-left')

    // 悬停并切换靠右 + 持久化
    await wrapper.find('.nav-dots').trigger('mouseenter')
    await wrapper.find('[data-test="nav-toggle-side"]').trigger('click')
    expect(wrapper.find('.nav-dots').classes()).toContain('side-right')
    expect(localStorage.getItem('water:navDockSide')).toBe('right')

    // 点击未加载的早期提问 → 调用 loadUntilSeq('s1', 1)
    await wrapper.findAll('.np-item')[0].trigger('click')
    await flushPromises()
    expect(mocks.loadUntilSeq).toHaveBeenCalledWith('s1', 1)
  })

  it('会话内搜索：Ctrl+F / 搜索按钮唤起，检索全量历史并跨页定位', async () => {
    mocks.searchTimeline.mockResolvedValueOnce({
      matches: [{ eventSeq: 5, kind: 'text', ts: Date.now(), snippet: '命中早期日志', matchCount: 1 }],
      totalMatches: 1,
    })
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()

    await wrapper.find('[data-test="chat-search-trigger"]').trigger('click')
    expect(wrapper.find('.wc-search-bar').exists()).toBe(true)
    const input = wrapper.find('[data-test="chat-search-input"]')
    await input.setValue('早期日志')
    await new Promise((r) => setTimeout(r, 220))
    await flushPromises()

    expect(mocks.searchTimeline).toHaveBeenCalledWith('s1', '早期日志', 200)
    expect(mocks.loadUntilSeq).toHaveBeenCalledWith('s1', 5)
    expect(wrapper.find('[data-test="chat-search-count"]').text()).toBe('1 / 1')
  })
})

// ── 会话按轮分叉（2026-11-30）：时间线「从此处分叉」带切点；Composer ⎇ 不带；后端拒绝时提示 ──
describe('WaterChatView 会话按轮分叉', () => {
  const usageItem = {
    itemId: 'u1', turnId: 't1', sessionId: 's1', type: 'usage', status: 'completed',
    content: { inputTokens: 1, outputTokens: 2, stopReason: 'end_turn' }, seq: 1, createdAt: 1,
  }
  let originalItems: any[]
  beforeEach(() => { originalItems = mocks.state.items.value ?? []; mocks.state.items.value = [usageItem] as any })
  // 先卸载再还原 items：挂载中改 items 会触发「贴底」滚动（jsdom 没有 scrollTo）
  afterEach(() => { wrapper?.unmount(); wrapper = null; mocks.state.items.value = originalItems })

  it('时间线「从此处分叉」：fork(会话, 轮次) → 打开新会话；Composer ⎇ 不带切点（最近一个已完成轮次）', async () => {
    vi.mocked(mocks.fork).mockReset().mockResolvedValue('s-fork')
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    await wrapper.find('.usage-fork').trigger('click')
    await flushPromises()
    expect(mocks.fork).toHaveBeenCalledWith('s1', 't1')
    expect(mocks.openSessionTab).toHaveBeenCalledWith('s-fork')
    vi.mocked(mocks.fork).mockClear()
    await wrapper.findComponent({ name: 'Composer' }).vm.$emit('fork')
    await flushPromises()
    expect(mocks.fork).toHaveBeenCalledWith('s1', undefined)
  })

  it('分叉被后端拒绝（如切点的轮次未完成）：弹提示、不切换会话、不外抛', async () => {
    vi.mocked(mocks.fork).mockReset().mockRejectedValue(new Error('atTurnId 对应的轮次尚未结束，不能作为分叉点'))
    notifications.value = []
    wrapper = mount(WaterChatView, { props: { data: { waterSessionId: 's1' } } })
    await flushPromises()
    await wrapper.find('.usage-fork').trigger('click')
    await flushPromises()
    expect(mocks.openSessionTab).not.toHaveBeenCalled()
    expect(notifications.value.some((n) => n.level === 'warning' && n.message.includes('分叉失败') && n.message.includes('尚未结束'))).toBe(true)
  })
})
