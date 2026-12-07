import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import ActivityIconBar from '../ActivityIconBar.vue'
import { emitViewAction } from '@/composables/useEventBus'
import { menuState, _resetContextMenuServiceForTest } from '@/composables/useContextMenuService'

vi.mock('@/composables/useEventBus', () => ({ emitViewAction: vi.fn(), emitCmdAction: vi.fn() }))
vi.mock('@/composables/usePluginManager', () => ({
  usePluginManager: () => ({ getPluginsForBar: () => [], activatePlugin: vi.fn() }),
}))

const activeViews = { left: null, right: null, bottomLeft: null, bottomRight: null }

// ── ResizeObserver stub：组件容量测量依赖 RO，jsdom 没有；fire() 手动注入栏高 ──

class MockResizeObserver {
  static instances: MockResizeObserver[] = []
  private cb: (entries: { contentRect: { height: number } }[]) => void
  constructor(cb: (entries: { contentRect: { height: number } }[]) => void) {
    this.cb = cb
    MockResizeObserver.instances.push(this)
  }
  fire(height: number) {
    this.cb([{ contentRect: { height } }])
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe('icon bar 三段语法', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    _resetContextMenuServiceForTest()
    MockResizeObserver.instances.length = 0
    vi.stubGlobal('ResizeObserver', MockResizeObserver)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('右栏 view:settings:main → open 到 main（非 toggle）', async () => {
    const wrapper = mount(ActivityIconBar, { props: { side: 'right', activeViews } })
    const btn = wrapper.findAll('.icon-btn').find((b) => b.attributes('title') === '设置')!
    await btn.trigger('click')
    expect(emitViewAction).toHaveBeenCalledWith({ viewId: 'settings', action: 'open', target: 'main' })
  })

  it('右栏 view:structure → toggle 到 right', async () => {
    const wrapper = mount(ActivityIconBar, { props: { side: 'right', activeViews } })
    const btn = wrapper.findAll('.icon-btn').find((b) => b.attributes('title') === '结构')!
    await btn.trigger('click')
    expect(emitViewAction).toHaveBeenCalledWith({ viewId: 'structure', action: 'toggle', target: 'right' })
  })

  it('左栏 view:project-panel → toggle 到 left', async () => {
    const wrapper = mount(ActivityIconBar, { props: { side: 'left', activeViews } })
    const btn = wrapper.findAll('.icon-btn').find((b) => b.attributes('title') === '项目')!
    await btn.trigger('click')
    expect(emitViewAction).toHaveBeenCalledWith({ viewId: 'project-panel', action: 'toggle', target: 'left' })
  })
})

describe('icon bar 溢出', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    _resetContextMenuServiceForTest()
    MockResizeObserver.instances.length = 0
    vi.stubGlobal('ResizeObserver', MockResizeObserver)
  })
  afterEach(() => vi.unstubAllGlobals())

  /** 栏高 200 → 容量 floor((200-21)/34)=5：左栏 7+4 → 上组可见 0（全收起）、下组保全 4 */
  async function mountLeftWithHeight(height: number) {
    const wrapper = mount(ActivityIconBar, { props: { side: 'left', activeViews } })
    MockResizeObserver.instances[MockResizeObserver.instances.length - 1]!.fire(height)
    await nextTick()
    return wrapper
  }

  it('未测量（无 RO 回调）→ 不溢出，行为与旧版一致', async () => {
    const wrapper = mount(ActivityIconBar, { props: { side: 'left', activeViews } })
    expect(wrapper.findAll('.icon-bar-top .icon-btn')).toHaveLength(8)
    expect(wrapper.findAll('.overflow-btn')).toHaveLength(0)
  })

  it('矮高度：上组收进 ⋯，下组优先保全', async () => {
    const wrapper = await mountLeftWithHeight(200)
    // 上组只剩 ⋯（7 项全收起：容量 5 - 下组 4 - 按钮 1 = 0）
    const topBtns = wrapper.findAll('.icon-bar-top .icon-btn')
    expect(topBtns).toHaveLength(1)
    expect(topBtns[0].classes()).toContain('overflow-btn')
    // 下组 4 项全可见且无 ⋯
    expect(
      wrapper.findAll('.icon-bar-bottom .icon-btn').map((b) => b.attributes('title')),
    ).toEqual(['终端', '问题', '输出', '测试'])
  })

  it('中等高度：上组部分可见（容量 8 → 可见 3 + ⋯）', async () => {
    const wrapper = await mountLeftWithHeight(294) // floor((294-21)/34) = 8
    expect(
      wrapper.findAll('.icon-bar-top .icon-btn:not(.overflow-btn)').map((b) => b.attributes('title')),
    ).toEqual(['项目', '搜索', '收藏夹'])
    expect(wrapper.findAll('.icon-bar-top .overflow-btn')).toHaveLength(1)
  })

  it('⋯ 点击 → 菜单列出收起项，选中项执行原点击语义', async () => {
    const wrapper = await mountLeftWithHeight(200)
    await wrapper.find('.icon-bar-top .overflow-btn').trigger('click')
    expect(menuState.value).not.toBeNull()
    const labels = menuState.value!.items.map((i) => i.label)
    expect(labels).toEqual(['项目', '搜索', '收藏夹', '数据库', '插件', '插件系统', '贡献点', '用户'])
    // 菜单项 onSelect 复用条目点击：用户 → toggle user-management 到 left
    const item = menuState.value!.items.find((i) => i.label === '用户')!
    item.onSelect!()
    expect(emitViewAction).toHaveBeenCalledWith({ viewId: 'user-management', action: 'toggle', target: 'left' })
  })

  it('激活态透传：收起项激活时 ⋯ 高亮', async () => {
    const wrapper = await mountLeftWithHeight(200)
    expect(wrapper.find('.icon-bar-top .overflow-btn').classes()).not.toContain('active')
    await wrapper.setProps({ activeViews: { ...activeViews, left: 'user-management' } })
    expect(wrapper.find('.icon-bar-top .overflow-btn').classes()).toContain('active')
  })

  it('极端矮窗口（容量 1）：单 ⋯ 收起全部', async () => {
    const wrapper = await mountLeftWithHeight(50) // floor((50-21)/34) = 0 → max(1,·) = 1
    expect(wrapper.findAll('.icon-btn:not(.overflow-btn)')).toHaveLength(0)
    expect(wrapper.findAll('.overflow-btn')).toHaveLength(1)
    await wrapper.find('.overflow-btn').trigger('click')
    expect(menuState.value!.items).toHaveLength(12)
  })

  it('右栏溢出镜像：菜单开在栏左侧（x 不越界）', async () => {
    const wrapper = mount(ActivityIconBar, { props: { side: 'right', activeViews } })
    MockResizeObserver.instances[MockResizeObserver.instances.length - 1]!.fire(200)
    await nextTick()
    expect(wrapper.findAll('.icon-bar-top .overflow-btn')).toHaveLength(1)
    await wrapper.find('.icon-bar-top .overflow-btn').trigger('click')
    expect(menuState.value).not.toBeNull()
    expect(menuState.value!.items.map((i) => i.label)).toContain('结构')
    // jsdom rect 全 0：x = max(0, 0-204) = 0，不出现负坐标
    expect(menuState.value!.x).toBe(0)
  })
})
