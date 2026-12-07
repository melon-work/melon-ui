<!-- 插件系统面板（entity/list 全实体清单，只读）：
     三分组（核心组件/外部插件/客户端）+ 搜索 + 分组折叠；
     点击行经 emitViewAction 在 main 区打开实体详情页
     （entity-detail，params.entityId/detailId——attributes/provides/
     requires/config 宽幅详情迁出面板，面板内展开态已删除）。 -->
<template>
  <div class="system-entities-view">
    <!-- 搜索 + 刷新 -->
    <div class="search-area">
      <input v-model="keyword" class="search-input" placeholder="搜索实体（名称 / id / 描述 / 类型）" />
      <button class="refresh-btn" :disabled="loading" @click="refresh" title="刷新">
        {{ loading ? '…' : '↻' }}
      </button>
    </div>

    <div v-if="loading && entities.length === 0" class="loading-hint">加载实体列表中…</div>
    <div v-else-if="filteredTotal === 0" class="empty-hint">
      {{ keyword.trim() ? '没有匹配的实体' : '暂无实体（后端未连接？）' }}
    </div>

    <!-- 三分组：核心组件 → 外部插件 → 客户端 -->
    <div v-for="g in (['core', 'plugins', 'clients'] as EntityGroup[])" :key="g" class="group">
      <template v-if="filtered[g].length > 0">
        <div class="group-header" @click="collapsed[g] = !collapsed[g]">
          <span class="fold-icon">{{ collapsed[g] ? '▸' : '▾' }}</span>
          <span>{{ GROUP_LABEL[g] }} ({{ filtered[g].length }})</span>
        </div>
        <div v-show="!collapsed[g]" class="entity-list">
          <div v-for="e in filtered[g]" :key="e.id" class="entity-item" @click="openDetail(e)">
            <div class="entity-row">
              <span class="state-dot" :class="stateClass(e.state)"></span>
              <span class="entity-name">{{ e.name }}</span>
              <span class="type-badge">{{ e.type }}</span>
              <span class="state-text" :class="stateClass(e.state)">{{ e.state }}</span>
            </div>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useEntities, GROUP_LABEL, type EntityGroup } from '@/composables/useEntities'
import { emitViewAction } from '@/composables/useEventBus'
import type { EntityInfo } from '@/api/entity'

const { entities, grouped, loading, refresh } = useEntities()

const keyword = ref('')
const collapsed = ref<Record<string, boolean>>({})

const filterFn = (e: EntityInfo): boolean => {
  const kw = keyword.value.trim().toLowerCase()
  if (!kw) return true
  return [e.name, e.id, e.description, e.type, ...(e.category || [])]
    .filter(Boolean)
    .some((s) => String(s).toLowerCase().includes(kw))
}

const filtered = computed(() => ({
  core: grouped.value.core.filter(filterFn),
  plugins: grouped.value.plugins.filter(filterFn),
  clients: grouped.value.clients.filter(filterFn),
}))
const filteredTotal = computed(() => filtered.value.core.length + filtered.value.plugins.length + filtered.value.clients.length)

// ── 行点击 → main 区详情页（detailId 参与 App.vue resolveTabId 去重：
//    重开同一实体激活已有 tab 而非新建） ──

function openDetail(e: EntityInfo): void {
  emitViewAction({
    viewId: 'entity-detail',
    action: 'open',
    params: { entityId: e.id, detailId: e.id, title: e.name },
  })
}

function stateClass(state: string): string {
  if (state === 'Running') return 'ok'
  if (state === 'Stopped') return 'off'
  if (state === 'Error') return 'err'
  return 'off'
}

onMounted(() => {
  if (entities.value.length === 0) refresh()
})
</script>

<style scoped>
.system-entities-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow-y: auto;
  padding: 6px 8px;
  box-sizing: border-box;
  font-size: 12px;
}

.search-area {
  display: flex;
  gap: 6px;
  margin-bottom: 6px;
}
.search-input {
  flex: 1;
  padding: 4px 8px;
  border: 1px solid var(--border-color, #444);
  border-radius: 4px;
  background: var(--input-bg, #1e1e1e);
  color: inherit;
}
.refresh-btn {
  width: 28px;
  border: 1px solid var(--border-color, #444);
  border-radius: 4px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.refresh-btn:hover:not(:disabled) {
  background: var(--hover-bg, rgba(128, 128, 128, 0.15));
}

.loading-hint,
.empty-hint {
  padding: 24px 0;
  text-align: center;
  opacity: 0.7;
}

.group {
  margin-bottom: 4px;
}
.group-header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 4px;
  font-weight: 600;
  cursor: pointer;
  user-select: none;
  opacity: 0.9;
}
.fold-icon {
  width: 12px;
}

.entity-item {
  border-radius: 4px;
  padding: 0 4px;
  cursor: pointer;
}
.entity-item:hover {
  background: var(--hover-bg, rgba(128, 128, 128, 0.1));
}

.entity-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 0;
}
.entity-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.type-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 8px;
  border: 1px solid var(--border-color, #444);
  opacity: 0.85;
}
.state-text {
  font-size: 11px;
  opacity: 0.75;
}
.state-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
.state-dot.ok { background: #4ec9b0; }
.state-dot.off { background: #808080; }
.state-dot.err { background: #f14c4c; }
</style>
