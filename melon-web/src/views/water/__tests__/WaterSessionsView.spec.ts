import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import ContextMenuHost from '@/components/ContextMenuHost.vue'

// Mock useWater：列表数据源（三命令流已迁 #water-session manifest 贡献——
// 执行器/RPC 语义在 usePluginManager.spec 批1 describe 覆盖，本文件只测视图侧契约）
const mocks = vi.hoisted(() => ({
  sessions: undefined as unknown,
  sessionScope: undefined as unknown,
  setSessionScope: undefined as unknown,
  newSession: undefined as unknown,
  rootPath: undefined as unknown,
  generatingOf: undefined as unknown,
  draftSession: undefined as unknown,
  startDraft: undefined as unknown,
}))

vi.mock('@/composables/useWater', () => ({
  useWater: () => ({
    sessions: mocks.sessions,
    // 工作会话模式新增面：视图开关（缺省 project；测试置 'all' 走分组分支）
    sessionScope: mocks.sessionScope ?? ref('project'),
    setSessionScope: mocks.setSessionScope ?? vi.fn(),
    rootPath: mocks.rootPath ?? ref('D:/mock'),
    panelRoot: ref('D:/mock'),
    pendingApprovals: ref([]),
    // M3：状态点数据源 = execution 摘要派生视图（generatingOf，接口形状不变）
    generatingOf: mocks.generatingOf ?? (() => false),
    ensureSubscribed: vi.fn(),
    refreshSessions: vi.fn().mockResolvedValue(undefined),
    refreshPendingApprovals: vi.fn().mockResolvedValue(undefined),
    newSession: mocks.newSession ?? vi.fn(),
    openSessionTab: vi.fn(),
    rename: vi.fn(),
    fork: vi.fn(),
    remove: vi.fn(),
    openedSessionIds: ref(new Set<string>()),
    activeSessionId: ref(''),
    // 懒创建草稿面：新建零 RPC（首次发送才 materialize），草稿行随 draftSession 生灭
    DRAFT_ID: 'draft',
    draftSession: mocks.draftSession ?? ref(null),
    startDraft: mocks.startDraft ?? vi.fn(),
  }),
}))

import { onCmdAction, emitPanelAction } from '@/composables/useEventBus'
import { closeMenu, menuState } from '@/composables/useContextMenuService'
import {
  _resetContextMenuRegistryForTest,
  addContribution as addMenuContribution,
} from '@/composables/useContextMenuRegistry'
import { registerCommand, unregisterCommand } from '@/composables/useCommandRegistry'
import { _resetContextKeysForTest } from '@/composables/useContextKeys'
import WaterSessionsView from '../WaterSessionsView.vue'

const TestHost = defineComponent({
  components: { WaterSessionsView, ContextMenuHost },
  template: '<div><WaterSessionsView /><ContextMenuHost /></div>',
})

const s1 = { sessionId: 'ws-1', title: '会话一', createdAt: 100, lastActiveAt: 300 }
const s2 = { sessionId: 'ws-2', title: '会话二', createdAt: 200, lastActiveAt: 100 }

const mounted: VueWrapper[] = []
let unsubBus: (() => void) | null = null
const cmdActions: { cmd: string; params?: Record<string, any> }[] = []

function mountView(): VueWrapper {
  const w = mount(TestHost, { attachTo: document.body })
  mounted.push(w)
  return w
}

/** 种子 #water-session 会话菜单（镜像 manifest ui.contextMenus 贡献） */
function seedWaterSessionMenu() {
  const cmds: [string, string][] = [
    ['renameSession', '重命名会话'],
    ['forkSession', '⎇ 分叉新会话'],
    ['deleteSession', '删除会话'],
  ]
  for (const [id, title] of cmds) {
    registerCommand({ id: `#water-session/${id}`, label: title, handlerType: 'action', source: '#water-session' })
  }
  // 贡献条目用全名命令 id（usePluginManager apply 路径同款拼法；短名会撞
  // commands.json 的 ai 域同名命令）
  addMenuContribution('#water-session', {
    'view/water-sessions/item/context': [
      { command: '#water-session/renameSession', group: '0_modify' },
      { command: '#water-session/forkSession', group: '1_session' },
      { command: '#water-session/deleteSession', group: '2_danger' },
    ],
  })
}

function menuLabels(): string[] {
  return Array.from(document.querySelectorAll('.ctx-item .ctx-item-label')).map(
    (el) => el.textContent ?? '',
  )
}

async function rightClickSession(wrapper: VueWrapper, index: number) {
  const items = wrapper.findAll('.session-item')
  expect(items.length).toBeGreaterThan(index)
  await items[index].trigger('contextmenu')
  await flushPromises()
}

beforeEach(() => {
  mocks.sessions = ref([s2, s1])
  mocks.sessionScope = undefined // 缺省 project（视图内 ref 兜底）
  mocks.newSession = vi.fn().mockResolvedValue('ws-new')
  mocks.startDraft = vi.fn()
  mocks.draftSession = undefined // 缺省 ref(null)（无草稿临时行）
  mocks.rootPath = undefined // 缺省 D:/mock
  mocks.generatingOf = undefined // 缺省恒 false（execution 状态点用例自行注入）
  closeMenu()
  _resetContextMenuRegistryForTest()
  _resetContextKeysForTest()
  seedWaterSessionMenu()
  cmdActions.length = 0
  unsubBus = onCmdAction((p) => cmdActions.push(p))
})

afterEach(() => {
  closeMenu()
  while (mounted.length) mounted.pop()?.unmount()
  for (const id of ['renameSession', 'forkSession', 'deleteSession']) {
    unregisterCommand(`#water-session/${id}`)
  }
  unsubBus?.()
  unsubBus = null
})

describe('WaterSessionsView - 会话右键（批1 UI 贡献迁移后）', () => {
  it('菜单来自插件贡献：重命名会话 / ⎇ 分叉新会话 / 删除会话', async () => {
    const wrapper = mountView()
    await rightClickSession(wrapper, 0)
    expect(menuLabels()).toEqual(['重命名会话', '⎇ 分叉新会话', '删除会话'])
  })

  it('args 契约 { sessionId, title }：title 供 ${context.title} 模板（预填/文案）', async () => {
    const wrapper = mountView()
    await rightClickSession(wrapper, 0) // ws-1（lastActiveAt 倒序在前）
    expect(menuState.value?.args).toEqual({ sessionId: 'ws-1', title: '会话一' })
    await rightClickSession(wrapper, 1)
    expect(menuState.value?.args).toEqual({ sessionId: 'ws-2', title: '会话二' })
  })

  it('点菜单项 → cmd-action 携插件全名命令与 args（执行器接管后续）', async () => {
    const wrapper = mountView()
    await rightClickSession(wrapper, 0)
    const el = Array.from(document.querySelectorAll('.ctx-item')).find(
      (n) => n.querySelector('.ctx-item-label')?.textContent === '删除会话',
    )!
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()
    expect(cmdActions).toEqual([
      { cmd: '#water-session/deleteSession', params: { args: { sessionId: 'ws-1', title: '会话一' } } },
    ])
  })

  it('无插件贡献时右键为空菜单抑制（批1 迁移后无静态回退）', async () => {
    const wrapper = mountView()
    // 撤销种子（模拟插件 Stopped/Unloaded 后菜单贡献移除）
    for (const id of ['renameSession', 'forkSession', 'deleteSession']) {
      unregisterCommand(`#water-session/${id}`)
    }
    _resetContextMenuRegistryForTest()
    await rightClickSession(wrapper, 0)
    expect(menuState.value).toBeNull()
    expect(menuLabels()).toEqual([])
  })
})


// ── 工作会话模式：全部视图分组 + 无目录新建 ──

describe('WaterSessionsView - 工作会话模式（全部视图/无目录新建）', () => {
  const sA1 = { sessionId: 'wa-1', title: '项目A·一', rootPath: 'D:/projA', createdAt: 1, lastActiveAt: 300 }
  const sA2 = { sessionId: 'wa-2', title: '项目A·二', rootPath: 'D:/projA', createdAt: 1, lastActiveAt: 100 }
  const sB1 = { sessionId: 'wb-1', title: '项目B·一', rootPath: 'E:/projB', createdAt: 1, lastActiveAt: 200 }
  const sNone = { sessionId: 'wn-1', title: '办公会话', rootPath: '', createdAt: 1, lastActiveAt: 400 }

  it('全部视图：按会话目录分组，无目录独立组，组间按最新活跃倒序', async () => {
    mocks.sessions = ref([sA2, sNone, sB1, sA1])
    mocks.sessionScope = ref('all')
    const wrapper = mountView()
    await flushPromises()
    const groups = wrapper.findAll('.sgroup')
    expect(groups.length).toBe(3)
    const names = groups.map((g) => g.find('.sgroup-name').text())
    // 组序：无目录组（最新 400）> 项目A（300）> 项目B（200）；组名=目录尾段
    expect(names).toEqual(['无目录', 'projA', 'projB'])
    // 无目录归属由组头表达（单行项内不再重复徽标）；项目组内按活跃倒序
    expect(groups[0].find('.sgroup-name').text()).toBe('无目录')
    const aTitles = groups[1].findAll('.s-title-text').map((t) => t.text())
    expect(aTitles).toEqual(['项目A·一', '项目A·二'])
  })

  it('全部模式组头＋：草稿目录=组 key（不直创）；无目录组无＋；点击不触发折叠', async () => {
    mocks.sessionScope = ref('all')
    mocks.sessions = ref([sA1, sB1, sNone]) // 组序（最新活跃倒序）：无目录(400) > projA(300) > projB(200)
    const wrapper = mountView()
    await flushPromises()
    const groups = wrapper.findAll('.sgroup')
    expect(groups.length).toBe(3)
    expect(groups[0].find('.sgroup-add').exists()).toBe(false) // 无目录组不渲染＋
    await groups[1].find('.sgroup-add').trigger('click') // projA 组头＋
    await flushPromises()
    expect(mocks.startDraft).toHaveBeenCalledWith({ rootPath: 'D:/projA' })
    expect(mocks.newSession).not.toHaveBeenCalled() // 懒创建：点＋零 RPC
    // ＋点击不得触发组折叠（stopPropagation 隔离——组头点击本是折叠切换）
    expect(groups[1].find('.sgroup-items').classes()).not.toContain('collapsed')
    expect(groups[1].find('.sgroup-head').attributes('aria-expanded')).toBe('true')
  })

  it('全部模式新建：草稿无目录且零 RPC（agent 出厂缺省，materialize 才落实）', async () => {
    mocks.sessionScope = ref('all')
    mocks.sessions = ref([])
    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('.ws-new').trigger('click')
    await flushPromises()
    expect(mocks.startDraft).toHaveBeenCalledWith({ rootPath: '' })
    expect(mocks.newSession).not.toHaveBeenCalled()
  })

  it('本项目模式新建：草稿目录=当前工作区快照（显式路径）', async () => {
    mocks.sessionScope = ref('project')
    mocks.sessions = ref([])
    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('.ws-new').trigger('click')
    await flushPromises()
    expect(mocks.startDraft).toHaveBeenCalledWith({ rootPath: 'D:/mock' })
    expect(mocks.newSession).not.toHaveBeenCalled()
  })

  it('草稿临时行：随 draftSession 生灭；点击聚焦草稿（startDraft 复聚焦不新建）', async () => {
    mocks.sessions = ref([s1])
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.find('.ws-draft').exists()).toBe(false) // 无草稿无临时行
    // mock 工厂在组件 setup 时取 mocks.draftSession——草稿态需重挂载
    wrapper.unmount()
    mounted.splice(mounted.indexOf(wrapper), 1)
    mocks.draftSession = ref({ rootPath: 'D:/projA', posture: 'agent', model: '', agentTarget: undefined })
    const w2 = mountView()
    await flushPromises()
    const row = w2.find('.ws-draft')
    expect(row.exists()).toBe(true)
    expect(row.text()).toContain('新会话 · 未发送')
    await row.trigger('click')
    await flushPromises()
    // 聚焦 = startDraft（已存在草稿仅聚焦；rootPath 透传但不得覆盖）
    expect(mocks.startDraft).toHaveBeenCalledWith({ rootPath: 'D:/projA' })
    expect(mocks.newSession).not.toHaveBeenCalled()
  })

  it('当前项目组提示：同名不同路径仅当前 rootPath 组高亮，无目录组不误标', async () => {
    mocks.sessionScope = ref('all')
    mocks.rootPath = ref('D:/work/projX')
    // 两组显示名相同（projX）但完整路径不同；另有空 rootPath 的「无目录」组
    const sCur = { sessionId: 'wx-1', title: '当前·一', rootPath: 'D:/work/projX', createdAt: 1, lastActiveAt: 300 }
    const sOther = { sessionId: 'wx-2', title: '同名·一', rootPath: 'E:/other/projX', createdAt: 1, lastActiveAt: 200 }
    const sNone = { sessionId: 'wx-3', title: '无目录会话', rootPath: '', createdAt: 1, lastActiveAt: 100 }
    mocks.sessions = ref([sCur, sOther, sNone])
    const wrapper = mountView()
    await flushPromises()
    const heads = wrapper.findAll('.sgroup-head')
    expect(heads.length).toBe(3)
    expect(heads.map((h) => h.find('.sgroup-name').text())).toEqual(['projX', 'projX', '无目录'])
    // 仅完整路径等于当前 rootPath 的组获 current class（显示名相同不构成判定依据）
    expect(heads[0].classes()).toContain('current')
    expect(heads[1].classes()).not.toContain('current')
    // 空 rootPath 组不得被误标为当前项目
    expect(heads[2].classes()).not.toContain('current')
  })
})


// ── 视图开关上移 headerActions（title 栏开关按钮；内容区不再渲染 .ws-scope）──
describe('WaterSessionsView - header 视图开关（panel-action 派发）', () => {
  it('内容区无 .ws-scope（开关已上移面板标题栏）', async () => {
    mocks.sessionScope = ref('project')
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.find('.ws-scope').exists()).toBe(false)
  })
  it('panel-action scope-all → setSessionScope + refreshSessions', async () => {
    mocks.sessionScope = ref('project')
    mocks.setSessionScope = vi.fn()
    mountView()
    await flushPromises()
    emitPanelAction({ panel: 'left', viewId: 'water-sessions', actionId: 'scope-all' })
    await flushPromises()
    expect(mocks.setSessionScope).toHaveBeenCalledWith('all')
  })
})

// ── 子代理可见性：isSubagent 会话行「子代理」徽标（悬浮示父会话）──
describe('WaterSessionsView - 子代理会话徽标', () => {
  it('isSubagent 会话行出徽标（title 含父会话标题，父不在列表回落 id）；普通会话无徽标', async () => {
    mocks.sessions = ref([
      s1,
      { sessionId: 'ws-sub', title: 'explore: 扫描会话模块', createdAt: 300, lastActiveAt: 400, isSubagent: true, parentId: 'ws-1' },
      { sessionId: 'ws-orphan', title: 'review: 审查', createdAt: 300, lastActiveAt: 350, isSubagent: true, parentId: 'ws-gone' },
    ])
    const wrapper = mountView()
    await flushPromises()
    const rows = wrapper.findAll('.session-item')
    expect(rows).toHaveLength(3) // lastActiveAt 倒序：ws-sub / ws-orphan / ws-1
    const badge = rows[0].find('[data-test="subagent-badge"]')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toBe('子代理')
    expect(badge.attributes('title')).toBe('子代理会话 · 父会话：会话一')
    expect(rows[1].find('[data-test="subagent-badge"]').attributes('title')).toBe('子代理会话 · 父会话：ws-gone')
    expect(rows[2].find('[data-test="subagent-badge"]').exists()).toBe(false)
  })
})

// ── 会话按轮分叉（2026-11-30）：用户分叉出来的会话行「⎇ 分叉」徽标（悬浮示分叉自哪个会话、截至第几轮）──
describe('WaterSessionsView - 分叉会话徽标', () => {
  it('有 parentId 的非子代理会话出「⎇ 分叉」徽标，title 含父会话标题与切点序号；子代理仍显「子代理」、普通会话无徽标', async () => {
    mocks.sessions = ref([
      s1,
      { sessionId: 'ws-fork', title: '会话一 (fork)', createdAt: 300, lastActiveAt: 400, isSubagent: false, parentId: 'ws-1', forkedFromTurnSeq: 2, forkedFromTurnId: 't2' },
      { sessionId: 'ws-fork-early', title: '会话一 (fork 2)', createdAt: 300, lastActiveAt: 350, isSubagent: false, parentId: 'ws-gone' },
      { sessionId: 'ws-sub', title: 'explore: 扫描', createdAt: 300, lastActiveAt: 320, isSubagent: true, parentId: 'ws-1' },
    ])
    const wrapper = mountView()
    await flushPromises()
    const rowOf = (title: string) => wrapper.findAll('.session-item').find((r) => r.find('.s-title-text').text() === title)!
    const badge = rowOf('会话一 (fork)').find('[data-test="fork-badge"]')
    expect(badge.text()).toBe('⎇ 分叉')
    expect(badge.attributes('title')).toBe('分叉自「会话一」· 对话截至第 2 轮')
    // 父会话不在列表回落 id；没有切点序号（空轨分叉）只示来源
    expect(rowOf('会话一 (fork 2)').find('[data-test="fork-badge"]').attributes('title')).toBe('分叉自「ws-gone」')
    expect(rowOf('explore: 扫描').find('[data-test="fork-badge"]').exists()).toBe(false) // 子代理走「子代理」徽标
    expect(rowOf('会话一').find('[data-test="fork-badge"]').exists()).toBe(false)
  })
})


// ── 全部模式分组折叠（2026-11 单行紧凑改版）──
describe('WaterSessionsView - 分组折叠', () => {
  const sA1 = { sessionId: 'wa-1', title: '项目A·一', rootPath: 'D:/projA', createdAt: 1, lastActiveAt: 300 }
  const sB1 = { sessionId: 'wb-1', title: '项目B·一', rootPath: 'E:/projB', createdAt: 1, lastActiveAt: 200 }

  // 注：jsdom 不计算 CSS Grid 折叠高度（grid-template-rows 动画在 jsdom 中无效），
  // 因此这里只验证状态类（.collapsed）与 ARIA（aria-expanded/aria-hidden）及 localStorage 记忆；
  // 真实隐藏与折叠动画由浏览器用例验证。
  it('点组头折叠/展开该组，更新 ARIA、箭头状态并记忆 localStorage', async () => {
    mocks.sessionScope = ref('all')
    mocks.sessions = ref([sA1, sB1])
    const wrapper = mountView()
    await flushPromises()
    localStorage.removeItem('water:collapsedGroups')

    const head = wrapper.findAll('.sgroup-head')[0]
    expect(head.element.tagName).toBe('BUTTON')
    expect(head.attributes('aria-expanded')).toBe('true')
    await head.trigger('click')

    const groups = wrapper.findAll('.sgroup')
    expect(head.attributes('aria-expanded')).toBe('false')
    expect(head.find('.sgroup-arrow').classes()).toContain('collapsed')
    expect(groups[0].find('.sgroup-items').classes()).toContain('collapsed')
    expect(groups[0].find('.sgroup-items').attributes('aria-hidden')).toBe('true')
    expect(groups[1].find('.sgroup-items').classes()).not.toContain('collapsed')
    expect(JSON.parse(localStorage.getItem('water:collapsedGroups') ?? '[]')).toContain('D:/projA')

    await head.trigger('click')
    expect(head.attributes('aria-expanded')).toBe('true')
    expect(groups[0].find('.sgroup-items').classes()).not.toContain('collapsed')
    expect(groups[0].find('.sgroup-items').attributes('aria-hidden')).toBe('false')
  })
})

// ── M3：execution 状态点（列表 execution 摘要 → generatingOf 派生视图）──
describe('WaterSessionsView - execution 状态点（M3）', () => {
  it('execution.running 行出忙碌指示与脉动状态点；idle 行不出', async () => {
    mocks.sessions = ref([
      { sessionId: 'wx-r', title: '执行中', rootPath: 'D:/projA', createdAt: 1, lastActiveAt: 300, execution: { status: 'running', turnId: 't1' } },
      { sessionId: 'wx-i', title: '空闲', rootPath: 'D:/projA', createdAt: 1, lastActiveAt: 200, execution: { status: 'idle' } },
    ])
    // 数据源接线：SessionRow 读 generatingOf（execution 摘要派生），接口形状不变
    mocks.generatingOf = (id: string) =>
      (mocks.sessions as any).value.find((s: any) => s.sessionId === id)?.execution?.status === 'running'
    const wrapper = mountView()
    await flushPromises()
    const rows = wrapper.findAll('.session-item')
    expect(rows).toHaveLength(2) // lastActiveAt 倒序：wx-r 在前
    expect(rows[0].find('.s-dot').classes()).toContain('generating')
    expect(rows[0].find('.s-busy').exists()).toBe(true)
    expect(rows[1].find('.s-dot').classes()).not.toContain('generating')
    expect(rows[1].find('.s-busy').exists()).toBe(false)
  })
})

// ── M3：项目模式无工作区新语义（订阅 rootPath='' → 无目录会话照常显示）──
describe('WaterSessionsView - 无工作区新语义（M3）', () => {
  it('项目模式未开工作区：无目录会话照常显示（不再整屏空态）', async () => {
    mocks.sessionScope = ref('project')
    mocks.rootPath = ref('')
    mocks.sessions = ref([
      { sessionId: 'wn-9', title: '无目录会话', rootPath: '', createdAt: 1, lastActiveAt: 5 },
    ])
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.findAll('.session-item')).toHaveLength(1)
    expect(wrapper.find('.s-title-text').text()).toBe('无目录会话')
    expect(wrapper.find('.empty').exists()).toBe(false)
  })

  it('项目模式未开工作区且无会话：保留专属空态提示（区别于真无会话）', async () => {
    mocks.sessionScope = ref('project')
    mocks.rootPath = ref('')
    mocks.sessions = ref([])
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.find('.empty').text()).toContain('未打开工作区')
  })
})
