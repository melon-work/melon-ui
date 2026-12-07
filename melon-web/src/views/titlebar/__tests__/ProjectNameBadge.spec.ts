// ProjectNameBadge 单测（项目名徽标 + 最近项目下拉切换，worktree feat/titlebar-project-switcher）
// 覆盖：
// 1. project-name-update 事件（name 非空）→ 徽标渲染项目名；name 空 → 徽章常驻回落"最近项目"
// 1b. 无项目状态点徽标 → 下拉可切换最近项目（全部行可移除、无当前 ✓）
// 2. 点徽标 → 下拉展开：getRecent 拉取 + "最近项目"行 + "打开项目…"入口
// 3. 当前项目（广播 rootPath）行显示 ✓ 且无移除按钮；其余行有移除按钮
// 4. 点非当前项目 → emit workspace:load {rootPath, restore:true} 且下拉收起
// 5. 点当前项目 → 仅收起，不发 workspace:load
// 6. 点"打开项目…" → emitViewAction open open-folder-dialog 且收起
// 7. 点移除 × → workspaceApi.removeRecent + 行从列表消失（不重拉 getRecent）
// 8. 下拉展开后点击外部（document click 守卫）→ 收起
// 9. getRecent 失败 → 空态提示，不崩溃

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'

const mocks = vi.hoisted(() => ({
  getRecent: vi.fn(),
  removeRecent: vi.fn(),
}))

vi.mock('@/api/workspace', () => ({
  workspaceApi: {
    getRecent: mocks.getRecent,
    removeRecent: mocks.removeRecent,
  },
}))

// 真实事件总线（不 mock useEventBus）：project-name-update 驱动组件、
// workspace:load / view-action 用 spy 收口，与 UserMenu.spec 同模式
import ProjectNameBadge from '../ProjectNameBadge.vue'
import { on, emit, onViewAction } from '@/composables/useEventBus'

const RECENT_FIXTURE = {
  projects: [
    { path: 'E:\\work\\melon', name: 'melon', lastOpened: Date.now() },
    { path: 'E:\\work\\demo', name: 'demo', lastOpened: Date.now() - 86400000 },
    { path: 'E:\\work\\tools', name: 'tools', lastOpened: Date.now() - 172800000 },
  ],
}

/** 已挂载 wrapper 登记（afterEach 兜底卸载——组件 onMounted 会向 document
 *  注册 click 监听，不卸载会泄漏到后续用例造成级联误报） */
const mountedWrappers: Array<{ unmount: () => void }> = []
const workspaceLoadSpy = vi.fn()
const viewActionSpy = vi.fn()
let unsubWorkspaceLoad: (() => void) | null = null
let unsubViewAction: (() => void) | null = null

function mountBadge() {
  const w = mount(ProjectNameBadge)
  mountedWrappers.push(w)
  return w
}

/** 广播项目名并展开下拉（点击徽标 + 等 getRecent 落定） */
async function openMenu(wrapper: ReturnType<typeof mountBadge>) {
  emit('project-name-update', { name: 'melon', rootPath: 'E:\\work\\melon' })
  await nextTick()
  await wrapper.find('.badge-trigger').trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getRecent.mockResolvedValue({ projects: RECENT_FIXTURE.projects.map((p) => ({ ...p })) })
  unsubWorkspaceLoad = on('workspace:load', workspaceLoadSpy)
  unsubViewAction = onViewAction(viewActionSpy)
})

afterEach(() => {
  unsubWorkspaceLoad?.()
  unsubWorkspaceLoad = null
  unsubViewAction?.()
  unsubViewAction = null
  mountedWrappers.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
})

describe('ProjectNameBadge 徽标渲染', () => {
  it('初始（无项目）→ 徽章常驻并回落显示"最近项目"', async () => {
    const wrapper = mountBadge()
    await nextTick()

    expect(wrapper.find('.project-name-badge').exists()).toBe(true)
    expect(wrapper.find('.project-name').text()).toBe('最近项目')
    expect(wrapper.find('.badge-caret').exists()).toBe(true)
  })

  it('project-name-update（name 非空）→ 渲染项目名与下拉箭头', async () => {
    const wrapper = mountBadge()

    emit('project-name-update', { name: 'melon', rootPath: 'E:\\work\\melon' })
    await nextTick()

    expect(wrapper.find('.project-name').text()).toBe('melon')
    expect(wrapper.find('.badge-caret').exists()).toBe(true)
  })

  it('project-name-update（name 空，关项目/登出）→ 徽章保留并回落"最近项目"', async () => {
    const wrapper = mountBadge()
    emit('project-name-update', { name: 'melon', rootPath: 'E:\\work\\melon' })
    await nextTick()
    expect(wrapper.find('.project-name').text()).toBe('melon')

    emit('project-name-update', { name: '', rootPath: '' })
    await nextTick()
    expect(wrapper.find('.project-name-badge').exists()).toBe(true)
    expect(wrapper.find('.project-name').text()).toBe('最近项目')
  })
})

describe('ProjectNameBadge 最近项目下拉', () => {
  it('点徽标展开下拉：拉取 getRecent + 三项目行 + 打开项目…', async () => {
    const wrapper = mountBadge()
    expect(wrapper.find('.project-menu-popup').exists()).toBe(false)

    await openMenu(wrapper)

    expect(mocks.getRecent).toHaveBeenCalledTimes(1)
    const popup = wrapper.find('.project-menu-popup')
    expect(popup.exists()).toBe(true)
    const names = popup.findAll('.recent-row .recent-name').map((i) => i.text())
    expect(names).toEqual(['melon', 'demo', 'tools'])
    const items = popup.findAll('.submenu-item')
    expect(items[items.length - 1]?.text()).toContain('打开项目…')
  })

  it('无项目状态：下拉全部行可移除且无当前 ✓，点行仍发 workspace:load', async () => {
    const wrapper = mountBadge()
    await wrapper.find('.badge-trigger').trigger('click')
    await flushPromises()

    const rows = wrapper.findAll('.recent-row')
    expect(rows.length).toBe(3)
    for (const row of rows) {
      expect(row.find('.current-check').exists()).toBe(false)
      expect(row.find('.recent-remove').exists()).toBe(true)
    }

    await rows[0].trigger('click')
    expect(workspaceLoadSpy).toHaveBeenCalledWith({ rootPath: 'E:\\work\\melon', restore: true })
  })

  it('当前项目行显示 ✓ 且无移除按钮；其余行有移除按钮', async () => {
    const wrapper = mountBadge()
    await openMenu(wrapper)

    const rows = wrapper.findAll('.recent-row')
    expect(rows[0].find('.current-check').exists()).toBe(true)
    expect(rows[0].find('.recent-remove').exists()).toBe(false)
    expect(rows[1].find('.current-check').exists()).toBe(false)
    expect(rows[1].find('.recent-remove').exists()).toBe(true)
  })

  it('点非当前项目：emit workspace:load {rootPath, restore:true} 且下拉收起', async () => {
    const wrapper = mountBadge()
    await openMenu(wrapper)

    const rows = wrapper.findAll('.recent-row')
    await rows[1].trigger('click')

    expect(workspaceLoadSpy).toHaveBeenCalledWith({ rootPath: 'E:\\work\\demo', restore: true })
    expect(wrapper.find('.project-menu-popup').exists()).toBe(false)
  })

  it('点当前项目：仅收起，不发 workspace:load', async () => {
    const wrapper = mountBadge()
    await openMenu(wrapper)

    await wrapper.findAll('.recent-row')[0].trigger('click')

    expect(workspaceLoadSpy).not.toHaveBeenCalled()
    expect(wrapper.find('.project-menu-popup').exists()).toBe(false)
  })

  it('点"打开项目…"：emitViewAction open open-folder-dialog 且收起', async () => {
    const wrapper = mountBadge()
    await openMenu(wrapper)

    const item = wrapper.findAll('.submenu-item').find((i) => i.text().includes('打开项目'))
    await item!.trigger('click')

    expect(viewActionSpy).toHaveBeenCalledWith({ viewId: 'open-folder-dialog', action: 'open' })
    expect(wrapper.find('.project-menu-popup').exists()).toBe(false)
  })

  it('点移除 ×：removeRecent 调用 + 行消失（不重拉 getRecent）', async () => {
    const wrapper = mountBadge()
    await openMenu(wrapper)
    expect(wrapper.findAll('.recent-row').length).toBe(3)

    mocks.removeRecent.mockResolvedValue({ removed: 1, projects: [] })
    await wrapper.findAll('.recent-row')[2].find('.recent-remove').trigger('click')
    await flushPromises()

    expect(mocks.removeRecent).toHaveBeenCalledWith('E:\\work\\tools')
    expect(wrapper.findAll('.recent-row').length).toBe(2)
    expect(mocks.getRecent).toHaveBeenCalledTimes(1)
  })

  it('下拉展开后点击外部（document click 守卫）：收起', async () => {
    const wrapper = mountBadge()
    await openMenu(wrapper)
    expect(wrapper.find('.project-menu-popup').exists()).toBe(true)

    document.body.click()
    await nextTick()

    expect(wrapper.find('.project-menu-popup').exists()).toBe(false)
  })

  it('getRecent 失败：显示空态不崩溃', async () => {
    mocks.getRecent.mockRejectedValue(new Error('rpc down'))
    const wrapper = mountBadge()
    await openMenu(wrapper)

    expect(wrapper.find('.recent-hint').text()).toContain('暂无最近项目')
    expect(wrapper.findAll('.recent-row').length).toBe(0)
  })
})
