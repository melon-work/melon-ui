// useUsers 单测：refresh 在线 join（命中 / disconnect 态不命中 / listClients 失败降级）
// + scope 档案 join（#core-auth scope/get，权限体系 PR-2 纯身份化后 user/list 不含 scope）
// + CRUD 动作后 refresh 触发（resetPassword/changeMyPassword 不触发）+ 首个组件 onMounted 惰性加载
//
// Mock @/api/user（userApi）：list/listClients/getScope 提供合成输入，CRUD mock 断言触发链。

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'

const listMock = vi.fn()
const listClientsMock = vi.fn()
const getScopeMock = vi.fn()
const createMock = vi.fn()
const updateMock = vi.fn()
const removeMock = vi.fn()
const resetPasswordMock = vi.fn()
const updatePasswordMock = vi.fn()

vi.mock('@/api/user', () => ({
  userApi: {
    list: (...a: any[]) => listMock(...a),
    listClients: (...a: any[]) => listClientsMock(...a),
    getScope: (...a: any[]) => getScopeMock(...a),
    create: (...a: any[]) => createMock(...a),
    update: (...a: any[]) => updateMock(...a),
    remove: (...a: any[]) => removeMock(...a),
    resetPassword: (...a: any[]) => resetPasswordMock(...a),
    updatePassword: (...a: any[]) => updatePasswordMock(...a),
  },
}))

import { useUsers } from '@/composables/useUsers'

/** 合成用户库（纯身份化后 user/list 形状：{ users: [...] }，不含 scope） */
const fakeUsers = [
  { username: 'admin', displayName: 'Administrator', createdAt: 1700000000 },
  { username: 'alice', displayName: 'Alice', createdAt: 1700000001 },
]
/** scope 档案（#core-auth scope/get 返回形状） */
const fakeScopes: Record<string, string[]> = { admin: ['*'], alice: ['#core-fs'] }

describe('useUsers', () => {
  beforeEach(() => {
    listMock.mockReset().mockResolvedValue({ users: JSON.parse(JSON.stringify(fakeUsers)) })
    listClientsMock.mockReset().mockResolvedValue([])
    getScopeMock.mockReset().mockImplementation((username: string) =>
      Promise.resolve({ username, scope: fakeScopes[username] ?? [] }),
    )
    createMock.mockReset().mockResolvedValue({ username: 'bob', displayName: 'bob', createdAt: 1, scope: ['*'] })
    updateMock.mockReset().mockResolvedValue({ username: 'alice', displayName: 'Alice C.', createdAt: 1, scope: ['#core-fs'] })
    removeMock.mockReset().mockResolvedValue({ deleted: true })
    resetPasswordMock.mockReset().mockResolvedValue({ updated: true })
    updatePasswordMock.mockReset().mockResolvedValue({ updated: true })
  })

  it('refresh join 命中：connected 客户端 → online:true + onlineSeconds；scope 档案一并 join', async () => {
    const { users, refresh } = useUsers()
    listClientsMock.mockResolvedValue([
      { id: 'admin', state: 'connected', connected_at: 120, type: 'client-ws' },
    ])
    await refresh()

    expect(users.value).toHaveLength(2)
    const admin = users.value.find((u) => u.username === 'admin')!
    const alice = users.value.find((u) => u.username === 'alice')!
    expect(admin.online).toBe(true)
    expect(admin.onlineSeconds).toBe(120)
    expect(alice.online).toBe(false)
    expect(alice.onlineSeconds).toBe(0)
    // scope join（权限体系 PR-2：scope/get 按用户名）
    expect(getScopeMock).toHaveBeenCalledWith('admin')
    expect(getScopeMock).toHaveBeenCalledWith('alice')
    expect(admin.scope).toEqual(['*'])
    expect(alice.scope).toEqual(['#core-fs'])
  })

  it('listClients reject 降级：列表仍渲染且全部 online:false，refresh 不抛错', async () => {
    const { users, refresh } = useUsers()
    listClientsMock.mockRejectedValue(new Error('client/list failed'))

    await expect(refresh()).resolves.toBeUndefined()
    expect(users.value).toHaveLength(2)
    expect(users.value.every((u) => u.online === false && u.onlineSeconds === 0)).toBe(true)
  })

  it('scope/get 单用户失败降级空数组，不阻断整表', async () => {
    const { users, refresh } = useUsers()
    getScopeMock.mockImplementation((username: string) =>
      username === 'alice'
        ? Promise.reject(new Error('scope/get failed'))
        : Promise.resolve({ username, scope: fakeScopes[username] ?? [] }),
    )
    await expect(refresh()).resolves.toBeUndefined()
    const admin = users.value.find((u) => u.username === 'admin')!
    const alice = users.value.find((u) => u.username === 'alice')!
    expect(admin.scope).toEqual(['*'])
    expect(alice.scope).toEqual([])
  })

  it('updateUser 成功后自动 refresh（list 调用次数 +1）', async () => {
    const { updateUser } = useUsers()
    const before = listMock.mock.calls.length

    await updateUser({ username: 'alice', displayName: 'Alice C.' })

    expect(updateMock).toHaveBeenCalledWith({ username: 'alice', displayName: 'Alice C.' })
    expect(listMock.mock.calls.length).toBe(before + 1)
  })

  it('createUser/deleteUser 触发 refresh；resetPassword/changeMyPassword 后 list 调用次数不变', async () => {
    const { refresh, createUser, deleteUser, resetPassword, changeMyPassword } = useUsers()
    await refresh()
    const base = listMock.mock.calls.length

    await createUser({ username: 'bob', password: 'pw', displayName: 'Bob' })
    expect(createMock).toHaveBeenCalledWith({ username: 'bob', password: 'pw', displayName: 'Bob' })
    expect(listMock.mock.calls.length).toBe(base + 1)

    await deleteUser('bob')
    expect(removeMock).toHaveBeenCalledWith('bob')
    expect(listMock.mock.calls.length).toBe(base + 2)

    // 管理员重置他人（#core-auth useradmin/resetPassword）
    await resetPassword('alice', 'newpw')
    expect(resetPasswordMock).toHaveBeenCalledWith('alice', 'newpw')
    expect(listMock.mock.calls.length).toBe(base + 2)

    // 自服务改密（#core-user user/updatePassword，对象=调用方不带 username）
    await changeMyPassword('mynewpw')
    expect(updatePasswordMock).toHaveBeenCalledWith('mynewpw')
    expect(listMock.mock.calls.length).toBe(base + 2)
  })

  it("state 非 'connected'（disconnecting）的连接不命中 join", async () => {
    const { users, refresh } = useUsers()
    listClientsMock.mockResolvedValue([
      { id: 'admin', state: 'disconnecting', connected_at: 120, type: 'client-ws' },
      { id: 'alice', state: 'error', connected_at: 99, type: 'client-ws' },
    ])
    await refresh()

    expect(users.value.every((u) => u.online === false && u.onlineSeconds === 0)).toBe(true)
  })

  it('onMounted 惰性加载：首个消费组件挂载自动 refresh 一次，后续组件不重复', async () => {
    const Comp = defineComponent({
      setup() {
        useUsers()
        return () => null
      },
    })

    await mount(Comp)
    expect(listMock).toHaveBeenCalledTimes(1)

    await mount(Comp)
    expect(listMock).toHaveBeenCalledTimes(1)
  })

  it('refresh 主 list 失败不抛且 users 保持旧值（断连窗口挂载安全）', async () => {
    const { users, refresh } = useUsers()
    await refresh()
    listMock.mockReset().mockResolvedValue({ users: JSON.parse(JSON.stringify(fakeUsers)) })
    listMock.mockRejectedValueOnce(new Error('Connection closed'))
    await expect(refresh()).resolves.toBeUndefined()
    expect(users.value).toHaveLength(fakeUsers.length) // 旧值保持
  })
})
