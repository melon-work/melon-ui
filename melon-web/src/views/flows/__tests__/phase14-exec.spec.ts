// phase14 执行界面测试（Lane F）：
// - edgeState 纯推导：边三态（walked/skipped/pending）+ join 裁决进度
// - FlowCanvas：路径可视化边类/跳过徽标/裁决徽标/预算角标渲染
// - FlowView：审批卡三增强（delivery 角标 / approver 收窄只读 / resolvedBy）
//   + principal 行 + draft 首运门标识 + RunDialog 接入
// - FlowDataPanel：node_outputs 树 + 复制引用路径

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { edgeStateOf, joinVerdict } from '../edgeState'

// ── useFlows 替身（state 可控） ──
const fakeState = reactive({
  flows: [] as any[],
  activeRuns: new Map<string, any>(),
  history: [] as any[],
  pendingApprovals: [] as any[],
  pendingInputs: [] as any[],
  nodeTypes: [] as any[],
  globalFlows: [] as any[],
  rawRootPath: '/ws',
  currentRootPath: '/ws',
  error: '',
  loading: false,
  subscribed: false,
})
const runFlowCalls: any[] = []
vi.mock('@/composables/useFlows', () => ({
  useFlows: () => ({
    state: fakeState,
    subscribe: () => {},
    refreshAll: async () => {},
    refreshFlows: async () => {},
    refreshRuns: async () => {},
    refreshGlobalFlows: async () => {},
    runFlow: async (id: string, _f?: string, opts?: any) => {
      runFlowCalls.push({ id, opts })
      return 'flowrun-x'
    },
    loadFlow: async (id: string) => fakeState.flows.find((f) => f.id === id) ?? null,
    importFlow: async () => null,
    deleteFlow: async () => {},
    deleteRun: async () => {},
    pauseFlow: async () => {},
    resumeFlow: async () => {},
    stopFlow: async () => {},
    resolveApproval: async () => {},
    resolveInput: async () => {},
    importFromGlobal: async () => null,
  }),
}))

import FlowCanvas from '../FlowCanvas.vue'
import FlowView from '../FlowView.vue'
import FlowDataPanel from '../FlowDataPanel.vue'
import { flowApi } from '@/api/flow'
import type { FlowDefinition, FlowRunInfo } from '@/api/flow'

class ResizeObserverPolyfill {
  observe() {}
  unobserve() {}
  disconnect() {}
}
if (typeof globalThis.ResizeObserver === 'undefined') {
  ;(globalThis as any).ResizeObserver = ResizeObserverPolyfill
}

// ── 种子：分支流水线（A 成功 → B walked / C(failure 边) skipped / join 汇合 D） ──
const BRANCH_DEF: FlowDefinition = {
  formatVersion: 2,
  id: 'branch',
  label: '分支',
  vars: {},
  nodes: [
    { id: 'build', type: 'process', label: '构建', input: { command: 'echo' } },
    { id: 'test', type: 'process', label: '测试', dependsOn: ['build'], input: { command: 'echo' } },
    { id: 'rollback', type: 'process', label: '回滚', dependsOn: [{ node: 'build', when: 'failure' }], input: { command: 'echo' } },
    { id: 'report', type: 'process', label: '汇总', join: 'any', dependsOn: ['test', 'rollback'], input: { command: 'echo' } },
  ],
}

function runOf(nodes: { id: string; status: any }[], extra: Partial<FlowRunInfo> = {}): FlowRunInfo {
  return {
    flowRunId: 'flowrun-t1',
    flowId: 'branch',
    status: 'running',
    open: false,
    rootPath: '/ws',
    principal: { kind: 'user', id: 'admin' },
    nodes: nodes.map((n) => ({
      nodeId: n.id, label: n.id, type: 'process', status: n.status, dependsOn: [],
    })),
    startedAt: new Date().toISOString(),
    ...extra,
  }
}

beforeEach(() => {
  fakeState.flows = [BRANCH_DEF]
  fakeState.activeRuns.clear()
  fakeState.history = []
  fakeState.pendingApprovals = []
  fakeState.pendingInputs = []
  runFlowCalls.length = 0
})

describe('edgeState 纯推导', () => {
  it('上游完成+目标推进 → walked；failure 边上游成功 → skipped；上游未终态 → pending', () => {
    expect(edgeStateOf('completed', 'running')).toBe('walked')
    expect(edgeStateOf('completed', 'completed')).toBe('walked')
    expect(edgeStateOf('completed', 'skipped')).toBe('skipped')
    expect(edgeStateOf('completed', 'pending', 'failure')).toBe('skipped') // when 不过
    expect(edgeStateOf('failed', 'pending', 'failure')).toBe('pending') // when 过但 join 未裁决
    expect(edgeStateOf('failed', 'running', 'failure')).toBe('walked')
    expect(edgeStateOf('running', 'pending')).toBe('pending')
    expect(edgeStateOf('interrupted', 'pending')).toBe('pending')
    expect(edgeStateOf('cancelled', 'running', 'always')).toBe('walked')
  })

  it('joinVerdict：上游终态即已裁决', () => {
    const st = (id: string) => ({ a: 'completed', b: 'running', c: 'skipped' } as any)[id] ?? 'pending'
    expect(joinVerdict(['a', 'b', 'c'], st)).toEqual({ decided: 2, total: 3 })
    expect(joinVerdict(['a', 'b'], st)).toEqual({ decided: 1, total: 2 })
  })
})

describe('FlowCanvas 路径可视化', () => {
  it('边三态类 + 跳过徽标 + join 裁决徽标 + 预算角标渲染', async () => {
    fakeState.activeRuns.set('flowrun-t1', {
      ...runOf([
        { id: 'build', status: 'completed' },
        { id: 'test', status: 'running' },
        { id: 'rollback', status: 'skipped' },
        { id: 'report', status: 'pending' },
      ]),
      nodes: [
        { nodeId: 'build', label: 'build', type: 'process', status: 'completed', dependsOn: [] },
        { nodeId: 'test', label: 'test', type: 'process', status: 'running', dependsOn: [], timeoutRemainingSecs: 90 },
        { nodeId: 'rollback', label: 'rollback', type: 'process', status: 'skipped', dependsOn: [] },
        { nodeId: 'report', label: 'report', type: 'process', status: 'pending', dependsOn: [] },
      ],
    })
    const w = mount(FlowCanvas, {
      props: { data: { flowId: 'branch', flowRunId: 'flowrun-t1' } },
      global: { stubs: { VueFlow: true, Background: true, Controls: true, MiniMap: true } },
    })
    await flushPromises()
    // build→test：walked；build→rollback(failure 边)：skipped
    expect(w.find('path.edge-walked').exists()).toBe(true)
    const skipped = w.find('path.edge-skipped')
    expect(skipped.exists()).toBe(true)
    expect(w.find('text.edge-badge-skipped').text()).toBe('跳过')
    // report 双入边：rollback skipped → 该入边 ✗ 未通过徽标（test running 未裁决无徽标）
    expect(w.find('text.edge-badge-fail').exists()).toBe(true)
    expect(w.find('[data-testid="join-verdict-report"]').text()).toContain('1/2')
    // running 节点预算角标
    expect(w.find('[data-testid="budget-test"]').exists()).toBe(true)
  })
})

describe('FlowView 执行侧增强', () => {
  const mountView = () => mount(FlowView, {
    global: {
      stubs: { ModalDialog: true, RunDialog: true, teleport: true },
    },
  })

  // 当前登录用户 = admin（profiles localStorage；approver 收窄判定用）
  beforeEach(() => {
    localStorage.setItem('melon.profiles', JSON.stringify([{ id: 'p1', name: 'local', type: 'local' }]))
    localStorage.setItem('melon.activeProfile', 'p1')
    localStorage.setItem('melon.tokens.p1', JSON.stringify({ username: 'admin', token: 't' }))
  })

  it('审批卡：delivery Pending 角标（未送达）与 approver 收窄只读', async () => {
    fakeState.activeRuns.set('flowrun-t1', runOf([{ id: 'gate', status: 'interrupted' }], {
      interrupts: {
        gate: {
          kind: 'approval', message: '允许？', approver: 'reviewer-a',
          delivery: 'pending', requestedAt: new Date().toISOString(),
        },
      },
    }))
    fakeState.pendingApprovals.push({
      flowRunId: 'flowrun-t1', nodeId: 'gate', label: '发布门', message: '允许？',
    })
    const w = mountView()
    await flushPromises()
    expect(w.find('[data-testid="delivery-gate"]').text()).toContain('未送达')
    expect(w.find('[data-testid="narrowed-gate"]').text()).toContain('仅 reviewer-a 可裁决')
    // 收窄只读：按钮禁用（当前用户非 approver；服务端 -32084 兜底）
    const btns = w.findAll('.approval-actions .flow-btn')
    expect(btns.every((b) => (b.element as HTMLButtonElement).disabled)).toBe(true)
  })

  it('审批卡：Delivered 角标（等待目标）+ resolvedBy 审计展示', async () => {
    fakeState.activeRuns.set('flowrun-t1', runOf([{ id: 'gate', status: 'interrupted' }], {
      interrupts: {
        gate: {
          kind: 'approval', message: '允许？', delivery: 'delivered',
          requestedAt: new Date().toISOString(),
          resolvedBy: { kind: 'user', id: 'admin' },
        },
      },
    }))
    fakeState.pendingApprovals.push({
      flowRunId: 'flowrun-t1', nodeId: 'gate', label: '发布门', message: '允许？',
    })
    const w = mountView()
    await flushPromises()
    expect(w.find('[data-testid="resolved-by-gate"]').text()).toContain('由 admin 裁决')
  })

  it('实例行：principal 标注 + agent 替跑 + draft 首运门标识', async () => {
    fakeState.activeRuns.set('flowrun-t1', runOf([
      { id: '__draft_gate', status: 'interrupted' },
      { id: 'build', status: 'pending' },
    ], { principal: { kind: 'agent', id: '#water-agent' }, onBehalfOf: 'alice' }))
    const w = mountView()
    await flushPromises()
    expect(w.find('[data-testid="principal-flowrun-t1"]').text()).toBe('由 #water-agent 替 alice 运行')
    expect(w.find('.run-draft-gate').text()).toContain('首运门')
  })

  it('▶ 运行 → RunDialog 打开（teleport 到 body；提交走 runFlow inputs opts）', async () => {
    // RunDialog 不 stub——真渲染（teleport 到 document.body）
    const w = mount(FlowView, { global: { stubs: { ModalDialog: true } } })
    await flushPromises()
    await w.find('[data-flow-id="branch"] .flow-btn.run').trigger('click')
    await flushPromises()
    expect(document.body.querySelector('[data-testid="run-dialog"]')).toBeTruthy()
    ;(document.body.querySelector('[data-testid="run-submit"]') as HTMLElement).click()
    await flushPromises()
    expect(runFlowCalls.length).toBe(1)
    expect(runFlowCalls[0].id).toBe('branch')
    expect(runFlowCalls[0].opts).toEqual({ inputs: {} }) // 该流程无参数面：直接启动
  })
})

describe('FlowDataPanel', () => {
  it('node_outputs 树渲染 + 复制引用路径（整值 &{}）', async () => {
    const spy = vi.spyOn(flowApi, 'getRun').mockResolvedValue({
      flowRunId: 'flowrun-t1', flowId: 'branch', status: 'completed', open: false,
      rootPath: '/ws', principal: { kind: 'user', id: 'admin' },
      startedAt: new Date().toISOString(),
      nodes: [
        { nodeId: 'build', label: '构建', type: 'process', status: 'completed',
          dependsOn: [], outputs: { exitCode: 0, stdout: 'hello\nworld' } },
      ],
      flowSnapshotDigest: 'sha256:abc123def',
    } as any)
    const clip = vi.fn()
    ;(navigator as any).clipboard = { writeText: clip }
    const w = mount(FlowDataPanel, { props: { data: { flowRunId: 'flowrun-t1' } } })
    await flushPromises()
    expect(spy).toHaveBeenCalled()
    expect(w.find('[data-testid="fdp-node-build"] .fdp-node-label').text()).toBe('构建')
    expect(w.find('[data-testid="fdp-node-build"]').text()).toContain('hello')
    await w.find('[data-testid="copy-build-stdout"]').trigger('click')
    expect(clip).toHaveBeenCalledWith('&{nodes.build.output.stdout}')
  })
})
