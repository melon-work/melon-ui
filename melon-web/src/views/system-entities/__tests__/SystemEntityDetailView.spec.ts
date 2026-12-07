// SystemEntityDetailView 单测（main 区实体详情页，entity-detail）
// 覆盖：
// 1. 基础渲染：头部（name/version/id/状态徽标/type 徽标/分组徽标）+ 基本信息区
// 2. 四区段：attributes KV 表 + provides 方法表 + requires（target 主键 + 次级信息）
//    + config KV 表；依赖 tag 展示
// 3. 分组归属：core（host/internal）→ 核心组件；plugin → 外部插件
// 4. data prop 切换：同一实例切到另一实体（MainView 单挂载点多 tab 场景）
// 5. 空态：entityId 不在实体列表（已卸载/无效）→ 提示
// 6. 加载态：loading 且无数据 → 整区提示
//
// 数据源 = useEntities 模块级单例（与面板共享），此处直接 mock 该 composable。

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  // useEntities 替身状态（工厂内经 vue 动态 import 创建，holder 暴露给用例）
  state: null as null | { entities: { value: any[] }; loading: { value: boolean } },
  refreshMock: vi.fn(),
}))

vi.mock('@/composables/useEntities', async () => {
  const { ref, computed } = await import('vue')
  const entities = ref<any[]>([])
  const loading = ref(false)
  const GROUP_LABEL = { clients: '客户端', core: '核心组件', plugins: '外部插件' }
  const groupOf = (type: string) =>
    type.startsWith('client-') ? 'clients' : type === 'host' || type === 'internal' ? 'core' : 'plugins'
  // 与真实 grouped 同构：按 type 分桶（排序对本测试无意义，省略）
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

import SystemEntityDetailView from '@/views/system-entities/SystemEntityDetailView.vue'
import type { EntityInfo } from '@/api/entity'

function fakeEntity(overrides: Partial<EntityInfo> = {}): EntityInfo {
  return {
    id: '#plugin-demo',
    name: 'Demo 插件',
    version: '0.2.0',
    description: '演示外部插件的详情展示',
    type: 'plugin-stdio',
    state: 'Running',
    category: ['tool', 'demo'],
    attributes: { pid: 1234, mode: 'stdio' },
    provides: { requests: [
      { method: 'demo/run', description: '执行演示任务' },
      { method: 'demo/status', description: '查询状态' },
    ], notifications: [] },
    requires: [
      { target: '#core-config', methods: ['config/get'], description: '读取配置' },
      { target: '#core-fs' },
    ],
    config: { retries: 3, labels: JSON.stringify(['a', 'b']) },
    dependencies: ['#core-config', '#core-fs'],
    ...overrides,
  }
}

const DEMO = fakeEntity()
const HOST = fakeEntity({
  id: '#host',
  name: 'Melon Host',
  version: '0.1.0',
  description: '宿主内核',
  type: 'host',
  category: ['core'],
  attributes: {},
  provides: { requests: [{ method: 'host/shutdown', description: '' }], notifications: [] },
  requires: [],
  config: undefined,
  dependencies: undefined,
})

function mountDetail(entityId?: string) {
  return mount(SystemEntityDetailView, { props: { data: entityId ? { entityId } : {} } })
}

describe('SystemEntityDetailView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.state!.entities.value = [DEMO, HOST]
    h.state!.loading.value = false
  })

  it('渲染头部：name/version/id/状态/type/分组徽标', () => {
    const w = mountDetail('#plugin-demo')
    expect(w.find('.detail-name').text()).toBe('Demo 插件')
    expect(w.find('.detail-version').text()).toContain('0.2.0')
    expect(w.find('.detail-id').text()).toBe('#plugin-demo')
    expect(w.find('.state-badge').text()).toBe('运行中')
    expect(w.find('.type-badge').text()).toBe('plugin-stdio')
    expect(w.find('.group-badge').text()).toBe('外部插件')
  })

  it('渲染基本信息 + attributes/provides/requires/config 四区段', () => {
    const w = mountDetail('#plugin-demo')
    expect(w.find('.detail-desc').text()).toContain('演示外部插件')
    // 基本信息：分类 + 依赖 tag
    const badges = w.findAll('.category-badge').map((b) => b.text())
    expect(badges).toEqual(['tool', 'demo', '#core-config', '#core-fs'])
    // attributes KV：pid/mode
    expect(w.findAll('.section-attributes .kv-row')).toHaveLength(2)
    expect(w.find('.section-attributes .kv-key').text()).toBe('pid')
    expect(w.find('.section-attributes .kv-val').text()).toBe('1234')
    // provides 方法表
    expect(w.findAll('.section-provides .method-row')).toHaveLength(2)
    expect(w.find('.section-provides .method-name').text()).toBe('demo/run')
    expect(w.find('.section-provides .method-desc').text()).toBe('执行演示任务')
    // requires：target 主列 + methods/description 次级
    expect(w.findAll('.section-requires .method-row')).toHaveLength(2)
    expect(w.findAll('.section-requires .method-name')[0].text()).toBe('#core-config')
    expect(w.findAll('.section-requires .method-desc')[0].text()).toBe('config/get — 读取配置')
    expect(w.findAll('.section-requires .method-name')[1].text()).toBe('#core-fs')
    // config KV：retries/labels
    expect(w.findAll('.section-config .kv-row')).toHaveLength(2)
    expect(w.find('.section-config .kv-key').text()).toBe('retries')
    expect(w.find('.section-config .kv-val').text()).toBe('3')
  })

  it('host 实体分组徽标为核心组件；空 attributes/config 区段不渲染', () => {
    const w = mountDetail('#host')
    expect(w.find('.group-badge').text()).toBe('核心组件')
    expect(w.find('.section-attributes').exists()).toBe(false)
    expect(w.find('.section-config').exists()).toBe(false)
    // provides 仍渲染（1 条），requires 渲染"无"占位
    expect(w.findAll('.section-provides .method-row')).toHaveLength(1)
    expect(w.find('.section-requires .section-empty').text()).toBe('无')
  })

  it('data.entityId 切换时同一实例响应式更新（MainView 单挂载点）', async () => {
    const w = mountDetail('#plugin-demo')
    expect(w.find('.detail-name').text()).toBe('Demo 插件')
    await w.setProps({ data: { entityId: '#host' } })
    expect(w.find('.detail-name').text()).toBe('Melon Host')
    expect(w.find('.detail-id').text()).toBe('#host')
    expect(w.find('.group-badge').text()).toBe('核心组件')
  })

  it('空态：entityId 不在实体列表 → 不存在提示', () => {
    const w = mountDetail('#plugin-ghost')
    expect(w.find('.detail-empty').exists()).toBe(true)
    expect(w.find('.detail-empty').text()).toContain('不存在或已卸载')
    expect(w.find('.detail-empty').text()).toContain('#plugin-ghost')
  })

  it('加载态：loading 且实体列表为空 → 整区提示', () => {
    h.state!.entities.value = []
    h.state!.loading.value = true
    const w = mountDetail('#plugin-demo')
    expect(w.find('.loading-hint').exists()).toBe(true)
    expect(w.find('.detail-empty').exists()).toBe(false)
  })

  it('刷新按钮 → 调 useEntities refresh 兜底（client 组快照）', async () => {
    const w = mountDetail('#plugin-demo')
    await w.find('.op-btn').trigger('click')
    expect(h.refreshMock).toHaveBeenCalledTimes(1)
  })
})
