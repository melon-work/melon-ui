<template>
  <div class="water-skills-view">
    <!-- 加载中（首载无数据时整区提示） -->
    <div v-if="loading && !status" class="loading-hint">加载技能目录中…</div>

    <!-- 兜底空态：status 仅在加载失败时为 null（refresh 抛错不覆盖旧值） -->
    <div v-else-if="!status" class="empty-hint">
      <div class="empty-icon">⚡</div>
      <div class="empty-title">技能目录加载失败</div>
      <div class="empty-sub">请检查 #water-skills 插件运行状态后重试</div>
    </div>

    <template v-else>
      <!-- 顶部统计行：三级来源 chips + catalog 估算 token -->
      <div class="stats-bar">
        <span
          v-for="s in status.sources"
          :key="s.kind"
          class="source-chip"
          :class="`chip-${s.kind}`"
          :title="sourcePathText(s)"
        >{{ sourceLabel(s.kind) }} {{ s.count }}</span>
        <span
          class="token-estimate"
          :class="{ warn: overBudget }"
          :title="overBudget ? `超出目录预算 ${CATALOG_BUDGET} token，已触发目录降级` : `目录预算 ${CATALOG_BUDGET} token`"
        >目录估算 ~{{ status.catalogTokensEstimate }} token</span>
      </div>

      <!-- 技能列表（空态内嵌：三层来源均无技能才空） -->
      <div v-if="status.skills.length === 0" class="empty-hint slim">
        <div class="empty-title">暂无技能</div>
        <div class="empty-sub">项目 .water/skills、用户 skills 目录、贡献插件均未发现技能</div>
      </div>
      <div v-else class="skill-list">
        <div
          v-for="sk in status.skills"
          :key="`${sk.source}:${sk.name}`"
          class="skill-row"
          :class="{ shadowed: !!sk.shadowedBy, off: isDisabled(sk.name) }"
          @click="openDetail(sk)"
        >
          <div class="row-main">
            <span
              class="source-badge"
              :class="`src-${sk.source}`"
              :title="sk.contributor ? `来源：贡献（贡献者 ${sk.contributor}）` : undefined"
            >{{ sourceLabel(sk.source) }}</span>
            <span class="skill-name">{{ sk.name }}</span>
            <span v-if="sk.shadowedBy" class="shadow-badge">被 {{ sourceLabel(sk.shadowedBy) }} 遮蔽</span>
            <ToggleSwitch
              class="row-switch"
              :model-value="!isDisabled(sk.name)"
              :busy="toggling === sk.name"
              :aria-label="`${isDisabled(sk.name) ? '恢复' : '禁用'}技能 ${sk.name}`"
              :title="isDisabled(sk.name)
                ? '恢复该技能（按名，同名所有来源一并恢复）'
                : '禁用该技能（按名，同名所有来源一并生效；被遮蔽条目不因禁用复活）'"
              @update:model-value="toggleDisabled(sk.name)"
            />
          </div>
          <!-- description 两行截断（全文在 main 区详情页） -->
          <div class="skill-desc">{{ sk.description }}</div>
        </div>
      </div>

      <!-- 底部 recentEvents 流（最近 20 条） -->
      <div class="events-section">
        <div class="section-title">最近使用</div>
        <div v-if="recentEvents.length === 0" class="events-empty">暂无使用记录</div>
        <div v-else class="event-list">
          <div v-for="(ev, i) in recentEvents" :key="i" class="event-row">
            <span class="event-time">{{ formatTime(ev.ts) }}</span>
            <span class="event-kind">{{ ev.kind }}</span>
            <span v-if="ev.skill" class="event-skill">{{ ev.skill }}</span>
            <span v-if="ev.source" class="event-source">{{ ev.source }}</span>
            <span v-if="ev.caller" class="event-caller">{{ ev.caller.replace(/^#/, '') }}</span>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<!-- Water 技能目录面板（#water-skills skills/status 面板）：
     三级来源统计 chips（project/user/contributed）+ catalog 估算 token
     （预算 500，超限警示色）+ 技能清单（source 徽标 / name / description 两行截断；
     被遮蔽条目置灰 + 角标；按名禁用开关——已禁用条目弱化 + 角标，同名所有来源一并生效）
     + 底部最近使用事件流（20 条，时间/类型/技能/来源/调用方）。
     点击技能行经 emitViewAction 在 main 区打开技能详情页（#water-skills/skill-detail，
     params.name/detailId——description 全文与 skills/load 正文迁出面板）。
     headerActions：refresh → 刷新。contributed 域只读（写面仅 per-skill disable）。 -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useWaterSkills } from '@/composables/useWaterSkills'
import { onPanelAction, emitViewAction } from '@/composables/useEventBus'
import { type SkillInfo, type SkillSource, type SkillSourceStat } from '@/api/water'
import { pushNotification } from '@/composables/useNotifications'
import ToggleSwitch from '@/components/ToggleSwitch.vue'

const { status, loading, refresh, setDisabled } = useWaterSkills()

/** catalog 目录预算（token）：超限触发目录降级（design 约定 500） */
const CATALOG_BUDGET = 500

const overBudget = computed(() => (status.value?.catalogTokensEstimate ?? 0) > CATALOG_BUDGET)

// ── 来源文案 / 路径 ──

const sourceLabels: Record<SkillSource, string> = {
  project: '项目',
  user: '用户',
  contributed: '贡献',
}

function sourceLabel(kind: SkillSource): string {
  return sourceLabels[kind] ?? kind
}

/** chip 悬浮路径：三来源均直接展示后端 path（contributed 为贡献目录标识）；
 *  project 层未打开项目时后端给空 path → 标注提示（计数仍展示 0） */
function sourcePathText(s: SkillSourceStat): string {
  return s.path || (s.kind === 'project' ? '未打开项目（打开工作区后展示项目技能）' : '')
}

// ── 按名禁用（同名所有来源一并生效；写面仅此一处） ──

const disabledNames = computed(
  () => new Set((status.value?.skills ?? []).filter((s) => s.disabled).map((s) => s.name)),
)

function isDisabled(name: string): boolean {
  return disabledNames.value.has(name)
}

const toggling = ref<string | null>(null)

async function toggleDisabled(name: string): Promise<void> {
  if (toggling.value) return
  toggling.value = name
  try {
    await setDisabled(name, !isDisabled(name))
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `技能禁用状态更新失败：${message}`, { source: 'water' })
  } finally {
    toggling.value = null
  }
}

// ── 行点击 → main 区详情页（detailId 带 source 前缀：同名多来源行各自独立 tab；
//    name 为 skills/load 参数——正文按优先链命中的生效版本） ──

function openDetail(sk: SkillInfo): void {
  emitViewAction({
    viewId: '#water-skills/skill-detail',
    action: 'open',
    params: { name: sk.name, detailId: `${sk.source}:${sk.name}`, title: sk.name },
  })
}

// ── recentEvents：最近 20 条（后端本就只留少量，前端再截断兜底） ──

const recentEvents = computed(() => (status.value?.recentEvents ?? []).slice(-20).reverse())

/** 秒级时间戳 → hh:mm:ss */
function formatTime(ts: number): string {
  const d = new Date(ts * 1000)
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}

// ── headerActions：refresh → 刷新（失败 toast） ──

async function refreshSafe(): Promise<void> {
  try {
    await refresh()
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `刷新技能目录失败：${message}`, { source: 'water' })
  }
}

let unsubPanel: (() => void) | null = null
onMounted(() => {
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId !== '#water-skills/skills-panel') return
    if (actionId === 'refresh') void refreshSafe()
  })
})
onUnmounted(() => {
  unsubPanel?.()
})
</script>

<style scoped>
.water-skills-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  font-size: 12px;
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

.empty-hint.slim { flex: 0 0 auto; padding: 10px; }

.empty-icon { font-size: 32px; opacity: 0.5; }
.empty-title { font-size: 13px; font-weight: 500; color: var(--text-primary); }
.empty-sub { font-size: 11px; }

/* ── 顶部统计行 ── */

.stats-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
  flex-wrap: wrap;
  flex-shrink: 0;
}

.source-chip {
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  cursor: default;
  flex-shrink: 0;
}

.source-chip.chip-project { color: #569cd6; background: rgba(86, 156, 214, 0.12); }
.source-chip.chip-user { color: #4ec9b0; background: rgba(78, 201, 176, 0.12); }
.source-chip.chip-contributed { color: #c586c0; background: rgba(197, 134, 192, 0.12); }

.token-estimate {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

/* 超出目录预算（500 token）警示色 */
.token-estimate.warn { color: #d7ba7d; font-weight: 500; }

/* ── 技能列表 ── */

.skill-list {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}

.skill-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
  cursor: pointer;
}

.skill-row:hover { background: var(--bg-hover); }

/* 被遮蔽条目置灰 */
.skill-row.shadowed .skill-name,
.skill-row.shadowed .skill-desc { color: var(--text-secondary); opacity: 0.6; }

/* 已禁用（按名）：名字/描述弱化 + 徽标 */
.skill-row.off .skill-name,
.skill-row.off .skill-desc { opacity: 0.45; }

/* 行内开关推到行尾（状态/操作列统一右对齐，与贡献点/工具面板一致） */
.row-switch { margin-left: auto; }

.row-main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.source-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  flex-shrink: 0;
}

.source-badge.src-project { color: #569cd6; background: rgba(86, 156, 214, 0.12); }
.source-badge.src-user { color: #4ec9b0; background: rgba(78, 201, 176, 0.12); }
.source-badge.src-contributed { color: #c586c0; background: rgba(197, 134, 192, 0.12); }

.skill-name {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: var(--text-bright);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shadow-badge {
  font-size: 10px;
  color: #d7ba7d;
  border: 1px solid rgba(215, 186, 125, 0.4);
  border-radius: 3px;
  padding: 0 5px;
  flex-shrink: 0;
}

/* description 两行截断（全文在 main 区详情页） */
.skill-desc {
  font-size: 11px;
  color: var(--text-secondary);
  padding-left: 2px;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  word-break: break-all;
}

/* ── 底部事件流 ── */

.events-section {
  flex-shrink: 0;
  border-top: 1px solid var(--border-color);
  max-height: 150px;
  display: flex;
  flex-direction: column;
}

.section-title {
  font-size: 10px;
  color: var(--text-secondary);
  padding: 4px 10px 2px;
  flex-shrink: 0;
}

.events-empty {
  font-size: 11px;
  color: var(--text-secondary);
  padding: 4px 10px 8px;
}

.event-list {
  overflow-y: auto;
  padding-bottom: 4px;
}

.event-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 1px 10px;
  font-size: 10px;
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
}

.event-time { color: var(--text-primary); opacity: 0.7; flex-shrink: 0; font-variant-numeric: tabular-nums; }
.event-kind { color: #569cd6; flex-shrink: 0; }
.event-skill { color: var(--text-bright); overflow: hidden; text-overflow: ellipsis; }
.event-source { flex-shrink: 0; }
.event-caller { margin-left: auto; flex-shrink: 0; opacity: 0.8; }
</style>
