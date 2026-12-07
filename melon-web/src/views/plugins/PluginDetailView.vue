<template>
  <div class="plugin-detail-view">
    <!-- 空态：插件不在列表（已卸载 / id 无效） -->
    <div v-if="!plugin" class="detail-empty">
      <div class="empty-icon">🧩</div>
      <div class="empty-title">该插件已卸载或不存在</div>
      <div class="empty-id">{{ pluginId }}</div>
    </div>

    <template v-else>
      <!-- 头部：名称/版本/状态 + 生命周期操作 -->
      <div class="detail-header">
        <span class="detail-icon">🧩</span>
        <div class="detail-title-block">
          <div class="detail-name-row">
            <span class="detail-name">{{ plugin.name }}</span>
            <span class="detail-version">v{{ plugin.version }}</span>
            <span class="state-badge" :class="stateClass(plugin.state)">
              {{ stateLabel(plugin.state) }}
            </span>
            <span
              v-if="!plugin.enabled && !isNotLoaded(plugin.state)"
              class="disabled-badge"
              data-test="plugin-disabled-badge"
            >
              已停用
            </span>
            <span
              v-if="plugin.enginesOverridden"
              class="override-badge"
              data-test="engines-overridden-badge"
              title="已通过 [plugin.override] ignore_engines 越过兼容声明"
            >
              已越过兼容声明
            </span>
          </div>
          <div class="detail-id">{{ plugin.id }}</div>
          <!-- 同名后到者：先到者生效，另一个来源目录随条目给出 -->
          <div v-if="plugin.conflictSource && plugin.state !== 'Conflict'" class="detail-conflict mono">
            ID 冲突：另有同名插件位于 {{ plugin.conflictSource }}，当前生效的是本目录
          </div>
        </div>
        <!-- 未装载条目（ID 冲突 / 无法装载）未经注册：启动/停止/重启/卸载只会得到
             plugin not found，不给操作面 -->
        <div v-if="!isNotLoaded(plugin.state)" class="detail-actions">
          <template v-if="plugin.type === 'internal'">
            <button class="op-btn" :disabled="isPending(plugin.id)" @click="restart(plugin.id)">
              重启
            </button>
          </template>
          <template v-else>
            <button
              v-if="!plugin.enabled"
              class="op-btn"
              :disabled="isPending(plugin.id)"
              data-test="plugin-enable"
              @click="onEnable"
            >
              启用
            </button>
            <template v-else>
              <button
                v-if="plugin.state !== 'Running'"
                class="op-btn"
                :disabled="isPending(plugin.id)"
                @click="start(plugin.id)"
              >
                启动
              </button>
              <button v-else class="op-btn" :disabled="isPending(plugin.id)" @click="stop(plugin.id)">
                停止
              </button>
              <button
                class="op-btn"
                :disabled="isPending(plugin.id)"
                data-test="plugin-disable"
                @click="onDisable"
              >
                停用
              </button>
              <button class="op-btn" :disabled="isPending(plugin.id)" @click="restart(plugin.id)">
                重启
              </button>
            </template>
            <button class="op-btn danger" :disabled="isPending(plugin.id)" @click="confirmUnload">
              卸载
            </button>
          </template>
        </div>
      </div>

      <!-- 无法装载（发现期被拒，未注册）：原因 + 来源目录；修好后重新扫描即可装载 -->
      <div v-if="plugin.state === 'Unsatisfied'" class="detail-unsatisfied">
        <div class="unsatisfied-title">无法装载</div>
        <div class="unsatisfied-reason">{{ plugin.reason }}</div>
        <div v-if="plugin.baseDir" class="unsatisfied-dir mono">来源目录：{{ plugin.baseDir }}</div>
      </div>
      <div v-else-if="plugin.incompatibleReason" class="detail-unsatisfied">
        <div class="unsatisfied-title">与宿主版本不兼容</div>
        <div class="unsatisfied-reason">{{ plugin.incompatibleReason }}</div>
      </div>

      <!-- 正文（滚动区） -->
      <div class="detail-body">
        <section class="detail-section">
          <div class="section-title">基本信息</div>
          <div v-if="plugin.description" class="detail-desc">{{ plugin.description }}</div>
          <div class="info-grid">
            <span class="info-label">类型</span>
            <span class="info-value">{{ typeLabel(plugin.type) }}</span>
            <span class="info-label">启用</span>
            <span class="info-value">{{ plugin.enabled ? '是' : '否' }}</span>
            <span class="info-label">分类</span>
            <span class="info-value">
              <span v-for="c in plugin.category" :key="c" class="category-badge">{{ c }}</span>
              <span v-if="!plugin.category?.length" class="info-none">无</span>
            </span>
          </div>
        </section>

        <section v-if="attributeEntries.length" class="detail-section section-attributes">
          <div class="section-title">属性</div>
          <div class="info-grid">
            <template v-for="[k, v] in attributeEntries" :key="k">
              <span class="info-label">{{ k }}</span>
              <span class="info-value mono">{{ formatAttr(v) }}</span>
            </template>
          </div>
        </section>

        <section class="detail-section section-provides">
          <div class="section-title">提供的 Request（{{ plugin.provides.requests.length }}）</div>
          <div v-if="!plugin.provides.requests.length" class="section-empty">无</div>
          <div v-for="m in plugin.provides.requests" :key="m.method" class="method-row">
            <span class="method-name mono">{{ m.method }}</span>
            <span class="method-desc">{{ m.description || '' }}</span>
          </div>
        </section>

        <section class="detail-section section-notifications">
          <div class="section-title">Notification（{{ plugin.provides.notifications.length }}）</div>
          <div v-if="!plugin.provides.notifications.length" class="section-empty">无</div>
          <div v-for="m in plugin.provides.notifications" :key="`${m.direction}:${m.method}`" class="method-row">
            <span class="method-name mono">{{ m.method }}</span>
            <span class="method-desc">{{ m.direction === 'inbound' ? '接收' : '发布' }} · {{ m.description || '' }}</span>
          </div>
        </section>

        <section class="detail-section section-requires">
          <div class="section-title">依赖与授权（{{ plugin.requires.length }}）</div>
          <div v-if="!plugin.requires.length" class="section-empty">无</div>
          <div v-for="r in plugin.requires" :key="r.target" class="require-row">
            <span class="require-target mono">{{ r.target }}</span>
            <span v-if="r.methods?.length" class="require-methods mono">
              {{ r.methods.join(', ') }}
            </span>
            <span class="require-desc">{{ r.description || '' }}</span>
          </div>
        </section>

        <section v-if="uiViews.length" class="detail-section section-ui">
          <div class="section-title">界面贡献（{{ uiViews.length }}）</div>
          <div v-for="v in uiViews" :key="v.id" class="contrib-view-row">
            <span class="contrib-icon">{{ v.icon || '◻' }}</span>
            <span class="contrib-title">{{ v.title }}</span>
            <span class="contrib-form">{{ viewFormLabel(v) }}</span>
            <button class="op-btn open-btn" @click="openContribView(v)">打开</button>
          </div>
        </section>
      </div>
    </template>

    <!-- 卸载确认（与 PluginsView 同款：保持首个 ModalDialog 位置以兼容既有单测） -->
    <ModalDialog
      v-model:visible="unloadDialogVisible"
      title="卸载插件"
      :confirm-text="isMarketRemovable(plugin) ? '卸载并删除' : '卸载'"
      @confirm="doUnload"
    >
      <p>
        确定卸载插件 <strong>{{ plugin?.name }}</strong>（{{ plugin?.id }}）？
      </p>
      <template v-if="isMarketRemovable(plugin)">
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
        确定停用正在运行的插件 <strong>{{ plugin?.name }}</strong>（{{ plugin?.id }}）？
      </p>
      <p class="unload-hint">将先停止该插件，进行中的任务可能会中断；停用状态跨重启生效。</p>
    </ModalDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { usePlugins } from '@/composables/usePlugins'
import { useMarket } from '@/composables/useMarket'
import { emitViewAction } from '@/composables/useEventBus'
import { usePluginManager } from '@/composables/usePluginManager'
import ModalDialog from '@/components/ModalDialog.vue'
import { stateClass, stateLabel, isNotLoaded } from './pluginState'
import type { PluginInfo, UiViewDecl } from '@/api/plugin'

// MainView 按 viewId 单挂载点 v-show 复用组件实例：切 tab 时 data 原地变化，
// 必须 computed 响应（AiAssistantView 的 claudeSessionId 同范式），不得 setup 期快照。
const props = defineProps<{
  data?: { pluginId?: string }
}>()

const { plugins, opPending, start, stop, restart, unload, setEnabled } = usePlugins()
const { uninstall: uninstallMarket } = useMarket()
const { activatePlugin } = usePluginManager()

const pluginId = computed(() => props.data?.pluginId || '')
// 数据源 = usePlugins 模块级单例：plugin/stateChanged 就地更新 state、Unloaded 移除该项，
// 详情页零订阅即实时；插件消失 → 空态
const plugin = computed(() => plugins.value.find((p) => p.id === pluginId.value))

const uiViews = computed(() => plugin.value?.ui?.views ?? [])
const attributeEntries = computed(() => Object.entries(plugin.value?.attributes ?? {}))

function isPending(id: string): boolean {
  return opPending.value.has(id)
}

function typeLabel(type: string): string {
  const map: Record<string, string> = {
    'plugin-stdio': '外部进程（stdio）',
    'plugin-tcp': '外部进程（TCP）',
    'plugin-static': '静态插件（无进程）',
  }
  return map[type] || type
}

function formatAttr(v: unknown): string {
  return typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)
}

function viewFormLabel(v: UiViewDecl): string {
  if (v.component) return '内建组件'
  if (v.hosted) return '托管页面'
  return '远程页面'
}

// ui.views 打开语义与 applyViewsContribution 注册方式对应（id 均带 `${pluginId}/` 命名空间）：
// - component：已在 ViewRegistry，走标准 view-action（target 由注册定义的 defaultTarget 决定）
// - hosted/url：已注册为 wujie 清单，经插件管理器激活（负责拼 URL/容器/生命周期）
function openContribView(v: UiViewDecl) {
  if (!plugin.value) return
  const fullId = `${plugin.value.id}/${v.id}`
  if (v.component) {
    emitViewAction({ viewId: fullId, action: 'open' })
  } else {
    activatePlugin(fullId)
  }
}

const unloadDialogVisible = ref(false)
const unloadPurgeConfig = ref(false)
const disableDialogVisible = ref(false)

function isMarketRemovable(p: PluginInfo | null | undefined): boolean {
  return p?.installSource === 'market' || p?.installSource === 'manual'
}

function onEnable() {
  if (plugin.value) {
    void setEnabled(plugin.value.id, true)
  }
}

function onDisable() {
  if (!plugin.value) return
  if (plugin.value.state === 'Running') {
    disableDialogVisible.value = true
  } else {
    void setEnabled(plugin.value.id, false)
  }
}

function doDisable() {
  if (plugin.value) {
    void setEnabled(plugin.value.id, false)
  }
}

function confirmUnload() {
  unloadPurgeConfig.value = false
  unloadDialogVisible.value = true
}

function doUnload() {
  const target = plugin.value
  const purge = unloadPurgeConfig.value
  unloadPurgeConfig.value = false
  if (!target) return
  if (isMarketRemovable(target)) {
    void uninstallMarket([{ id: target.id }], purge)
  } else {
    void unload(target.id)
  }
}
</script>

<style scoped>
.plugin-detail-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  overflow: hidden;
  font-size: 12px;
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

.detail-unsatisfied {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 20px;
  border-bottom: 1px solid var(--border-color);
  background: rgba(241, 76, 76, 0.08);
}

.detail-conflict {
  font-size: 12px;
  color: #e6a23c;
  line-height: 1.5;
  word-break: break-all;
}

.unsatisfied-title {
  font-size: 12px;
  font-weight: 600;
  color: #f14c4c;
}

.unsatisfied-reason,
.unsatisfied-dir {
  font-size: 12px;
  color: var(--text-primary);
  line-height: 1.5;
  word-break: break-all;
}

.detail-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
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
  grid-template-columns: 64px 1fr;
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

.mono {
  font-family: monospace;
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

.method-row,
.require-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 3px 0;
}

.method-name,
.require-target {
  color: var(--text-primary);
}

.require-methods {
  font-size: 11px;
  color: var(--text-secondary);
}

.method-desc,
.require-desc {
  color: var(--text-secondary);
}

.contrib-view-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
}

.contrib-icon {
  width: 18px;
  text-align: center;
}

.contrib-title {
  color: var(--text-primary);
  flex: 1;
  min-width: 0;
}

.contrib-form {
  font-size: 11px;
  color: var(--text-secondary);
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

.disabled-badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 3px;
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
  background: var(--bg-light);
  white-space: nowrap;
}

.override-badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 3px;
  color: #e6a23c;
  border: 1px solid rgba(230, 162, 60, 0.5);
  background: rgba(230, 162, 60, 0.1);
  white-space: nowrap;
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
