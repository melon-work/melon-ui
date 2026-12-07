// ScopeSwitcher（Water 会话范围切换器，titleBar.areas.right 自治组件）测试：
// 状态单源 useWater().sessionScope；点击切换 → setSessionScope + refreshSessions；
// active 态随 scope 变化；waterSessionScope 上下文键上行
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'

// 隔离真实 useWater（避免订阅链与后端调用）
const sessionScope = ref<'project' | 'all'>('project')
const mockSetSessionScope = vi.fn((v: 'project' | 'all') => {
  sessionScope.value = v
})
const mockRefreshSessions = vi.fn().mockResolvedValue(undefined)
const mockEnsureSubscribed = vi.fn()
const mockRefreshPendingApprovals = vi.fn().mockResolvedValue(undefined)

vi.mock('@/composables/useWater', () => ({
  useWater: () => ({
    sessionScope,
    setSessionScope: mockSetSessionScope,
    refreshSessions: mockRefreshSessions,
    refreshPendingApprovals: mockRefreshPendingApprovals,
    ensureSubscribed: mockEnsureSubscribed,
  }),
}))

import ScopeSwitcher from '@/views/water/ScopeSwitcher.vue'
import { snapshot as contextKeysSnapshot, _resetContextKeysForTest } from '@/composables/useContextKeys'

beforeEach(() => {
  sessionScope.value = 'project'
  mockSetSessionScope.mockClear()
  mockRefreshSessions.mockClear().mockResolvedValue(undefined)
  mockEnsureSubscribed.mockClear()
  _resetContextKeysForTest()
})

describe('ScopeSwitcher', () => {
  it('默认渲染项目/全部两按钮，active 态跟随 sessionScope', () => {
    const wrapper = mount(ScopeSwitcher)
    const btns = wrapper.findAll('.scope-btn')
    expect(btns).toHaveLength(2)
    expect(btns[0].text()).toBe('项目')
    expect(btns[1].text()).toBe('全部')
    expect(btns[0].classes()).toContain('active')
    expect(btns[1].classes()).not.toContain('active')
    wrapper.unmount()
  })

  it('点击「全部」：setSessionScope + refreshSessions，active 态迁移', async () => {
    const wrapper = mount(ScopeSwitcher)
    await wrapper.findAll('.scope-btn')[1].trigger('click')

    expect(mockSetSessionScope).toHaveBeenCalledWith('all')
    expect(mockRefreshSessions).toHaveBeenCalledTimes(1)
    const btns = wrapper.findAll('.scope-btn')
    expect(btns[1].classes()).toContain('active')
    expect(btns[0].classes()).not.toContain('active')
    wrapper.unmount()
  })

  it('点击当前已激活的 scope：不触发切换与刷新（幂等守卫）', async () => {
    const wrapper = mount(ScopeSwitcher)
    await wrapper.findAll('.scope-btn')[0].trigger('click')

    expect(mockSetSessionScope).not.toHaveBeenCalled()
    expect(mockRefreshSessions).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('refreshSessions 失败：console.error 吞掉不抛出（切换本身已生效）', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRefreshSessions.mockRejectedValue(new Error('network'))
    const wrapper = mount(ScopeSwitcher)
    await wrapper.findAll('.scope-btn')[1].trigger('click')

    expect(mockSetSessionScope).toHaveBeenCalledWith('all')
    expect(errSpy).toHaveBeenCalled()
    expect(wrapper.findAll('.scope-btn')[1].classes()).toContain('active')
    errSpy.mockRestore()
    wrapper.unmount()
  })

  it('挂载即上行 waterSessionScope 上下文键（面板未挂载时维持键存在）', () => {
    const wrapper = mount(ScopeSwitcher)
    expect(contextKeysSnapshot().waterSessionScope).toBe('project')
    wrapper.unmount()
  })
})
