import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ToolCard from '../ToolCard.vue'
import ApprovalCard from '../ApprovalCard.vue'
import type { WaterItem, WaterToolResult } from '@/api/water'

// ── mock waterApi：write 完成态挂载即拉 checkpoint 前态 ──
const { mockCheckpointFileContent, mockSwitchWorkspace, mockUpdateSession, mockResolveOutcome } = vi.hoisted(() => ({
  mockCheckpointFileContent: vi.fn(async () => ({ content: 'old-content' })),
  mockSwitchWorkspace: vi.fn(async () => true),
  mockUpdateSession: vi.fn(async () => {}),
  mockResolveOutcome: vi.fn(async () => ({ ok: true })),
}))

vi.mock('@/api/water', () => ({
  waterApi: {
    checkpointFileContent: mockCheckpointFileContent,
    resolveOutcome: mockResolveOutcome,
  },
}))

// ── project_create「打开项目」（P2 二期）：mock 切换器；useWater 仅作禁止隐式绑目录的回归护栏 ──
vi.mock('@/composables/useWorkspaceSwitch', () => ({
  confirmWorkspaceSwitch: vi.fn(async () => true),
  registerWorkspaceSwitcher: vi.fn(),
  switchWorkspace: mockSwitchWorkspace,
}))
vi.mock('@/composables/useWater', () => ({
  useWater: () => ({ updateSession: mockUpdateSession }),
}))

function makeToolItem(overrides: Partial<{
  tool: string
  status: string
  args: Record<string, unknown>
  result: WaterToolResult
  checkpointId: string
}> = {}): WaterItem {
  const { tool = 'read', status = 'completed', args = {}, result, checkpointId } = overrides
  return {
    itemId: 't1', turnId: 'tu1', sessionId: 's1', type: 'toolCall', status,
    content: { tool, args, risk: 'b', result, checkpointId },
    seq: 1, createdAt: 1,
  }
}

describe('ToolCard', () => {
  const base = {
    itemId: 'i1', turnId: 't1', sessionId: 's1', type: 'toolCall', status: 'completed',
    content: { tool: 'write', args: { path: 'src/a.rs' }, risk: 'b', result: { isOk: true, summary: 'write src/a.rs（+120B）', truncated: false }, checkpointId: 'refs/water/checkpoints/s1/1' },
    seq: 1, createdAt: 1,
  }

  beforeEach(() => vi.clearAllMocks())

  it('完成态：头部徽标收起可见，结果摘要展开可见', async () => {
    const w = mount(ToolCard, { props: { item: base } })
    // 收起（单行）：头部携带工具名/路径/风险/checkpoint
    expect(w.text()).toContain('write')
    expect(w.text()).toContain('src/a.rs')
    expect(w.text()).toContain('B')
    expect(w.text()).toContain('checkpoint')
    expect(w.find('.tool-card.failed').exists()).toBe(false)
    // 展开：结果摘要与参数/输出全文可见
    await w.find('.tc-head').trigger('click')
    expect(w.text()).toContain('write src/a.rs')
  })

  it('失败态样式与等待审批态文案', () => {
    const failed = { ...base, status: 'failed', content: { ...base.content, result: { isOk: false, summary: 'denied', truncated: false } } }
    expect(mount(ToolCard, { props: { item: failed } }).find('.tool-card.failed').exists()).toBe(true)
    const waiting = { ...base, status: 'streaming', content: { tool: 'write', args: {}, risk: 'b' } }
    expect(mount(ToolCard, { props: { item: waiting, awaitingApproval: true } }).text()).toContain('等待审批')
  })

  it('edit 完成态默认收起一行；点击头部展开行级 diff 并显示 diffstat', async () => {
    const item = makeToolItem({
      tool: 'edit', status: 'completed',
      args: { path: 'src/a.rs', old_string: 'x\nold\nz', new_string: 'x\nnew\nz' },
      result: { isOk: true },
    })
    const w = mount(ToolCard, { props: { item } })
    // 默认收起：diff 区 v-show 隐藏 + 摘要行不渲染，头部仍带 diffstat。
    // 注：断言 inline display 而非 isVisible——jsdom 移除 inline none 后 computed
    // 样式不重算，isVisible 对"展开"方向恒 false（环境限制非组件行为）
    const area = () => (w.find('.tc-diff-area').element as HTMLElement).style.display
    expect(area()).toBe('none')
    expect(w.find('.tc-summary').exists()).toBe(false)
    expect(w.find('.tc-diffstat').text()).toContain('+1')
    expect(w.find('.tc-diffstat').text()).toContain('−1')
    await w.find('.tc-head').trigger('click')
    expect(area()).toBe('')
    expect(w.find('.dl-del .txt').text()).toBe('old')
    expect(w.find('.dl-add .txt').text()).toBe('new')
  })

  it('write 完成态挂载即拉取 checkpoint 前态（不等展开）', async () => {
    const item = makeToolItem({ tool: 'write', status: 'completed',
      args: { path: 'b.toml', content: 'new-content' }, result: { isOk: true }, checkpointId: 'cp1' })
    mount(ToolCard, { props: { item } })
    await flushPromises()
    expect(mockCheckpointFileContent).toHaveBeenCalled()
  })

  it('bash 卡不显示 ⚑ checkpoint（标记收敛 write/edit——盲写只贡献命令轨迹）', () => {
    const item = makeToolItem({ tool: 'bash', args: { command: 'cargo test' }, result: { isOk: true }, checkpointId: 'cp1' })
    const w = mount(ToolCard, { props: { item } })
    expect(w.find('.tc-checkpoint').exists()).toBe(false)
  })

  it('streaming 挂载转 completed（upsertItem 复用实例）补拉 checkpoint 前态', async () => {
    const streaming = makeToolItem({ tool: 'write', status: 'streaming',
      args: { path: 'b.toml', content: 'new-content' } })
    const w = mount(ToolCard, { props: { item: streaming } })
    await flushPromises()
    expect(mockCheckpointFileContent).not.toHaveBeenCalled()
    // useWater upsertItem 整体替换 item 对象，组件实例复用（onMounted 不重跑）
    const completed = makeToolItem({ tool: 'write', status: 'completed',
      args: { path: 'b.toml', content: 'new-content' }, result: { isOk: true }, checkpointId: 'cp1' })
    await w.setProps({ item: completed })
    await flushPromises()
    expect(mockCheckpointFileContent).toHaveBeenCalled()
  })

  it('失败卡错误并入头部单行（.tc-err 优先 error 字段，无独立摘要行）；open-editor 事件带路径上抛', async () => {
    const item = makeToolItem({ tool: 'edit', status: 'failed',
      args: { path: 'src/a.rs', old_string: 'a', new_string: 'b' },
      result: { isOk: false, summary: 'error', error: 'permission denied' } })
    const w = mount(ToolCard, { props: { item } })
    // 严格单行：无独立摘要行，真实错误内联头部（error 字段优先于 summary 标记）
    expect(w.find('.tc-summary').exists()).toBe(false)
    expect(w.find('.tc-err').text()).toContain('permission denied')
    // 展开体输出区显示完整错误
    await w.find('.tc-head').trigger('click')
    expect(w.find('.tc-extra .tc-result').text()).toContain('permission denied')
    await w.find('.tc-open-editor').trigger('click')
    expect(w.emitted('open-editor')![0]).toEqual(['src/a.rs'])
  })

  it('失败卡无 error 字段回退 summary；无 result 不渲染错误内联', () => {
    // 旧后端/历史路径：summary 即真实错误文本（账本 content 摘要）
    const fallback = makeToolItem({ tool: 'bash', status: 'failed', args: { command: 'npm test' },
      result: { isOk: false, summary: 'exit code 1' } })
    expect(mount(ToolCard, { props: { item: fallback } }).find('.tc-err').text()).toContain('exit code 1')
    const noResult = makeToolItem({ tool: 'bash', status: 'failed', args: { command: 'x' } })
    expect(mount(ToolCard, { props: { item: noResult } }).find('.tc-err').exists()).toBe(false)
  })

  it('折叠头 chevron 切换 diff 显隐（默认收起，两击往复）', async () => {
    const item = makeToolItem({ tool: 'edit', status: 'completed',
      args: { path: 'src/a.rs', old_string: 'a', new_string: 'b' }, result: { isOk: true } })
    const w = mount(ToolCard, { props: { item } })
    const area = () => (w.find('.tc-diff-area').element as HTMLElement).style.display
    expect(area()).toBe('none')
    await w.find('.tc-head').trigger('click')
    expect(area()).toBe('')
    await w.find('.tc-head').trigger('click')
    expect(area()).toBe('none')
  })

  it('Tool/Skill/Agent 使用不同徽标，task_output 不误判为 Agent', () => {
    const read = mount(ToolCard, { props: { item: makeToolItem({ tool: 'read' }) } })
    expect(read.find('.tc-kind').text()).toContain('Tool')
    expect(read.find('.tc-name').text()).toBe('read')

    const skill = mount(ToolCard, {
      props: { item: makeToolItem({ tool: 'skill_use', args: { name: 'pdf' } }) },
    })
    expect(skill.find('.tc-kind').text()).toContain('Skill')
    expect(skill.find('.tc-name').text()).toBe('pdf')

    const agent = mount(ToolCard, {
      props: { item: makeToolItem({ tool: 'task', args: { type: 'explore', task: '扫描会话模块' } }) },
    })
    expect(agent.find('.tc-kind').text()).toContain('Agent')
    expect(agent.find('.tc-name').text()).toBe('explore')
    expect(agent.find('.tc-invocation-target').text()).toBe('扫描会话模块')

    const output = mount(ToolCard, {
      props: { item: makeToolItem({ tool: 'task_output', args: { taskId: 't1' } }) },
    })
    expect(output.find('.tc-kind').text()).toContain('Tool')
    expect(output.find('.tc-kind').classes()).toContain('kind-tool')
  })

  // ── bash 后台任务：启动仅 running，独立 bashJobDone 决定终态 ──
  const bashBackgroundItem = (outcome?: string) => makeToolItem({
    tool: 'bash', status: 'completed', args: { command: 'npm test', background: true },
    result: { isOk: true, summary: 'bash 后台启动 ✓', ...(outcome ? { outcome: outcome as any } : {}) },
  })
  const bashSoftWaitItem = (result: Partial<WaterToolResult> = {}) => makeToolItem({
    tool: 'bash', status: 'completed', args: { command: 'npm test', foregroundWaitSecs: 1 },
    result: { isOk: true, summary: 'bash 后台启动 ✓', ...result },
  })
  const bashJob = (status: string) => ({
    key: 'job-1', jobId: 'job-1', sessionId: 's1', turnId: 't1', callId: 'wa-s1-tu-1',
    status, exitCode: status === 'succeeded' ? 0 : 1, next: 42,
    startedAt: 1_000, doneAt: 66_000, seq: 1,
  }) as any

  it('后台 bash 启动只显示执行中；完成事件原位更新成功与耗时', async () => {
    const w = mount(ToolCard, { props: { item: bashBackgroundItem() } })
    expect(w.find('.tc-state').text()).toBe('后台执行中')
    expect(w.find('.tc-icon').text()).toBe('⏳')
    await w.setProps({ bashJob: bashJob('succeeded') })
    expect(w.find('.tc-state').text()).toBe('成功')
    expect(w.find('.tc-icon').text()).toBe('✔')
    expect(w.find('.tc-dur').text()).toBe('1m05s')
  })

  it('软等待 promotion 无 background 参数也显示后台执行中；结构化 jobId 优先且可直接展示', () => {
    const legacy = mount(ToolCard, { props: { item: bashSoftWaitItem() } })
    expect(legacy.find('.tc-state').text()).toBe('后台执行中')
    expect(legacy.find('.tc-bg').exists()).toBe(true)

    const structured = mount(ToolCard, {
      props: {
        item: bashSoftWaitItem({ summary: 'bash ✓（0）', running: true, jobId: 'job-soft' }),
      },
    })
    expect(structured.find('.tc-state').text()).toBe('后台执行中')
    expect(structured.find('.tc-icon').text()).toBe('⏳')
    expect(structured.find('.tc-bg').attributes('title')).toBe('后台 bash job-soft')
  })

  it('foregroundWaitSecs 普通快退仍显示完成，不误标后台/running', () => {
    const w = mount(ToolCard, {
      props: { item: bashSoftWaitItem({ summary: 'bash ✓（0）' }) },
    })
    expect(w.find('.tc-state').text()).toBe('完成')
    expect(w.find('.tc-icon').text()).toBe('✔')
    expect(w.find('.tc-bg').exists()).toBe(false)
    expect(w.find('.tool-card.bg-running').exists()).toBe(false)
  })

  it('重连/持久 trace 的 bashJob 无需启动 summary 即可挂卡，并消费运行态与终态', async () => {
    const restored = bashSoftWaitItem({ summary: 'bash ✓（0）' })
    const w = mount(ToolCard, { props: { item: restored, bashJob: bashJob('running') } })
    expect(w.find('.tc-state').text()).toBe('后台执行中')
    expect(w.find('.tc-bg').attributes('title')).toBe('后台 bash job-1')
    await w.setProps({ bashJob: bashJob('stopped') })
    expect(w.find('.tc-state').text()).toBe('已停止')
    expect(w.find('.tc-icon').text()).toBe('■')
    expect(w.find('.tc-dur').text()).toBe('1m05s')
  })

  it('后台 bash 显示失败/超时/停止/lost，不复用启动 ToolResult 冒充结果', () => {
    for (const [status, text] of [
      ['failed', '失败'], ['timeout', '超时'], ['stopped', '已停止'], ['lost', 'lost（任务失联）'],
    ]) {
      const w = mount(ToolCard, { props: { item: bashSoftWaitItem(), bashJob: bashJob(status) } })
      expect(w.find('.tc-state').text()).toBe(text)
      expect(w.find('.tc-result').exists()).toBe(false) // 收起状态不展示/不改写原启动结果
    }
  })

  it('后台 bash 完成事件不覆盖批次3 outcomeUnknown 人工对账', () => {
    const item = bashSoftWaitItem({ outcome: 'outcomeUnknown' })
    item.content.toolUseId = 'tu-unknown-bash'
    const w = mount(ToolCard, { props: { item, bashJob: bashJob('succeeded') } })
    expect(w.find('.tc-state').text()).toBe('结果未知 · 先对账')
    expect(w.find('.tc-icon').text()).toBe('◦')
    expect(w.find('.tc-reconcile').exists()).toBe(true)
    expect(w.find('.tool-card.outcome-unknown').exists()).toBe(true)
  })

  // ── outcomeUnknown：结果可能已执行，不冒充成功；显式对账后才解除安全提示 ──
  const unknownItem = () => {
    const item = makeToolItem({
      tool: 'write', status: 'completed', args: { path: 'a.txt', content: 'x' },
      result: {
        isOk: true, summary: '结果未知', outcome: 'outcomeUnknown',
        effect: 'mutating', reconcileRequired: true,
      },
    })
    item.content.toolUseId = 'tu-unknown'
    return item
  }

  it('结果未知显示先对账，不显示完成/成功，也不渲染成功 diff', () => {
    const w = mount(ToolCard, { props: { item: unknownItem() } })
    expect(w.find('.tc-state').text()).toBe('结果未知 · 先对账')
    expect(w.find('.tc-icon').text()).toBe('◦')
    expect(w.find('.tool-card.failed').exists()).toBe(false)
    expect(w.find('.tool-card.outcome-unknown').exists()).toBe(true)
    expect(w.find('.tc-diff-area').exists()).toBe(false)
    expect(w.find('.tc-reconcile').text()).toBe('标记已对账')
  })

  it('标记已对账：定位 sessionId/toolUseId，pending 防重复，成功后仅更新为已对账', async () => {
    let finish!: (value: { ok: boolean }) => void
    mockResolveOutcome.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const w = mount(ToolCard, { props: { item: unknownItem() } })
    await w.find('.tc-reconcile').trigger('click')
    expect(mockResolveOutcome).toHaveBeenCalledWith('s1', 'tu-unknown')
    expect(w.find('.tc-reconcile').text()).toBe('对账中…')
    expect(w.find('.tc-reconcile').attributes('disabled')).toBeDefined()
    await w.find('.tc-reconcile').trigger('click')
    expect(mockResolveOutcome).toHaveBeenCalledTimes(1)

    finish({ ok: true })
    await flushPromises()
    expect(w.find('.tc-state').text()).toBe('已对账')
    expect(w.find('.tc-icon').text()).toBe('◦')
    expect(w.find('.tc-state').text()).not.toContain('成功')
    expect(w.find('.tc-reconcile').exists()).toBe(false)
    expect(w.find('.tool-card.outcome-resolved').exists()).toBe(true)
  })

  it('对账 RPC 失败保留未知态并显示错误；缺少定位字段时不发 RPC', async () => {
    mockResolveOutcome.mockRejectedValueOnce(new Error('agent offline'))
    const w = mount(ToolCard, { props: { item: unknownItem() } })
    await w.find('.tc-reconcile').trigger('click')
    await flushPromises()
    expect(w.find('.tc-reconcile-error').text()).toContain('agent offline')
    expect(w.find('.tc-state').text()).toBe('结果未知 · 先对账')
    expect(w.find('.tc-reconcile').attributes('disabled')).toBeUndefined()

    const missing = unknownItem()
    missing.sessionId = ''
    delete missing.content.toolUseId
    const w2 = mount(ToolCard, { props: { item: missing } })
    await w2.find('.tc-reconcile').trigger('click')
    expect(w2.find('.tc-reconcile-error').text()).toContain('缺少 sessionId 或 toolUseId')
    expect(mockResolveOutcome).toHaveBeenCalledTimes(1)
  })

  // ── task 后台派发实时化（v2.5：agentTask ← 分派跟踪；派发即返回不再「瞬间假完成」）──
  const bgArgs = { type: 'explore', task: '扫描会话模块', background: true }
  const bgItem = () => makeToolItem({ tool: 'task', status: 'completed', args: bgArgs, result: { isOk: true, summary: '后台派发 explore' } })
  const bgTask = (over: Record<string, unknown> = {}) => ({
    key: 'd-1', seq: 1, kind: 'explore', task: '扫描会话模块', background: true, status: 'running', startedAt: 1_000, ...over,
  }) as any

  it('后台卡无跟踪（历史卡：页面载入前派发）→「已后台派发」，不冒充完成或执行中', () => {
    const w = mount(ToolCard, { props: { item: bgItem() } })
    expect(w.find('.tc-state').text()).toBe('已后台派发')
    expect(w.find('.tc-bg').exists()).toBe(true)
    expect(w.find('.tool-card.bg-running').exists()).toBe(false)
    expect(w.find('.tc-open-sub').exists()).toBe(false)
  })

  it('后台卡状态流转：后台执行中（⏳）→ 完成（✔ + 派发→终态耗时）', async () => {
    const w = mount(ToolCard, { props: { item: bgItem(), agentTask: bgTask({ status: 'spawning' }) } })
    expect(w.find('.tc-state').text()).toBe('后台执行中')
    expect(w.find('.tc-icon').text()).toBe('⏳')
    expect(w.find('.tool-card.bg-running').exists()).toBe(true)
    await w.setProps({ agentTask: bgTask({ status: 'running', subSessionId: 'sub-1' }) })
    expect(w.find('.tc-state').text()).toBe('后台执行中')
    await w.setProps({ agentTask: bgTask({ status: 'done', subSessionId: 'sub-1', doneAt: 66_000 }) })
    expect(w.find('.tc-state').text()).toBe('完成')
    expect(w.find('.tc-icon').text()).toBe('✔')
    expect(w.find('.tc-dur').text()).toBe('1m05s')
    expect(w.find('.tool-card.failed').exists()).toBe(false)
  })

  it('后台卡失败：失败样式 + 头部展示 stopReason/outcome', async () => {
    const w = mount(ToolCard, { props: { item: bgItem(), agentTask: bgTask({ status: 'failed', stopReason: 'user_cancel', outcome: 'failed', doneAt: 3_000 }) } })
    expect(w.find('.tc-state').text()).toBe('失败')
    expect(w.find('.tc-icon').text()).toBe('✗')
    expect(w.find('.tool-card.failed').exists()).toBe(true)
    expect(w.find('.tc-err').text()).toContain('已随主任务取消')
    await w.setProps({ agentTask: bgTask({ status: 'failed', outcome: 'failed' }) }) // 仅 taskDone（无 stopReason）
    expect(w.find('.tc-err').text()).toContain('outcome=failed')
  })

  it('子会话已知 →「子会话 ↗」emit open-session（同步卡执行中亦可跳）；同步卡状态文案不受影响', async () => {
    const sync = makeToolItem({ tool: 'task', status: 'streaming', args: { type: 'explore', task: '读代码' } })
    const w = mount(ToolCard, { props: { item: sync, agentTask: bgTask({ background: false, subSessionId: 'sub-9', title: 'explore: 读代码' }) } })
    expect(w.find('.tc-state').text()).toBe('执行中')
    expect(w.find('.tc-bg').exists()).toBe(false)
    await w.find('.tc-open-sub').trigger('click')
    expect(w.emitted('open-session')?.[0]).toEqual(['sub-9', 'explore: 读代码'])
  })

  it('后台卡重连对账降级（v2.6）：lost / unknown 同口径文案 + ◦ 图标——不冒充完成或执行中', async () => {
    const w = mount(ToolCard, { props: { item: bgItem(), agentTask: bgTask({ status: 'lost', taskId: 'bg-0000000a', subSessionId: 'sub-a' }) } })
    expect(w.find('.tc-state').text()).toBe('已后台派发（后端重启，任务已丢失）')
    expect(w.find('.tc-state').classes()).toContain('bg-lost')
    expect(w.find('.tc-icon').text()).toBe('◦')
    expect(w.find('.tool-card.bg-running').exists()).toBe(false)
    expect(w.find('.tool-card.failed').exists()).toBe(false)
    expect(w.find('.tc-open-sub').exists()).toBe(true) // 子会话已知：仍可跳转查看留痕
    await w.setProps({ agentTask: bgTask({ status: 'unknown' }) })
    expect(w.find('.tc-state').text()).toBe('已后台派发（状态未知）')
    expect(w.find('.tc-state').classes()).toContain('bg-unknown')
    expect(w.find('.tc-icon').text()).toBe('◦')
    expect(w.find('.tool-card.bg-running').exists()).toBe(false)
  })

  it('后台卡派发即拒（工具卡 failed）：沿用工具失败态，不进入后台状态', () => {
    const rejected = makeToolItem({ tool: 'task', status: 'failed', args: bgArgs, result: { isOk: false, summary: 'error', error: '缺少 task 参数。' } })
    const w = mount(ToolCard, { props: { item: rejected, agentTask: bgTask({ status: 'failed' }) } })
    expect(w.find('.tc-state').text()).toBe('失败')
    expect(w.find('.tc-err').text()).toContain('缺少 task 参数')
  })

  // ── 续作（M3：task_resume 接入同一分派跟踪通道）──
  it('续作卡：「续作」标识 + Agent 徽标；子会话入口取参数 args.sessionId（分派跟踪未到亦可跳）', async () => {
    const item = makeToolItem({ tool: 'task_resume', status: 'streaming', args: { sessionId: ' sub-7 ', task: '按审查意见返工' } })
    const w = mount(ToolCard, { props: { item } })
    expect(w.find('.tc-kind').text()).toContain('Agent')
    expect(w.find('.tc-name').text()).toBe('续作')
    expect(w.find('.tc-invocation-target').text()).toBe('按审查意见返工')
    expect(w.find('.tc-resume').text()).toBe('续作')
    expect(w.find('.tool-card').classes()).not.toContain('bg-running') // 非后台
    await w.find('.tc-open-sub').trigger('click')
    expect(w.emitted('open-session')?.[0]).toEqual(['sub-7', undefined])
  })

  it('fork 卡（M2）：task + contextMode=fork 显示「fork」标识；缺省派发与续作卡不显示', () => {
    const fork = mount(ToolCard, { props: { item: makeToolItem({
      tool: 'task', status: 'streaming', args: { type: 'general-purpose', task: '实现方案', contextMode: 'fork' },
    }) } })
    expect(fork.find('.tc-fork').text()).toBe('fork')
    expect(fork.find('.tc-name').text()).toBe('general-purpose')
    expect(fork.find('.tc-resume').exists()).toBe(false)
    const iso = mount(ToolCard, { props: { item: makeToolItem({
      tool: 'task', status: 'completed', args: { type: 'general-purpose', task: '实现方案' },
    }) } })
    expect(iso.find('.tc-fork').exists()).toBe(false)
    expect(iso.find('.tc-bg').exists()).toBe(false)
  })

  // ── 结构化结果 meta（M4：内部计划 展示通道；result.meta.subagent 随时间线持久）──
  it('历史 task 卡（无分派跟踪）：result.meta.subagent 提供「子会话 ↗」入口；展开体显示子会话/终止原因/上下文与快照边界', async () => {
    const item = makeToolItem({
      tool: 'task', status: 'completed', args: { type: 'general-purpose', task: '实现方案', contextMode: 'fork' },
      result: {
        isOk: true, summary: 'task general-purpose 完成',
        meta: { subagent: { subSessionId: ' sub-5 ', stopReason: 'end_turn', contextMode: 'fork', sourceTurnId: 'p-turn-1' } },
      },
    })
    const w = mount(ToolCard, { props: { item } })
    await w.find('.tc-open-sub').trigger('click')
    expect(w.emitted('open-session')?.[0]).toEqual(['sub-5', undefined])
    expect(w.find('.tc-extra').exists()).toBe(false) // 收起态恒单行：meta 块在展开体内
    await w.find('.tc-head').trigger('click')
    const meta = w.find('.tc-subagent').text()
    expect(meta).toContain('sub-5')
    expect(meta).toContain('end_turn')
    expect(meta).toContain('fork（承接至 p-turn-1）')
  })

  it('isolated 历史卡：上下文明示 isolated、不加 fork 徽标；无 meta 的旧卡既无该块也无子会话入口', async () => {
    const iso = mount(ToolCard, { props: { item: makeToolItem({
      tool: 'task', status: 'completed', args: { type: 'explore', task: '摸底' },
      result: {
        isOk: true, summary: 'task explore 完成',
        meta: { subagent: { subSessionId: 'sub-2', stopReason: 'end_turn', contextMode: 'isolated', sourceTurnId: null } },
      },
    }) } })
    expect(iso.find('.tc-fork').exists()).toBe(false)
    expect(iso.find('.tc-open-sub').exists()).toBe(true)
    await iso.find('.tc-head').trigger('click')
    expect(iso.find('.tc-subagent').text()).toContain('isolated')
    const legacy = mount(ToolCard, { props: { item: makeToolItem({
      tool: 'task', status: 'completed', args: { type: 'explore', task: '摸底' }, result: { isOk: true, summary: 'task explore 完成' },
    }) } })
    expect(legacy.find('.tc-open-sub').exists()).toBe(false)
    await legacy.find('.tc-head').trigger('click')
    expect(legacy.find('.tc-subagent').exists()).toBe(false)
  })

  it('分派跟踪优先（同步卡执行中跟踪已知子会话）；派生前失败无 meta 不出块', async () => {
    const w = mount(ToolCard, { props: { item: makeToolItem({
      tool: 'task', status: 'streaming', args: { type: 'explore', task: '读代码' },
    }), agentTask: bgTask({ background: false, subSessionId: 'sub-tracked' }) } })
    await w.find('.tc-open-sub').trigger('click')
    expect(w.emitted('open-session')?.[0]).toEqual(['sub-tracked', undefined])
    const failed = mount(ToolCard, { props: { item: makeToolItem({
      tool: 'task', status: 'failed', args: { type: 'explore', task: '读代码' },
      result: { isOk: false, summary: 'error', error: "agent 'x' 无在册定义" },
    }) } })
    expect(failed.find('.tc-open-sub').exists()).toBe(false)
  })

  it('后台续作卡：同后台卡状态机（无跟踪=已后台派发；跟踪 running=后台执行中；failed=失败）', async () => {
    const item = makeToolItem({
      tool: 'task_resume', status: 'completed', args: { sessionId: 'sub-7', task: '返工', background: true },
      result: { isOk: true, summary: '后台续作 bg-0a0b0c0d' },
    })
    const w = mount(ToolCard, { props: { item } })
    expect(w.find('.tc-state').text()).toBe('已后台派发')
    expect(w.findAll('.tc-bg').map((x) => x.text())).toEqual(['后台', '续作'])
    await w.setProps({ agentTask: bgTask({ status: 'running', resume: true, subSessionId: 'sub-7' }) })
    expect(w.find('.tc-state').text()).toBe('后台执行中')
    await w.find('.tc-open-sub').trigger('click')
    expect(w.emitted('open-session')?.[0]).toEqual(['sub-7', undefined])
    await w.setProps({ agentTask: bgTask({ status: 'failed', resume: true, subSessionId: 'sub-7', stopReason: 'user_cancel', doneAt: 3_000 }) })
    expect(w.find('.tc-state').text()).toBe('失败')
    expect(w.find('.tool-card.failed').exists()).toBe(true)
  })

  it('非 write/edit 工具不渲染 diff；参数/输出并入展开体（收起态真单行）', async () => {
    const item = makeToolItem({ tool: 'read', status: 'completed', args: { path: 'x' }, result: { isOk: true, summary: 'read x ok' } })
    const w = mount(ToolCard, { props: { item } })
    expect(w.find('.diff-lines').exists()).toBe(false)
    // 收起：参数/输出区不渲染（原 <details> summary 行恒占一行，已并入展开体）
    expect(w.find('.tc-extra').exists()).toBe(false)
    await w.find('.tc-head').trigger('click')
    expect(w.find('.tc-extra').exists()).toBe(true)
    expect(w.find('.tc-extra .tc-args').text()).toContain('"path"')
    expect(w.find('.tc-extra .tc-result').text()).toContain('read x ok')
  })

  // ── project_create「打开项目」按钮（P2 二期，设计 §6/决策 #22）──
  const pcArgs = { parentDir: '/p', name: 'my-app', gitInit: true }

  it('project_create 成功完成 → 渲染「打开项目」；其他工具 / isError / 未完成 → 不渲染', () => {
    const ok = makeToolItem({ tool: 'project_create', status: 'completed', args: pcArgs,
      result: { isOk: true, summary: '已创建', truncated: false } })
    const w = mount(ToolCard, { props: { item: ok } })
    expect(w.find('.tc-open-project').exists()).toBe(true)
    expect(w.find('.tc-open-project').text()).toBe('打开项目')

    // 非 project_create 的成功工具不渲染
    const other = makeToolItem({ tool: 'write', status: 'completed', args: { path: 'a', content: 'x' }, result: { isOk: true } })
    expect(mount(ToolCard, { props: { item: other } }).find('.tc-open-project').exists()).toBe(false)
    // 失败（isError：item.status=failed 且 result.isOk=false）不渲染
    const failed = makeToolItem({ tool: 'project_create', status: 'failed', args: pcArgs,
      result: { isOk: false, summary: '父目录不存在' } })
    expect(mount(ToolCard, { props: { item: failed } }).find('.tc-open-project').exists()).toBe(false)
    // 进行中（streaming，无 result）不渲染
    const streaming = makeToolItem({ tool: 'project_create', status: 'streaming', args: pcArgs })
    expect(mount(ToolCard, { props: { item: streaming } }).find('.tc-open-project').exists()).toBe(false)
  })

  it('点击 → switchWorkspace 以推导项目根调用；不得隐式 updateSession 绑定会话目录', async () => {
    // joinProjectPath 推导：parentDir 尾分隔符被去重（'/p/' + 'a' → '/p/a'）
    const item = makeToolItem({ tool: 'project_create', status: 'completed',
      args: { parentDir: '/p/', name: 'a' }, result: { isOk: true, summary: 'ok', truncated: false } })
    const w = mount(ToolCard, { props: { item } })
    await w.find('.tc-open-project').trigger('click')
    await flushPromises()
    expect(mockSwitchWorkspace).toHaveBeenCalledWith('/p/a')
    expect(mockUpdateSession).not.toHaveBeenCalled()
    // handler 走完 finally：防重复禁用解除
    expect(w.find('.tc-open-project').attributes('disabled')).toBeUndefined()
  })

  it('Windows 风格分隔符推导（含 \\ 且无 / 时沿用 \\）', async () => {
    const item = makeToolItem({ tool: 'project_create', status: 'completed',
      args: { parentDir: 'D:\\projects\\', name: 'a' }, result: { isOk: true, truncated: false } })
    const w = mount(ToolCard, { props: { item } })
    await w.find('.tc-open-project').trigger('click')
    await flushPromises()
    expect(mockSwitchWorkspace).toHaveBeenCalledWith('D:\\projects\\a')
  })

  it('switchWorkspace 返回 false（用户取消）→ 不绑定会话目录', async () => {
    mockSwitchWorkspace.mockResolvedValueOnce(false)
    const item = makeToolItem({ tool: 'project_create', status: 'completed', args: pcArgs,
      result: { isOk: true, truncated: false } })
    const w = mount(ToolCard, { props: { item } })
    await w.find('.tc-open-project').trigger('click')
    await flushPromises()
    expect(mockSwitchWorkspace).toHaveBeenCalledWith('/p/my-app')
    expect(mockUpdateSession).not.toHaveBeenCalled()
  })

  it('item 无 sessionId 时仍可打开项目，且不会尝试绑定目录', async () => {
    const item = { ...makeToolItem({ tool: 'project_create', status: 'completed', args: pcArgs,
      result: { isOk: true, truncated: false } }), sessionId: '' }
    const w = mount(ToolCard, { props: { item } })
    await w.find('.tc-open-project').trigger('click')
    await flushPromises()
    expect(mockSwitchWorkspace).toHaveBeenCalledTimes(1)
    expect(mockUpdateSession).not.toHaveBeenCalled()
  })
})

describe('ApprovalCard', () => {
  const approval = { sessionId: 's1', approvalId: 'a1', tool: 'write', argsSummary: '{"path":"a.rs"}', risk: 'b' as const, receivedAt: Date.now() }

  it('四级决策按钮齐全', () => {
    const w = mount(ApprovalCard, { props: { approval } })
    for (const label of ['允许', '本会话允许', '总是', '拒绝']) {
      expect(w.text()).toContain(label)
    }
  })

  it('点击发射 decide 事件', async () => {
    const w = mount(ApprovalCard, { props: { approval } })
    const buttons = w.findAll('button')
    await buttons[0].trigger('click')
    expect(w.emitted('decide')?.[0]).toEqual(['a1', 'allow'])
  })
})

// ── 待确认（needs_input；内部计划 §5.2 / §6.3）：子代理请求人工确认——终态但可续跑 ──
describe('ToolCard：待确认（needs_input，Phase 2a）', () => {
  const question = {
    kind: 'choice' as const, title: '采用哪种迁移方案？', context: '两套方案都可行',
    options: [
      { id: 'a', label: '渐进迁移', description: '分三期' },
      { id: 'b', label: '一次性切换' },
    ],
    recommendedOptionId: 'a', allowFreeText: true,
  }
  const syncItem = () => makeToolItem({
    tool: 'task', status: 'completed', args: { type: 'general-purpose', task: '迁移旧接口' },
    result: {
      isOk: true, summary: 'task general-purpose 待确认',
      meta: { subagent: { subSessionId: 'sub-6', stopReason: 'needs_input', contextMode: 'isolated', sourceTurnId: null, question } },
    },
  })

  it('同步卡（结果 meta）：头部「待确认」小标 + 问题单行 + 状态「待主代理确认」+ ? 图标——不是完成/失败；展开体列出问题全文', async () => {
    const w = mount(ToolCard, { props: { item: syncItem() } })
    expect(w.find('[data-test="tc-needs-input"]').text()).toBe('待确认')
    expect(w.find('.tc-question').text()).toBe('❓ 采用哪种迁移方案？（渐进迁移 / 一次性切换）')
    expect(w.find('.tc-question').attributes('title')).toContain('子代理推荐')
    expect(w.find('.tc-state').text()).toBe('待主代理确认')
    expect(w.find('.tc-icon').text()).toBe('?')
    expect(w.find('.tool-card').classes()).not.toContain('failed')
    expect(w.find('.tool-card').classes()).not.toContain('bg-running')
    expect(w.find('.tc-err').exists()).toBe(false)
    // 收起态恒单行：问题全文在展开体
    expect(w.find('[data-test="tc-question-block"]').exists()).toBe(false)
    await w.find('.tc-head').trigger('click')
    const block = w.find('[data-test="tc-question-block"]').text()
    expect(block).toContain('问题（单选）：采用哪种迁移方案？')
    expect(block).toContain('背景：两套方案都可行')
    expect(block).toContain('- a：渐进迁移（分三期） ← 子代理推荐')
    expect(block).toContain('- b：一次性切换')
    expect(block).toContain('允许在选项之外自由补充')
    expect(block).toContain('task_resume')
    // 子会话入口照常（跳转查看子代理上下文）
    expect(w.find('.tc-open-sub').exists()).toBe(true)
  })

  it('后台卡（分派跟踪 status=needs_input）：状态「待确认」+ 问题；耗时按终态计；不算执行中', () => {
    const item = makeToolItem({
      tool: 'task', status: 'completed', args: { type: 'general-purpose', task: '迁移旧接口', background: true },
      result: { isOk: true, summary: '后台派发 general-purpose bg-0000000a' },
    })
    const w = mount(ToolCard, { props: { item, agentTask: {
      key: 'd-1', seq: 1, kind: 'general-purpose', task: '迁移旧接口', background: true, taskId: 'bg-0000000a',
      status: 'needs_input', startedAt: 1_000, doneAt: 61_000, subSessionId: 'sub-7', stopReason: 'needs_input', question,
    } as any } })
    expect(w.find('.tc-state').text()).toBe('待确认')
    expect(w.find('.tc-state').classes()).toContain('bg-needs_input')
    expect(w.find('.tc-icon').text()).toBe('?')
    expect(w.find('.tc-question').text()).toContain('采用哪种迁移方案？')
    expect(w.find('.tc-dur').text()).toBe('1m00s')
    expect(w.find('.tool-card').classes()).not.toContain('bg-running')
    expect(w.find('.tool-card').classes()).not.toContain('failed')
  })

  it('非派发工具即使结果 meta 带 needs_input 也不显示待确认；问题结构缺失时只有小标与状态', () => {
    const read = mount(ToolCard, { props: { item: makeToolItem({
      tool: 'read', args: { path: 'a.rs' },
      result: { isOk: true, summary: 'read ✔', meta: { subagent: { subSessionId: 'sub-x', stopReason: 'needs_input' } } },
    }) } })
    expect(read.find('[data-test="tc-needs-input"]').exists()).toBe(false)
    expect(read.find('.tc-state').text()).toBe('完成')
    const bare = mount(ToolCard, { props: { item: makeToolItem({
      tool: 'task', status: 'completed', args: { type: 'explore', task: '摸底' },
      result: { isOk: true, summary: 'task explore 待确认', meta: { subagent: { subSessionId: 'sub-1', stopReason: 'needs_input' } } },
    }) } })
    expect(bare.find('[data-test="tc-needs-input"]').text()).toBe('待确认')
    expect(bare.find('.tc-state').text()).toBe('待主代理确认')
    expect(bare.find('.tc-question').exists()).toBe(false)
  })
})
