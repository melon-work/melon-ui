// 实体系统 composable —— 模块级单例（与 usePlugins 同范式）
//
// 设计依据：未公开的设计文档 §3
//
// 职责：
// - entity/list 全量实体（host/internal/plugin-*/client）加载
// - 分组派生：clients / core（host+internal，host 置顶）/ plugins（外部）
// - 模块级订阅一次 plugin/stateChanged：局部更新对应项；Unloaded 移除
//
// 已知限制：client 组只反映 refresh 时刻的在线快照（client/connected 通知后端
// 不存在），系统页提供手动刷新按钮兜底。

import { computed, ref } from 'vue'
import { entityApi, type EntityInfo, type EntityType } from '@/api/entity'
import { rpcClient } from '@/api/client'

export type EntityGroup = 'clients' | 'core' | 'plugins'

export const GROUP_LABEL: Record<EntityGroup, string> = {
  clients: '客户端',
  core: '核心组件',
  plugins: '外部插件',
}

export function groupOf(type: EntityType): EntityGroup {
  if (type.startsWith('client-')) return 'clients'
  if (type === 'host' || type === 'internal') return 'core'
  return 'plugins'
}

// ── 模块级单例状态 ──

const entities = ref<EntityInfo[]>([])
const loading = ref(false)
const loaded = ref(false)

async function refresh(): Promise<void> {
  loading.value = true
  try {
    entities.value = await entityApi.list()
    loaded.value = true
  } catch (err) {
    // 调用方含 onMounted 裸挂（SystemEntitiesView）与模板 @click：不 catch 的
    // rejection 会进 ViewErrorBoundary 占位（断连窗口挂载即"渲染异常"）
    console.warn('[entities] refresh failed:', err)
  } finally {
    loading.value = false
  }
}

// stateChanged 联动：Running/Stopped/Error 更新对应项；Unloaded 移除。
// 模块级订阅一次，避免多组件调用 useEntities 重复注册。
let subscribed = false
function ensureSubscription(): void {
  if (subscribed) return
  subscribed = true
  rpcClient.onNotification('plugin/stateChanged', (params: any) => {
    const { id, state } = params || {}
    if (!id || !state) return
    if (state === 'Unloaded') {
      entities.value = entities.value.filter((e) => e.id !== id)
      return
    }
    entities.value = entities.value.map((e) => (e.id === id ? { ...e, state } : e))
  })
}

/** 三分组 + 组内排序（core 组 host 置顶，其余按 name；clients/plugins 按 name） */
const grouped = computed(() => {
  const buckets: Record<EntityGroup, EntityInfo[]> = { clients: [], core: [], plugins: [] }
  for (const e of entities.value) buckets[groupOf(e.type)].push(e)
  const byName = (a: EntityInfo, b: EntityInfo) => a.name.localeCompare(b.name)
  buckets.core.sort((a, b) => (a.type === 'host' ? -1 : b.type === 'host' ? 1 : byName(a, b)))
  buckets.plugins.sort(byName)
  buckets.clients.sort(byName)
  return buckets
})

export function useEntities() {
  ensureSubscription()
  return { entities, grouped, loading, loaded, refresh, GROUP_LABEL, groupOf }
}

// DEV 调试钩子（同 __melonPluginApi 先例）：e2e 用 app 同源实例
if (import.meta.env.DEV) {
  ;(window as any).__melonEntities = { entities, grouped, loading, refresh }
}
