// InstanceSwitcher 单测（自 TitleBar.spec.ts 迁移：未公开的设计文档 §7 实例切换器）
// 覆盖：
// 1. 实例徽章：activeProfile 名（local=「本地」/ remote=profile 名）
// 2. 实例下拉：全部 profile + 管理连接…，当前项打勾；点其它 = setActive + reload
// 3. 点当前实例：收起下拉，不 setActive / reload
// 4. 下拉展开后点击外部（组件自治 document click 守卫）→ 收起
// 5. 管理连接 Dialog：新增（名称/地址）→ saveProfile；active 删除按钮禁用；
//    非 active 删除 → removeProfile；重命名保留 id/url；关闭按钮收起

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

const mocks = vi.hoisted(() => ({
  profiles: [
    { id: 'p-local', name: '本地', type: 'local' },
    { id: 'p-remote', name: '远程A', type: 'remote', url: 'ws://remote-a:9001' },
  ],
  activeId: 'p-local',
  setActive: vi.fn(),
  saveProfile: vi.fn(),
  removeProfile: vi.fn(),
  reloadApp: vi.fn(),
}))

vi.mock('@/api/profiles', () => ({
  listProfiles: vi.fn(() => mocks.profiles.map((p) => ({ ...p }))),
  getActiveId: vi.fn(() => mocks.activeId),
  setActive: mocks.setActive,
  saveProfile: mocks.saveProfile,
  removeProfile: mocks.removeProfile,
}))

vi.mock('@/composables/useBoot', () => ({
  reloadApp: mocks.reloadApp,
}))

import InstanceSwitcher from '../InstanceSwitcher.vue'

/** 已挂载 wrapper 登记（afterEach 兜底卸载——组件 onMounted 会向 document
 *  注册 click 监听，不卸载会泄漏到后续用例造成级联误报） */
const mountedWrappers: Array<{ unmount: () => void }> = []

function mountSwitcher() {
  const w = mount(InstanceSwitcher)
  mountedWrappers.push(w)
  return w
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.activeId = 'p-local'
})

afterEach(() => {
  mountedWrappers.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
})

describe('InstanceSwitcher 实例切换', () => {
  it('实例徽章显示 activeProfile 名（local →「本地」）', () => {
    const wrapper = mountSwitcher()

    const badge = wrapper.find('.instance-badge')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toContain('本地')
  })

  it('实例徽章显示 activeProfile 名（remote → profile 名）', () => {
    mocks.activeId = 'p-remote'
    const wrapper = mountSwitcher()

    expect(wrapper.find('.instance-badge').text()).toContain('远程A')
  })

  it('点击徽章展开下拉：全部 profile + 管理连接…，当前项打勾', async () => {
    const wrapper = mountSwitcher()
    expect(wrapper.find('.instance-menu-popup').exists()).toBe(false)

    await wrapper.find('.instance-badge').trigger('click')

    const popup = wrapper.find('.instance-menu-popup')
    expect(popup.exists()).toBe(true)
    const items = popup.findAll('.submenu-item')
    expect(items.length).toBe(3)
    // 当前项（local）名后带 ✓ 勾选标记
    expect(items[0].text()).toContain('本地')
    expect(items[0].find('.instance-check').exists()).toBe(true)
    expect(items[1].text()).toContain('远程A')
    expect(items[1].find('.instance-check').exists()).toBe(false)
    expect(items[2].text()).toContain('管理连接')
  })

  it('点其它实例：setActive(id) + reloadApp（连接级切换，不吊销 token）', async () => {
    const wrapper = mountSwitcher()
    await wrapper.find('.instance-badge').trigger('click')

    const item = wrapper.findAll('.instance-menu-popup .submenu-item').find((i) => i.text() === '远程A')!
    await item.trigger('click')

    expect(mocks.setActive).toHaveBeenCalledWith('p-remote')
    expect(mocks.reloadApp).toHaveBeenCalledTimes(1)
  })

  it('点当前实例：收起下拉，不 setActive / reload', async () => {
    const wrapper = mountSwitcher()
    await wrapper.find('.instance-badge').trigger('click')

    // 当前项（local，带 ✓ 勾选标记）——按首个下拉项定位
    const item = wrapper.findAll('.instance-menu-popup .submenu-item')[0]
    await item.trigger('click')

    expect(mocks.setActive).not.toHaveBeenCalled()
    expect(mocks.reloadApp).not.toHaveBeenCalled()
    expect(wrapper.find('.instance-menu-popup').exists()).toBe(false)
  })

  it('实例下拉展开后点击外部：收起', async () => {
    const wrapper = mountSwitcher()
    await wrapper.find('.instance-badge').trigger('click')
    expect(wrapper.find('.instance-menu-popup').exists()).toBe(true)

    document.body.click()
    await nextTick()

    expect(wrapper.find('.instance-menu-popup').exists()).toBe(false)
  })
})

describe('InstanceSwitcher 管理连接 Dialog', () => {
  /** 展开实例下拉 → 点「管理连接…」 */
  async function openManage(wrapper: ReturnType<typeof mountSwitcher>) {
    await wrapper.find('.instance-badge').trigger('click')
    const item = wrapper.findAll('.instance-menu-popup .submenu-item').find((i) => i.text() === '管理连接…')!
    await item.trigger('click')
    await nextTick()
  }

  /** 管理连接 Dialog 里的操作按钮（按文本定位） */
  function manageBtn(wrapper: ReturnType<typeof mountSwitcher>, label: string) {
    const btn = wrapper.findAll('.manage-dialog button').find((b) => b.text() === label)
    if (!btn) throw new Error(`管理 Dialog 未找到按钮: ${label}`)
    return btn
  }

  /** 管理连接 Dialog 里的 profile 行（按名称定位） */
  function manageRow(wrapper: ReturnType<typeof mountSwitcher>, name: string) {
    const row = wrapper.findAll('.manage-row').find((r) => r.find('.manage-name').text() === name)
    if (!row) throw new Error(`管理 Dialog 未找到 profile 行: ${name}`)
    return row
  }

  it('点「管理连接…」打开 Dialog：列出全部 profile（local 标注本机）', async () => {
    const wrapper = mountSwitcher()
    await openManage(wrapper)

    expect(wrapper.find('.manage-dialog').exists()).toBe(true)
    expect(wrapper.text()).toContain('管理连接')
    expect(manageRow(wrapper, '本地').text()).toContain('本机')
    expect(manageRow(wrapper, '远程A').text()).toContain('ws://remote-a:9001')
  })

  it('新增：填名称/地址 → saveProfile({type:"remote", url})，列表刷新', async () => {
    const wrapper = mountSwitcher()
    await openManage(wrapper)

    const inputs = wrapper.findAll('.manage-add .manage-input')
    await inputs[0].setValue('远程B')
    await inputs[1].setValue('ws://remote-b:9001')
    await manageBtn(wrapper, '添加').trigger('click')

    expect(mocks.saveProfile).toHaveBeenCalledWith(
      expect.objectContaining({ name: '远程B', type: 'remote', url: 'ws://remote-b:9001' }),
    )
  })

  it('新增：名称/地址缺一不可（按钮禁用，不 saveProfile）', async () => {
    const wrapper = mountSwitcher()
    await openManage(wrapper)

    const inputs = wrapper.findAll('.manage-add .manage-input')
    await inputs[0].setValue('远程B')
    // 地址留空 → 添加按钮 disabled
    expect(manageBtn(wrapper, '添加').attributes('disabled')).toBeDefined()
    expect(mocks.saveProfile).not.toHaveBeenCalled()
  })

  it('active profile 删除按钮禁用（当前连接的实例不可删）', async () => {
    const wrapper = mountSwitcher()
    await openManage(wrapper)

    const delBtn = manageRow(wrapper, '本地').findAll('button').find((b) => b.text() === '删除')!
    expect(delBtn.attributes('disabled')).toBeDefined()
    expect(mocks.removeProfile).not.toHaveBeenCalled()
  })

  it('非 active profile 删除：removeProfile(id)', async () => {
    const wrapper = mountSwitcher()
    await openManage(wrapper)

    const delBtn = manageRow(wrapper, '远程A').findAll('button').find((b) => b.text() === '删除')!
    expect(delBtn.attributes('disabled')).toBeUndefined()
    await delBtn.trigger('click')

    expect(mocks.removeProfile).toHaveBeenCalledWith('p-remote')
  })

  it('重命名：进入编辑态 → 输入新名 → saveProfile 保留 id/url', async () => {
    const wrapper = mountSwitcher()
    await openManage(wrapper)

    await manageRow(wrapper, '远程A').findAll('button').find((b) => b.text() === '重命名')!.trigger('click')
    const input = wrapper.find('.manage-row .manage-input')
    await input.setValue('远程A-新名')
    await manageBtn(wrapper, '确定').trigger('click')

    expect(mocks.saveProfile).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'p-remote', name: '远程A-新名', url: 'ws://remote-a:9001' }),
    )
  })

  it('关闭按钮：Dialog 收起', async () => {
    const wrapper = mountSwitcher()
    await openManage(wrapper)
    expect(wrapper.find('.manage-dialog').exists()).toBe(true)

    await manageBtn(wrapper, '关闭').trigger('click')
    expect(wrapper.find('.manage-dialog').exists()).toBe(false)
  })
})
