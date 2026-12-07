<template>
  <div class="guard-rules-view">
    <!-- 统计 -->
    <div class="stat-chips">
      <span class="chip">用户规则 {{ userRules.length }}</span>
      <span class="chip">项目规则 {{ projectRules.length }}</span>
    </div>

    <div v-if="loading && rules.length === 0" class="hint">加载授权规则…</div>

    <div v-else-if="rules.length === 0" class="hint empty">
      <div class="empty-icon">🛡️</div>
      <div>暂无授权规则</div>
      <div class="sub">在审批卡选择「总是允许」即生成持久用户规则（可在此撤销）</div>
    </div>

    <div v-else class="rule-groups">
      <!-- 用户层：可撤销 -->
      <div v-if="userRules.length > 0" class="rule-group">
        <div class="group-header">
          <span class="group-title">用户规则</span>
          <span class="group-sub">全局生效 · 可撤销</span>
          <span class="group-count">{{ userRules.length }}</span>
        </div>
        <div v-for="(r, i) in userRules" :key="`u/${i}`" class="rule-row">
          <span class="decision-badge" :class="r.rule.decision">{{ decisionLabel(r.rule.decision) }}</span>
          <span class="rule-tool">{{ r.rule.tool }}</span>
          <span class="rule-pattern" :title="r.rule.pattern">{{ r.rule.pattern || '（工具级——该工具所有调用）' }}</span>
          <span v-if="r.rule.justification" class="rule-just" :title="r.rule.justification">{{ r.rule.justification }}</span>
          <button
            class="del-btn"
            :disabled="deletingKey === `${r.rule.tool}|${r.rule.pattern}`"
            title="撤销该授权（删除用户规则）"
            @click="removeRule(r)"
          >撤销</button>
        </div>
      </div>

      <!-- 项目层：只读（.water/rules.toml 手维护） -->
      <div v-if="projectRules.length > 0" class="rule-group">
        <div class="group-header">
          <span class="group-title">项目规则</span>
          <span class="group-sub">只读 · 在 &lt;工作区&gt;/.water/rules.toml 维护</span>
          <span class="group-count">{{ projectRules.length }}</span>
        </div>
        <div v-for="(r, i) in projectRules" :key="`p/${i}`" class="rule-row readonly">
          <span class="decision-badge" :class="r.rule.decision">{{ decisionLabel(r.rule.decision) }}</span>
          <span class="rule-tool">{{ r.rule.tool }}</span>
          <span class="rule-pattern" :title="r.rule.pattern">{{ r.rule.pattern || '（工具级）' }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<!-- 守卫授权规则面板（审批即授权的撤销面，M4 复评波次二）：guard/rules/list
     双层清单（user=审批卡「总是允许」生成的持久规则，可撤销；project=工作区
     .water/rules.toml 手维护，只读展示）。会话层规则（「本会话允许」）随会话
     结束自动清空，不在此面。 -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { waterApi, type GuardRuleEntry } from '@/api/water'
import { useWater } from '@/composables/useWater'
import { onPanelAction } from '@/composables/useEventBus'
import { pushNotification } from '@/composables/useNotifications'

const { rootPath } = useWater()
const rules = ref<GuardRuleEntry[]>([])
const loading = ref(false)
const deletingKey = ref<string | null>(null)

const userRules = computed(() => rules.value.filter((r) => r.layer === 'user'))
const projectRules = computed(() => rules.value.filter((r) => r.layer === 'project'))

async function refresh(): Promise<void> {
  loading.value = true
  try {
    const r = await waterApi.guardRulesList(rootPath.value || undefined)
    rules.value = r.rules ?? []
  } finally {
    loading.value = false
  }
}

async function removeRule(r: GuardRuleEntry): Promise<void> {
  const key = `${r.rule.tool}|${r.rule.pattern}`
  if (deletingKey.value) return
  deletingKey.value = key
  try {
    await waterApi.guardRulesDelete(r.rule.tool, r.rule.pattern)
    await refresh()
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `撤销授权失败：${message}`, { source: 'water' })
  } finally {
    deletingKey.value = null
  }
}

function decisionLabel(d: string): string {
  return d === 'allow' ? '放行' : d === 'deny' ? '拒绝' : '询问'
}

watch(rootPath, () => {
  if (rootPath.value) void refresh()
})
// 挂载必拉（用户层规则不依赖 rootPath；面板常在 rootPath 已定时打开，
// watch 不会触发——条件挂载曾致列表恒空）
onMounted(() => {
  void refresh()
})

const off = onPanelAction(({ viewId, actionId }) => {
  if (viewId !== '#water-guard/guard-rules' || actionId !== 'refresh') return
  void refresh()
})
onUnmounted(() => off())
</script>

<style scoped>
.guard-rules-view { height: 100%; overflow-y: auto; padding: 8px; }

.stat-chips { display: flex; gap: 6px; margin-bottom: 8px; }
.chip { font-size: 11px; padding: 2px 8px; border: 1px solid var(--border-color); border-radius: 10px; color: var(--text-primary); }

.hint { padding: 32px 0; text-align: center; color: var(--text-secondary); }
.hint.empty .empty-icon { font-size: 28px; margin-bottom: 6px; }
.hint.empty .sub { font-size: 12px; margin-top: 4px; }

.rule-group { margin-bottom: 10px; }
.group-header { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 8px; padding: 4px 6px; background: var(--bg-darkest); border-bottom: 1px solid var(--border-color); }
.group-title { font-weight: 600; color: var(--text-bright); font-size: 12px; }
.group-sub { font-size: 11px; color: var(--text-secondary); }
.group-count { font-size: 11px; color: var(--text-secondary); border: 1px solid var(--border-color); border-radius: 8px; padding: 0 6px; }

.rule-row { display: flex; align-items: center; gap: 6px; padding: 4px 8px; border-bottom: 1px solid var(--border-color); }
.rule-row.readonly { opacity: 0.75; }
.decision-badge { font-size: 10px; padding: 0 6px; border-radius: 8px; border: 1px solid var(--border-color); color: var(--text-secondary); flex-shrink: 0; }
.decision-badge.allow { color: #4ec9a8; border-color: #4ec9a8; }
.decision-badge.deny { color: #e25b5b; border-color: #e25b5b; }
.rule-tool { font-family: var(--font-mono, monospace); font-size: 12px; color: var(--text-bright); flex-shrink: 0; }
.rule-pattern { font-family: var(--font-mono, monospace); font-size: 11px; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.rule-just { font-size: 10px; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.del-btn { margin-left: auto; font-size: 11px; padding: 1px 8px; border: 1px solid #e25b5b; color: #e25b5b; background: transparent; cursor: pointer; border-radius: 3px; flex-shrink: 0; }
.del-btn:disabled { opacity: 0.5; cursor: wait; }
</style>
