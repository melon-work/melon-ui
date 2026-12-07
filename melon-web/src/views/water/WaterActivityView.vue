<script setup lang="ts">
// ── Water 活动：审批（pending + 直接决策）+ 工具时间线（跨会话聚合）──
import { computed, onMounted, ref } from 'vue'
import { useWater } from '../../composables/useWater'
import ApprovalCard from './components/ApprovalCard.vue'
import type { ApprovalDecision } from '../../api/water'

const water = useWater()
water.ensureSubscribed()
const tab = ref<'approvals' | 'tools'>('approvals')

onMounted(() => water.refreshPendingApprovals()) // 挂载时对账（含断线恢复场景）

const approvals = computed(() => water.pendingApprovals.value)
const toolEvents = computed(() => [...water.toolEvents.value].reverse()) // 新→旧

async function onDecide(approvalId: string, decision: ApprovalDecision) {
  await water.decide(approvalId, decision)
}
function sessionTitle(sid: string) {
  return water.sessions.value.find((s) => s.sessionId === sid)?.title ?? sid.slice(0, 8)
}
</script>

<template>
  <div class="water-activity">
    <div class="wa-tabs">
      <button :class="{ active: tab === 'approvals' }" @click="tab = 'approvals'">
        审批<span v-if="approvals.length" class="wa-badge">{{ approvals.length }}</span>
      </button>
      <button :class="{ active: tab === 'tools' }" @click="tab = 'tools'">工具时间线</button>
    </div>
    <div v-if="tab === 'approvals'" class="wa-pane">
      <div v-if="!approvals.length" class="wa-empty">无待审批项</div>
      <div v-for="a in approvals" :key="a.approvalId" class="wa-approval">
        <div class="wa-session">{{ sessionTitle(a.sessionId) }}</div>
        <ApprovalCard :approval="a" @decide="onDecide" />
      </div>
    </div>
    <div v-else class="wa-pane">
      <div v-if="!toolEvents.length" class="wa-empty">暂无工具调用</div>
      <div v-for="(e, i) in toolEvents" :key="i" class="wa-tool-row">
        <span class="wa-tool-status" :class="e.status">{{ e.status === 'completed' ? '✔' : e.status === 'failed' ? '✗' : '⏳' }}</span>
        <span class="wa-tool-name">{{ e.tool }}</span>
        <span class="wa-tool-summary" :title="e.summary">{{ e.summary }}</span>
        <span class="wa-tool-session">{{ sessionTitle(e.sessionId) }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.water-activity { display: flex; flex-direction: column; height: 100%; font-size: 12px; }
.wa-tabs { display: flex; gap: 4px; padding: 6px; border-bottom: 1px solid var(--border-color); }
.wa-tabs button { padding: 3px 10px; border-radius: 4px; border: none; background: none; color: var(--text-secondary); cursor: pointer; }
.wa-tabs button.active { background: var(--bg-light); color: var(--text-primary); }
.wa-badge { margin-left: 4px; background: var(--accent-orange); color: #000; border-radius: 8px; padding: 0 5px; font-size: 10px; }
.wa-pane { flex: 1; overflow-y: auto; padding: 6px; }
.wa-empty { color: var(--text-secondary); text-align: center; padding: 16px; }
.wa-approval { margin-bottom: 8px; }
.wa-session { color: var(--text-secondary); margin-bottom: 2px; }
.wa-tool-row { display: flex; gap: 6px; padding: 3px 4px; border-bottom: 1px solid var(--border-color); }
.wa-tool-status.failed { color: var(--accent-red); }
.wa-tool-status.completed { color: var(--accent-green, #4ec9b0); }
.wa-tool-summary { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-secondary); }
.wa-tool-session { color: var(--text-secondary); }
</style>
