// ResetPasswordDialog 单测（用户管理 v2 Task 5）
// 覆盖：
// 1. params.username 回显（DialogManager 经 DialogInstance.params 透传，组件内显示目标用户名）
// 2. 新密码为空：行内错误且 resetPassword 未被调用
// 3. 两次密码不一致：行内错误且 resetPassword 未被调用
// 4. 提交成功：prepareAndDerive(目标用户名, 明文) → resetPassword(username, 派生值) + close + toast"已重置"
//    （未公开的设计文档 §6：newPassword 语义为派生值——明文直发会把账号哈希写成 argon2(明文)，新旧密码全部失效）
// 5. resetPassword reject -32051：行内显示"用户不存在"（describeUserError 真实实现）且不 close
// 6. 取消按钮：直接 close 且不发 RPC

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

// describeUserError（@/api/user）用真实实现（断言 -32051 → "用户不存在" 的映射本身），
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

import ResetPasswordDialog from '../ResetPasswordDialog.vue'
import { onViewAction } from '@/composables/useEventBus'

/** 已挂载 wrapper 登记（afterEach 兜底卸载，防事件处理器泄漏——UserManagementView.spec 同款） */
const mountedWrappers: Array<{ unmount: () => void }> = []
const viewActionSpy = vi.fn()
let unsubViewAction: (() => void) | null = null

/** 挂载并透传目标用户名（模拟 DialogManager :params="dialog.params"） */
function mountDialog(username = 'alice') {
  const w = mount(ResetPasswordDialog, {
    props: { params: { username } },
  })
  mountedWrappers.push(w)
  return w
}

/** input 顺序与模板一致：0=新密码 / 1=确认密码（username 只读展示非 input） */
function inputOf(wrapper: any, index: number) {
  const inputs = wrapper.findAll('input')
  if (index >= inputs.length) throw new Error(`input 索引越界: ${index}（实际 ${inputs.length} 个）`)
  return inputs[index]
}

async function fillForm(wrapper: any, v: { password?: string; confirm?: string }) {
  if (v.password !== undefined) await inputOf(wrapper, 0).setValue(v.password)
  if (v.confirm !== undefined) await inputOf(wrapper, 1).setValue(v.confirm)
}

/** footer 自渲染的"重置"按钮（裸壳 Dialog 规范） */
function submitBtn(wrapper: any) {
  const btn = wrapper.findAll('button').find((b: any) => b.text() === '重置')
  if (!btn) throw new Error('未找到"重置"按钮')
  return btn
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.prepareAndDerive.mockImplementation(async (_u: string, pw: string) => `derived-${pw}`)
  mocks.resetPassword.mockResolvedValue(undefined)
  unsubViewAction = onViewAction(viewActionSpy)
})

afterEach(() => {
  unsubViewAction?.()
  unsubViewAction = null
  mountedWrappers.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
})

describe('ResetPasswordDialog', () => {
  it('params.username 回显：组件内显示目标用户名', () => {
    const wrapper = mountDialog('bob')

    expect(wrapper.text()).toContain('bob')
  })

  it('新密码为空：行内错误且 resetPassword 未被调用', async () => {
    const wrapper = mountDialog()

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('密码不能为空')
    expect(mocks.resetPassword).not.toHaveBeenCalled()
  })

  it('两次密码不一致：行内错误且 resetPassword 未被调用', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { password: 'new-pass-1', confirm: 'new-pass-2' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('两次输入的密码不一致')
    expect(mocks.resetPassword).not.toHaveBeenCalled()
  })

  it('提交成功：先派生再 resetPassword(username, 派生值) + close + toast"已重置"', async () => {
    const wrapper = mountDialog('alice')
    await fillForm(wrapper, { password: 'new-pass', confirm: 'new-pass' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    // 契约：明文只进 prepareAndDerive（目标用户名 + 明文），resetPassword 只收派生值
    expect(mocks.prepareAndDerive).toHaveBeenCalledWith('alice', 'new-pass')
    expect(mocks.resetPassword).toHaveBeenCalledTimes(1)
    expect(mocks.resetPassword).toHaveBeenCalledWith('alice', 'derived-new-pass')
    expect(viewActionSpy).toHaveBeenCalledWith({ viewId: 'reset-password-dialog', action: 'close' })

    // toast：success 级别 + 文案含"已重置"
    expect(mocks.pushNotification).toHaveBeenCalledTimes(1)
    expect(mocks.pushNotification.mock.calls[0][0]).toBe('success')
    expect(mocks.pushNotification.mock.calls[0][1]).toContain('已重置')
  })

  it('resetPassword reject -32051：行内显示"用户不存在"且不 close', async () => {
    mocks.resetPassword.mockRejectedValue({ code: -32051, message: 'User not found' })
    const wrapper = mountDialog('ghost')
    await fillForm(wrapper, { password: 'new-pass', confirm: 'new-pass' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('用户不存在')
    expect(viewActionSpy).not.toHaveBeenCalledWith({ viewId: 'reset-password-dialog', action: 'close' })
    expect(mocks.pushNotification).not.toHaveBeenCalled()
  })

  it('取消按钮：直接 close 且不发 RPC', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { password: 'new-pass', confirm: 'new-pass' })

    const cancel = wrapper.findAll('button').find((b: any) => b.text() === '取消')!
    await cancel.trigger('click')

    expect(mocks.resetPassword).not.toHaveBeenCalled()
    expect(viewActionSpy).toHaveBeenCalledWith({ viewId: 'reset-password-dialog', action: 'close' })
  })
})
