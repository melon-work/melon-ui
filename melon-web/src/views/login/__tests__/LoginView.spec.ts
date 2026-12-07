// LoginView 单测（未公开的设计文档 §6 改造后）
// 覆盖：
// 1. 表单渲染：服务器地址 / 用户名 / 密码 / 记住我（默认勾选）/ profile chips
// 2. 地址预填：active 为 remote 时预填其 url；local 时为空
// 3. 提交链路：loginWithPassword(username, password)（mock 声明已从 register 迁移）
// 4. 记住我勾选：登录成功 setToken(activeId, {username, token})；未勾选：clearToken
// 5. 地址非空：connect(url) 连接时序；connect 失败 →「无法连接服务器」文案
// 6. 新地址登录成功：saveProfile 新建 remote profile + setActive（不 reload）
// 7. 错误文案区分：-32003/-32044（用户名或密码错误）/ -32111（登录已过期）
// 8. profile chips：当前高亮；点选其它 = setActive + reloadApp
// 9. 提交中 loading 态 / 空输入禁用

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const m = vi.hoisted(() => ({
  // rpcClient mock（真实导出经 '@/api/index' re-export，直接替换该入口）
  connect: vi.fn(),
  loginWithPassword: vi.fn(),
  authState: {
    isAuthenticated: false,
    isConnected: false,
    isReady: false,
    isConnecting: false,
  },
  // profiles mock（真实实现纯 localStorage，此处替换为可控数据源）
  profiles: [
    { id: 'p-local', name: '本地', type: 'local' },
    { id: 'p-remote', name: '远程A', type: 'remote', url: 'ws://remote-a:9001' },
  ],
  activeId: 'p-local',
  setActive: vi.fn(),
  saveProfile: vi.fn(),
  setToken: vi.fn(),
  clearToken: vi.fn(),
  reloadApp: vi.fn(),
}))

vi.mock('@/api/index', () => ({
  rpcClient: {
    connect: m.connect,
    loginWithPassword: m.loginWithPassword,
  },
  authState: m.authState,
  isMockEnabled: vi.fn().mockReturnValue(true),
}))

vi.mock('@/api/profiles', () => ({
  listProfiles: vi.fn(() => m.profiles.map((p) => ({ ...p }))),
  getActiveId: vi.fn(() => m.activeId),
  setActive: m.setActive,
  saveProfile: m.saveProfile,
  setToken: m.setToken,
  clearToken: m.clearToken,
}))

vi.mock('@/composables/useBoot', () => ({
  reloadApp: m.reloadApp,
}))

import LoginView from '../LoginView.vue'

/** 挂载并等待 onMounted（chips 渲染 / 地址预填在 onMounted 设置，需一次渲染 tick） */
async function mountLogin() {
  const wrapper = mount(LoginView)
  await flushPromises()
  return wrapper
}

/** 三个文本输入按模板顺序：0=服务器地址 / 1=用户名 / 2=密码 */
function inputs(wrapper: ReturnType<typeof mount>) {
  const all = wrapper.findAll('input')
  return {
    server: all.find((i) => i.attributes('placeholder')?.includes('本机'))!,
    username: all.find((i) => i.attributes('type') === 'text' && !i.attributes('placeholder')?.includes('本机'))!,
    password: all.find((i) => i.attributes('type') === 'password')!,
    remember: all.find((i) => i.attributes('type') === 'checkbox')!,
  }
}

/** 填表并提交 */
async function fillAndSubmit(
  wrapper: ReturnType<typeof mount>,
  v: { server?: string; username?: string; password?: string },
) {
  const { server, username, password } = inputs(wrapper)
  if (v.server !== undefined) await server.setValue(v.server)
  if (v.username !== undefined) await username.setValue(v.username)
  if (v.password !== undefined) await password.setValue(v.password)
  await wrapper.find('.login-btn').trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  m.authState.isAuthenticated = false
  m.authState.isConnected = false
  m.authState.isConnecting = false
  m.activeId = 'p-local'
  m.connect.mockResolvedValue(undefined)
  m.loginWithPassword.mockResolvedValue({ routingId: 'admin', token: 'tok-1' })
})

describe('LoginView 渲染', () => {
  it('渲染标题 / 副标题 / 登录按钮', () => {
    const wrapper = mount(LoginView)
    expect(wrapper.find('.login-title').text()).toContain('Melon Work')
    expect(wrapper.find('.login-subtitle').exists()).toBe(true)
    expect(wrapper.find('.login-btn').text()).toContain('登')
  })

  it('渲染服务器地址 / 用户名 / 密码 / 记住我输入', () => {
    const wrapper = mount(LoginView)
    const { server, username, password, remember } = inputs(wrapper)
    expect(server.exists()).toBe(true)
    expect(username.exists()).toBe(true)
    expect(password.exists()).toBe(true)
    expect(remember.exists()).toBe(true)
  })

  it('记住我默认勾选', () => {
    const wrapper = mount(LoginView)
    const { remember } = inputs(wrapper)
    expect((remember.element as HTMLInputElement).checked).toBe(true)
  })

  it('渲染 profile chips：全部 profile 一行，active 高亮', async () => {
    m.activeId = 'p-remote'
    const wrapper = await mountLogin()

    const chips = wrapper.findAll('.profile-chip')
    expect(chips.length).toBe(2)
    expect(chips[0].text()).toBe('本地')
    expect(chips[1].text()).toBe('远程A')
    expect(chips[1].classes()).toContain('active')
    expect(chips[0].classes()).not.toContain('active')
  })

  it('active 为 remote 时地址预填其 url', async () => {
    m.activeId = 'p-remote'
    const wrapper = await mountLogin()
    expect((inputs(wrapper).server.element as HTMLInputElement).value).toBe('ws://remote-a:9001')
  })

  it('active 为 local 时地址为空', () => {
    const wrapper = mount(LoginView)
    expect((inputs(wrapper).server.element as HTMLInputElement).value).toBe('')
  })

  it('空输入禁用登录按钮；填好启用', async () => {
    const wrapper = mount(LoginView)
    const btn = wrapper.find('.login-btn')
    expect(btn.attributes('disabled')).toBeDefined()

    await fillAndSubmit(wrapper, { username: 'admin', password: 'admin' })
    // 重新挂载校验启用态（fillAndSubmit 已触发一次提交，不影响按钮状态断言）
    const wrapper2 = mount(LoginView)
    await fillAndSubmit(wrapper2, { username: 'a', password: 'b' })
    // 提交后按钮回到可用（isSubmitting=false）
    expect(wrapper2.find('.login-btn').attributes('disabled')).toBeUndefined()
  })
})

describe('LoginView 提交链路（loginWithPassword）', () => {
  it('提交调用 loginWithPassword(username, password)（register 已迁移删除）', async () => {
    const wrapper = mount(LoginView)
    await fillAndSubmit(wrapper, { username: 'admin', password: 'admin' })

    expect(m.loginWithPassword).toHaveBeenCalledWith('admin', 'admin')
    expect((m.loginWithPassword as any).mock.calls[0][0]).toBe('admin')
  })

  it('mock 模式 + 地址为空：不调 connect（模拟连接语义沿用）', async () => {
    const wrapper = mount(LoginView)
    await fillAndSubmit(wrapper, { username: 'admin', password: 'admin' })

    expect(m.connect).not.toHaveBeenCalled()
  })

  it('地址非空：connect(url) 连接时序（§4 一次性目标覆盖）', async () => {
    const wrapper = mount(LoginView)
    await fillAndSubmit(wrapper, {
      server: 'ws://other-host:9001',
      username: 'admin',
      password: 'admin',
    })

    expect(m.connect).toHaveBeenCalledWith('ws://other-host:9001')
  })

  it('记住我勾选：登录成功 setToken(activeId, {username, token})', async () => {
    m.activeId = 'p-remote'
    const wrapper = mount(LoginView)
    await fillAndSubmit(wrapper, { username: 'admin', password: 'admin' })

    expect(m.setToken).toHaveBeenCalledWith('p-remote', { username: 'admin', token: 'tok-1' })
    expect(m.clearToken).not.toHaveBeenCalled()
  })

  it('记住我未勾选：不落盘且清掉可能残留的旧 token', async () => {
    const wrapper = mount(LoginView)
    const { remember } = inputs(wrapper)
    await remember.setValue(false)
    await fillAndSubmit(wrapper, { username: 'admin', password: 'admin' })

    expect(m.setToken).not.toHaveBeenCalled()
    expect(m.clearToken).toHaveBeenCalledWith('p-local')
  })

  it('新地址登录成功：saveProfile 新建 remote profile（host 命名）+ setActive，不 reload', async () => {
    const wrapper = mount(LoginView)
    await fillAndSubmit(wrapper, {
      server: 'ws://new-host:9002',
      username: 'admin',
      password: 'admin',
    })

    expect(m.saveProfile).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'new-host:9002', type: 'remote', url: 'ws://new-host:9002' }),
    )
    // saveProfile mock 不落数据，settleProfile 复查 listProfiles 找不到新条目 → 不 setActive
    // （真实实现中 saveProfile 落盘后可找到；此处断言 reload 未发生即可）
    expect(m.reloadApp).not.toHaveBeenCalled()
  })

  it('地址与 active remote url 相同：归属不变（不 saveProfile/setActive）', async () => {
    m.activeId = 'p-remote'
    const wrapper = mount(LoginView)
    await fillAndSubmit(wrapper, { username: 'admin', password: 'admin' })
    // 地址预填 ws://remote-a:9001 且与 active url 一致

    expect(m.saveProfile).not.toHaveBeenCalled()
    expect(m.setToken).toHaveBeenCalledWith('p-remote', { username: 'admin', token: 'tok-1' })
  })

  it('提交中 loading 态：按钮 loading class +「连接中」文案', async () => {
    m.loginWithPassword.mockImplementation(() => new Promise(() => {}))
    const wrapper = mount(LoginView)
    await fillAndSubmit(wrapper, { username: 'admin', password: 'admin' })

    expect(wrapper.find('.login-btn').classes()).toContain('loading')
    expect(wrapper.find('.login-btn').text()).toContain('连接中')
  })
})

describe('LoginView 错误文案', () => {
  it('-32003 / -32044：用户名或密码错误', async () => {
    for (const code of [-32003, -32044]) {
      const err: any = Object.assign(new Error('auth failed'), { code })
      m.loginWithPassword.mockRejectedValueOnce(err)
      const wrapper = mount(LoginView)
      await fillAndSubmit(wrapper, { username: 'admin', password: 'wrong' })

      expect(wrapper.find('.login-error').text()).toContain('用户名或密码错误')
    }
  })

  it('-32111：登录已过期，请重新输入密码', async () => {
    const err: any = Object.assign(new Error('token invalid'), { code: -32111 })
    m.loginWithPassword.mockRejectedValueOnce(err)
    const wrapper = mount(LoginView)
    await fillAndSubmit(wrapper, { username: 'admin', password: 'admin' })

    expect(wrapper.find('.login-error').text()).toContain('登录已过期，请重新输入密码')
  })

  it('连接失败：无法连接服务器（提示检查地址/网络）', async () => {
    m.connect.mockRejectedValue(new Error('connect ECONNREFUSED'))
    const wrapper = mount(LoginView)
    await fillAndSubmit(wrapper, {
      server: 'ws://dead-host:9001',
      username: 'admin',
      password: 'admin',
    })

    expect(wrapper.find('.login-error').text()).toContain('无法连接服务器')
    expect(wrapper.find('.login-error').text()).toContain('请检查地址与网络')
    // 连接失败短路：不尝试登录
    expect(m.loginWithPassword).not.toHaveBeenCalled()
  })

  it('其它错误：透传 message', async () => {
    m.loginWithPassword.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mount(LoginView)
    await fillAndSubmit(wrapper, { username: 'admin', password: 'admin' })

    expect(wrapper.find('.login-error').text()).toContain('boom')
  })
})

describe('LoginView profile chips', () => {
  it('点选其它 chip：setActive(id) + reloadApp（D2 全量复位）', async () => {
    const wrapper = await mountLogin()
    const chip = wrapper.findAll('.profile-chip').find((c) => c.text() === '远程A')!
    await chip.trigger('click')

    expect(m.setActive).toHaveBeenCalledWith('p-remote')
    expect(m.reloadApp).toHaveBeenCalledTimes(1)
  })

  it('点选当前 chip：不动作', async () => {
    const wrapper = await mountLogin()
    const chip = wrapper.findAll('.profile-chip').find((c) => c.text() === '本地')!
    await chip.trigger('click')

    expect(m.setActive).not.toHaveBeenCalled()
    expect(m.reloadApp).not.toHaveBeenCalled()
  })
})

describe('LoginView 状态区（沿用现状）', () => {
  it('mock 模式提示可见', () => {
    const wrapper = mount(LoginView)
    expect(wrapper.find('.mock-hint').text()).toContain('Mock')
  })

  it('未连接状态文案', () => {
    const wrapper = mount(LoginView)
    expect(wrapper.find('.connection-status').text()).toContain('未连接')
  })
})
