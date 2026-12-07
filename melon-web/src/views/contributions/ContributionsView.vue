<template>
  <div class="contributions-view">
    <!-- 统计行 -->
    <div class="stat-chips">
      <span class="chip">扩展点 {{ extensionPoints.length }}</span>
      <span class="chip">贡献者 {{ contributorCount }}</span>
      <span class="chip">条目 {{ rows.length }}</span>
      <span class="chip warn" :class="{ active: disabledCount > 0 }">已禁用 {{ disabledCount }}</span>
      <span class="view-toggle">
        <button :class="{ on: mode === 'type' }" @click="mode = 'type'">按类型</button>
        <button :class="{ on: mode === 'plugin' }" @click="mode = 'plugin'">按插件</button>
      </span>
    </div>

    <div v-if="loading && rows.length === 0" class="loading-hint">加载贡献点…</div>

    <div v-else-if="rows.length === 0" class="empty-hint">
      <div class="empty-icon">🎛️</div>
      <div class="empty-title">暂无贡献</div>
      <div class="empty-sub">没有任何插件经贡献目录供给条目</div>
    </div>

    <!-- 分组列表（按类型：扩展点组；按插件：贡献者组） -->
    <div v-else class="contrib-groups">
      <div v-for="g in groups" :key="g.key" class="contrib-group">
        <div class="group-header">
          <span class="group-title">{{ g.label }}</span>
          <span v-if="g.sub" class="group-sub">{{ g.sub }}</span>
          <span class="group-count">{{ g.rows.length }}</span>
        </div>
        <div
          v-for="r in g.rows"
          :key="`${g.key}/${r.contributor}/${r.id}`"
          class="contrib-row"
          :class="{ off: r.disabled }"
          title="点击在 main 区打开条目详情（原文 JSON 宽幅展示）"
          @click="openDetail(r)"
        >
          <div class="row-main">
            <span v-if="mode === 'plugin'" class="ext-badge" :title="`扩展点 ${r.extensionPoint}`">{{ r.extensionPoint }}</span>
            <span class="entry-name">{{ r.id }}</span>
            <span v-if="mode === 'type'" class="contrib-source" :title="`贡献者 ${r.contributor}`">{{ r.contributor }}</span>
            <span class="state-badge" :class="stateClass(r.state)">{{ stateLabel(r.state) }}</span>
            <ToggleSwitch
              class="row-switch"
              :model-value="!r.disabled"
              :busy="togglingKey === `${r.extensionPoint}|${r.contributor}|${r.id}`"
              :aria-label="`${r.disabled ? '恢复' : '禁用'}贡献 ${r.id}`"
              :title="r.disabled
                ? '恢复该贡献（重新进入各域注册表）'
                : '框架根源关闭：被关条目不进聚合=各域注册表不可见（owner 无关）'"
              @update:model-value="toggleDisabled(r)"
            />
          </div>
          <div v-if="r.content" class="entry-preview">{{ preview(r.content) }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<!-- 贡献点统一管理面板（M4 复评拍板 #4——开关面统一面；清单留面板、详情进 main）：
     两个视图转置同一份三元组数据：按扩展点类型分组（组头标 owner）/按插件
     （贡献者）分组（行内标扩展点徽标）。每行=一个贡献条目：行内开关=框架
     根源开关（info/contributionSetEnabled，供给层过滤，owner 零义务）；被关
     条目不出现在 info/contributions 供给里，由禁用清单（info/
     contributionSwitches）合并出关闭态行供"恢复"。行点击经 emitViewAction
     在 main 区打开条目详情页（contribution-detail：原文 JSON 宽幅展示——
     面板内展开模板已迁走，单行仅留 preview）。headerActions：refresh。 -->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { useContributions, type ContributionRow } from '@/composables/useContributions'
import { onPanelAction, emitViewAction } from '@/composables/useEventBus'
import { pushNotification } from '@/composables/useNotifications'
import ToggleSwitch from '@/components/ToggleSwitch.vue'

const { extensionPoints, loading, rows, contributorCount, disabledCount, refresh, setEnabled } =
  useContributions()

const mode = ref<'type' | 'plugin'>('type')
const togglingKey = ref<string | null>(null)

interface Group { key: string; label: string; sub?: string; rows: ContributionRow[] }

/** 按类型：扩展点组（组头 sub=owner）；按插件：贡献者组 */
const groups = computed<Group[]>(() => {
  if (mode.value === 'type') {
    return extensionPoints.value.map((e) => ({
      key: e.extensionPoint,
      label: e.extensionPoint,
      sub: `owner ${e.owner}`,
      rows: rows.value.filter((r) => r.extensionPoint === e.extensionPoint),
    })).filter((g) => g.rows.length > 0)
  }
  const byContributor = new Map<string, ContributionRow[]>()
  for (const r of rows.value) {
    const list = byContributor.get(r.contributor) ?? []
    list.push(r)
    byContributor.set(r.contributor, list)
  }
  return [...byContributor.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([contributor, list]) => ({ key: contributor, label: contributor, rows: list }))
})

// ── 行点击 → main 区详情页（detailId=rowKey 三元组，参与 App.vue
//    resolveTabId 去重：重开同一条目激活已有 tab 而非新建） ──

function openDetail(r: ContributionRow): void {
  emitViewAction({
    viewId: 'contribution-detail',
    action: 'open',
    params: {
      extensionPoint: r.extensionPoint,
      contributor: r.contributor,
      entryId: r.id,
      detailId: `${r.extensionPoint}|${r.contributor}|${r.id}`,
      title: r.id,
    },
  })
}

async function toggleDisabled(r: ContributionRow): Promise<void> {
  const key = `${r.extensionPoint}|${r.contributor}|${r.id}`
  if (togglingKey.value) return
  togglingKey.value = key
  try {
    // 目标态：禁用行 → 恢复（enabled=true）；启用行 → 禁用（enabled=false）
    await setEnabled(r, r.disabled)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `贡献点开关更新失败：${message}`, { source: 'contributions' })
  } finally {
    togglingKey.value = null
  }
}

function preview(content: string): string {
  try {
    const parsed = JSON.parse(content)
    return parsed.description ?? content.slice(0, 80)
  } catch {
    return content.split('\n')[0]?.slice(0, 80) ?? ''
  }
}

const STATE_LABELS: Record<string, string> = {
  Running: '运行', Stopped: '停止', Error: '错误', Unloaded: '卸载', Disabled: '禁用',
}
function stateLabel(s: string): string { return STATE_LABELS[s] ?? s }
function stateClass(s: string): string { return s === 'Running' ? 'ok' : s === 'Disabled' ? 'off' : 'warn' }

onPanelAction(({ viewId, actionId }) => {
  if (viewId !== 'contributions' || actionId !== 'refresh') return
  void refresh()
})
</script>

<style scoped>
.contributions-view { height: 100%; overflow-y: auto; padding: 8px; }

.stat-chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 8px; }
.chip { font-size: 11px; padding: 2px 8px; border: 1px solid var(--border-color); border-radius: 10px; color: var(--text-primary); }
.chip.warn.active { color: #e2b93b; border-color: #e2b93b; }
.view-toggle { margin-left: auto; display: flex; gap: 0; }
.view-toggle button { font-size: 11px; padding: 2px 10px; border: 1px solid var(--border-color); background: transparent; color: var(--text-primary); cursor: pointer; }
.view-toggle button:first-child { border-radius: 10px 0 0 10px; }
.view-toggle button:last-child { border-radius: 0 10px 10px 0; border-left: none; }
.view-toggle button.on { color: var(--text-bright); border-color: var(--text-bright); }

.loading-hint, .empty-hint { padding: 32px 0; text-align: center; color: var(--text-secondary); }
.empty-icon { font-size: 28px; margin-bottom: 6px; }
.empty-title { color: var(--text-primary); margin-bottom: 2px; }
.empty-sub { font-size: 12px; }

.contrib-group { margin-bottom: 10px; }
.group-header { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 8px; padding: 4px 6px; background: var(--bg-darkest); border-bottom: 1px solid var(--border-color); }
.group-title { font-weight: 600; color: var(--text-bright); font-family: var(--font-mono, monospace); font-size: 12px; }
.group-sub { font-size: 11px; color: var(--text-secondary); }
.group-count { font-size: 11px; color: var(--text-secondary); border: 1px solid var(--border-color); border-radius: 8px; padding: 0 6px; }

.contrib-row { padding: 4px 8px; border-bottom: 1px solid var(--border-color); cursor: pointer; }
.contrib-row:hover { background: var(--bg-hover); }
.contrib-row.off { opacity: 0.6; }
.row-main { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.entry-name { font-family: var(--font-mono, monospace); font-size: 12px; color: var(--text-bright); }
.ext-badge { font-size: 10px; padding: 0 6px; border: 1px solid var(--border-color); border-radius: 8px; color: var(--text-secondary); font-family: var(--font-mono, monospace); }
.contrib-source { font-size: 11px; color: var(--text-secondary); font-family: var(--font-mono, monospace); }
.state-badge { font-size: 10px; padding: 0 6px; border-radius: 8px; border: 1px solid var(--border-color); color: var(--text-secondary); }
.state-badge.ok { color: #4ec9a8; border-color: #4ec9a8; }
.state-badge.warn { color: #e2b93b; border-color: #e2b93b; }
.state-badge.off { color: var(--text-secondary); }
.row-switch { margin-left: auto; }

.entry-preview { font-size: 11px; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px; }
</style>
