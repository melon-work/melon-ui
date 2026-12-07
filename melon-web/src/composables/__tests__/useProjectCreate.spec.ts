// useProjectCreate：新建项目编排（设计 §4.2）——顺序、-32013 分支、AI 编排与 composeKickoff 文案
import { describe, it, expect, vi, beforeEach } from 'vitest'

const waterMock = vi.hoisted(() => ({
  ensureSubscribed: vi.fn(),
  newSession: vi.fn(),
  openSessionTab: vi.fn(),
  send: vi.fn(),
}))

vi.mock('@/api/workspace', () => ({
  workspaceApi: {
    createProject: vi.fn(),
  },
}))

vi.mock('@/api/fs', () => ({
  fsApi: {
    getPlatform: vi.fn(),
  },
}))

vi.mock('@/composables/useWater', () => ({
  useWater: () => waterMock,
}))

vi.mock('@/composables/useWorkspaceSwitch', () => ({
  confirmWorkspaceSwitch: vi.fn(),
  switchWorkspace: vi.fn(),
}))

vi.mock('@/composables/useConfirmDialog', () => ({
  confirmDialog: vi.fn(),
}))

import { createProject, composeKickoff, joinProjectPath, LAST_LOCATION_KEY } from '@/composables/useProjectCreate'
import { workspaceApi } from '@/api/workspace'
import { fsApi } from '@/api/fs'
import { confirmWorkspaceSwitch, switchWorkspace } from '@/composables/useWorkspaceSwitch'
import { confirmDialog } from '@/composables/useConfirmDialog'

function rpcError(code: number, message: string): Error & { code: number } {
  const err: any = new Error(message)
  err.code = code
  return err
}

describe('useProjectCreate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    vi.mocked(confirmWorkspaceSwitch).mockResolvedValue(true)
    vi.mocked(switchWorkspace).mockResolvedValue(true)
    vi.mocked(confirmDialog).mockResolvedValue(true)
    vi.mocked(workspaceApi.createProject).mockResolvedValue({ rootPath: '/p/my-app' })
    vi.mocked(fsApi.getPlatform).mockResolvedValue('windows')
    waterMock.newSession.mockResolvedValue('sid-1')
  })

  it('① confirmWorkspaceSwitch 返回 false 时不调用 createProject（尚未建任何东西）', async () => {
    vi.mocked(confirmWorkspaceSwitch).mockResolvedValue(false)

    const r = await createProject({ parentDir: '/p', name: 'my-app', gitInit: true })

    expect(r).toEqual({ status: 'cancelled' })
    expect(workspaceApi.createProject).not.toHaveBeenCalled()
    expect(switchWorkspace).not.toHaveBeenCalled()
    expect(localStorage.getItem(LAST_LOCATION_KEY)).toBeNull()
  })

  it('② 空项目模式：参数正确，switchWorkspace 带 confirmed:true，不调用 water', async () => {
    const r = await createProject({ parentDir: '/p', name: 'my-app', gitInit: false })

    expect(workspaceApi.createProject).toHaveBeenCalledWith({ parentDir: '/p', name: 'my-app', gitInit: false })
    expect(switchWorkspace).toHaveBeenCalledWith('/p/my-app', { confirmed: true })
    expect(waterMock.ensureSubscribed).not.toHaveBeenCalled()
    expect(waterMock.newSession).not.toHaveBeenCalled()
    expect(r).toEqual({ status: 'created', rootPath: '/p/my-app', existing: false })
    expect(localStorage.getItem(LAST_LOCATION_KEY)).toBe('/p')
  })

  it('② templateId 透传：模板创建带字段；空白不传（undefined 字段序列化时被丢弃）', async () => {
    await createProject({ parentDir: '/p', name: 'my-app', gitInit: true, templateId: 'rust-bin' })

    expect(workspaceApi.createProject).toHaveBeenCalledWith({
      parentDir: '/p', name: 'my-app', gitInit: true, templateId: 'rust-bin',
    })

    await createProject({ parentDir: '/p', name: 'my-app2', gitInit: true })

    expect(workspaceApi.createProject).toHaveBeenLastCalledWith({ parentDir: '/p', name: 'my-app2', gitInit: true })
    // 不传 templateId 时（undefined）序列化后不含该字段——后端视角即"空白项目"
    const calls = vi.mocked(workspaceApi.createProject).mock.calls
    expect(JSON.stringify(calls[calls.length - 1][0])).not.toContain('templateId')
  })

  it('② -32013 且选"是"：切到拼接路径、existing=true；其他错误码向上抛', async () => {
    vi.mocked(workspaceApi.createProject).mockRejectedValue(rpcError(-32013, '文件或目录已存在'))
    vi.mocked(confirmDialog).mockResolvedValue(true)

    const r = await createProject({ parentDir: '/p', name: 'my-app', gitInit: true })

    expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({
      title: '目录已存在',
      confirmText: '直接打开',
    }))
    expect(switchWorkspace).toHaveBeenCalledWith('/p/my-app', { confirmed: true })
    expect(r).toEqual({ status: 'created', rootPath: '/p/my-app', existing: true })
  })

  it('② -32013 且选"否"：返回 cancelled，不切换', async () => {
    vi.mocked(workspaceApi.createProject).mockRejectedValue(rpcError(-32013, '文件或目录已存在'))
    vi.mocked(confirmDialog).mockResolvedValue(false)

    const r = await createProject({ parentDir: '/p', name: 'my-app', gitInit: true })

    expect(r).toEqual({ status: 'cancelled' })
    expect(switchWorkspace).not.toHaveBeenCalled()
  })

  it('② 非 -32013 错误向上抛出（由对话框展示）', async () => {
    vi.mocked(workspaceApi.createProject).mockRejectedValue(rpcError(-32001, '父目录不存在'))

    await expect(createProject({ parentDir: '/p', name: 'my-app', gitInit: true }))
      .rejects.toMatchObject({ code: -32001 })
    expect(switchWorkspace).not.toHaveBeenCalled()
  })

  it('③ 切换被取消（switchWorkspace false）时返回 cancelled', async () => {
    vi.mocked(switchWorkspace).mockResolvedValue(false)

    const r = await createProject({ parentDir: '/p', name: 'my-app', gitInit: true })

    expect(r).toEqual({ status: 'cancelled' })
    expect(waterMock.newSession).not.toHaveBeenCalled()
  })

  it('④ AI + 先出方案：newSession 收到 plan/editAll/title；openSessionTab 在切换之后；send 的 kickoff 点名技能与需求', async () => {
    const r = await createProject({
      parentDir: '/p',
      name: 'my-app',
      gitInit: true,
      ai: { description: '用 Rust 写一个 TODO 工具', planFirst: true, autoApprove: true },
    })

    expect(r).toEqual({ status: 'created', rootPath: '/p/my-app', existing: false, aiSessionId: 'sid-1' })
    expect(waterMock.ensureSubscribed).toHaveBeenCalled()
    expect(waterMock.newSession).toHaveBeenCalledWith({
      rootPath: '/p/my-app',
      title: '新建项目：my-app',
      agentTarget: 'water-agent:plan',
      posture: 'editAll',
    })
    // openSessionTab 必须在 switchWorkspace（③）之后
    expect(waterMock.openSessionTab.mock.invocationCallOrder[0])
      .toBeGreaterThan(vi.mocked(switchWorkspace).mock.invocationCallOrder[0])
    // send 在 openSessionTab 之后
    expect(waterMock.send.mock.invocationCallOrder[0])
      .toBeGreaterThan(waterMock.openSessionTab.mock.invocationCallOrder[0])

    const kickoff = waterMock.send.mock.calls[0][1]
    expect(kickoff).toContain('skill_use')
    expect(kickoff).toContain('project-scaffold')
    expect(kickoff).toContain('需求：用 Rust 写一个 TODO 工具')
  })

  it('④ AI 不勾自动批准时 posture 为 undefined；不选方案时 agentTarget 为 code', async () => {
    await createProject({
      parentDir: '/p', name: 'my-app', gitInit: false,
      ai: { description: 'd', planFirst: false, autoApprove: false },
    })

    expect(waterMock.newSession).toHaveBeenCalledWith({
      rootPath: '/p/my-app',
      title: '新建项目：my-app',
      agentTarget: 'water-agent:code',
      posture: undefined,
    })
  })

  it('④ AI 失败时返回 created + aiError（项目不回滚），send 不再执行', async () => {
    waterMock.newSession.mockRejectedValue(new Error('water 连接失败'))

    const r = await createProject({
      parentDir: '/p', name: 'my-app', gitInit: true,
      ai: { description: 'd', planFirst: true, autoApprove: true },
    })

    expect(r.status).toBe('created')
    if (r.status === 'created') {
      expect(r.aiError).toBe('water 连接失败')
    }
    expect(waterMock.send).not.toHaveBeenCalled()
    // 位置仍被记住（项目创建本身成功）
    expect(localStorage.getItem(LAST_LOCATION_KEY)).toBe('/p')
  })

  it('composeKickoff：新建 + Git + 平台', () => {
    expect(composeKickoff(
      { name: 'n', description: 'd', planFirst: true, gitInit: true },
      '/p/n', 'windows', false,
    )).toBe(
      '我刚创建了空项目「n」，路径 /p/n（Windows，已初始化 Git 仓库）。\n' +
      '需求：d\n' +
      '请先用 skill_use 加载 project-scaffold 技能，然后给出脚手架方案：技术选型、目录结构、关键文件清单、构建验证方式。方案确认前不要动手。',
    )
  })

  it('composeKickoff：新建 + 无 Git + 无平台（省略整个括号）', () => {
    expect(composeKickoff(
      { name: 'n', description: 'd', planFirst: false, gitInit: false },
      '/p/n', undefined, false,
    )).toBe(
      '我刚创建了空项目「n」，路径 /p/n。\n' +
      '需求：d\n' +
      '请先用 skill_use 加载 project-scaffold 技能，然后按技能流程直接搭建，完成后验证能构建。',
    )
  })

  it('composeKickoff：新建 + 无平台但保留 Git 说明', () => {
    const text = composeKickoff(
      { name: 'n', description: 'd', planFirst: false, gitInit: true },
      '/p/n', undefined, false,
    )
    expect(text).toContain('路径 /p/n（已初始化 Git 仓库）。')
  })

  it('composeKickoff：平台映射 linux/macos', () => {
    expect(composeKickoff({ name: 'n', description: 'd', planFirst: false, gitInit: false }, '/p/n', 'linux', false))
      .toContain('（Linux）')
    expect(composeKickoff({ name: 'n', description: 'd', planFirst: false, gitInit: false }, '/p/n', 'macos', false))
      .toContain('（macOS）')
  })

  it('composeKickoff：已存在目录分支（首句 + 查看目录现状并）', () => {
    expect(composeKickoff(
      { name: 'n', description: 'd', planFirst: false, gitInit: true },
      '/p/n', 'windows', true,
    )).toBe(
      '我已打开现有目录「n」，路径 /p/n（Windows）。\n' +
      '需求：d\n' +
      '请先用 skill_use 加载 project-scaffold 技能，然后查看目录现状并按技能流程直接搭建，完成后验证能构建。',
    )
    // existing + planFirst：查看目录现状并给出方案
    expect(composeKickoff(
      { name: 'n', description: 'd', planFirst: true, gitInit: true },
      '/p/n', undefined, true,
    )).toContain('然后查看目录现状并给出脚手架方案')
  })

  it('joinProjectPath：分隔符风格沿用 parentDir（含 \\ 且无 / 用 \\）', () => {
    expect(joinProjectPath('/home/u/projects', 'app')).toBe('/home/u/projects/app')
    expect(joinProjectPath('D:\\projects', 'app')).toBe('D:\\projects\\app')
    expect(joinProjectPath('/p/', 'app')).toBe('/p/app')
  })

  it('joinProjectPath：根目录与混用分隔符与后端 join_root_path 逐条一致', () => {
    // 根目录：去尾分隔符后为空 → 单分隔符贴接（不得退化成相对路径 'app'）
    expect(joinProjectPath('/', 'app')).toBe('/app')
    expect(joinProjectPath('C:\\', 'app')).toBe('C:\\app')
    expect(joinProjectPath('C:/', 'app')).toBe('C:/app')
    // 混用时选 /，且只去末尾的 /（与后端 trim_end_matches(sep) 同口径）
    expect(joinProjectPath('D:\\a/', 'app')).toBe('D:\\a/app')
  })

  it('编排先 trim 名称与位置：已存在→直接打开的拼接路径与后端查重路径一致', async () => {
    vi.mocked(workspaceApi.createProject).mockRejectedValue(rpcError(-32013, '目录已存在'))
    vi.mocked(confirmDialog).mockResolvedValue(true)

    await createProject({ parentDir: ' /p ', name: '  my-app ', gitInit: false })

    expect(confirmWorkspaceSwitch).toHaveBeenCalledWith('/p/my-app')
    expect(workspaceApi.createProject).toHaveBeenCalledWith({ parentDir: '/p', name: 'my-app', gitInit: false })
    expect(switchWorkspace).toHaveBeenCalledWith('/p/my-app', { confirmed: true })
  })
})
