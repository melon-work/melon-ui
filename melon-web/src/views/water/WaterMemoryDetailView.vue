<template>
  <div class="water-memory-detail-view">
    <!-- 加载中（首载无数据时整区提示） -->
    <div v-if="loading && !entry" class="loading-hint">加载记忆详情…</div>

    <!-- 空态：未指定条目 / 列表中不存在（面板外已删除） -->
    <div v-else-if="!entry" class="detail-empty">
      <div class="empty-icon">📒</div>
      <div class="empty-title">该记忆已删除或不存在</div>
      <div class="empty-id">{{ memoryId || '（未指定 memoryId）' }}</div>
      <div class="empty-sub">请从「Water 记忆」面板点击记忆行打开详情</div>
    </div>

    <template v-else>
      <!-- 头部：title + type 徽标 + 快捷操作 -->
      <div class="detail-header">
        <span class="detail-icon">📒</span>
        <div class="detail-title-block">
          <div class="detail-name-row">
            <span class="detail-name">{{ entry.title }}</span>
            <span class="type-badge" :class="`type-${entry.memoryType}`">{{ typeLabel(entry.memoryType) }}</span>
          </div>
          <div class="detail-sub mono">{{ entry.id }}</div>
        </div>
        <div class="detail-actions">
          <button class="op-btn" @click="onEdit()">编辑</button>
          <button class="op-btn danger" @click="confirmDelete">删除</button>
        </div>
      </div>

      <!-- 正文（滚动区） -->
      <div class="detail-body">
        <!-- 元信息 -->
        <section class="detail-section">
          <div class="section-title">元信息</div>
          <div class="info-grid">
            <span class="info-label">ID</span>
            <span class="info-value mono">{{ entry.id }}</span>
            <span class="info-label">分类</span>
            <span class="info-value">{{ typeLabel(entry.memoryType) }}</span>
            <span class="info-label">创建时间</span>
            <span class="info-value">{{ formatTime(entry.createdAt) }}</span>
            <span class="info-label">更新时间</span>
            <span class="info-value">{{ entry.updatedAt > entry.createdAt ? `${formatTime(entry.updatedAt)}（编辑过）` : '同创建时间（未编辑）' }}</span>
          </div>
        </section>

        <!-- content 全文 -->
        <section class="detail-section">
          <div class="section-title">内容全文</div>
          <pre class="memory-content">{{ entry.content || '（内容为空）' }}</pre>
        </section>
      </div>
    </template>

    <!-- 删除确认（复用面板流程：memory/delete RPC） -->
    <ModalDialog v-model:visible="deleteDialogVisible" title="删除记忆" confirm-text="删除" @confirm="doDelete">
      <p>确定删除记忆 "{{ entry?.title }}"？</p>
      <p>删除后不可恢复。</p>
    </ModalDialog>
  </div>
</template>

<!-- Water 记忆详情页（main 区视图，#water-memory/memory-detail）：
     由 WaterMemoryView 面板行点击 emitViewAction 打开（params.memoryId/detailId）。
     数据源 = useWaterMemory 模块级单例 entries（memory/list 全量条目；与面板共享
     缓存，面板先开直接命中，详情页先开触发惰性首拉——rootPath 跟随活跃会话主目录）。
     只读展示为主：元信息（id/分类/创建与更新时间）+ content 全文 pre（面板仅
     单行摘要，宽幅详情价值所在）。快捷操作沿用既有入口：编辑开既有
     memory-edit-dialog（params.entry 预填）、删除走确认弹窗 + memory/delete
     （与面板同款逻辑；rootPath 由 composable 单例统一供给）。 -->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { useWaterMemory } from '@/composables/useWaterMemory'
import { emitViewAction } from '@/composables/useEventBus'
import { pushNotification } from '@/composables/useNotifications'
import { type MemoryType } from '@/api/water'
import ModalDialog from '@/components/ModalDialog.vue'

// MainView 按 viewId 单挂载点 v-show 复用组件实例：切 tab 时 data 原地变化，
// 必须 computed 响应（WaterMcpDetailView 的 serverId 同范式），不得 setup 期快照。
const props = defineProps<{
  data?: { memoryId?: string }
}>()

const memoryId = computed(() => props.data?.memoryId || '')

const { entries, loading, remove } = useWaterMemory()

const entry = computed(() => entries.value.find((e) => e.id === memoryId.value) ?? null)

// ── 展示辅助 ──

const typeLabels: Record<MemoryType, string> = {
  user: '用户偏好',
  feedback: '反馈',
  project: '项目',
  reference: '参考',
}

function typeLabel(t: MemoryType): string {
  return typeLabels[t] ?? t
}

/** 秒级时间戳 → YYYY-MM-DD HH:mm（详情页用绝对时间，面板用相对时间） */
function formatTime(ts: number): string {
  const d = new Date(ts * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// ── 快捷操作：编辑（开既有 Dialog 预填）/ 删除（确认 → memory/delete） ──

function onEdit(): void {
  if (!entry.value) return
  emitViewAction({
    viewId: '#water-memory/memory-edit-dialog',
    action: 'open',
    params: { entry: entry.value },
  })
}

const deleteDialogVisible = ref(false)

function confirmDelete(): void {
  deleteDialogVisible.value = true
}

async function doDelete(): Promise<void> {
  const target = entry.value
  if (!target) return
  try {
    await remove(target.id)
    pushNotification('success', `记忆 "${target.title}" 已删除`, { source: 'water' })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `删除失败：${message}`, { source: 'water' })
  }
}
</script>

<style scoped>
.water-memory-detail-view {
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

.empty-icon { font-size: 32px; opacity: 0.5; }
.empty-title { font-size: 13px; font-weight: 500; color: var(--text-primary); }
.empty-id { font-family: var(--font-mono, 'Consolas', 'Courier New', monospace); font-size: 11px; }
.empty-sub { font-size: 11px; }

.detail-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border-color);
}

.detail-icon { font-size: 28px; }

.detail-title-block {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.detail-name-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.detail-name {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-bright);
}

/* type 徽标：四类各配色（与面板同款） */
.type-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
}

.type-badge.type-user { color: #4ec9b0; background: rgba(78, 201, 176, 0.12); }
.type-badge.type-feedback { color: #d7ba7d; background: rgba(215, 186, 125, 0.12); }
.type-badge.type-project { color: #569cd6; background: rgba(86, 156, 214, 0.12); }
.type-badge.type-reference { color: #c586c0; background: rgba(197, 134, 192, 0.12); }

.detail-sub {
  font-size: 11px;
  color: var(--text-secondary);
}

.mono { font-family: var(--font-mono, 'Consolas', 'Courier New', monospace); }

.detail-actions {
  display: flex;
  gap: 6px;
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

.op-btn.danger { color: #f14c4c; }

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

.info-grid {
  display: grid;
  grid-template-columns: 84px 1fr;
  gap: 6px 12px;
  align-items: baseline;
}

.info-label { color: var(--text-secondary); }

.info-value {
  color: var(--text-primary);
  word-break: break-all;
}

/* content 全文 pre：保留换行（与面板展开态同款形态，宽幅展示） */
.memory-content {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: var(--bg-darkest);
  font-family: var(--font-mono, 'Consolas', 'Courier New', monospace);
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-primary);
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
