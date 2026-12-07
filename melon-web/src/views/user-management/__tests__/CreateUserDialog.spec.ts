// CreateUserDialog 单测（用户管理 v2 Task 5）
// 覆盖：
// 1. username 为空 / 含非法字符（"a b"、"#admin"）→ 行内错误且 createUser 未被调用
// 2. 两次密码不一致 → 行内错误且 createUser 未被调用
// 3. 密码为空 → 行内错误且 createUser 未被调用
// 4. 合法提交：prepareAndDerive(目标用户名, 明文) → createUser 收到 { username, password: 派生值, displayName }
//    （未公开的设计文档 §6：password 语义为派生值——明文直发会把新建用户的哈希写成 argon2(明文)，永远登不上）
// 5. username 前后空格 trim 后提交
// 6. 成功 → emitViewAction close（viewId: create-user-dialog）
// 7. createUser reject { code: -32042 } → 行内显示"用户名已存在"（describeUserError 真实实现）
// 8. 取消按钮 → 直接 close，不发 RPC

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  createUser: vi.fn(),
  updateUser: vi.fn(),
  deleteUser: vi.fn(),
  resetPassword: vi.fn(),
  // 未公开的设计文档 §6：派生（passwordKdf mock 为确定值，golden vector 在 passwordKdf.spec 锁定）
  prepareAndDerive: vi.fn(),
  pushNotification: vi.fn(),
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

// describeUserError（@/api/user）用真实实现（断言 -32042 → "用户名已存在" 的映射本身），
// 但其依赖的 @/api/client 需要 mock（避免拉起真实连接逻辑）
vi.mock('@/api/client', () => ({
  rpcClient: { target: 'admin' },
  authState: { isAuthenticated: true, isReady: true, isConnecting: false, isConnected: true },
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: mocks.pushNotification,
}))

vi.mock('@/api/passwordKdf', () => ({
  prepareAndDerive: mocks.prepareAndDerive,
}))

import CreateUserDialog from '../CreateUserDialog.vue'
import { onViewAction } from '@/composables/useEventBus'

/** 已挂载 wrapper 登记（afterEach 兜底卸载，防事件处理器泄漏——UserManagementView.spec 同款） */
const mountedWrappers: Array<{ unmount: () => void }> = []
const viewActionSpy = vi.fn()
let unsubViewAction: (() => void) | null = null

function mountDialog() {
  const w = mount(CreateUserDialog)
  mountedWrappers.push(w)
  return w
}

/** input 顺序与模板一致：0=username / 1=displayName / 2=password / 3=确认密码 */
function inputOf(wrapper: any, index: number) {
  const inputs = wrapper.findAll('input')
  if (index >= inputs.length) throw new Error(`input 索引越界: ${index}（实际 ${inputs.length} 个）`)
  return inputs[index]
}

async function fillForm(
  wrapper: any,
  v: { username?: string; displayName?: string; password?: string; confirm?: string },
) {
  if (v.username !== undefined) await inputOf(wrapper, 0).setValue(v.username)
  if (v.displayName !== undefined) await inputOf(wrapper, 1).setValue(v.displayName)
  if (v.password !== undefined) await inputOf(wrapper, 2).setValue(v.password)
  if (v.confirm !== undefined) await inputOf(wrapper, 3).setValue(v.confirm)
}

/** footer 自渲染的"创建"按钮（裸壳 Dialog 规范） */
function submitBtn(wrapper: any) {
  const btn = wrapper.findAll('button').find((b: any) => b.text() === '创建')
  if (!btn) throw new Error('未找到"创建"按钮')
  return btn
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.prepareAndDerive.mockImplementation(async (_u: string, pw: string) => `derived-${pw}`)
  mocks.createUser.mockResolvedValue(undefined)
  unsubViewAction = onViewAction(viewActionSpy)
})

afterEach(() => {
  unsubViewAction?.()
  unsubViewAction = null
  mountedWrappers.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
})

describe('CreateUserDialog', () => {
  it('username 为空：行内错误且 createUser 未被调用', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { password: 'pw123', confirm: 'pw123' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('用户名不能为空')
    expect(mocks.createUser).not.toHaveBeenCalled()
  })

  it('username 含空格（"a b"）：行内错误且 createUser 未被调用', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { username: 'a b', password: 'pw123', confirm: 'pw123' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('用户名只能包含字母、数字、下划线和连字符')
    expect(mocks.createUser).not.toHaveBeenCalled()
  })

  it('username 含 # 前缀（"#admin"）：行内错误且 createUser 未被调用', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { username: '#admin', password: 'pw123', confirm: 'pw123' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('用户名只能包含字母、数字、下划线和连字符')
    expect(mocks.createUser).not.toHaveBeenCalled()
  })

  it('两次密码不一致：行内错误且 createUser 未被调用', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { username: 'alice', password: 'pw123', confirm: 'pw456' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('两次输入的密码不一致')
    expect(mocks.createUser).not.toHaveBeenCalled()
  })

  it('密码为空：行内错误且 createUser 未被调用', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { username: 'alice', confirm: '' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('密码不能为空')
    expect(mocks.createUser).not.toHaveBeenCalled()
  })

  it('合法提交：createUser 收到 { username, password: 派生值, displayName }', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { username: 'alice', displayName: 'Alice', password: 'pw123', confirm: 'pw123' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    // 契约：明文只进 prepareAndDerive（目标用户名 + 明文），createUser 只收派生值
    expect(mocks.prepareAndDerive).toHaveBeenCalledWith('alice', 'pw123')
    expect(mocks.createUser).toHaveBeenCalledTimes(1)
    expect(mocks.createUser).toHaveBeenCalledWith({ username: 'alice', password: 'derived-pw123', displayName: 'Alice' })
  })

  it('displayName 为空时提交不携带该字段（后端补缺省）', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { username: 'bob', password: 'pw456', confirm: 'pw456' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(mocks.createUser).toHaveBeenCalledWith({ username: 'bob', password: 'derived-pw456' })
  })

  it('username 前后空格被 trim 后提交', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { username: '  alice  ', password: 'pw123', confirm: 'pw123' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(mocks.prepareAndDerive).toHaveBeenCalledWith('alice', 'pw123')
    expect(mocks.createUser).toHaveBeenCalledWith({ username: 'alice', password: 'derived-pw123' })
  })

  it('提交成功：emitViewAction close（viewId: create-user-dialog）', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { username: 'alice', password: 'pw123', confirm: 'pw123' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(viewActionSpy).toHaveBeenCalledWith({ viewId: 'create-user-dialog', action: 'close' })
  })

  it('createUser reject -32042：行内显示"用户名已存在"且不 close', async () => {
    mocks.createUser.mockRejectedValue({ code: -32042, message: 'User already exists' })
    const wrapper = mountDialog()
    await fillForm(wrapper, { username: 'admin', password: 'pw123', confirm: 'pw123' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('用户名已存在')
    expect(viewActionSpy).not.toHaveBeenCalledWith({ viewId: 'create-user-dialog', action: 'close' })
  })

  it('取消按钮：直接 close 且不发 RPC', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { username: 'alice', password: 'pw123', confirm: 'pw123' })

    const cancel = wrapper.findAll('button').find((b: any) => b.text() === '取消')!
    await cancel.trigger('click')

    expect(mocks.createUser).not.toHaveBeenCalled()
    expect(viewActionSpy).toHaveBeenCalledWith({ viewId: 'create-user-dialog', action: 'close' })
  })
})
