// UserManagementView 单测（用户管理 v2 Task 4 + 未公开的设计文档 §8 已登录设备扩展）
// 覆盖：
// 1. 渲染用户行：username / displayName / scope tag（["*"] → "全部权限"，否则逐个）/ createdAt 日期
// 2. 自我保护（D5）：rpcClient.target 命中行删除按钮 disabled + tooltip，他人行可点击
// 3. 删除他人：ModalDialog 确认框出现含基础文案，confirm 后调 deleteUser(username)
// 4. 删除确认三级文案：在线追加"不会被强制下线"、tunnel- 前缀追加"移动端"警示
// 5. headerActions（panel-action 路由，TestView 同款）：refresh 调 useUsers().refresh；
//    new emitViewAction 打开 create-user-dialog（dialog 组件后续任务落地，本任务只发事件）
// 6. 行操作：编辑 / 重置密码 emit 对应 view-action（同样只发事件）
// 7. 在线展示：online 行绿点 + "在线 N 分钟"；offline 行灰点且不渲染在线时长
// 8. 空态 / loading 态
// 9. 已登录设备（未公开的设计文档 §8 + 权限体系 PR-2 管理员通道）：点「会话」→ #core-auth
//    useradmin/sessionList {username} → 渲染设备名 + 登录/过期时间；
//    点「吊销」→ #core-auth useradmin/sessionRevoke {username, sessionId} → 刷新列表

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  createUser: vi.fn(),
  updateUser: vi.fn(),
  deleteUser: vi.fn(),
  resetPassword: vi.fn(),
  pushNotification: vi.fn(),
  // 未公开的设计文档 §8：会话系列经 userApi → rpcClient.call（真实 userApi，mock rpcClient.call）
  call: vi.fn(),
  // useUsers 的 users/loading refs：vi.mock 异步工厂内创建后回填（保持 Ref 签名与真实 composable 一致）
  users: null as unknown as { value: any[] },
  loading: null as unknown as { value: boolean },
}))

vi.mock('@/composables/useUsers', async () => {
  const { ref } = await import('vue')
  mocks.users = ref<any[]>([])
  mocks.loading = ref(false)
  return {
    useUsers: () => ({
      users: mocks.users,
      loading: mocks.loading,
      refresh: mocks.refresh,
      createUser: mocks.createUser,
      updateUser: mocks.updateUser,
      deleteUser: mocks.deleteUser,
      resetPassword: mocks.resetPassword,
    }),
  }
})

// rpcClient.target mock 为 'admin'（自我保护用例的"自己"）；call 供会话系列走真实 userApi
vi.mock('@/api/client', () => ({
  rpcClient: { target: 'admin', call: mocks.call },
  authState: { isAuthenticated: true, isReady: true, isConnecting: false, isConnected: true },
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: mocks.pushNotification,
}))

import UserManagementView from '../UserManagementView.vue'
import { onViewAction, emitPanelAction } from '@/composables/useEventBus'

/** 合成用户列表（UserRow 形状） */
function makeUsers(): any[] {
  return [
    { username: 'admin', displayName: 'Administrator', createdAt: 1700000000, scope: ['*'], online: true, onlineSeconds: 120 },
    { username: 'alice', displayName: 'Alice', createdAt: 1700000001, scope: ['read', 'write'], online: false, onlineSeconds: 0 },
  ]
}

/** 已挂载 wrapper 登记（断言失败的测试不会执行到尾部 unmount → afterEach 兜底卸载，
 *  防 panel-action 处理器泄漏到后续测试造成级联误报——TestView.spec 同款） */
const mountedWrappers: Array<{ unmount: () => void }> = []
const viewActionSpy = vi.fn()
let unsubViewAction: (() => void) | null = null

function mountView() {
  const w = mount(UserManagementView, {
    global: {
      // ModalDialog 的 Teleport 落回 wrapper 内，便于直接断言（ModalDialog.spec 同款）
      stubs: { Teleport: true },
    },
  })
  mountedWrappers.push(w)
  return w
}

/** 按 username 定位用户行 */
function rowOf(wrapper: any, username: string) {
  const row = wrapper.findAll('.user-row').find((r: any) => r.find('.user-name').text() === username)
  if (!row) throw new Error(`未找到用户行: ${username}`)
  return row
}

/** 定位行内操作按钮（编辑 / 重置密码 / 删除） */
function rowButton(row: any, label: string) {
  const btn = row.findAll('button').find((b: any) => b.text() === label)
  if (!btn) throw new Error(`未找到按钮: ${label}`)
  return btn
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.users.value = makeUsers()
  mocks.loading.value = false
  mocks.deleteUser.mockResolvedValue(undefined)
  mocks.refresh.mockResolvedValue(undefined)
  mocks.call.mockResolvedValue({ sessions: [] })
  unsubViewAction = onViewAction(viewActionSpy)
})

afterEach(() => {
  unsubViewAction?.()
  unsubViewAction = null
  mountedWrappers.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
})

describe('UserManagementView', () => {
  it('渲染用户行：username / displayName / scope tag / createdAt 日期', () => {
    const wrapper = mountView()

    const adminRow = rowOf(wrapper, 'admin')
    expect(adminRow.text()).toContain('Administrator')
    expect(adminRow.text()).toContain('全部权限')
    expect(adminRow.text()).toContain(new Date(1700000000 * 1000).toLocaleDateString())

    const aliceRow = rowOf(wrapper, 'alice')
    expect(aliceRow.text()).toContain('Alice')
    // 非 ["*"] scope：逐个 tag
    const tags = aliceRow.findAll('.scope-tag').map((t: any) => t.text())
    expect(tags).toEqual(['read', 'write'])
  })

  it('自我保护：自己那行删除按钮 disabled + tooltip，他人行可点击', () => {
    const wrapper = mountView()

    const selfBtn = rowButton(rowOf(wrapper, 'admin'), '删除')
    expect(selfBtn.attributes('disabled')).toBeDefined()
    expect(selfBtn.attributes('title')).toBe('不能删除当前登录账号')

    const otherBtn = rowButton(rowOf(wrapper, 'alice'), '删除')
    expect(otherBtn.attributes('disabled')).toBeUndefined()
  })

  it('删除他人：出现 ModalDialog 确认框（基础文案），confirm 后调 deleteUser(username)', async () => {
    const wrapper = mountView()

    await rowButton(rowOf(wrapper, 'alice'), '删除').trigger('click')
    await nextTick()

    expect(wrapper.find('.dialog-overlay').exists()).toBe(true)
    expect(wrapper.find('.dialog-title').text()).toBe('删除用户')
    expect(wrapper.find('.dialog-body').text()).toContain('确定删除用户 "alice"？该操作不可恢复。')

    await wrapper.find('.dialog-btn.primary').trigger('click')
    await nextTick()
    expect(mocks.deleteUser).toHaveBeenCalledWith('alice')
  })

  it('删除在线用户：确认文案追加"不会被强制下线"', async () => {
    mocks.users.value = [
      { username: 'bob', displayName: 'Bob', createdAt: 1700000000, scope: ['*'], online: true, onlineSeconds: 60 },
    ]
    const wrapper = mountView()

    await rowButton(rowOf(wrapper, 'bob'), '删除').trigger('click')
    await nextTick()

    const text = wrapper.find('.dialog-body').text()
    expect(text).toContain('确定删除用户 "bob"？该操作不可恢复。')
    expect(text).toContain('该用户当前在线，连接不会被强制下线，重连时失效。')
  })

  it('删除 tunnel- 前缀用户：确认文案追加"移动端"警示', async () => {
    mocks.users.value = [
      { username: 'tunnel-abc123', displayName: 'Mobile', createdAt: 1700000000, scope: ['*'], online: false, onlineSeconds: 0 },
    ]
    const wrapper = mountView()

    await rowButton(rowOf(wrapper, 'tunnel-abc123'), '删除').trigger('click')
    await nextTick()

    const text = wrapper.find('.dialog-body').text()
    expect(text).toContain('确定删除用户 "tunnel-abc123"？该操作不可恢复。')
    expect(text).toContain('疑似移动端隧道绑定账号，删除将导致对应移动端连接失效。')
  })

  it('headerActions：refresh 动作调用 useUsers().refresh', () => {
    mountView()

    emitPanelAction({ panel: 'left', viewId: 'user-management', actionId: 'refresh' })

    expect(mocks.refresh).toHaveBeenCalledTimes(1)
  })

  it('headerActions：new 动作 emitViewAction 打开 create-user-dialog', () => {
    mountView()

    emitPanelAction({ panel: 'left', viewId: 'user-management', actionId: 'new' })

    expect(viewActionSpy).toHaveBeenCalledWith({ viewId: 'create-user-dialog', action: 'open' })
  })

  it('panel-action 过滤：其他 viewId 的动作被忽略', () => {
    mountView()

    emitPanelAction({ panel: 'left', viewId: 'plugins', actionId: 'refresh' })

    expect(mocks.refresh).not.toHaveBeenCalled()
  })

  it('行"编辑"emit edit-user-dialog open（透传 username/displayName/scope）', async () => {
    const wrapper = mountView()

    await rowButton(rowOf(wrapper, 'alice'), '编辑').trigger('click')

    expect(viewActionSpy).toHaveBeenCalledWith({
      viewId: 'edit-user-dialog',
      action: 'open',
      params: { username: 'alice', displayName: 'Alice', scope: ['read', 'write'] },
    })
  })

  it('行"重置密码"emit reset-password-dialog open（透传 username）', async () => {
    const wrapper = mountView()

    await rowButton(rowOf(wrapper, 'alice'), '重置密码').trigger('click')

    expect(viewActionSpy).toHaveBeenCalledWith({
      viewId: 'reset-password-dialog',
      action: 'open',
      params: { username: 'alice' },
    })
  })

  it('行主体点击 emit user-detail open（detailId=username 参与 tab 去重）', async () => {
    const wrapper = mountView()

    await rowOf(wrapper, 'alice').find('.row-main').trigger('click')

    expect(viewActionSpy).toHaveBeenCalledWith({
      viewId: 'user-detail',
      action: 'open',
      params: { username: 'alice', detailId: 'alice', title: 'alice' },
    })
  })

  it('在线展示：online 行绿点 + "在线 N 分钟"，offline 行灰点且不渲染在线时长', () => {
    const wrapper = mountView()

    const adminRow = rowOf(wrapper, 'admin')
    expect(adminRow.find('.online-dot.on').exists()).toBe(true)
    expect(adminRow.text()).toContain('在线 2 分钟')

    const aliceRow = rowOf(wrapper, 'alice')
    expect(aliceRow.find('.online-dot.off').exists()).toBe(true)
    expect(aliceRow.find('.online-text').exists()).toBe(false)
  })

  it('空态：暂无用户', () => {
    mocks.users.value = []
    const wrapper = mountView()

    expect(wrapper.text()).toContain('暂无用户')
  })

  it('loading 态：首载加载提示', () => {
    mocks.users.value = []
    mocks.loading.value = true
    const wrapper = mountView()

    expect(wrapper.text()).toContain('加载用户列表中…')
  })
})

describe('UserManagementView 已登录设备（未公开的设计文档 §8）', () => {
  const SESSIONS = [
    { sessionId: 'a1b2c3d4e5f6', device: '本地桌面', createdAt: 1700000000, expiresAt: 1707776000 },
    { sessionId: 'b2c3d4e5f6a1', device: '浏览器', createdAt: 1700000600, expiresAt: 1707776600 },
  ]

  /** 展开指定用户的会话面板 */
  async function expandSessions(wrapper: any, username: string) {
    await rowButton(rowOf(wrapper, username), '会话').trigger('click')
    await flushPromises()
  }

  it('点「会话」：调 #core-auth useradmin/sessionList {username} 并渲染设备名 + 登录/过期时间', async () => {
    mocks.call.mockResolvedValue({ sessions: SESSIONS })
    const wrapper = mountView()

    await expandSessions(wrapper, 'alice')

    expect(mocks.call).toHaveBeenCalledWith('#core-auth', 'useradmin/sessionList', { username: 'alice' })
    const panel = rowOf(wrapper, 'alice').find('.session-panel')
    expect(panel.exists()).toBe(true)
    const rows = panel.findAll('.session-row')
    expect(rows.length).toBe(2)
    expect(rows[0].find('.session-device').text()).toBe('本地桌面')
    expect(rows[0].text()).toContain(`登录 ${new Date(1700000000 * 1000).toLocaleString()}`)
    expect(rows[0].text()).toContain(`过期 ${new Date(1707776000 * 1000).toLocaleString()}`)
  })

  it('再点一次「会话」：收起面板', async () => {
    mocks.call.mockResolvedValue({ sessions: SESSIONS })
    const wrapper = mountView()
    await expandSessions(wrapper, 'alice')
    expect(rowOf(wrapper, 'alice').find('.session-panel').exists()).toBe(true)

    await rowButton(rowOf(wrapper, 'alice'), '会话').trigger('click')
    await flushPromises()

    expect(rowOf(wrapper, 'alice').find('.session-panel').exists()).toBe(false)
  })

  it('空会话列表：显示"暂无已登录设备"', async () => {
    mocks.call.mockResolvedValue({ sessions: [] })
    const wrapper = mountView()

    await expandSessions(wrapper, 'alice')

    expect(rowOf(wrapper, 'alice').find('.session-panel').text()).toContain('暂无已登录设备')
  })

  it('点「吊销」：调 #core-auth useradmin/sessionRevoke {username, sessionId}，成功后刷新列表并 toast', async () => {
    mocks.call.mockImplementation(async (_target: string, method: string) => {
      if (method === 'useradmin/sessionList') return { sessions: SESSIONS }
      if (method === 'useradmin/sessionRevoke') return { revoked: true }
      return {}
    })
    const wrapper = mountView()
    await expandSessions(wrapper, 'alice')

    const revokeBtn = rowOf(wrapper, 'alice').findAll('.session-row')[0].findAll('button').find((b: any) => b.text() === '吊销')!
    await revokeBtn.trigger('click')
    await flushPromises()

    expect(mocks.call).toHaveBeenCalledWith('#core-auth', 'useradmin/sessionRevoke', {
      username: 'alice',
      sessionId: 'a1b2c3d4e5f6',
    })
    // 成功后刷新该行列表（sessionList 再次拉取）+ success toast
    expect(mocks.call.mock.calls.filter((c) => c[1] === 'useradmin/sessionList').length).toBe(2)
    expect(mocks.pushNotification).toHaveBeenCalledWith('success', expect.any(String), { source: 'user' })
  })

  it('吊销失败（-32112）：错误 toast（describeUserError 映射）', async () => {
    mocks.call.mockImplementation(async (_target: string, method: string) => {
      if (method === 'useradmin/sessionList') return { sessions: SESSIONS }
      const err: any = new Error('Session not found')
      err.code = -32112
      throw err
    })
    const wrapper = mountView()
    await expandSessions(wrapper, 'alice')

    const revokeBtn = rowOf(wrapper, 'alice').findAll('.session-row')[0].findAll('button').find((b: any) => b.text() === '吊销')!
    await revokeBtn.trigger('click')
    await flushPromises()

    expect(mocks.pushNotification).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('会话不存在'),
      { source: 'user' },
    )
  })
})
