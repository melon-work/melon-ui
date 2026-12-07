<script setup lang="ts">
// ── AI 任务清单条（todo_write 全量推送 → useWater todosOf；批2 能力路线图）──
// 紧凑进度条形态：摘要行（n/m + 进行中项）+ 可展开完整清单；空清单不渲染该段。
// 可见性（useWater todosVisibleOf）：本 turn 打戳恒显示；未完成清单跨轮保留，
// 全部完成随新 turn 退场——× 手动作废（close；新清单推送自动回归）。
// 第二段「分派中子代理」看板（useWater subagentTasksOf：task/task_resume 派发 + 子代理事件）：
// 条目 = ◆ 类型 + 任务书摘要（截断）+ 标识（后台 / 续作）+ 状态（⏳执行中/✔完成/✗失败/◦失联/◦未知）
// + 耗时；执行中条目常显，已结束条目收于展开；子会话已知的条目点击 emit open-session（打开子代理
// 会话 tab）。续作条目（M3：task_resume 在同一子会话追加新任务）与首跑各成一行。
// 失联（重连对账 agent/taskStatus=lost：后端重启、任务已丢失）/ 未知（无 taskId 无从对账）
// 不算执行中——停表（不再逐秒计时，也不给耗时：终点未知），收进展开区，头部「◦ n」提示。
// 有分派条目才渲染第二段；无 todo 但有分派条目时整条照常渲染（父级 v-if 二者取或）。
// 不做跨会话 todo 聚合——看板条目只对应 task 派发，不吞子代理内部 todo。
import { ref, computed, watch, onUnmounted } from 'vue'
import type { TodoItem } from '../../../api/water'
import { formatElapsed, type SubagentTaskInfo, type SubagentTaskStatus } from '@/composables/waterSubagents'
import { questionLine } from './subagentQuestion'

const props = withDefaults(defineProps<{ items: TodoItem[]; agents?: SubagentTaskInfo[] }>(), {
  agents: () => [],
})
const emit = defineEmits<{ 'open-session': [sessionId: string, title?: string]; close: [] }>()

const expanded = ref(false)
const done = computed(() => props.items.filter((i) => i.status === 'completed').length)
const current = computed(() => props.items.find((i) => i.status === 'in_progress'))
const pct = computed(() => (props.items.length ? Math.round((done.value / props.items.length) * 100) : 0))
const allDone = computed(() => props.items.length > 0 && done.value === props.items.length)

// ── 分派中子代理 ──
const agentsExpanded = ref(false)
const isActive = (a: SubagentTaskInfo) => a.status === 'spawning' || a.status === 'running'
/** 待确认（needs_input，内部计划 §5.2）：子代理请求人工确认——终态但可续跑。不算执行中
 *  （停表、不计入「执行中」），但需要用户/主代理跟进——收起态同样常显 */
const isWaiting = (a: SubagentTaskInfo) => a.status === 'needs_input'
const agentActive = computed(() => props.agents.filter(isActive).length)
const agentFinished = computed(() => props.agents.length - agentActive.value)
const agentFailed = computed(() => props.agents.filter((a) => a.status === 'failed').length)
const agentNeedsInput = computed(() => props.agents.filter(isWaiting).length)
/** 失联 + 未知（对账降级：既非执行中也非确知终态） */
const agentLost = computed(() => props.agents.filter((a) => a.status === 'lost' || a.status === 'unknown').length)
/** 收起态只列执行中条目（进行中常显，同 todo 摘要行的「当前项」语义）与待确认条目；展开列全部 */
const visibleAgents = computed(() => (agentsExpanded.value ? props.agents : props.agents.filter((a) => isActive(a) || isWaiting(a))))

// 执行中条目耗时逐秒走表（仅存在执行中条目时计时）
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null
watch(agentActive, (n) => {
  if (n > 0 && !timer) {
    now.value = Date.now()
    timer = setInterval(() => { now.value = Date.now() }, 1000)
  } else if (n === 0 && timer) {
    clearInterval(timer)
    timer = null
  }
}, { immediate: true })
onUnmounted(() => {
  if (timer) clearInterval(timer)
  timer = null
})

const STATE: Record<SubagentTaskStatus, string> = {
  spawning: '⏳执行中', running: '⏳执行中', done: '✔完成', needs_input: '❓待确认', failed: '✗失败',
  lost: '◦失联', unknown: '◦未知',
}
/** 对账降级的完整口径（与 ToolCard 后台卡同文案；看板行 title 悬浮可见） */
const DEGRADED: Partial<Record<SubagentTaskStatus, string>> = {
  lost: '已后台派发（后端重启，任务已丢失）',
  unknown: '已后台派发（状态未知）',
  needs_input: '子代理请求人工确认：主代理转达用户、决定后用 task_resume 续作',
}
// max_turns=轮次上限掐断（回流带「报告可能不完整」提示）：仍算完成但如实标注，不冒充完整
function stateLabel(a: SubagentTaskInfo): string {
  return a.status === 'done' && a.stopReason === 'max_turns' ? '✔上限' : STATE[a.status]
}

function taskSummary(a: SubagentTaskInfo): string {
  const t = a.task.replace(/\s+/g, ' ').trim()
  if (!t) return a.taskId ? `后台任务 ${a.taskId}` : '（任务书未知）'
  const chars = Array.from(t)
  return chars.length > 60 ? `${chars.slice(0, 60).join('')}…` : t
}
function elapsed(a: SubagentTaskInfo): string {
  if (a.doneAt != null) return formatElapsed(a.doneAt - a.startedAt)
  if (isActive(a)) return formatElapsed(now.value - a.startedAt)
  return '' // 孤儿终态条目（页面载入前派发：起点未知）/ 失联·未知（终点未知，停表）
}
function rowTitle(a: SubagentTaskInfo): string {
  const parts = [a.task || taskSummary(a)]
  if (a.taskId) parts.push(`后台任务 ${a.taskId}`)
  if (a.fork) parts.push(a.sourceTurnId ? `fork：承接父会话至 ${a.sourceTurnId} 的历史快照` : 'fork：承接父会话已完成 turn 的历史快照')
  if (a.status === 'done' && a.stopReason === 'max_turns') parts.push('轮次上限')
  if (a.status === 'failed') parts.push(a.stopReason ? `stopReason=${a.stopReason}` : `outcome=${a.outcome ?? 'failed'}`)
  const degraded = DEGRADED[a.status]
  if (degraded) parts.push(degraded)
  if (a.status === 'needs_input' && a.question) {
    parts.push(`问题：${a.question.title}`)
    if (a.question.context) parts.push(a.question.context)
    for (const o of a.question.options ?? []) {
      parts.push(`  - ${o.id}：${o.label}${o.description ? `（${o.description}）` : ''}${o.id === a.question.recommendedOptionId ? ' ← 子代理推荐' : ''}`)
    }
  }
  if (a.subSessionId) parts.push('点击打开子代理会话')
  return parts.join('\n')
}
function openAgent(a: SubagentTaskInfo) {
  if (a.subSessionId) emit('open-session', a.subSessionId, a.title)
}
</script>

<template>
  <div class="todo-bar" :class="{ done: allDone && !agentActive }">
    <template v-if="items.length">
      <div class="tb-row">
        <button class="tb-head" type="button" @click="expanded = !expanded">
          <span class="tb-label">{{ allDone ? '✓ 任务完成' : '任务清单' }}</span>
          <span class="tb-count">{{ done }}/{{ items.length }}</span>
          <span v-if="current && !expanded" class="tb-current">{{ current.content }}</span>
          <span class="tb-progress" :class="{ narrow: !!current && !expanded }">
            <span class="tb-fill" :style="{ width: pct + '%' }" />
          </span>
          <span class="tb-caret" :class="{ open: expanded }">▴</span>
        </button>
        <button class="tb-close" type="button" title="收起任务清单（新的任务清单出现时自动回归）" data-test="todo-close" @click="emit('close')">×</button>
      </div>
      <div v-if="expanded" class="tb-list">
        <div v-for="(it, i) in items" :key="i" class="tb-item" :class="it.status">
          <span class="tb-mark">{{ it.status === 'completed' ? '☑' : it.status === 'in_progress' ? '◐' : '☐' }}</span>
          <span class="tb-text">{{ it.content }}</span>
        </div>
      </div>
    </template>
    <div v-if="agents.length" class="tb-agents" :class="{ split: items.length > 0 }" data-test="agent-board">
      <button class="tb-head" type="button" data-test="agent-board-head" @click="agentsExpanded = !agentsExpanded">
        <span class="tb-label tb-agents-label">◆ {{ agentActive ? '分派中子代理' : '分派子代理' }}</span>
        <span class="tb-count">{{ agentFinished }}/{{ agents.length }}</span>
        <span v-if="agentActive" class="tb-agents-active">{{ agentActive }} 执行中</span>
        <span v-if="agentNeedsInput" class="tb-agents-needs" data-test="agent-board-needs" title="子代理请求人工确认（主代理转达用户，决定后用 task_resume 续作；展开查看问题）">❓ {{ agentNeedsInput }} 待确认</span>
        <span v-if="agentFailed" class="tb-agents-failed">✗ {{ agentFailed }}</span>
        <span v-if="agentLost" class="tb-agents-lost" title="失联/状态未知（重连对账降级，展开查看）">◦ {{ agentLost }}</span>
        <span class="tb-spacer" />
        <span class="tb-caret" :class="{ open: agentsExpanded }">▴</span>
      </button>
      <div v-if="visibleAgents.length" class="tb-list tb-agent-list">
        <div
          v-for="a in visibleAgents"
          :key="a.key"
          class="tb-agent"
          :class="[a.status, { link: !!a.subSessionId }]"
          :data-agent-key="a.key"
          :title="rowTitle(a)"
          :role="a.subSessionId ? 'button' : undefined"
          :tabindex="a.subSessionId ? 0 : undefined"
          @click="openAgent(a)"
          @keydown.enter="openAgent(a)"
        >
          <span class="tb-agent-kind">◆ {{ a.kind || 'agent' }}</span>
          <span v-if="a.background" class="tb-agent-bg">后台</span>
          <span v-if="a.resume" class="tb-agent-bg" title="续作：在同一子会话里追加新任务">续作</span>
          <span v-if="a.fork" class="tb-agent-bg" title="fork：子会话承接父会话已完成 turn 的历史快照">fork</span>
          <span class="tb-agent-task">{{ taskSummary(a) }}</span>
          <span v-if="isWaiting(a) && questionLine(a.question)" class="tb-agent-question" data-test="agent-question">❓ {{ questionLine(a.question) }}</span>
          <span class="tb-agent-state">{{ stateLabel(a) }}</span>
          <span v-if="elapsed(a)" class="tb-agent-dur">{{ elapsed(a) }}</span>
          <span v-if="a.subSessionId" class="tb-agent-open" aria-hidden="true">↗</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 与 WaterChatView .tl-col 同变量（layout.contentWidthMode=full 时根节点放开为 none） */
.todo-bar { max-width: var(--content-max-width, 840px); margin: 0 auto 6px; width: calc(100% - 24px);
  border: 1px solid var(--border-color); border-radius: 8px; background: var(--bg-dark);
  font-size: 12px; overflow: hidden; flex-shrink: 0; }
.todo-bar.done { border-color: color-mix(in srgb, var(--accent-green, #3fb950) 45%, transparent); }
.tb-head { display: flex; align-items: center; gap: 8px; width: 100%; padding: 5px 10px;
  background: transparent; border: none; color: var(--text-primary); font: inherit; cursor: pointer; }
.tb-head:hover { background: var(--bg-light); }
/* 头部行容器（× 关闭与展开按钮并排——button 不可嵌套） */
.tb-row { display: flex; align-items: stretch; }
.tb-row .tb-head { flex: 1; min-width: 0; width: auto; }
.tb-close { flex: none; border: none; background: transparent; color: var(--text-secondary);
  padding: 0 10px; font-size: 13px; line-height: 1; cursor: pointer; }
.tb-close:hover { color: var(--text-bright); background: var(--bg-light); }
.tb-label { color: var(--text-secondary); letter-spacing: .3px; flex-shrink: 0; }
.todo-bar.done > .tb-head .tb-label { color: var(--accent-green, #3fb950); }
.tb-count { font-family: var(--font-mono, monospace); color: var(--text-bright); flex-shrink: 0; }
.tb-current { flex: 1; min-width: 0; color: var(--accent-orange); white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis; }
.tb-progress { flex: 1; height: 3px; border-radius: 2px; background: var(--border-color);
  overflow: hidden; flex-shrink: 0; }
.tb-progress.narrow { flex: 0 0 60px; }
.tb-fill { display: block; height: 100%; background: var(--accent-orange); transition: width .3s; }
.todo-bar.done .tb-fill { background: var(--accent-green, #3fb950); }
.tb-caret { color: var(--text-secondary); font-size: 10px; transition: transform .15s; flex-shrink: 0; }
.tb-caret.open { transform: rotate(180deg); }
.tb-list { border-top: 1px solid var(--border-color); padding: 4px 10px 6px; }
.tb-item { display: flex; gap: 8px; padding: 3px 0; }
.tb-mark { width: 14px; text-align: center; flex-shrink: 0; }
.tb-item.completed .tb-mark { color: var(--accent-green, #3fb950); }
.tb-item.completed .tb-text { color: var(--text-secondary); text-decoration: line-through; }
.tb-item.in_progress .tb-mark { color: var(--accent-orange); }
.tb-item.in_progress .tb-text { color: var(--text-bright); }
.tb-item.pending .tb-mark, .tb-item.pending .tb-text { color: var(--text-secondary); }
.tb-text { min-width: 0; }
/* ── 分派中子代理（第二段；与 todo 段之间细分隔线）── */
.tb-agents.split { border-top: 1px solid var(--border-color); }
.tb-agents-label { color: var(--accent-orange); }
.tb-agents-active { color: var(--accent-orange); flex-shrink: 0; }
.tb-agents-failed { color: var(--accent-red); flex-shrink: 0; }
.tb-agents-lost { color: var(--accent-yellow, #d7ba7d); flex-shrink: 0; }
/* 待确认（needs_input）：子代理请求人工确认——提问蓝；不算执行中、不冒充完成/失败 */
.tb-agents-needs { color: var(--accent-blue); flex-shrink: 0; }
.tb-spacer { flex: 1; }
.tb-agent { display: flex; align-items: center; gap: 8px; padding: 3px 4px; margin: 0 -4px; border-radius: 4px; }
.tb-agent.link { cursor: pointer; }
.tb-agent.link:hover, .tb-agent.link:focus-visible { background: var(--bg-light); outline: none; }
/* ◆ 类型 chip 同 ToolCard .tc-kind.kind-agent 语言 */
.tb-agent-kind { flex: none; padding: 1px 5px; border-radius: 4px; font-size: 10.5px; font-weight: 600;
  color: var(--accent-orange); background: color-mix(in srgb, var(--accent-orange) 14%, transparent); }
.tb-agent-bg { flex: none; font-size: 10px; padding: 0 5px; border-radius: 3px; color: var(--accent-orange);
  border: 1px solid color-mix(in srgb, var(--accent-orange) 45%, transparent); }
.tb-agent-task { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  color: var(--text-bright); }
.tb-agent.done .tb-agent-task, .tb-agent.failed .tb-agent-task,
.tb-agent.lost .tb-agent-task, .tb-agent.unknown .tb-agent-task { color: var(--text-secondary); }
.tb-agent-state { flex: none; }
.tb-agent.spawning .tb-agent-state, .tb-agent.running .tb-agent-state { color: var(--accent-orange); }
.tb-agent.done .tb-agent-state { color: var(--accent-green, #3fb950); }
.tb-agent.failed .tb-agent-state { color: var(--accent-red); }
/* 对账降级：失联（后端重启任务丢失）警示黄 / 未知（无从对账）灰——均不冒充执行中或完成 */
.tb-agent.lost .tb-agent-state { color: var(--accent-yellow, #d7ba7d); }
.tb-agent.unknown .tb-agent-state { color: var(--text-secondary); }
.tb-agent.needs_input .tb-agent-task { color: var(--text-secondary); }
.tb-agent.needs_input .tb-agent-state { color: var(--accent-blue); }
.tb-agent-question { flex: 2; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  color: var(--accent-blue); }
.tb-agent-dur { flex: none; font-family: var(--font-mono, monospace); font-size: 11px; color: var(--text-secondary); }
.tb-agent-open { flex: none; color: var(--text-secondary); font-size: 11px; }
.tb-agent.link:hover .tb-agent-open { color: var(--accent-orange); }
</style>
