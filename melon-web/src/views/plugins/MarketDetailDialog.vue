<!-- 插件市场详情 Dialog（阶段 12C）
     设计依据：未公开的设计文档 §3
     - 展示插件元信息、i18n 描述回退、requires（能力审计）、provides、工件明细
     - 展示 market/info 返回的多版本列表（含逐版本兼容状态与安装/切换/回滚按钮） -->
<template>
  <ModalDialog
    :visible="visible"
    :title="dialogTitle"
    width="580px"
    :footer="false"
    @update:visible="onVisibleChange"
  >
    <div v-if="loading" class="detail-loading" data-test="market-detail-loading">加载插件详情中…</div>

    <div v-else-if="error" class="detail-error" data-test="market-detail-error">
      <span>⚠ 加载插件详情失败：{{ error }}</span>
      <button class="action-btn" @click="loadDetail">重试</button>
    </div>

    <div v-else-if="detail" class="market-detail">
      <!-- 头部摘要 -->
      <div class="detail-summary">
        <div class="summary-top">
          <span class="detail-name">{{ detail.name }}</span>
          <span class="detail-ver">最新 v{{ detail.latestVersion }}</span>
          <span v-if="detail.installed" class="installed-tag">
            已安装 v{{ detail.installed.version }}
          </span>
        </div>
        <div class="summary-meta">
          <span class="mono">{{ detail.id }}</span>
          <span v-if="detail.author?.name">· {{ detail.author.name }}</span>
          <span v-for="c in detail.category" :key="c" class="cat-badge">{{ c }}</span>
        </div>
        <div v-if="localizedDesc" class="detail-desc">{{ localizedDesc }}</div>
      </div>

      <!-- 能力审计：requires + provides -->
      <section class="detail-section" data-test="market-detail-requires">
        <div class="section-title">能力声明（最小权限审查 · requires）</div>
        <div v-if="activeRequires.length === 0" class="section-empty">无外部能力依赖声明</div>
        <div v-else class="cap-list">
          <div v-for="req in activeRequires" :key="req.target" class="cap-row">
            <span class="cap-target mono">{{ req.target }}</span>
            <span v-if="req.methods?.length" class="cap-methods mono">
              {{ req.methods.join(', ') }}
            </span>
            <span v-if="req.description" class="cap-desc">{{ req.description }}</span>
          </div>
        </div>
      </section>

      <section class="detail-section" data-test="market-detail-provides">
        <div class="section-title">提供的能力（provides）</div>
        <div v-if="activeRequests.length === 0 && activeNotifications.length === 0" class="section-empty">
          无提供接口声明
        </div>
        <div v-else class="cap-list">
          <div v-for="req in activeRequests" :key="`req:${req.method}`" class="cap-row">
            <span class="cap-kind">Request</span>
            <span class="cap-target mono">{{ req.method }}</span>
            <span v-if="req.description" class="cap-desc">{{ req.description }}</span>
          </div>
          <div
            v-for="n in activeNotifications"
            :key="`notif:${n.direction}:${n.method}`"
            class="cap-row"
          >
            <span class="cap-kind">{{ n.direction === 'inbound' ? '接收' : '发布' }}</span>
            <span class="cap-target mono">{{ n.method }}</span>
            <span v-if="n.description" class="cap-desc">{{ n.description }}</span>
          </div>
        </div>
      </section>

      <!-- 多版本列表（含兼容状态与切换/回滚安装入口） -->
      <section class="detail-section" data-test="market-detail-versions">
        <div class="section-title">版本列表（{{ detail.versions.length }}）</div>
        <div v-if="detail.versions.length === 0" class="section-empty">暂无可用版本</div>
        <div v-else class="version-list">
          <div
            v-for="ver in detail.versions"
            :key="ver.version"
            class="version-row"
            :class="{ current: isCurrentVersion(ver.version) }"
            data-test="market-version-row"
          >
            <div class="version-main">
              <div class="version-head">
                <span class="version-num mono">v{{ ver.version }}</span>
                <span v-if="isCurrentVersion(ver.version)" class="ver-badge current">当前版本</span>
                <span v-if="ver.compatible" class="ver-badge compat">兼容</span>
                <span v-else class="ver-badge incompat" :title="ver.incompatibilityReason || '不兼容'">
                  不兼容
                </span>
                <span v-if="ver.engines" class="ver-meta mono">engines: {{ ver.engines }}</span>
                <span v-if="ver.publishedAt" class="ver-meta">{{ ver.publishedAt }}</span>
              </div>
              <div v-if="!ver.compatible && ver.incompatibilityReason" class="ver-incompat-reason">
                ⛔ {{ ver.incompatibilityReason }}
              </div>
              <div v-if="ver.changelog" class="ver-changelog">{{ ver.changelog }}</div>
              <div v-if="ver.artifacts?.length" class="ver-artifacts">
                <span
                  v-for="(art, idx) in ver.artifacts"
                  :key="`${ver.version}-${art.platform}-${idx}`"
                  class="artifact-chip mono"
                >
                  {{ art.platform }} · {{ art.format }} · {{ formatBytes(art.size) }} ·
                  {{ shortSha(art.sha256) }}
                </span>
              </div>
            </div>
            <div class="version-actions">
              <span v-if="isCurrentVersion(ver.version)" class="current-label">已安装</span>
              <button
                v-else
                class="action-btn primary"
                :disabled="!ver.compatible"
                :title="
                  ver.compatible
                    ? detail.installed
                      ? `切换/回滚到 v${ver.version}`
                      : `安装 v${ver.version}`
                    : ver.incompatibilityReason || '本机不可安装'
                "
                data-test="market-install-version"
                @click="onInstallVersion(ver)"
              >
                安装此版本
              </button>
            </div>
          </div>
        </div>
      </section>

      <div class="detail-footer">
        <button class="action-btn" data-test="market-detail-close" @click="close">关闭</button>
      </div>
    </div>
  </ModalDialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ModalDialog from '@/components/ModalDialog.vue'
import {
  marketApi,
  describeMarketError,
  type MarketDetail,
  type MarketListItem,
  type MarketTarget,
  type MarketVersion,
} from '@/api/market'
import { usePlugins } from '@/composables/usePlugins'

const props = defineProps<{
  visible: boolean
  pluginId: string | null
  fallbackItem?: MarketListItem | null
}>()

const emit = defineEmits<{
  (e: 'update:visible', v: boolean): void
  (e: 'install-version', target: MarketTarget): void
}>()

const { plugins } = usePlugins()

const loading = ref(false)
const error = ref<string | null>(null)
const detail = ref<MarketDetail | null>(null)

const dialogTitle = computed(() => {
  const name = detail.value?.name || props.fallbackItem?.name || props.pluginId || '插件详情'
  return `插件详情 · ${name}`
})

/** i18n 回退：navigator.language → zh-CN → description */
const localizedDesc = computed(() => {
  const d = detail.value
  if (!d) return ''
  const i18n = d.description_i18n
  if (i18n) {
    const lang = typeof navigator !== 'undefined' ? navigator.language : ''
    if (lang && i18n[lang]) return i18n[lang]
    if (i18n['zh-CN']) return i18n['zh-CN']
  }
  return d.description || ''
})

/** 展示能力声明的版本：优先最高可装版本，其次最新版本 */
const inspectVersion = computed<MarketVersion | undefined>(() => {
  const versions = detail.value?.versions ?? []
  return versions.find((v) => v.compatible) ?? versions[0]
})

/** 索引条目未带 requires 时回退已安装插件 manifest（未公开的设计文档 §3） */
const installedManifest = computed(() => {
  const id = detail.value?.id
  if (!id) return undefined
  return plugins.value.find((p) => p.id === id)
})

const activeRequires = computed(() => {
  const fromIndex = inspectVersion.value?.requires
  if (fromIndex && fromIndex.length > 0) return fromIndex
  return installedManifest.value?.requires ?? []
})

const activeRequests = computed(() => {
  const fromIndex = inspectVersion.value?.provides?.requests
  if (fromIndex && fromIndex.length > 0) return fromIndex
  return installedManifest.value?.provides?.requests ?? []
})

const activeNotifications = computed(() => {
  const fromIndex = inspectVersion.value?.provides?.notifications
  if (fromIndex && fromIndex.length > 0) return fromIndex
  return installedManifest.value?.provides?.notifications ?? []
})

function isCurrentVersion(version: string): boolean {
  return !!detail.value?.installed && detail.value.installed.version === version
}

async function loadDetail(): Promise<void> {
  const id = props.pluginId
  if (!id) return
  loading.value = true
  error.value = null
  try {
    detail.value = await marketApi.info(id)
  } catch (err) {
    detail.value = null
    error.value = describeMarketError(err)
  } finally {
    loading.value = false
  }
}

watch(
  [() => props.visible, () => props.pluginId],
  ([vis, id]) => {
    if (vis && id) {
      void loadDetail()
    } else if (!vis) {
      error.value = null
    }
  },
  { immediate: true },
)

function onVisibleChange(v: boolean): void {
  emit('update:visible', v)
}

function close(): void {
  emit('update:visible', false)
}

function onInstallVersion(ver: MarketVersion): void {
  if (!detail.value || !ver.compatible) return
  emit('install-version', { id: detail.value.id, version: ver.version })
  emit('update:visible', false)
}

function formatBytes(n: number | undefined): string {
  if (!n || n <= 0) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function shortSha(sha: string | undefined): string {
  if (!sha) return ''
  return sha.length > 12 ? `${sha.slice(0, 6)}…${sha.slice(-4)}` : sha
}
</script>

<style scoped>
.detail-loading {
  padding: 20px 0;
  text-align: center;
  color: var(--text-secondary);
}

.detail-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px;
  border: 1px solid rgba(241, 76, 76, 0.5);
  border-radius: 4px;
  background: rgba(241, 76, 76, 0.08);
  color: #f14c4c;
}

.market-detail {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.detail-summary {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.summary-top {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.detail-name {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-bright);
}

.detail-ver {
  font-size: 11px;
  color: var(--text-secondary);
}

.installed-tag {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 3px;
  color: #4ec9b0;
  border: 1px solid rgba(78, 201, 176, 0.5);
  background: rgba(78, 201, 176, 0.1);
}

.summary-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 11px;
  color: var(--text-secondary);
}

.cat-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  background: var(--bg-light);
  border: 1px solid var(--border-color);
  color: var(--text-secondary);
}

.detail-desc {
  margin-top: 4px;
  color: var(--text-primary);
  line-height: 1.5;
}

.detail-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.section-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-bright);
  border-bottom: 1px solid var(--border-color);
  padding-bottom: 4px;
}

.section-empty {
  font-size: 11px;
  color: var(--text-secondary);
}

.cap-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.cap-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 11px;
}

.cap-kind {
  font-size: 10px;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--bg-light);
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
}

.cap-target {
  color: var(--text-primary);
}

.cap-methods {
  color: var(--text-secondary);
}

.cap-desc {
  color: var(--text-secondary);
}

.version-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.version-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: var(--bg-dark);
}

.version-row.current {
  border-color: rgba(78, 201, 176, 0.5);
}

.version-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.version-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.version-num {
  font-weight: 600;
  color: var(--text-bright);
}

.ver-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
}

.ver-badge.current {
  color: #4ec9b0;
  background: rgba(78, 201, 176, 0.12);
  border: 1px solid rgba(78, 201, 176, 0.4);
}

.ver-badge.compat {
  color: #4ec9b0;
  background: rgba(78, 201, 176, 0.08);
}

.ver-badge.incompat {
  color: #f14c4c;
  background: rgba(241, 76, 76, 0.12);
}

.ver-meta {
  font-size: 11px;
  color: var(--text-secondary);
}

.ver-incompat-reason {
  font-size: 11px;
  color: #f14c4c;
}

.ver-changelog {
  font-size: 11px;
  color: var(--text-primary);
  white-space: pre-line;
}

.ver-artifacts {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 2px;
}

.artifact-chip {
  font-size: 10px;
  color: var(--text-secondary);
  background: var(--bg-light);
  padding: 1px 5px;
  border-radius: 3px;
}

.version-actions {
  flex-shrink: 0;
  display: flex;
  align-items: center;
}

.current-label {
  font-size: 11px;
  color: var(--text-secondary);
  padding: 2px 8px;
}

.detail-footer {
  display: flex;
  justify-content: flex-end;
  padding-top: 8px;
  border-top: 1px solid var(--border-color);
}

.action-btn {
  padding: 3px 12px;
  font-size: 11px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  background: var(--bg-darkest);
  color: var(--text-primary);
  cursor: pointer;
}

.action-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.action-btn.primary {
  border-color: var(--accent-orange, #d18616);
}

.action-btn.primary:hover:not(:disabled) {
  background: var(--accent-orange, #d18616);
  color: #fff;
}

.action-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.mono {
  font-family: monospace;
}
</style>
