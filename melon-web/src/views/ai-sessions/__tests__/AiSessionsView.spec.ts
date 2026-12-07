import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import type { SessionMeta } from '@/api/ai'
import ContextMenuHost from '@/components/ContextMenuHost.vue'

// Mock useAi：sessions 用真实 ref（beforeEach 注入），动作用 spy
const mocks = vi.hoisted(() => ({
  sessions: undefined as unknown,
  closeSession: vi.fn(),
  deleteSession: vi.fn(),
  renameSession: vi.fn(),
  refreshSessions: vi.fn(),
  openWorktreeDiff: vi.fn(),
  mergeWorktree: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/composables/useAi', () => ({
  useAi: () => ({
    sessions: mocks.sessions,
    opError: { value: {} },
    openedSessionIds: new Set<string>(),
    activeSessionId: '',
    isGenerating: () => false,
    isolationMode: 'shared',
    setIsolation: vi.fn(),
    refreshSessions: mocks.refreshSessions,
    newSession: vi.fn(),
    openSession: vi.fn(),
    closeSession: mocks.closeSession,
    deleteSession: mocks.deleteSession,
    renameSession: mocks.renameSession,
    openWorktreeDiff: mocks.openWorktreeDiff,
    mergeWorktree: mocks.mergeWorktree,
  }),
}))

import { onCmdAction } from '@/composables/useEventBus'
import { executeCommand } from '@/composables/useCommandRegistry'
import { closeMenu } from '@/composables/useContextMenuService'
import { _resetContextKeysForTest } from '@/composables/useContextKeys'
import AiSessionsView from '../AiSessionsView.vue'
import ConfirmDialogHost from '@/components/ConfirmDialogHost.vue'

// 确认/输入弹窗由全局 ConfirmDialogHost 渲染（生产挂 App.vue），统一菜单 Host 同理
const TestHost = defineComponent({
  components: { AiSessionsView, ConfirmDialogHost, ContextMenuHost },
  template: '<div><AiSessionsView /><ConfirmDialogHost /><ContextMenuHost /></div>',
})

const activeSession: SessionMeta = {
  claudeSessionId: 'cs-1',
  title: '活跃会话',
  pinned: false,
  // createdAt 晚于历史会话：组件按 createdAt 倒序（刻意不用 lastActiveAt，防点击 touch 后项位置跳动）
  createdAt: 200,
  lastActiveAt: 200,
  active: true,
}
const inactiveSession: SessionMeta = {
  claudeSessionId: 'cs-2',
  title: '历史会话',
  pinned: false,
  createdAt: 100,
  lastActiveAt: 100,
  active: false,
}
const worktreeSession: SessionMeta = {
  claudeSessionId: 'cs-3',
  title: '隔离会话',
  pinned: false,
  createdAt: 300,
  lastActiveAt: 300,
  active: true,
  worktree: 'wt9',
}

const mounted: VueWrapper[] = []
let unsubBus: (() => void) | null = null

function mountView(): VueWrapper {
  // Teleport stub：弹窗/菜单就地渲染，wrapper.find 可见（菜单项同时可经 document 查询）
  const w = mount(TestHost, { attachTo: document.body, global: { stubs: { Teleport: true } } })
  mounted.push(w)
  return w
}

/** body 中统一菜单项文案 */
function menuLabels(): string[] {
  return Array.from(document.querySelectorAll('.ctx-item .ctx-item-label')).map(
    (el) => el.textContent ?? '',
  )
}

/** 点击 body 菜单中指定文案项（浮层 Teleport 到 body） */
async function clickMenuItem(label: string) {
  const el = Array.from(document.querySelectorAll('.ctx-item')).find(
    (n) => n.querySelector('.ctx-item-label')?.textContent === label,
  )
  expect(el, `菜单项「${label}」应存在（实际：${menuLabels().join('、')}）`).toBeTruthy()
  el!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await flushPromises()
}

/** 右键第 index 个会话项（0 起；列表按 createdAt 倒序） */
async function rightClickSession(wrapper: ReturnType<typeof mountView>, index: number) {
  const items = wrapper.findAll('.session-item')
  expect(items.length).toBeGreaterThan(index)
  await items[index].trigger('contextmenu')
  await flushPromises()
}

beforeEach(() => {
  mocks.sessions = ref<SessionMeta[]>([inactiveSession, activeSession])
  mocks.closeSession.mockReset()
  mocks.deleteSession.mockReset()
  mocks.renameSession.mockReset()
  mocks.openWorktreeDiff.mockReset()
  mocks.mergeWorktree.mockClear()
  mocks.mergeWorktree.mockResolvedValue(undefined)
  closeMenu()
  _resetContextKeysForTest()
  // 命令分发订阅（生产由 App.vue 的 onCmdAction → executeCommand 兜底）
  unsubBus = onCmdAction((p) => void executeCommand(p.cmd, p.params))
})

afterEach(() => {
  closeMenu()
  while (mounted.length) mounted.pop()?.unmount()
  unsubBus?.()
  unsubBus = null
})

describe('AiSessionsView - 关闭会话入口', () => {
  it('仅活跃会话显示"关闭"按钮（active=绿点语义）', () => {
    const wrapper = mountView()
    const items = wrapper.findAll('.session-item')
    expect(items).toHaveLength(2)
    // createdAt 倒序：活跃会话（createdAt=200）排前
    expect(items[0].attributes('data-claude-session-id')).toBe('cs-1')
    expect(items[0].find('.s-close').exists()).toBe(true)
    expect(items[1].find('.s-close').exists()).toBe(false)
  })

  it('点击关闭 -> IDE 内确认弹窗（ConfirmDialogHost），确认后 closeSession(claudeSessionId)', async () => {
    const wrapper = mountView()

    // 点击"关闭"：不直接关，弹通用确认弹窗
    await wrapper.find('.s-close').trigger('click')
    expect(wrapper.find('.dialog-box').exists()).toBe(true)
    expect(wrapper.find('.dialog-box').text()).toContain('活跃会话')
    expect(mocks.closeSession).not.toHaveBeenCalled()

    // 确认 -> closeSession
    await wrapper.find('.dialog-btn.primary').trigger('click')
    expect(mocks.closeSession).toHaveBeenCalledTimes(1)
    expect(mocks.closeSession.mock.calls[0][0]).toBe('cs-1')
  })

  it('弹窗取消 -> 不调用 closeSession', async () => {
    const wrapper = mountView()
    await wrapper.find('.s-close').trigger('click')
    const cancelBtn = wrapper.findAll('.dialog-btn').find((btn: any) => btn.text() === '取消')!
    await cancelBtn.trigger('click')
    expect(mocks.closeSession).not.toHaveBeenCalled()
    expect(wrapper.find('.dialog-box').exists()).toBe(false)
  })
})

// ── 统一右键菜单（phase15 15B 迁移：声明命令 + 动态项混排等价锁定）──

describe('AiSessionsView - 右键统一菜单', () => {
  it('菜单结构：编辑会话（重命名）/ 关闭会话 / 删除会话', async () => {
    const wrapper = mountView()
    await rightClickSession(wrapper, 0)
    expect(menuLabels()).toEqual(['编辑会话（重命名）', '关闭会话', '删除会话'])
  })

  it('关闭项 disabled 两态：活跃会话可点、历史会话置灰（!s?.active 等价）', async () => {
    const wrapper = mountView()
    // 第 0 个 = 活跃会话（createdAt 倒序）
    await rightClickSession(wrapper, 0)
    const closeItem = Array.from(document.querySelectorAll('.ctx-item')).find(
      (n) => n.querySelector('.ctx-item-label')?.textContent === '关闭会话',
    )!
    expect(closeItem.classList.contains('disabled')).toBe(false)

    // 第 1 个 = 历史会话
    closeMenu()
    await rightClickSession(wrapper, 1)
    const closeItem2 = Array.from(document.querySelectorAll('.ctx-item')).find(
      (n) => n.querySelector('.ctx-item-label')?.textContent === '关闭会话',
    )!
    expect(closeItem2.classList.contains('disabled')).toBe(true)
  })

  it('worktree 动态项两态：隔离会话显示 查看改动/合并到当前分支，普通会话不显示', async () => {
    mocks.sessions = ref<SessionMeta[]>([inactiveSession, activeSession, worktreeSession])
    const wrapper = mountView()
    // createdAt 倒序：cs-3(300) > cs-1(200) > cs-2(100)
    await rightClickSession(wrapper, 0)
    expect(menuLabels()).toEqual([
      '编辑会话（重命名）',
      '查看改动（worktree-wt9）',
      '合并到当前分支',
      '关闭会话',
      '删除会话',
    ])

    // 普通会话（第 1 个 = cs-1）
    closeMenu()
    await rightClickSession(wrapper, 1)
    expect(menuLabels()).toEqual(['编辑会话（重命名）', '关闭会话', '删除会话'])
  })

  it('「查看改动」→ openWorktreeDiff', async () => {
    mocks.sessions = ref<SessionMeta[]>([inactiveSession, activeSession, worktreeSession])
    const wrapper = mountView()
    await rightClickSession(wrapper, 0)
    await clickMenuItem('查看改动（worktree-wt9）')
    expect(mocks.openWorktreeDiff).toHaveBeenCalledWith('cs-3')
  })

  it('「合并到当前分支」→ 确认后 mergeWorktree；冲突时二次确认采用会话版本', async () => {
    mocks.sessions = ref<SessionMeta[]>([inactiveSession, activeSession, worktreeSession])
    const wrapper = mountView()
    // 首次合并返回冲突
    mocks.mergeWorktree.mockResolvedValueOnce({ conflict: 'src/main.rs' })
    await rightClickSession(wrapper, 0)
    await clickMenuItem('合并到当前分支')

    // 第一次确认弹窗（合并 worktree 改动）
    expect(wrapper.find('.dialog-box').text()).toContain('合并 worktree 改动')
    await wrapper.find('.dialog-btn.primary').trigger('click')
    expect(mocks.mergeWorktree).toHaveBeenCalledTimes(1)
    expect(mocks.mergeWorktree).toHaveBeenCalledWith('cs-3')

    await flushPromises()
    // 冲突二次确认弹窗（合并遇到冲突 → 采用会话版本）
    expect(wrapper.find('.dialog-box').text()).toContain('合并遇到冲突')
    await wrapper.find('.dialog-btn.primary').trigger('click')
    await flushPromises()
    expect(mocks.mergeWorktree).toHaveBeenCalledTimes(2)
    expect(mocks.mergeWorktree).toHaveBeenLastCalledWith('cs-3', 'theirs')
  })

  it('菜单「关闭会话」（动态项）→ 确认后 closeSession', async () => {
    const wrapper = mountView()
    await rightClickSession(wrapper, 0)
    await clickMenuItem('关闭会话')

    expect(mocks.closeSession).not.toHaveBeenCalled()
    expect(wrapper.find('.dialog-box').text()).toContain('确定关闭会话')
    await wrapper.find('.dialog-btn.primary').trigger('click')
    expect(mocks.closeSession).toHaveBeenCalledTimes(1)
    expect(mocks.closeSession.mock.calls[0][0]).toBe('cs-1')
  })

  it('输入新标题 -> renameSession(claudeSessionId, 新标题)', async () => {
    const wrapper = mountView()
    await rightClickSession(wrapper, 0)
    await clickMenuItem('编辑会话（重命名）')

    const overlay = wrapper.find('.dialog-box')
    expect(overlay.exists()).toBe(true)
    const input = overlay.find('input.dialog-input')
    expect(input.exists()).toBe(true)
    // defaultValue 为当前标题
    expect((input.element as HTMLInputElement).value).toBe('活跃会话')

    await input.setValue('新标题')
    await overlay.find('.dialog-btn.primary').trigger('click')
    expect(mocks.renameSession).toHaveBeenCalledTimes(1)
    expect(mocks.renameSession.mock.calls[0]).toEqual(['cs-1', '新标题'])
  })

  it('菜单删除 -> 弹删除确认（确定删除会话「标题」），确认后 deleteSession', async () => {
    const wrapper = mountView()
    await rightClickSession(wrapper, 0)
    await clickMenuItem('删除会话')

    expect(mocks.deleteSession).not.toHaveBeenCalled()
    expect(wrapper.find('.dialog-box').text()).toContain('确定删除会话')

    await wrapper.find('.dialog-btn.primary').trigger('click')
    expect(mocks.deleteSession).toHaveBeenCalledTimes(1)
    expect(mocks.deleteSession.mock.calls[0][0]).toBe('cs-1')
  })

  it('输入弹窗取消 -> 不重命名不删除', async () => {
    const wrapper = mountView()
    await rightClickSession(wrapper, 0)
    await clickMenuItem('编辑会话（重命名）')
    const cancelBtn = wrapper.findAll('.dialog-btn').find((btn: any) => btn.text() === '取消')!
    await cancelBtn.trigger('click')
    expect(mocks.renameSession).not.toHaveBeenCalled()
    expect(mocks.deleteSession).not.toHaveBeenCalled()
  })
})
