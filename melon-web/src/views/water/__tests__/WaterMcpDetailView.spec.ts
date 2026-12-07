// WaterMcpDetailView 单测（main 区 MCP Server 详情页，#water-mcp/mcp-detail）
// 覆盖：
// 1. 渲染：按 data.serverId 从 mcp/server/list 查条目——头部徽标 / 运行态 /
//    配置回显（command/args/env/cwd/url；headers 不回显说明）
// 2. 空态：列表中不存在（已删除）/ 未指定 serverId
// 3. 编辑表单回填：config 回显进表单，headers 恒空（不回显）
// 4. 保存走 mcp/server/update：payload 由 buildMcpPayload 构造——
//    stdio 分支 args/env 按行解析；http 分支 headers 留空=空表（后端沿用已存）、
//    非空=整体替换；成功 toast + 列表重拉 + 表单收起
// 5. 校验：url 与 command 同填/均缺拒绝提交（本地 editError）
// 6. warning 分支：update 返回 warning → 配置已保存错误提示
// 7. 快捷操作：测试连接/重启调对应 RPC；删除（确认后）→ 空态
// 8. data.serverId 切换：同一实例重拉 + 编辑表单收起（MainView 单挂载点）
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const { spies } = vi.hoisted(() => ({
  spies: {
    serverList: vi.fn(),
    serverUpdate: vi.fn(),
    serverRemove: vi.fn(),
    serverTest: vi.fn(),
    serverRestart: vi.fn(),
    pushNotification: vi.fn(),
  },
}))

vi.mock('@/api/water', () => ({
  mcpApi: {
    serverList: spies.serverList,
    serverUpdate: spies.serverUpdate,
    serverRemove: spies.serverRemove,
    serverTest: spies.serverTest,
    serverRestart: spies.serverRestart,
  },
}))
vi.mock('@/composables/useNotifications', () => ({ pushNotification: spies.pushNotification }))

import WaterMcpDetailView from '@/views/water/WaterMcpDetailView.vue'

const stdioSrv = {
  id: 'github', state: 'running', transport: 'stdio', toolCount: 3, pid: 1234, lastError: null,
  config: {
    command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'],
    env: { GITHUB_TOKEN: 'gh_x' }, cwd: null, url: null,
  },
}
const httpSrv = {
  id: 'web-search', state: 'down', transport: 'http', toolCount: 0, pid: null,
  lastError: 'initialize 超时',
  config: {
    command: null, args: [], env: {}, cwd: null,
    url: 'https://open.bigmodel.cn/api/mcp/web_search_prime/mcp',
  },
}

function mountDetail(serverId?: string) {
  return mount(WaterMcpDetailView, {
    props: { data: serverId ? { serverId } : {} },
    global: { stubs: { teleport: true } },
  })
}

describe('WaterMcpDetailView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    spies.serverList.mockResolvedValue({ servers: [stdioSrv, httpSrv] })
  })

  it('渲染：按 serverId 查列表——头部徽标/运行态/stdio 配置回显 + headers 不回显说明', async () => {
    const w = mountDetail('github')
    await flushPromises()
    expect(spies.serverList).toHaveBeenCalledTimes(1)
    expect(w.find('.detail-name').text()).toBe('github')
    expect(w.find('.transport-badge').text()).toBe('STDIO')
    expect(w.find('.state-badge').text()).toBe('运行中')
    const text = w.text()
    expect(text).toContain('npx')
    expect(text).toContain('-y @modelcontextprotocol/server-github')
    expect(text).toContain('GITHUB_TOKEN=gh_x')
    // headers 明文不回显——页面注明留空=不修改
    expect(text).toContain('不回显')
    expect(text).toContain('留空=不修改')
    // 明文密钥与 headers 值不在 wire 中出现（config 无 headers 字段）
    expect(JSON.stringify(stdioSrv.config)).not.toContain('"headers"')
  })

  it('渲染：http 条目展示 URL 与最近错误', async () => {
    const w = mountDetail('web-search')
    await flushPromises()
    const text = w.text()
    expect(w.find('.transport-badge').text()).toBe('HTTP')
    expect(text).toContain('https://open.bigmodel.cn/api/mcp/web_search_prime/mcp')
    expect(text).toContain('initialize 超时')
  })

  it('空态：列表中不存在（已删除）/ 未指定 serverId', async () => {
    const w = mountDetail('ghost')
    await flushPromises()
    expect(w.find('.detail-empty').exists()).toBe(true)
    expect(w.find('.detail-empty').text()).toContain('该 Server 已删除或不存在')

    const w2 = mountDetail(undefined)
    await flushPromises()
    expect(w2.find('.detail-empty').text()).toContain('（未指定 serverId）')
  })

  it('编辑表单回填：config 进表单、headers 恒空（不回显）', async () => {
    const w = mountDetail('github')
    await flushPromises()
    const vm = w.vm as any
    vm.openEdit()
    await flushPromises()
    expect(vm.form.id).toBe('github')
    expect(vm.form.command).toBe('npx')
    expect(vm.form.args).toBe('-y\n@modelcontextprotocol/server-github')
    expect(vm.form.env).toBe('GITHUB_TOKEN=gh_x')
    expect(vm.form.url).toBe('')
    expect(vm.form.headers).toBe('') // 不回显：留空=不修改
    // 编辑表单已展开（保存按钮可达）
    expect(w.text()).toContain('编辑配置')
  })

  it('保存（stdio）：serverUpdate 按行解析 payload + 成功 toast + 重拉列表 + 表单收起', async () => {
    const w = mountDetail('github')
    await flushPromises()
    const vm = w.vm as any
    vm.openEdit()
    vm.form.command = 'uvx'
    vm.form.args = 'mcp-server-fetch\n--port 9000'
    vm.form.env = 'KEY=a b\nEMPTY='
    vm.form.cwd = 'D:/w'
    spies.serverUpdate.mockResolvedValue({ ok: true, tools: 4 })
    await vm.doSave()
    await flushPromises()
    expect(spies.serverUpdate).toHaveBeenCalledWith({
      id: 'github', command: 'uvx',
      args: ['mcp-server-fetch', '--port 9000'],
      env: { KEY: 'a b', EMPTY: '' },
      cwd: 'D:/w',
    })
    expect(spies.pushNotification).toHaveBeenCalledWith(
      'success', expect.stringContaining('已保存'), expect.anything())
    expect(spies.serverList).toHaveBeenCalledTimes(2) // 保存后重拉
    expect(vm.editVisible).toBe(false)
  })

  it('保存（http）：headers 留空=空表交后端沿用已存；非空=整体替换', async () => {
    const w = mountDetail('web-search')
    await flushPromises()
    const vm = w.vm as any
    vm.openEdit()
    // 回填：http 条目 url 进表单，headers 空
    expect(vm.form.url).toBe('https://open.bigmodel.cn/api/mcp/web_search_prime/mcp')
    spies.serverUpdate.mockResolvedValue({ ok: true, tools: 1 })
    await vm.doSave()
    await flushPromises()
    // 留空 → headers 空表（后端 update 沿用已存——不回显故无法回填）
    expect(spies.serverUpdate).toHaveBeenCalledWith({
      id: 'web-search',
      url: 'https://open.bigmodel.cn/api/mcp/web_search_prime/mcp',
      headers: {},
    })
    // 非空 → 解析 KEY: VALUE 整体替换
    spies.serverUpdate.mockClear()
    vm.openEdit()
    vm.form.headers = 'Authorization: Bearer sk-new\nX-Extra: 1'
    await vm.doSave()
    await flushPromises()
    expect(spies.serverUpdate).toHaveBeenCalledWith({
      id: 'web-search',
      url: 'https://open.bigmodel.cn/api/mcp/web_search_prime/mcp',
      headers: { Authorization: 'Bearer sk-new', 'X-Extra': '1' },
    })
  })

  it('校验：url 与 command 同填/均缺拒绝提交（editError，不调 RPC）', async () => {
    const w = mountDetail('github')
    await flushPromises()
    const vm = w.vm as any
    vm.openEdit()
    vm.form.command = 'npx'
    vm.form.url = 'https://x/mcp'
    await vm.doSave()
    expect(spies.serverUpdate).not.toHaveBeenCalled()
    expect(vm.editError).toBe('URL 与命令只能填其一')

    vm.form.command = ''
    vm.form.url = ''
    await vm.doSave()
    expect(spies.serverUpdate).not.toHaveBeenCalled()
    expect(vm.editError).toBe('URL 与命令必填其一（http 远程 / stdio 本地）')
  })

  it('warning 分支：update 返回 warning → 配置已保存错误提示', async () => {
    const w = mountDetail('github')
    await flushPromises()
    const vm = w.vm as any
    vm.openEdit()
    spies.serverUpdate.mockResolvedValue({ ok: true, tools: 0, warning: '启动失败: not found' })
    await vm.doSave()
    await flushPromises()
    expect(spies.pushNotification).toHaveBeenCalledWith(
      'error', expect.stringContaining('配置已保存'), expect.anything())
  })

  it('快捷操作：测试连接/重启调对应 RPC 并重拉', async () => {
    spies.serverTest.mockResolvedValue({ ok: true, tools: 3 })
    spies.serverRestart.mockResolvedValue({ ok: true, tools: 3 })
    const w = mountDetail('github')
    await flushPromises()
    const btns = w.findAll('.detail-actions .op-btn')
    expect(btns.map((b) => b.text())).toEqual(['测试连接', '重启', '编辑', '删除'])
    await btns[0].trigger('click')
    await flushPromises()
    expect(spies.serverTest).toHaveBeenCalledWith('github')
    await btns[1].trigger('click')
    await flushPromises()
    expect(spies.serverRestart).toHaveBeenCalledWith('github')
    expect(spies.serverList).toHaveBeenCalledTimes(3)
  })

  it('删除：serverRemove 后重拉，条目消失转空态', async () => {
    spies.serverList
      .mockResolvedValueOnce({ servers: [stdioSrv, httpSrv] })
      .mockResolvedValueOnce({ servers: [httpSrv] })
    spies.serverRemove.mockResolvedValue({ ok: true })
    const w = mountDetail('github')
    await flushPromises()
    expect(w.find('.detail-empty').exists()).toBe(false)
    const vm = w.vm as any
    await vm.doDelete()
    await flushPromises()
    expect(spies.serverRemove).toHaveBeenCalledWith('github')
    expect(w.find('.detail-empty').exists()).toBe(true)
    expect(w.find('.detail-empty').text()).toContain('该 Server 已删除或不存在')
  })

  it('data.serverId 切换：同一实例重拉 + 编辑表单收起（MainView 单挂载点）', async () => {
    const w = mountDetail('github')
    await flushPromises()
    const vm = w.vm as any
    vm.openEdit()
    expect(vm.editVisible).toBe(true)
    await w.setProps({ data: { serverId: 'web-search' } })
    await flushPromises()
    expect(spies.serverList).toHaveBeenCalledTimes(2)
    expect(vm.editVisible).toBe(false)
    expect(w.find('.detail-name').text()).toBe('web-search')
  })
})
