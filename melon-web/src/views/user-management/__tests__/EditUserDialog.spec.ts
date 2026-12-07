// EditUserDialog 单测（用户管理 v2 Task 6）
// 覆盖：
// 1. params { username, displayName, scope } 预填回显（displayName 输入框值 / scope tag 渲染）
// 2. username 只读展示（patch 定位键不可改：非 input、无编辑入口）
// 3. scope tag 输入器：回车添加 / 逗号添加 / 去重 / × 删除 / 空白输入不产生空 tag
// 4. scope 清空 → 行内错误且 updateUser 未被调用
// 5. displayName 清空 → 行内错误且 updateUser 未被调用
// 6. 成功提交：updateUser 收到 { username, displayName, scope }（表单修改后新值）
// 7. 成功提交：emitViewAction close（viewId: edit-user-dialog）
// 8. updateUser reject -32051：行内显示"用户不存在"（describeUserError 真实实现）且不 close
// 9. 取消按钮：直接 close，不发 RPC
// 10. 未回车的输入直接保存：先落袋再校验（无 scope 档案用户输入 * 保存，不误拦）
// 11. scope 输入框失焦：未回车的输入落袋为 tag

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  createUser: vi.fn(),
  updateUser: vi.fn(),
  deleteUser: vi.fn(),
  resetPassword: vi.fn(),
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

import EditUserDialog from '../EditUserDialog.vue'
import { onViewAction } from '@/composables/useEventBus'

/** 默认 params（模拟 UserManagementView 行"编辑"emit open 时携带） */
const DEFAULT_PARAMS = { username: 'alice', displayName: 'Alice', scope: ['read', 'write'] }

/** 已挂载 wrapper 登记（afterEach 兜底卸载，防事件处理器泄漏——CreateUserDialog.spec 同款） */
const mountedWrappers: Array<{ unmount: () => void }> = []
const viewActionSpy = vi.fn()
let unsubViewAction: (() => void) | null = null

/** 挂载并透传 params（模拟 DialogManager :params="dialog.params"） */
function mountDialog(params?: { username?: string; displayName?: string; scope?: string[] }) {
  const w = mount(EditUserDialog, {
    props: { params: params ?? DEFAULT_PARAMS },
  })
  mountedWrappers.push(w)
  return w
}

/** input 顺序与模板一致：0=displayName / 1=scope 输入框（username 只读展示非 input） */
function inputOf(wrapper: any, index: number) {
  const inputs = wrapper.findAll('input')
  if (index >= inputs.length) throw new Error(`input 索引越界: ${index}（实际 ${inputs.length} 个）`)
  return inputs[index]
}

/** 当前 scope tag 文本列表（内层 .scope-tag-text，不含 × 按钮文本） */
function scopeTags(wrapper: any): string[] {
  return wrapper.findAll('.scope-tag-text').map((t: any) => t.text())
}

/** footer 自渲染的"保存"按钮（裸壳 Dialog 规范） */
function submitBtn(wrapper: any) {
  const btn = wrapper.findAll('button').find((b: any) => b.text() === '保存')
  if (!btn) throw new Error('未找到"保存"按钮')
  return btn
}

/** 在 scope 输入框上触发按键 */
async function pressScopeKey(wrapper: any, key: string) {
  await inputOf(wrapper, 1).trigger('keydown', { key })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.updateUser.mockResolvedValue(undefined)
  unsubViewAction = onViewAction(viewActionSpy)
})

afterEach(() => {
  unsubViewAction?.()
  unsubViewAction = null
  mountedWrappers.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
})

describe('EditUserDialog', () => {
  it('params 预填回显：displayName 输入框值为 params.displayName', () => {
    const wrapper = mountDialog()

    expect((inputOf(wrapper, 0).element as HTMLInputElement).value).toBe('Alice')
  })

  it('params 预填回显：scope tag 逐个渲染', () => {
    const wrapper = mountDialog()

    expect(scopeTags(wrapper)).toEqual(['read', 'write'])
  })

  it('username 只读展示：渲染文本且不提供输入框', () => {
    const wrapper = mountDialog()

    // 只读文本节点展示 patch 定位键
    expect(wrapper.find('.username-readonly').text()).toBe('alice')
    // 全部 input 仅 2 个：displayName + scope 输入框（无 username 输入框）
    expect(wrapper.findAll('input').length).toBe(2)
  })

  it('scope 输入回车添加 tag，输入框清空', async () => {
    const wrapper = mountDialog()

    await inputOf(wrapper, 1).setValue('admin')
    await pressScopeKey(wrapper, 'Enter')

    expect(scopeTags(wrapper)).toEqual(['read', 'write', 'admin'])
    expect((inputOf(wrapper, 1).element as HTMLInputElement).value).toBe('')
  })

  it('scope 输入逗号添加 tag', async () => {
    const wrapper = mountDialog()

    await inputOf(wrapper, 1).setValue('deploy')
    await pressScopeKey(wrapper, ',')

    expect(scopeTags(wrapper)).toEqual(['read', 'write', 'deploy'])
  })

  it('scope 添加去重：已存在的 tag 不重复添加', async () => {
    const wrapper = mountDialog()

    await inputOf(wrapper, 1).setValue('read')
    await pressScopeKey(wrapper, 'Enter')

    expect(scopeTags(wrapper)).toEqual(['read', 'write'])
  })

  it('scope tag × 删除', async () => {
    const wrapper = mountDialog()

    const removes = wrapper.findAll('.scope-tag-remove')
    expect(removes.length).toBe(2)
    await removes[0].trigger('click')

    expect(scopeTags(wrapper)).toEqual(['write'])
  })

  it('空白输入回车：不产生空 tag', async () => {
    const wrapper = mountDialog()

    await inputOf(wrapper, 1).setValue('   ')
    await pressScopeKey(wrapper, 'Enter')

    expect(scopeTags(wrapper)).toEqual(['read', 'write'])
  })

  it('scope 清空：行内错误且 updateUser 未被调用', async () => {
    const wrapper = mountDialog()

    // 删除全部 tag 后提交
    const removes = wrapper.findAll('.scope-tag-remove')
    await removes[0].trigger('click')
    await wrapper.findAll('.scope-tag-remove')[0].trigger('click')
    expect(scopeTags(wrapper)).toEqual([])

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('至少保留一项权限')
    expect(mocks.updateUser).not.toHaveBeenCalled()
  })

  // 修复回归（tunnel-local 场景）：无 scope 档案用户预填 tags 为空，在输入框
  // 键入 * 后直接点「保存」（未回车）——此前输入被静默丢弃并被「至少保留一项权限」
  // 误拦，后端 scope/set 本身完全接受 ["*"]
  it('未回车的输入直接点保存：先落袋再校验，scope=["*"] 正常提交', async () => {
    const wrapper = mountDialog({ username: 'tunnel-local', displayName: 'tunnel-local', scope: [] })

    await inputOf(wrapper, 1).setValue('*')
    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).not.toContain('至少保留一项权限')
    expect(mocks.updateUser).toHaveBeenCalledTimes(1)
    expect(mocks.updateUser).toHaveBeenCalledWith({
      username: 'tunnel-local',
      displayName: 'tunnel-local',
      scope: ['*'],
    })
  })

  it('scope 输入框失焦（blur）：未回车的输入落袋为 tag', async () => {
    const wrapper = mountDialog()

    await inputOf(wrapper, 1).setValue('*')
    await inputOf(wrapper, 1).trigger('blur')

    expect(scopeTags(wrapper)).toEqual(['read', 'write', '*'])
  })

  it('displayName 清空：行内错误且 updateUser 未被调用', async () => {
    const wrapper = mountDialog()

    await inputOf(wrapper, 0).setValue('')
    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('显示名不能为空')
    expect(mocks.updateUser).not.toHaveBeenCalled()
  })

  it('成功提交：updateUser 收到 { username, displayName, scope }（修改后新值）', async () => {
    const wrapper = mountDialog()

    await inputOf(wrapper, 0).setValue('Alice C.')
    await inputOf(wrapper, 1).setValue('admin')
    await pressScopeKey(wrapper, 'Enter')

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(mocks.updateUser).toHaveBeenCalledTimes(1)
    expect(mocks.updateUser).toHaveBeenCalledWith({
      username: 'alice',
      displayName: 'Alice C.',
      scope: ['read', 'write', 'admin'],
    })
  })

  it('成功提交：emitViewAction close（viewId: edit-user-dialog）', async () => {
    const wrapper = mountDialog()

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(viewActionSpy).toHaveBeenCalledWith({ viewId: 'edit-user-dialog', action: 'close' })
  })

  it('updateUser reject -32051：行内显示"用户不存在"且不 close', async () => {
    mocks.updateUser.mockRejectedValue({ code: -32051, message: 'User not found' })
    const wrapper = mountDialog()

    await submitBtn(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('用户不存在')
    expect(viewActionSpy).not.toHaveBeenCalledWith({ viewId: 'edit-user-dialog', action: 'close' })
  })

  it('取消按钮：直接 close 且不发 RPC', async () => {
    const wrapper = mountDialog()

    const cancel = wrapper.findAll('button').find((b: any) => b.text() === '取消')!
    await cancel.trigger('click')

    expect(mocks.updateUser).not.toHaveBeenCalled()
    expect(viewActionSpy).toHaveBeenCalledWith({ viewId: 'edit-user-dialog', action: 'close' })
  })
})
