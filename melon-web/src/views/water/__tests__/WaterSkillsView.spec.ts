// WaterSkillsView 面板单测（清单+开关留面板、详情进 main 改造后）
// 覆盖：
// 1. 基础渲染：统计 chips / 技能清单（source 徽标/name/description 两行截断/遮蔽与禁用标注）
// 2. 行点击 → emitViewAction open '#water-skills/skill-detail'（params name/detailId/title；
//    detailId 带 source 前缀——同名多来源行各自独立 tab）
// 3. 面板无展开态：点击后 description 不展开全文（全文在 main 区详情页）
// 4. per-skill disable 开关保留：点击开关调 setDisabled、不触发行点击 view action
// 5. recentEvents 流保留
// 6. 空态：目录加载失败 → 提示
//
// 说明：改造前本面板行点击为面板内展开 description 全文；本 spec 锁定新契约
// （点击发 view action）。数据源 mock useWaterSkills 单例替身（status/rootPath 可控）。

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  setDisabledMock: vi.fn(),
  pushNotificationMock: vi.fn(),
  emitViewActionMock: vi.fn(),
  onPanelActionMock: vi.fn(() => () => {}),
  // useWaterSkills 替身状态（工厂内经 vue 动态 import 创建，holder 暴露给用例）
  state: null as null | { status: { value: any }; rootPath: { value: string } },
}))

vi.mock('@/composables/useWaterSkills', async () => {
  const { ref } = await import('vue')
  h.state = { status: ref<any>(null), rootPath: ref('D:/mock') }
  return {
    useWaterSkills: () => ({
      status: h.state!.status,
      loading: ref(false),
      rootPath: h.state!.rootPath,
      refresh: vi.fn(),
      setDisabled: h.setDisabledMock,
    }),
  }
})
vi.mock('@/composables/useNotifications', () => ({ pushNotification: h.pushNotificationMock }))
vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: h.emitViewActionMock,
  onPanelAction: h.onPanelActionMock,
}))

import WaterSkillsView from '@/views/water/WaterSkillsView.vue'

function fakeStatus() {
  return {
    sources: [
      { kind: 'project', path: 'D:/mock/.water/skills', count: 1 },
      { kind: 'user', path: 'C:/Users/mock/skills', count: 2 },
      { kind: 'contributed', path: '<贡献插件>/contributes/skills', count: 2 },
    ],
    skills: [
      { name: 'water-port', source: 'project', disabled: false, description: '端口约定速查' },
      { name: 'commit-style', source: 'user', disabled: false, description: '提交信息风格' },
      { name: 'code-review', source: 'user', disabled: false, description: '用户版审查清单' },
      {
        name: 'code-review', source: 'contributed', shadowedBy: 'user', disabled: false,
        contributor: '#water-skills', description: '出厂审查清单（被遮蔽）',
      },
      { name: 'debug-trace', source: 'contributed', disabled: true, contributor: '#water-skills', description: '问题定位流程' },
    ],
    catalogTokensEstimate: 612,
    recentEvents: [
      { ts: 1730000000, kind: 'load', skill: 'code-review', source: 'user', caller: '#water-agent' },
    ],
  }
}

async function mountView() {
  const wrapper = mount(WaterSkillsView)
  await flushPromises()
  return wrapper
}

describe('WaterSkillsView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.state!.status.value = fakeStatus()
    h.setDisabledMock.mockResolvedValue(undefined)
  })

  it('渲染统计 chips 与技能清单（遮蔽/禁用标注）', async () => {
    const w = await mountView()
    expect(w.find('.source-chip.chip-project').text()).toContain('项目 1')
    expect(w.find('.source-chip.chip-user').text()).toContain('用户 2')
    expect(w.find('.source-chip.chip-contributed').text()).toContain('贡献 2')
    expect(w.findAll('.skill-row')).toHaveLength(5)
    const shadowed = w.find('.skill-row.shadowed')
    expect(shadowed.text()).toContain('code-review')
    expect(shadowed.find('.shadow-badge').text()).toContain('被 用户 遮蔽')
    const off = w.findAll('.skill-row').find((r) => r.text().includes('debug-trace'))!
    expect(off.classes()).toContain('off')
  })

  it('行点击发出 view action：open #water-skills/skill-detail，params 带 name/detailId/title', async () => {
    const w = await mountView()
    const rows = w.findAll('.skill-row')
    await rows[0].trigger('click') // water-port（project）
    expect(h.emitViewActionMock).toHaveBeenCalledTimes(1)
    expect(h.emitViewActionMock).toHaveBeenCalledWith({
      viewId: '#water-skills/skill-detail',
      action: 'open',
      params: { name: 'water-port', detailId: 'project:water-port', title: 'water-port' },
    })
    // 同名多来源行 detailId 各自独立（contributed:code-review ≠ user:code-review）
    await rows[3].trigger('click')
    expect(h.emitViewActionMock).toHaveBeenLastCalledWith({
      viewId: '#water-skills/skill-detail',
      action: 'open',
      params: { name: 'code-review', detailId: 'contributed:code-review', title: 'code-review' },
    })
  })

  it('面板无展开态：点击行后 description 不展开全文', async () => {
    const w = await mountView()
    const desc = w.findAll('.skill-desc')[0]
    expect(desc.classes()).not.toContain('expanded')
    await w.findAll('.skill-row')[0].trigger('click')
    expect(w.findAll('.skill-desc')[0].classes()).not.toContain('expanded')
  })

  it('disable 开关保留：点击开关调 setDisabled 且不触发行点击 view action', async () => {
    const w = await mountView()
    const offRow = w.findAll('.skill-row').find((r) => r.text().includes('debug-trace'))!
    // 初始已禁用（modelValue=false）→ 点击开关 = 恢复 → setDisabled(name, false)
    await offRow.find('button[role="switch"]').trigger('click')
    expect(h.setDisabledMock).toHaveBeenCalledWith('debug-trace', false)
    expect(h.emitViewActionMock).not.toHaveBeenCalled()
  })

  it('recentEvents 流保留', async () => {
    const w = await mountView()
    expect(w.find('.events-section').text()).toContain('最近使用')
    expect(w.findAll('.event-row')).toHaveLength(1)
    expect(w.find('.event-row').text()).toContain('code-review')
  })

  it('空态：status 为 null（加载失败）→ 提示', async () => {
    h.state!.status.value = null
    const w = await mountView()
    expect(w.find('.empty-title').text()).toContain('技能目录加载失败')
    expect(w.findAll('.skill-row')).toHaveLength(0)
  })
})
