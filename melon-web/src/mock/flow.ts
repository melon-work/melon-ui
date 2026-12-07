// #core-flow Mock 处理器
//
// 设计依据：未公开的设计文档 §4
//
// 全 RPC 内存 mock（flows Map + runs Map）；flow/run 后 setTimeout 链剧本化推进，
// 经桥接广播 flow/onFlowStatusChanged。
// 剧本约定（对齐 mock/task.ts 的失败剧本惯例）：
// - 节点 id 以 'fail-' 前缀者运行失败（级联 skipped 后继）
// - 示例流程 echo-chain（a→b→c）与 fail-chain（fail-a→fail-b）内置
// - 11A 仅 process 节点可运行；ai-task/approval 剧本 11C/11D 跟进

import type {
  FlowDefinition,
  FlowNodeInfo,
  FlowRunHistoryEntry,
  FlowRunInfo,
  FlowRunStatus,
  GlobalFlowDefinition,
  NodeTypeSignature,
} from '@/api/flow'

// ── 内置示例流程 ──

const MOCK_FLOW_SEED: FlowDefinition[] = [
  {
    formatVersion: 2,
    id: 'echo-chain',
    label: '回声链（示例）',
    description: 'a → b → c 三节点 process 链',
    vars: {},
    nodes: [
      { id: 'a', type: 'process', label: '步骤 A', input: { command: 'echo', args: ['a'] } },
      { id: 'b', type: 'process', label: '步骤 B', input: { command: 'echo', args: ['b'] }, dependsOn: ['a'] },
      { id: 'c', type: 'process', label: '步骤 C', input: { command: 'echo', args: ['c'] }, dependsOn: ['b'] },
    ],
  },
  {
    formatVersion: 2,
    id: 'fail-chain',
    label: '失败链（示例）',
    description: 'fail-a 失败 → fail-b 级联 skipped',
    vars: {},
    nodes: [
      { id: 'fail-a', type: 'process', label: '注定失败', input: { command: 'exit', args: ['1'] } },
      { id: 'fail-b', type: 'process', label: '失败后继', input: { command: 'echo', args: ['never'] }, dependsOn: ['fail-a'] },
    ],
  },
]

/** ai-task 演示（11C）：AI 评审 → 修复 */
const MOCK_FLOW_SEED_AI: FlowDefinition[] = [
  {
    formatVersion: 2,
    id: 'ai-review',
    label: 'AI 评审（示例）',
    description: 'ai-task 一次性评审（verdict）→ process 修复',
    vars: {},
    nodes: [
      { id: 'review', type: 'ai-task', label: 'AI 评审', input: { prompt: '评审当前改动是否安全' } },
      { id: 'fix', type: 'process', label: '修复', input: { command: 'echo', args: ['fix'] }, dependsOn: ['review'] },
    ],
  },
]

/** 审批演示（11D）：build → gate(approval) → deploy；拒绝走 failure 边 rollback */
const MOCK_FLOW_SEED_APPROVAL: FlowDefinition[] = [
  {
    formatVersion: 2,
    id: 'deploy-gate',
    label: '发布审批（示例）',
    description: '构建 → 人工审批 → 发布；拒绝则回滚',
    vars: {},
    nodes: [
      { id: 'build', type: 'process', label: '构建', input: { command: 'echo', args: ['build'] } },
      { id: 'gate', type: 'approval', label: '发布审批', input: { message: '允许发布到生产环境吗？' }, dependsOn: ['build'] },
      { id: 'deploy', type: 'process', label: '发布', input: { command: 'echo', args: ['deploy'] }, dependsOn: ['gate'] },
      { id: 'rollback', type: 'process', label: '回滚', input: { command: 'echo', args: ['rollback'] }, dependsOn: [{ node: 'gate', when: 'failure' }] },
    ],
  },
]

const MOCK_FLOW_SEED_COND: FlowDefinition[] = [
  {
    formatVersion: 2,
    id: 'cond-chain',
    label: '条件分支（示例）',
    description: 'fail-build 失败 → onfail 启动（failure 边）/ onsuccess 跳过（success 边）',
    vars: {},
    nodes: [
      { id: 'fail-build', type: 'process', label: '构建（失败）', input: { command: 'exit', args: ['1'] } },
      {
        id: 'onfail',
        type: 'process',
        label: '失败清理',
        input: { command: 'echo', args: ['cleanup'] },
        dependsOn: [{ node: 'fail-build', when: 'failure' }],
      },
      {
        id: 'onsuccess',
        type: 'process',
        label: '发布',
        input: { command: 'echo', args: ['deploy'] },
        dependsOn: ['fail-build'],
      },
    ],
  },
]

/** input 演示（14B）：收集参数（input 表单挂起）→ 构建（process） */
const MOCK_FLOW_SEED_INPUT: FlowDefinition[] = [
  {
    formatVersion: 2,
    id: 'input-demo',
    label: '参数收集（示例）',
    description: 'input 表单挂起填表 → 构建（预填即已填：branch 可经 inputs 预供）',
    vars: {},
    nodes: [
      {
        id: 'gather', type: 'input', label: '收集参数', dependsOn: [],
        input: {
          form: {
            branch: { label: '目标分支', type: 'enum', values: ['main', 'dev'], required: true },
            note: { label: '备注', type: 'string' },
          },
        },
      },
      { id: 'build', type: 'process', label: '构建', input: { command: 'echo', args: ['build'] }, dependsOn: ['gather'] },
    ],
  },
]

/** 分支流水线（14E-C2 编辑器剧本）：where 双分支 + join:any 汇合 + 审批 */
const MOCK_FLOW_SEED_BRANCH: FlowDefinition[] = [
  {
    formatVersion: 2,
    id: 'branch-pipeline',
    label: '分支流水线（示例）',
    description: 'AI 分类 → where 双分支 → join:any 汇合 → 审批 → 部署',
    vars: { codeDir: 'src/' },
    nodes: [
      {
        id: 'classify', type: 'ai-task', label: '分类代码变更',
        input: { prompt: '分析 &{vars.codeDir} 的变更，给出结论 status: pass / fail', retry: 1, timeout: 600 },
        outputs: { status: { description: 'pass / fail' } },
      },
      {
        id: 'test', type: 'process', label: '运行测试',
        dependsOn: [{ node: 'classify', where: '&{nodes.classify.output.status} == "pass"' }],
        input: { command: 'cargo', args: ['test'], timeout: 1200 },
      },
      {
        id: 'fix', type: 'ai-task', label: '自动修复',
        dependsOn: [{ node: 'classify' }],
        input: { prompt: '修复 &{vars.codeDir} 中导致测试失败的问题', retry: 1, timeout: 900 },
      },
      {
        id: 'report', type: 'tool', label: '汇总结果', join: 'any',
        dependsOn: ['test', 'fix'],
        input: { target: '#core-fs', method: 'fs/writeFile', params: { path: 'report.txt', content: '&{nodes.test.output.stdout}' } },
      },
      { id: 'approve', type: 'approval', label: '发布审批', dependsOn: ['report'], input: { message: '结果已汇总，允许发布吗？' } },
      {
        id: 'deploy', type: 'process', label: '部署',
        dependsOn: [{ node: 'approve', where: '&{nodes.approve.output.approved} == true' }],
        input: { command: 'echo', args: ['deploy'] },
      },
    ],
  },
]

/** 审批人收窄剧本（TC-14-09）：approver=admin（e2e 测试账号非 admin → 只读卡） */
const MOCK_FLOW_SEED_NARROW: FlowDefinition[] = [
  {
    formatVersion: 2, id: 'narrow-approval', label: '审批人收窄（示例）',
    description: 'approver 指定 admin——其他用户只读（服务端 -32084 兜底）',
    vars: {},
    nodes: [
      { id: 'gate', type: 'approval', label: '仅 admin 可决', dependsOn: [], input: { message: '允许吗？', approver: 'admin' } },
      { id: 'after', type: 'process', label: '后继', input: { command: 'echo', args: ['ok'] }, dependsOn: ['gate'] },
    ],
  },
]

/** delivery Pending 剧本（TC-14-02 冒烟）：offline- 前缀 input 节点演示未送达 */
const MOCK_FLOW_SEED_OFFLINE: FlowDefinition[] = [
  {
    formatVersion: 2, id: 'offline-input', label: '离线投递（示例）',
    description: 'offline- 前缀节点 → delivery:pending（上线后重投）',
    vars: {},
    nodes: [
      {
        id: 'offline-gather', type: 'input', label: '离线收集', dependsOn: [],
        input: { form: { branch: { label: '分支', type: 'enum', values: ['main', 'dev'], required: true } } },
      },
      { id: 'build', type: 'process', label: '构建', input: { command: 'echo', args: ['build'] }, dependsOn: ['offline-gather'] },
    ],
  },
]

/** subflow 复用剧本（TC-14-08）：expose 子流程 + 父流程嵌套（⑳ 通用 RPC 方案） */
const MOCK_FLOW_SEED_SUBFLOW: FlowDefinition[] = [
  {
    formatVersion: 2, id: 'expose-child', label: '暴露产出的子流程（示例）',
    description: 'expose.outputs 演示（父 subflow 节点经提升拿到 ver）',
    vars: {},
    expose: { outputs: { ver: { from: '&{nodes.build.output.stdout}', description: '构建产物版本' } } },
    nodes: [
      { id: 'build', type: 'process', label: '构建', input: { command: 'echo', args: ['v9.9.9'] } },
    ],
  },
  {
    formatVersion: 2, id: 'sub-parent', label: '子流程复用（示例）',
    description: 'subflow 节点（黑盒）→ expose 提升 + 只读下钻',
    vars: {},
    nodes: [
      { id: 'call', type: 'subflow', label: '调子流程', dependsOn: [], input: { flowId: 'expose-child' } },
      { id: 'report', type: 'tool', label: '汇总', dependsOn: ['call'], input: { target: '#core-fs', method: 'fs/writeFile', params: { path: 'v.txt', content: '&{nodes.call.output.ver}' } } },
    ],
  },
]

/** AI 设计回路剧本（14E）：agent 创建的 draft 流程（首运门演示） */
const MOCK_FLOW_SEED_AI_DESIGNED: FlowDefinition[] = [
  {
    formatVersion: 2,
    id: 'ai-designed',
    label: 'AI 设计的发布检查（示例）',
    description: '由 water-agent 经 flow/import 固化（createdBy=agent + draft 首运门）',
    vars: {},
    nodes: [
      { id: 'build', type: 'process', label: '构建', input: { command: 'npm', args: ['run', 'build'] } },
      { id: 'gate', type: 'approval', label: '首运审批（AI 草稿）', dependsOn: ['build'], input: { message: 'AI 设计的流程——确认放行首运？' } },
      { id: 'check', type: 'process', label: '检查', dependsOn: ['gate'], input: { command: 'npm', args: ['run', 'test'] } },
    ],
    createdBy: { kind: 'agent', id: '#water-agent' },
    reviewStatus: 'draft',
    version: 1,
  },
]

const mockFlows = new Map<string, FlowDefinition>(
  [...MOCK_FLOW_SEED, ...MOCK_FLOW_SEED_AI, ...MOCK_FLOW_SEED_APPROVAL, ...MOCK_FLOW_SEED_COND, ...MOCK_FLOW_SEED_INPUT, ...MOCK_FLOW_SEED_BRANCH, ...MOCK_FLOW_SEED_AI_DESIGNED, ...MOCK_FLOW_SEED_NARROW, ...MOCK_FLOW_SEED_OFFLINE, ...MOCK_FLOW_SEED_SUBFLOW].map((f) => [f.id, f]),
)

interface MockFlowRun {
  info: FlowRunInfo
  timers: ReturnType<typeof setTimeout>[]
  /** flow/run inputs 预填（input 节点"预填即已填"消费） */
  inputs: Record<string, unknown>
}

const mockRuns = new Map<string, MockFlowRun>()

// ── 通知回调注册（桥接进 rpcClient.dispatchNotification） ──

const flowStatusCallbacks = new Set<(info: FlowRunInfo) => void>()
const flowsChangedCallbacks = new Set<(p: { flows: FlowDefinition[] }) => void>()
const approvalCallbacks = new Set<
  (p: { flowRunId: string; nodeId: string; label: string; message: string }) => void
>()
const requestInputCallbacks = new Set<
  (p: { flowRunId: string; nodeId: string; label: string; message: string; formSchema: Record<string, unknown> }) => void
>()

export function subscribeMockRequestInput(
  cb: (p: { flowRunId: string; nodeId: string; label: string; message: string; formSchema: Record<string, unknown> }) => void,
): () => void {
  requestInputCallbacks.add(cb)
  return () => requestInputCallbacks.delete(cb)
}

export function subscribeMockFlowStatus(cb: (info: FlowRunInfo) => void): () => void {
  flowStatusCallbacks.add(cb)
  return () => flowStatusCallbacks.delete(cb)
}

export function subscribeMockApprovalRequested(
  cb: (p: { flowRunId: string; nodeId: string; label: string; message: string }) => void,
): () => void {
  approvalCallbacks.add(cb)
  return () => approvalCallbacks.delete(cb)
}

export function subscribeMockFlowsChanged(cb: (p: { flows: FlowDefinition[] }) => void): () => void {
  flowsChangedCallbacks.add(cb)
  return () => flowsChangedCallbacks.delete(cb)
}

function emitStatus(info: FlowRunInfo) {
  for (const cb of flowStatusCallbacks) cb(info)
}

// ── RPC 处理器 ──

export function listMock(): { flows: FlowDefinition[] } {
  return { flows: [...mockFlows.values()] }
}

export function getMock(params: any): FlowDefinition | { error: { code: number; message: string } } {
  const flow = mockFlows.get(params?.flowId)
  if (!flow) return { error: { code: -32080, message: `流程不存在: ${params?.flowId}` } }
  return flow
}

/** 版本链（与后端 Lane D 同构）：digest 变化才递增 version 并记快照（内存 Map） */
const mockVersions = new Map<string, Map<number, FlowDefinition>>()

/** digest 输入 = 编排内容投影（id/label/description/vars/expose/nodes 的 canonical 序列化；
 *  createdBy/reviewStatus/version 等元数据不进指纹——盖章/审阅不产生假新版本） */
function digestOf(def: FlowDefinition): string {
  const content = {
    id: def.id, label: def.label, description: def.description ?? null,
    vars: def.vars ?? {}, expose: def.expose ?? null, nodes: def.nodes,
  }
  const json = JSON.stringify(content, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.keys(v).sort().reduce((acc: Record<string, unknown>, key) => { acc[key] = (v as Record<string, unknown>)[key]; return acc }, {})
      : v,
  )
  let h = 5381
  for (let i = 0; i < json.length; i++) h = ((h << 5) + h + json.charCodeAt(i)) | 0
  return 'mock-' + (h >>> 0).toString(16)
}

export function importMock(params: any): { flowId: string } | { error: { code: number; message: string } } {
  const def = params?.definition as FlowDefinition
  if (!def?.id || !def?.nodes?.length) {
    return { error: { code: -32602, message: 'definition 校验失败' } }
  }
  const prev = mockFlows.get(def.id)
  const next: FlowDefinition = { ...def }
  const digestChanged = !prev || digestOf(prev) !== digestOf(next)
  next.version = digestChanged ? (prev?.version ?? 0) + 1 : (prev?.version ?? 1)
  mockFlows.set(def.id, next)
  if (digestChanged) {
    const chain = mockVersions.get(def.id) ?? new Map<number, FlowDefinition>()
    chain.set(next.version!, JSON.parse(JSON.stringify(next)))
    mockVersions.set(def.id, chain)
  }
  for (const cb of flowsChangedCallbacks) cb({ flows: [...mockFlows.values()] })
  return { flowId: def.id }
}

export function deleteMock(params: any): Record<string, never> | { error: { code: number; message: string } } {
  const id = params?.flowId
  for (const run of mockRuns.values()) {
    if (run.info.flowId === id && (run.info.status === 'running' || run.info.status === 'paused')) {
      return { error: { code: -32602, message: '流程有运行中实例，先停止再删除' } }
    }
  }
  if (!mockFlows.delete(id)) return { error: { code: -32080, message: `流程不存在: ${id}` } }
  for (const cb of flowsChangedCallbacks) cb({ flows: [...mockFlows.values()] })
  return {}
}

/** 剧本步长（ms） */
const STEP_MS = 150

export function runMock(params: any): { flowRunId: string } | { error: { code: number; message: string } } {
  const flow = mockFlows.get(params?.flowId)
  if (!flow) return { error: { code: -32080, message: `流程不存在: ${params?.flowId}` } }

  const flowRunId = `flowrun-mock-${mockRuns.size + 1}`
  const nodes: FlowNodeInfo[] = flow.nodes.map((n) => ({
    nodeId: n.id,
    label: n.label,
    type: n.type,
    status: 'pending',
    dependsOn: n.dependsOn ?? [],
  }))
  const info: FlowRunInfo = {
    flowRunId,
    flowId: flow.id,
    status: 'running',
    open: false,
    rootPath: '/mock-ws',
    principal: { kind: 'user', id: 'mock-user' },
    nodes,
    startedAt: new Date().toISOString(),
  }
  // 14E draft 首运门剧本：agent 创建未审 → 强插 __draft_gate（首波挂门下 + 人通道投递）
  if (flow.reviewStatus === 'draft') {
    const gateNode = {
      nodeId: '__draft_gate', label: '草稿首运审批', type: 'approval',
      status: 'interrupted', dependsOn: [] as string[],
    } as FlowNodeInfo
    info.nodes = [gateNode, ...info.nodes.map((n): FlowNodeInfo => ({ ...n, status: 'pending', dependsOn: ['__draft_gate'] }))]
    const gated: MockFlowRun = { info, timers: [], inputs: params?.inputs ?? {} }
    mockRuns.set(flowRunId, gated)
    interruptsAttach(gated, '__draft_gate', 'approval', 'AI 设计的流程——确认放行首运？')
    gated.timers.push(setTimeout(() => {
      for (const cb of approvalCallbacks) {
        cb({ flowRunId, nodeId: '__draft_gate', label: '草稿首运审批', message: 'AI 设计的流程——确认放行首运？' })
      }
    }, STEP_MS / 2))
    emitStatus({ ...info, nodes: info.nodes.map((x) => ({ ...x })) })
    return { flowRunId }
  }

  const run: MockFlowRun = { info, timers: [], inputs: params?.inputs ?? {} }
  mockRuns.set(flowRunId, run)

  // 剧本：按拓扑序逐节点 running → 终态（fail- 前缀失败；上游失败后继 skipped）
  let t = 0
  let hasApproval = false
  const nodeStatus = new Map<string, string>()
  const approvalIds = new Set(flow.nodes.filter((n) => n.type === 'approval').map((n) => n.id))
  const inputIds = new Set(flow.nodes.filter((n) => n.type === 'input').map((n) => n.id))
  for (const n of flow.nodes) {
    // 审批/input 节点的直接下游不预排剧本：命运取决于未来裁决/填表（resolve*Mock 驱动）
    if ((n.dependsOn ?? []).some((d) => approvalIds.has(typeof d === 'string' ? d : d.node) || inputIds.has(typeof d === 'string' ? d : d.node))) {
      nodeStatus.set(n.id, 'pending')
      continue
    }
    // 边条件判定（对齐后端 D4）：when=success 上游需 completed；failure 需 failed/skipped/cancelled；
    // always 任意终态——不满足的依赖 → 本节点 skipped（拓扑序剧本下上游必已定态）
    const upstreamFailed = (n.dependsOn ?? []).some((d) => {
      const id = typeof d === 'string' ? d : d.node
      const when = typeof d === 'string' ? 'success' : d.when || 'success'
      const st = nodeStatus.get(id)
      if (when === 'always') return false
      if (when === 'failure') return st === 'completed'
      return st !== 'completed' // success：上游未成功即挡
    })
    const final = upstreamFailed ? 'skipped' : n.id.startsWith('fail-') ? 'failed' : 'completed'
    if (!upstreamFailed) {
      run.timers.push(setTimeout(() => setNode(flowRunId, n.id, 'running'), t))
      t += STEP_MS
    }
    // ai-task：终态带 verdict outputs（D6：status/output/summary；process 带 exitCode）
    const verdict = (n.input as { prompt?: string }).prompt
      ? { status: final, output: { safe: final === 'completed' }, summary: final === 'completed' ? '评审通过，无风险（mock）' : '评审不通过（mock）' }
      : undefined
    if (n.type === 'input' && !upstreamFailed) {
      // 预填即已填（对齐后端 14B）：inputs∩form + default 视作已供；全填直过
      const form = ((n.input as Record<string, any>)?.form ?? {}) as Record<string, any>
      const provided: Record<string, unknown> = {}
      for (const [k, f] of Object.entries(form)) {
        if (run.inputs[k] !== undefined) provided[k] = run.inputs[k]
        else if (f && (f as any).default !== undefined) provided[k] = (f as any).default
      }
      const missing = Object.fromEntries(Object.entries(form).filter(([k]) => provided[k] === undefined))
      if (Object.keys(missing).length === 0) {
        run.timers.push(setTimeout(() => setNode(flowRunId, n.id, 'completed', { ...provided }), t))
        nodeStatus.set(n.id, 'completed')
        t += STEP_MS / 3
        continue
      }
      run.timers.push(
        setTimeout(() => {
          setNode(flowRunId, n.id, 'interrupted')
          for (const cb of requestInputCallbacks) {
            cb({
              flowRunId,
              nodeId: n.id,
              label: n.label,
              message: (n.input as Record<string, any>)?.description || ('请填写「' + n.label + '」'),
              formSchema: missing,
            })
          }
        }, t),
      )
      nodeStatus.set(n.id, 'interrupted')
      hasApproval = true // 同审批：不排自动 finalize（resolveInputMock 驱动）
      t += STEP_MS
      continue
    }
    if (n.type === 'subflow' && !upstreamFailed) {
      // ⑳ subflow 剧本：伪子 run 句柄产出（expose 提升演示；真实回流单测覆盖）
      const childFr = `flowrun-mock-sub-${mockRuns.size + 1}`
      const infoNode = info.nodes.find((x) => x.nodeId === n.id)
      if (infoNode) infoNode.runId = childFr // 下钻数据源（FlowCanvas childRunId）
      const child = mockFlows.get(String((n.input as Record<string, unknown>)?.flowId ?? ''))
      const promoted = child?.expose?.outputs ? { ver: 'mock-1.0' } : {}
      run.timers.push(setTimeout(() => setNode(flowRunId, n.id, 'completed', {
        flowRunId: childFr, status: 'completed', ...promoted,
      }), t))
      nodeStatus.set(n.id, 'completed')
      t += STEP_MS / 3
      continue
    }
    if (n.type === 'approval' && !upstreamFailed) {
      // 审批节点：interrupted 挂起 + requestApproval 人通道投递（14E：经
      // dispatchRequest 走本地方法处理者；旧 onApprovalRequested 通知已移除）；
      // 不排自动 finalize（resolveApprovalMock 裁决后触发）
      run.timers.push(
        setTimeout(() => {
          setNode(flowRunId, n.id, 'interrupted')
          for (const cb of approvalCallbacks) {
            cb({
              flowRunId,
              nodeId: n.id,
              label: n.label,
              message: (n.input as { message?: string }).message || n.label,
            })
          }
        }, t),
      )
      nodeStatus.set(n.id, 'interrupted')
      hasApproval = true
      t += STEP_MS
      continue
    }
    run.timers.push(setTimeout(() => setNode(flowRunId, n.id, final, verdict), t))
    nodeStatus.set(n.id, final)
    if (!upstreamFailed) t += STEP_MS / 3
  }
  if (!hasApproval) {
    run.timers.push(setTimeout(() => finalize(flowRunId), t + STEP_MS / 3))
  }
  emitStatus({ ...info, nodes: info.nodes.map((x) => ({ ...x })) })
  return { flowRunId }
}

function setNode(flowRunId: string, nodeId: string, status: FlowNodeInfo['status'], verdict?: object) {
  const run = mockRuns.get(flowRunId)
  if (!run) return
  const node = run.info.nodes.find((n) => n.nodeId === nodeId)
  if (!node) return
  node.status = status
  if (verdict) node.outputs = verdict
  else if (status === 'completed') node.outputs = { exitCode: 0 }
  else if (status === 'failed') node.outputs = { exitCode: 1 }
  // ⑮：running 节点带剩余超时预算（前端节点卡临期变橙）
  if (status === 'running') node.timeoutRemainingSecs = 120
  else delete node.timeoutRemainingSecs
  // 挂起登记（§3.2）：delivery/approver 剧本——offline- 前缀节点演示"未送达（目标离线）"
  if (status === 'interrupted') attachInterrupt(run, node)
  else if (run.info.interrupts) delete run.info.interrupts[nodeId]
  emitStatus({ ...run.info, nodes: run.info.nodes.map((x) => ({ ...x })) })
}

/** 挂起登记（§3.2）：delivery/approver 剧本——offline- 前缀节点演示未送达 */
function interruptsAttach(run: MockFlowRun, nodeId: string, kind: 'input' | 'approval', message: string) {
  const def = mockFlows.get(run.info.flowId)?.nodes.find((n) => n.id === nodeId)
  const approver = (def?.input as Record<string, unknown> | undefined)?.approver as string | undefined
  const interrupts = run.info.interrupts ?? {}
  interrupts[nodeId] = {
    kind,
    message,
    approver,
    delivery: nodeId.startsWith('offline-') ? 'pending' : 'delivered',
    requestedAt: new Date().toISOString(),
  }
  run.info.interrupts = interrupts
}

function attachInterrupt(run: MockFlowRun, node: FlowNodeInfo) {
  const kind = node.type === 'input' ? 'input' : 'approval'
  const def = mockFlows.get(run.info.flowId)?.nodes.find((n) => n.id === node.nodeId)
  const message = kind === 'input'
    ? String((def?.input as Record<string, unknown>)?.description ?? '请填写')
    : String((def?.input as Record<string, any>)?.message ?? node.label)
  interruptsAttach(run, node.nodeId, kind, message)
}

function finalize(flowRunId: string) {
  const run = mockRuns.get(flowRunId)
  if (!run || run.info.status !== 'running') return
  const anyCancelled = run.info.nodes.some((n) => n.status === 'cancelled')
  const anyBad = run.info.nodes.some((n) => n.status === 'failed' || n.status === 'skipped')
  run.info.status = (anyCancelled ? 'cancelled' : anyBad ? 'failed' : 'completed') as FlowRunStatus
  run.info.finishedAt = new Date().toISOString()
  emitStatus({ ...run.info, nodes: run.info.nodes.map((x) => ({ ...x })) })
}

export function stopMock(params: any): Record<string, never> | { error: { code: number; message: string } } {
  const run = mockRuns.get(params?.flowRunId)
  if (!run) return { error: { code: -32080, message: `流程运行不存在: ${params?.flowRunId}` } }
  for (const t of run.timers) clearTimeout(t)
  for (const n of run.info.nodes) {
    if (n.status === 'pending' || n.status === 'running') n.status = 'cancelled'
  }
  run.info.status = 'cancelled'
  run.info.finishedAt = new Date().toISOString()
  emitStatus({ ...run.info, nodes: run.info.nodes.map((x) => ({ ...x })) })
  return {}
}

export function pauseMock(params: any): Record<string, never> | { error: { code: number; message: string } } {
  const run = mockRuns.get(params?.flowRunId)
  if (!run || run.info.status !== 'running') {
    return { error: { code: -32602, message: '流程不在 running 状态' } }
  }
  run.info.status = 'paused'
  emitStatus({ ...run.info, nodes: run.info.nodes.map((x) => ({ ...x })) })
  return {}
}

export function resumeMock(params: any): Record<string, never> | { error: { code: number; message: string } } {
  const run = mockRuns.get(params?.flowRunId)
  if (!run || run.info.status !== 'paused') {
    return { error: { code: -32602, message: '流程不在 paused 状态' } }
  }
  run.info.status = 'running'
  emitStatus({ ...run.info, nodes: run.info.nodes.map((x) => ({ ...x })) })
  return {}
}

export function getStatusMock(params: any): FlowRunInfo | { error: { code: number; message: string } } {
  const run = mockRuns.get(params?.flowRunId)
  if (!run) return { error: { code: -32080, message: `流程运行不存在: ${params?.flowRunId}` } }
  return run.info
}

export function listRunsMock(params: any): { runs: FlowRunInfo[] } {
  const runs = [...mockRuns.values()]
    .map((r) => r.info)
    .filter((r) => !params?.flowId || r.flowId === params.flowId)
  runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  return { runs }
}

export function getRunMock(params: any): FlowRunHistoryEntry | { error: { code: number; message: string } } {
  const run = mockRuns.get(params?.flowRunId)
  if (!run) return { error: { code: -32080, message: `流程运行不存在: ${params?.flowRunId}` } }
  return { ...run.info, nodes: run.info.nodes.map((x) => ({ ...x })), flowSnapshotDigest: 'sha256:mock' }
}

export function deleteRunMock(params: any): Record<string, never> | { error: { code: number; message: string } } {
  const run = mockRuns.get(params?.flowRunId)
  if (!run) return { error: { code: -32080, message: `流程运行不存在: ${params?.flowRunId}` } }
  if (run.info.status === 'running' || run.info.status === 'paused') {
    return { error: { code: -32602, message: '运行中实例不可删除' } }
  }
  mockRuns.delete(params.flowRunId)
  return {}
}

export function resolveApprovalMock(
  params: any,
): Record<string, never> | { error: { code: number; message: string } } {
  const run = mockRuns.get(params?.flowRunId)
  if (!run) return { error: { code: -32080, message: `流程运行不存在: ${params?.flowRunId}` } }
  const node = run.info.nodes.find((n) => n.nodeId === params?.nodeId)
  if (!node || node.status !== 'interrupted') {
    return { error: { code: -32082, message: '节点不在等待审批状态' } }
  }
  node.status = params.approved ? 'completed' : 'failed'
  node.outputs = { approved: !!params.approved, ...(params.comment ? { comment: params.comment } : {}) }
  // resolvedBy 恒记录（§4.2：resolve 者入 InterruptRecord 与历史——审计可见）
  if (run.info.interrupts?.[params.nodeId]) {
    run.info.interrupts[params.nodeId]!.resolvedBy = { kind: 'user', id: 'admin' }
  }
  emitStatus({ ...run.info, nodes: run.info.nodes.map((x) => ({ ...x })) })
  // 裁决后：依赖本审批节点的 pending 下游按边条件分流——满足→running→completed（定时）；
  // 不满足→skipped（对齐后端 when 语义：success 拒绝/failed 跳过，failure 通过/completed 跳过）
  const gateStatus = node.status
  for (const n of run.info.nodes) {
    if (n.status !== 'pending') continue
    const gateDep = (n.dependsOn ?? []).find(
      (d) => (typeof d === 'string' ? d : d.node) === params.nodeId,
    )
    if (!gateDep) continue
    const when = typeof gateDep === 'string' ? 'success' : gateDep.when || 'success'
    const satisfied =
      (when === 'success' && gateStatus === 'completed') ||
      (when === 'failure' && gateStatus === 'failed') ||
      when === 'always'
    if (satisfied) {
      n.status = 'running'
      run.timers.push(setTimeout(() => setNode(params.flowRunId, n.nodeId, 'completed'), STEP_MS))
    } else {
      n.status = 'skipped'
    }
  }
  emitStatus({ ...run.info, nodes: run.info.nodes.map((x) => ({ ...x })) })
  // 下游完成由 setTimeout 驱动；finalize 在最后一个 setNode 后触发
  run.timers.push(setTimeout(() => finalize(params.flowRunId), STEP_MS * 2))
  return {}
}

/** flow/resolveInput mock（14B）：input 挂起回填 → 下游按边条件分流 → finalize */
export function resolveInputMock(
  params: any,
): Record<string, never> | { error: { code: number; message: string } } {
  const run = mockRuns.get(params?.flowRunId)
  if (!run) return { error: { code: -32080, message: '流程运行不存在: ' + (params?.flowRunId ?? '') } }
  const node = run.info.nodes.find((n) => n.nodeId === params?.nodeId)
  if (!node || node.status !== 'interrupted') {
    return { error: { code: -32082, message: '节点不在挂起状态（kind=input）' } }
  }
  node.status = 'completed'
  node.outputs = { ...(params.values ?? {}) }
  if (run.info.interrupts?.[params.nodeId]) {
    run.info.interrupts[params.nodeId]!.resolvedBy = { kind: 'user', id: 'admin' }
  }
  emitStatus({ ...run.info, nodes: run.info.nodes.map((x) => ({ ...x })) })
  dispatchDownstreamAfterResolve(run, params.nodeId, 'completed')
  run.timers.push(setTimeout(() => finalize(params.flowRunId), STEP_MS * 2))
  return {}
}

/** 裁决/填表后的下游分流（resolveApprovalMock / resolveInputMock 共用） */
function dispatchDownstreamAfterResolve(run: MockFlowRun, sourceNodeId: string, sourceStatus: string) {
  for (const n of run.info.nodes) {
    if (n.status !== 'pending') continue
    const dep = (n.dependsOn ?? []).find(
      (d) => (typeof d === 'string' ? d : d.node) === sourceNodeId,
    )
    if (!dep) continue
    const when = typeof dep === 'string' ? 'success' : dep.when || 'success'
    const satisfied =
      (when === 'success' && sourceStatus === 'completed') ||
      (when === 'failure' && sourceStatus === 'failed') ||
      when === 'always'
    if (satisfied) {
      n.status = 'running'
      run.timers.push(setTimeout(() => setNode(run.info.flowRunId, n.nodeId, 'completed'), STEP_MS))
    } else {
      n.status = 'skipped'
    }
  }
  emitStatus({ ...run.info, nodes: run.info.nodes.map((x) => ({ ...x })) })
}

/** nodeTypes 全量描述符（v2 四问结构投影；与后端 Lane D handle_nodeTypes 同构）。
 *  mcp/subflow 为 available:false 占位词条（#water-mcp 就绪后 / 边界契约 v0 后放开）。 */
const MOCK_NODE_TYPES: NodeTypeSignature[] = [
  {
    type: 'process',
    label: '命令步骤',
    description: '经 #core-task 执行命令（taskRef 引用任务或内联 command）',
    available: true,
    fields: {
      taskRef: { label: '任务引用', type: 'string', description: '.melon/tasks/{id}（与 command 二选一）' },
      command: { label: '命令', type: 'string' },
      args: { label: '参数', type: 'array', description: 'JSON 数组，如 ["build","--release"]' },
      cwd: { label: '工作目录', type: 'string' },
      env: { label: '环境变量', type: 'object' },
      timeout: { label: '超时（秒）', type: 'number', default: 0 },
    },
    invoke: [{ engine: 'async', execute: { target: '#core-task', method: 'task/runAdhoc' }, cancel: { target: '#core-task', method: 'task/cancelRun' } }],
    timeout: { default: '&{input.timeout ?? 0}', max: 86400 },
    builtinOutputs: { exitCode: 'number', stdout: 'string（11B 起可经 outputs 声明 pattern 抽取）' },
  },
  {
    type: 'ai-task',
    label: 'AI 一次性任务',
    description: 'ai-claude ai/runOnce 轻量一次性调用（verdict 三道防线）',
    available: true,
    fields: {
      prompt: { label: '指令', type: 'string', required: true },
      model: { label: '模型', type: 'string' },
      permissionMode: { label: '权限模式', type: 'string', description: 'default / acceptEdits / plan / bypassPermissions' },
      retry: { label: '重试次数', type: 'number', default: 1 },
      timeout: { label: '超时（秒）', type: 'number', default: 600 },
    },
    invoke: [{ engine: 'sync', execute: { target: '#ai-claude', method: 'ai/runOnce' }, cancel: { target: '#ai-claude', method: 'ai/cancelRunOnce' } }],
    timeout: { default: '&{input.timeout ?? 600}', max: 1800 },
    builtinOutputs: {
      status: 'string（completed|failed，驱动边条件）',
      output: 'any（结构化产出，供 &{nodes.*.output.*} 引用）',
      summary: 'string',
      rawTail: 'string（仅 failed：原始回复尾部摘要）',
    },
  },
  {
    type: 'approval',
    label: '人工审批',
    description: '审批挂起（interrupt 引擎）',
    available: true,
    fields: {
      message: { label: '审批提示语', type: 'string', required: true },
      approver: { label: '指定审批人', type: 'string', description: '指定即收窄解析权（-32084）' },
    },
    invoke: [{ engine: 'interrupt', execute: { target: '&{input.approver ?? run.onBehalfOf ?? run.principal}', method: 'flow/requestApproval' } }],
    timeout: {},
    builtinOutputs: {
      approved: 'boolean',
      comment: 'string（裁决时提供才出现）',
    },
  },
  {
    type: 'input',
    label: '人工输入',
    description: '表单挂起填表（预填即已填：已供值字段不等人）',
    available: true,
    fields: {
      form: { label: '表单定义', type: 'form', required: true, description: '{字段名: {label,type,required,default?,values?}}' },
      description: { label: '说明文案', type: 'string' },
    },
    invoke: [{ engine: 'interrupt', execute: { target: '&{run.onBehalfOf ?? run.principal}', method: 'flow/requestInput' } }],
    timeout: {},
    builtinOutputs: {
      '(表单字段)': 'values（填写值经 node_outputs 可引用）',
    },
  },
  {
    type: 'tool',
    label: '工具调用',
    description: '任意已注册方法即节点（仅 nodeable opt-in 方法进词汇表）',
    available: true,
    fields: {
      target: { label: '目标插件', type: 'string', required: true },
      method: { label: '方法', type: 'string', required: true },
      params: { label: '参数', type: 'object' },
      timeout: { label: '超时（秒）', type: 'number', default: 60 },
    },
    invoke: [{ engine: 'sync', execute: { target: '&{input.target}', method: '&{input.method}' } }],
    timeout: { default: '&{input.timeout ?? 60}', max: 600 },
    builtinOutputs: { '(响应)': 'any（sync 响应即产出）' },
  },
  {
    type: 'agent',
    label: 'AI 代理回合',
    description: '#water-agent 会话内跑一轮 agent（建会话 → turn/start；water-v1 事件通道回流）',
    available: true,
    fields: {
      prompt: { label: '指令', type: 'string', required: true },
      model: { label: '模型', type: 'string' },
      posture: { label: '权限姿态', type: 'string' },
      timeout: { label: '超时（秒）', type: 'number', default: 1800 },
    },
    invoke: [
      { engine: 'sync', execute: { target: '#water-agent', method: 'water/session/new' } },
      { engine: 'async', execute: { target: '#water-agent', method: 'water/turn/start' }, cancel: { target: '#water-agent', method: 'water/turn/cancel' } },
    ],
    timeout: { default: '&{input.timeout ?? 1800}', max: 86400 },
    builtinOutputs: { status: 'string', summary: 'string', usage: 'object', output: 'any' },
  },
  {
    type: 'mcp',
    label: 'MCP 工具',
    description: '#water-mcp 第三方工具调用（mcp/executeTool；server 崩溃隔离）',
    available: true,
    fields: {
      server: { label: '服务器', type: 'string', required: true, description: 'serverId（mcp/server/list 的键）' },
      tool: { label: '工具名', type: 'string', required: true, description: '注入名 mcp_<server>_<tool>（或原工具名）' },
      args: { label: '参数', type: 'object' },
      timeout: { label: '超时（秒）', type: 'number', default: 60 },
    },
    invoke: [{ engine: 'sync', execute: { target: '#water-mcp', method: 'mcp/executeTool' } }],
    timeout: { default: '&{input.timeout ?? 60}', max: 600 },
    builtinOutputs: { content: 'string', isError: 'boolean', summary: 'string' },
  },
  {
    type: 'subflow',
    label: '子流程',
    description: '黑盒嵌套流程（通用 RPC flow/run；子终态经 #core-flow/events 回流；expose.outputs 为产出面）',
    available: true,
    fields: {
      flowId: { label: '子流程 id', type: 'string', required: true, description: '被嵌套流程（其 expose.inputs 为参数面）' },
      inputs: { label: '子流程预填', type: 'object', description: 'flow/run inputs（预填即已填）' },
      timeout: { label: '超时（秒）', type: 'number', default: 0, description: '0=不设预算，等子 run 终态' },
    },
    invoke: [{
      engine: 'async',
      execute: { target: '#core-flow', method: 'flow/run' },
      reconcile: { target: '#core-flow', method: 'flow/getRun' },
      cancel: { target: '#core-flow', method: 'flow/stop' },
    }],
    timeout: { default: '&{input.timeout ?? 0}', max: 86400 },
    builtinOutputs: { flowRunId: 'string', status: 'string', '(expose)': 'any（子流程暴露产出）' },
  },
]

export function nodeTypesMock(): { nodeTypes: NodeTypeSignature[] } {
  return { nodeTypes: MOCK_NODE_TYPES }
}

/** flow/upgradeDefs mock：内存种子均为 v2，返回 0 迁移（真实后端迁移 v1 文件） */
export function upgradeDefsMock(): { upgraded: number; failed: string[] } {
  return { upgraded: 0, failed: [] }
}

// ── flow/validateDefinition / 版本链（14E-C2 编辑器支撑；与后端 Lane D 同构） ──

const PREDICATE_REF = /&\{([\w.$-]+)\}/g

/** tool 节点 nodeable 词表（false = 演示 -32602 防爆面——TC-14-05） */
const TOOL_NODEABLE: Record<string, Record<string, boolean>> = {
  '#core-fs': { 'fs/readFile': true, 'fs/writeFile': true },
  '#core-git': { 'git/status': true, 'git/push': false },
}

/** collect-all 校验（必填/未知类型/禁用词条/where 语法与引用面/join 引用面/环/重复边） */
export function validateDefinitionMock(params: any): {
  ok: boolean
  issues: { path: string; code: number | string; message: string }[]
  capabilities: { node: string; target: string; method: string }[]
} {
  const def = typeof params?.definition === 'string'
    ? (JSON.parse(params.definition) as FlowDefinition)
    : (params?.definition as FlowDefinition)
  const issues: { path: string; code: number | string; message: string }[] = []
  const push = (path: string, code: number | string, message: string) => issues.push({ path, code, message })
  if (!def?.id || /[\/\\:*?"<>|.]/.test(def.id)) push('flow.id', -32602, `flowId 为空或含非法字符: ${def?.id ?? ''}`)
  if (!def?.nodes?.length) {
    push('flow.nodes', -32602, 'nodes 不能为空')
    return { ok: false, issues, capabilities: [] }
  }
  const ids = new Set<string>()
  const typeOk = new Set<string>()
  for (const n of def.nodes) {
    if (!n.id || /[\/\\:*?"<>|.]/.test(n.id)) push(`nodes.${n.id}`, -32602, `节点 id 为空或含非法字符: ${n.id}`)
    if (ids.has(n.id)) push(`nodes.${n.id}`, -32602, `节点 id 重复: ${n.id}`)
    ids.add(n.id)
    const td = MOCK_NODE_TYPES.find((t) => t.type === n.type)
    if (!td) { push(`nodes.${n.id}`, -32602, `未知节点类型: ${n.type}（节点 ${n.id}）`); continue }
    if (td.available === false) { push(`nodes.${n.id}`, -32602, `节点类型 ${n.type} 不可用（占位词条）`); continue }
    typeOk.add(n.id)
    for (const [k, fd] of Object.entries(td.fields)) {
      const v = (n.input ?? {})[k]
      const empty = v === undefined || v === null || v === '' ||
        (typeof v === 'object' && v !== undefined && v !== null && Object.keys(v as object).length === 0)
      if (fd.required && empty && fd.default === undefined) {
        push(`nodes.${n.id}.input.${k}`, 'required', `节点 ${n.id} 缺必填字段 input.${k}（类型 ${n.type}）`)
      }
    }
  }
  for (const n of def.nodes) {
    // tool 防爆面（TC-14-05）：未 opt-in nodeable 方法 → -32602
    if (n.type === 'tool') {
      const t = (n.input as Record<string, string>)?.target
      const m = (n.input as Record<string, string>)?.method
      if (t && m && TOOL_NODEABLE[t]?.[m] === false) {
        push(`nodes.${n.id}.input.method`, -32602, `方法 ${t}/${m} 未 nodeable opt-in，不能作为流程节点`)
      }
    }
    if (!typeOk.has(n.id)) continue
    const seenDeps = new Set<string>()
    for (const d of n.dependsOn ?? []) {
      const dep = typeof d === 'string' ? d : d.node
      const path = `nodes.${n.id}.dependsOn[${dep}]`
      if (!ids.has(dep)) { push(path, -32602, `节点 ${n.id} dependsOn 引用未知节点: ${dep}`); continue }
      if (!seenDeps.add(dep)) { push(path, -32602, `节点 ${n.id} 存在同上游重复边: ${dep}`); continue }
      const where = typeof d === 'string' ? undefined : d.where
      if (where) {
        const refs = [...where.matchAll(PREDICATE_REF)].map((m) => m[1])
        const bad = refs.find((r) => r.startsWith('nodes.') && !r.startsWith(`nodes.${dep}.`))
        if ((where.match(/&\{/g) ?? []).length !== (where.match(/\}/g) ?? []).length || !/^(?:[&!()\s|]|&&|\|\||[^\s()])+$/.test(where)) {
          push(path, 'where', `边 where 表达式无法解析: ${where}`)
        } else if (bad) {
          push(path, 'where', `where 引用 ${bad} 超出本边上游（须为 nodes.${dep}.output.*）`)
        }
      }
    }
    const join = n.join
    if (join && join !== 'all' && join !== 'any') {
      const deps = new Set((n.dependsOn ?? []).map((d) => (typeof d === 'string' ? d : d.node)))
      for (const m of join.matchAll(PREDICATE_REF)) {
        const ref = m[1]
        if (ref.startsWith('edge.') && !deps.has(ref.slice(5))) {
          push(`nodes.${n.id}.join`, 'join', `join 引用 ${ref} 不在其 dependsOn 集内`)
        } else if (!ref.startsWith('edge.') && !ref.startsWith('run.')) {
          push(`nodes.${n.id}.join`, 'join', `join 仅可引用 edge.<依赖id>（实际 ${ref}）`)
        }
      }
    }
  }
  // 环检测（DFS）
  const adj = new Map<string, string[]>()
  for (const n of def.nodes) {
    adj.set(n.id, (n.dependsOn ?? []).map((d) => (typeof d === 'string' ? d : d.node)).filter((x) => ids.has(x)))
  }
  const color = new Map<string, number>()
  const stack: string[] = []
  const dfs = (id: string): boolean => {
    color.set(id, 1)
    stack.push(id)
    for (const next of adj.get(id) ?? []) {
      const c = color.get(next) ?? 0
      if (c === 1 || (c === 0 && dfs(next))) return true
    }
    color.set(id, 2)
    stack.pop()
    return false
  }
  for (const n of def.nodes) {
    if ((color.get(n.id) ?? 0) === 0 && dfs(n.id)) {
      push('flow', -32081, `依赖成环: ${stack.join(' → ')}`)
      break
    }
  }
  // 能力清单：invoke 单元 target/method（&{input.*} 按实例代换）
  const capabilities: { node: string; target: string; method: string }[] = []
  for (const n of def.nodes) {
    const td = MOCK_NODE_TYPES.find((t) => t.type === n.type)
    if (!td?.invoke) continue
    const subst = (tmpl: string): string => {
      const m = tmpl.match(/^&\{input\.([\w-]+)\}$/)
      if (m && typeof (n.input ?? {})[m[1]] === 'string') return (n.input as Record<string, string>)[m[1]]
      return tmpl
    }
    for (const u of td.invoke) {
      for (const call of [u.execute, u.reconcile, u.cancel]) {
        if (!call) continue
        const entry = { node: n.id, target: subst(call.target), method: subst(call.method) }
        if (!capabilities.some((c) => c.node === entry.node && c.target === entry.target && c.method === entry.method)) {
          capabilities.push(entry)
        }
      }
    }
  }
  return { ok: issues.length === 0, issues, capabilities }
}

export function listVersionsMock(params: any): { versions: unknown[] } | { error: { code: number; message: string } } {
  const chain = mockVersions.get(params?.flowId)
  if (!chain) return { versions: [] }
  const versions = [...chain.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([version, def]) => ({
      version,
      digest: digestOf(def),
      label: def.label,
      createdBy: def.createdBy ?? { kind: 'user', id: 'mock-user' },
      reviewStatus: def.reviewStatus,
      nodes: def.nodes.length,
    }))
  return { versions }
}

export function getVersionMock(params: any): FlowDefinition | { error: { code: number; message: string } } {
  const chain = mockVersions.get(params?.flowId)
  const snap = chain?.get(params?.version)
  if (!snap) return { error: { code: -32080, message: `版本不存在: ${params?.flowId} v${params?.version}` } }
  return JSON.parse(JSON.stringify(snap))
}

// ── 全局流程库（软件级模板库 data/flows，未公开的设计文档） ──

/** 全局库 mock 种子：内置两模板 + 用户一模板（origin 标注） */
const MOCK_GLOBAL_FLOWS: GlobalFlowDefinition[] = [
  {
    formatVersion: 2,
    id: 'builtin-build-check',
    label: '构建与检查',
    description: '构建 → 检查（全局库 mock 演示）',
    origin: 'builtin',
    vars: {},
    nodes: [
      { id: 'build', type: 'process', label: '构建', input: { command: 'npm', args: ['run', 'build'] } },
      { id: 'check', type: 'process', label: '检查', input: { command: 'npm', args: ['run', 'test'] }, dependsOn: [{ node: 'build', when: 'success' }] },
    ],
  },
  {
    formatVersion: 2,
    id: 'builtin-code-review',
    label: 'AI 代码评审',
    description: 'AI 评审 → 人工确认（mock 演示）',
    origin: 'builtin',
    vars: {},
    nodes: [
      { id: 'ai-review', type: 'ai-task', label: 'AI 评审', input: { prompt: '请评审当前变更' } },
      { id: 'confirm', type: 'approval', label: '人工确认', input: { message: '确认采纳建议？' }, dependsOn: ['ai-review'] },
    ],
  },
  {
    formatVersion: 2,
    id: 'user-deploy',
    label: '自定义发布',
    description: '用户保存的全局模板（origin=user 演示）',
    origin: 'user',
    vars: {},
    nodes: [
      { id: 'deploy', type: 'process', label: '发布', input: { command: 'echo', args: ['deploy'] } },
    ],
  },
]

export function listGlobalMock(): { flows: GlobalFlowDefinition[] } {
  return { flows: MOCK_GLOBAL_FLOWS.map((f) => ({ ...f, nodes: f.nodes.map((n) => ({ ...n })) })) }
}

/** flow/importFromGlobal mock：复制入项目库（剥离 origin）；同 id 冲突 -32602 指认 newId */
export function importFromGlobalMock(params: any): { flowId: string } | { error: { code: number; message: string } } {
  const src = MOCK_GLOBAL_FLOWS.find((f) => f.id === params?.flowId)
  if (!src) return { error: { code: -32080, message: `全局流程库不存在: ${params?.flowId}` } }
  const newId = params?.newId || src.id
  if (mockFlows.has(newId)) {
    return { error: { code: -32602, message: `项目内已存在流程 ${newId}（可传 newId 改名引入）` } }
  }
  const { origin: _origin, ...def } = src
  const imported: FlowDefinition = {
    ...def,
    id: newId,
    label: params?.newLabel || src.label,
  }
  mockFlows.set(newId, imported)
  for (const cb of flowsChangedCallbacks) cb({ flows: [...mockFlows.values()] })
  return { flowId: newId }
}

/** 测试辅助：重置内部状态（vitest 每用例隔离用） */
export function resetFlowMockForTest(): void {
  for (const run of mockRuns.values()) {
    for (const t of run.timers) clearTimeout(t)
  }
  mockRuns.clear()
  mockFlows.clear()
  mockVersions.clear()
  for (const f of [...MOCK_FLOW_SEED, ...MOCK_FLOW_SEED_AI, ...MOCK_FLOW_SEED_APPROVAL, ...MOCK_FLOW_SEED_COND, ...MOCK_FLOW_SEED_INPUT, ...MOCK_FLOW_SEED_BRANCH, ...MOCK_FLOW_SEED_AI_DESIGNED, ...MOCK_FLOW_SEED_NARROW, ...MOCK_FLOW_SEED_OFFLINE, ...MOCK_FLOW_SEED_SUBFLOW]) mockFlows.set(f.id, f)
}
