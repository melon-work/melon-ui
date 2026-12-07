<template>
  <div class="contribution-detail-view">
    <!-- 加载中（首载无数据时整区提示） -->
    <div v-if="loading && rows.length === 0" class="loading-hint">加载贡献点…</div>

    <!-- 空态：三元组无效 / 条目已从供给与禁用清单消失 -->
    <div v-else-if="!row" class="detail-empty">
      <div class="empty-icon">🎛</div>
      <div class="empty-title">该贡献条目不存在或已被移除</div>
      <div class="empty-id">{{ tripleLabel || '（未指定条目）' }}</div>
    </div>

    <template v-else>
      <!-- 头部：条目 id/贡献者/扩展点/状态/启停徽标 + 刷新 -->
      <div class="detail-header">
        <span class="detail-icon">🎛</span>
        <div class="detail-title-block">
          <div class="detail-name-row">
            <span class="detail-name">{{ row.id }}</span>
            <span class="switch-badge" :class="row.disabled ? 'off' : 'on'">
              {{ row.disabled ? '已禁用' : '启用中' }}
            </span>
            <span class="state-badge" :class="stateClass(row.state)">{{ stateLabel(row.state) }}</span>
          </div>
          <div class="detail-id">{{ tripleLabel }}</div>
        </div>
        <div class="detail-actions">
          <button class="op-btn" :disabled="loading" @click="refresh">刷新</button>
        </div>
      </div>

      <!-- 正文（滚动区）：基本信息 + 条目原文 -->
      <div class="detail-body">
        <section class="detail-section">
          <div class="section-title">基本信息</div>
          <div class="info-grid">
            <span class="info-label">贡献者</span>
            <span class="info-value mono">{{ row.contributor }}</span>
            <span class="info-label">扩展点</span>
            <span class="info-value mono">{{ row.extensionPoint }}</span>
            <template v-if="owner">
              <span class="info-label">owner</span>
              <span class="info-value mono">{{ owner }}</span>
            </template>
            <span class="info-label">启停</span>
            <span class="info-value">
              {{ row.disabled ? '已禁用（框架根源开关关闭，不进各域注册表）' : '启用中' }}
            </span>
          </div>
          <button class="op-btn plugin-link" @click="openPluginDetail">
            打开所属插件详情（{{ row.contributor }}）→
          </button>
        </section>

        <section class="detail-section section-raw">
          <div class="section-title">条目原文</div>
          <!-- 被关条目在供给层已滤除，禁用清单只记三元组，无原文可展示 -->
          <div v-if="!row.content" class="raw-empty">
            （禁用条目——供给层已滤除，无原文）
          </div>
          <pre v-else class="raw-block">{{ formatContent(row.content) }}</pre>
        </section>
      </div>
    </template>
  </div>
</template>

<!-- 贡献条目详情页（main 区视图，contribution-detail）：
     由 ContributionsView 面板行点击 emitViewAction 打开（params 三元组
     extensionPoint/contributor/entryId + detailId=rowKey）；数据源 =
     useContributions 模块级单例（与面板共享同一份供给/禁用清单缓存）。
     头部（条目 id/启停徽标/状态徽标/三元组）+ 基本信息（贡献者/扩展点/
     owner/启停说明 + 所属插件详情入口）+ 条目原文 JSON 宽幅展示
     （pretty-print + 横向滚动，自面板内展开模板迁移）；禁用条目显示
     "供给层已滤除，无原文"提示。只读视图 + 刷新兜底（开关操作仍在面板行内）。 -->
<script setup lang="ts">
import { computed } from 'vue'
import { useContributions } from '@/composables/useContributions'
import { emitViewAction } from '@/composables/useEventBus'

// MainView 按 viewId 单挂载点 v-show 复用组件实例：切 tab 时 data 原地变化，
// 必须 computed 响应（SystemEntityDetailView 的 entityId 同范式），不得 setup 期快照。
const props = defineProps<{
  data?: { extensionPoint?: string; contributor?: string; entryId?: string }
}>()

const { extensionPoints, loading, rows, refresh } = useContributions()

const extensionPoint = computed(() => props.data?.extensionPoint || '')
const contributor = computed(() => props.data?.contributor || '')
const entryId = computed(() => props.data?.entryId || '')

// 三元组定位（与 useContributions 的 rowKey 同构：`ext|contributor|id`）
const row = computed(() =>
  rows.value.find(
    (r) =>
      r.extensionPoint === extensionPoint.value &&
      r.contributor === contributor.value &&
      r.id === entryId.value,
  ) ?? null,
)

const tripleLabel = computed(() =>
  [extensionPoint.value, contributor.value, entryId.value].filter(Boolean).join(' | '),
)

/** 扩展点 owner（manifest 声明载体自证；条目被移除后扩展点可能也已消失） */
const owner = computed(
  () => extensionPoints.value.find((e) => e.extensionPoint === extensionPoint.value)?.owner,
)

const STATE_LABELS: Record<string, string> = {
  Running: '运行', Stopped: '停止', Error: '错误', Unloaded: '卸载', Disabled: '禁用',
}
function stateLabel(s: string): string { return STATE_LABELS[s] ?? s }
function stateClass(s: string): string { return s === 'Running' ? 'running' : s === 'Disabled' ? 'stopped' : 'transitioning' }

/** 条目原文 pretty-print（解析失败回落原文） */
function formatContent(content: string): string {
  try {
    return JSON.stringify(JSON.parse(content), null, 2)
  } catch {
    return content
  }
}

/** 打开所属插件详情（PluginDetailView 先例：params.pluginId 去重） */
function openPluginDetail(): void {
  if (!row.value) return
  emitViewAction({
    viewId: 'plugin-detail',
    action: 'open',
    params: { pluginId: row.value.contributor, title: row.value.contributor },
  })
}
</script>

<style scoped>
.contribution-detail-view {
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
  font-family: monospace;
  word-break: break-all;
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

.state-badge.transitioning {
  color: #d7ba7d;
  background: rgba(215, 186, 125, 0.12);
}

/* 启停徽标（框架根源开关态，区别于插件生命周期状态徽标） */
.switch-badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  white-space: nowrap;
}

.switch-badge.on {
  color: #4ec9a8;
  border-color: #4ec9a8;
}

.switch-badge.off {
  color: var(--text-secondary);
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

.info-grid {
  display: grid;
  grid-template-columns: 56px 1fr;
  gap: 6px 12px;
  align-items: baseline;
}

.info-label {
  color: var(--text-secondary);
}

.info-value {
  color: var(--text-primary);
  word-break: break-all;
}

.mono {
  font-family: monospace;
}

.raw-empty {
  color: var(--text-secondary);
}

/* 条目原文 code 块：main 宽幅下 pretty-print + 横向滚动（长行不折行） */
.raw-block {
  font-family: monospace;
  font-size: 12px;
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  padding: 10px 12px;
  margin: 0;
  overflow: auto;
  white-space: pre;
}

.op-btn {
  padding: 2px 8px;
  font-size: 11px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  background: var(--bg-darkest);
  color: var(--text-primary);
  cursor: pointer;
  align-self: flex-start;
}

.op-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.op-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.plugin-link {
  color: #4ec9b0;
}
</style>
