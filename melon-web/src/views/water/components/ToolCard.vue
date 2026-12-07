<script setup lang="ts">
// ── 工具卡 v2：单行折叠头（图标/名称/目标/diffstat/风险/checkpoint/状态/耗时/chevron）──
// 默认整体收起一行（与 thinking/compaction 同一交互语言），点击头部展开 write/edit
// 行级 diff 对照（edit: old/new 精确；write: after + 有 checkpointId 时挂载即拉 before）
// v2.2：参数/输出并入展开体——原 <details> 的 summary 行恒占一行（收起态两行卡），
// 移除二级折叠，展开后与摘要/diff 同级显示全文
// v2.3：失败卡错误并入头部单行（tc-err）——替代 #196 的折叠态摘要行（实时路径
// summary 只是 error/bash ✗ 等标记，曾与头部完全重复且无信息）；真实错误文本
// 由后端 is_error 时随 item 补送（result.error，与账本 content 口径一致）
// v2.4：project_create 成功卡头部「打开项目」按钮（P2 二期）——switchWorkspace
// 切到 args 推导的项目根；会话目录创建后不可变，不再隐式绑定到新项目
// v2.5：task 卡接分派跟踪（agentTask prop ← WaterChatView subagentTasksOf）：后台派发
// （background=true）卡不再「瞬间假完成」——后台执行中 → 完成/失败；子会话已知时
// 头部「子会话 ↗」跳转（emit open-session，同步/后台均可）
// v2.6：重连对账降级（agent/taskStatus）——lost「已后台派发（后端重启，任务已丢失）」/
// unknown「已后台派发（状态未知）」：◦ 图标，不冒充完成或执行中
// v2.7：outcomeUnknown 与后台任务 unknown 分离——工具结果可能已执行，显示先对账，
// 用户确认后调 agent/resolveOutcome 写 outcomeResolved；不将原结果改判成功。
// v2.8：bash 软等待 promotion 与显式 background 同卡——按实际启动结果或 bashJob 挂卡，
// 不再要求 args.background=true；普通前台快退不冒充 running。
// v2.9：待确认（needs_input，内部计划 §5.2）——子代理经 subagent_request_input 请求
// 人工确认：终态但可续跑，停表、不算完成/失败；头部「待确认」小标 + 问题单行，展开体列出
// 问题全文。信号：同步卡取结果 meta.subagent.stopReason（历史卡刷新后同样可读），后台卡取
// 分派跟踪条目状态（taskDone / 对账）。
import { computed, ref, watch } from 'vue'
import { waterApi, type WaterItem, type WaterSubagentQuestion, type WaterSubagentResultMeta, type WaterToolResult } from '../../../api/water'
import { joinProjectPath } from '@/composables/useProjectCreate'
import { switchWorkspace } from '@/composables/useWorkspaceSwitch'
import { formatElapsed, isDispatchTool, type SubagentTaskInfo } from '@/composables/waterSubagents'
import { bashJobLaunchOf, BASH_JOB_STATUS_TEXT, type BashJobInfo, type BashJobStatus } from '@/composables/waterBashJobs'
import { loadShot } from './shotCache'
import DiffLines from './DiffLines.vue'
import { computeDiffLines, diffStat } from './diffLines'
import { describeInvocation } from './invocation'
import { questionLine, questionText } from './subagentQuestion'

const props = defineProps<{
  item: WaterItem
  awaitingApproval?: boolean
  agentTask?: SubagentTaskInfo
  bashJob?: BashJobInfo
}>()
const emit = defineEmits<{ 'open-editor': [path: string]; 'open-session': [sessionId: string, title?: string] }>()

// 默认收起：头部一行已携带工具名/目标/diffstat/状态，多卡回看整洁；
// 失败态错误并入头部行内联显示（v2.3，见 errText）——不额外占行
const open = ref(false)

const tool = computed(() => props.item.content?.tool ?? '')
const args = computed(() => props.item.content?.args ?? {})
const invocation = computed(() => describeInvocation(tool.value, args.value))
const risk = computed(() => (props.item.content?.risk ?? 'b').toUpperCase())
const result = computed<WaterToolResult | undefined>(() => props.item.content?.result)
const outcomeUnknown = computed(() => result.value?.outcome === 'outcomeUnknown')
const resultSucceeded = computed(() => result.value?.isOk === true
  && result.value?.outcome !== 'outcomeUnknown' && result.value?.outcome !== 'failure')
const toolUseId = computed(() => String(
  props.item.content?.toolUseId ?? result.value?.toolUseId ?? '',
).trim())
const outcomeResolvedLocally = ref(false)
const resolvingOutcome = ref(false)
const reconcileError = ref('')
const needsReconcile = computed(() => outcomeUnknown.value && !outcomeResolvedLocally.value)
const canResolveOutcome = computed(() => Boolean(props.item.sessionId?.trim() && toolUseId.value))

// upsert 通常复用同一 itemId；若确实换到另一调用，本地确认态不得串用。
watch(() => [props.item.sessionId, toolUseId.value] as const, () => {
  outcomeResolvedLocally.value = false
  reconcileError.value = ''
})

async function markOutcomeReconciled() {
  if (!needsReconcile.value || resolvingOutcome.value) return
  const sessionId = props.item.sessionId?.trim() ?? ''
  const id = toolUseId.value
  if (!sessionId || !id) {
    reconcileError.value = '缺少 sessionId 或 toolUseId，无法标记已对账'
    return
  }
  resolvingOutcome.value = true
  reconcileError.value = ''
  const identity = `${sessionId}\0${id}`
  try {
    const response = await waterApi.resolveOutcome(sessionId, id)
    if (response?.ok === false) throw new Error('后端未确认 outcomeResolved')
    // 请求返回时若卡片已被复用为另一调用，不写旧确认态。
    if (`${props.item.sessionId?.trim() ?? ''}\0${toolUseId.value}` === identity) {
      outcomeResolvedLocally.value = true
    }
  } catch (error) {
    reconcileError.value = error instanceof Error ? error.message : String(error)
  } finally {
    resolvingOutcome.value = false
  }
}
// ⚑ 收敛（write/edit 专属）：标记与前态行级 diff 同源——bash 等盲写工具对
// checkpoint 只贡献命令轨迹，附标无功能支撑纯提示噪音，不取值即不显示
const checkpointId = computed(() =>
  tool.value === 'write' || tool.value === 'edit' ? props.item.content?.checkpointId : undefined)

// ── 派发类工具（task 首跑 / task_resume 续作）的后台派发（v2.5；M3 续作接入同一通道）：工具调用
// 立即返回（result summary「后台派发 <agent> <bg-*id>」/「后台续作 <bg-*id>」），子代理在
// 后台跑——派发成功后卡片状态改由分派跟踪驱动。无跟踪（历史卡：页面载入前派发，
// 后台终态无从得知）显示「已后台派发」，不冒充完成或执行中。重连对账降级（v2.6）：
// lost（后端重启任务表已失——子代理已死）/ unknown（无 taskId 无从对账）同口径文案，◦ 图标。
const isBackgroundTask = computed(() => isDispatchTool(tool.value) && args.value?.background === true)
// 续作标识（M3）：续作卡本身，或分派跟踪归到的续作运行
const isResume = computed(() => tool.value === 'task_resume' || props.agentTask?.resume === true)
// fork 标识（M2）：task 以 contextMode=fork 派发——子会话承接父会话已完成 turn 的历史快照。
// 取卡片参数：历史卡（快照页）同样可辨
const isFork = computed(() => tool.value === 'task' && args.value?.contextMode === 'fork')
const bgPhase = computed<'running' | 'done' | 'needs_input' | 'failed' | 'lost' | 'unknown' | 'dispatched' | null>(() => {
  if (!isBackgroundTask.value || props.item.status !== 'completed') return null
  const st = props.agentTask?.status
  if (st === 'spawning' || st === 'running') return 'running'
  if (st === 'done' || st === 'needs_input' || st === 'failed' || st === 'lost' || st === 'unknown') return st
  return 'dispatched'
})
const bgTitle = computed(() =>
  props.agentTask?.taskId ? `后台任务 ${props.agentTask.taskId}` : '后台派发（background=true）')
// 子会话入口：分派跟踪给出 > 续作卡的参数 args.sessionId（卡一出现即可跳转，不必等事件）
// > 结果的结构化 meta（M4：同步 task 卡完成后才有；历史卡刷新后同样可读——快照页不登记
// 分派跟踪，历史卡的入口只能来自这里）
const subSessionId = computed(() => {
  const tracked = props.agentTask?.subSessionId
  if (tracked) return tracked
  const arg = tool.value === 'task_resume' ? args.value?.sessionId : undefined
  if (typeof arg === 'string' && arg.trim()) return arg.trim()
  const metaSid = subagentMeta.value?.subSessionId
  return typeof metaSid === 'string' && metaSid.trim() ? metaSid.trim() : ''
})
// 派发类工具结果的结构化 meta（result.meta.subagent，M4 展示通道）：子会话 id / 终止原因 /
// 上下文模式 / fork 快照边界。只认对象；旧 timeline 无此字段——不显示该块
const subagentMeta = computed<WaterSubagentResultMeta | undefined>(() => {
  if (!isDispatchTool(tool.value)) return undefined
  const m = result.value?.meta?.subagent
  return m && typeof m === 'object' ? m : undefined
})
const subagentContextLabel = computed(() => {
  const mode = subagentMeta.value?.contextMode
  if (mode !== 'fork') return mode || 'isolated'
  const edge = subagentMeta.value?.sourceTurnId
  return edge ? `fork（承接至 ${edge}）` : 'fork（无历史被复制）'
})
function openSubSession() {
  if (subSessionId.value) emit('open-session', subSessionId.value, props.agentTask?.title)
}
// ── 待确认（needs_input）：子代理请求人工确认——「终态但可续跑」。同步卡取结果 meta（历史卡
// 刷新后同样可读）；后台卡取分派跟踪条目状态。问题结构：跟踪条目 > 结果 meta（二者同形）──
const needsInput = computed(() => isDispatchTool(tool.value)
  && (subagentMeta.value?.stopReason === 'needs_input' || props.agentTask?.status === 'needs_input'))
const question = computed<WaterSubagentQuestion | undefined>(() =>
  props.agentTask?.question ?? subagentMeta.value?.question ?? undefined)

// ── bash 后台化：显式 background 与 foregroundWaitSecs 软等待 promotion 都只认实际启动
// ToolResult；独立 bashJobDone 决定 succeeded/failed/timeout/stopped/lost。props.bashJob
// 是已完成 callId 关联的权威投影，可在重连/持久 trace 恢复后直接挂卡，不再受 args 限制。
// outcomeUnknown 优先级见 stateText/icon，人工对账流程不被后台终态覆盖。
const bashLaunch = computed(() => bashJobLaunchOf(props.item.content))
const isBackgroundBash = computed(() => tool.value === 'bash' && Boolean(
  props.bashJob || (props.item.status === 'completed' && bashLaunch.value),
))
const bashPhase = computed<BashJobStatus | null>(() => {
  if (tool.value !== 'bash') return null
  if (props.bashJob) return props.bashJob.status
  if (props.item.status !== 'completed' || !bashLaunch.value) return null
  // 组件独立使用/旧视图无 projection 时也只从成功启动结果推导 running，绝不冒充成功。
  return 'running'
})
const bashTitle = computed(() => {
  const jobId = props.bashJob?.jobId ?? bashLaunch.value?.jobId
  return jobId ? `后台 bash ${jobId}` : '后台 bash（等待完成事件）'
})

const stateText = computed(() => {
  if (props.awaitingApproval) return '等待审批'
  if (outcomeUnknown.value) return outcomeResolvedLocally.value ? '已对账' : '结果未知 · 先对账'
  if (bashPhase.value) return BASH_JOB_STATUS_TEXT[bashPhase.value]
  switch (bgPhase.value) {
    case 'running': return '后台执行中'
    case 'done': return '完成'
    case 'needs_input': return '待确认'
    case 'failed': return '失败'
    case 'lost': return '已后台派发（后端重启，任务已丢失）'
    case 'unknown': return '已后台派发（状态未知）'
    case 'dispatched': return '已后台派发'
  }
  // 同步派发卡以「待主代理确认」收尾（工具结果本身成功——不是完成也不是失败）
  if (needsInput.value && props.item.status === 'completed') return '待主代理确认'
  switch (props.item.status) {
    case 'streaming': return '执行中'
    case 'completed': return '完成'
    case 'failed': return '失败'
    case 'cancelled': return '已取消'
    default: return props.item.status
  }
})
const argsText = computed(() => JSON.stringify(args.value, null, 2))
const resultText = computed(() => {
  if (!result.value) return ''
  // 失败时优先真实错误文本（后端 is_error 时随 item 补送；旧后端/历史回退 summary）
  const base = !result.value.isOk && result.value.error ? result.value.error : result.value.summary ?? ''
  const truncated = result.value.truncated ? '（截断）' : ''
  if (!outcomeUnknown.value) return base + truncated
  const warning = outcomeResolvedLocally.value
    ? '[已对账；原始工具结果仍保持未知]'
    : '[结果未知：可能已执行；先只读对账；禁止等价写重试]'
  return `${warning}\n${base}${truncated}`
})
const icon = computed(() => {
  if (outcomeUnknown.value) return '◦'
  if (props.item.status === 'failed' || bgPhase.value === 'failed'
    || bashPhase.value === 'failed' || bashPhase.value === 'timeout') return '✗'
  if (props.awaitingApproval) return '⏸'
  if (bashPhase.value === 'running' || bgPhase.value === 'running') return '⏳'
  if (bashPhase.value === 'lost' || bgPhase.value === 'lost' || bgPhase.value === 'unknown') return '◦'
  if (bashPhase.value === 'stopped') return '■'
  if (needsInput.value && props.item.status === 'completed') return '?'
  if (props.item.status === 'completed') return '✔'
  return '⏳'
})
const filePath = computed(() => args.value?.path ?? null)
// bash 等无 path 工具：头部命令摘要 chip（prototype .t-cmd）
const cmdSummary = computed(() => (!filePath.value ? (args.value?.command ?? null) : null))
// 后台任务终态：耗时 = 派发 → 终态（客户端时钟）；其余沿用 item.durationMs
const durationText = computed(() => {
  const t = props.agentTask
  if ((bgPhase.value === 'done' || bgPhase.value === 'needs_input' || bgPhase.value === 'failed') && t?.doneAt != null) {
    return formatElapsed(t.doneAt - t.startedAt)
  }
  const bash = props.bashJob
  if (bashPhase.value && bashPhase.value !== 'running' && bash?.doneAt != null) {
    return formatElapsed(bash.doneAt - bash.startedAt)
  }
  return props.item.durationMs ? (props.item.durationMs / 1000).toFixed(1) + 's' : ''
})

// ── project_create 特判（P2 二期，设计 §6/决策 #22）：成功后头部「打开项目」按钮 ──
// provider 契约的 result 只含 content/summary/isOk——结构化 rootPath 不入 toolCall
// item，由 args 推导（joinProjectPath 与后端 join_root_path 逐条一致）。
// 只在结果就绪后显示：进行中（streaming）/失败/取消均不渲染。
const isProjectCreate = computed(() => tool.value === 'project_create')
const projectRoot = computed(() => {
  if (!isProjectCreate.value) return null
  return joinProjectPath(String(args.value?.parentDir ?? ''), String(args.value?.name ?? ''))
})
const canOpenProject = computed(() =>
  isProjectCreate.value && resultSucceeded.value && props.item.status === 'completed')
const openingProject = ref(false)

async function openProject() {
  if (!canOpenProject.value || !projectRoot.value || openingProject.value) return
  openingProject.value = true // 在途防重复点击（点击后短暂禁用，不引入更多状态）
  try {
    // 只切换工作区；会话目录创建时定终身，不得隐式 configure rootPath
    await switchWorkspace(projectRoot.value)
  } catch (e) {
    // switchWorkspace RPC 失败向上抛（此时前端状态未动）——卡片无处展示，记 console
    console.warn('[ToolCard] 打开项目失败:', e)
  } finally {
    openingProject.value = false
  }
}

// ── write/edit 内嵌 diff 对照 ──
const isWriteEdit = computed(() => ['write', 'edit'].includes(tool.value))
const writeBefore = ref('')
const writeBeforeNote = ref('（新文件或全量覆盖）')
const writeBeforeLoaded = ref(false)

async function loadWriteBefore() {
  if (writeBeforeLoaded.value) return
  writeBeforeLoaded.value = true
  const cp = checkpointId.value
  const path = filePath.value
  if (!cp || !path) return
  try {
    const r = await waterApi.checkpointFileContent(props.item.sessionId, cp, path)
    writeBefore.value = r.content ?? ''
    writeBeforeNote.value = ''
  } catch {
    // 拉取失败静默回退标注（checkpoint 中无此文件等）
    writeBeforeNote.value = '（checkpoint 中无旧版本或拉取失败）'
  }
}

// write 完成态：watch status/content 补拉 checkpoint 前态——useWater 的 upsertItem 会替换
// item 对象而组件实例复用（:key 不变），onMounted 不重跑；watch immediate 覆盖挂载即完成态
watch(
  () => [props.item.status, props.item.content] as const,
  () => {
    if (props.item.status === 'completed' && tool.value === 'write' && resultSucceeded.value) {
      loadWriteBefore()
    }
  },
  { immediate: true },
)

const diffView = computed(() => {
  if (!isWriteEdit.value || !resultSucceeded.value) return null
  if (tool.value === 'write') {
    return { before: writeBefore.value || writeBeforeNote.value, after: args.value.content ?? '' }
  }
  // edit：old_string → new_string 精确对照
  return { before: args.value.old_string ?? '', after: args.value.new_string ?? '' }
})

const diffRows = computed(() => (isWriteEdit.value && resultSucceeded.value ? true : null))
// 占位 note（无 checkpointId / 拉取失败）不参与 diffstat：write 需拿到真实前态才统计
const hasRealBefore = computed(() => {
  if (!diffView.value) return false
  if (tool.value === 'edit') return true
  return writeBeforeLoaded.value && writeBeforeNote.value === ''
})
const stat = computed(() =>
  hasRealBefore.value && diffView.value
    ? diffStat(computeDiffLines(diffView.value.before, diffView.value.after))
    : null,
)

// 失败卡头部行内联错误（v2.3）：error 字段优先，旧后端/历史路径回退 summary
// （历史路径 summary 即账本 content 前 200 字，同为真实错误）；压平空白保单行，
// 完整文本在展开体 tc-result。后台任务失败（v2.5）：展示子代理 stopReason/outcome
const errText = computed(() => {
  if (outcomeUnknown.value) return ''
  if (bashPhase.value === 'failed' || bashPhase.value === 'timeout' || bashPhase.value === 'lost') {
    const bash = props.bashJob
    const exit = bash?.exitCode == null ? '' : ` · exitCode=${bash.exitCode}`
    const next = bash?.next == null ? '' : ` · next=${bash.next}`
    return `后台 bash ${BASH_JOB_STATUS_TEXT[bashPhase.value]}${exit}${next}`
  }
  if (bgPhase.value === 'failed') {
    const t = props.agentTask
    const why = t?.stopReason === 'user_cancel' ? '已随主任务取消'
      : t?.stopReason ? `stopReason=${t.stopReason}`
        : `outcome=${t?.outcome ?? 'failed'}`
    return `后台子代理失败 · ${why}`
  }
  if (props.item.status !== 'failed') return ''
  const raw = String(result.value?.error || result.value?.summary || '').trim()
  return raw.replace(/\s+/g, ' ')
})

function openEditor() {
  if (filePath.value) emit('open-editor', filePath.value)
}

// ── 结果附图（computer_*/任意带图工具）：readShot 拉图 + 模块级缓存（shotCache.ts，多卡共享）──
// 收起态即显示小图（屏幕操作反馈直接可见），点击切换大图；TTL 过期/读取失败降级为 chip
interface ShotRef { path: string; mediaType: string; width: number; height: number }
const shots = computed<ShotRef[]>(() => result.value?.images ?? [])
const shotSrcs = ref<Record<string, string | null | undefined>>({})
const shotBig = ref(new Set<string>())
watch(
  shots,
  list => {
    for (const sh of list) {
      if (shotSrcs.value[sh.path] !== undefined) continue
      loadShot(sh.path).then(src => { shotSrcs.value = { ...shotSrcs.value, [sh.path]: src } })
    }
  },
  { immediate: true },
)
function toggleShot(path: string) {
  const next = new Set(shotBig.value)
  next.has(path) ? next.delete(path) : next.add(path)
  shotBig.value = next
}
</script>

<template>
  <div class="tool-card" :class="[{ failed: !outcomeUnknown && (item.status === 'failed' || bgPhase === 'failed' || bashPhase === 'failed' || bashPhase === 'timeout'), awaiting: awaitingApproval, 'bg-running': bgPhase === 'running' || bashPhase === 'running', 'outcome-unknown': needsReconcile, 'outcome-resolved': outcomeUnknown && outcomeResolvedLocally }, `kind-${invocation.kind}`]">
    <div class="tc-head-row">
      <button class="tc-head" type="button" @click="open = !open">
        <span class="tc-icon">{{ icon }}</span>
        <span class="tc-kind" :class="`kind-${invocation.kind}`">
          <span aria-hidden="true">{{ invocation.icon }}</span>{{ invocation.label }}
        </span>
        <span class="tc-name">{{ invocation.name }}</span>
        <span v-if="isBackgroundTask" class="tc-bg" :title="bgTitle">后台</span>
        <span v-if="isResume" class="tc-bg tc-resume" title="续作：在同一子会话里追加新任务">续作</span>
        <span v-if="isFork" class="tc-bg tc-fork" title="fork：子会话承接父会话已完成 turn 的历史快照">fork</span>
        <!-- 待确认（needs_input）：子代理请求人工确认——终态但可续跑；小标常显，问题单行随附 -->
        <span v-if="needsInput" class="tc-bg tc-needs-input" data-test="tc-needs-input"
              title="子代理请求人工确认：主代理转达用户，决定后用 task_resume 续作（展开查看问题）">待确认</span>
        <span v-if="isBackgroundBash" class="tc-bg" :title="bashTitle">后台</span>
        <span v-if="invocation.summary" class="tc-target tc-invocation-target">{{ invocation.summary }}</span>
        <span v-if="filePath" class="tc-target">{{ filePath }}</span>
        <span v-if="cmdSummary" class="tc-target tc-cmd">{{ cmdSummary }}</span>
        <span v-if="needsInput && questionLine(question)" class="tc-question" data-test="tc-question" :title="questionText(question)">❓ {{ questionLine(question) }}</span>
        <span v-if="stat" class="tc-diffstat"><i class="plus">+{{ stat.add }}</i><i v-if="stat.del" class="minus">−{{ stat.del }}</i></span>
        <span class="tc-risk" :class="`risk-${item.content?.risk ?? 'b'}`">{{ risk }}</span>
        <span v-if="checkpointId" class="tc-checkpoint" :title="`关联 ${checkpointId}`">⚑ checkpoint</span>
        <span class="tc-state" :class="[bgPhase ? `bg-${bgPhase}` : '', bashPhase ? `bash-${bashPhase}` : '', outcomeUnknown ? 'tool-outcome-unknown' : '']">{{ stateText }}</span>
        <span v-if="errText" class="tc-err" :title="errText">{{ errText }}</span>
        <span v-if="durationText" class="tc-dur">{{ durationText }}</span>
        <span class="tc-chev" :class="{ open }">▸</span>
      </button>
      <button v-if="filePath" class="tc-open-editor" type="button" title="在编辑器打开" @click="openEditor">↗</button>
      <!-- 派发类工具卡（task / task_resume）：子会话已知（分派跟踪关联 / 续作卡参数）→ 打开子代理会话 tab -->
      <button v-if="subSessionId" class="tc-open-editor tc-open-sub" type="button"
              title="打开子代理会话" @click="openSubSession">子会话 ↗</button>
      <!-- project_create 成功卡：切工作区到新项目根（rootPath 由 args 推导，见 openProject 注释） -->
      <button v-if="canOpenProject" class="tc-open-editor tc-open-project" type="button"
              :disabled="openingProject" title="切换工作区到新项目根目录" @click="openProject">打开项目</button>
      <button v-if="needsReconcile" class="tc-open-editor tc-reconcile" type="button"
              :disabled="resolvingOutcome"
              :title="canResolveOutcome ? '确认已只读核对实际效果，并写入 outcomeResolved' : '缺少 sessionId 或 toolUseId'"
              @click="markOutcomeReconciled">{{ resolvingOutcome ? '对账中…' : '标记已对账' }}</button>
      <span v-if="reconcileError" class="tc-reconcile-error" :title="reconcileError">{{ reconcileError }}</span>
    </div>
    <div v-if="shots.length" class="tc-shots">
      <template v-for="s in shots" :key="s.path">
        <img v-if="shotSrcs[s.path]" :src="shotSrcs[s.path]!" class="tc-shot"
             :class="{ big: shotBig.has(s.path) }" :alt="`结果截图 ${s.width}x${s.height}`"
             :title="`${s.width}x${s.height}（点击缩放）`" @click="toggleShot(s.path)" />
        <span v-else-if="shotSrcs[s.path] === null" class="tc-shot-miss">截图不可用（已过期）</span>
      </template>
    </div>
    <!-- 失败错误已并入头部行（tc-err），无独立摘要行——折叠卡恒单行 -->
    <div v-if="diffRows" v-show="open" class="tc-diff-area">
      <DiffLines :before="diffView!.before" :after="diffView!.after" :file-path="filePath!"
        :new-file="tool === 'write' && !writeBefore" @open-editor="p => emit('open-editor', p)" />
    </div>
    <!-- 参数/输出并入展开体（v2.2：原 <details> 的 summary 行恒占一行，收起态破坏
         单行卡片；现收起=仅头部一行，展开后与摘要/diff 同级展示全文） -->
    <div v-if="open" class="tc-extra">
      <!-- 待确认问题全文（needs_input）：种类/背景/选项（推荐标注）——2a 为文本降级闭环，
           主代理以自然语言向用户转述，决定经 task_resume 送回；此处只展示不作答 -->
      <div v-if="needsInput && question" class="tc-question-block" data-test="tc-question-block">
        <pre class="tc-question-text">{{ questionText(question) }}</pre>
        <span class="tc-question-hint">主代理会把这个问题转达给你；你确认后由主代理用 task_resume 把决定送回该子会话继续</span>
      </div>
      <!-- 派发类工具的结构化结果（M4）：子会话 / 终止原因 / 上下文模式 / fork 快照边界——
           随时间线结果持久，历史卡刷新后同样可见 -->
      <div v-if="subagentMeta" class="tc-subagent" data-test="tc-subagent-meta">
        <span>子会话 <code>{{ subagentMeta.subSessionId }}</code></span>
        <span v-if="subagentMeta.stopReason">终止原因 <code>{{ subagentMeta.stopReason }}</code></span>
        <span>上下文 <code>{{ subagentContextLabel }}</code></span>
      </div>
      <div class="tc-extra-title">参数 / 输出</div>
      <pre class="tc-args">{{ argsText }}</pre>
      <pre v-if="result" class="tc-result" :class="{ error: !result.isOk && !outcomeUnknown }">{{ resultText }}</pre>
    </div>
  </div>
</template>

<style scoped>
.tool-card { border: 1px solid var(--border-color); border-radius: 6px; margin: 4px 0; font-size: 12px; background: var(--bg-medium); color: var(--text-primary); overflow: hidden; }
.tool-card.failed { border-color: var(--accent-red); }
.tool-card.awaiting { border-color: var(--accent-orange); }
.tc-head-row { display: flex; align-items: stretch; }
.tc-head { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; padding: 6px 10px; text-align: left; background: none; border: none; color: inherit; font: inherit; cursor: pointer; }
.tc-head:hover { background: var(--bg-dark); }
.tc-name { font-weight: 600; flex: none; }
.tc-kind { display: inline-flex; align-items: center; gap: 3px; flex: none; padding: 1px 5px; border-radius: 4px; font-size: 10px; font-weight: 600; }
.tc-kind.kind-tool { color: var(--accent-blue); background: color-mix(in srgb, var(--accent-blue) 14%, transparent); }
.tc-kind.kind-skill { color: var(--accent-purple); background: color-mix(in srgb, var(--accent-purple) 14%, transparent); }
.tc-kind.kind-agent { color: var(--accent-orange); background: color-mix(in srgb, var(--accent-orange) 14%, transparent); }
.tc-invocation-target { max-width: 320px; }
@media (max-width: 640px) {
  .tc-invocation-target { max-width: 180px; }
}
.tc-target { font-family: var(--font-mono, monospace); font-size: 11.5px; color: var(--accent-blue); background: var(--bg-dark); padding: 1px 7px; border-radius: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 260px; }
.tc-cmd { color: var(--text-secondary); background: var(--bg-dark); }
.tc-diffstat { font-family: var(--font-mono, monospace); font-size: 11px; display: inline-flex; gap: 6px; flex: none; }
.tc-diffstat .plus { color: var(--accent-green); font-style: normal; }
.tc-diffstat .minus { color: var(--accent-red); font-style: normal; }
.tc-risk { font-size: 10px; padding: 0 4px; border-radius: 3px; background: var(--bg-light); color: var(--text-secondary); flex: none; }
.risk-a { background: color-mix(in srgb, var(--accent-green) 18%, transparent); color: var(--accent-green); }
.risk-b { background: color-mix(in srgb, var(--accent-orange) 18%, transparent); color: var(--accent-orange); }
.risk-c { background: #5a1d1d; color: var(--accent-red); }
.tc-checkpoint { color: var(--accent-blue); cursor: default; flex: none; }
.tc-state { color: var(--text-secondary); flex: none; }
/* 后台派发（v2.5）：「后台」小标 + 状态着色（执行中橙 / 完成绿 / 失败红） */
.tc-bg { flex: none; font-size: 10px; padding: 0 5px; border-radius: 3px; color: var(--accent-orange);
  border: 1px solid color-mix(in srgb, var(--accent-orange) 45%, transparent); }
.tc-state.bg-running { color: var(--accent-orange); }
.tc-state.bg-done { color: var(--accent-green); }
.tc-state.bg-failed { color: var(--accent-red); }
/* 对账降级（v2.6）：失联警示黄 / 未知灰 */
.tc-state.bg-lost { color: var(--accent-yellow, #d7ba7d); }
.tc-state.bg-unknown { color: var(--text-secondary); }
/* 待确认（needs_input）：提问蓝——不算执行中、不冒充完成/失败 */
.tc-needs-input { color: var(--accent-blue); border-color: color-mix(in srgb, var(--accent-blue) 45%, transparent); }
.tc-state.bg-needs_input { color: var(--accent-blue); }
.tc-question { flex: 1; min-width: 0; color: var(--accent-blue); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tc-state.bash-running { color: var(--accent-orange); }
.tc-state.bash-succeeded { color: var(--accent-green); }
.tc-state.bash-failed, .tc-state.bash-timeout { color: var(--accent-red); }
.tc-state.bash-stopped { color: var(--text-secondary); }
.tc-state.bash-lost { color: var(--accent-yellow, #d7ba7d); }
.tool-card.bg-running { border-color: color-mix(in srgb, var(--accent-orange) 55%, var(--border-color)); }
.tool-card.outcome-unknown { border-color: var(--accent-orange); }
.tool-card.outcome-resolved { border-color: var(--accent-blue); }
.tc-state.tool-outcome-unknown { color: var(--accent-orange); }
.tc-reconcile { padding: 0 10px; font-size: 11.5px; white-space: nowrap; color: var(--accent-orange); }
.tc-reconcile:disabled { opacity: .55; cursor: default; }
.tc-reconcile-error { align-self: center; max-width: 180px; padding: 0 8px; color: var(--accent-red); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* 失败错误内联（v2.3）：占据头部剩余空间，超长省略（title 悬浮看全文） */
.tc-err { flex: 1; min-width: 0; color: var(--accent-red); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tc-dur { margin-left: auto; font-family: var(--font-mono, monospace); font-size: 11px; color: var(--text-secondary); flex: none; }
.tc-chev { color: var(--text-secondary); font-size: 11px; flex: none; transition: transform .15s; }
.tc-chev.open { transform: rotate(90deg); }
.tc-open-editor { flex: none; padding: 0 8px; background: none; border: none; border-left: 1px solid var(--border-color); color: var(--text-secondary); cursor: pointer; font-size: 12px; }
.tc-open-editor:hover { background: var(--bg-dark); color: var(--accent-blue); }
/* 「打开项目」复用编辑器小按钮底样式，仅调文本内边距与禁用态（在途防重复点击） */
.tc-open-project { padding: 0 10px; font-size: 11.5px; white-space: nowrap; }
.tc-open-project:disabled { opacity: .5; cursor: default; }
/* 「子会话 ↗」同款小按钮（子代理会话跳转） */
.tc-open-sub { padding: 0 10px; font-size: 11.5px; white-space: nowrap; }
.tc-open-sub:hover { color: var(--accent-orange); }
.tc-shots { display: flex; gap: 6px; padding: 4px 10px 6px; overflow-x: auto; }
.tc-shot { height: 96px; border-radius: 4px; border: 1px solid var(--border-color); cursor: zoom-in; flex: none; }
.tc-shot.big { height: auto; max-height: 420px; max-width: 100%; cursor: zoom-out; }
.tc-shot-miss { align-self: center; font-size: 11px; color: var(--text-secondary); background: var(--bg-dark); padding: 3px 8px; border-radius: 4px; flex: none; }
.tc-diff-area { /* 无 padding：DiffLines 自带头与行色 */ }
.tc-extra { border-top: 1px solid var(--border-color); padding: 4px 10px 6px; color: var(--text-secondary); }
.tc-extra-title { font-size: 11px; user-select: none; margin-bottom: 3px; }
.tc-subagent { display: flex; flex-wrap: wrap; gap: 2px 14px; padding: 2px 0 5px; font-size: 11px; color: var(--text-secondary); }
.tc-subagent code { font-family: var(--font-mono, ui-monospace, monospace); color: var(--text-primary); word-break: break-all; }
/* 待确认问题块（展开体首段）：全文 + 续作指引 */
.tc-question-block { padding: 2px 0 6px; }
.tc-question-text { font-family: inherit; color: var(--text-primary); }
.tc-question-hint { display: block; padding-top: 3px; font-size: 11px; color: var(--text-secondary); }
.tc-extra pre { background: var(--bg-dark); padding: 6px; border-radius: 4px; overflow-x: auto; max-height: 200px; white-space: pre-wrap; word-break: break-all; }
.tc-result.error { color: var(--accent-red); }
</style>
