// UserMenu 单测（自 TitleBar.spec.ts 迁移：用户徽章 + 下拉，用户管理 v2 Task 7 D9）
// 覆盖：
// 1. 登录后（isAuthenticated 且 target 非空）徽章渲染：含 👤 图标与当前用户名
// 2. 未登录（target 为空）/ 未认证（isAuthenticated=false）→ 徽章不渲染
// 3. 点击徽章 → 下拉三项可见（修改密码 / 用户管理 / 退出登录）
// 4. 点"修改密码" → emitViewAction open change-my-password-dialog 且下拉收起
// 5. 点"用户管理" → emitViewAction open user-management 且下拉收起
// 6. 点"退出登录"（web）→ rpcClient.logout（未公开的设计文档 §7 身份级：吊销会话 + 断开落登录页）
// 7. 点"退出登录"（desktop 本地）→ 保留既有 api.close 语义（关窗口，skipAuth 无凭据可吊销）
// 8. 下拉展开后点击外部（组件自治 document click 守卫）→ 收起

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

const mocks = vi.hoisted(() => ({
  // rpcClient.target 的可变源（组件经 getter 读取；各用例改写）
  target: 'admin' as string,
  // authState：真实实现为 reactive 对象，mock 提供同形状普通对象即可
  authState: { isAuthenticated: true },
  logout: vi.fn(),
  apiClose: vi.fn(),
  profiles: [
    { id: 'p-local', name: '本地', type: 'local' },
    { id: 'p-remote', name: '远程A', type: 'remote', url: 'ws://remote-a:9001' },
  ],
  activeId: 'p-local',
  isDesktop: false,
}))

vi.mock('@/api/client', () => ({
  rpcClient: {
    get target() {
      return mocks.target
    },
    logout: mocks.logout,
  },
  authState: mocks.authState,
}))

vi.mock('@/api/index', () => ({
  api: { close: mocks.apiClose },
}))

vi.mock('@/api/profiles', () => ({
  listProfiles: vi.fn(() => mocks.profiles.map((p) => ({ ...p }))),
  getActiveId: vi.fn(() => mocks.activeId),
}))

vi.mock('@/composables/useBoot', () => ({
  isDesktopMode: () => mocks.isDesktop,
}))

import UserMenu from '../UserMenu.vue'
import { onViewAction } from '@/composables/useEventBus'

/** 已挂载 wrapper 登记（afterEach 兜底卸载——组件 onMounted 会向 document
 *  注册 click 监听，不卸载会泄漏到后续用例造成级联误报） */
const mountedWrappers: Array<{ unmount: () => void }> = []
const viewActionSpy = vi.fn()
let unsubViewAction: (() => void) | null = null

function mountUserMenu() {
  const w = mount(UserMenu)
  mountedWrappers.push(w)
  return w
}

/** 点击用户下拉中的指定项 */
async function clickMenuItem(wrapper: ReturnType<typeof mountUserMenu>, label: string) {
  const item = wrapper.findAll('.user-menu-popup .submenu-item').find((i) => i.text() === label)
  if (!item) throw new Error(`未找到下拉项: ${label}`)
  await item.trigger('click')
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.target = 'admin'
  mocks.authState.isAuthenticated = true
  mocks.activeId = 'p-local'
  mocks.isDesktop = false
  unsubViewAction = onViewAction(viewActionSpy)
})

afterEach(() => {
  unsubViewAction?.()
  unsubViewAction = null
  mountedWrappers.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
})

describe('UserMenu 用户徽章与下拉', () => {
  it('登录后渲染徽章：含 👤 图标与当前用户名', () => {
    const wrapper = mountUserMenu()

    const badge = wrapper.find('.user-badge')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toContain('👤')
    expect(badge.text()).toContain('admin')
  })

  it('未登录（target 为空）不渲染徽章', () => {
    mocks.target = ''
    const wrapper = mountUserMenu()

    expect(wrapper.find('.user-menu').exists()).toBe(false)
    expect(wrapper.find('.user-badge').exists()).toBe(false)
  })

  it('未认证（isAuthenticated=false）不渲染徽章', () => {
    mocks.authState.isAuthenticated = false
    const wrapper = mountUserMenu()

    expect(wrapper.find('.user-menu').exists()).toBe(false)
    expect(wrapper.find('.user-badge').exists()).toBe(false)
  })

  it('点击徽章展开下拉：三项可见', async () => {
    const wrapper = mountUserMenu()
    expect(wrapper.find('.user-menu-popup').exists()).toBe(false)

    await wrapper.find('.user-badge').trigger('click')

    const popup = wrapper.find('.user-menu-popup')
    expect(popup.exists()).toBe(true)
    const labels = popup.findAll('.submenu-item').map((i) => i.text())
    expect(labels).toEqual(['修改密码', '用户管理', '退出登录'])
  })

  it('点"修改密码"：emitViewAction open change-my-password-dialog 且下拉收起', async () => {
    const wrapper = mountUserMenu()
    await wrapper.find('.user-badge').trigger('click')
    await clickMenuItem(wrapper, '修改密码')

    expect(viewActionSpy).toHaveBeenCalledWith({ viewId: 'change-my-password-dialog', action: 'open' })
    expect(wrapper.find('.user-menu-popup').exists()).toBe(false)
  })

  it('点"用户管理"：emitViewAction open user-management 且下拉收起', async () => {
    const wrapper = mountUserMenu()
    await wrapper.find('.user-badge').trigger('click')
    await clickMenuItem(wrapper, '用户管理')

    expect(viewActionSpy).toHaveBeenCalledWith({ viewId: 'user-management', action: 'open' })
    expect(wrapper.find('.user-menu-popup').exists()).toBe(false)
  })

  it('点"退出登录"（web）：rpcClient.logout（身份级：吊销会话+落登录页）且下拉收起', async () => {
    mocks.logout.mockResolvedValue(undefined)
    const wrapper = mountUserMenu()
    await wrapper.find('.user-badge').trigger('click')
    await clickMenuItem(wrapper, '退出登录')

    expect(mocks.logout).toHaveBeenCalledTimes(1)
    expect(mocks.apiClose).not.toHaveBeenCalled()
    expect(wrapper.find('.user-menu-popup').exists()).toBe(false)
  })

  it('点"退出登录"（desktop 本地）：保留既有 api.close 语义（关窗口）', async () => {
    mocks.isDesktop = true
    const wrapper = mountUserMenu()
    await wrapper.find('.user-badge').trigger('click')
    await clickMenuItem(wrapper, '退出登录')

    expect(mocks.apiClose).toHaveBeenCalledTimes(1)
    expect(mocks.logout).not.toHaveBeenCalled()
  })

  it('点"退出登录"（desktop 远程）：与 web 同构走 logout（不关整个 IDE 窗口）', async () => {
    mocks.isDesktop = true
    mocks.activeId = 'p-remote'
    mocks.logout.mockResolvedValue(undefined)
    const wrapper = mountUserMenu()
    await wrapper.find('.user-badge').trigger('click')
    await clickMenuItem(wrapper, '退出登录')

    expect(mocks.logout).toHaveBeenCalledTimes(1)
    expect(mocks.apiClose).not.toHaveBeenCalled()
  })

  it('下拉展开后点击外部（document click 守卫）：收起', async () => {
    const wrapper = mountUserMenu()
    await wrapper.find('.user-badge').trigger('click')
    expect(wrapper.find('.user-menu-popup').exists()).toBe(true)

    // 模拟点击组件外部（body）：自治 click 守卫应收起下拉
    document.body.click()
    await nextTick()

    expect(wrapper.find('.user-menu-popup').exists()).toBe(false)
  })
})
