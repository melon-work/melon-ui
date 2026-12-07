// SystemEntitiesView 面板单测（详情进 main 改造后）
// 覆盖：
// 1. 基础渲染：三分组（核心组件/外部插件/客户端）+ 分组计数 + type 徽标
// 2. 行点击 → emitViewAction open 'entity-detail'（params entityId/detailId/title）
// 3. 面板无展开态：点击后不渲染详情四区段（详情已迁 main 区详情页）
// 4. 搜索过滤 + 分组折叠保留
// 5. onMounted：实体列表为空 → 触发 refresh 惰性首拉
//
// 说明：改造前本面板行点击为面板内互斥展开详情；本 spec 锁定新契约
// （点击发 view action），面板展开逻辑已删除。

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  state: null as null | { entities: { value: any[] }; loading: { value: boolean } },
  refreshMock: vi.fn(),
  emitViewActionMock: vi.fn(),
}))

vi.mock('@/composables/useEntities', async () => {
  const { ref, computed } = await import('vue')
  const entities = ref<any[]>([])
  const loading = ref(false)
  const GROUP_LABEL = { clients: '客户端', core: '核心组件', plugins: '外部插件' }
  const groupOf = (type: string) =>
    type.startsWith('client-') ? 'clients' : type === 'host' || type === 'internal' ? 'core' : 'plugins'
  const grouped = computed(() => {
    const buckets: Record<string, any[]> = { clients: [], core: [], plugins: [] }
    for (const e of entities.value) buckets[groupOf(e.type)].push(e)
    return buckets
  })
  h.state = { entities, loading }
  return {
    useEntities: () => ({
      entities,
      grouped,
      loading,
      loaded: ref(true),
      refresh: h.refreshMock,
      GROUP_LABEL,
      groupOf,
    }),
    GROUP_LABEL,
    groupOf,
  }
})

vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: h.emitViewActionMock,
}))

import SystemEntitiesView from '@/views/system-entities/SystemEntitiesView.vue'
import type { EntityInfo } from '@/api/entity'

function fakeEntity(overrides: Partial<EntityInfo> = {}): EntityInfo {
  return {
    id: '#core-config',
    name: 'Config 配置中心',
    version: '0.1.0',
    description: '配置读写门面',
    type: 'internal',
    state: 'Running',
    category: ['core'],
    attributes: { a: 1 },
    provides: { requests: [{ method: 'config/get', description: '' }], notifications: [] },
    requires: [],
    config: { x: 1 },
    ...overrides,
  }
}

const HOST = fakeEntity({ id: '#host', name: 'Melon Host', type: 'host' })
const CONFIG = fakeEntity()
const PLUGIN = fakeEntity({
  id: '#plugin-ai-claude',
  name: 'AI Claude',
  type: 'plugin-stdio',
})
const CLIENT = fakeEntity({
  id: 'client:mock-user',
  name: 'mock-user',
  type: 'client-ws',
})

function mountView() {
  return mount(SystemEntitiesView)
}

describe('SystemEntitiesView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.state!.entities.value = [PLUGIN, HOST, CONFIG, CLIENT]
    h.state!.loading.value = false
  })

  it('渲染三分组与行徽标', () => {
    const w = mountView()
    // text() 含折叠图标前缀（▾核心组件 (2)），join 后按子串断言
    const headers = w.findAll('.group-header').map((g) => g.text()).join(' ')
    expect(headers).toContain('核心组件 (2)')
    expect(headers).toContain('外部插件 (1)')
    expect(headers).toContain('客户端 (1)')
    expect(w.findAll('.entity-item')).toHaveLength(4)
    expect(w.find('.entity-item .type-badge').text()).toBe('host')
  })

  it('行点击发出 view action：open entity-detail，params 带 entityId/detailId/title', async () => {
    const w = mountView()
    // DOM 顺序 = core 组（host/config 两行）→ plugins 组 → clients 组；[2] = AI Claude
    await w.findAll('.entity-item')[2].trigger('click')
    expect(h.emitViewActionMock).toHaveBeenCalledTimes(1)
    expect(h.emitViewActionMock).toHaveBeenCalledWith({
      viewId: 'entity-detail',
      action: 'open',
      params: { entityId: '#plugin-ai-claude', detailId: '#plugin-ai-claude', title: 'AI Claude' },
    })
  })

  it('面板无展开态：点击后不出现详情四区段（详情迁 main 区）', async () => {
    const w = mountView()
    await w.findAll('.entity-item')[0].trigger('click')
    expect(w.find('.entity-detail').exists()).toBe(false)
    expect(w.find('.detail-section').exists()).toBe(false)
    // 再点同一行也不产生展开态（每次都是发 view action）
    await w.findAll('.entity-item')[0].trigger('click')
    expect(h.emitViewActionMock).toHaveBeenCalledTimes(2)
    expect(w.find('.entity-detail').exists()).toBe(false)
  })

  it('搜索过滤：按类型 client-ws 命中 1 条', async () => {
    const w = mountView()
    await w.find('.search-input').setValue('client-ws')
    expect(w.findAll('.entity-item')).toHaveLength(1)
    expect(w.find('.entity-name').text()).toBe('mock-user')
  })

  it('分组折叠保留：点击组头收起/展开', async () => {
    const w = mountView()
    const coreList = w.find('.entity-list')
    // 注：本 jsdom 环境 getComputedStyle 不级联 inline display，isVisible 误报可见，
    // 改断言 v-show 写入的 inline style
    expect(coreList.attributes('style')).toBeUndefined()
    await w.findAll('.group-header')[0].trigger('click')
    expect(coreList.attributes('style')).toContain('display: none')
    await w.findAll('.group-header')[0].trigger('click')
    expect(coreList.attributes('style')).not.toContain('display: none')
  })

  it('onMounted：实体列表为空 → 惰性触发 refresh', () => {
    h.state!.entities.value = []
    mountView()
    expect(h.refreshMock).toHaveBeenCalledTimes(1)
  })

  it('onMounted：已有数据不重复拉取；刷新按钮 → refresh', async () => {
    const w = mountView()
    expect(h.refreshMock).not.toHaveBeenCalled()
    await w.find('.refresh-btn').trigger('click')
    expect(h.refreshMock).toHaveBeenCalledTimes(1)
  })
})
