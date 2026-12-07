<script setup lang="ts">
// ── 审批卡：四级决策 + 倒计时 + "总是"规则预览两段确认 ──
// P2 live view：computer_* 类工具带坐标时，取 liveFrame 实时缩略图并按
// lastShot 图像空间比例标注落点（盲批坐标的收敛点，设计 D21）。
import { previewRulePattern } from './approvalRule'
import { computed, onMounted, ref } from 'vue'
import { usecomputerApi, usemobileApi, type ApprovalRequest, type ApprovalDecision } from '../../../api/water'

const props = defineProps<{ approval: ApprovalRequest }>()
const emit = defineEmits<{ decide: [approvalId: string, decision: ApprovalDecision] }>()

const showRulePreview = ref(false)
const remaining = computed(() => {
  const left = 300 - Math.floor((Date.now() - props.approval.receivedAt) / 1000)
  const m = Math.floor(left / 60)
  const s = left % 60
  return left > 0 ? `${m}:${String(s).padStart(2, '0')}` : '已超时'
})
const rulePreview = computed(() =>
  `工具: ${props.approval.tool}\n匹配: ${previewRulePattern(props.approval.tool, props.approval.argsSummary)}\n决策: allow（持久用户规则）`)

function onAlways() {
  if (!showRulePreview.value) {
    showRulePreview.value = true // 先展规则预览（规则即代码，用户看得见再确认）
    return
  }
  emit('decide', props.approval.approvalId, 'always')
}

// ── live view 缩略图 + 坐标落点（computer_* 且参数含 x/y 时）──
const thumbSrc = ref('')
const shotSize = ref<{ w: number; h: number } | null>(null)
const liveSize = ref<{ w: number; h: number } | null>(null)
const coord = computed(() => {
  const a = props.approval.args
  const x = Number(a?.x)
  const y = Number(a?.y)
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
})
/** mobile_swipe 起终点（from→to 连线标注）；tap 用 coord 单点 */
const swipeTo = computed(() => {
  const a = props.approval.args
  const x = Number(a?.toX)
  const y = Number(a?.toY)
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
})
const isComputer = computed(
  () => props.approval.tool.startsWith('computer_') && !!coord.value && !!thumbSrc.value)
const isMobile = computed(
  () => props.approval.tool.startsWith('mobile_') && !!coord.value && !!thumbSrc.value)

/** 缩略图像素坐标（approval 坐标系 = 最近截图图像空间，按比例映射到 liveFrame） */
const dotPos = computed(() => {
  const c = coord.value
  if (!c || !shotSize.value || !liveSize.value) return null
  const fx = c.x / Math.max(1, shotSize.value.w)
  const fy = c.y / Math.max(1, shotSize.value.h)
  return { left: `${(fx * 100).toFixed(1)}%`, top: `${(fy * 100).toFixed(1)}%` }
})
/** swipe 终点（无则 null——tap 场景不渲染） */
const toPos = computed(() => {
  const t = swipeTo.value
  if (!t || !shotSize.value || !liveSize.value) return null
  const fx = t.x / Math.max(1, shotSize.value.w)
  const fy = t.y / Math.max(1, shotSize.value.h)
  return { left: `${(fx * 100).toFixed(1)}%`, top: `${(fy * 100).toFixed(1)}%` }
})

onMounted(async () => {
  try {
    if (props.approval.tool.startsWith('computer_')) {
      const shot = await usecomputerApi.lastShot(props.approval.sessionId)
      shotSize.value = { w: shot.width, h: shot.height }
      const frame = await usecomputerApi.liveFrame({ display: shot.display, maxWidth: 480 })
      liveSize.value = { w: frame.width, h: frame.height }
      thumbSrc.value = `data:${frame.mediaType};base64,${frame.image}`
    } else if (props.approval.tool.startsWith('mobile_')) {
      const shot = await usemobileApi.lastShot(props.approval.sessionId)
      shotSize.value = { w: shot.width, h: shot.height }
      const frame = await usemobileApi.liveFrame({ serial: shot.serial, maxWidth: 480 })
      liveSize.value = { w: frame.width, h: frame.height }
      thumbSrc.value = `data:${frame.mediaType};base64,${frame.image}`
    }
  } catch {
    // 无截图上下文/平台不支持——缩略图静默降级（审批卡主体不受影响）
  }
})
</script>

<template>
  <div class="approval-card">
    <div class="ac-head">
      <span class="ac-icon">⚠</span>
      <span>等待审批 · <b>{{ approval.tool }}</b></span>
      <span class="ac-risk">风险 {{ approval.risk.toUpperCase() }}</span>
      <span class="ac-countdown">{{ remaining }}</span>
    </div>
    <div class="ac-args">参数摘要: {{ approval.argsSummary.slice(0, 120) }}</div>
    <div v-if="isComputer || isMobile" class="ac-thumb">
      <img :src="thumbSrc" alt="落点预览" />
      <span v-if="dotPos" class="ac-dot" :style="dotPos"></span>
      <span v-if="toPos" class="ac-dot ac-dot-to" :style="toPos"></span>
      <span v-if="coord" class="ac-coord">({{ coord.x }}, {{ coord.y }}){{ toPos ? ` → (${swipeTo!.x}, ${swipeTo!.y})` : '' }}</span>
    </div>
    <div v-if="showRulePreview" class="ac-rule-preview">
      <div class="ac-rule-title">将生成持久规则（规则即代码，确认后写入用户规则）：</div>
      <pre>{{ rulePreview }}</pre>
    </div>
    <div class="ac-actions">
      <button class="btn primary" @click="emit('decide', approval.approvalId, 'allow')">允许</button>
      <button class="btn" @click="emit('decide', approval.approvalId, 'allowForSession')">本会话允许</button>
      <button class="btn" :class="{ primary: showRulePreview }" @click="onAlways">
        {{ showRulePreview ? '确认总是允许' : '总是 ▾' }}
      </button>
      <button class="btn danger" @click="emit('decide', approval.approvalId, 'deny')">拒绝</button>
    </div>
  </div>
</template>

<style scoped>
.approval-card { border: 1px solid var(--accent-orange); border-radius: 6px; padding: 8px 12px; margin: 4px 0; font-size: 12px; background: rgba(204, 167, 0, 0.08); color: var(--text-primary); }
.ac-head { display: flex; align-items: center; gap: 8px; }
.ac-risk { font-size: 10px; padding: 0 4px; border-radius: 3px; background: var(--bg-light); color: var(--text-secondary); }
.ac-countdown { margin-left: auto; color: var(--text-secondary); }
.ac-args { color: var(--text-secondary); margin: 4px 0; }
.ac-rule-preview pre { background: var(--bg-dark); padding: 6px; border-radius: 4px; }
.ac-actions { display: flex; gap: 8px; margin-top: 6px; }
.btn { padding: 3px 12px; border-radius: 4px; border: 1px solid var(--border-color); background: transparent; color: inherit; cursor: pointer; }
.btn.primary { background: var(--accent-blue); border-color: transparent; color: var(--text-white); }
.btn.danger { color: var(--accent-red); }
/* live view 缩略图：等比缩放 + 落点圆点（比例定位，随缩放自适应） */
.ac-thumb { position: relative; margin: 4px 0; max-width: 480px; border: 1px solid var(--border-color); border-radius: 4px; overflow: hidden; background: var(--bg-dark); }
.ac-thumb img { display: block; width: 100%; }
.ac-dot { position: absolute; width: 10px; height: 10px; margin: -5px 0 0 -5px; border-radius: 50%; background: var(--accent-red); border: 2px solid #fff; box-shadow: 0 0 4px rgba(0,0,0,.8); }
.ac-dot-to { background: var(--accent-blue); }
.ac-coord { position: absolute; right: 4px; bottom: 2px; font: 10px monospace; color: #fff; text-shadow: 0 0 3px #000; }
</style>
