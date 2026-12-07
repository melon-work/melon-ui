import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SessionMeta } from '@/api/ai'

// Mock aiApi 与通知订阅（useAi 模块级单例，ensureSubscribed 仅在首次使用时注册）
const mocks = vi.hoisted(() => ({
  aiApi: {
    listSessions: vi.fn(),
    newSession: vi.fn(),
    resumeSession: vi.fn(),
    send: vi.fn(),
    updateSettings: vi.fn(),
    approveAndRetry: vi.fn(),
    worktreeDiff: vi.fn(),
    mergeWorktree: vi.fn(),
    cancel: vi.fn(),
    closeSession: vi.fn(),
    deleteSession: vi.fn(),
    renameSession: vi.fn(),
    getMessages: vi.fn(),
  },
  emitViewAction: vi.fn(),
  // 捕获 onAiSessionClosed 注册的回调，测试可模拟后端通知
  sessionClosedHandler: undefined as undefined | ((e: { claudeSessionId: string; reason?: string }) => void),
  // 捕获 onAiMessage 注册的回调（流式消息）
  messageHandler: undefined as undefined | ((e: any) => void),
  // 捕获 onAiSessionCreated 注册的回调（"裸 RPC"路径的 tab 闭环）
  sessionCreatedHandler: undefined as undefined | ((e: { claudeSessionId: string }) => void),
  // 捕获 onAiSettings 注册的回调（会话设置权威状态）
  settingsHandler: undefined as undefined | ((e: any) => void),
  // 捕获 onAiPermissionDenied 注册的回调（权限拒绝提示）
  permDeniedHandler: undefined as undefined | ((e: any) => void),
}))

vi.mock('@/api/ai', () => ({
  aiApi: mocks.aiApi,
  onAiMessage: vi.fn((cb: any) => {
    mocks.messageHandler = cb
    return () => {}
  }),
  onAiDiff: vi.fn(() => () => {}),
  onAiCompleted: vi.fn(() => () => {}),
  onAiError: vi.fn(() => () => {}),
  onAiSessionClosed: vi.fn((cb: any) => {
    mocks.sessionClosedHandler = cb
    return () => {}
  }),
  onAiSessionCreated: vi.fn((cb: any) => {
    mocks.sessionCreatedHandler = cb
    return () => {}
  }),
  onAiSettings: vi.fn((cb: any) => {
    mocks.settingsHandler = cb
    return () => {}
  }),
  onAiPermissionDenied: vi.fn((cb: any) => {
    mocks.permDeniedHandler = cb
    return () => {}
  }),
}))

vi.mock('@/api/fs', () => ({
  fsApi: { writeFile: vi.fn() },
}))

vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: mocks.emitViewAction,
}))

import { useAi } from '@/composables/useAi'

const session: SessionMeta = {
  claudeSessionId: 'cs-1',
  title: '会话一',
  pinned: false,
  createdAt: 100,
  lastActiveAt: 200,
  active: true,
}

describe('useAi - 会话关闭/删除联动关闭 main tab', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.aiApi.listSessions.mockResolvedValue({ sessions: [session] })
    mocks.aiApi.closeSession.mockResolvedValue({ ok: true })
    mocks.aiApi.deleteSession.mockResolvedValue({ ok: true })
    const ai = useAi()
    ai.resetState()
    ai.setRootPath('/p')
  })

  it('closeSession 成功后发 view-action close（tabId 规则 ai-assistant:{claudeSessionId}）', async () => {
    await useAi().closeSession('cs-1')
    expect(mocks.aiApi.closeSession).toHaveBeenCalledWith('cs-1')
    expect(mocks.emitViewAction).toHaveBeenCalledWith({
      viewId: 'ai-assistant',
      action: 'close',
      params: { claudeSessionId: 'cs-1' },
    })
  })

  it('deleteSession 成功后同样发 view-action close', async () => {
    await useAi().deleteSession('cs-1')
    expect(mocks.emitViewAction).toHaveBeenCalledWith({
      viewId: 'ai-assistant',
      action: 'close',
      params: { claudeSessionId: 'cs-1' },
    })
  })

  it('closeSession RPC 失败时不动 tab', async () => {
    mocks.aiApi.closeSession.mockRejectedValue(new Error('boom'))
    await useAi().closeSession('cs-1')
    expect(mocks.emitViewAction).not.toHaveBeenCalled()
  })
})

describe('useAi - resetState（登出重置）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.aiApi.listSessions.mockResolvedValue({ sessions: [session] })
  })

  it('清空会话列表/rootPath/消息等模块级状态', async () => {
    const ai = useAi()
    ai.setRootPath('/p')
    await ai.refreshSessions()
    expect(ai.sessions.value).toHaveLength(1)

    ai.resetState()
    expect(ai.sessions.value).toEqual([])
    expect(ai.rootPath.value).toBe('')
    expect(ai.messagesBySession.value).toEqual({})
    expect(ai.generating.value.size).toBe(0)
    expect(ai.errorBySession.value).toEqual({})
    expect(ai.usageBySession.value).toEqual({})
    expect(ai.opError.value).toEqual({})
  })
})

describe('useAi - onSessionClosed 主动关闭 vs 非预期退出', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.aiApi.listSessions.mockResolvedValue({ sessions: [session] })
    mocks.aiApi.closeSession.mockResolvedValue({ ok: true })
    mocks.aiApi.resumeSession.mockResolvedValue({ ok: true })
    mocks.aiApi.getMessages.mockResolvedValue({ messages: [] })
    const ai = useAi()
    ai.resetState()
    ai.setRootPath('/p')
  })

  /** 触发 ensureSubscribed 捕获通知回调（openSession 顺带 resume） */
  async function captureHandler() {
    await useAi().openSession('cs-1')
    expect(mocks.sessionClosedHandler).toBeTypeOf('function')
  }

  it('主动 closeSession 后 EOF 触发的 onSessionClosed 不设错误提示', async () => {
    const ai = useAi()
    await captureHandler()
    await ai.closeSession('cs-1')

    mocks.sessionClosedHandler!({ claudeSessionId: 'cs-1', reason: 'exited' })
    expect(ai.errorBySession.value['cs-1']).toBeUndefined()
  })

  it('非预期退出（无 closeSession）的 onSessionClosed 提示"会话已关闭：exited"', async () => {
    const ai = useAi()
    await captureHandler()

    mocks.sessionClosedHandler!({ claudeSessionId: 'cs-1', reason: 'exited' })
    expect(ai.errorBySession.value['cs-1']).toBe('会话已关闭：exited')
  })

  it('openSession 重开成功清除残留的"会话已关闭"错误', async () => {
    const ai = useAi()
    await captureHandler()

    // 模拟非预期退出留下错误
    mocks.sessionClosedHandler!({ claudeSessionId: 'cs-1', reason: 'exited' })
    expect(ai.errorBySession.value['cs-1']).toBeTruthy()

    // 重新打开 -> 清除
    await ai.openSession('cs-1')
    expect(ai.errorBySession.value['cs-1']).toBeUndefined()
  })
})

describe('useAi - 模型/权限/思考强度（模块级单例）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.aiApi.listSessions.mockResolvedValue({ sessions: [session] })
    mocks.aiApi.newSession.mockResolvedValue({ claudeSessionId: 'cs-2' })
    const ai = useAi()
    ai.resetState()
    ai.setRootPath('/p')
  })

  it('不同 useAi() 实例共享同一份 model/permissionMode/effort（工具栏选择可达 newSession）', () => {
    // 回归：原实现 ref 在 useAi() 函数体内，各组件实例各自持份，
    // 工具栏（AiAssistantView）的选择到不了 ➕（AiSessionsView）的 newSession
    const toolbar = useAi()
    toolbar.model.value = 'glm-4-plus'
    toolbar.permissionMode.value = '绕过权限'
    toolbar.effort.value = 'high'

    const panel = useAi()
    expect(panel.model.value).toBe('glm-4-plus')
    expect(panel.permissionMode.value).toBe('绕过权限')
    expect(panel.effort.value).toBe('high')
  })

  it('newSession 把模型/权限映射/思考强度传给 aiApi（自由模型名 + bypassPermissions + effort）', async () => {
    const ai = useAi()
    ai.model.value = 'glm-4-plus'
    ai.permissionMode.value = '绕过权限'
    ai.effort.value = 'high'
    await ai.newSession()

    expect(mocks.aiApi.newSession).toHaveBeenCalledWith('/p', undefined, 'glm-4-plus', 'bypassPermissions', 'high', 'shared')
  })

  it('model 留空不传（undefined = CLI 默认）', async () => {
    const ai = useAi()
    // 模块级偏好跨用例存留，显式归位
    ai.model.value = '   '
    ai.permissionMode.value = '默认'
    ai.effort.value = ''
    await ai.newSession()
    expect(mocks.aiApi.newSession).toHaveBeenCalledWith('/p', undefined, undefined, 'default', undefined, 'shared')
  })
})

describe('useAi - onSettings 权威状态 / 每会话设置 / updateSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.aiApi.listSessions.mockResolvedValue({ sessions: [session] })
    mocks.aiApi.updateSettings.mockResolvedValue({ ok: true })
    const ai = useAi()
    ai.resetState()
    ai.setRootPath('/p')
    ai.ensureSubscribed()
  })

  it('onSettings 的 model 写入 modelBySession（实际模型展示）', () => {
    const ai = useAi()
    mocks.settingsHandler!({ claudeSessionId: 'cs-9', model: 'sonnet (glm-5.3-flash[1M])' })
    expect(ai.modelBySession.value['cs-9']).toBe('sonnet (glm-5.3-flash[1M])')
  })

  it('onSettings 的 permissionMode 参数翻译为展示名写入 settingsBySession', () => {
    const ai = useAi()
    mocks.settingsHandler!({ claudeSessionId: 'cs-1', permissionMode: 'acceptEdits' })
    expect(ai.settingsBySession.value['cs-1'].permissionMode).toBe('接受编辑')
  })

  it('refreshSessions 从 SessionMeta 回填每会话设置', async () => {
    mocks.aiApi.listSessions.mockResolvedValue({
      sessions: [{ ...session, model: 'opus', permissionMode: 'bypassPermissions', effort: 'high' }],
    })
    const ai = useAi()
    await ai.refreshSessions()
    expect(ai.settingsBySession.value['cs-1']).toEqual({
      model: 'opus',
      permissionMode: '绕过权限',
      effort: 'high',
    })
  })

  it('updateSessionSettings：effort 乐观更新，权限映射为 CLI 参数下发', async () => {
    const ai = useAi()
    await ai.updateSessionSettings('cs-1', { effort: 'high', permissionMode: '绕过权限' })
    expect(ai.settingsBySession.value['cs-1'].effort).toBe('high')
    expect(mocks.aiApi.updateSettings).toHaveBeenCalledWith('cs-1', {
      model: undefined,
      permissionMode: 'bypassPermissions',
      effort: 'high',
    })
  })

  it('updateSessionSettings 失败时回滚乐观 effort 并提示错误', async () => {
    mocks.aiApi.updateSettings.mockRejectedValue(new Error('boom'))
    const ai = useAi()
    // 预置当前值（回滚目标）
    ai.settingsBySession.value = { 'cs-1': { model: 'sonnet', permissionMode: '默认', effort: '' } }
    await ai.updateSessionSettings('cs-1', { effort: 'max' })
    expect(ai.settingsBySession.value['cs-1'].effort).toBe('')
    expect(ai.errorBySession.value['cs-1']).toContain('boom')
  })

  it('newSession 继承当前活跃会话的设置（无活跃会话回落全局默认）', async () => {
    mocks.aiApi.newSession.mockResolvedValue({ claudeSessionId: 'cs-3' })
    const ai = useAi()
    ai.setActiveSession('cs-1')
    ai.settingsBySession.value = {
      'cs-1': { model: 'glm-4-plus', permissionMode: '接受编辑', effort: 'xhigh' },
    }
    await ai.newSession()
    expect(mocks.aiApi.newSession).toHaveBeenCalledWith('/p', undefined, 'glm-4-plus', 'acceptEdits', 'xhigh', 'shared')
    expect(ai.settingsBySession.value['cs-3']).toEqual({
      model: 'glm-4-plus',
      permissionMode: '接受编辑',
      effort: 'xhigh',
    })
  })

  it('setIsolation 切换后 newSession 以 worktree 隔离创建（持久化 localStorage）', async () => {
    localStorage.removeItem('ai.isolation')
    mocks.aiApi.newSession.mockResolvedValue({ claudeSessionId: 'cs-4' })
    const ai = useAi()
    // 模块级默认偏好跨用例存留，显式归位
    ai.model.value = 'sonnet'
    ai.permissionMode.value = '绕过权限'
    ai.effort.value = ''
    ai.setIsolation('worktree')
    expect(ai.isolationMode.value).toBe('worktree')
    expect(localStorage.getItem('ai.isolation')).toBe('worktree')
    await ai.newSession()
    expect(mocks.aiApi.newSession).toHaveBeenCalledWith('/p', undefined, 'sonnet', 'bypassPermissions', undefined, 'worktree')
    // 还原，避免影响后续用例
    ai.setIsolation('shared')
  })

  it('mergeWorktree 冲突返回文件列表，带 theirs 重试走一键解决', async () => {
    const ai = useAi()
    // 首次：后端报 -32081 冲突（已自动复原）
    mocks.aiApi.mergeWorktree.mockRejectedValueOnce({ code: -32081, message: 'merge conflict: a.rs、b.rs' })
    const res = await ai.mergeWorktree('cs-1')
    expect(res.ok).toBe(false)
    expect(res.conflict).toBe('a.rs、b.rs')
    // 确认后带策略重试：成功
    mocks.aiApi.mergeWorktree.mockResolvedValueOnce({ ok: true, output: '' })
    const res2 = await ai.mergeWorktree('cs-1', 'theirs')
    expect(res2.ok).toBe(true)
    expect(mocks.aiApi.mergeWorktree).toHaveBeenLastCalledWith('cs-1', '/p', 'theirs')
  })

  it('onPermissionDenied：写类工具标记 isWrite，非写类建议 bypass', () => {
    const ai = useAi()
    mocks.permDeniedHandler!({ claudeSessionId: 'cs-1', toolName: 'Edit', message: 'requested permissions to write' })
    expect(ai.permissionDeniedBySession.value['cs-1']).toMatchObject({ toolName: 'Edit', isWrite: true })
    mocks.permDeniedHandler!({ claudeSessionId: 'cs-1', toolName: 'Bash', message: 'This command requires approval' })
    expect(ai.permissionDeniedBySession.value['cs-1']).toMatchObject({ toolName: 'Bash', isWrite: false })
  })

  it('approveAndRetry 成功后清除提示条', async () => {
    mocks.aiApi.approveAndRetry.mockResolvedValue({ ok: true })
    const ai = useAi()
    mocks.permDeniedHandler!({ claudeSessionId: 'cs-1', toolName: 'Edit', message: 'denied' })
    expect(ai.permissionDeniedBySession.value['cs-1']).toBeTruthy()
    await ai.approveAndRetry('cs-1', 'acceptEdits')
    expect(mocks.aiApi.approveAndRetry).toHaveBeenCalledWith('cs-1', 'acceptEdits')
    expect(ai.permissionDeniedBySession.value['cs-1']).toBeUndefined()
  })

  it('onSessionCreated 刷新列表并打开对应 tab（titleBar 裸 RPC 路径闭环）', async () => {
    await mocks.sessionCreatedHandler!({ claudeSessionId: 'cs-1' })
    expect(mocks.aiApi.listSessions).toHaveBeenCalledWith('/p')
    expect(mocks.emitViewAction).toHaveBeenCalledWith({
      viewId: 'ai-assistant',
      action: 'open',
      params: { claudeSessionId: 'cs-1', title: '会话一' },
    })
  })
})
