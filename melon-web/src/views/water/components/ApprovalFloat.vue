<script setup lang="ts">
import { previewRulePattern } from './approvalRule'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { ApprovalRequest, ApprovalDecision } from '@/api/water'

const props = defineProps<{ approval: ApprovalRequest }>()
const emit = defineEmits<{ decide: [approvalId: string, decision: ApprovalDecision] }>()

const TTL = 300
// setup 期同步初始化：测试在 mount 后立即读取倒计时，onMounted 的异步 flush 来不及首算
function calcRemain() {
  return Math.max(0, TTL - Math.floor((Date.now() - props.approval.receivedAt) / 1000))
}
const remainSec = ref(calcRemain())
let timer: ReturnType<typeof setInterval> | null = null
function tick() {
  remainSec.value = calcRemain()
  if (remainSec.value <= 0 && timer) { clearInterval(timer); timer = null }
}
onMounted(() => { timer = setInterval(tick, 1000); window.addEventListener('keydown', onKey) })
onUnmounted(() => { if (timer) clearInterval(timer); window.removeEventListener('keydown', onKey) })

// 文案按剩余时间向上取整到分钟（"至多剩余 m 分钟"），与进度环的精确比例配合
const countText = computed(() => remainSec.value <= 0 ? '已超时'
  : `${Math.ceil(remainSec.value / 60)}:00`)
const C = 2 * Math.PI * 9 // r=9
const ringOffset = computed(() => C * (1 - remainSec.value / TTL))

const ruleOpen = ref(false)
function onBtn(k: ApprovalDecision) {
  if (k === 'always') { ruleOpen.value = !ruleOpen.value; return }
  emit('decide', props.approval.approvalId, k)
}
function onKey(e: KeyboardEvent) {
  // 事件可能从 document/window 派发（e.target 非输入框），以实际聚焦元素为准
  const t = e.target as HTMLElement
  const a = document.activeElement
  if (t instanceof HTMLTextAreaElement || t instanceof HTMLInputElement) return
  if (a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement) return
  const map: Record<string, ApprovalDecision> = { '1': 'allow', '2': 'allowForSession', '3': 'always', '4': 'deny' }
  if (map[e.key]) onBtn(map[e.key])
}
</script>

<template>
  <div class="approval-float" :class="{ 'rule-open': ruleOpen }">
    <div class="af-top">
      <span class="af-warn">⚠</span><span class="af-title">等待审批</span>
      <span class="af-tool">{{ approval.tool }}</span>
      <code class="af-cmd">{{ approval.argsSummary }}</code>
      <span class="af-risk" :class="`risk-${approval.risk}`">风险 {{ approval.risk.toUpperCase() }}</span>
      <span class="af-ring">
        <svg width="24" height="24" viewBox="0 0 24 24">
          <circle class="ring-bg" cx="12" cy="12" r="9" fill="none" stroke-width="2.5" />
          <circle class="ring-fg" cx="12" cy="12" r="9" fill="none" stroke-width="2.5"
            :stroke-dasharray="C" :stroke-dashoffset="ringOffset" :class="{ low: remainSec <= 60 }" />
        </svg>
        <span class="af-count">{{ countText }}</span>
      </span>
    </div>
    <div class="af-btns">
      <button class="b-allow" data-k="allow" @click="onBtn('allow')">允许<span class="key">1</span></button>
      <button data-k="allowForSession" @click="onBtn('allowForSession')">本会话允许<span class="key">2</span></button>
      <button data-k="always" @click="onBtn('always')">总是 ▾<span class="key">3</span></button>
      <button class="b-deny" data-k="deny" @click="onBtn('deny')">拒绝<span class="key">4</span></button>
    </div>
    <div v-show="ruleOpen" class="af-rule">
      <div class="r-title">将创建持久规则（water-guard）：</div>
      <div class="r-code">工具: {{ approval.tool }} · 匹配: {{ previewRulePattern(approval.tool, approval.argsSummary) }} · 决策: allow</div>
      <div class="r-btns">
        <button class="af-rule-ok" @click="emit('decide', approval.approvalId, 'always')">确认创建规则</button>
        <button @click="ruleOpen = false">取消</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 移植自 prototype-v2 .appr-float/.af-* 与 .risk-* 段，CSS 变量对齐 theme.json */
/* 与 WaterChatView .tl-col 同变量（layout.contentWidthMode=full 时根节点放开为 none） */
.approval-float { max-width: var(--content-max-width, 840px); margin: 0 auto; background: var(--bg-dark);
  border: 1px solid var(--accent-orange); border-radius: 10px; padding: 10px 14px;
  box-shadow: 0 -4px 24px rgba(201, 122, 46, .15); animation: slideup .22s ease; }
@keyframes slideup { from { transform: translateY(8px); opacity: 0; } }
.af-top { display: flex; align-items: center; gap: 9px; }
.af-warn { color: var(--accent-orange); font-size: 15px; }
.af-title { color: var(--accent-orange); font-weight: 600; font-size: 12.5px; flex: none; }
.af-tool { font-weight: 600; color: var(--text-bright); flex: none; }
.af-cmd { font-family: var(--font-mono, monospace); font-size: 11.5px; color: var(--text-bright);
  background: var(--bg-darkest); padding: 2px 8px; border-radius: 4px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.af-risk { font-size: 10px; padding: 1px 6px; border-radius: 3px; font-weight: 700; flex: none; }
.risk-a { background: color-mix(in srgb, var(--accent-green) 18%, transparent); color: var(--accent-green); }
.risk-b { background: color-mix(in srgb, var(--accent-orange) 18%, transparent); color: var(--accent-orange); }
.risk-c { background: #5a1d1d; color: var(--accent-red); }
.af-ring { margin-left: auto; display: flex; align-items: center; gap: 7px; flex: none; }
.af-ring svg { transform: rotate(-90deg); }
.af-ring .ring-bg { stroke: var(--bg-lighter); }
.af-ring .ring-fg { stroke: var(--accent-orange); stroke-linecap: round; transition: stroke-dashoffset 1s linear; }
.af-ring .ring-fg.low { stroke: var(--accent-red); }
.af-count { font-family: var(--font-mono, monospace); font-size: 11.5px; color: var(--accent-orange); min-width: 32px; }
.af-btns { display: flex; gap: 8px; margin-top: 9px; }
.af-btns button { padding: 4px 13px; border-radius: 5px; font-size: 12px; border: 1px solid var(--border-color);
  color: var(--text-bright); background: transparent; cursor: pointer; }
.af-btns button:hover { background: var(--bg-light); }
.af-btns .b-allow { background: var(--accent-green); border-color: var(--accent-green); color: #fff; font-weight: 600; }
.af-btns .b-allow:hover { background: #4d9a5d; }
.af-btns .b-deny { color: var(--accent-red); }
.af-btns .b-deny:hover { background: color-mix(in srgb, var(--accent-red) 15%, transparent); }
.af-btns .key { font-family: var(--font-mono, monospace); font-size: 10.5px; opacity: .65; margin-left: 4px; }
.af-rule { margin-top: 9px; padding: 9px 12px; background: var(--bg-darkest);
  border-radius: 7px; border: 1px solid var(--border-color); }
.af-rule .r-title { font-size: 11.5px; color: var(--text-secondary); margin-bottom: 5px; }
.af-rule .r-code { font-family: var(--font-mono, monospace); font-size: 11.5px; color: var(--accent-purple); }
.af-rule .r-btns { margin-top: 8px; display: flex; gap: 8px; }
.af-rule .r-btns button { padding: 3px 12px; border-radius: 5px; font-size: 12px;
  border: 1px solid var(--border-color); color: var(--text-bright); background: transparent; cursor: pointer; }
.af-rule .r-btns .af-rule-ok { background: var(--accent-orange); border-color: var(--accent-orange); color: #fff; }
</style>
