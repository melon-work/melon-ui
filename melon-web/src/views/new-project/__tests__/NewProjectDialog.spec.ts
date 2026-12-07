// NewProjectDialog：模式切换（模板|AI 生成）、模板卡单选、校验、浏览回填、AI 可用性探测与创建编排接线
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import NewProjectDialog from '../NewProjectDialog.vue'

vi.mock('@/api/fs', () => ({
  fsApi: {
    getHomeDir: vi.fn(),
  },
}))

vi.mock('@/api/water', () => ({
  waterApi: {
    agentList: vi.fn(),
  },
}))

vi.mock('@/api/workspace', () => ({
  workspaceApi: {
    listTemplates: vi.fn(),
  },
}))

vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: vi.fn(),
  on: vi.fn(() => vi.fn()),
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: vi.fn(),
}))

// 编排层整体 mock 之外保留纯函数（joinProjectPath/LAST_LOCATION_KEY 供对话框使用）
vi.mock('@/composables/useProjectCreate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/composables/useProjectCreate')>()
  return {
    ...actual,
    createProject: vi.fn(),
  }
})

import { fsApi } from '@/api/fs'
import { waterApi } from '@/api/water'
import { workspaceApi } from '@/api/workspace'
import { emitViewAction, on } from '@/composables/useEventBus'
import { pushNotification } from '@/composables/useNotifications'
import { createProject } from '@/composables/useProjectCreate'

function mockAgents(...ids: string[]) {
  vi.mocked(waterApi.agentList).mockResolvedValue({
    agents: ids.map((id) => ({ id })) as any,
  })
}

async function mountDialog(params?: any): Promise<VueWrapper<any>> {
  const wrapper = mount(NewProjectDialog, { props: { params } })
  await flushPromises()
  return wrapper
}

/** 读输入框当前值（element 类型收窄到 HTMLInputElement） */
function inputValue(input: { element: Element }): string {
  return (input.element as HTMLInputElement).value
}

/** 表单交互：名称/位置与（可选）AI 需求 */
async function fillForm(wrapper: VueWrapper<any>, opts?: { ai?: boolean }) {
  await wrapper.find('input[type="text"]').setValue('my-app')
  const inputs = wrapper.findAll('input[type="text"]')
  await inputs[1].setValue('/home/u/projects')
  if (opts?.ai) {
    await wrapper.find('.mode-btn:nth-of-type(2)').trigger('click')
    await wrapper.find('.form-textarea').setValue('用 Rust 写一个 TODO 工具')
  }
}

describe('NewProjectDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    vi.mocked(fsApi.getHomeDir).mockResolvedValue('/home/u')
    mockAgents('water-agent:orchestrator', 'water-agent:code', 'water-agent:plan')
    // 模板列表默认空（各模板用例按需覆盖）
    vi.mocked(workspaceApi.listTemplates).mockResolvedValue({ templates: [] })
  })

  it('默认模板模式（首卡空白项目）；切换到 AI 生成后出现需求描述与两个勾选项', async () => {
    const wrapper = await mountDialog()

    expect(wrapper.find('.form-textarea').exists()).toBe(false)
    const modeBtns = wrapper.findAll('.mode-btn')
    expect(modeBtns[0].text()).toBe('模板')
    expect(modeBtns[1].text()).toBe('AI 生成')
    expect(wrapper.findAll('input[type="checkbox"]').length).toBe(1) // 仅 Git

    await modeBtns[1].trigger('click')
    expect(wrapper.find('.form-textarea').exists()).toBe(true)
    expect(wrapper.findAll('input[type="checkbox"]').length).toBe(3) // Git + 先出方案 + 自动批准
  })

  it('位置默认值取 Home（无上次位置时）；有上次位置则取 localStorage', async () => {
    const wrapper = await mountDialog()
    const inputs = wrapper.findAll('input[type="text"]')
    expect(inputValue(inputs[1])).toBe('/home/u')

    localStorage.setItem('melon.newProject.lastLocation', '/last/dir')
    const wrapper2 = await mountDialog()
    expect(inputValue(wrapper2.findAll('input[type="text"]')[1])).toBe('/last/dir')
  })

  it('校验：名称为空/含分隔符、位置为空、AI 模式需求为空时创建按钮禁用', async () => {
    const wrapper = await mountDialog()
    const btn = () => wrapper.find('.dialog-btn.primary')

    // 初始：名称为空 → 禁用
    expect(btn().attributes('disabled')).toBeDefined()

    // 名称含 / → 禁用 + 就地提示
    await wrapper.find('input[type="text"]').setValue('bad/name')
    expect(btn().attributes('disabled')).toBeDefined()
    expect(wrapper.find('.field-hint').text()).toContain('项目名称不能包含')

    // 名称与位置合法 → 启用
    await wrapper.find('input[type="text"]').setValue('my-app')
    expect(btn().attributes('disabled')).toBeUndefined()

    // 位置清空 → 禁用
    await wrapper.findAll('input[type="text"]')[1].setValue('')
    expect(btn().attributes('disabled')).toBeDefined()
    await wrapper.findAll('input[type="text"]')[1].setValue('/p')

    // AI 模式需求为空 → 禁用；填上 → 启用
    await wrapper.find('.mode-btn:nth-of-type(2)').trigger('click')
    expect(btn().attributes('disabled')).toBeDefined()
    await wrapper.find('.form-textarea').setValue('需求描述')
    expect(btn().attributes('disabled')).toBeUndefined()
  })

  it('预览行拼接完整路径', async () => {
    const wrapper = await mountDialog()
    await wrapper.find('input[type="text"]').setValue('my-app')
    await flushPromises()
    expect(wrapper.find('.preview-row').text()).toContain('将创建：/home/u/my-app')
  })

  it('「浏览…」发出带 resultEvent 的 open-folder-dialog 打开动作', async () => {
    const wrapper = await mountDialog()
    await wrapper.find('.browse-btn').trigger('click')

    expect(emitViewAction).toHaveBeenCalledWith({
      viewId: 'open-folder-dialog',
      action: 'open',
      params: { mode: 'select', resultEvent: 'new-project:dir-selected' },
    })
  })

  it('收到 new-project:dir-selected 事件后回填位置', async () => {
    const wrapper = await mountDialog()

    const subscribeCall = vi.mocked(on).mock.calls.find((c) => c[0] === 'new-project:dir-selected')
    expect(subscribeCall).toBeDefined()
    const handler = subscribeCall![1] as (path: string) => void

    // 经事件总线 emit 的路径回填位置输入框
    handler('/chosen/dir')
    await flushPromises()
    expect(inputValue(wrapper.findAll('input[type="text"]')[1])).toBe('/chosen/dir')
  })

  it('agentList 失败时禁用 AI 模式并提示 water 插件未启用', async () => {
    vi.mocked(waterApi.agentList).mockRejectedValue(new Error('TargetNotFound'))
    const wrapper = await mountDialog()
    await flushPromises()

    const aiBtn = wrapper.findAll('.mode-btn')[1]
    expect(aiBtn.attributes('disabled')).toBeDefined()
    expect(wrapper.find('.ai-unavailable-hint').text()).toBe('AI 助手不可用（water 插件未启用）')
  })

  it('列表中没有 water-agent:plan 时禁用并取消勾选"先出方案"', async () => {
    mockAgents('water-agent:orchestrator', 'water-agent:code')
    const wrapper = await mountDialog()
    await flushPromises()

    await wrapper.find('.mode-btn:nth-of-type(2)').trigger('click')
    const planCheckbox = wrapper.findAll('input[type="checkbox"]')[1]
    expect(planCheckbox.attributes('disabled')).toBeDefined()
    expect((planCheckbox.element as HTMLInputElement).checked).toBe(false)
  })

  it('模板模式默认选中空白卡且 gitInit=true', async () => {
    const wrapper = await mountDialog()

    const cards = wrapper.findAll('.tpl-card')
    expect(cards.length).toBe(1) // listTemplates 返回空 → 仅空白卡
    expect(cards[0].text()).toContain('空白项目')
    expect(cards[0].text()).toContain('不使用模板，创建空目录')
    expect(cards[0].classes()).toContain('selected')
    expect((wrapper.find('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(true)
  })

  it('listTemplates 成功：渲染模板卡；选模板后创建带 templateId 且 gitInit 跟随模板', async () => {
    vi.mocked(workspaceApi.listTemplates).mockResolvedValue({
      templates: [
        { id: 'rust-bin', name: 'Rust 可执行程序', description: '最小 Rust 命令行项目', gitInit: true },
        { id: 'node-basic', name: 'Node.js 基础项目', description: '最小 Node.js 项目', gitInit: false },
      ],
    })
    vi.mocked(createProject).mockResolvedValue({ status: 'created', rootPath: '/p/my-app', existing: false })
    const wrapper = await mountDialog()

    // 空白卡 + 2 张模板卡；无降级提示
    expect(wrapper.findAll('.tpl-card').length).toBe(3)
    expect(wrapper.find('.tpl-load-hint').exists()).toBe(false)
    expect(wrapper.findAll('.tpl-card')[1].text()).toContain('Rust 可执行程序')

    // 选 node-basic（gitInit: false）→ 勾选重置为模板默认
    const cards = wrapper.findAll('.tpl-card')
    await cards[2].trigger('click')
    expect(cards[2].classes()).toContain('selected')
    expect((wrapper.find('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(false)

    // 用户手动勾回 → 切回空白卡仍重置（空白卡 = true），再切模板又跟随模板默认
    await wrapper.find('input[type="checkbox"]').setValue(true)
    await cards[0].trigger('click')
    expect((wrapper.find('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(true)
    await cards[2].trigger('click')
    expect((wrapper.find('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(false)

    await fillForm(wrapper)
    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(createProject).toHaveBeenCalledWith({
      parentDir: '/home/u/projects',
      name: 'my-app',
      gitInit: false,
      templateId: 'node-basic',
      ai: undefined,
    })
  })

  it('listTemplates 失败：降级为仅空白卡 + 提示行，创建仍可用（不带 templateId）', async () => {
    vi.mocked(workspaceApi.listTemplates).mockRejectedValue(new Error('TargetNotFound'))
    vi.mocked(createProject).mockResolvedValue({ status: 'created', rootPath: '/p/my-app', existing: false })
    const wrapper = await mountDialog()

    expect(wrapper.findAll('.tpl-card').length).toBe(1)
    expect(wrapper.find('.tpl-card').text()).toContain('空白项目')
    expect(wrapper.find('.tpl-load-hint').text()).toBe('模板列表加载失败（仅空白项目可用）')

    await fillForm(wrapper)
    expect(wrapper.find('.dialog-btn.primary').attributes('disabled')).toBeUndefined()
    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(createProject).toHaveBeenCalledWith({
      parentDir: '/home/u/projects',
      name: 'my-app',
      gitInit: true,
      ai: undefined,
    })
    expect(JSON.stringify(vi.mocked(createProject).mock.calls[0][0])).not.toContain('templateId')
    expect(emitViewAction).toHaveBeenCalledWith({ viewId: 'new-project', action: 'close' })
  })

  it('AI 模式不渲染模板区', async () => {
    vi.mocked(workspaceApi.listTemplates).mockResolvedValue({
      templates: [{ id: 'rust-bin', name: 'Rust 可执行程序', description: '最小 Rust 命令行项目' }],
    })
    const wrapper = await mountDialog()

    expect(wrapper.find('.tpl-list').exists()).toBe(true)
    await wrapper.find('.mode-btn:nth-of-type(2)').trigger('click')
    expect(wrapper.find('.tpl-list').exists()).toBe(false)
    expect(wrapper.find('.tpl-card').exists()).toBe(false)
  })

  it('空白卡创建：以正确参数调用 createProject（不带 templateId），成功后关闭', async () => {
    vi.mocked(createProject).mockResolvedValue({ status: 'created', rootPath: '/p/my-app', existing: false })
    const wrapper = await mountDialog()
    await fillForm(wrapper)

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(createProject).toHaveBeenCalledWith({
      parentDir: '/home/u/projects',
      name: 'my-app',
      gitInit: true,
      ai: undefined,
    })
    // templateId 为 undefined：JSON 序列化时字段被丢弃（空白=不传）
    expect(JSON.stringify(vi.mocked(createProject).mock.calls[0][0])).not.toContain('templateId')
    expect(emitViewAction).toHaveBeenCalledWith({ viewId: 'new-project', action: 'close' })
    expect(pushNotification).not.toHaveBeenCalled()
  })

  it('AI 模式创建：ai 选项携带描述/先出方案/自动批准', async () => {
    vi.mocked(createProject).mockResolvedValue({ status: 'created', rootPath: '/p/my-app', existing: false })
    const wrapper = await mountDialog()
    await fillForm(wrapper, { ai: true })

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(createProject).toHaveBeenCalledWith({
      parentDir: '/home/u/projects',
      name: 'my-app',
      gitInit: true,
      ai: { description: '用 Rust 写一个 TODO 工具', planFirst: true, autoApprove: true },
    })
  })

  it('cancelled 时留在对话框（不关闭）', async () => {
    vi.mocked(createProject).mockResolvedValue({ status: 'cancelled' })
    const wrapper = await mountDialog()
    await fillForm(wrapper)

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(emitViewAction).not.toHaveBeenCalledWith({ viewId: 'new-project', action: 'close' })
  })

  it('created 带 aiError 时 toast 提示后仍关闭', async () => {
    vi.mocked(createProject).mockResolvedValue({
      status: 'created', rootPath: '/p/my-app', existing: false, aiError: '连接失败',
    })
    const wrapper = await mountDialog()
    await fillForm(wrapper)

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(pushNotification).toHaveBeenCalledWith('warning', expect.stringContaining('项目已创建，但 AI 会话启动失败：连接失败'))
    expect(emitViewAction).toHaveBeenCalledWith({ viewId: 'new-project', action: 'close' })
  })

  it('createProject 抛错时在对话框内显示后端消息，不关闭', async () => {
    vi.mocked(createProject).mockRejectedValue(new Error('名称非法: con'))
    const wrapper = await mountDialog()
    await fillForm(wrapper)

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()

    expect(wrapper.find('.error-hint').text()).toContain('名称非法: con')
    expect(emitViewAction).not.toHaveBeenCalledWith({ viewId: 'new-project', action: 'close' })
  })

  it('创建中按钮禁用并显示"创建中…"', async () => {
    let resolveCreate: (v: any) => void = () => {}
    vi.mocked(createProject).mockReturnValue(new Promise((r) => { resolveCreate = r }))
    const wrapper = await mountDialog()
    await fillForm(wrapper)

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()
    expect(wrapper.find('.dialog-btn.primary').text()).toBe('创建中…')
    expect(wrapper.find('.dialog-btn.primary').attributes('disabled')).toBeDefined()

    resolveCreate({ status: 'created', rootPath: '/p/my-app', existing: false })
    await flushPromises()
    expect(wrapper.find('.dialog-btn.primary').text()).toBe('创建')
  })
})
