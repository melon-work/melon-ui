<script setup lang="ts">
// ── Item 类型分发（文档流 v2）：user/text/thinking/toolCall/checkpoint/usage/interrupted/retry/compaction/error ──
import { computed, ref, watch } from 'vue'
import { waterApi, type WaterItem, type ApprovalRequest, type ApprovalDecision } from '../../../api/water'
import type { SubagentTaskInfo } from '@/composables/waterSubagents'
import type { BashJobInfo } from '@/composables/waterBashJobs'
import FrozenMarkdown from './FrozenMarkdown.vue'
import ToolCard from './ToolCard.vue'
import ApprovalCard from './ApprovalCard.vue'
import { parseUserText } from './userText'
import { formatDateTime, formatDateTimeFull } from './formatTime'

const props = defineProps<{
  item: WaterItem
  approval?: ApprovalRequest // 本 item 关联的待审批（toolCall + pending 匹配）
  agentTask?: SubagentTaskInfo // task 卡关联的分派跟踪条目（后台实时状态 / 子会话跳转）
  bashJob?: BashJobInfo // bash 实际后台化（显式 background / 软等待 promotion）的独立任务投影
  /** 搜索命中该折叠条目时强制展开（thinking/compaction），确保定位后正文直接可见 */
  forceExpand?: boolean
}>()
const emit = defineEmits<{
  decide: [approvalId: string, decision: ApprovalDecision]
  'open-editor': [path: string]
  'open-session': [sessionId: string, title?: string]
  fork: []
  // 会话按轮分叉（2026-11-30）：usage 尾标上的「从此处分叉」——在该轮之后分叉出新会话
  'fork-at': [turnId: string]
  restore: [checkpointId: string]
  retry: []
  // 方案 C'（内部计划）：usage 展开入口 → 会话存档查看/对比（冒泡至
  // WaterChatView → emitViewAction 打开 water-context-replay dialog）
  'open-context-replay': [turnId: string, buildId: string]
  'open-context-compare': [turnId: string]
}>()

/** 可作分叉切点的轮次（usage 尾标所在轮已正常完成）：后端只接受已完成轮次——中断 / 失败 /
 *  被取消的轮次不出入口。与后端口径一致（turnEnd.status == completed ↔ stopReason end_turn | max_turns） */
const forkableTurn = computed(() => !!props.item.turnId
  && (props.item.content?.stopReason === 'end_turn' || props.item.content?.stopReason === 'max_turns'))

/** 系统注入的 user 行（按行首标记识别；后端 water-session FORK_NOTICE_PREFIX 同源）——按「系统说明」
 *  渲染，不冒充用户说的话 */
const SYS_NOTICE_PREFIXES = ['【会话分叉】']
const isSysNotice = computed(() => props.item.type === 'user'
  && SYS_NOTICE_PREFIXES.some((p) => (textOf.value ?? '').trimStart().startsWith(p)))

// 沿用 v1 取文本方式（content.text 优先；兼容 content 为裸字符串）
const textOf = computed(() => {
  const c = props.item.content
  return c?.text ?? (typeof c === 'string' ? c : '')
})
const userSegs = computed(() => parseUserText(textOf.value))
const streaming = computed(() => props.item.status === 'streaming')
const thinkOpen = ref(false) // thinking 默认折叠
const compOpen = ref(false)
watch(() => props.forceExpand, (expand) => {
  if (!expand) return
  if (props.item.type === 'thinking') thinkOpen.value = true
  else if (props.item.type === 'compaction') compOpen.value = true
}, { immediate: true })
const checkpointId = computed(() => props.item.content?.checkpointId ?? props.item.content?.id)
const fmt = (n?: number) => (n == null ? '—' : n.toLocaleString())
// usage 尾标 ↑ 语义 = 上下文实耗（input + 缓存命中/写入——anthropic 协议 inputTokens
// 不含 cache 两字段；旧会话无 cache 字段按 0，与历史展示一致）
const usageCtxIn = computed(() =>
  (props.item.content?.inputTokens ?? 0)
  + (props.item.content?.cacheReadTokens ?? 0)
  + (props.item.content?.cacheCreationTokens ?? 0))
// 缓存命中率 = cacheRead / 实耗（input+cacheRead+cacheCreation）；cacheRead 为 0
// （网关不回报缓存字段）或分母为 0 时不渲染——恒显 0% 会误导
const cacheHitPct = computed(() => {
  const read = props.item.content?.cacheReadTokens ?? 0
  if (!read || !usageCtxIn.value) return null
  return Math.round((read / usageCtxIn.value) * 100)
})
// ── usage 展开追溯（内部计划 批1+批2）──
// 展开时现拉 trace 轨该 turn 的 {op:"usage"}（每 LLM 调用一行）+ {op:"compaction"}
// （自动压缩带 turnId）+ {op:"build"}（批2 digest：消费账本范围/老化边界/分段
// token），按 ts 序把压缩缩量与 digest 归到其后第一次调用行——压缩断链点
// （缓存跳水 + 压缩同现）与上下文构成本身一眼可见。缓存口径与收起态一致
// （cacheRead=0 不渲染）；build 行旧会话（批2 前）不存在=子行自然缺省。
interface UsageBuildDigest {
  buildId?: string
  fromSeq?: number | null
  toSeq?: number | null
  agingBoundary?: number | null
  systemTokens: number
  messagesTokens?: number
  tailTokens?: number
}
interface UsageCallRow {
  idx: number
  ctxIn: number
  outputTokens: number
  cachePct: number | null
  compacted?: { before: number; after: number }
  build?: UsageBuildDigest
}
const usageOpen = ref(false)
const usageRows = ref<UsageCallRow[] | null>(null)
const usageLoading = ref(false)
const usageErr = ref('')

async function toggleUsageOpen() {
  usageOpen.value = !usageOpen.value
  if (!usageOpen.value || usageRows.value != null || usageLoading.value) return
  usageLoading.value = true
  usageErr.value = ''
  try {
    const r: any = await waterApi.sessionGetEntries({
      sessionId: props.item.sessionId, rail: 'trace', kinds: ['usage', 'compaction', 'build'],
    })
    const turnId = props.item.turnId
    // ts 序遍历：build/压缩事件挂到其后第一次 usage 行（agent 落账顺序=build →
    // （压缩）→ llm/chat → usage）；turnId 不匹配的天然排除（手动压缩 turnId=null
    // 不并入 turn 展开体）
    const rows: UsageCallRow[] = []
    let pendingComp: { before: number; after: number } | undefined
    let pendingBuild: UsageBuildDigest | undefined
    for (const ev of (r?.entries ?? []) as any[]) {
      if (ev?.turnId !== turnId) continue
      if (ev.op === 'build') {
        const seg = ev.segments ?? {}
        pendingBuild = {
          buildId: ev.buildId ?? undefined, // 方案 C'：存档查看/对比的锚点
          fromSeq: ev.fromSeq ?? null,
          toSeq: ev.toSeq ?? null,
          agingBoundary: ev.agingBoundary ?? null,
          systemTokens: Object.values(seg.system ?? {}).reduce((s: number, v: any) => s + (Number(v) || 0), 0),
          messagesTokens: seg.messages,
          tailTokens: seg.tail,
        }
      } else if (ev.op === 'compaction') {
        pendingComp = { before: ev.tokensBefore ?? 0, after: ev.tokensAfter ?? 0 }
      } else if (ev.op === 'usage') {
        rows.push({
          idx: rows.length + 1,
          ctxIn: (ev.inputTokens ?? 0) + (ev.cacheReadTokens ?? 0) + (ev.cacheCreationTokens ?? 0),
          outputTokens: ev.outputTokens ?? 0,
          cachePct: usageRowCachePct(ev),
          compacted: pendingComp,
          build: pendingBuild,
        })
        pendingComp = undefined
        pendingBuild = undefined
      }
    }
    usageRows.value = rows
  } catch (e: any) {
    usageErr.value = e?.message ?? '读取调用记录失败'
  } finally {
    usageLoading.value = false
  }
}

function usageRowCachePct(c: { inputTokens?: number; cacheReadTokens?: number; cacheCreationTokens?: number }) {
  const read = c.cacheReadTokens ?? 0
  const ctxIn = (c.inputTokens ?? 0) + read + (c.cacheCreationTokens ?? 0)
  if (!read || !ctxIn) return null
  return Math.round((read / ctxIn) * 100)
}
// 用户消息 meta（你 · HH:mm）：本地乐观项/历史重建项都带 createdAt(ms)
const userMeta = computed(() => {
  const ts = props.item.createdAt
  if (!ts) return ''
  return '你 · ' + new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
})
const userTimeFull = computed(() => formatDateTimeFull(props.item.createdAt))
// 每轮结束日期时间：优先取 turn 终态 completedAt，回退当前事件自身 ts（usage/interrupted/error）
const turnEndTs = computed<number | undefined>(() => {
  const c = props.item.content?.completedAt
  if (typeof c === 'number' && c > 0) return c
  return props.item.createdAt > 0 ? props.item.createdAt : undefined
})
const turnEndTime = computed(() => formatDateTime(turnEndTs.value))
const turnEndTimeFull = computed(() => formatDateTimeFull(turnEndTs.value))
const thinkStreaming = computed(() => props.item.status === 'streaming')
// 瞬态重试提示的退避秒数（整秒不带小数：1s/3s/5s；非整秒一位小数：2.5s）
const retryDelay = computed(() => {
  const ms = Number(props.item.content?.delayMs ?? 0)
  return ms % 1000 === 0 ? String(ms / 1000) : (ms / 1000).toFixed(1)
})
</script>

<template>
  <div class="timeline-item" :class="`ti-${item.type}`" :data-item-id="item.itemId">
    <!-- 用户消息：左橙条文档流块（.user-bubble 为 e2e 别名）。
         系统注入的说明（如会话分叉的落差说明）用虚线左条 + 次要色，与用户自己发的话区分 -->
    <div v-if="item.type === 'user'" class="user-msg" :class="{ 'sys-notice': isSysNotice }">
      <div v-if="isSysNotice" class="user-meta">系统说明</div>
      <div v-else-if="userMeta || item.content?.queued" class="user-meta" :title="userTimeFull">{{ userMeta }}<span
        v-if="item.content?.queued" class="q-tag" title="来自接力队列">queued</span></div>
      <div class="user-bubble"><template v-for="(s, i) in userSegs" :key="i">
        <span v-if="s.type === 'chip'" class="file-chip">{{ s.text }}</span>
        <template v-else>{{ s.text }}</template>
      </template></div>
    </div>
    <!-- assistant 文本（流式冻结块渲染） -->
    <FrozenMarkdown v-else-if="item.type === 'text'" :text="textOf" :streaming="streaming" />
    <!-- thinking 折叠（默认收起） -->
    <div v-else-if="item.type === 'thinking'" class="think">
      <button class="think-head" type="button" @click="thinkOpen = !thinkOpen">
        <template v-if="thinkStreaming"><span class="think-spin" />思考中…</template>
        <template v-else><span class="chev" :class="{ open: thinkOpen }">▸</span>💭 思考过程</template>
      </button>
      <div v-if="thinkOpen" class="think-body">{{ textOf }}</div>
    </div>
    <!-- 工具卡（审批卡内联） -->
    <template v-else-if="item.type === 'toolCall'">
      <ToolCard :item="item" :awaiting-approval="!!approval" :agent-task="agentTask" :bash-job="bashJob"
        @open-editor="p => emit('open-editor', p)" @open-session="(sid, t) => emit('open-session', sid, t)" />
      <ApprovalCard v-if="approval" :approval="approval" @decide="(a, d) => emit('decide', a, d)" />
    </template>
    <!-- checkpoint 分隔线标记（hover 出分叉/恢复动作） -->
    <div v-else-if="item.type === 'checkpoint'" class="checkpoint-mark">
      <span class="cp-line" /><span class="cp-label">⚑ {{ checkpointId }} · {{ item.content?.filesChanged }} files</span>
      <span class="cp-acts">
        <button class="cp-fork" type="button" @click="emit('fork')">⎇ 分叉</button>
        <button class="cp-restore" type="button" @click="emit('restore', checkpointId!)">恢复</button>
      </span>
      <span class="cp-line" />
    </div>
    <!-- usage 尾标（onTurnCompleted 实时合成或历史重建 trace 融合）——点击展开本轮逐调用追溯 -->
    <div v-else-if="item.type === 'usage'" class="usage-wrap">
      <button class="usage-mark" type="button" :aria-expanded="usageOpen" @click="toggleUsageOpen">
        ↑ {{ fmt(usageCtxIn) }} ↓ {{ fmt(item.content?.outputTokens) }} tok
        <template v-if="cacheHitPct != null"> · 缓存 {{ cacheHitPct }}%</template>
        <template v-if="item.content?.durationMs"> · {{ (item.content.durationMs / 1000).toFixed(1) }}s</template>
        · <span :class="{ cancel: item.content?.stopReason === 'user_cancel' }">{{ item.content?.stopReason }}</span>
        <span v-if="turnEndTime" class="turn-time" :title="turnEndTimeFull"> · {{ turnEndTime }}</span>
        <span class="chev" :class="{ open: usageOpen }">▸</span>
      </button>
      <!-- 会话按轮分叉（2026-11-30）：已完成的轮次可作切点——在此轮之后分叉出新会话 -->
      <button v-if="forkableTurn" class="usage-fork" type="button" data-test="fork-at-turn"
              title="从这一轮之后分叉出新会话：对话截至此轮，工作区文件保持现状"
              @click="emit('fork-at', item.turnId!)">⎇ 从此处分叉</button>
      <div v-if="usageOpen" class="usage-detail">
        <div v-if="usageLoading" class="u-status">读取中…</div>
        <div v-else-if="usageErr" class="u-status">{{ usageErr }}</div>
        <template v-else-if="usageRows?.length">
          <div class="u-head">本轮 {{ usageRows.length }} 次调用<span
            v-if="usageRows.some(r => r.build?.buildId)"
            class="u-view u-cmp-entry" title="对比本轮各次调用的上下文存档"
            @click="emit('open-context-compare', item.turnId)">对比</span></div>
          <div v-for="r in usageRows" :key="r.idx" class="u-row">
            <div>#{{ r.idx }} ↑ {{ fmt(r.ctxIn) }} ↓ {{ fmt(r.outputTokens) }} tok<template v-if="r.cachePct != null"> · 缓存 {{ r.cachePct }}%</template><template v-if="r.compacted"> · <span class="comp">压缩 {{ fmt(r.compacted.before) }}→{{ fmt(r.compacted.after) }}</span></template><template v-else> · 直通</template><span
              v-if="r.build?.buildId"
              class="u-view" title="查看该次调用的完整上下文存档"
              @click="emit('open-context-replay', item.turnId, r.build!.buildId!)">查看上下文</span></div>
            <div v-if="r.build" class="u-sub">账本 {{ r.build.fromSeq ?? '—' }}→{{ r.build.toSeq ?? '—' }}<template v-if="r.build.agingBoundary != null"> · 老化@{{ r.build.agingBoundary }}</template> · system {{ fmt(r.build.systemTokens) }}<template v-if="r.build.messagesTokens != null"> · history {{ fmt(r.build.messagesTokens) }}</template><template v-if="r.build.tailTokens"> · tail {{ fmt(r.build.tailTokens) }}</template></div>
          </div>
        </template>
        <div v-else class="u-status">无逐调用记录（旧会话）</div>
      </div>
    </div>
    <!-- 中断标记（历史重建：turn 因连接断开/后端重启以 agentLost 终止） -->
    <div v-else-if="item.type === 'interrupted'" class="interrupted-mark">⏸ 本轮已中断 · 连接断开或后端重启<span
      v-if="turnEndTime" class="turn-time" :title="turnEndTimeFull"> · {{ turnEndTime }}</span></div>
    <!-- 瞬态重试提示（useWater 在 onSessionEvent kind=llmRetry 合成；后端 agent 循环自动重试） -->
    <div v-else-if="item.type === 'retry'" class="retry-mark" :title="item.content?.message">
      ⟳ 模型调用瞬态失败<template v-if="item.content?.code">（{{ item.content.code }}）</template>
      · {{ retryDelay }}s 后自动重试 {{ item.content?.attempt }}/{{ item.content?.maxAttempts }}
    </div>
    <!-- compaction 折叠卡（useWater 在 onSessionEvent kind=compaction 合成；manual=悬停卡手动压缩）。
         persisted=自动压缩落持久边界（此后投影=摘要+边界后行）；临时=仅本轮生效（降级/配额满） -->
    <div v-else-if="item.type === 'compaction'" class="compaction-card" :class="{ open: compOpen }">
      <button class="compaction-head" type="button" @click="compOpen = !compOpen">
        📦 上下文{{ item.content?.manual ? '已手动压缩' : '已压缩' }}<span v-if="!item.content?.manual && item.content?.persisted === false" class="muted">（临时）</span><span v-if="item.content?.dropped" class="muted"> · {{ item.content.dropped }} 条消息 → 摘要</span>
        <span class="chev" :class="{ open: compOpen }">▸</span>
      </button>
      <div v-if="compOpen" class="compaction-body">
        <div v-if="item.content?.error" class="compaction-err">⚠ {{ item.content.error }}</div>
        {{ item.content?.summary ?? '（无摘要）' }}
      </div>
    </div>
    <!-- 错误（卡片 + 重试：重发本错误前最近一条用户消息） -->
    <div v-else-if="item.type === 'error'" class="error-card">
      <span class="e-ico">✗</span>
      <div class="e-body">
        <div class="e-title">turn 失败<template v-if="item.content?.code"> · {{ item.content.code }}</template><span
          v-if="turnEndTime" class="e-time" :title="turnEndTimeFull"> · {{ turnEndTime }}</span></div>
        <div class="e-msg">{{ item.content?.message }}</div>
      </div>
      <button class="e-retry" type="button" @click="emit('retry')">重试</button>
    </div>
    <!-- 其他 -->
    <div v-else class="dim-item">{{ item.type }}</div>
  </div>
</template>

<style scoped>
/* 样式参照 未公开的设计文档 的 .u-msg/.think/.usage/.comp/.cp-sep，
   用既有 theme CSS 变量 + color-mix（不新增色值） */
.timeline-item { margin: 6px 0; color: var(--text-primary); }
/* 用户消息：左橙条文档块 */
.user-msg { border-left: 2px solid var(--accent-orange); background: color-mix(in srgb, var(--accent-orange) 10%, transparent); padding: 8px 14px; border-radius: 0 8px 8px 0; }
/* 系统注入的说明（会话分叉落差说明等）：不是用户说的话——虚线左条、次要色 */
.user-msg.sys-notice { border-left-style: dashed; border-left-color: var(--accent-blue);
  background: color-mix(in srgb, var(--accent-blue) 7%, transparent); }
.user-msg.sys-notice .user-bubble { color: var(--text-secondary); font-size: 12.5px; }
.user-bubble { color: var(--text-bright); line-height: 1.6; white-space: pre-wrap; }
.user-meta { font-size: 11px; color: var(--text-secondary); margin-bottom: 3px; }
.q-tag { font-size: 10.5px; color: var(--accent-blue); border: 1px solid var(--accent-blue);
  padding: 0 5px; border-radius: 3px; margin-left: 6px; vertical-align: 1px; }
.think-spin { width: 9px; height: 9px; border: 1.5px solid var(--accent-purple); border-top-color: transparent;
  border-radius: 50%; animation: think-rot .8s linear infinite; flex: none; }
@keyframes think-rot { to { transform: rotate(360deg) } }
.file-chip { display: inline-flex; align-items: center; gap: 4px; font-family: var(--font-mono, monospace); font-size: 11.5px; background: color-mix(in srgb, var(--accent-blue) 16%, transparent); color: var(--accent-blue); padding: 1px 7px; border-radius: 4px; vertical-align: 1px; }
.file-chip::before { content: "📄"; font-size: 10px; }
/* thinking 折叠 */
.think-head { display: flex; align-items: center; gap: 7px; color: var(--text-secondary); font-size: 12px; padding: 4px 8px; border-radius: 6px; width: 100%; text-align: left; background: none; border: none; font: inherit; cursor: pointer; }
.think-head:hover { background: var(--bg-dark); color: var(--text-bright); }
.chev { color: var(--text-secondary); font-size: 11px; transition: transform .15s; }
.chev.open { transform: rotate(90deg); }
.think-body { margin: 4px 8px 4px 26px; padding: 8px 12px; border-left: 2px solid var(--border-color); color: var(--text-secondary); font-size: 12px; line-height: 1.6; font-style: italic; white-space: pre-wrap; }
/* checkpoint 分隔线 */
.checkpoint-mark { display: flex; align-items: center; gap: 10px; color: var(--text-secondary); font-size: 11px; padding: 0 4px; }
.cp-line { flex: 1; height: 1px; background: var(--border-color); }
.cp-label { font-family: var(--font-mono, monospace); display: flex; align-items: center; gap: 6px; white-space: nowrap; }
.cp-acts { display: none; gap: 4px; }
.checkpoint-mark:hover .cp-acts { display: flex; }
.cp-acts button { font-size: 11px; color: var(--accent-blue); padding: 1px 8px; border-radius: 4px; background: var(--bg-dark); border: 1px solid var(--border-color); cursor: pointer; }
.cp-acts button:hover { background: color-mix(in srgb, var(--accent-blue) 16%, transparent); }
/* usage 尾标（可展开：按钮化但视觉零 diff——mono 小字右对齐不动，尾加 ▸ 指示）。
   行内flex：尾标占满一行右对齐，「从此处分叉」贴其右侧（悬停行时出现），展开体独占下一行 */
.usage-wrap { text-align: right; display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 0 8px; }
.usage-fork { flex: 0 0 auto; font-size: 11px; color: var(--accent-blue); padding: 1px 8px; border-radius: 4px;
  background: var(--bg-dark); border: 1px solid var(--border-color); cursor: pointer; opacity: 0; transition: opacity .12s; }
.usage-wrap:hover .usage-fork, .usage-fork:focus-visible { opacity: 1; }
.usage-fork:hover { background: color-mix(in srgb, var(--accent-blue) 16%, transparent); }
.usage-mark { flex: 1 1 0; min-width: 0; box-sizing: border-box;
  font-family: var(--font-mono, monospace); font-size: 11px; color: var(--text-secondary);
  text-align: right; padding: 0 6px; background: none; border: none; cursor: pointer; }
.usage-mark:hover { color: var(--text-bright); }
.usage-mark .cancel { color: var(--accent-orange); }
.turn-time { font-variant-numeric: tabular-nums; opacity: .88; }
.e-time { font-weight: 400; font-size: 11px; color: var(--text-secondary); font-family: var(--font-mono, monospace); font-variant-numeric: tabular-nums; }
/* 展开体：本轮逐调用追溯（右对齐虚线小面板） */
.usage-detail { display: inline-flex; flex-direction: column; gap: 2px; margin: 2px 6px 4px 0;
  padding: 6px 10px; border: 1px dashed var(--border-color); border-radius: 6px; background: var(--bg-dark);
  font-family: var(--font-mono, monospace); font-size: 11px; color: var(--text-secondary); text-align: left; }
.usage-detail .u-head { color: var(--text-primary); font-weight: 600; }
/* 方案 C' 入口：查看上下文 / 对比（会话存档查看器） */
.usage-detail .u-view { color: var(--accent-blue); cursor: pointer; margin-left: 10px; }
.usage-detail .u-view:hover { text-decoration: underline; }
.usage-detail .u-cmp-entry { margin-left: auto; font-weight: 400; }
.usage-detail .u-row .comp { color: var(--accent-orange); }
.usage-detail .u-row .u-sub { color: var(--text-secondary); opacity: .8; }
.usage-detail .u-status { color: var(--text-secondary); }
/* 中断标记（agentLost——连接断开/后端重启） */
.interrupted-mark { font-size: 11px; color: var(--accent-orange); text-align: right; padding: 0 6px;
  background: color-mix(in srgb, var(--accent-orange) 7%, transparent); border-radius: 4px; }
/* 瞬态重试提示（llmRetry——自动重试非失败，弱化为蓝灰提示） */
.retry-mark { font-size: 11px; color: var(--text-secondary); text-align: right; padding: 0 6px;
  background: color-mix(in srgb, var(--accent-blue) 6%, transparent); border-radius: 4px; }
/* compaction 折叠卡 */
.compaction-card { border: 1px dashed var(--border-color); border-radius: 8px; background: color-mix(in srgb, var(--accent-purple) 6%, transparent); }
.compaction-head { display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 12px; color: var(--accent-purple); font-size: 12.5px; text-align: left; background: none; border: none; font: inherit; cursor: pointer; }
.compaction-head:hover { background: var(--bg-dark); }
.compaction-head .muted { color: var(--text-secondary); font-size: 11.5px; }
.compaction-head .chev { margin-left: auto; }
.compaction-body { padding: 4px 14px 10px; color: var(--text-secondary); font-size: 12px; line-height: 1.6; white-space: pre-wrap; }
/* ② 压缩降级原因（摘要失败/切分为空）——展开体首行警示 */
.compaction-err { color: var(--accent-orange); font-size: 11.5px; margin-bottom: 6px; }
/* 错误卡片（prototype .err-card） */
.error-card { border: 1px solid color-mix(in srgb, var(--accent-red) 50%, transparent); border-radius: 8px;
  background: color-mix(in srgb, var(--accent-red) 13%, transparent); padding: 10px 14px;
  display: flex; gap: 10px; align-items: flex-start; }
.error-card .e-ico { color: var(--accent-red); font-size: 14px; margin-top: 1px; flex: none; }
.error-card .e-body { min-width: 0; }
.error-card .e-title { color: var(--accent-red); font-weight: 600; font-size: 12.5px; }
.error-card .e-msg { color: var(--text-secondary); font-size: 12px; margin-top: 2px;
  font-family: var(--font-mono, monospace); word-break: break-all; }
.error-card .e-retry { margin-left: auto; flex: none; color: var(--text-bright); border: 1px solid var(--border-color);
  padding: 3px 12px; border-radius: 5px; font-size: 12px; background: none; cursor: pointer; font-family: inherit; }
.error-card .e-retry:hover { background: var(--bg-light); }
.dim-item { color: var(--text-secondary); font-size: 11px; }
</style>
