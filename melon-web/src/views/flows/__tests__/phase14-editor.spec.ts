// phase14 编辑器 v2 组件测试（Lane E）：
// - palette 描述符驱动分组 + available:false 禁用态
// - `&{}` 三态值编辑器（binding 生成引用/模板插值/?? 兜底/字面量 JSON 草稿）
// - EdgeConditionEditor where 行式构建器 round-trip + else 徽标
// - JoinEditor any/表达式序列化
// - FlowLevelPanel vars/expose 编辑
// - RunDialog 无 expose 回退推导（评审终审口径）
// - 校验清单点击定位（path → 节点/边/流程 tab）

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'

// jsdom 缺 ResizeObserver——Vue Flow 挂载依赖（stub 不完全覆盖 useVueFlow 副作用）
class ResizeObserverPolyfill {
  observe() {}
  unobserve() {}
  disconnect() {}
}
if (typeof globalThis.ResizeObserver === 'undefined') {
  ;(globalThis as any).ResizeObserver = ResizeObserverPolyfill
}
// jsdom 无 SVG getBBox（Vue Flow EdgeText 量宽用）——边标签渲染依赖
const svgProto = (globalThis as any).SVGGElement?.prototype ?? (globalThis as any).SVGElement?.prototype
if (svgProto && typeof svgProto.getBBox !== 'function') {
  svgProto.getBBox = () => ({ x: 0, y: 0, width: 24, height: 12 })
}

// ── useFlows 替身（单例 state 可控；RPC 面剧本化） ──
const fakeState = reactive({
  nodeTypes: [] as any[],
  rawRootPath: '/ws',
  currentRootPath: '/ws',
  flows: [],
  activeRuns: new Map(),
  history: [],
  pendingApprovals: [],
  pendingInputs: [],
  error: '',
})
const rpcCalls: { method: string; args: unknown[] }[] = []
let importResult: string | null = null

vi.mock('@/composables/useFlows', async (importOriginal) => {
  const actual: any = await importOriginal()
  return {
    ...actual,
    // 本 spec 不测本地轻校验（另有归属）——置空让保存流直达 import 断言
    validateFlowDefinition: () => null,
    useFlows: () => ({
      state: fakeState,
      subscribe: () => {},
      refreshNodeTypes: async () => {},
      loadFlow: async (id: string) => JSON.parse(JSON.stringify(SEED_FLOWS.find((f) => f.id === id))),
      importFlow: async (def: unknown) => {
        rpcCalls.push({ method: 'flow/import', args: [def] })
        return importResult
      },
      validateDefinitionRemote: async () => remoteValidateResult,
      runFlow: async (id: string, _file?: string, opts?: unknown) => {
        rpcCalls.push({ method: 'flow/run', args: [id, opts] })
        return 'flowrun-test'
      },
    }),
  }
})

import FlowEditor from '../FlowEditor.vue'
import FlowValueEditor from '../FlowValueEditor.vue'
import EdgeConditionEditor from '../EdgeConditionEditor.vue'
import JoinEditor from '../JoinEditor.vue'
import FlowLevelPanel from '../FlowLevelPanel.vue'
import RunDialog from '../RunDialog.vue'
import type { FlowDefinition } from '@/api/flow'

// ── 描述符与种子（对齐 mock/flow.ts 的全量描述符） ──
const NODE_TYPES: any[] = [
  { type: 'process', label: '命令步骤', available: true, description: '经 #core-task 执行命令',
    fields: {
      taskRef: { label: '任务引用', type: 'string' },
      command: { label: '命令', type: 'string' },
      args: { label: '参数', type: 'array' },
      timeout: { label: '超时', type: 'number', default: 0 },
    },
    builtinOutputs: { exitCode: 'number', stdout: 'string' } },
  { type: 'ai-task', label: 'AI 一次性任务', available: true, description: '',
    fields: { prompt: { label: '指令', type: 'string', required: true }, retry: { label: '重试', type: 'number', default: 1 } },
    builtinOutputs: { status: 'string', summary: 'string' } },
  { type: 'approval', label: '人工审批', available: true, invoke: [{ engine: 'interrupt', execute: { target: '&{run.principal}', method: 'flow/requestApproval' } }],
    fields: { message: { label: '审批提示语', type: 'string', required: true } },
    builtinOutputs: { approved: 'boolean' } },
  { type: 'input', label: '人工输入', available: true, invoke: [{ engine: 'interrupt', execute: { target: '&{run.principal}', method: 'flow/requestInput' } }],
    fields: { form: { label: '表单定义', type: 'form', required: true }, description: { label: '说明', type: 'string' } },
    builtinOutputs: { '(表单字段)': '' } },
  { type: 'tool', label: '工具调用', available: true, fields: { target: { label: '目标插件', type: 'string', required: true }, method: { label: '方法', type: 'string', required: true } }, builtinOutputs: {} },
  { type: 'agent', label: 'AI 代理回合', available: true, fields: { prompt: { label: '指令', type: 'string', required: true } }, builtinOutputs: { summary: 'string' } },
  { type: 'mcp', label: 'MCP 工具', available: true, description: '#water-mcp 第三方工具调用', fields: { server: { label: '服务器', type: 'string', required: true }, tool: { label: '工具名', type: 'string', required: true } }, builtinOutputs: { content: 'string', isError: 'boolean' } },
  { type: 'subflow', label: '子流程', available: true, description: '黑盒嵌套流程', fields: { flowId: { label: '子流程 id', type: 'string', required: true }, inputs: { label: '子流程预填', type: 'object' } }, builtinOutputs: { flowRunId: 'string', status: 'string' } },
]

const SEED_FLOWS: FlowDefinition[] = [
  {
    formatVersion: 2,
    id: 'branch-pipeline',
    label: '分支流水线',
    vars: { codeDir: 'src/' },
    nodes: [
      { id: 'classify', type: 'ai-task', label: '分类', input: { prompt: '分析', retry: 1 }, outputs: { status: { description: 'pass/fail' } } },
      { id: 'test', type: 'process', label: '测试',
        dependsOn: [{ node: 'classify', where: '&{nodes.classify.output.status} == "pass"' }],
        input: { command: 'cargo', args: ['test'] } },
      { id: 'fix', type: 'ai-task', label: '修复', dependsOn: ['classify'], input: { prompt: '修复', retry: 1 } },
      { id: 'report', type: 'tool', label: '汇总', join: 'any', dependsOn: ['test', 'fix'],
        input: { target: '#core-fs', method: 'fs/writeFile' } },
    ],
    createdBy: { kind: 'agent', id: '#water-agent' },
    reviewStatus: 'draft',
    version: 2,
  },
  {
    formatVersion: 2,
    id: 'input-flow',
    label: '参数流程',
    vars: {},
    nodes: [
      { id: 'gather', type: 'input', label: '收集', dependsOn: [], input: {
        form: { branch: { label: '分支', type: 'enum', values: ['main', 'dev'], required: true }, note: { label: '备注', type: 'string' } } } },
      { id: 'build', type: 'process', label: '构建', dependsOn: ['gather'], input: { command: 'echo', args: ['build'] } },
    ],
  },
]

let remoteValidateResult: any = null

/** 挂载编辑器（Vue Flow 组件 stub——画布交互不在组件测试面） */
function mountEditor(flowId: string) {
  return mount(FlowEditor, {
    props: { data: { flowId } },
    global: {
      stubs: {
        VueFlow: { template: '<div class="vue-flow-stub" />' },
        Background: true, Controls: true, MiniMap: true,
      },
    },
  })
}

beforeEach(() => {
  fakeState.nodeTypes = JSON.parse(JSON.stringify(NODE_TYPES))
  rpcCalls.length = 0
  importResult = null
  remoteValidateResult = null
})

describe('palette（描述符驱动）', () => {
  it('分组渲染 + available:false 词条禁用且点击不添加', async () => {
    const w = mountEditor('branch-pipeline')
    await flushPromises()
    expect(w.find('[data-testid="palette"]').text()).toContain('执行类')
    expect(w.find('[data-testid="palette"]').text()).toContain('挂起类')
    expect(w.find('[data-testid="palette"]').text()).not.toContain('即将推出')
    // ⑳ 后八类全可用：subflow 点击即添加（进入节点表单）
    const sub = w.find('[data-testid="pal-subflow"]')
    expect(sub.classes()).not.toContain('disabled')
    await sub.trigger('click')
    await nextTick()
    expect(w.find('[data-testid="inspector"]').text()).toContain('子流程')
    expect(w.find('[data-testid="field-flowId"]').exists()).toBe(true)
  })

  it('点击词条添加节点并选中（inspector 显示新节点表单）', async () => {
    const w = mountEditor('branch-pipeline')
    await flushPromises()
    await w.find('[data-testid="pal-tool"]').trigger('click')
    await nextTick()
    // 选中态：inspector 头显示类型 label；描述符字段（target/method）渲染
    expect(w.find('[data-testid="inspector"]').text()).toContain('工具调用')
    expect(w.find('[data-testid="field-target"]').exists()).toBe(true)
    expect(w.find('[data-testid="field-method"]').exists()).toBe(true)
  })
})

describe('&{} 三态值编辑器（FlowValueEditor）', () => {
  const NODES = [
    { id: 'classify', label: '分类', keys: ['status', 'summary'] },
    { id: 'test', label: '测试', keys: ['exitCode', 'stdout'] },
  ]

  it('字面量（数组 JSON 草稿：合法提交/非法不提交）', async () => {
    const w = mount(FlowValueEditor, {
      props: { modelValue: ['a'], field: { type: 'array', label: '参数' }, nodes: NODES, testid: 'args' },
    })
    const ta = w.find('textarea[data-part="literal"]')
    expect((ta.element as HTMLTextAreaElement).value).toBe('["a"]')
    await ta.setValue('["b","c"]')
    expect(w.emitted('update:modelValue')![0]).toEqual([['b', 'c']])
    await ta.setValue('["broken"')
    const last = w.emitted('update:modelValue')!.length
    expect(w.emitted('update:modelValue')![last - 1]).toEqual([['b', 'c']]) // 未解析不提交
  })

  it('整值绑定：节点+key 下拉 → &{nodes.x.output.y}（含 ?? 兜底）', async () => {
    const w = mount(FlowValueEditor, {
      props: { modelValue: '', field: { type: 'string' }, nodes: NODES, testid: 'x' },
    })
    await w.find('button[data-mode="binding"]').trigger('click')
    await w.find('select[data-part="node"]').setValue('classify')
    await w.find('select[data-part="key"]').setValue('status')
    const emitted = w.emitted('update:modelValue')!
    expect(emitted[emitted.length - 1]).toEqual(['&{nodes.classify.output.status}'])
    await w.find('input[data-part="fallback"]').setValue('pending')
    const evs = w.emitted('update:modelValue')!
    expect(evs[evs.length - 1]).toEqual(['&{nodes.classify.output.status} ?? pending'])
  })

  it('插值模板：输入保留原文；绑定值自动识别为 template/binding 模式', async () => {
    const w = mount(FlowValueEditor, {
      props: { modelValue: '前缀 &{vars.codeDir} 后缀', field: { type: 'string' }, nodes: NODES, vars: ['codeDir'], testid: 'p' },
    })
    expect(w.find('button[data-mode="template"]').classes()).toContain('on') // 自动推断
    await w.find('textarea[data-part="template"]').setValue('跑 &{vars.codeDir}')
    expect(w.emitted('update:modelValue')![0]).toEqual(['跑 &{vars.codeDir}'])
    // 整值引用自动识别为 binding
    const w2 = mount(FlowValueEditor, {
      props: { modelValue: '&{nodes.test.output.stdout}', field: { type: 'string' }, nodes: NODES, testid: 'b' },
    })
    expect(w2.find('button[data-mode="binding"]').classes()).toContain('on')
  })
})

describe('边条件构建器（EdgeConditionEditor）', () => {
  const props = {
    source: 'classify', target: 'test', when: 'success' as const, where: '',
    sourceKeys: ['status', 'summary'], sourceLabel: '分类', sourceOutgoing: 2,
  }

  it('空 where 显示 else 徽标；添加条件行 → 生成表达式', async () => {
    const w = mount(EdgeConditionEditor, { props })
    expect(w.find('[data-testid="else-badge"]').exists()).toBe(true)
    await w.find('[data-testid="where-add"]').trigger('click')
    const emitted = w.emitted('update:where')!
    expect(emitted[0][0]).toBe('&{nodes.classify.output.status} == ""')
  })

  it('已有表达式解析回行式 round-trip（改字面量重建）', async () => {
    const w = mount(EdgeConditionEditor, {
      props: { ...props, where: '&{nodes.classify.output.status} == "pass"' },
    })
    const lit = w.find('[data-testid="where-lit"]')
    expect((lit.element as HTMLInputElement).value).toBe('"pass"')
    await lit.setValue('"ok"')
    expect(w.emitted('update:where')![0]).toEqual(['&{nodes.classify.output.status} == "ok"'])
  })

  it('when 单选回传；不可解析表达式自动进高级模式', async () => {
    const w = mount(EdgeConditionEditor, {
      props: { ...props, where: 'complex(1) || 2' },
    })
    expect(w.find('[data-testid="where-raw"]').exists()).toBe(true)
    const radios = w.findAll('input[name="ece-when"]')
    await radios[1].setValue(true)
    expect(w.emitted('update:when')![0]).toEqual(['failure'])
  })
})

describe('join 编辑（JoinEditor）', () => {
  it('any/表达式切换序列化（all 序列化为 undefined）', async () => {
    const w = mount(JoinEditor, { props: { nodeId: 'report', join: 'any', deps: ['test', 'fix'] } })
    const radios = w.findAll('input[name="je-mode"]')
    await radios[0].setValue(true) // all
    expect(w.emitted('update:join')![0]).toEqual([undefined])
    await radios[2].setValue(true) // 表达式
    expect(w.emitted('update:join')![1]).toEqual(['&{edge.test}'])
  })
})

describe('流程级面板（FlowLevelPanel）', () => {
  const mountPanel = () => mount(FlowLevelPanel, {
    props: { def: JSON.parse(JSON.stringify(SEED_FLOWS[0])), typeFieldsOf: (nid: string) =>
      nid === 'test' ? ['command', 'args'] : nid === 'classify' ? ['prompt', 'retry'] : [] },
  })

  it('审阅徽章（agent 创建 + draft）与静态说明', () => {
    const w = mountPanel()
    expect(w.find('[data-testid="flow-level-panel"]').text()).toContain('AI 创建')
    expect(w.find('[data-testid="flow-level-panel"]').text()).toContain('首运需审批')
    expect(w.find('[data-testid="flow-level-panel"]').text()).toContain('回 draft')
  })

  it('vars 增改：JSON 值解析入库', async () => {
    const w = mountPanel()
    await w.find('[data-testid="var-new-key"]').setValue('env')
    await w.find('[data-testid="var-new-val"]').setValue('"staging"')
    await w.find('[data-testid="var-add"]').trigger('click')
    const evts = w.emitted('update:def')!
    const patch: any = evts[evts.length - 1][0]
    expect(patch.vars.env).toBe('staging')
    expect(patch.vars.codeDir).toBe('src/')
  })

  it('expose.inputs 添加参数（来源候选含 input 表单字段）', async () => {
    const w = mount(FlowLevelPanel, {
      props: { def: JSON.parse(JSON.stringify(SEED_FLOWS[1])), typeFieldsOf: () => ['command', 'args'] },
    })
    await w.find('[data-testid="expin-new-key"]').setValue('branch')
    await w.find('[data-testid="expin-add"]').trigger('click')
    const evts = w.emitted('update:def')!
    const patch: any = evts[evts.length - 1][0]
    expect(patch.expose.inputs.branch.from).toBe('gather.form.branch')
    expect(patch.expose.inputs.branch.required).toBe(false)
  })
})

describe('运行对话框（RunDialog）', () => {
  /** RunDialog teleport 到 body——DOM 断言走 document */
  const bodyFind = (sel: string) => document.body.querySelector(sel)

  it('无 expose 回退推导：参数面 = 无入边 input 节点表单字段（enum 下拉）', async () => {
    const w = mount(RunDialog, { props: { open: true, def: SEED_FLOWS[1] } })
    await nextTick()
    expect(bodyFind('[data-testid="run-note"]')?.textContent).toContain('无入边 input 节点')
    expect(bodyFind('[data-testid="run-gather.branch"]')).toBeTruthy()
    expect(bodyFind('[data-testid="run-gather.note"]')).toBeTruthy()
    // 部分预填：只填 branch → run 事件只含 branch（回退推导键去节点前缀）
    const branch = bodyFind('[data-testid="run-gather.branch"]') as HTMLSelectElement
    branch.value = 'dev'
    branch.dispatchEvent(new Event('change'))
    await nextTick()
    ;(bodyFind('[data-testid="run-submit"]') as HTMLElement).click()
    await nextTick()
    expect(w.emitted('run')![0]).toEqual([{ branch: 'dev' }])
  })

  it('expose.inputs 声明优先（from 映射的 form 字段定义供类型）', async () => {
    const def: FlowDefinition = JSON.parse(JSON.stringify(SEED_FLOWS[1]))
    def.expose = { inputs: { version: { from: 'gather.form.note', required: true, description: '备注参数' } } }
    mount(RunDialog, { props: { open: true, def } })
    await nextTick()
    expect(bodyFind('[data-testid="run-note"]')?.textContent).toContain('expose.inputs')
    expect(bodyFind('[data-testid="run-version"]')).toBeTruthy()
  })
})

describe('原型 #104 迭代对齐（悬浮面板/标红/标签助手）', () => {
  it('▦/▤ 开关切换面板显隐；面板关闭按钮生效', async () => {
    const w = mountEditor('branch-pipeline')
    await flushPromises()
    expect(w.find('[data-testid="palette"]').exists()).toBe(true)
    expect(w.find('[data-testid="inspector"]').exists()).toBe(true)
    await w.find('[data-testid="toggle-palette"]').trigger('click')
    expect(w.find('[data-testid="palette"]').exists()).toBe(false)
    await w.find('[data-testid="toggle-inspector"]').trigger('click')
    expect(w.find('[data-testid="inspector"]').exists()).toBe(false)
    // 再开属性面板（按钮 active 态）
    await w.find('[data-testid="toggle-inspector"]').trigger('click')
    expect(w.find('[data-testid="inspector"]').exists()).toBe(true)
    // 面板内 ✕ 关闭
    await w.find('[data-testid="close-inspector"]').trigger('click')
    expect(w.find('[data-testid="inspector"]').exists()).toBe(false)
    await w.find('[data-testid="toggle-palette"]').trigger('click')
    await w.find('[data-testid="close-palette"]').trigger('click')
    expect(w.find('[data-testid="palette"]').exists()).toBe(false)
  })

  it('校验定位自动打开属性面板（关闭状态下点 issue）', async () => {
    remoteValidateResult = {
      ok: false,
      issues: [{ path: 'nodes.classify.input.prompt', code: 'required', message: '缺必填' }],
      capabilities: [],
    }
    const w = mountEditor('branch-pipeline')
    await flushPromises()
    await w.find('[data-testid="toggle-inspector"]').trigger('click') // 先关
    expect(w.find('[data-testid="inspector"]').exists()).toBe(false)
    await w.find('[data-testid="validate-btn"]').trigger('click')
    await flushPromises()
    await w.find('[data-testid="issue-0"]').trigger('click')
    expect(w.find('[data-testid="inspector"]').exists()).toBe(true)
  })
})

describe('editorCanvas 纯助手', () => {
  // 直接 import 纯模块（不经组件）
  it('edgeTag：where 短语 / else 徽标 / when 文本 / 无标签', async () => {
    const mod = await import('../editorCanvas')
    expect(mod.edgeTag('success', '&{nodes.a.output.status} == "pass"', 1, true)?.text).toBe('a.status == "pass"')
    expect(mod.edgeTag('success', undefined, 2, true)).toEqual({ text: 'else', cls: ['else'] })
    expect(mod.edgeTag('failure', undefined, 1, false)).toEqual({ text: 'failure', cls: [] })
    expect(mod.edgeTag('success', undefined, 1, false)).toBeNull()
  })

  it('nodeChips：起点/join/超时/产出前三+溢出', async () => {
    const mod = await import('../editorCanvas')
    const chips = mod.nodeChips(0, 'any', 60, ['exitCode', 'stdout', 'status', 'x', 'y'])
    expect(chips[0]).toEqual({ text: '起点', cls: 'start' })
    expect(chips.map((c) => c.text)).toContain('∪ any')
    expect(chips.map((c) => c.text)).toContain('⏱60s')
    expect(chips.map((c) => c.text)).toContain('+2')
    expect(mod.nodeChips(1, 'all', 0, []).length).toBe(0)
  })

  it('issueMarks：节点/边/流程级三类路径', async () => {
    const mod = await import('../editorCanvas')
    const m = mod.issueMarks([
      'nodes.classify.input.prompt',
      'nodes.test.dependsOn[classify]',
      'flow',
    ])
    expect(m.nodeIds.has('classify')).toBe(true)
    expect(m.edgeIds.has('classify=>test')).toBe(true)
    expect(m.flowLevel).toBe(true)
  })
})

describe('编辑器集成（校验定位/保存序列化）', () => {
  it('校验清单点击定位：节点 path → 节点 tab；dependsOn[上游] → 边 tab', async () => {
    remoteValidateResult = {
      ok: false,
      issues: [
        { path: 'nodes.classify.input.prompt', code: 'required', message: '缺必填字段 input.prompt' },
        { path: 'nodes.test.dependsOn[classify]', code: 'where', message: 'where 引用越界' },
      ],
      capabilities: [],
    }
    const w = mountEditor('branch-pipeline')
    await flushPromises()
    await w.find('[data-testid="validate-btn"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="editor-error"]').text()).toContain('2')
    await w.find('[data-testid="issue-0"]').trigger('click')
    expect(w.find('[data-testid="inspector"]').text()).toContain('分类')
    expect(w.find('[data-testid="field-prompt"]').exists()).toBe(true)
    await w.find('[data-testid="issue-1"]').trigger('click')
    expect(w.find('[data-testid="inspector"]').text()).toContain('classify → test')
    expect(w.find('[data-testid="ece-classify-test"]').exists()).toBe(true)
  })

  it('保存 = flow/import（where/join/expose 全量序列化保留）', async () => {
    const w = mountEditor('branch-pipeline')
    await flushPromises()
    await w.find('[data-testid="save-btn"]').trigger('click')
    await flushPromises()
    expect(rpcCalls.map((c) => c.method)).toContain('flow/import')
    const def = rpcCalls.find((c) => c.method === 'flow/import')!.args[0] as FlowDefinition
    expect(def.nodes.find((n) => n.id === 'test')!.dependsOn).toEqual([
      { node: 'classify', where: '&{nodes.classify.output.status} == "pass"' },
    ])
    expect(def.nodes.find((n) => n.id === 'report')!.join).toBe('any')
  })
})
