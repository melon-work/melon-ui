// ContributionDetailView 单测（main 区贡献条目详情页，contribution-detail）
// 覆盖：
// 1. 基础渲染：头部（条目 id/启停徽标/状态徽标/三元组）+ 基本信息（贡献者/扩展点/owner/启停说明）
// 2. 条目原文：pretty-print JSON 宽幅 code 块（raw-block）
// 3. 禁用条目态：启停徽标"已禁用" + "供给层已滤除，无原文"提示、无 raw-block
// 4. data 三元组切换：同一实例切到另一条目（MainView 单挂载点多 tab 场景）
// 5. 空态：三元组在供给/禁用清单中查无 → 提示
// 6. 「打开所属插件详情」→ emitViewAction plugin-detail open（params.pluginId/title）
// 7. 刷新按钮 → 调 useContributions refresh 兜底
//
// 数据源 = useContributions 模块级单例（与面板共享），此处直接 mock 该 composable；
// view-action 走真实 useEventBus（onViewAction 订阅断言，UserManagementView.spec 同款）。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  // useContributions 替身状态（工厂内经 vue 动态 import 创建，holder 暴露给用例）
  state: null as null | { rows: { value: any[] }; extensionPoints: { value: any[] }; loading: { value: boolean } },
  refreshMock: vi.fn(),
}))

vi.mock('@/composables/useContributions', async () => {
  const { ref } = await import('vue')
  const rows = ref<any[]>([])
  const extensionPoints = ref<any[]>([])
  const loading = ref(false)
  h.state = { rows, extensionPoints, loading }
  return {
    useContributions: () => ({
      extensionPoints,
      loading,
      rows,
      contributorCount: ref(0),
      disabledCount: ref(0),
      refresh: h.refreshMock,
      setEnabled: vi.fn(),
    }),
  }
})

import ContributionDetailView from '@/views/contributions/ContributionDetailView.vue'
import { onViewAction } from '@/composables/useEventBus'

const CONTENT = JSON.stringify({ description: '演示技能条目', steps: ['a', 'b'], nested: { k: 'v' } })

/** 合成行（ContributionRow 形状） */
function makeRows(): any[] {
  return [
    { extensionPoint: 'skills', contributor: '#water-llm', id: 'my-skill', state: 'Running', content: CONTENT, disabled: false },
    { extensionPoint: 'skills', contributor: '#water-llm', id: 'old-skill', state: 'Disabled', content: '', disabled: true },
  ]
}

/** 已挂载 wrapper 登记（afterEach 兜底卸载，防事件处理器泄漏级联误报） */
const mountedWrappers: Array<{ unmount: () => void }> = []
const viewActionSpy = vi.fn()
let unsubViewAction: (() => void) | null = null

function mountDetail(data?: Record<string, string>) {
  const w = mount(ContributionDetailView, { props: { data: data ?? {} } })
  mountedWrappers.push(w)
  return w
}

beforeEach(() => {
  vi.clearAllMocks()
  h.state!.rows.value = makeRows()
  h.state!.extensionPoints.value = [{ extensionPoint: 'skills', owner: '#core-task' }]
  h.state!.loading.value = false
  unsubViewAction = onViewAction(viewActionSpy)
})

afterEach(() => {
  unsubViewAction?.()
  unsubViewAction = null
  mountedWrappers.splice(0).forEach((w) => w.unmount())
})

describe('ContributionDetailView', () => {
  it('渲染头部：条目 id/启用徽标/状态徽标/三元组标识', () => {
    const w = mountDetail({ extensionPoint: 'skills', contributor: '#water-llm', entryId: 'my-skill' })
    expect(w.find('.detail-name').text()).toBe('my-skill')
    expect(w.find('.switch-badge.on').text()).toBe('启用中')
    expect(w.find('.state-badge').text()).toBe('运行')
    expect(w.find('.detail-id').text()).toBe('skills | #water-llm | my-skill')
  })

  it('基本信息：贡献者/扩展点/owner + 条目原文 pretty-print JSON', () => {
    const w = mountDetail({ extensionPoint: 'skills', contributor: '#water-llm', entryId: 'my-skill' })
    const grid = w.find('.info-grid').text()
    expect(grid).toContain('#water-llm')
    expect(grid).toContain('skills')
    expect(grid).toContain('#core-task')
    // 原文 code 块：JSON.stringify(…, null, 2) 格式化（含换行缩进）
    const raw = w.find('.raw-block')
    expect(raw.exists()).toBe(true)
    expect(raw.text()).toBe(JSON.stringify(JSON.parse(CONTENT), null, 2))
    expect(raw.text()).toContain('\n  "description"')
  })

  it('禁用条目态：徽标"已禁用" + 无原文提示，不渲染 raw-block', () => {
    const w = mountDetail({ extensionPoint: 'skills', contributor: '#water-llm', entryId: 'old-skill' })
    expect(w.find('.switch-badge.off').text()).toBe('已禁用')
    expect(w.find('.raw-block').exists()).toBe(false)
    expect(w.find('.raw-empty').text()).toContain('禁用条目——供给层已滤除，无原文')
    // 基本信息：启停说明带禁用语义
    expect(w.find('.info-grid').text()).toContain('已禁用')
  })

  it('data 三元组切换时同一实例响应式更新（MainView 单挂载点）', async () => {
    const w = mountDetail({ extensionPoint: 'skills', contributor: '#water-llm', entryId: 'my-skill' })
    expect(w.find('.detail-name').text()).toBe('my-skill')
    await w.setProps({ data: { extensionPoint: 'skills', contributor: '#water-llm', entryId: 'old-skill' } })
    expect(w.find('.detail-name').text()).toBe('old-skill')
    expect(w.find('.switch-badge.off').text()).toBe('已禁用')
  })

  it('空态：三元组查无条目 → 不存在提示', () => {
    const w = mountDetail({ extensionPoint: 'skills', contributor: '#water-llm', entryId: 'ghost' })
    expect(w.find('.detail-empty').exists()).toBe(true)
    expect(w.find('.detail-empty').text()).toContain('该贡献条目不存在或已被移除')
    expect(w.find('.detail-empty').text()).toContain('skills | #water-llm | ghost')
  })

  it('加载态：loading 且无数据 → 整区提示', () => {
    h.state!.rows.value = []
    h.state!.loading.value = true
    const w = mountDetail({ extensionPoint: 'skills', contributor: '#water-llm', entryId: 'my-skill' })
    expect(w.find('.loading-hint').exists()).toBe(true)
    expect(w.find('.detail-empty').exists()).toBe(false)
  })

  it('「打开所属插件详情」→ emit plugin-detail open（pluginId/title=贡献者）', async () => {
    const w = mountDetail({ extensionPoint: 'skills', contributor: '#water-llm', entryId: 'my-skill' })
    await w.find('.plugin-link').trigger('click')
    expect(viewActionSpy).toHaveBeenCalledWith({
      viewId: 'plugin-detail',
      action: 'open',
      params: { pluginId: '#water-llm', title: '#water-llm' },
    })
  })

  it('刷新按钮 → 调 useContributions refresh 兜底', async () => {
    const w = mountDetail({ extensionPoint: 'skills', contributor: '#water-llm', entryId: 'my-skill' })
    await w.find('.detail-actions .op-btn').trigger('click')
    expect(h.refreshMock).toHaveBeenCalledTimes(1)
  })
})
