// UserDetailView 单测（main 区用户详情页，user-detail）
// 覆盖：
// 1. 基础渲染：头部（username/显示名/在线徽标——在线 N 分钟或离线）
// 2. 基本信息：创建时间（toLocaleString）/ scope 全量 tag（["*"] → 单"全部权限"，否则逐个）
// 3. 已登录设备（useUserSessions 共享数据源）：挂载即拉 #core-auth useradmin/
//    sessionList {username} → 渲染 device/sessionId/登录/过期时间；空列表 → 暂无已登录设备
// 4. 吊销：useradmin/sessionRevoke {username, sessionId} → toast + 刷新列表
// 5. data.username 切换：同一实例切到另一用户（MainView 单挂载点），头部与会话源跟随
// 6. 空态：username 不在用户列表（已删除/无效）→ 提示
// 7. 操作聚合：「编辑」「重置密码」→ emit 既有 dialog 的 view-action（params 与面板一致）
// 8. 刷新按钮 → useUsers refresh + 会话重拉兜底
//
// useUsers 直接 mock；会话走真实 useUserSessions（模块级单例，beforeEach 重置缓存）
// + mock rpcClient.call（userApi 通道，UserManagementView.spec 同款）。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  pushNotification: vi.fn(),
  call: vi.fn(),
  users: null as unknown as { value: any[] },
  loading: null as unknown as { value: boolean },
}))

vi.mock('@/composables/useUsers', async () => {
  const { ref } = await import('vue')
  mocks.users = ref<any[]>([])
  mocks.loading = ref(false)
  return {
    useUsers: () => ({ users: mocks.users, loading: mocks.loading, refresh: mocks.refresh }),
  }
})

vi.mock('@/api/client', () => ({
  rpcClient: { target: 'admin', call: mocks.call },
  authState: { isAuthenticated: true, isReady: true, isConnecting: false, isConnected: true },
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: mocks.pushNotification,
}))

import UserDetailView from '../UserDetailView.vue'
import { onViewAction } from '@/composables/useEventBus'
// 真实 useUserSessions（模块级单例缓存——用例间需重置）
import { sessionsOf, sessionsLoading } from '@/composables/useUserSessions'

function makeUsers(): any[] {
  return [
    { username: 'admin', displayName: 'Administrator', createdAt: 1700000000, scope: ['*'], online: true, onlineSeconds: 120 },
    { username: 'alice', displayName: 'Alice', createdAt: 1700000001, scope: ['read', 'write'], online: false, onlineSeconds: 0 },
  ]
}

const SESSIONS = [
  { sessionId: 'a1b2c3d4e5f6', device: '本地桌面', createdAt: 1700000000, expiresAt: 1707776000 },
  { sessionId: 'b2c3d4e5f6a1', device: '浏览器', createdAt: 1700000600, expiresAt: 1707776600 },
]

/** 已挂载 wrapper 登记（afterEach 兜底卸载，防事件处理器泄漏级联误报） */
const mountedWrappers: Array<{ unmount: () => void }> = []
const viewActionSpy = vi.fn()
let unsubViewAction: (() => void) | null = null

function mountDetail(username?: string) {
  const w = mount(UserDetailView, { props: { data: username ? { username } : {} } })
  mountedWrappers.push(w)
  return w
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.users.value = makeUsers()
  mocks.loading.value = false
  mocks.call.mockResolvedValue({ sessions: [] })
  // 重置 useUserSessions 模块级缓存（跨用例共享单例）
  sessionsOf.value = {}
  sessionsLoading.value = {}
  unsubViewAction = onViewAction(viewActionSpy)
})

afterEach(() => {
  unsubViewAction?.()
  unsubViewAction = null
  mountedWrappers.splice(0).forEach((w) => w.unmount())
})

describe('UserDetailView', () => {
  it('渲染头部：username/显示名/在线徽标（在线 N 分钟）', async () => {
    const w = mountDetail('admin')
    await flushPromises()
    expect(w.find('.detail-name').text()).toBe('admin')
    expect(w.find('.detail-sub').text()).toBe('Administrator')
    expect(w.find('.online-badge.on').text()).toBe('在线 2 分钟')
  })

  it('离线用户：灰徽标"离线"，不渲染在线时长', async () => {
    const w = mountDetail('alice')
    await flushPromises()
    expect(w.find('.online-badge.off').text()).toBe('离线')
  })

  it('基本信息：创建时间 + scope 全量 tag（["*"] 单"全部权限"；多 scope 逐个）', async () => {
    const admin = mountDetail('admin')
    await flushPromises()
    expect(admin.find('.info-grid').text()).toContain(
      new Date(1700000000 * 1000).toLocaleString(),
    )
    expect(admin.findAll('.scope-tag').map((t) => t.text())).toEqual(['全部权限'])

    const alice = mountDetail('alice')
    await flushPromises()
    expect(alice.findAll('.scope-tag').map((t) => t.text())).toEqual(['read', 'write'])
  })

  it('已登录设备：挂载即拉 useradmin/sessionList {username}，渲染设备行', async () => {
    mocks.call.mockResolvedValue({ sessions: SESSIONS })
    const w = mountDetail('alice')
    await flushPromises()

    expect(mocks.call).toHaveBeenCalledWith('#core-auth', 'useradmin/sessionList', { username: 'alice' })
    const rows = w.findAll('.session-row')
    expect(rows).toHaveLength(2)
    expect(rows[0].find('.session-device').text()).toBe('本地桌面')
    expect(rows[0].find('.session-id').text()).toBe('a1b2c3d4e5f6')
    expect(rows[0].text()).toContain(`登录 ${new Date(1700000000 * 1000).toLocaleString()}`)
    expect(rows[0].text()).toContain(`过期 ${new Date(1707776000 * 1000).toLocaleString()}`)
    // 区段计数
    expect(w.find('.section-sessions .section-title').text()).toContain('已登录设备（2）')
  })

  it('空会话列表：显示"暂无已登录设备"', async () => {
    const w = mountDetail('alice')
    await flushPromises()
    expect(w.find('.session-empty').text()).toBe('暂无已登录设备')
  })

  it('吊销：调 useradmin/sessionRevoke {username, sessionId}，成功后刷新并 toast', async () => {
    mocks.call.mockImplementation(async (_target: string, method: string) => {
      if (method === 'useradmin/sessionList') return { sessions: SESSIONS }
      if (method === 'useradmin/sessionRevoke') return { revoked: true }
      return {}
    })
    const w = mountDetail('alice')
    await flushPromises()

    await w.findAll('.session-row')[0].find('button').trigger('click')
    await flushPromises()

    expect(mocks.call).toHaveBeenCalledWith('#core-auth', 'useradmin/sessionRevoke', {
      username: 'alice',
      sessionId: 'a1b2c3d4e5f6',
    })
    // 成功后刷新列表（sessionList 再次拉取）+ success toast
    expect(mocks.call.mock.calls.filter((c) => c[1] === 'useradmin/sessionList').length).toBe(2)
    expect(mocks.pushNotification).toHaveBeenCalledWith('success', expect.any(String), { source: 'user' })
  })

  it('data.username 切换：同一实例响应式更新（头部 + 会话源跟随）', async () => {
    mocks.call.mockResolvedValue({ sessions: SESSIONS })
    const w = mountDetail('admin')
    await flushPromises()
    expect(w.find('.detail-name').text()).toBe('admin')

    await w.setProps({ data: { username: 'alice' } })
    await flushPromises()

    expect(w.find('.detail-name').text()).toBe('alice')
    expect(w.find('.detail-sub').text()).toBe('Alice')
    // 新 username 的会话被拉取（admin、alice 各一次）
    expect(mocks.call).toHaveBeenCalledWith('#core-auth', 'useradmin/sessionList', { username: 'alice' })
  })

  it('空态：username 不在用户列表 → 不存在提示', async () => {
    const w = mountDetail('ghost')
    await flushPromises()
    expect(w.find('.detail-empty').exists()).toBe(true)
    expect(w.find('.detail-empty').text()).toContain('该用户不存在或已被删除')
    expect(w.find('.detail-empty').text()).toContain('ghost')
  })

  it('操作聚合：「编辑」emit edit-user-dialog open（透传 username/displayName/scope）', async () => {
    const w = mountDetail('alice')
    await flushPromises()

    await w.findAll('.detail-actions .op-btn').find((b) => b.text() === '编辑')!.trigger('click')
    expect(viewActionSpy).toHaveBeenCalledWith({
      viewId: 'edit-user-dialog',
      action: 'open',
      params: { username: 'alice', displayName: 'Alice', scope: ['read', 'write'] },
    })
  })

  it('操作聚合：「重置密码」emit reset-password-dialog open（透传 username）', async () => {
    const w = mountDetail('alice')
    await flushPromises()

    await w.findAll('.detail-actions .op-btn').find((b) => b.text() === '重置密码')!.trigger('click')
    expect(viewActionSpy).toHaveBeenCalledWith({
      viewId: 'reset-password-dialog',
      action: 'open',
      params: { username: 'alice' },
    })
  })

  it('刷新按钮 → useUsers refresh + 会话重拉兜底', async () => {
    const w = mountDetail('alice')
    await flushPromises()
    const before = mocks.call.mock.calls.filter((c) => c[1] === 'useradmin/sessionList').length

    await w.findAll('.detail-actions .op-btn').find((b) => b.text() === '刷新')!.trigger('click')
    await flushPromises()

    expect(mocks.refresh).toHaveBeenCalledTimes(1)
    expect(mocks.call.mock.calls.filter((c) => c[1] === 'useradmin/sessionList').length).toBe(before + 1)
  })
})
