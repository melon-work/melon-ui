<template>
  <div class="system-entity-detail-view">
    <!-- 加载中（首载无数据时整区提示） -->
    <div v-if="loading && entities.length === 0" class="loading-hint">加载实体列表…</div>

    <!-- 空态：entityId 无效 / 实体列表中不存在（已卸载） -->
    <div v-else-if="!entity" class="detail-empty">
      <div class="empty-icon">⚙</div>
      <div class="empty-title">该实体不存在或已卸载</div>
      <div class="empty-id">{{ entityId || '（未指定 entityId）' }}</div>
    </div>

    <template v-else>
      <!-- 头部：名称/版本/状态/类型/分组徽标 + 刷新 -->
      <div class="detail-header">
        <span class="detail-icon">⚙</span>
        <div class="detail-title-block">
          <div class="detail-name-row">
            <span class="detail-name">{{ entity.name }}</span>
            <span class="detail-version">v{{ entity.version || '-' }}</span>
            <span class="state-badge" :class="stateClass(entity.state)">
              {{ stateLabel(entity.state) }}
            </span>
            <span class="type-badge">{{ entity.type }}</span>
            <span v-if="groupLabel" class="group-badge">{{ groupLabel }}</span>
          </div>
          <div class="detail-id">{{ entity.id }}</div>
        </div>
        <div class="detail-actions">
          <button class="op-btn" :disabled="loading" @click="refresh">刷新</button>
        </div>
      </div>

      <!-- 正文（滚动区）：基本信息 + attributes/provides/requires/config 四区段 -->
      <div class="detail-body">
        <section class="detail-section">
          <div class="section-title">基本信息</div>
          <div v-if="entity.description" class="detail-desc">{{ entity.description }}</div>
          <div class="info-grid">
            <span class="info-label">分类</span>
            <span class="info-value">
              <span v-for="c in entity.category" :key="c" class="category-badge">{{ c }}</span>
              <span v-if="!entity.category?.length" class="info-none">无</span>
            </span>
            <template v-if="deps.length">
              <span class="info-label">依赖</span>
              <span class="info-value">
                <span v-for="d in deps" :key="d" class="category-badge">{{ d }}</span>
              </span>
            </template>
          </div>
        </section>

        <section v-if="attributeEntries.length" class="detail-section section-attributes">
          <div class="section-title">attributes（{{ attributeEntries.length }}）</div>
          <div class="kv-table">
            <div v-for="[k, v] in attributeEntries" :key="k" class="kv-row">
              <code class="kv-key">{{ k }}</code>
              <code class="kv-val">{{ formatVal(v) }}</code>
            </div>
          </div>
        </section>

        <section class="detail-section section-provides">
          <div class="section-title">provides.requests（{{ entity.provides.requests.length }}）</div>
          <div v-if="!entity.provides.requests.length" class="section-empty">无</div>
          <div v-for="m in entity.provides.requests" :key="m.method" class="method-row">
            <code class="method-name">{{ m.method }}</code>
            <span class="method-desc">{{ m.description || '' }}</span>
          </div>
        </section>

        <section class="detail-section section-notifications">
          <div class="section-title">provides.notifications（{{ entity.provides.notifications.length }}）</div>
          <div v-if="!entity.provides.notifications.length" class="section-empty">无</div>
          <div v-for="m in entity.provides.notifications" :key="`${m.direction}:${m.method}`" class="method-row">
            <code class="method-name">{{ m.method }}</code>
            <span class="method-desc">{{ m.direction === 'inbound' ? '接收' : '发布' }} · {{ m.description || '' }}</span>
          </div>
        </section>

        <section class="detail-section section-requires">
          <div class="section-title">requires（{{ entity.requires.length }}）</div>
          <div v-if="!entity.requires.length" class="section-empty">无</div>
          <div class="method-table">
            <!-- §4.3 target 主键：target 为授权单元（主列），methods/description 为次级审计信息；
                 旧形状条目（target 空串）以索引兜底 key 并占位显示 -->
            <div v-for="(r, i) in entity.requires" :key="r.target || `legacy-${i}`" class="method-row">
              <code class="method-name">{{ r.target || '(未声明 target)' }}</code>
              <span class="method-desc">{{ requiresSecondary(r) }}</span>
            </div>
          </div>
        </section>

        <section v-if="configEntries.length" class="detail-section section-config">
          <div class="section-title">config（{{ configEntries.length }}）</div>
          <div class="kv-table">
            <div v-for="[k, v] in configEntries" :key="k" class="kv-row">
              <code class="kv-key">{{ k }}</code>
              <code class="kv-val">{{ formatVal(v) }}</code>
            </div>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>

<!-- 插件系统实体详情页（main 区视图，entity-detail）：
     由 SystemEntitiesView 面板行点击 emitViewAction 打开（params.entityId）；
     数据源 = useEntities 模块级单例（与面板共享 entity/list 缓存，
     plugin/stateChanged 就地更新 state、Unloaded 移除——详情页零订阅即实时）。
     头部（名称/版本/状态/类型/分组徽标）+ 基本信息（描述/分类/依赖）+
     attributes/provides/requires/config 四区段自面板内展开模板迁移，
     适配 main 宽度排版（PluginDetailView 的头部+分区风格；KV 值横向滚动）。
     只读视图 + 刷新按钮兜底（client 组仅 refresh 时刻快照）。 -->
<script setup lang="ts">
import { computed } from 'vue'
import { useEntities, GROUP_LABEL, type EntityGroup } from '@/composables/useEntities'
import { stateClass, stateLabel } from '@/views/plugins/pluginState'
import type { EntityInfo } from '@/api/entity'
import type { RequiresDecl } from '@/api/plugin'

// MainView 按 viewId 单挂载点 v-show 复用组件实例：切 tab 时 data 原地变化，
// 必须 computed 响应（PluginDetailView 的 pluginId 同范式），不得 setup 期快照。
const props = defineProps<{
  data?: { entityId?: string }
}>()

const { entities, grouped, loading, refresh } = useEntities()

const entityId = computed(() => props.data?.entityId || '')

// 三分组合并按 id 查找（core → plugins → clients），同时携带所属分组标签
const found = computed<{ entity: EntityInfo; group: EntityGroup } | null>(() => {
  for (const g of ['core', 'plugins', 'clients'] as EntityGroup[]) {
    const hit = grouped.value[g].find((e) => e.id === entityId.value)
    if (hit) return { entity: hit, group: g }
  }
  return null
})
const entity = computed(() => found.value?.entity)
const groupLabel = computed(() => (found.value ? GROUP_LABEL[found.value.group] : ''))

const deps = computed(() => entity.value?.dependencies || [])
const attributeEntries = computed(() => Object.entries(entity.value?.attributes ?? {}))
const configEntries = computed(() => Object.entries(entity.value?.config ?? {}))

// ── 展示辅助（自 SystemEntitiesView 迁移） ──

/** requires 次级信息：methods 列表 + description（§4.3，两者均可选/无强制力） */
function requiresSecondary(r: RequiresDecl): string {
  const parts: string[] = []
  if (r.methods && r.methods.length) parts.push(r.methods.join(', '))
  if (r.description) parts.push(r.description)
  return parts.join(' — ')
}

function formatVal(v: unknown): string {
  return typeof v === 'object' && v !== null ? JSON.stringify(v, null, 2) : String(v)
}
</script>

<style scoped>
.system-entity-detail-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  overflow: hidden;
  font-size: 12px;
}

.loading-hint {
  padding: 24px;
  color: var(--text-secondary);
  text-align: center;
}

.detail-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  gap: 8px;
  color: var(--text-secondary);
}

.empty-icon {
  font-size: 32px;
  opacity: 0.5;
}

.empty-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.empty-id {
  font-family: monospace;
  font-size: 11px;
}

.detail-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border-color);
}

.detail-icon {
  font-size: 32px;
}

.detail-title-block {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.detail-name-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.detail-name {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-bright);
}

.detail-version {
  font-size: 12px;
  color: var(--text-secondary);
}

.detail-id {
  font-size: 11px;
  font-family: monospace;
  color: var(--text-secondary);
}

.detail-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.type-badge,
.group-badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  color: var(--text-secondary);
  white-space: nowrap;
}

.state-badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 3px;
  white-space: nowrap;
}

.state-badge.running {
  color: #4ec9b0;
  background: rgba(78, 201, 176, 0.12);
}

.state-badge.stopped {
  color: var(--text-secondary);
  background: var(--bg-light);
}

.state-badge.error {
  color: #f14c4c;
  background: rgba(241, 76, 76, 0.12);
}

.state-badge.transitioning {
  color: #d7ba7d;
  background: rgba(215, 186, 125, 0.12);
}

.detail-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.detail-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.section-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-bright);
  border-bottom: 1px solid var(--border-color);
  padding-bottom: 4px;
}

.detail-desc {
  color: var(--text-primary);
  line-height: 1.6;
}

.info-grid {
  display: grid;
  grid-template-columns: 48px 1fr;
  gap: 6px 12px;
  align-items: baseline;
}

.info-label {
  color: var(--text-secondary);
}

.info-value {
  color: var(--text-primary);
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.info-none {
  color: var(--text-secondary);
}

.category-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  background: var(--bg-light);
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
}

.section-empty {
  color: var(--text-secondary);
}

/* KV 表（attributes/config）：main 宽度下 key 固定列、值 code 块横向滚动（长 JSON 不折行） */
.kv-table,
.method-table {
  border: 1px solid var(--border-color);
  border-radius: 4px;
  overflow: hidden;
}

.kv-row,
.method-row {
  display: flex;
  gap: 12px;
  padding: 3px 10px;
  align-items: baseline;
}

.kv-row + .kv-row,
.method-row + .method-row {
  border-top: 1px solid var(--border-color);
}

.kv-key,
.method-name {
  color: #4ec9b0;
  flex-shrink: 0;
  font-family: monospace;
}

.kv-val {
  opacity: 0.85;
  font-family: monospace;
  white-space: pre;
  overflow-x: auto;
  min-width: 0;
  flex: 1;
}

.method-desc {
  opacity: 0.85;
  color: var(--text-secondary);
  word-break: break-all;
  min-width: 0;
}

/* provides 无边框清单式（method 名 + 描述，宽幅两列自然伸展） */
.section-provides .method-row {
  padding: 3px 0;
  gap: 16px;
}

.op-btn {
  padding: 2px 8px;
  font-size: 11px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  background: var(--bg-darkest);
  color: var(--text-primary);
  cursor: pointer;
}

.op-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.op-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
