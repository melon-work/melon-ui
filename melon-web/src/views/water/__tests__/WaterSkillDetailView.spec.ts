// WaterSkillDetailView 单测（main 区技能详情页，#water-skills/skill-detail）
// 覆盖：
// 1. onMounted 调 skills/load（rootPath 来自 useWaterSkills 单例；params 按 wire 契约 { rootPath, name }）
// 2. 元信息分区：描述/目录来源/禁用态（status 单例数据源）；加载命中来源徽标
// 3. 全文 pre 展示：内容原样渲染
// 4. 禁用技能 → -32153：专用提示（skills/load 拒绝读取全文）
// 5. 其他加载错误 → 错误文案 + 手动重载按钮可用
// 6. data.name 切换：同一实例重拉（MainView 单挂载点多 tab 场景）
// 7. 空态：未指定 name → 提示、不调 skills/load
//
// 说明：skills/load 为后端已有 RPC 的前端首消费（此前仅 agent 侧使用），
// 本 spec 同时锁定前端消费契约（参数名/返回体字段 content+source/错误码语义）。

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  skillsLoadMock: vi.fn(),
  // useWaterSkills 替身状态（工厂内经 vue 动态 import 创建，holder 暴露给用例）
  state: null as null | { status: { value: any }; rootPath: { value: string } },
}))

vi.mock('@/api/water', () => ({
  waterApi: { skillsLoad: h.skillsLoadMock },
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
      setDisabled: vi.fn(),
    }),
  }
})

import WaterSkillDetailView from '@/views/water/WaterSkillDetailView.vue'

function fakeStatus() {
  return {
    sources: [],
    skills: [
      { name: 'commit-style', source: 'user', disabled: false, description: '提交信息风格' },
      { name: 'debug-trace', source: 'contributed', disabled: true, contributor: '#water-skills', description: '问题定位流程' },
      {
        name: 'code-review', source: 'user', disabled: false, description: '用户版审查清单',
      },
      {
        name: 'code-review', source: 'contributed', shadowedBy: 'user', disabled: false,
        contributor: '#water-skills', description: '出厂审查清单（被遮蔽）',
      },
    ],
    catalogTokensEstimate: 100,
    recentEvents: [],
  }
}

function mountDetail(name?: string) {
  return mount(WaterSkillDetailView, { props: { data: name ? { name } : {} } })
}

describe('WaterSkillDetailView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.state!.status.value = fakeStatus()
    h.state!.rootPath.value = 'D:/mock'
    h.skillsLoadMock.mockResolvedValue({ content: '# commit-style\n\n正文内容。', source: 'user' })
  })

  it('onMounted 调 skills/load（rootPath + name），渲染元信息与全文 pre', async () => {
    const w = mountDetail('commit-style')
    await flushPromises()
    expect(h.skillsLoadMock).toHaveBeenCalledWith({ rootPath: 'D:/mock', name: 'commit-style' })
    expect(w.find('.detail-name').text()).toBe('commit-style')
    // 加载命中来源徽标（skills/load 返回 source）
    expect(w.find('.source-badge').text()).toBe('用户')
    // 元信息：描述/目录来源/禁用态
    const meta = w.find('.detail-section')
    expect(meta.text()).toContain('提交信息风格')
    expect(meta.text()).toContain('启用')
    // 全文 pre 原样展示
    const pre = w.find('pre.skill-content')
    expect(pre.exists()).toBe(true)
    expect(pre.text()).toContain('# commit-style')
    expect(pre.text()).toContain('正文内容。')
  })

  it('禁用技能：load → -32153 → 专用提示，全文不渲染', async () => {
    const err: any = new Error("Skill 'debug-trace' 已禁用")
    err.code = -32153
    h.skillsLoadMock.mockRejectedValue(err)
    const w = mountDetail('debug-trace')
    await flushPromises()
    expect(w.find('.skill-content').exists()).toBe(false)
    const hint = w.find('.load-error')
    expect(hint.exists()).toBe(true)
    expect(hint.text()).toContain('已禁用')
    // 头部禁用徽标（status 元信息）
    expect(w.find('.off-badge').text()).toBe('已禁用')
  })

  it('其他加载错误：展示错误文案；手动重载成功后渲染全文', async () => {
    h.skillsLoadMock.mockRejectedValueOnce(new Error('连接中断'))
    const w = mountDetail('commit-style')
    await flushPromises()
    const hint = w.find('.load-error')
    expect(hint.exists()).toBe(true)
    expect(hint.text()).toContain('加载失败：连接中断')
    // 手动重载
    h.skillsLoadMock.mockResolvedValue({ content: '重载成功', source: 'user' })
    await w.find('.op-btn').trigger('click')
    await flushPromises()
    expect(w.find('pre.skill-content').text()).toContain('重载成功')
  })

  it('data.name 切换时同一实例重拉（MainView 单挂载点）', async () => {
    const w = mountDetail('commit-style')
    await flushPromises()
    expect(h.skillsLoadMock).toHaveBeenNthCalledWith(1, { rootPath: 'D:/mock', name: 'commit-style' })
    await w.setProps({ data: { name: 'water-port' } })
    await flushPromises()
    expect(h.skillsLoadMock).toHaveBeenNthCalledWith(2, { rootPath: 'D:/mock', name: 'water-port' })
    expect(w.find('.detail-name').text()).toBe('water-port')
  })

  it('同名遮蔽条目：元信息取生效版本（无 shadowedBy 的 user 条目）', async () => {
    h.skillsLoadMock.mockResolvedValue({ content: '用户版正文', source: 'user' })
    const w = mountDetail('code-review')
    await flushPromises()
    const text = w.text()
    expect(text).toContain('用户版审查清单') // 生效条目描述
    expect(text).not.toContain('出厂审查清单') // 被遮蔽条目描述不展示
  })

  it('空态：未指定 name → 提示且不调 skills/load', async () => {
    const w = mountDetail(undefined)
    await flushPromises()
    expect(w.find('.detail-empty').exists()).toBe(true)
    expect(w.find('.detail-empty').text()).toContain('未指定技能')
    expect(h.skillsLoadMock).not.toHaveBeenCalled()
  })

  it('正文为空：content 空串 → 空态提示', async () => {
    h.skillsLoadMock.mockResolvedValue({ content: '', source: 'user' })
    const w = mountDetail('commit-style')
    await flushPromises()
    expect(w.find('.skill-content').exists()).toBe(false)
    expect(w.text()).toContain('（技能正文为空）')
  })
})
