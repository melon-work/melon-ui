<!-- 市场面板（阶段 12C 完整 UI）
     设计依据：未公开的设计文档 §2/§3/§4、IMP-14/18/19/20/22
     - 索引信息行：常显 updatedAt 与 indexUrl，带刷新与「全部更新」入口
     - 搜索与分类筛选：关键字匹配名称/描述/ID（命中套件成员自动展开套件并高亮成员）+ 分类 chips
     - 遮蔽提示条：shadowed 非空时提示并可清理 stale 用户副本（uninstall([{ id }], false)）
     - 套件卡片（IMP-20）：顶层 = 套件 + 不属于任何套件的插件；套件汇总 installedCount/memberCount
       与可更新提示，提供安装全部/更新全部/卸载全部，展开后成员可单独安装/更新/卸载/查看详情
     - 计划确认弹窗：安装/更新/套件批量/卸载前先调 market/plan；仅目标本身且均新装时直发，
       否则弹窗展示 items（标注「依赖带入」「运行中将重启」）或卸载时的 dependents 与清配置选项
     - 进度取消：downloading 阶段提供【取消】按钮调 cancelInstall(installId)
     - 详情 Dialog：点击卡片或【详情】打开 MarketDetailDialog（requires/provides/多版本切换与回滚） -->
<template>
  <div class="market-panel">
    <!-- 索引信息行（常显：updatedAt + indexUrl + 全部更新 + 刷新） -->
    <div class="index-bar">
      <span v-if="indexMeta.indexName" class="index-name">{{ indexMeta.indexName }}</span>
      <span class="index-updated">索引更新：{{ indexMeta.updatedAt || '—' }}</span>
      <span class="index-url" :title="indexMeta.indexUrl">{{ indexMeta.indexUrl || '—' }}</span>
      <button
        v-if="updatableTargets.length > 0"
        class="update-all-btn"
        :disabled="loading"
        data-test="market-update-all"
        @click="onUpdateAll"
      >
        全部更新（{{ updatableTargets.length }}）
      </button>
      <button class="refresh-btn" :disabled="loading" data-test="market-refresh" @click="onRefresh(true)">
        ⟳ 刷新
      </button>
    </div>

    <!-- 搜索框与分类筛选 chips -->
    <div class="filter-bar">
      <input
        v-model="keyword"
        class="search-input"
        placeholder="搜索市场插件（名称 / 描述 / ID）"
        data-test="market-search"
      />
      <div v-if="categories.length > 0" class="category-chips">
        <button
          class="chip-btn"
          :class="{ active: selectedCategory === '' }"
          data-test="market-category-chip"
          @click="selectedCategory = ''"
        >
          全部
        </button>
        <button
          v-for="cat in categories"
          :key="cat"
          class="chip-btn"
          :class="{ active: selectedCategory === cat }"
          data-test="market-category-chip"
          @click="selectedCategory = cat"
        >
          {{ cat }}
        </button>
      </div>
    </div>

    <!-- 索引刷新失败但仍有旧列表：顶部细条提示（继续展示缓存内容） -->
    <div v-if="error && (items.length > 0 || bundles.length > 0)" class="market-stale">
      <span>索引刷新失败，展示的是 {{ indexMeta.updatedAt || '上次' }} 的缓存：{{ error }}</span>
      <button class="retry-btn" :disabled="loading" @click="onRefresh(true)">重试</button>
    </div>

    <!-- 遮蔽提示条（shadowed 非空时显示） -->
    <div v-if="shadowed.length > 0" class="shadowed-banner" data-test="market-shadowed-banner">
      <div v-for="s in shadowed" :key="s.id" class="shadowed-row">
        <span class="shadowed-text">
          ⚠ {{ s.id }} 的用户安装副本（v{{ s.userVersion }}）已被内置版本（v{{ s.effectiveVersion }}）取代，可清理
        </span>
        <button
          class="retry-btn"
          data-test="market-cleanup-shadowed"
          @click="onCleanupShadowed(s.id)"
        >
          清理用户副本
        </button>
      </div>
    </div>

    <!-- 加载中（骨架） -->
    <div v-if="loading && items.length === 0 && bundles.length === 0" class="market-loading">
      加载市场索引中…
    </div>

    <!-- 加载失败且无列表：错误横幅 + 重试 -->
    <div v-else-if="error && items.length === 0 && bundles.length === 0" class="market-error">
      <div class="market-error-text">⚠ 市场索引加载失败：{{ error }}</div>
      <button class="retry-btn" :disabled="loading" data-test="market-retry" @click="onRefresh(true)">
        重试
      </button>
    </div>

    <!-- 空态 -->
    <div v-else-if="filteredBundles.length === 0 && filteredStandaloneItems.length === 0" class="market-empty">
      <div class="empty-title">
        {{ keyword.trim() || selectedCategory ? '没有匹配的市场插件' : '市场索引为空' }}
      </div>
      <div class="empty-desc">
        {{ keyword.trim() || selectedCategory ? '尝试清空搜索关键字或切换分类' : '索引里还没有收录任何插件' }}
      </div>
    </div>

    <!-- 顶层列表：套件卡片 + 不属于任何套件的独立插件卡片 -->
    <div v-else class="market-list">
      <!-- 套件卡片（IMP-20） -->
      <div
        v-for="bundle in filteredBundles"
        :key="bundle.id"
        class="bundle-card"
        data-test="market-bundle-card"
      >
        <div class="bundle-header">
          <span class="bundle-tag">套件 · {{ bundle.memberCount }} 个插件</span>
          <span class="card-name">{{ bundle.name }}</span>
          <span class="bundle-summary" data-test="bundle-summary">
            已安装 {{ bundle.installedCount }} / {{ bundle.memberCount }}
          </span>
          <span v-if="bundle.updateAvailable" class="update-badge">有可用更新</span>
        </div>
        <div class="card-meta">
          <span class="card-id">{{ bundle.id }}</span>
          <span v-for="c in bundle.category" :key="c" class="category-badge">{{ c }}</span>
        </div>
        <div v-if="localizedDesc(bundle)" class="card-desc">{{ localizedDesc(bundle) }}</div>

        <div class="bundle-actions">
          <button
            class="install-btn"
            :disabled="bundleInstallTargets(bundle).length === 0"
            data-test="bundle-install-all"
            @click="onBundleInstallAll(bundle)"
          >
            安装全部
          </button>
          <button
            class="op-btn"
            :disabled="!bundle.updateAvailable || bundleUpdateTargets(bundle).length === 0"
            data-test="bundle-update-all"
            @click="onBundleUpdateAll(bundle)"
          >
            更新全部
          </button>
          <button
            class="op-btn danger"
            :disabled="bundleUninstallTargets(bundle).length === 0"
            data-test="bundle-uninstall-all"
            @click="onBundleUninstallAll(bundle)"
          >
            卸载全部
          </button>
          <button
            class="toggle-btn"
            data-test="bundle-toggle"
            @click="toggleBundle(bundle.id)"
          >
            {{ isBundleExpanded(bundle) ? '▾ 收起成员' : '▸ 展开成员' }}
          </button>
        </div>

        <!-- 套件成员列表（展开或搜索命中成员时自动展开） -->
        <div v-if="isBundleExpanded(bundle)" class="bundle-members" data-test="bundle-members">
          <div
            v-for="member in bundle.members"
            :key="member.id"
            class="bundle-member"
            :class="{ 'member-highlight': isMemberHighlighted(member) }"
            data-test="bundle-member-row"
            @click="openDetail(member)"
          >
            <div class="member-info">
              <div class="member-top">
                <span class="member-name">{{ member.name }}</span>
                <span class="card-id">{{ member.id }}</span>
                <span class="card-versions">
                  v{{ member.latestVersion }}
                  <template v-if="member.installableVersion && member.installableVersion !== member.latestVersion">
                    · 可装 v{{ member.installableVersion }}
                  </template>
                </span>
                <span
                  v-if="member.installed"
                  class="source-badge"
                  :class="`source-${member.installed.source}`"
                >
                  {{ sourceLabel(member.installed.source) }}
                  <template v-if="member.installed.source !== 'shadowed-stale'">
                    v{{ member.installed.version }}
                  </template>
                </span>
                <span v-if="member.installed && member.updateAvailable" class="update-badge">有可用更新</span>
              </div>
              <div v-if="!member.compatible && member.incompatibilityReason" class="card-incompat">
                ⛔ 不兼容：{{ member.incompatibilityReason }}
              </div>
            </div>

            <div class="member-actions" @click.stop>
              <div v-if="progressOf(member)" class="install-progress">
                <span class="progress-phase">{{ phaseText(progressOf(member)!) }}</span>
                <template v-if="isDownloading(progressOf(member)!)">
                  <div class="progress-bar">
                    <div class="progress-fill" :style="{ width: `${percent(progressOf(member)!)}%` }"></div>
                  </div>
                  <span class="progress-text">{{ percent(progressOf(member)!) }}%</span>
                  <button
                    class="op-btn danger"
                    data-test="market-cancel"
                    @click="onCancelInstall(progressOf(member)!)"
                  >
                    取消
                  </button>
                </template>
              </div>
              <template v-else>
                <button class="op-btn" data-test="market-detail" @click="openDetail(member)">详情</button>
                <button
                  v-if="member.installed?.source === 'shadowed-stale'"
                  class="op-btn"
                  data-test="market-cleanup-stale"
                  @click="onCleanupShadowed(member.id)"
                >
                  清理用户副本
                </button>
                <template v-else-if="member.installed">
                  <button
                    v-if="member.updateAvailable && member.compatible"
                    class="install-btn"
                    data-test="market-update"
                    @click="onUpdate(member)"
                  >
                    更新
                  </button>
                  <button
                    v-if="canUninstall(member)"
                    class="op-btn danger"
                    data-test="market-uninstall"
                    @click="onUninstallItems([member])"
                  >
                    卸载
                  </button>
                  <span v-if="!member.updateAvailable && !canUninstall(member)" class="installed-badge">
                    已安装
                  </span>
                </template>
                <button
                  v-else
                  class="install-btn"
                  :disabled="!member.compatible"
                  :title="
                    member.compatible
                      ? `安装 ${member.name} ${member.installableVersion ?? member.latestVersion}`
                      : member.incompatibilityReason || '本机不可安装'
                  "
                  data-test="market-install"
                  @click="onInstall(member)"
                >
                  安装
                </button>
              </template>
            </div>
          </div>
        </div>
      </div>

      <!-- 独立插件卡片（不属于任何套件） -->
      <div
        v-for="item in filteredStandaloneItems"
        :key="item.id"
        class="market-card"
        @click="openDetail(item)"
      >
        <div class="card-header">
          <span class="card-name">{{ item.name }}</span>
          <span class="card-versions">
            v{{ item.latestVersion }}
            <template v-if="item.installableVersion && item.installableVersion !== item.latestVersion">
              · 可装 v{{ item.installableVersion }}
            </template>
          </span>
        </div>
        <div class="card-meta">
          <span class="card-id">{{ item.id }}</span>
          <span v-for="c in item.category" :key="c" class="category-badge">{{ c }}</span>
        </div>
        <div v-if="localizedDesc(item)" class="card-desc">{{ localizedDesc(item) }}</div>

        <!-- 已安装来源角标（bundled / market / manual / shadowed-stale） -->
        <div class="card-badges">
          <span v-if="item.installed" class="source-badge" :class="`source-${item.installed.source}`">
            {{ sourceLabel(item.installed.source) }}
            <template v-if="item.installed.source !== 'shadowed-stale'">v{{ item.installed.version }}</template>
          </span>
          <span v-if="item.installed && item.updateAvailable" class="update-badge">有可用更新</span>
          <span v-if="item.installed?.managed" class="managed-badge">市场托管</span>
        </div>

        <!-- 不兼容原因提示 -->
        <div v-if="!item.compatible && item.incompatibilityReason" class="card-incompat">
          ⛔ 不兼容：{{ item.incompatibilityReason }}
        </div>

        <div class="card-footer" @click.stop>
          <!-- 安装进行中：阶段文案 + downloading 百分比/字节进度 + 取消按钮 -->
          <div v-if="progressOf(item)" class="install-progress">
            <span class="progress-phase">{{ phaseText(progressOf(item)!) }}</span>
            <template v-if="isDownloading(progressOf(item)!)">
              <div class="progress-bar">
                <div class="progress-fill" :style="{ width: `${percent(progressOf(item)!)}%` }"></div>
              </div>
              <span class="progress-text">
                {{ percent(progressOf(item)!) }}% · {{ formatBytes(progressOf(item)!.downloaded ?? 0) }} /
                {{ formatBytes(progressOf(item)!.total ?? 0) }}
              </span>
              <button
                class="op-btn danger"
                data-test="market-cancel"
                @click="onCancelInstall(progressOf(item)!)"
              >
                取消
              </button>
            </template>
          </div>
          <template v-else>
            <button class="op-btn" data-test="market-detail" @click="openDetail(item)">详情</button>
            <button
              v-if="item.installed?.source === 'shadowed-stale'"
              class="op-btn"
              data-test="market-cleanup-stale"
              @click="onCleanupShadowed(item.id)"
            >
              清理用户副本
            </button>
            <template v-else-if="item.installed">
              <span class="installed-badge">已安装</span>
              <button
                v-if="item.updateAvailable && item.compatible"
                class="install-btn"
                data-test="market-update"
                @click="onUpdate(item)"
              >
                更新 v{{ item.installed.version }} → v{{ item.installableVersion }}
              </button>
              <button
                v-if="canUninstall(item)"
                class="op-btn danger"
                data-test="market-uninstall"
                @click="onUninstallItems([item])"
              >
                卸载
              </button>
            </template>
            <button
              v-else
              class="install-btn"
              :disabled="!item.compatible"
              :title="
                item.compatible
                  ? `安装 ${item.name} ${item.installableVersion ?? item.latestVersion}`
                  : item.incompatibilityReason || '本机不可安装'
              "
              data-test="market-install"
              @click="onInstall(item)"
            >
              安装
            </button>
          </template>
        </div>
      </div>
    </div>

    <!-- 计划确认弹窗（安装/更新/套件批量/卸载） -->
    <ModalDialog
      v-model:visible="planDialogVisible"
      :title="planDialogTitle"
      :confirm-text="planConfirmText"
      :confirm-disabled="planConfirmDisabled"
      width="500px"
      @confirm="onConfirmPlan"
      @cancel="onCancelPlan"
    >
      <div v-if="pendingPlan" class="plan-dialog-body" data-test="market-plan-dialog">
        <!-- 安装/更新计划清单 -->
        <template v-if="pendingPlan.mode !== 'uninstall'">
          <div v-if="runningPlanItems.length > 0" class="plan-warning">
            ⚠ 以下运行中的插件将被停止并重启，进行中的任务可能会中断：
            {{ runningPlanItems.map((i) => i.id).join('、') }}
          </div>
          <div class="plan-list">
            <div
              v-for="pItem in pendingPlan.plan.items"
              :key="pItem.id"
              class="plan-item"
              data-test="plan-item"
            >
              <span class="mono plan-item-id">{{ pItem.id }}</span>
              <span class="plan-item-ver">v{{ pItem.version }}</span>
              <span class="plan-tag" :class="`action-${pItem.action}`">
                {{ actionLabel(pItem.action) }}
              </span>
              <span v-if="pItem.origin === 'dependency'" class="plan-tag dep">依赖带入</span>
              <span v-if="pItem.running" class="plan-tag running">运行中将重启</span>
              <span v-if="pItem.size" class="plan-size">{{ formatBytes(pItem.size) }}</span>
            </div>
          </div>
        </template>

        <!-- 卸载计划清单（含组外依赖方与清配置选项） -->
        <template v-else>
          <p class="plan-desc">
            将卸载并删除以下插件目录（共 {{ pendingPlan.targets.length }} 个）：
          </p>
          <div class="plan-list">
            <div v-for="t in pendingPlan.targets" :key="t.id" class="plan-item" data-test="plan-item">
              <span class="mono plan-item-id">{{ t.id }}</span>
            </div>
          </div>

          <div
            v-if="pendingDependents.length > 0"
            class="plan-dependents"
            data-test="plan-dependents"
          >
            <div class="plan-warning">
              ⚠ 以下插件依赖本次卸载目标，单独卸载会导致它们无法正常工作：
            </div>
            <div v-for="dep in pendingDependents" :key="dep.id" class="dependent-row">
              <span class="mono">{{ dep.id }}</span>
              <span class="dep-on">依赖 {{ dep.dependsOn.join('、') }}</span>
            </div>
            <button
              class="op-btn danger include-dep-btn"
              data-test="plan-include-dependents"
              @click="onIncludeDependents"
            >
              一并卸载这些依赖方
            </button>
          </div>

          <label class="purge-checkbox">
            <input
              v-model="pendingPlan.purgeConfig"
              type="checkbox"
              data-test="plan-purge-config"
            />
            <span>同时清除插件配置（#core-config private 数据）</span>
          </label>
        </template>
      </div>
    </ModalDialog>

    <!-- 插件详情 Dialog -->
    <MarketDetailDialog
      v-model:visible="detailVisible"
      :plugin-id="detailPluginId"
      :fallback-item="detailFallback"
      @install-version="onInstallVersion"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useMarket } from '@/composables/useMarket'
import { pushNotification } from '@/composables/useNotifications'
import ModalDialog from '@/components/ModalDialog.vue'
import MarketDetailDialog from './MarketDetailDialog.vue'
import type {
  InstallProgress,
  MarketBundle,
  MarketEntry,
  MarketListItem,
  MarketPhase,
  MarketPlan,
  MarketPlanDependent,
  MarketTarget,
} from '@/api/market'

const {
  items,
  bundles,
  indexMeta,
  shadowed,
  loading,
  error,
  installs,
  refresh,
  plan,
  install,
  update,
  uninstall,
  cancelInstall,
  hasLoaded,
} = useMarket()

// 独立挂载（直接进市场形态/单测）时自行首拉；PluginsView 双 Tab 在切换瞬间已发起
// refresh（loading 同步置位），此处检测到在途即跳过，避免重复请求
onMounted(() => {
  if (!hasLoaded() && !loading.value) void refresh(true)
})

// ── 搜索与分类筛选 ──

const keyword = ref('')
const selectedCategory = ref('')
const expandedBundleIds = ref<Set<string>>(new Set())

/** i18n 回退：navigator.language → zh-CN → description */
function localizedDesc(entry: MarketEntry): string {
  const i18n = entry.description_i18n
  if (i18n) {
    const lang = typeof navigator !== 'undefined' ? navigator.language : ''
    if (lang && i18n[lang]) return i18n[lang]
    if (i18n['zh-CN']) return i18n['zh-CN']
  }
  return entry.description || ''
}

function entryMatchesKeyword(entry: MarketEntry, kw: string): boolean {
  if (!kw) return true
  if (
    entry.name.toLowerCase().includes(kw) ||
    entry.id.toLowerCase().includes(kw) ||
    (entry.description ?? '').toLowerCase().includes(kw)
  ) {
    return true
  }
  if (entry.description_i18n) {
    for (const v of Object.values(entry.description_i18n)) {
      if (v.toLowerCase().includes(kw)) return true
    }
  }
  if (entry.keywords?.some((k) => k.toLowerCase().includes(kw))) {
    return true
  }
  return false
}

/** 所有分类去重并集（套件与插件共用） */
const categories = computed(() => {
  const set = new Set<string>()
  for (const b of bundles.value) {
    for (const c of b.category ?? []) set.add(c)
  }
  for (const it of items.value) {
    for (const c of it.category ?? []) set.add(c)
  }
  return [...set]
})

/** 收纳进套件的成员 id 集合（IMP-20：顶层不再重复展示） */
const bundleMemberIds = computed(() => {
  const set = new Set<string>()
  for (const b of bundles.value) {
    for (const m of b.members) set.add(m.id)
  }
  return set
})

/** 搜索命中的套件成员 id 集合（用于自动展开套件并高亮成员） */
const matchedMemberIds = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  const set = new Set<string>()
  if (!kw) return set
  for (const b of bundles.value) {
    for (const m of b.members) {
      if (entryMatchesKeyword(m, kw)) set.add(m.id)
    }
  }
  return set
})

const filteredBundles = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  const cat = selectedCategory.value
  return bundles.value.filter((b) => {
    const catOk =
      !cat ||
      (b.category ?? []).includes(cat) ||
      b.members.some((m) => (m.category ?? []).includes(cat))
    if (!catOk) return false
    if (!kw) return true
    return entryMatchesKeyword(b, kw) || b.members.some((m) => entryMatchesKeyword(m, kw))
  })
})

const filteredStandaloneItems = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  const cat = selectedCategory.value
  const hidden = bundleMemberIds.value
  return items.value.filter((item) => {
    if (hidden.has(item.id)) return false
    if (cat && !(item.category ?? []).includes(cat)) return false
    return entryMatchesKeyword(item, kw)
  })
})

/** 全部可更新插件目标（去重，跨独立插件与套件成员） */
const updatableTargets = computed<MarketTarget[]>(() => {
  const seen = new Set<string>()
  const list: MarketTarget[] = []
  for (const it of items.value) {
    if (it.updateAvailable && !seen.has(it.id)) {
      seen.add(it.id)
      list.push({ id: it.id })
    }
  }
  for (const b of bundles.value) {
    for (const m of b.members) {
      if (m.updateAvailable && !seen.has(m.id)) {
        seen.add(m.id)
        list.push({ id: m.id })
      }
    }
  }
  return list
})

function isBundleExpanded(bundle: MarketBundle): boolean {
  if (expandedBundleIds.value.has(bundle.id)) return true
  if (matchedMemberIds.value.size > 0) {
    return bundle.members.some((m) => matchedMemberIds.value.has(m.id))
  }
  return false
}

function toggleBundle(bundleId: string): void {
  const next = new Set(expandedBundleIds.value)
  if (next.has(bundleId)) {
    next.delete(bundleId)
  } else {
    next.add(bundleId)
  }
  expandedBundleIds.value = next
}

function isMemberHighlighted(member: MarketListItem): boolean {
  return matchedMemberIds.value.has(member.id)
}

function canUninstall(item: MarketListItem): boolean {
  const src = item.installed?.source
  return src === 'market' || src === 'manual'
}

// ── 套件批量目标计算 ──

function bundleInstallTargets(bundle: MarketBundle): MarketTarget[] {
  return bundle.members
    .filter((m) => !m.installed && m.compatible)
    .map((m) => ({ id: m.id }))
}

function bundleUpdateTargets(bundle: MarketBundle): MarketTarget[] {
  return bundle.members
    .filter((m) => m.updateAvailable && m.compatible)
    .map((m) => ({ id: m.id }))
}

function bundleUninstallTargets(bundle: MarketBundle): MarketTarget[] {
  return bundle.members
    .filter((m) => m.installed && m.installed.source !== 'bundled')
    .map((m) => ({ id: m.id }))
}

// ── 计划确认流程（market/plan → 按需弹窗 → install / update / uninstall）──

interface PendingPlanState {
  mode: 'install' | 'update' | 'uninstall'
  targets: MarketTarget[]
  plan: MarketPlan
  purgeConfig: boolean
}

const planDialogVisible = ref(false)
const pendingPlan = ref<PendingPlanState | null>(null)

const runningPlanItems = computed(() =>
  (pendingPlan.value?.plan.items ?? []).filter((it) => it.running),
)

const pendingDependents = computed<MarketPlanDependent[]>(
  () => pendingPlan.value?.plan.dependents ?? [],
)

const planDialogTitle = computed(() => {
  const mode = pendingPlan.value?.mode
  if (mode === 'uninstall') return '确认卸载插件'
  if (mode === 'update') return '确认更新计划'
  return '确认安装计划'
})

const planConfirmText = computed(() => {
  const mode = pendingPlan.value?.mode
  if (mode === 'uninstall') return '确认卸载'
  if (mode === 'update') return '确认更新'
  return '确认安装'
})

const planConfirmDisabled = computed(() => {
  if (!pendingPlan.value) return true
  if (pendingPlan.value.mode === 'uninstall' && pendingDependents.value.length > 0) {
    return true
  }
  return false
})

function formatMissing(missing: MarketPlan['missing']): string {
  return missing
    .map((m) => {
      const by = (m.requiredBy ?? [])
        .map((r) => (typeof r === 'string' ? r : r.version ? `${r.id}(${r.version})` : r.id))
        .join('、')
      return by ? `${m.id}（被 ${by} 需要）` : m.id
    })
    .join('；')
}

async function runWithPlan(
  targets: MarketTarget[],
  mode: 'install' | 'update' | 'uninstall',
): Promise<void> {
  if (targets.length === 0) return
  const result = await plan(targets, mode)
  if (!result) return

  if (result.missing && result.missing.length > 0) {
    pushNotification('error', `依赖缺失：${formatMissing(result.missing)}`, { source: 'market' })
    return
  }

  if (mode !== 'uninstall') {
    const planItems = result.items ?? []
    const onlyFreshTargets =
      planItems.length > 0 &&
      planItems.every((it) => it.origin === 'target' && it.action === 'install' && !it.running)
    if (onlyFreshTargets) {
      if (mode === 'update') {
        await update(targets)
      } else {
        await install(targets)
      }
      return
    }
  }

  pendingPlan.value = {
    mode,
    targets: [...targets],
    plan: result,
    purgeConfig: false,
  }
  planDialogVisible.value = true
}

async function onIncludeDependents(): Promise<void> {
  if (!pendingPlan.value) return
  const seen = new Set(pendingPlan.value.targets.map((t) => t.id))
  const nextTargets = [...pendingPlan.value.targets]
  for (const dep of pendingDependents.value) {
    if (!seen.has(dep.id)) {
      seen.add(dep.id)
      nextTargets.push({ id: dep.id })
    }
  }
  const result = await plan(nextTargets, 'uninstall')
  if (!result) return
  pendingPlan.value = {
    mode: 'uninstall',
    targets: nextTargets,
    plan: result,
    purgeConfig: pendingPlan.value.purgeConfig,
  }
}

function onConfirmPlan(): void {
  const current = pendingPlan.value
  pendingPlan.value = null
  if (!current) return
  if (current.mode === 'uninstall') {
    void uninstall(current.targets, current.purgeConfig)
  } else if (current.mode === 'update') {
    void update(current.targets)
  } else {
    void install(current.targets)
  }
}

function onCancelPlan(): void {
  pendingPlan.value = null
}

// ── 按钮动作入口 ──

function onRefresh(force: boolean): void {
  void refresh(force)
}

function onInstall(item: MarketListItem): void {
  if (!item.compatible) return
  void runWithPlan([{ id: item.id }], 'install')
}

function onUpdate(item: MarketListItem): void {
  if (!item.compatible) return
  void runWithPlan([{ id: item.id }], 'update')
}

function onUpdateAll(): void {
  if (updatableTargets.value.length === 0) return
  void runWithPlan(updatableTargets.value, 'update')
}

function onUninstallItems(list: MarketListItem[]): void {
  const targets = list.map((it) => ({ id: it.id }))
  if (targets.length === 0) return
  void runWithPlan(targets, 'uninstall')
}

function onBundleInstallAll(bundle: MarketBundle): void {
  const targets = bundleInstallTargets(bundle)
  if (targets.length === 0) return
  void runWithPlan(targets, 'install')
}

function onBundleUpdateAll(bundle: MarketBundle): void {
  const targets = bundleUpdateTargets(bundle)
  if (targets.length === 0) return
  void runWithPlan(targets, 'update')
}

function onBundleUninstallAll(bundle: MarketBundle): void {
  const targets = bundleUninstallTargets(bundle)
  if (targets.length === 0) return
  void runWithPlan(targets, 'uninstall')
}

function onCleanupShadowed(id: string): void {
  void uninstall([{ id }], false)
}

function onCancelInstall(p: InstallProgress): void {
  void cancelInstall(p.installId)
}

function onInstallVersion(target: MarketTarget): void {
  void runWithPlan([target], 'install')
}

// ── 详情 Dialog ──

const detailVisible = ref(false)
const detailPluginId = ref<string | null>(null)
const detailFallback = ref<MarketListItem | null>(null)

function openDetail(item: MarketListItem): void {
  detailPluginId.value = item.id
  detailFallback.value = item
  detailVisible.value = true
}

// ── 进度与展示映射 ──

function progressOf(item: MarketListItem): InstallProgress | undefined {
  return installs.value.get(item.id)
}

const SOURCE_LABELS: Record<string, string> = {
  bundled: '📦 随主程序分发',
  market: '市场安装',
  manual: '手动安装',
  'shadowed-stale': '用户副本已过时',
}

function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source
}

const PHASE_LABELS: Record<MarketPhase, string> = {
  downloading: '下载中',
  verifying: '校验中',
  extracting: '解压中',
  installing: '安装中',
  done: '已完成',
  error: '失败',
  cancelled: '已取消',
}

function phaseText(p: InstallProgress): string {
  const label = PHASE_LABELS[p.phase] ?? p.phase
  if (p.count && p.count > 1) {
    return `${label}（${p.position ?? 1}/${p.count}）`
  }
  return label
}

function actionLabel(action: string): string {
  if (action === 'install') return '新装'
  if (action === 'update') return '更新'
  return '无需变更'
}

function isDownloading(p: InstallProgress): boolean {
  return p.phase === 'downloading'
}

function percent(p: InstallProgress): number {
  const total = p.total ?? 0
  if (total <= 0) return 0
  return Math.min(100, Math.floor(((p.downloaded ?? 0) / total) * 100))
}

function formatBytes(n: number | undefined): string {
  if (!n || n <= 0) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}
</script>

<style scoped>
.market-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  font-size: 12px;
}

/* ── 索引信息行 ── */
.index-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
  min-width: 0;
}

.index-name {
  font-weight: 600;
  color: var(--text-bright);
  white-space: nowrap;
}

.index-updated {
  color: var(--text-secondary);
  white-space: nowrap;
  flex-shrink: 0;
}

.index-url {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
  font-family: monospace;
  font-size: 11px;
}

.update-all-btn {
  flex-shrink: 0;
  padding: 2px 8px;
  font-size: 11px;
  border-radius: 3px;
  border: 1px solid var(--accent-orange, #d18616);
  background: var(--bg-darkest);
  color: var(--text-primary);
  cursor: pointer;
}

.update-all-btn:hover:not(:disabled) {
  background: var(--accent-orange, #d18616);
  color: #fff;
}

.refresh-btn {
  flex-shrink: 0;
  padding: 2px 8px;
  font-size: 11px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  background: var(--bg-darkest);
  color: var(--text-primary);
  cursor: pointer;
}

.refresh-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.refresh-btn:disabled,
.update-all-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* ── 搜索与分类栏 ── */
.filter-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
}

.search-input {
  width: 100%;
  box-sizing: border-box;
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

.category-chips {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.chip-btn {
  padding: 1px 8px;
  font-size: 11px;
  border-radius: 10px;
  border: 1px solid var(--border-color);
  background: var(--bg-darkest);
  color: var(--text-secondary);
  cursor: pointer;
}

.chip-btn:hover {
  color: var(--text-bright);
  background: var(--bg-hover);
}

.chip-btn.active {
  color: #fff;
  background: var(--accent-orange, #d18616);
  border-color: var(--accent-orange, #d18616);
}

/* ── 遮蔽提示条 ── */
.shadowed-banner {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
  background: rgba(230, 162, 60, 0.1);
  color: #e6a23c;
  font-size: 11px;
}

.shadowed-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.shadowed-text {
  flex: 1;
  min-width: 0;
  word-break: break-all;
}

/* ── 失败横幅 / 缓存细条 ── */
.market-error {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 10px;
  padding: 8px 10px;
  border: 1px solid rgba(241, 76, 76, 0.5);
  border-radius: 4px;
  background: rgba(241, 76, 76, 0.08);
  color: #f14c4c;
}

.market-error-text {
  flex: 1;
  min-width: 0;
  word-break: break-all;
}

.market-stale {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  border-bottom: 1px solid var(--border-color);
  background: rgba(230, 162, 60, 0.1);
  color: #e6a23c;
  font-size: 11px;
}

.market-stale span {
  flex: 1;
  min-width: 0;
  word-break: break-all;
}

.retry-btn {
  flex-shrink: 0;
  padding: 2px 8px;
  font-size: 11px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  background: var(--bg-darkest);
  color: var(--text-primary);
  cursor: pointer;
}

.retry-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.retry-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.market-loading {
  padding: 16px 10px;
  color: var(--text-secondary);
  text-align: center;
}

.market-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  gap: 6px;
  color: var(--text-secondary);
}

.empty-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.empty-desc {
  font-size: 12px;
}

/* ── 卡片列表 ── */
.market-list {
  flex: 1;
  overflow-y: auto;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* ── 套件卡片 ── */
.bundle-card {
  border: 1px solid var(--border-color);
  border-left: 3px solid var(--accent-orange, #d18616);
  border-radius: 6px;
  padding: 8px 10px;
  background: var(--bg-dark);
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.bundle-header {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.bundle-tag {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 3px;
  background: rgba(209, 134, 22, 0.16);
  color: var(--accent-orange, #d18616);
  border: 1px solid rgba(209, 134, 22, 0.45);
  white-space: nowrap;
}

.bundle-summary {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-secondary);
  white-space: nowrap;
}

.bundle-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 2px;
}

.toggle-btn {
  margin-left: auto;
  padding: 2px 6px;
  font-size: 11px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.toggle-btn:hover {
  color: var(--text-bright);
}

.bundle-members {
  margin-top: 4px;
  padding-top: 6px;
  border-top: 1px dashed var(--border-color);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bundle-member {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: var(--bg-darkest);
  cursor: pointer;
}

.bundle-member:hover {
  border-color: var(--accent-orange);
}

.bundle-member.member-highlight {
  border-color: var(--accent-orange, #d18616);
  background: rgba(209, 134, 22, 0.12);
}

.member-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.member-top {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.member-name {
  font-weight: 600;
  color: var(--text-bright);
}

.member-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

/* ── 独立插件卡片 ── */
.market-card {
  border: 1px solid var(--border-color);
  border-radius: 6px;
  padding: 8px 10px;
  background: var(--bg-dark);
  display: flex;
  flex-direction: column;
  gap: 4px;
  cursor: pointer;
}

.market-card:hover {
  border-color: var(--accent-orange);
}

.card-header {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.card-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-bright);
}

.card-versions {
  font-size: 11px;
  color: var(--text-secondary);
}

.card-meta {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.card-id {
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

.card-desc {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
}

.card-badges {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.source-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 3px;
  white-space: nowrap;
  border: 1px solid var(--border-color);
  color: var(--text-secondary);
  background: var(--bg-light);
}

.source-badge.source-market {
  color: #4ec9b0;
  border-color: rgba(78, 201, 176, 0.5);
  background: rgba(78, 201, 176, 0.1);
}

.source-badge.source-bundled {
  color: #d7ba7d;
  border-color: rgba(215, 186, 125, 0.5);
  background: rgba(215, 186, 125, 0.1);
}

.source-badge.source-manual {
  color: #9cdcfe;
  border-color: rgba(156, 220, 254, 0.5);
  background: rgba(156, 220, 254, 0.1);
}

.source-badge.source-shadowed-stale {
  color: #e6a23c;
  border-color: rgba(230, 162, 60, 0.5);
  background: rgba(230, 162, 60, 0.1);
}

.update-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 3px;
  white-space: nowrap;
  color: #e6a23c;
  border: 1px solid rgba(230, 162, 60, 0.5);
  background: rgba(230, 162, 60, 0.1);
}

.managed-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 3px;
  white-space: nowrap;
  color: var(--text-secondary);
  border: 1px dashed var(--border-color);
}

.card-incompat {
  font-size: 11px;
  color: #f14c4c;
  line-height: 1.5;
  word-break: break-all;
}

.card-footer {
  display: flex;
  flex-wrap: wrap; /* 面板窄时按整颗按钮换行，不把按钮文字挤成两行 */
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 2px;
  min-height: 22px;
}

.installed-badge {
  font-size: 11px;
  color: var(--text-secondary);
  padding: 1px 6px;
  white-space: nowrap;
}

.install-btn {
  padding: 2px 12px;
  font-size: 11px;
  border-radius: 3px;
  border: 1px solid var(--accent-orange, #d18616);
  background: var(--bg-darkest);
  color: var(--text-primary);
  cursor: pointer;
  white-space: nowrap;
}

.install-btn:hover:not(:disabled) {
  background: var(--accent-orange, #d18616);
  color: #fff;
}

.install-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.op-btn {
  padding: 2px 8px;
  font-size: 11px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  background: var(--bg-darkest);
  color: var(--text-primary);
  cursor: pointer;
  white-space: nowrap;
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
  opacity: 0.45;
  cursor: not-allowed;
}

/* ── 安装进度 ── */
.install-progress {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.progress-phase {
  color: var(--text-primary);
  white-space: nowrap;
}

.progress-bar {
  flex: 1;
  min-width: 60px;
  height: 4px;
  border-radius: 2px;
  background: var(--bg-light);
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: var(--accent-orange, #d18616);
  transition: width 0.2s ease;
}

.progress-text {
  flex-shrink: 0;
  font-size: 10px;
  color: var(--text-secondary);
  font-family: monospace;
}

/* ── 计划确认弹窗 ── */
.plan-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.plan-desc {
  margin: 0;
}

.plan-warning {
  padding: 6px 8px;
  border-radius: 4px;
  border: 1px solid rgba(230, 162, 60, 0.5);
  background: rgba(230, 162, 60, 0.1);
  color: #e6a23c;
  font-size: 11px;
}

.plan-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.plan-item {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 4px 8px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: var(--bg-dark);
  font-size: 11px;
}

.plan-item-id {
  color: var(--text-bright);
}

.plan-item-ver {
  color: var(--text-secondary);
}

.plan-tag {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  color: var(--text-secondary);
}

.plan-tag.action-install {
  color: #4ec9b0;
  border-color: rgba(78, 201, 176, 0.5);
}

.plan-tag.action-update {
  color: #e6a23c;
  border-color: rgba(230, 162, 60, 0.5);
}

.plan-tag.dep {
  color: #9cdcfe;
  border-color: rgba(156, 220, 254, 0.5);
  background: rgba(156, 220, 254, 0.08);
}

.plan-tag.running {
  color: #f14c4c;
  border-color: rgba(241, 76, 76, 0.5);
  background: rgba(241, 76, 76, 0.08);
}

.plan-size {
  margin-left: auto;
  color: var(--text-secondary);
  font-family: monospace;
  font-size: 10px;
}

.plan-dependents {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dependent-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  padding: 2px 6px;
}

.dep-on {
  color: var(--text-secondary);
}

.include-dep-btn {
  align-self: flex-start;
}

.purge-checkbox {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  cursor: pointer;
  user-select: none;
}

.mono {
  font-family: monospace;
}
</style>
