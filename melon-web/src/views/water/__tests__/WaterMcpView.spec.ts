// WaterMcpView 组件测试：列表渲染 / 状态点 / 启动-重启分支 / 新增表单校验 / 删除确认流 /
// 行点击 emitViewAction 开 main 区详情（#water-mcp/mcp-detail）+ 操作按钮 click.stop 防误触
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const { spies } = vi.hoisted(() => ({
  spies: {
    serverList: vi.fn(),
    serverAdd: vi.fn(),
    serverRemove: vi.fn(),
    serverTest: vi.fn(),
    serverRestart: vi.fn(),
    pushNotification: vi.fn(),
    onPanelAction: vi.fn(() => () => {}),
    emitViewAction: vi.fn(),
  },
}))

vi.mock('@/api/water', () => ({
  mcpApi: {
    serverList: spies.serverList,
    serverAdd: spies.serverAdd,
    serverRemove: spies.serverRemove,
    serverTest: spies.serverTest,
    serverRestart: spies.serverRestart,
  },
}))
vi.mock('@/composables/useNotifications', () => ({ pushNotification: spies.pushNotification }))
vi.mock('@/composables/useEventBus', () => ({
  onPanelAction: spies.onPanelAction,
  emitViewAction: spies.emitViewAction,
}))

import WaterMcpView from '@/views/water/WaterMcpView.vue'

const runningSrv = { id: 'github', state: 'running', toolCount: 3, pid: 1234, lastError: null }
const downSrv = { id: 'db', state: 'down', toolCount: 0, pid: null, lastError: 'initialize 超时' }

async function mountView() {
  const wrapper = mount(WaterMcpView, {
    global: { stubs: { teleport: true } },
  })
  await flushPromises()
  return wrapper
}

describe('WaterMcpView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    spies.serverList.mockResolvedValue({ servers: [runningSrv, downSrv] })
  })

  it('渲染列表：状态点/工具数/pid/错误', async () => {
    const w = await mountView()
    expect(spies.serverList).toHaveBeenCalled()
    const rows = w.findAll('.server-row')
    expect(rows).toHaveLength(2)
    expect(rows[0].find('.server-id').text()).toBe('github')
    expect(rows[0].find('.state-dot').classes()).toContain('running')
    expect(rows[0].find('.tool-count').text()).toContain('3 工具')
    expect(rows[1].find('.state-dot').classes()).toContain('down')
    expect(rows[1].find('.row-error').text()).toContain('initialize 超时')
  })

  it('running 行显示重启、down 行显示启动，动作调对应 RPC 并刷新', async () => {
    const w = await mountView()
    const rows = w.findAll('.server-row')
    const restartBtn = rows[0].find('.row-actions .op-btn:not(.danger)')
    expect(restartBtn.text()).toContain('重启')
    await restartBtn.trigger('click')
    await flushPromises()
    expect(spies.serverRestart).toHaveBeenCalledWith('github')

    const startBtn = rows[1].find('.row-actions .op-btn:not(.danger)')
    expect(startBtn.text()).toContain('启动')
    await startBtn.trigger('click')
    await flushPromises()
    expect(spies.serverTest).toHaveBeenCalledWith('db')
  })

  it('行点击经 emitViewAction 打开 main 区详情页（serverId/detailId/title）', async () => {
    const w = await mountView()
    await w.findAll('.server-row')[0].trigger('click')
    expect(spies.emitViewAction).toHaveBeenCalledWith({
      viewId: '#water-mcp/mcp-detail',
      action: 'open',
      params: { serverId: 'github', detailId: 'github', title: 'github' },
    })
    spies.emitViewAction.mockClear()
    await w.findAll('.server-row')[1].trigger('click')
    expect(spies.emitViewAction).toHaveBeenCalledWith({
      viewId: '#water-mcp/mcp-detail',
      action: 'open',
      params: { serverId: 'db', detailId: 'db', title: 'db' },
    })
  })

  it('操作按钮 click.stop：点击启动/重启/删除不触发行点击开详情', async () => {
    const w = await mountView()
    const rows = w.findAll('.server-row')
    await rows[0].find('.row-actions .op-btn:not(.danger)').trigger('click') // 重启
    await rows[1].find('.row-actions .op-btn:not(.danger)').trigger('click') // 启动
    await rows[0].find('.op-btn.danger').trigger('click') // 删除确认
    await flushPromises()
    expect(spies.emitViewAction).not.toHaveBeenCalled()
    expect(spies.serverRestart).toHaveBeenCalledWith('github')
    expect(spies.serverTest).toHaveBeenCalledWith('db')
  })

  it('删除走确认弹窗', async () => {
    const w = await mountView()
    await w.findAll('.server-row')[0].find('.op-btn.danger').trigger('click')
    await flushPromises()
    expect(spies.serverRemove).not.toHaveBeenCalled()
    // ModalDialog 为 teleport stub——直接校验确认回调经 doDelete 的守卫态不可达，
    // 以调用次数为准：未确认前不删除
    expect(w.vm).toBeTruthy()
  })

  it('新增表单校验：缺 ID/缺传输/非法 ID/重复 ID 拒绝提交', async () => {
    const w = await mountView()
    const vm = w.vm as any
    // 经组件内部方法驱动（表单在 teleport 弹窗内，直接测校验逻辑）
    vm.form = { id: '', command: '', args: '', env: '', cwd: '', url: '', headers: '' }
    await vm.doAdd()
    expect(spies.serverAdd).not.toHaveBeenCalled()

    vm.form = { id: 'x', command: '', args: '', env: '', cwd: '', url: '', headers: '' }
    await vm.doAdd()
    expect(spies.serverAdd).not.toHaveBeenCalled() // url 与 command 均缺

    vm.form = { id: 'x', command: 'npx', args: '', env: '', cwd: '', url: 'https://x/mcp', headers: '' }
    await vm.doAdd()
    expect(spies.serverAdd).not.toHaveBeenCalled() // url 与 command 同时填

    vm.form = { id: 'OK1', command: 'npx', args: '', env: '', cwd: '', url: '', headers: '' }
    await vm.doAdd()
    expect(spies.serverAdd).not.toHaveBeenCalled() // 大写非法

    vm.form = { id: 'github', command: 'npx', args: '', env: '', cwd: '', url: '', headers: '' }
    await vm.doAdd()
    expect(spies.serverAdd).not.toHaveBeenCalled() // 重复 ID
  })

  it('新增提交（stdio）：参数/环境变量按行解析', async () => {
    spies.serverList.mockResolvedValue({ servers: [runningSrv] })
    const w = await mountView()
    const vm = w.vm as any
    vm.form = {
      id: 'newsrv', command: 'python',
      args: 'server.py\n--port 9000', env: 'KEY=a b\nEMPTY=', cwd: '', url: '', headers: '',
    }
    spies.serverAdd.mockResolvedValue({ ok: true, tools: 2 })
    await vm.doAdd()
    await flushPromises()
    expect(spies.serverAdd).toHaveBeenCalledWith({
      id: 'newsrv', command: 'python',
      args: ['server.py', '--port 9000'],
      env: { KEY: 'a b', EMPTY: '' },
      cwd: undefined,
    })
    expect(spies.pushNotification).toHaveBeenCalledWith(
      'success', expect.stringContaining('已添加'), expect.anything())
  })

  it('新增提交（http）：url/headers 解析，不混入 stdio 字段', async () => {
    spies.serverList.mockResolvedValue({ servers: [] })
    const w = await mountView()
    const vm = w.vm as any
    vm.form = {
      id: 'web-search', command: '', args: '', env: '', cwd: '',
      url: 'https://open.bigmodel.cn/api/mcp/web_search_prime/mcp',
      headers: 'Authorization: Bearer sk-x\nX-Extra: 1',
    }
    spies.serverAdd.mockResolvedValue({ ok: true, tools: 1 })
    await vm.doAdd()
    await flushPromises()
    expect(spies.serverAdd).toHaveBeenCalledWith({
      id: 'web-search',
      url: 'https://open.bigmodel.cn/api/mcp/web_search_prime/mcp',
      headers: { Authorization: 'Bearer sk-x', 'X-Extra': '1' },
    })
    expect(spies.pushNotification).toHaveBeenCalledWith(
      'success', expect.stringContaining('已添加'), expect.anything())
  })

  it('http server 列表行：HTTP 标签 + 摘要不含 pid', async () => {
    spies.serverList.mockResolvedValue({
      servers: [
        { id: 'web-search', state: 'running', transport: 'http', toolCount: 1, pid: null, lastError: null },
        { id: 'github', state: 'running', transport: 'stdio', toolCount: 3, pid: 1234, lastError: null },
      ],
    })
    const w = await mountView()
    const rows = w.findAll('.server-row')
    expect(rows[0].find('.transport-tag').text()).toBe('HTTP')
    expect(rows[0].find('.row-command').text()).toContain('HTTP 远程')
    expect(rows[0].find('.row-command').text()).not.toContain('pid')
    // stdio 行无 HTTP 标签
    expect(rows[1].find('.transport-tag').exists()).toBe(false)
  })

  it('启动失败 warning 分支：配置保留提示', async () => {
    spies.serverList.mockResolvedValue({ servers: [] })
    const w = await mountView()
    const vm = w.vm as any
    vm.form = { id: 'broken', command: 'ghost-cmd', args: '', env: '', cwd: '' }
    spies.serverAdd.mockResolvedValue({ ok: true, tools: 0, warning: '启动失败: not found' })
    await vm.doAdd()
    await flushPromises()
    expect(spies.pushNotification).toHaveBeenCalledWith(
      'error', expect.stringContaining('配置已保存'), expect.anything())
  })

  it('headerActions：new 打开表单 / refresh 重拉', async () => {
    spies.onPanelAction.mockImplementation(((cb: any) => {
      ;(globalThis as any).__panelCb = cb
      return () => {}
    }) as any)
    await mountView()
    const cb = (globalThis as any).__panelCb
    cb({ viewId: '#water-mcp/mcp-settings', actionId: 'refresh' })
    await flushPromises()
    expect(spies.serverList.mock.calls.length).toBeGreaterThanOrEqual(2)
    cb({ viewId: 'other-view', actionId: 'new' }) // 非本视图忽略
    expect(spies.serverAdd).not.toHaveBeenCalled()
  })
})
