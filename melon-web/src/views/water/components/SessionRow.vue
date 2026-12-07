<template>
  <!-- 多根（父 .session-item 为 flex 行容器）：状态点 + 生成/审批指示 + 标题 + 子代理/agent/附加目录徽标 + 时间 -->
  <span class="s-dot" :class="{ generating, pending }" />
  <span v-if="generating" class="s-busy" title="正在生成回复"><span class="s-spinner" /></span>
  <span v-else-if="pending" class="s-pending" title="有待审批操作">⚠</span>
  <span class="s-title-text">{{ s.title }}</span>
  <span v-if="s.isSubagent" class="s-sub-badge" data-test="subagent-badge" :title="subagentTitle">子代理</span>
  <!-- 用户分叉出来的会话（会话按轮分叉，2026-11-30）：⎇ 徽标，悬浮示分叉自哪个会话的第几轮 -->
  <span v-else-if="s.parentId" class="s-fork-badge" data-test="fork-badge" :title="forkTitle">⎇ 分叉</span>
  <span v-if="agentName" class="s-agent" :title="s.agentTarget">{{ agentName }}</span>
  <span v-if="s.additionalRoots?.length" class="s-extra-badge" :title="s.additionalRoots.join('\n')">＋{{ s.additionalRoots.length }}</span>
  <span class="s-time">{{ formatTime(s.lastActiveAt) }}</span>
</template>

<script setup lang="ts">
// 会话列表单行内容（全部/本项目两视图共用——2026-11 压缩改版：两行大卡改单行紧凑）
// 子代理会话（meta.isSubagent，task 派生的独立子会话）：「子代理」小徽标，悬浮示父会话
import { computed } from 'vue'
import { useWater } from '@/composables/useWater'
import type { WaterSession } from '@/api/water'

const props = defineProps<{ s: WaterSession }>()

const water = useWater()
// 状态点数据源（未公开的设计文档 §9.1-2）：generatingOf 为列表 execution 摘要的只读派生视图
//（onListEvent upsert / 详情 water/onTurn* 双通道写同一 store，快照对账权威），
// 接口形状不变——视图零改动接新 store。
const generating = computed(() => water.generatingOf(props.s.sessionId))
const pending = computed(() => water.pendingApprovals.value.some((a) => a.sessionId === props.s.sessionId))

/** 徽标悬浮：父会话标题（列表内可查时）或 id */
const subagentTitle = computed(() => {
  const pid = props.s.parentId
  if (!pid) return '子代理会话'
  const parent = water.sessions.value.find((x) => x.sessionId === pid)
  return `子代理会话 · 父会话：${parent?.title || pid}`
})

/** 分叉徽标悬浮：分叉自哪个会话、截至第几轮（切点序号随 meta 落档；空轨分叉没有） */
const forkTitle = computed(() => {
  const pid = props.s.parentId
  if (!pid) return '分叉会话'
  const parent = water.sessions.value.find((x) => x.sessionId === pid)
  const seq = props.s.forkedFromTurnSeq
  return seq ? `分叉自「${parent?.title || pid}」· 对话截至第 ${seq} 轮` : `分叉自「${parent?.title || pid}」`
})

/** agent 短名（「贡献者:name」取尾段）；空/旧式 '#xxx'（=默认）不显示 */
const agentName = computed(() => {
  const t = props.s.agentTarget
  if (!t || !t.includes(':')) return ''
  return t.split(':').pop() ?? ''
})

function formatTime(t: number): string {
  if (!t) return ''
  const d = new Date(t * 1000)
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
}
</script>

<style scoped>
.s-dot {
  width: 6px; height: 6px; border-radius: 50%;
  background: var(--bg-lighter); display: inline-block; flex-shrink: 0;
}
.s-dot.generating { background: var(--accent-blue); animation: srow-pulse 1s infinite; }
.s-dot.pending { background: var(--accent-orange); animation: srow-pulse 1s infinite; }
@keyframes srow-pulse { 50% { opacity: .4; } }
.s-busy { display: inline-flex; align-items: center; color: var(--accent-blue); flex-shrink: 0; }
.s-spinner {
  width: 8px; height: 8px; border: 1.5px solid var(--accent-blue); border-top-color: transparent;
  border-radius: 50%; display: inline-block; animation: srow-spin .8s linear infinite;
}
@keyframes srow-spin { to { transform: rotate(360deg); } }
.s-pending { color: var(--accent-orange); font-size: 10px; flex-shrink: 0; }
.s-title-text {
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 12px; color: var(--text-bright);
}
.s-agent {
  flex-shrink: 0; font-size: 10px; padding: 0 5px; border-radius: 3px;
  background: var(--bg-light); color: var(--accent-purple);
  font-family: var(--font-mono, monospace);
}
/* 子代理徽标：同 .s-agent chip 形制，橙色呼应工具卡 ◆ Agent 语言 */
.s-sub-badge {
  flex-shrink: 0; font-size: 10px; padding: 0 5px; border-radius: 3px;
  background: color-mix(in srgb, var(--accent-orange) 14%, transparent); color: var(--accent-orange);
}
.s-extra-badge {
  flex-shrink: 0; font-size: 9px; padding: 0 4px; border-radius: 3px;
  background: var(--bg-light); color: var(--accent-purple);
}
/* 分叉徽标：同 chip 形制，蓝色呼应时间线的 ⎇ */
.s-fork-badge {
  flex-shrink: 0; font-size: 10px; padding: 0 5px; border-radius: 3px;
  background: color-mix(in srgb, var(--accent-blue) 14%, transparent); color: var(--accent-blue);
}
.s-time { flex-shrink: 0; font-size: 10px; color: var(--text-secondary); }
</style>
