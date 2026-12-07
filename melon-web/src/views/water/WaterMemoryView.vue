<template>
  <div class="water-memory-view">
    <!-- type 过滤 tabs（全部 + 四类） -->
    <div class="filter-tabs">
      <button
        v-for="t in typeTabs"
        :key="t.value"
        class="filter-tab"
        :class="{ active: filter === t.value }"
        :data-type="t.value"
        @click="filter = t.value"
      >{{ t.label }}</button>
    </div>

    <!-- 加载中（照 WaterLlmSettingsView：首载无数据时整区提示） -->
    <div v-if="loading && entries.length === 0" class="loading-hint">加载记忆列表中…</div>

    <!-- 空态（工作会话模式：空根=无目录会话/未开工作区，用户级记忆本可显示——真无条目才空态） -->
    <div v-else-if="filtered.length === 0" class="empty-hint">
      <div class="empty-icon">📒</div>
      <div class="empty-title">暂无记忆</div>
      <div class="empty-sub">{{ rootPath ? '点右上 ＋ 新增一条记忆' : '当前无项目目录（仅用户级记忆可新增）——点右上 ＋ 新增一条用户级记忆' }}</div>
    </div>

    <!-- 记忆列表 -->
    <div v-else class="memory-list">
      <div
        v-for="e in filtered"
        :key="e.id"
        class="memory-row"
        title="点击查看详情"
        @click="openDetail(e)"
      >
        <div class="row-main">
          <span class="type-badge" :class="`type-${e.memoryType}`">{{ typeLabel(e.memoryType) }}</span>
          <span class="memory-title">{{ e.title }}</span>
          <span class="memory-time">{{ timeText(e) }}</span>
          <!-- 行内操作（click.stop 防误触行点击——行点击开详情，操作留面板） -->
          <div class="row-actions" @click.stop>
            <button class="op-btn" @click="onEdit(e)">编辑</button>
            <button class="op-btn danger" @click="confirmDelete(e)">删除</button>
          </div>
        </div>
        <!-- content 首行摘要（单行截断；全文见详情页） -->
        <div class="memory-summary">{{ e.content }}</div>
      </div>
    </div>

    <!-- 删除确认 -->
    <ModalDialog
      v-model:visible="deleteDialogVisible"
      title="删除记忆"
      confirm-text="删除"
      @confirm="doDelete"
    >
      <p>确定删除记忆 "{{ deleteTarget?.title }}"？</p>
      <p>删除后不可恢复。</p>
    </ModalDialog>
  </div>
</template>

<!-- Water 记忆面板（#water-memory memory/* 面板）：
     type 过滤 tabs + 列表（type 徽标 / title / 相对时间 / 摘要单行截断）。
     清单+操作留面板、详情进 main（water-detail-p2）：点击行经 emitViewAction
     在 main 区打开详情页（#water-memory/memory-detail，params.memoryId/detailId
     ——content 全文与元信息宽幅展示）；行内编辑/删除按钮（click.stop）保留
     （删除走 ModalDialog 确认）。
     headerActions：new → 打开编辑 Dialog（新建态）；refresh → 刷新列表。 -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useWaterMemory } from '@/composables/useWaterMemory'
import { onPanelAction, emitViewAction } from '@/composables/useEventBus'
import { type MemoryEntry, type MemoryType } from '@/api/water'
import { pushNotification } from '@/composables/useNotifications'
import ModalDialog from '@/components/ModalDialog.vue'

const { entries, loading, rootPath, refresh, remove } = useWaterMemory()

// ── type 过滤 tabs（value='' 即全部）──

const typeTabs: { value: '' | MemoryType; label: string }[] = [
  { value: '', label: '全部' },
  { value: 'user', label: '用户偏好' },
  { value: 'feedback', label: '反馈' },
  { value: 'project', label: '项目' },
  { value: 'reference', label: '参考' },
]

const filter = ref<'' | MemoryType>('')
const filtered = computed(() =>
  filter.value ? entries.value.filter((e) => e.memoryType === filter.value) : entries.value)

function typeLabel(t: MemoryType): string {
  const tab = typeTabs.find((x) => x.value === t)
  return tab ? tab.label : t
}

// ── 行点击 → main 区详情页（detailId=memoryId 与行 :key 同源，
//    同一条目重复点击去重为同一 tab） ──

function openDetail(e: MemoryEntry): void {
  emitViewAction({
    viewId: '#water-memory/memory-detail',
    action: 'open',
    params: { memoryId: e.id, detailId: e.id, title: e.title },
  })
}

// ── 相对时间（秒级时间戳 → 刚刚/N 分钟前/N 小时前/N 天前/日期） ──
//  createdAt/updatedAt 不同（被覆写/编辑过）显示"更新于 X"。

function relativeTime(ts: number): string {
  const diff = Date.now() / 1000 - ts
  if (diff < 60) return '刚刚'
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} 天前`
  const d = new Date(ts * 1000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function timeText(e: MemoryEntry): string {
  if (e.updatedAt > e.createdAt) return `更新于 ${relativeTime(e.updatedAt)}`
  return relativeTime(e.createdAt)
}

// ── 编辑：打开 Dialog 预填（params.entry） ──

function onEdit(e: MemoryEntry): void {
  emitViewAction({
    viewId: '#water-memory/memory-edit-dialog',
    action: 'open',
    params: { entry: e },
  })
}

// ── 删除流程：内嵌 ModalDialog 确认 ──

const deleteDialogVisible = ref(false)
const deleteTarget = ref<MemoryEntry | null>(null)

function confirmDelete(e: MemoryEntry): void {
  deleteTarget.value = e
  deleteDialogVisible.value = true
}

async function doDelete(): Promise<void> {
  const target = deleteTarget.value
  deleteTarget.value = null
  if (!target) return
  try {
    await remove(target.id)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `删除失败：${message}`, { source: 'water' })
  }
}

// ── headerActions：new → 打开编辑 Dialog（新建态无 params）；refresh → 刷新 ──

let unsubPanel: (() => void) | null = null
onMounted(() => {
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId !== '#water-memory/memory-panel') return
    if (actionId === 'new') {
      emitViewAction({ viewId: '#water-memory/memory-edit-dialog', action: 'open' })
    } else if (actionId === 'refresh') {
      void refresh()
    }
  })
})
onUnmounted(() => {
  unsubPanel?.()
})
</script>

<style scoped>
.water-memory-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  font-size: 12px;
}

/* ── type 过滤 tabs ── */

.filter-tabs {
  display: flex;
  gap: 2px;
  padding: 6px 10px 4px;
  border-bottom: 1px solid var(--border-color);
  flex-wrap: wrap;
  flex-shrink: 0;
}

.filter-tab {
  padding: 2px 10px;
  font-size: 11px;
  border-radius: 3px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.filter-tab:hover {
  color: var(--text-bright);
  background: var(--bg-hover);
}

.filter-tab.active {
  color: var(--text-bright);
  background: var(--bg-light);
  border-color: var(--border-color);
}

.loading-hint {
  padding: 16px 10px;
  color: var(--text-secondary);
  text-align: center;
}

.empty-hint {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  gap: 6px;
  color: var(--text-secondary);
  padding: 16px 10px;
  text-align: center;
}

.empty-icon { font-size: 32px; opacity: 0.5; }
.empty-title { font-size: 13px; font-weight: 500; color: var(--text-primary); }
.empty-sub { font-size: 11px; }

/* ── 列表 ── */

.memory-list {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}

.memory-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
  cursor: pointer;
}

.memory-row:hover { background: var(--bg-hover); }

.row-main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

/* type 徽标：四类各配色（浅底色 + 前景色） */
.type-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  flex-shrink: 0;
}

.type-badge.type-user { color: #4ec9b0; background: rgba(78, 201, 176, 0.12); }
.type-badge.type-feedback { color: #d7ba7d; background: rgba(215, 186, 125, 0.12); }
.type-badge.type-project { color: #569cd6; background: rgba(86, 156, 214, 0.12); }
.type-badge.type-reference { color: #c586c0; background: rgba(197, 134, 192, 0.12); }

.memory-title {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: var(--text-bright);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.memory-time {
  font-size: 10px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

/* 摘要：单行截断（全文见详情页） */
.memory-summary {
  font-size: 11px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding-left: 2px;
}

/* 行内操作（行点击开详情——.stop 防误触） */
.row-actions {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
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

.op-btn.danger:hover:not(:disabled) {
  border-color: #f14c4c;
  color: #f14c4c;
}
</style>
