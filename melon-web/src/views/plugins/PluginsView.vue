<template>
  <div class="plugins-view">
    <!-- 顶部双 Tab（纯前端状态，不涉路由）：已安装 = 存量功能原样；市场 = MarketPanel -->
    <div class="tab-bar">
      <div
        class="tab-btn"
        :class="{ active: activeTab === 'installed' }"
        role="tab"
        :aria-selected="activeTab === 'installed'"
        @click="switchTab('installed')"
      >
        已安装
      </div>
      <div
        class="tab-btn"
        :class="{ active: activeTab === 'market' }"
        role="tab"
        :aria-selected="activeTab === 'market'"
        @click="switchTab('market')"
      >
        市场
      </div>
    </div>

    <template v-if="activeTab === 'installed'">
    <!-- 搜索框 -->
    <div class="search-area">
      <input
        v-model="keyword"
        class="search-input"
        placeholder="搜索插件（名称 / id / 描述 / 分类）"
      />
      <span v-if="scanning" class="scanning-hint">扫描中…</span>
    </div>

    <!-- scan 失败可折叠列表 -->
    <div v-if="lastScan && lastScan.failed.length > 0" class="scan-failed">
      <div class="scan-failed-header" @click="failedExpanded = !failedExpanded">
        <span class="fold-icon">{{ failedExpanded ? '▾' : '▸' }}</span>
        <span>上次扫描：{{ lastScan.failed.length }} 个插件加载失败</span>
      </div>
      <div v-if="failedExpanded" class="scan-failed-list">
        <div v-for="f in lastScan.failed" :key="f.id" class="failed-item">
          <div class="failed-id">{{ f.id }}</div>
          <div class="failed-reason">{{ f.reason }}</div>
        </div>
      </div>
    </div>

    <!-- 加载中 -->
    <div v-if="loading && plugins.length === 0" class="plugins-loading">加载插件列表中…</div>

    <!-- 空态 -->
    <div v-else-if="filteredPlugins.length === 0" class="plugins-empty">
      <div class="empty-icon">🧩</div>
      <div class="empty-title">{{ keyword.trim() ? '没有匹配的插件' : '暂无已安装插件' }}</div>
      <div class="empty-desc">点击面板标题栏的 ⇊ 按钮扫描插件目录</div>
    </div>

    <!-- 插件卡片列表 -->
    <div v-else class="plugin-list">
      <div
        v-for="p in filteredPlugins"
        :key="p.id"
        class="plugin-card"
        @click="openDetail(p)"
      >
        <div class="card-header">
          <span class="plugin-name">{{ p.name }}</span>
          <span class="plugin-version">v{{ p.version }}</span>
        </div>
        <div class="card-meta">
          <span class="plugin-id">{{ p.id }}</span>
          <span v-for="c in p.category" :key="c" class="category-badge">{{ c }}</span>
        </div>
        <div v-if="p.description" class="plugin-desc">{{ p.description }}</div>
        <!-- 无法装载（发现期被拒，未注册）：原因随卡片展示——缺依赖 / 循环依赖 / 依赖方 -->
        <div v-if="p.state === 'Unsatisfied' && p.reason" class="card-reason">
          {{ p.reason }}
        </div>
        <div v-else-if="p.incompatibleReason" class="card-reason" :title="p.incompatibleReason">
          ⛔ 不兼容：{{ p.incompatibleReason }}
        </div>
        <div class="card-footer">
          <div class="card-badges">
            <span class="state-badge" :class="stateClass(p.state)">{{ stateLabel(p.state) }}</span>
            <span v-if="!p.enabled && !isNotLoaded(p.state)" class="disabled-badge" data-test="plugin-disabled-badge">
              已停用
            </span>
            <span
              v-if="p.enginesOverridden"
              class="override-badge"
              data-test="engines-overridden-badge"
              title="已通过 [plugin.override] ignore_engines 越过兼容声明"
            >
              已越过兼容声明
            </span>
            <!-- 同名后到者：先到者生效（运行态不变），冲突来源附在条目上——面板提示可见 -->
            <span
              v-if="p.conflictSource && p.state !== 'Conflict'"
              class="conflict-badge"
              :title="`同名插件的另一个来源目录：${p.conflictSource}`"
            >
              ID 冲突
            </span>
          </div>
          <!-- 未装载条目（ID 冲突 / 无法装载）未经注册，无操作面——同名由用户处置 -->
          <div v-if="!isNotLoaded(p.state)" class="card-actions" @click.stop>
            <!-- 内部插件仅允许重启（stop/unload/setEnabled 由后端 orchestrator 拒绝） -->
            <template v-if="p.type === 'internal'">
              <button class="op-btn" :disabled="isPending(p.id)" @click="onRestart(p)">重启</button>
            </template>
            <template v-else>
              <button
                v-if="!p.enabled"
                class="op-btn"
                :disabled="isPending(p.id)"
                data-test="plugin-enable"
                @click="onEnable(p)"
              >
                启用
              </button>
              <template v-else>
                <button
                  v-if="p.state !== 'Running'"
                  class="op-btn"
                  :disabled="isPending(p.id)"
                  @click="onStart(p)"
                >
                  启动
                </button>
                <button v-else class="op-btn" :disabled="isPending(p.id)" @click="onStop(p)">
                  停止
                </button>
                <button
                  class="op-btn"
                  :disabled="isPending(p.id)"
                  data-test="plugin-disable"
                  @click="onDisable(p)"
                >
                  停用
                </button>
                <button class="op-btn" :disabled="isPending(p.id)" @click="onRestart(p)">重启</button>
              </template>
              <button class="op-btn danger" :disabled="isPending(p.id)" @click="confirmUnload(p)">
                卸载
              </button>
            </template>
          </div>
        </div>
      </div>
    </div>

    <!-- 卸载确认 -->
    <ModalDialog
      v-model:visible="unloadDialogVisible"
      title="卸载插件"
      :confirm-text="isMarketRemovable(unloadTarget) ? '卸载并删除' : '卸载'"
      @confirm="doUnload"
    >
      <p>
        确定卸载插件 <strong>{{ unloadTarget?.name }}</strong>（{{ unloadTarget?.id }}）？
      </p>
      <template v-if="isMarketRemovable(unloadTarget)">
        <p class="unload-hint">将停止插件并删除用户目录下的插件文件。</p>
        <label class="purge-checkbox">
          <input v-model="unloadPurgeConfig" type="checkbox" data-test="unload-purge-config" />
          <span>同时清除插件配置（#core-config private 数据）</span>
        </label>
      </template>
      <p v-else class="unload-hint">文件保留，再次扫描会重新加载；彻底卸载请删除插件目录。</p>
    </ModalDialog>

    <!-- 停用运行中插件确认 -->
    <ModalDialog
      v-model:visible="disableDialogVisible"
      title="停用插件"
      confirm-text="停用"
      @confirm="doDisable"
    >
      <p>
        确定停用正在运行的插件 <strong>{{ disableTarget?.name }}</strong>（{{ disableTarget?.id }}）？
      </p>
      <p class="unload-hint">将先停止该插件，进行中的任务可能会中断；停用状态跨重启生效。</p>
    </ModalDialog>
    </template>

    <!-- 市场 Tab：MarketPanel 自己消费 useMarket 单例状态；首拉由 switchTab 触发 -->
    <MarketPanel v-else />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { usePlugins } from '@/composables/usePlugins'
import { useMarket } from '@/composables/useMarket'
import { emitViewAction, onPanelAction } from '@/composables/useEventBus'
import ModalDialog from '@/components/ModalDialog.vue'
import MarketPanel from './MarketPanel.vue'
import { stateClass, stateLabel, isNotLoaded } from './pluginState'
import type { PluginInfo } from '@/api/plugin'

const {
  plugins,
  loading,
  scanning,
  lastScan,
  opPending,
  refresh,
  start,
  stop,
  restart,
  unload,
  setEnabled,
  scan,
  matches,
} = usePlugins()

const keyword = ref('')
const failedExpanded = ref(false)

// ── 双 Tab（阶段 12B）：已安装默认；市场 Tab 首次切入 refresh(true)（走网络），之后 refresh(false) ──
const activeTab = ref<'installed' | 'market'>('installed')
const marketEntered = ref(false)
const { refresh: refreshMarket, uninstall: uninstallMarket } = useMarket()

function switchTab(tab: 'installed' | 'market') {
  if (activeTab.value === tab) return
  activeTab.value = tab
  if (tab === 'market') {
    const force = !marketEntered.value
    marketEntered.value = true
    void refreshMarket(force)
  }
}

const filteredPlugins = computed(() => plugins.value.filter((p) => matches(p, keyword.value)))

function isPending(id: string): boolean {
  return opPending.value.has(id)
}

// 卡片点击 → main 区打开插件详情 tab（tabId 由 resolveTabId 按 pluginId 去重，重复点击聚焦）
function openDetail(p: PluginInfo) {
  emitViewAction({
    viewId: 'plugin-detail',
    action: 'open',
    params: { pluginId: p.id, title: p.name },
  })
}

function onStart(p: PluginInfo) {
  start(p.id)
}

function onStop(p: PluginInfo) {
  stop(p.id)
}

function onRestart(p: PluginInfo) {
  restart(p.id)
}

function onEnable(p: PluginInfo) {
  void setEnabled(p.id, true)
}

// 停用运行中插件先弹确认，已停止插件直接停用
const disableDialogVisible = ref(false)
const disableTarget = ref<PluginInfo | null>(null)

function onDisable(p: PluginInfo) {
  if (p.state === 'Running') {
    disableTarget.value = p
    disableDialogVisible.value = true
  } else {
    void setEnabled(p.id, false)
  }
}

function doDisable() {
  if (disableTarget.value) {
    void setEnabled(disableTarget.value.id, false)
  }
  disableTarget.value = null
}

// 卸载确认（ModalDialog）：market/manual 走 marketApi.uninstall（可清配置），bundled 走 pluginApi.unload
const unloadDialogVisible = ref(false)
const unloadTarget = ref<PluginInfo | null>(null)
const unloadPurgeConfig = ref(false)

function isMarketRemovable(p: PluginInfo | null | undefined): boolean {
  return p?.installSource === 'market' || p?.installSource === 'manual'
}

function confirmUnload(p: PluginInfo) {
  unloadTarget.value = p
  unloadPurgeConfig.value = false
  unloadDialogVisible.value = true
}

function doUnload() {
  const target = unloadTarget.value
  const purge = unloadPurgeConfig.value
  unloadTarget.value = null
  unloadPurgeConfig.value = false
  if (!target) return
  if (isMarketRemovable(target)) {
    void uninstallMarket([{ id: target.id }], purge)
  } else {
    void unload(target.id)
  }
}

// headerActions：scan → 扫描插件目录；refresh → 刷新列表
let unsubPanel: (() => void) | null = null
onMounted(() => {
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId !== 'plugins') return
    if (actionId === 'scan') {
      scan()
    } else if (actionId === 'refresh') {
      refresh()
    }
  })
})
onUnmounted(() => {
  unsubPanel?.()
})
</script>

<style scoped>
.plugins-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  font-size: 12px;
}

/* ── 双 Tab（阶段 12B）：div 形态 tab（现有单测断言未装载卡片无 button 元素）── */
.tab-bar {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 4px 10px 0;
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
}

.tab-btn {
  padding: 4px 12px;
  font-size: 12px;
  color: var(--text-secondary);
  cursor: pointer;
  border: 1px solid transparent;
  border-bottom: none;
  border-radius: 4px 4px 0 0;
  user-select: none;
}

.tab-btn:hover {
  color: var(--text-bright);
}

.tab-btn.active {
  color: var(--accent-orange);
  border-color: var(--border-color);
  background: var(--bg-dark);
  font-weight: 600;
}

.search-area {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-color);
}

.search-input {
  flex: 1;
  min-width: 0;
  padding: 4px 8px;
  font-size: 12px;
  color: var(--text-primary);
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  outline: none;
}

.search-input:focus {
  border-color: var(--accent-orange);
}

.scanning-hint {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--text-secondary);
}

.scan-failed {
  border-bottom: 1px solid var(--border-color);
  background: rgba(241, 76, 76, 0.08);
}

.scan-failed-header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  font-size: 11px;
  color: #f14c4c;
  cursor: pointer;
  user-select: none;
}

.fold-icon {
  width: 10px;
}

.scan-failed-list {
  padding: 0 10px 8px 24px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.failed-item {
  font-size: 11px;
}

.failed-id {
  color: var(--text-primary);
  font-family: monospace;
}

.failed-reason {
  color: var(--text-secondary);
  word-break: break-all;
}

.plugins-loading {
  padding: 16px 10px;
  color: var(--text-secondary);
  text-align: center;
}

.plugins-empty {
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

.empty-desc {
  font-size: 12px;
}

.plugin-list {
  flex: 1;
  overflow-y: auto;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.plugin-card {
  border: 1px solid var(--border-color);
  border-radius: 6px;
  padding: 8px 10px;
  background: var(--bg-dark);
  display: flex;
  flex-direction: column;
  gap: 4px;
  cursor: pointer;
}

.plugin-card:hover {
  border-color: var(--accent-orange);
}

.card-header {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.plugin-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-bright);
}

.plugin-version {
  font-size: 11px;
  color: var(--text-secondary);
}

.card-meta {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.plugin-id {
  font-size: 11px;
  font-family: monospace;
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

.plugin-desc {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
}

.card-reason {
  font-size: 11px;
  color: #f14c4c;
  line-height: 1.5;
  word-break: break-all;
}

.card-badges {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.disabled-badge {
  padding: 0 6px;
  border-radius: 3px;
  font-size: 11px;
  line-height: 18px;
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
  background: var(--bg-light);
  white-space: nowrap;
}

.override-badge {
  padding: 0 6px;
  border-radius: 3px;
  font-size: 11px;
  line-height: 18px;
  color: #e6a23c;
  border: 1px solid rgba(230, 162, 60, 0.5);
  background: rgba(230, 162, 60, 0.1);
  white-space: nowrap;
}

.conflict-badge {
  padding: 0 6px;
  border-radius: 3px;
  font-size: 11px;
  line-height: 18px;
  color: #e6a23c;
  border: 1px solid rgba(230, 162, 60, 0.5);
  white-space: nowrap;
}

.card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-top: 2px;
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

.card-actions {
  display: flex;
  gap: 4px;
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

.op-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.unload-hint {
  margin-top: 8px;
  color: var(--text-secondary);
  font-size: 11px;
}

.purge-checkbox {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
  font-size: 12px;
  cursor: pointer;
  user-select: none;
}
</style>
