<script setup lang="ts">
// ── 输入区 v2：统一工具行（姿态/agent/模型 pill + 预算 + 会话工具 + 队列 chips）──
// 键盘行为与 v1 完全一致：空闲 Enter 发送；生成中 Enter 排队 / Ctrl+Enter 立即插入（steer）
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import PillDropdown, { type PillItem } from './PillDropdown.vue'
import { useWaterAgents } from '@/composables/useWaterAgents'

interface ModelGroup { provider: string; models: Array<{ id: string; label: string }> }
interface Budget { estTokens: number; calibratedTokens?: number | null; usedTokens?: number | null; total: number; systemUsed: number; historyUsed: number; outputReserve: number; messageCount?: number; compactionCount?: number }

const props = withDefaults(defineProps<{
  generating: boolean
  /** 队列条目（首选数据源）；未传时回退用 queueCount 仅渲染 .queue-hint */
  queueItems?: string[]
  /** @deprecated 兼容别名：queueItems 未传时渲染 `队列：{n}`，Task 6 后清理 */
  queueCount?: number
  /** 以下 prop WaterChatView Task 6 才接入，缺省值保证过渡期可编译可运行 */
  posture?: string
  model?: string
  /** 会话当前 agent（决策 11：换 agent 如换模型）；空/未知 → 显示「默认」 */
  agentTarget?: string
  /** 无目录会话（工作会话模式）：agent 菜单仅对话型（requiresWorkspace=false）可选 */
  workspaceFree?: boolean
  /** 会话主目录（工作会话模式）：agent 菜单按根附加项目域条目（.water/agents） */
  agentRoot?: string
  /** 会话当前目录（工作会话模式目录 pill）：创建后只读；'' = 无目录 */
  sessionRoot?: string
  /** 草稿目录可选（懒创建草稿期）：目录 pill 变为下拉可改；真实会话保持只读 */
  dirEditable?: boolean
  /** 草稿目录下拉候选（WaterChatView 派生：工作区+会话目录+最近项目+无目录） */
  dirOptions?: Array<{ id: string; label: string; title?: string }>
  modelGroups?: ModelGroup[]
  budget?: Budget | null
  statusChip?: '' | 'gen' | 'appr'
  /** 手动压缩进行中（悬停卡按钮态；受理→时间线 compaction/error 卡回来解除） */
  compacting?: boolean
}>(), {
  posture: 'agent',
  model: '',
  agentTarget: '',
  dirEditable: false,
  dirOptions: () => [],
  modelGroups: () => [],
  budget: null,
  statusChip: '',
  compacting: false,
})
const emit = defineEmits<{
  send: [text: string]; steer: [text: string]; queue: [text: string]
  'queue-remove': [index: number]; 'queue-edit': [index: number]; stop: []
  'select-posture': [id: string]; 'select-model': [id: string]
  'select-agent': [id: string]
  /** 草稿目录切换（dirEditable 时；WaterChatView → setDraftRoot） */
  'select-dir': [path: string]
  /** 手动压缩上下文（WaterChatView 调 session/compact；turn 进行中后端拒） */
  compact: []
  fork: []; 'toggle-checkpoints': []; 'toggle-tasks': []; review: []
  'menu-action': [action: 'export' | 'rename' | 'delete']
}>()

const POSTURES: PillItem[] = [
  { id: 'ask', label: 'Ask', hint: '只问答，不改文件' },
  { id: 'agent', label: 'Agent', hint: '自主执行，需审批' },
  { id: 'editAll', label: 'Edit-All', hint: '直接编辑免审批' },
  { id: 'fullAccess', label: '⚠ Full-Access', hint: '含命令执行全放开', danger: true },
]
const POSTURE_PILL_CLASS: Record<string, string> = { ask: 'p-ask', agent: 'p-agent', editAll: 'p-edit', fullAccess: 'p-full' }

const text = ref('')
const steeredFlash = ref(false) // "已注入当前轮"浮标
const ta = ref<HTMLTextAreaElement | null>(null)
const moreOpen = ref(false)

const placeholder = computed(() =>
  props.generating ? '生成中：Enter 排队 / Ctrl+Enter 立即插入' : '输入消息，Enter 发送，Shift+Enter 换行')

const postureLabel = computed(() => POSTURES.find(p => p.id === props.posture)?.label ?? props.posture)
const posturePillClass = computed(() => POSTURE_PILL_CLASS[props.posture] ?? 'p-ask')
const modelPillGroups = computed(() => props.modelGroups.map(g => ({ name: g.provider, items: g.models.map(m => ({ id: m.id, label: m.label })) })))

// ── agent pill（决策 11：换 agent 如换模型）──
// 选项 = agent/list 中 visibility==='session' 的定义（真实侧 code/review；explore 为 spawned 不入）；
// 无目录会话（工作会话模式）仅对话型（requiresWorkspace=false）可选——后端
// turn/start 兜底拒绝项目型，前端先行过滤防误导；数据拉取在 Composer 内做
// （useWaterAgents 模块级单例自带 onMounted 惰性一次性守卫）。
const { agents: waterAgents, refresh: refreshAgents } = useWaterAgents()
// 会话根变化 → 重拉（项目域 .water/agents 条目随根；undefined=面板全局视角不附加）
watch(() => props.agentRoot, (root) => { void refreshAgents(root) }, { immediate: true })
const agentItems = computed<PillItem[]>(() => {
  // 「默认」项全形态供给（2026-11-02 无目录缺省修正）：缺省 orchestrator 已声明
  // 对话型（requiresWorkspace=false），无目录会话切回默认合法——不再锁 office
  const items: PillItem[] = [{ id: '', label: '默认', hint: '出厂缺省 agent（协调风格）' }]
  for (const a of waterAgents.value) {
    if (a.visibility !== 'session') continue
    if (props.workspaceFree && a.requiresWorkspace !== false) continue
    const isProject = a.origin === 'project'
    items.push({ id: a.id, label: isProject ? `${a.name} ◈项目` : a.name, hint: a.description, title: a.id })
  }
  return items
})
// 当前值解析：在册取 name；不在册但为「贡献者:name」id 取尾段；空/未知显示「默认」
const agentLabel = computed(() => {
  const t = props.agentTarget
  if (!t) return '默认'
  const known = waterAgents.value.find((a) => a.id === t)
  if (known) return known.name
  return t.includes(':') ? (t.split(':').pop() ?? t) : '默认'
})
// 选中态：在册 id 精确匹配；空/未知（含旧会话 '#water-agent' 调度目标）落到「默认」项
const agentSelectedId = computed(() =>
  agentItems.value.some((it) => it.id && it.id === props.agentTarget) ? props.agentTarget : '')

// ── 目录 pill（工作会话模式）：会话目录创建时定终身，仅只读展示 ──
function dirTail(path: string): string {
  if (!path) return ''
  // 兼容两种分隔符：Windows 反斜杠 / 正斜杠
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || path
}

const dirLabel = computed(() => props.sessionRoot ? dirTail(props.sessionRoot) : '无目录')
const dirTitle = computed(() => props.dirEditable
  ? `${props.sessionRoot || '无目录'}（草稿期可修改，发送后创建定终身）`
  : `${props.sessionRoot || '无目录'}（创建后不可修改）`)
/** 草稿目录下拉候选（title=完整路径，label=尾段项目名/无目录） */
const dirItems = computed<PillItem[]>(() =>
  (props.dirOptions ?? []).map((o) => ({ id: o.id, label: o.label, title: o.title ?? o.id })))

const queueList = computed(() => props.queueItems ?? [])
const queueLen = computed(() => (props.queueItems ? props.queueItems.length : (props.queueCount ?? 0)))
const hasQueue = computed(() => queueLen.value > 0)

function fmtK(n: number): string { return n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n) }
// 主数 = build 估算 estTokens（system+history+reserve）。曾用 usedTokens（真实实耗）
// 优先——但 bigmodel anthropic 端点 usage 缺 cache 字段，缓存掉的 system 大头
// （water 场景常 120k+）不计入，usedTokens 严重低估（实测 132k 占用只记 11k），
// 环显示 1% 而实际 13%。估算口径与后端估算门控自洽；真实实耗仅作悬停卡参考行
const usedNum = computed(() => props.budget ? props.budget.estTokens : 0)
const usedPctNum = computed(() => {
  if (!props.budget || props.budget.total <= 0) return 0
  return Math.min(100, usedNum.value / props.budget.total * 100)
})
const estPct = computed(() => Math.round(usedPctNum.value) + '%')
// 环中心数字（ZCode 形态）：取整不带 % 号（22px 内径容纳不下 "100%"；完整 x% 在悬停卡）
const pctNum = computed(() => Math.round(usedPctNum.value))
// 环形单色弧 = 中心数字严格同源同值（usedNum/total，真实实耗优先）——弧长即数字，
// 不再按 system/history/reserve 三段拼弧：三段是 build 估算拆分，与 usedTokens
// （含缓存命中的真实实耗）口径不同源，拼出的弧视觉占比与数字不一致（用户实测
// 14% 弧几乎不可见——大半是 system 紫段+30% 透明 reserve 段）。三段细分留悬停卡。
const ringStyle = computed(() => {
  if (!props.budget || props.budget.total <= 0) return {}
  const a = Math.min(100, Math.max(0, usedPctNum.value)).toFixed(2)
  return { background: `conic-gradient(var(--ring-seg) 0 ${a}%, var(--border-color) ${a}% 100%)` }
})
// 占用率分级变色（预告后端 85% 自动压缩门）：≥75% 橙、≥90% 红——弧与数字同变
const budgetLevel = computed(() =>
  usedPctNum.value >= 90 ? 'lvl-red' : usedPctNum.value >= 75 ? 'lvl-warn' : '')

function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Enter' || e.isComposing) return
  if (e.ctrlKey && props.generating) {
    e.preventDefault()
    doSteer()
    return
  }
  if (!e.shiftKey) {
    e.preventDefault()
    if (props.generating) doQueue()
    else doSend()
  }
}
function takeText(): string {
  const t = text.value.trim()
  if (t) text.value = ''
  return t
}
/** 发送失败回填（WaterChatView onSend catch）：takeText 发送即清空，失败恢复输入可重试 */
function setText(t: string) { text.value = t }
/**
 * 排队项退回输入框编辑：
 * - 输入框为空时直接填入；
 * - 输入框已有草稿时换行合并（保留原有草稿 + 放入待编辑内容），不静默覆盖丢字；
 * - 自动聚焦 textarea 并将光标定位至末尾。
 */
function restoreText(t: string) {
  if (!t) return
  text.value = text.value.trim() ? `${text.value}\n${t}` : t
  void nextTick(() => {
    const el = ta.value
    if (!el) return
    el.focus()
    el.selectionStart = el.selectionEnd = text.value.length
  })
}
defineExpose({ setText, restoreText })
function doSend() {
  const t = takeText()
  if (t) emit('send', t)
}
function doQueue() {
  const t = takeText()
  if (t) emit('queue', t)
}
function doSteer() {
  const t = takeText()
  if (!t) return
  emit('steer', t)
  steeredFlash.value = true
  setTimeout(() => (steeredFlash.value = false), 2000)
}
function insertAt() {
  const el = ta.value
  if (!el) { text.value += '@'; return }
  const s = el.selectionStart ?? text.value.length
  const epos = el.selectionEnd ?? s
  text.value = text.value.slice(0, s) + '@' + text.value.slice(epos)
  nextTick(() => { el.focus(); el.selectionStart = el.selectionEnd = s + 1 })
}
function menu(a: 'export' | 'rename' | 'delete') {
  emit('menu-action', a)
  moreOpen.value = false
}

// ⋯ 菜单：点击外部关闭（按钮自身 @click.stop，不触发此监听）
function onDocMore() { moreOpen.value = false }
onMounted(() => {
  document.addEventListener('click', onDocMore)
})
onUnmounted(() => document.removeEventListener('click', onDocMore))
</script>

<template>
  <div class="composer-wrap">
    <div v-if="hasQueue" class="queue-chips">
      <span class="queue-hint">队列：{{ queueLen }}</span>
      <div v-for="(q, i) in queueList" :key="i" class="queue-chip">
        <span class="q-n">队列 {{ i + 1 }}</span>
        <span class="q-t" :title="q">{{ q }}</span>
        <span class="q-acts">
          <button type="button" class="q-edit" title="编辑（放回输入框）" @click="emit('queue-edit', i)">✎</button>
          <button type="button" class="q-x" title="移除" @click="emit('queue-remove', i)">✕</button>
        </span>
      </div>
    </div>
    <div class="composer">
      <textarea ref="ta" v-model="text" rows="2" :placeholder="placeholder" @keydown="onKeydown" />
      <div class="c-toolbar">
        <!-- 目录 pill 双模式：草稿（懒创建）可下拉改目录；真实会话创建后只读 -->
        <PillDropdown v-if="dirEditable" pill-id="dir" :label="dirLabel" :groups="[{ items: dirItems }]"
          :selected-id="sessionRoot ?? ''" @select="id => emit('select-dir', id)" />
        <span v-else class="dir-readonly" data-pill="dir" :title="dirTitle" aria-label="会话目录（只读）">
          <span class="dir-label">{{ dirLabel }}</span>
        </span>
        <PillDropdown pill-id="posture" :label="postureLabel" :pill-class="posturePillClass"
          :groups="[{ items: POSTURES }]" :selected-id="posture" @select="id => emit('select-posture', id)" />
        <PillDropdown pill-id="agent" :label="agentLabel" :groups="[{ items: agentItems }]"
          :selected-id="agentSelectedId" @select="id => emit('select-agent', id)" />
        <PillDropdown pill-id="model" :label="model" :groups="modelPillGroups" :selected-id="model"
          @select="id => emit('select-model', id)" />
        <span v-if="statusChip" class="st-chip" :class="statusChip">{{ statusChip === 'gen' ? '生成中' : '⚠ 等待审批' }}</span>
        <button class="c-icon" title="引用文件（@ 候选为 P1）" @click="insertAt">@</button>
        <span class="c-spacer" />
        <span v-if="budget" class="budget" :class="budgetLevel">
          <span class="budget-ring-wrap">
            <span class="budget-ring" :style="ringStyle" />
            <span class="budget-pct">{{ pctNum }}</span>
          </span>
          <span class="budget-tip">
            <span v-if="budget.calibratedTokens != null" class="bt-row"><span>校准估算</span><span>{{ fmtK(budget.calibratedTokens!) }}<em class="bt-note">（实测锚+差分）</em></span></span>
            <span v-if="budget.usedTokens != null" class="bt-row"><span>上次调用实耗</span><span>{{ fmtK(budget.usedTokens) }}<em class="bt-note">（缺缓存计费则偏低）</em></span></span>
            <span v-if="budget.messageCount != null" class="bt-row"><span>消息数</span><span>{{ budget.messageCount }}</span></span>
            <span v-if="budget.compactionCount != null" class="bt-row"><span>压缩历史</span><span>{{ budget.compactionCount }} 次</span></span>
            <span class="bt-row"><span>系统提示</span><span>{{ fmtK(budget.systemUsed) }}</span></span>
            <span class="bt-row"><span>历史消息</span><span>{{ fmtK(budget.historyUsed) }}</span></span>
            <span class="bt-row"><span>输出预留</span><span>{{ fmtK(budget.outputReserve) }}</span></span>
            <span class="bt-row bt-total"><span>估算 / 上限</span>
              <span>{{ fmtK(budget.estTokens) }} / {{ fmtK(budget.total) }} ({{ estPct }})</span></span>
            <button class="bt-compact" type="button" :disabled="compacting || generating"
              :title="generating ? '生成中不可压缩（turn 结束后再试）' : '把历史消息压缩为摘要，释放上下文空间'"
              @click="emit('compact')">{{ compacting ? '压缩中…' : '⤡ 压缩上下文' }}</button>
          </span>
        </span>
        <button class="c-icon" data-tool="fork" title="分叉新会话：对话截至最近一个已完成的轮次（要从更早的轮次分叉，把鼠标移到那一轮的用量尾标上）" @click="emit('fork')">⎇</button>
        <button class="c-icon" data-tool="checkpoints" title="checkpoints" @click="emit('toggle-checkpoints')">⚑</button>
        <button class="c-icon" data-tool="tasks" title="任务时间线" @click="emit('toggle-tasks')">☑</button>
        <button class="c-icon" data-tool="review" title="审查变更" @click="emit('review')">🔍</button>
        <span class="menu-anchor">
          <button class="c-icon" data-more title="更多" @click.stop="moreOpen = !moreOpen">⋯</button>
          <span v-if="moreOpen" class="menu">
            <button data-menu="export" @click="menu('export')">📤 导出 Markdown</button>
            <button data-menu="rename" @click="menu('rename')">✏️ 重命名</button>
            <button data-menu="delete" class="danger" @click="menu('delete')">🗑 删除会话</button>
          </span>
        </span>
        <button v-if="generating" class="stop-btn" title="停止" @click="emit('stop')">■</button>
        <button v-else class="send-btn" title="发送" :disabled="!text.trim()" @click="doSend">➤</button>
      </div>
    </div>
    <div v-if="steeredFlash" class="steer-flash">已注入当前轮</div>
  </div>
</template>

<style scoped>
/* 与 WaterChatView .tl-col 同变量（layout.contentWidthMode=full 时根节点放开为 none） */
.composer-wrap { position: relative; max-width: var(--content-max-width, 840px); margin: 0 auto; padding: 0; }
.composer { background: var(--bg-medium); border: 1px solid var(--border-color); border-radius: 11px;
  padding: 10px 12px 8px; box-shadow: 0 10px 28px rgba(0, 0, 0, .42);
  transition: border-color .15s, box-shadow .15s; }
.composer:focus-within { border-color: var(--accent-blue);
  box-shadow: 0 12px 32px rgba(0, 0, 0, .5); }
.composer textarea { width: 100%; box-sizing: border-box; background: none; border: none; outline: none; resize: none;
  color: var(--text-bright); font: inherit; line-height: 1.5; max-height: 140px; display: block; }
.composer textarea::placeholder { color: var(--text-secondary); }
.queue-chips { display: flex; flex-direction: column; gap: 4px; margin-bottom: 6px; }
.queue-hint { font-size: 11px; color: var(--accent-orange); }
.queue-chip { display: flex; align-items: center; gap: 8px; background: var(--bg-dark);
  border: 1px solid var(--border-color); border-left: 2px solid var(--accent-blue);
  border-radius: 6px; padding: 5px 10px; font-size: 12px; color: var(--text-bright); }
.q-n { font-family: var(--font-mono, monospace); color: var(--accent-blue); font-size: 11px; flex: none; }
.q-t { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.q-acts { margin-left: auto; display: inline-flex; align-items: center; gap: 2px; flex: none; }
.q-edit, .q-x { color: var(--text-secondary); flex: none; padding: 1px 5px; border-radius: 3px;
  background: none; border: none; cursor: pointer; font-size: 11.5px; font-family: inherit; }
.q-edit:hover { color: var(--accent-blue); background: color-mix(in srgb, var(--accent-blue) 15%, transparent); }
.q-x:hover { color: var(--accent-red); background: color-mix(in srgb, var(--accent-red) 15%, transparent); }
/* 单行优先（pill 限宽省略；预算环固定窄宽不参与收缩）；极端窄于固定按钮组时
 * 才 wrap 兜底，保证发送/停止按钮永不溢出输入框边框 */
.c-toolbar { display: flex; align-items: center; gap: 4px 6px; margin-top: 6px; flex-wrap: wrap; }
/* 会话目录创建时定终身：保留 pill 视觉与路径悬停提示，但不渲染按钮/下拉 */
.dir-readonly { display: inline-flex; align-items: center; flex: 1 1 0; min-width: 40px; max-width: max-content;
  box-sizing: border-box; padding: 2.5px 9px; border: 1px solid var(--border-color); border-radius: 11px;
  background: var(--bg-darkest); color: var(--text-secondary); font-size: 11.5px; cursor: default; }
.dir-label { max-width: 88px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.c-spacer { flex: 1; }
.c-icon { color: var(--text-secondary); padding: 3px 7px; border-radius: 5px; font-size: 13px;
  background: none; border: none; cursor: pointer; font-family: inherit; }
.c-icon:hover { background: var(--bg-light); color: var(--text-bright); }
.st-chip { font-size: 11px; padding: 2px 8px; border-radius: 9px; display: inline-flex; align-items: center; gap: 5px; flex: none; }
.st-chip.gen { background: var(--bg-light); color: var(--accent-blue); }
.st-chip.appr { background: var(--bg-light); color: var(--accent-orange); animation: blink 1.4s ease-in-out infinite; }
@keyframes blink { 50% { opacity: .55 } }
/* 预算环（ZCode 形态）：22px 环与工具行相邻图标/pill 等高；单色弧=中心数字
 * 同源同值（见 ringStyle 注释）；数字须在 ring 元素之外（mask 会挖掉中心内
 * 所有渲染）；弧色经 --ring-seg 分级变色（弧与数字同步） */
.budget { display: flex; align-items: center; flex: none; position: relative; cursor: default;
  padding: 3px 6px; border-radius: 5px; --ring-seg: var(--accent-blue); }
.budget:hover { background: var(--bg-light); }
.budget.lvl-warn { --ring-seg: var(--accent-orange); }
.budget.lvl-red { --ring-seg: var(--accent-red); }
.budget-ring-wrap { position: relative; width: 22px; height: 22px; flex: none;
  display: inline-flex; align-items: center; justify-content: center; }
.budget-ring { position: absolute; inset: 0; border-radius: 50%;
  -webkit-mask: radial-gradient(circle, transparent 55%, #000 56%);
  mask: radial-gradient(circle, transparent 55%, #000 56%); }
.budget-pct { position: relative; font-size: 8.5px; line-height: 1; color: var(--text-secondary);
  font-variant-numeric: tabular-nums; }
/* 占用分级（预告 85% 自动压缩门）：≥75% 橙 / ≥90% 红（数字随弧同变） */
.budget.lvl-warn .budget-pct { color: var(--accent-orange); }
.budget.lvl-red .budget-pct { color: var(--accent-red); }
/* 悬停卡显示采用 hover-intent：离开 budget 后 visibility 延迟 180ms 才隐藏——
 * 穿缝隙期间卡仍可命中（visibility:hidden 才退出命中测试），指针进卡即恢复
 * .budget:hover 链。实测斜线轨迹（环→按钮）会先横向滑出 budget 38px 窄盒的
 * 侧翼（y 未达缝隙带），单纯 8px 桥接堵不住任意路径；display:none 方案则离盒
 * 瞬断（首版两缺陷：display:none + 桥接伪元素方向写反 top:-9px） */
.budget-tip { position: absolute; bottom: calc(100% + 8px); right: 0; background: var(--bg-darkest);
  border: 1px solid var(--border-color); border-radius: 7px; padding: 10px 12px; width: 180px; z-index: 60;
  box-shadow: 0 -6px 20px rgba(0, 0, 0, .45); display: flex; flex-direction: column;
  opacity: 0; visibility: hidden;
  transition: opacity .12s ease, visibility 0s linear .18s; }
.budget:hover .budget-tip { opacity: 1; visibility: visible;
  transition: opacity .12s ease, visibility 0s; }
/* 间隙桥接（正上方直线路径）：卡在 budget 上方（bottom: calc(100%+8px)），8px
 * 缝隙在卡底边下方——伪元素从卡底向下延伸覆盖 */
.budget-tip::before { content: ''; position: absolute; bottom: -9px; left: 0; right: 0; height: 9px; }
.bt-row { display: flex; justify-content: space-between; font-size: 11.5px; padding: 2px 0; color: var(--text-primary); }
.bt-row span:last-child { color: var(--text-bright); font-variant-numeric: tabular-nums; }
.bt-note { font-style: normal; font-size: 10px; color: var(--text-secondary); margin-left: 4px; }
.bt-total { border-top: 1px solid var(--border-color); margin-top: 5px; padding-top: 6px; }
.bt-compact { margin-top: 7px; padding: 4px 8px; border-radius: 5px; border: 1px solid var(--border-color);
  background: var(--bg-light); color: var(--text-primary); font-size: 11.5px; cursor: pointer; font-family: inherit; }
.bt-compact:hover:not(:disabled) { background: var(--accent-blue); border-color: var(--accent-blue); color: var(--text-white); }
.bt-compact:disabled { opacity: .5; cursor: default; }
.menu-anchor { position: relative; display: inline-flex; }
.menu { position: absolute; bottom: calc(100% + 8px); right: 0; background: var(--bg-darkest);
  border: 1px solid var(--border-color); border-radius: 7px; padding: 4px; min-width: 150px; z-index: 60;
  box-shadow: 0 -6px 20px rgba(0, 0, 0, .45); display: flex; flex-direction: column; }
.menu button { display: flex; width: 100%; padding: 6px 10px; border-radius: 5px; text-align: left;
  color: var(--text-primary); font-size: 12.5px; gap: 8px; background: none; border: none; cursor: pointer; font-family: inherit; }
.menu button:hover { background: var(--bg-light); }
.menu button.danger { color: var(--accent-red); }
.send-btn, .stop-btn { width: 28px; height: 28px; border-radius: 7px; color: var(--text-white);
  display: inline-flex; align-items: center; justify-content: center; font-size: 13px; flex: none;
  border: none; cursor: pointer; margin-left: auto; }
.send-btn { background: var(--accent-blue); }
.send-btn:disabled { opacity: .4; cursor: default; }
.stop-btn { background: var(--accent-red); }
.steer-flash { position: absolute; top: -22px; right: 12px; font-size: 11px; color: var(--accent-blue);
  background: var(--bg-dark); padding: 1px 8px; border-radius: 4px; }
</style>
