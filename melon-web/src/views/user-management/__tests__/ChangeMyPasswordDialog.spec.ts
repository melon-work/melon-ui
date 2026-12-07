// ChangeMyPasswordDialog 单测（用户管理 v2 Task 6 + 未公开的设计文档 §6 派生值改造）
// 覆盖：
// 1. 旧密码错误分支（D10 第一步）：authenticate 返回 { valid: false } → 行内"旧密码错误"、
//    changeMyPassword 未被调用、不 close
// 2. 成功分支（两步提交，参数均为派生值）：authenticate(target, derived(旧密码)) →
//    changeMyPassword(derived(新密码))（自服务不带 username，§5.3）→ close + 清本机凭据落登录页 + 新提示文案
//    （updatePassword 不签发新 token：所有已登录会话失效，需重新输入密码）
// 3. 前置校验拦截：两次新密码不一致 / 旧密码为空 / 新密码为空 → 行内错误且 authenticate 未被调用
// 4. changeMyPassword reject -32051：行内"用户不存在"（describeUserError 真实实现）且不 close
// 5. 取消按钮：直接 close，两步 RPC 均未调用

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({
  // D10 第一步：旧密码验证（userApi.authenticate —— @/api/user 局部 mock）
  authenticate: vi.fn(),
  // 未公开的设计文档 §6：派生（passwordKdf mock 为确定值，golden vector 在 passwordKdf.spec 锁定）
  prepareAndDerive: vi.fn(),
  // 未公开的设计文档 §6：改密成功后清本机凭据
  getActiveId: vi.fn(),
  clearToken: vi.fn(),
  refresh: vi.fn(),
  createUser: vi.fn(),
  updateUser: vi.fn(),
  deleteUser: vi.fn(),
  changeMyPassword: vi.fn(),
  disconnect: vi.fn(),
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
      changeMyPassword: mocks.changeMyPassword,
    }),
  }
})

// 派生 mock：deterministic（old-pass → derived-old-pass），断言两步均传派生值而非明文
vi.mock('@/api/passwordKdf', () => ({
  prepareAndDerive: mocks.prepareAndDerive,
}))

vi.mock('@/api/profiles', () => ({
  getActiveId: mocks.getActiveId,
  clearToken: mocks.clearToken,
}))

// 只替换 userApi.authenticate（D10 第一步）；describeUserError 保留真实实现
//（断言 -32051 → "用户不存在" 的映射本身）
vi.mock('@/api/user', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/user')>()
  return {
    ...actual,
    userApi: {
      ...actual.userApi,
      authenticate: mocks.authenticate,
    },
  }
})

// rpcClient.target mock 为 'admin'（两步提交的定位用户）；disconnect 供改密成功落登录页
vi.mock('@/api/client', () => ({
  rpcClient: { target: 'admin', disconnect: mocks.disconnect },
  authState: { isAuthenticated: true, isReady: true, isConnecting: false, isConnected: true },
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: mocks.pushNotification,
}))

import ChangeMyPasswordDialog from '../ChangeMyPasswordDialog.vue'
import { onViewAction } from '@/composables/useEventBus'

/** 已挂载 wrapper 登记（afterEach 兜底卸载，防事件处理器泄漏——CreateUserDialog.spec 同款） */
const mountedWrappers: Array<{ unmount: () => void }> = []
const viewActionSpy = vi.fn()
let unsubViewAction: (() => void) | null = null

function mountDialog() {
  const w = mount(ChangeMyPasswordDialog)
  mountedWrappers.push(w)
  return w
}

/** input 顺序与模板一致：0=旧密码 / 1=新密码 / 2=确认新密码 */
function inputOf(wrapper: any, index: number) {
  const inputs = wrapper.findAll('input')
  if (index >= inputs.length) throw new Error(`input 索引越界: ${index}（实际 ${inputs.length} 个）`)
  return inputs[index]
}

async function fillForm(
  wrapper: any,
  v: { old?: string; password?: string; confirm?: string },
) {
  if (v.old !== undefined) await inputOf(wrapper, 0).setValue(v.old)
  if (v.password !== undefined) await inputOf(wrapper, 1).setValue(v.password)
  if (v.confirm !== undefined) await inputOf(wrapper, 2).setValue(v.confirm)
}

/** footer 自渲染的"修改"按钮（裸壳 Dialog 规范） */
function submitBtn(wrapper: any) {
  const btn = wrapper.findAll('button').find((b: any) => b.text() === '修改')
  if (!btn) throw new Error('未找到"修改"按钮')
  return btn
}

/** 填好合法表单（旧密码 old-pass / 新密码 new-pass 两次一致） */
async function fillValidForm(wrapper: any) {
  await fillForm(wrapper, { old: 'old-pass', password: 'new-pass', confirm: 'new-pass' })
}

beforeEach(() => {
  vi.clearAllMocks()
  // 默认走成功路径的第一步；旧密码错误分支单独覆写 { valid: false }
  mocks.prepareAndDerive.mockImplementation(async (_u: string, pw: string) => `derived-${pw}`)
  mocks.getActiveId.mockReturnValue('p-local')
  mocks.authenticate.mockResolvedValue({ valid: true })
  mocks.changeMyPassword.mockResolvedValue(undefined)
  unsubViewAction = onViewAction(viewActionSpy)
})

afterEach(() => {
  unsubViewAction?.()
  unsubViewAction = null
  mountedWrappers.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
})

describe('ChangeMyPasswordDialog', () => {
  it('旧密码错误分支：authenticate { valid: false } → 行内"旧密码错误"且 changeMyPassword 未被调用', async () => {
    mocks.authenticate.mockResolvedValue({ valid: false })
    const wrapper = mountDialog()
    await fillValidForm(wrapper)

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('旧密码错误')
    expect(mocks.changeMyPassword).not.toHaveBeenCalled()
  })

  it('旧密码错误分支：不 close、无 toast', async () => {
    mocks.authenticate.mockResolvedValue({ valid: false })
    const wrapper = mountDialog()
    await fillValidForm(wrapper)

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(viewActionSpy).not.toHaveBeenCalledWith({ viewId: 'change-my-password-dialog', action: 'close' })
    expect(mocks.pushNotification).not.toHaveBeenCalled()
  })

  it('成功分支：authenticate 收到 (rpcClient.target, 旧密码派生值)', async () => {
    const wrapper = mountDialog()
    await fillValidForm(wrapper)

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(mocks.prepareAndDerive).toHaveBeenCalledWith('admin', 'old-pass')
    expect(mocks.authenticate).toHaveBeenCalledTimes(1)
    expect(mocks.authenticate).toHaveBeenCalledWith('admin', 'derived-old-pass')
  })

  it('成功分支：changeMyPassword 收到新密码派生值（自服务，不带 username，§5.3）', async () => {
    const wrapper = mountDialog()
    await fillValidForm(wrapper)

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(mocks.prepareAndDerive).toHaveBeenCalledWith('admin', 'new-pass')
    expect(mocks.changeMyPassword).toHaveBeenCalledTimes(1)
    expect(mocks.changeMyPassword).toHaveBeenCalledWith('derived-new-pass')
  })

  it('成功分支：emitViewAction close（viewId: change-my-password-dialog）', async () => {
    const wrapper = mountDialog()
    await fillValidForm(wrapper)

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(viewActionSpy).toHaveBeenCalledWith({ viewId: 'change-my-password-dialog', action: 'close' })
  })

  it('成功分支：清本机凭据落登录页——clearToken(activeId) + disconnect（savedAuth 清空）', async () => {
    const wrapper = mountDialog()
    await fillValidForm(wrapper)

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(mocks.clearToken).toHaveBeenCalledWith('p-local')
    expect(mocks.disconnect).toHaveBeenCalledTimes(1)
  })

  it('成功分支：toast success"所有已登录会话（含本机记住我）将失效"', async () => {
    const wrapper = mountDialog()
    await fillValidForm(wrapper)

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(mocks.pushNotification).toHaveBeenCalledTimes(1)
    expect(mocks.pushNotification.mock.calls[0][0]).toBe('success')
    expect(mocks.pushNotification.mock.calls[0][1]).toContain('所有已登录会话（含本机记住我）将失效')
    expect(mocks.pushNotification.mock.calls[0][1]).toContain('重新输入密码')
  })

  it('两步顺序：authenticate 先于 changeMyPassword（D10）', async () => {
    const wrapper = mountDialog()
    await fillValidForm(wrapper)

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(mocks.authenticate).toHaveBeenCalledTimes(1)
    expect(mocks.changeMyPassword).toHaveBeenCalledTimes(1)
    expect(mocks.authenticate.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.changeMyPassword.mock.invocationCallOrder[0],
    )
  })

  it('两次新密码不一致：行内错误且 authenticate 未被调用', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { old: 'old-pass', password: 'new-1', confirm: 'new-2' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('两次输入的密码不一致')
    expect(mocks.authenticate).not.toHaveBeenCalled()
    expect(mocks.changeMyPassword).not.toHaveBeenCalled()
  })

  it('旧密码为空：行内错误且 authenticate 未被调用', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { password: 'new-pass', confirm: 'new-pass' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('旧密码不能为空')
    expect(mocks.authenticate).not.toHaveBeenCalled()
  })

  it('新密码为空：行内错误且 authenticate 未被调用', async () => {
    const wrapper = mountDialog()
    await fillForm(wrapper, { old: 'old-pass', confirm: '' })

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('新密码不能为空')
    expect(mocks.authenticate).not.toHaveBeenCalled()
  })

  it('changeMyPassword reject -32051：行内显示"用户不存在"且不 close', async () => {
    mocks.changeMyPassword.mockRejectedValue({ code: -32051, message: 'User not found' })
    const wrapper = mountDialog()
    await fillValidForm(wrapper)

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('用户不存在')
    expect(viewActionSpy).not.toHaveBeenCalledWith({ viewId: 'change-my-password-dialog', action: 'close' })
    expect(mocks.pushNotification).not.toHaveBeenCalled()
  })

  it('取消按钮：直接 close 且两步 RPC 均未调用', async () => {
    const wrapper = mountDialog()
    await fillValidForm(wrapper)

    const cancel = wrapper.findAll('button').find((b: any) => b.text() === '取消')!
    await cancel.trigger('click')

    expect(mocks.authenticate).not.toHaveBeenCalled()
    expect(mocks.changeMyPassword).not.toHaveBeenCalled()
    expect(viewActionSpy).toHaveBeenCalledWith({ viewId: 'change-my-password-dialog', action: 'close' })
  })
})
