<script setup lang="ts">
// ── Water 会话主视图 v2（无标题栏）：时间线 + 悬浮审批条 + Composer 统一工具行 ──
// 标题归 IDE tab；模型/姿态/checkpoint/审查/导出等全部收入 Composer 工具行与 ⋯ 菜单。
//
// waterSessionId 来源：MainView 为每个 viewId 渲染单一组件实例，经 :data prop 传当前活跃
// tab 的 params（同 AiAssistantView 的 claudeSessionId 模式）；缺省回退 activeSessionId。

import { computed, ref, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useWater } from '../../composables/useWater'
import { pushNotification } from '../../composables/useNotifications'
import { useWaterLlm } from '../../composables/useWaterLlm'
import { emitViewAction } from '../../composables/useEventBus'
import { resolveIntent } from '../../composables/useIntentRouting'
import { isAbsolutePath, joinPath, normalizeSeparators } from '../../utils/trace-parser'
import { buildToolPathIndex, resolveLinkTarget } from './components/pathLinkify'
import { confirmDialog, promptDialog } from '../../composables/useConfirmDialog'
import { waterApi, type Posture, type ApprovalDecision, type ApprovalRequest, type CheckpointInfo, type TimelineSearchHit, type WaterItem } from '../../api/water'
import { useLayout } from '../../composables/useLayout'
import { registerViewContextBindings, unregisterViewContextBindings } from '../../composables/useViewContextRegistry'
import type { SubagentTaskInfo } from '../../composables/waterSubagents'
import type { BashJobInfo } from '../../composables/waterBashJobs'
import TimelineItem from './components/TimelineItem.vue'
import Composer from './components/Composer.vue'
import ApprovalFloat from './components/ApprovalFloat.vue'
import TodoBar from './components/TodoBar.vue'
import NavDots, { type NavPromptItem } from './components/NavDots.vue'
import ChatSearchBar from './components/ChatSearchBar.vue'
import { applyTimelineHighlights, clearTimelineHighlights } from './components/chatSearch'
import TaskTimeline from './components/TaskTimeline.vue'
import { taskSnapshotsOf } from './components/taskTimeline'
import { itemsToMarkdown } from './components/exportMarkdown'

const props = defineProps<{ data?: { waterSessionId?: string } }>()
const water = useWater()
// 阅读内容宽度模式：full 时根加 .wc-full（时间线避让 NavDots）；宽度本身由根节点
// --content-max-width 变量驱动（useLayout applyLayout 写入），见样式处 var() 消费
const { contentWidthMode } = useLayout()
water.ensureSubscribed()

const sessionId = computed(() => props.data?.waterSessionId ?? water.activeSessionId.value)
// meta 查找表（sessionMetaOf）：列表行优先，被 scope/工作区过滤挤出后落 meta 缓存
//（项目/全部切换不再联动本页 pill）；草稿 id → 草稿伪 meta（目录/姿态/模型/agent 可改）
const session = computed(() => water.sessionMetaOf(sessionId.value))
/** 草稿会话（懒创建未落实）：无后端会话——发送走 materialize，RPC 类操作全守卫 */
const isDraft = computed(() => sessionId.value === water.DRAFT_ID)
// itemsOf 内访问模块级 eventsBySession.value——computed 经 ref.value 路径建立依赖，响应式成立
const items = computed(() => water.itemsOf(sessionId.value))
/** 全量用户提问索引（来自 session/getTimelinePrompts，覆盖未加载的早期历史） */
const prompts = computed(() => (typeof water.promptsOf === 'function' ? water.promptsOf(sessionId.value) : []))
const generating = computed(() => water.generatingOf(sessionId.value))
// 会话级错误（含旧后端无 session/getTimeline 的显式升级提示）
const sessionError = computed(() => water.errorBySession.value[sessionId.value] || '')
// 更早历史可达性（权威时间线 beforeEventSeq 向前翻页）
const canLoadOlder = computed(() => water.hasMoreOlderOf(sessionId.value))
const loadingOlder = computed(() => water.loadingOlderOf(sessionId.value))
// AI 任务清单（todo_write 推送镜像）：本 turn 打戳恒显示；未完成清单跨轮保留
// （用户回复续做时清单仍在，新推送打新戳原地更新）；全部完成随新 turn 退场，
// 本轮未按清单续做或手动关闭则作废——判据收敛在 useWater.todosVisibleOf
const todos = computed(() =>
  water.todosVisibleOf(sessionId.value) ? water.todosOf(sessionId.value) : [])
// 分派子代理全量派生（task/task_resume 派发 + subagentSpawned/Resumed/Done/taskDone；后台派发类
// 卡实时状态消费——不受看板退场影响，卡在时间线里就该有状态）
const agentTasks = computed(() => water.subagentTasksOf(sessionId.value))
// TodoBar 看板段（输入框上方=「最新 turn 的现在」）：执行中条目压倒退场（后台任务可
// 活过 turn）；全终态时随其派发纪元退场（新对话后不再挂着旧任务）
const boardAgents = computed(() => {
  const list = agentTasks.value
  if (list.some((a) => a.status === 'spawning' || a.status === 'running')) return list
  return water.agentTurnOf(sessionId.value) === water.turnSeqOf(sessionId.value) ? list : []
})
const agentTaskBySeq = computed(() => {
  const m = new Map<number, SubagentTaskInfo>()
  for (const t of agentTasks.value) if (t.seq != null) m.set(t.seq, t)
  return m
})
// 后台 bash 与子代理 task 是两套独立事实源；按时间线 eventSeq 精确挂卡。
const bashJobBySeq = computed(() => {
  const m = new Map<number, BashJobInfo>()
  for (const job of water.bashJobsOf(sessionId.value)) {
    if (job.seq != null) m.set(job.seq, job)
  }
  return m
})
const pendingOfSession = computed(() =>
  water.pendingApprovals.value.filter((a) => a.sessionId === sessionId.value))

// ── 预算条（context/status → Composer budget prop，非关键路径失败静默）──
// usedTokens=最近一次真实调用上下文实耗（含缓存；后端旧版/null 回落 estTokens 估算）
const budget = ref<{ estTokens: number; calibratedTokens: number | null; usedTokens: number | null; total: number; systemUsed: number; historyUsed: number; outputReserve: number; messageCount: number; compactionCount: number } | null>(null)
async function refreshContextStatus() {
  if (!sessionId.value || isDraft.value) return
  try {
    const r = await waterApi.contextStatus(sessionId.value)
    const b = r.budget ?? {}
    budget.value = {
      estTokens: b.estTokens ?? 0,
      calibratedTokens: b.calibratedTokens ?? null,
      usedTokens: typeof b.usedTokens === 'number' ? b.usedTokens : null,
      total: b.total ?? 200000,
      systemUsed: b.system?.used ?? 0,
      historyUsed: b.history?.used ?? 0,
      outputReserve: b.outputReserve ?? 0,
      messageCount: r.messageCount ?? 0,
      compactionCount: r.compactions?.length ?? 0,
    }
  } catch { /* 非关键路径 */ }
}

// 分母优先取模型登记 contextWindow（modelLimits 配置值，响应式）：打开会话即正确，
// 不依赖 #water-context 窗口缓存（纯内存，重启后该会话未跑 turn 时 status 回落
// 200k 骨架）；模型列表异步到齐/切模型时 computed 自动纠正。未配置回落后端值
// （build 后的 modelWindow 或骨架 200k）
const { modelOptions: availableModels, contextWindowOf } = useWaterLlm()
const budgetForComposer = computed(() => {
  if (!budget.value) return null
  const cw = contextWindowOf(session.value?.model)
  return cw ? { ...budget.value, total: cw } : budget.value
})

// ── 手动压缩（Composer 悬停卡按钮）：句柄式受理，结果经时间线 compaction/error 卡回来 ──
// pending 解除三径：压缩卡/错误卡任一新增（seq 变化），或 90s 兜底超时（链路丢失防按钮永转）
const compacting = ref(false)
let compactTimer: number | undefined
async function onCompact() {
  if (!sessionId.value || isDraft.value || compacting.value || generating.value) return
  compacting.value = true
  window.clearTimeout(compactTimer)
  compactTimer = window.setTimeout(() => { compacting.value = false }, 90_000)
  try {
    await waterApi.sessionCompact(sessionId.value)
  } catch (e) {
    compacting.value = false
    window.clearTimeout(compactTimer)
    console.warn('[water] 手动压缩受理失败', e)
  }
}
// 压缩结果到达（compaction=成功 / error=失败，任一新增）→ 刷新预算 + 解除按钮态
watch(() => {
  let last = -1
  for (const it of items.value) {
    if ((it.type === 'compaction' || it.type === 'error') && it.seq > last) last = it.seq
  }
  return last
}, () => {
  if (compacting.value) {
    compacting.value = false
    window.clearTimeout(compactTimer)
  }
  refreshContextStatus()
})

// ── 提问导航停靠侧（默认左侧避开右侧滚动条，可在目录内一键切换并持久化）──
const NAV_SIDE_KEY = 'water:navDockSide'
const navSide = ref<'left' | 'right'>(localStorage.getItem(NAV_SIDE_KEY) === 'right' ? 'right' : 'left')
const navJumpingSeq = ref<number | null>(null)
function toggleNavSide() {
  navSide.value = navSide.value === 'left' ? 'right' : 'left'
  localStorage.setItem(NAV_SIDE_KEY, navSide.value)
}

function findTimelineItemEl(itemId: string): HTMLElement | null {
  return timelineEl.value?.querySelector(`[data-item-id="${itemId}"]`) as HTMLElement | null
}

function scrollToItemEl(el: HTMLElement, mode: 'top' | 'center' = 'top') {
  const box = timelineEl.value
  if (!box) return
  const relTop = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
  const top = mode === 'center'
    ? Math.max(0, relTop - Math.max(48, (box.clientHeight - el.offsetHeight) / 3))
    : Math.max(0, relTop - 14)
  if (typeof box.scrollTo === 'function') box.scrollTo({ top, behavior: 'smooth' })
  else box.scrollTop = top
  el.classList.remove('nav-flash')
  void el.offsetWidth
  el.classList.add('nav-flash')
  window.setTimeout(() => el.classList.remove('nav-flash'), 1400)
}

/** 提问导航点击跳转：若目标在未加载早期历史，先自动跨页加载再平滑定位闪烁 */
async function onNavJump(entry: NavPromptItem) {
  const sid = sessionId.value
  if (!sid) return
  stickBottom.value = false
  let el = findTimelineItemEl(entry.itemId)
  if (!el && typeof water.loadUntilSeq === 'function') {
    navJumpingSeq.value = entry.eventSeq
    try {
      await water.loadUntilSeq(sid, entry.eventSeq)
      await nextTick()
      el = findTimelineItemEl(entry.itemId)
    } finally {
      if (navJumpingSeq.value === entry.eventSeq) navJumpingSeq.value = null
    }
  }
  if (el) scrollToItemEl(el, 'top')
}

// ── 会话历史搜索（Ctrl+F / 右上角按钮；覆盖全量历史并支持跨页定位 + 无损高亮）──
const chatRootEl = ref<HTMLElement | null>(null)
const searchBarRef = ref<InstanceType<typeof ChatSearchBar> | null>(null)
const searchOpen = ref(false)
const searchQuery = ref('')
const searchMatches = ref<TimelineSearchHit[]>([])
const searchTotalMatches = ref(0)
const searchActiveIndex = ref(-1)
const searching = ref(false)
const searchError = ref('')
const searchNavigatingSeq = ref<number | null>(null)
let searchDebounceTimer: number | null = null
let searchReqSeq = 0

const searchActiveItemId = computed(() => {
  if (!searchOpen.value) return ''
  const hit = searchMatches.value[searchActiveIndex.value]
  return hit ? `ev-${hit.eventSeq}` : ''
})

function syncSearchHighlights() {
  if (!searchOpen.value || !searchQuery.value.trim()) {
    clearTimelineHighlights()
    return
  }
  applyTimelineHighlights(timelineEl.value, searchQuery.value, searchActiveItemId.value || null)
}

function openSearch() {
  searchOpen.value = true
  void nextTick(() => {
    searchBarRef.value?.focusInput()
    if (searchQuery.value.trim()) syncSearchHighlights()
  })
}

function closeSearch() {
  searchOpen.value = false
  if (searchDebounceTimer != null) {
    window.clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
  searchReqSeq += 1
  searchActiveIndex.value = -1
  searchNavigatingSeq.value = null
  clearTimelineHighlights()
}

async function runSearch(query: string, autoJump = true) {
  const sid = sessionId.value
  const trimmed = query.trim()
  const reqId = ++searchReqSeq
  searchError.value = ''
  if (!sid || !trimmed) {
    searchMatches.value = []
    searchTotalMatches.value = 0
    searchActiveIndex.value = -1
    searching.value = false
    clearTimelineHighlights()
    return
  }
  searching.value = true
  try {
    const res = typeof water.searchTimeline === 'function'
      ? await water.searchTimeline(sid, trimmed, 200)
      : { matches: [], totalMatches: 0 }
    if (reqId !== searchReqSeq || sid !== sessionId.value) return
    searchMatches.value = res.matches
    searchTotalMatches.value = res.totalMatches
    if (res.matches.length > 0) {
      // 默认定位到最近（靠后）或首条：搜索历史通常想先看最新命中或首条，这里从最新一条开始更贴近聊天视角？
      // 实际上从第 0 条（或当前加载区首条）更符合 Ctrl+F 顺序预期：这里定位到第 0 条，↑/↓ 循环切换
      searchActiveIndex.value = 0
      if (autoJump) await jumpToSearchHit(0)
      else syncSearchHighlights()
    } else {
      searchActiveIndex.value = -1
      clearTimelineHighlights()
    }
  } catch (e: any) {
    if (reqId !== searchReqSeq) return
    searchError.value = `搜索失败：${e?.message ?? e}`
    searchMatches.value = []
    searchTotalMatches.value = 0
    searchActiveIndex.value = -1
    clearTimelineHighlights()
  } finally {
    if (reqId === searchReqSeq) searching.value = false
  }
}

function onSearchQueryUpdate(val: string) {
  searchQuery.value = val
  if (searchDebounceTimer != null) window.clearTimeout(searchDebounceTimer)
  if (!val.trim()) {
    void runSearch('', false)
    return
  }
  searchDebounceTimer = window.setTimeout(() => {
    searchDebounceTimer = null
    void runSearch(val, true)
  }, 180)
}

async function jumpToSearchHit(index: number) {
  const sid = sessionId.value
  const hit = searchMatches.value[index]
  if (!sid || !hit) return
  searchActiveIndex.value = index
  stickBottom.value = false
  const targetItemId = `ev-${hit.eventSeq}`
  let el = findTimelineItemEl(targetItemId)
  if (!el && typeof water.loadUntilSeq === 'function') {
    searchNavigatingSeq.value = hit.eventSeq
    try {
      await water.loadUntilSeq(sid, hit.eventSeq)
      await nextTick()
      el = findTimelineItemEl(targetItemId)
    } finally {
      if (searchNavigatingSeq.value === hit.eventSeq) searchNavigatingSeq.value = null
    }
  }
  // 等 forceExpand 将折叠中的 thinking/compaction 展开后再滚动与建立 Highlight Range
  await nextTick()
  el = el ?? findTimelineItemEl(targetItemId)
  if (el) scrollToItemEl(el, 'center')
  syncSearchHighlights()
}

function onSearchNext() {
  const n = searchMatches.value.length
  if (!n) return
  const next = (searchActiveIndex.value + 1 + n) % n
  void jumpToSearchHit(next)
}

function onSearchPrev() {
  const n = searchMatches.value.length
  if (!n) return
  const prev = (searchActiveIndex.value - 1 + n) % n
  void jumpToSearchHit(prev)
}

function onChatKeydown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
    e.preventDefault()
    e.stopPropagation()
    openSearch()
  }
}

/**
 * 窗口级 Ctrl+F 兜底：WaterChatView 可见且焦点未落在其他独立视图（如 editor/terminal）时，
 * 即使用户尚未点击正文或焦点停在 body 上，按 Ctrl+F 也可直接唤起本会话搜索。
 */
function onWindowKeydown(e: KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'f') return
  const root = chatRootEl.value
  if (!root || root.offsetParent === null) return
  const active = document.activeElement as HTMLElement | null
  const activeView = active?.closest?.('[data-view-id]')?.getAttribute('data-view-id')
  if (activeView && activeView !== 'water-chat') return
  e.preventDefault()
  e.stopPropagation()
  openSearch()
}

// ── 排队消息操作：追加 / 移除 / 编辑（移出后端队列并安全回填输入框）──
let editingQueue = false
async function onQueueAdd(text: string) {
  if (!sessionId.value) return
  try {
    await water.queue(sessionId.value, text)
  } catch (e: any) {
    pushNotification('error', `加入队列失败：${e?.message ?? e}`, { source: 'Water 会话' })
    composerRef.value?.setText(text)
  }
}

async function onQueueRemove(index: number) {
  if (!sessionId.value) return
  try {
    await water.removeQueued(sessionId.value, index)
  } catch (e: any) {
    pushNotification('error', `移除排队消息失败：${e?.message ?? e}`, { source: 'Water 会话' })
  }
}

async function onQueueEdit(index: number) {
  const sid = sessionId.value
  if (!sid || editingQueue) return
  const snapshot = water.queueOf(sid)[index]
  if (snapshot === undefined) return
  editingQueue = true
  try {
    const removed = await water.removeQueued(sid, index)
    const text = typeof removed === 'string' && removed ? removed : snapshot
    composerRef.value?.restoreText(text)
  } catch (e: any) {
    pushNotification('error', `编辑排队消息失败：${e?.message ?? e}`, { source: 'Water 会话' })
  } finally {
    editingQueue = false
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onWindowKeydown, true)
  registerViewContextBindings('water-chat', [
    {
      viewId: 'water-chat',
      actionId: 'water.chat.find',
      label: '搜索会话历史',
      description: '在当前 Water 会话的全部历史消息中搜索内容',
      shortcut: 'Ctrl+F',
      handler: (e) => {
        e.preventDefault()
        openSearch()
        return true
      },
    },
  ])
  if (sessionId.value && items.value.length === 0) {
    await water.openSession(sessionId.value) // 历史对账
  } else if (sessionId.value && typeof water.loadTimelinePrompts === 'function') {
    void water.loadTimelinePrompts(sessionId.value)
  }
  refreshContextStatus()
})
watch(sessionId, async (id) => {
  clearTimelineHighlights()
  if (id) {
    await water.openSession(id)
    refreshContextStatus()
    if (searchOpen.value && searchQuery.value.trim()) {
      void runSearch(searchQuery.value, false)
    } else {
      searchMatches.value = []
      searchTotalMatches.value = 0
      searchActiveIndex.value = -1
    }
  }
})
watch(generating, (g) => { if (!g) refreshContextStatus() })

// ── 自动 stick 到底（用户上滚则停）──
const timelineEl = ref<HTMLElement | null>(null)
const stickBottom = ref(true)
const showBottomPill = ref(false)
function onScroll() {
  const el = timelineEl.value
  if (!el) return
  const gap = el.scrollHeight - el.scrollTop - el.clientHeight
  stickBottom.value = gap < 60
  showBottomPill.value = gap > 220
  // 滚到顶且仍有更早历史 → 加载上一页（beforeEventSeq 翻页）
  if (el.scrollTop < 60 && canLoadOlder.value && !loadingOlder.value) onLoadOlder()
}

/**
 * 上滚加载更早页：记录加载前 scrollHeight，内容插入后按差值回填 scrollTop——
 * 视口内容不跳（用户正在读的条目保持在原视觉位置）。
 */
async function onLoadOlder() {
  const el = timelineEl.value
  const sid = sessionId.value
  if (!el || !sid) return
  const prevHeight = el.scrollHeight
  await water.loadOlder(sid)
  await nextTick()
  if (el.scrollHeight > prevHeight) el.scrollTop = el.scrollHeight - prevHeight + el.scrollTop
}
function scrollToEnd() {
  const el = timelineEl.value
  if (!el) return
  if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  else el.scrollTop = el.scrollHeight
}
function stickToBottom() {
  if (!stickBottom.value) return
  const el = timelineEl.value
  if (!el) return
  if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight })
  else el.scrollTop = el.scrollHeight
}
watch(items, async () => {
  await nextTick()
  stickToBottom()
  if (searchOpen.value && searchQuery.value.trim()) syncSearchHighlights()
}, { deep: true })
// 悬浮区显隐（审批条/队列 chips）改变时间线 clientHeight 后强制跟随到底（未公开的设计文档 §6 陷阱 1）
watch(() => pendingOfSession.value.length, async () => { await nextTick(); stickToBottom() })
watch(() => water.queueOf(sessionId.value).length, async () => { await nextTick(); stickToBottom() })

// ── 悬浮底座高度测量（ResizeObserver → 时间线 paddingBottom / 回到底部按钮 bottom）──
// 零高度必须忽略：隐藏标签页或 jsdom 下 offsetHeight=0，清零会把底部空间吞掉
const dockEl = ref<HTMLElement | null>(null)
const dockHeight = ref(128)
let dockObserver: ResizeObserver | null = null

function updateDockHeight() {
  const next = Math.ceil(dockEl.value?.offsetHeight ?? 0)
  if (next <= 0 || next === dockHeight.value) return
  dockHeight.value = next
  void nextTick(() => {
    stickToBottom()
    onScroll()
  })
}

onMounted(() => {
  dockObserver = new ResizeObserver(updateDockHeight)
  if (dockEl.value) dockObserver.observe(dockEl.value)
  updateDockHeight()
})

onUnmounted(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
  dockObserver?.disconnect()
  dockObserver = null
  unregisterViewContextBindings('water-chat')
  if (searchDebounceTimer != null) window.clearTimeout(searchDebounceTimer)
  clearTimelineHighlights()
})

async function onSend(text: string) {
  try {
    if (isDraft.value) {
      // 草稿落实（懒创建）：真实 session/new（目录/姿态/模型/agent 随草稿）→ 开真实
      // tab → 关草稿 tab，再 submit。失败任一环：错误提示 + 输入文本回填可重试
      //（new 失败草稿仍在原 tab；new 成功 submit 失败则真实会话已建，文本回填新 tab）
      const sid = await water.materializeDraft()
      await water.send(sid, text)
    } else if (sessionId.value) {
      await water.send(sessionId.value, text)
    }
  } catch (e: any) {
    pushNotification('error', `发送失败：${e?.message ?? e}`, { source: 'Water 会话' })
    composerRef.value?.setText(text) // Composer takeText 发送即清空，失败回填
  }
}
function onStop() {
  if (sessionId.value) water.interrupt(sessionId.value)
}
async function onDecide(approvalId: string, decision: ApprovalDecision) {
  await water.decide(approvalId, decision)
}

const posture = computed(() => session.value?.posture ?? 'agent')

// ── Composer：模型/姿态切换（session/update）──
// 模型 pill 按 provider 分组；id 保持 v1 "provider/model" 路由形式——
// 与 session.model 存储形式一致，选中态可回显，多服务商同名模型不歧义。
// 数据源 = useWaterLlm 单例 modelOptions：provider 增删改后自动联动刷新
//（解构在上方预算块，一次取得 modelOptions + contextWindowOf）。
const modelGroups = computed(() => {
  const groups = new Map<string, Array<{ id: string; label: string }>>()
  for (const m of availableModels.value) {
    const list = groups.get(m.provider) ?? []
    list.push({ id: `${m.provider}/${m.id}`, label: m.displayName ?? m.id })
    groups.set(m.provider, list)
  }
  return [...groups.entries()].map(([provider, models]) => ({ provider, models }))
})

async function onModelChange(id: string) {
  // session 缺失守卫：meta 未达（后端不可达等）时不得把显示默认值固化写回后端
  if (sessionId.value && session.value && id !== session.value.model) {
    await water.updateSession(sessionId.value, { model: id }) // 草稿 id → 落草稿（useWater 分支）
    // 换模型即换窗口：预算条立即对账（总量落新模型窗口要等下一 turn build，usedTokens 即时）
    refreshContextStatus()
  }
}
async function onPostureChange(id: string) {
  if (sessionId.value && session.value && id !== session.value.posture) {
    await water.updateSession(sessionId.value, { posture: id as Posture })
  }
}
// ── agent 切换（决策 11：换 agent 如换模型；wire=session/configure agentTarget）──
// 空串=显式清除回出厂缺省（2026-11-02 修正）：configure 新增清除语义——此前传
// undefined 跳过远端，持久化的非默认 agent（如无目录会话的 office）永远清不掉。
// 清除后后端写回 #water-agent（resolve → orchestrator）。
async function onAgentChange(id: string) {
  if (sessionId.value && session.value && id !== session.value.agentTarget) {
    await water.updateSession(sessionId.value, { agentTarget: id })
  }
}

// ── 草稿目录 pill（dirEditable）：候选 = 工作区+会话目录+最近项目+无目录 ──
function dirTailLabel(path: string): string {
  if (!path) return '无目录'
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || path
}
const dirOptions = computed(() => [
  ...water.directoryCandidates.value.map((p) => ({ id: p, label: dirTailLabel(p) })),
  { id: '', label: '无目录' },
])
function onSelectDir(path: string) {
  if (isDraft.value) water.setDraftRoot(path)
}

const composerRef = ref<InstanceType<typeof Composer> | null>(null)
/** 分叉（会话按轮分叉，2026-11-30）：不传切点 = 最近一个已完成轮次（Composer ⎇ / 右键菜单）；
 *  传切点 = 时间线上某一已完成轮次之后的「从此处分叉」。后端拒绝未完成的轮次（-32114）——
 *  原先没有错误处理，失败只会静默 */
async function forkTo(atTurnId?: string) {
  if (!sessionId.value || isDraft.value) return
  try {
    const newSid = await water.fork(sessionId.value, atTurnId)
    water.openSessionTab(newSid)
  } catch (e: any) {
    pushNotification('warning', e?.message ? `分叉失败：${e.message}` : '分叉失败', { source: 'Water 会话' })
  }
}
function onFork() { return forkTo() }
function onForkAt(turnId: string) { return forkTo(turnId) }
// 子代理会话跳转（task 卡「子会话 ↗」/ 看板条目点击）：子会话可能尚未入列——标题提示回落
function onOpenSubSession(subSessionId: string, title?: string) {
  if (subSessionId) water.openSessionTab(subSessionId, title)
}

// ── TimelineItem 打开文件：IntentRouter 解析 → 事件总线打开视图 ──
// water 工具参数允许工作区相对路径（后端执行时自行拼会话根），timeline 存原始值——
// 直接透传 #core-fs 会按后端进程 CWD 解析而读不到文件（编辑器开空 tab）；先归一为
// 相对 session.rootPath 的绝对路径（与 trace 跳转 resolveTraceTarget 同一规则）
function onOpenEditor(path: string) {
  let filePath = path
  if (isAbsolutePath(path)) {
    filePath = normalizeSeparators(path)
  } else {
    const root = session.value?.rootPath
    if (root) filePath = joinPath(root, path)
  }
  const route = resolveIntent('open-file', { filePath })
  if (route) emitViewAction({ viewId: route.viewId, action: 'open', params: route.params ?? {} })
}

// ── 路径链接点击（pathLinkify 渲染产物）：容器级委托 + 点击期分层解析 ──
// 解析优先级 = 会话工具路径集命中（模型"说"由工具"做"印证，直接取其绝对形态，
// 零歧义）→ sessionRoot 拼接 → 工作区 root 回落；无根相对路径给归因正确的
// 提示，而非误导性的"文件不存在"（透传后端会按进程 CWD 解析失败）。
const toolPathIndex = computed(() => {
  const paths: string[] = []
  for (const it of items.value) {
    if (it.type !== 'toolCall') continue
    const a = it.content?.args as Record<string, unknown> | undefined
    if (a && typeof a.path === 'string' && a.path) paths.push(a.path)
  }
  return buildToolPathIndex(paths, session.value?.rootPath ?? '')
})

function onTimelineClick(e: MouseEvent) {
  const el = (e.target as HTMLElement | null)?.closest?.('.md-path-link')
  if (el instanceof HTMLElement) { e.preventDefault(); openPathLink(el) }
}
function onTimelineKeydown(e: KeyboardEvent) {
  if (e.key !== 'Enter') return
  const el = (e.target as HTMLElement | null)?.closest?.('.md-path-link')
  if (el instanceof HTMLElement) { e.preventDefault(); openPathLink(el) }
}
function openPathLink(el: HTMLElement) {
  const path = el.dataset.path
  if (!path) return
  const t = resolveLinkTarget(path, toolPathIndex.value, {
    sessionRoot: session.value?.rootPath ?? '',
    workspaceRoot: water.rootPath.value,
  })
  if (!t.ok) {
    pushNotification('warning', '当前会话未关联目录，无法解析相对路径', { title: path })
    return
  }
  const params: Record<string, unknown> = { filePath: t.filePath }
  if (el.dataset.line) params.lineNumber = Number(el.dataset.line)
  if (el.dataset.col) params.column = Number(el.dataset.col)
  const route = resolveIntent('open-file', params)
  if (route) emitViewAction({ viewId: route.viewId, action: 'open', params: route.params ?? {} })
}

// ── Composer ⋯ 菜单：导出 Markdown / 重命名 / 删除（草稿无后端会话，全守卫）──
async function onMenuAction(a: 'export' | 'rename' | 'delete') {
  if (!sessionId.value || isDraft.value) return
  if (a === 'export') {
    const md = itemsToMarkdown(items.value, session.value?.title ?? 'water 会话')
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }))
    const aEl = document.createElement('a')
    aEl.href = url
    aEl.download = `${session.value?.title ?? 'water-session'}.md`
    aEl.click()
    // 延迟撤销：同步 revoke 在 Firefox 会中止下载
    setTimeout(() => URL.revokeObjectURL(url))
  } else if (a === 'rename') {
    const title = await promptDialog({
      title: '重命名会话',
      message: `会话「${session.value?.title ?? sessionId.value}」`,
      hint: '输入新标题。',
      defaultValue: session.value?.title ?? '',
      confirmText: '重命名',
    })
    const t = title?.trim()
    if (t && t !== session.value?.title) await water.rename(sessionId.value, t)
  } else {
    const ok = await confirmDialog({
      title: '删除会话',
      message: `确定删除会话「${session.value?.title ?? sessionId.value}」？`,
      hint: '消息记录软删，不可恢复显示。',
      confirmText: '删除',
    })
    if (ok) await water.remove(sessionId.value)
  }
}

// ── checkpoint 弹层（Composer ⚑ 触发；恢复前自动建安全点）──
const showCheckpoints = ref(false)
const checkpoints = ref<CheckpointInfo[]>([])
async function toggleCheckpoints() {
  showCheckpoints.value = !showCheckpoints.value
  if (showCheckpoints.value && sessionId.value && !isDraft.value) {
    const r = await waterApi.checkpointList(sessionId.value)
    checkpoints.value = r.items ?? []
  }
}
// ── checkpoint 弹层外部/Esc 关闭（对齐 PillDropdown 的 onDoc/onEsc 模式，终审 Important#2）──
const cpRoot = ref<HTMLElement | null>(null)
function onCpDoc(e: MouseEvent) {
  const t = e.target as HTMLElement
  // ⚑ 按钮在 Composer 内（不在 cpRoot 里），其点击归 toggleCheckpoints 管，排除避免立即关掉
  if (t.closest('[data-tool="checkpoints"]')) return
  if (cpRoot.value && cpRoot.value.contains(t)) return
  showCheckpoints.value = false
}
function onCpEsc(e: KeyboardEvent) {
  if (e.key === 'Escape') showCheckpoints.value = false
}
watch(showCheckpoints, (open) => {
  if (open) {
    document.addEventListener('click', onCpDoc)
    document.addEventListener('keydown', onCpEsc)
  } else {
    document.removeEventListener('click', onCpDoc)
    document.removeEventListener('keydown', onCpEsc)
  }
})
onUnmounted(() => {
  document.removeEventListener('click', onCpDoc)
  document.removeEventListener('keydown', onCpEsc)
})

// ── 任务时间线弹层（Composer ☑ 触发）：全会话历史任务快照——自时间线 todo_write
// 工具卡派生（持久化数据，刷新不丢；与 TodoBar 实时镜像同一事实源）──
const showTasks = ref(false)
const taskRoot = ref<HTMLElement | null>(null)
const taskSnapshots = computed(() => taskSnapshotsOf(items.value))
function toggleTasks() {
  showTasks.value = !showTasks.value
}
function onTaskDoc(e: MouseEvent) {
  const t = e.target as HTMLElement
  if (t.closest('[data-tool="tasks"]')) return
  if (taskRoot.value && taskRoot.value.contains(t)) return
  showTasks.value = false
}
function onTaskEsc(e: KeyboardEvent) {
  if (e.key === 'Escape') showTasks.value = false
}
watch(showTasks, (open) => {
  if (open) {
    document.addEventListener('click', onTaskDoc)
    document.addEventListener('keydown', onTaskEsc)
  } else {
    document.removeEventListener('click', onTaskDoc)
    document.removeEventListener('keydown', onTaskEsc)
  }
})
onUnmounted(() => {
  document.removeEventListener('click', onTaskDoc)
  document.removeEventListener('keydown', onTaskEsc)
})
// 组快照跳时间线对应位置（NavDots.jump 同机制：滚到 todo_write 工具卡 + nav-flash）
function jumpToTaskItem(itemId: string) {
  const box = timelineEl.value
  const el = box?.querySelector(`[data-item-id="${itemId}"]`) as HTMLElement | null
  if (!box || !el) return
  box.scrollTo({ top: el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 14, behavior: 'smooth' })
  el.classList.add('nav-flash')
  setTimeout(() => el.classList.remove('nav-flash'), 1400)
}

const restoring = ref(false)
async function restore(checkpointId: string) {
  if (!sessionId.value || restoring.value) return
  if (!window.confirm(`确认恢复到 ${checkpointId}？\n当前工作区改动将被回滚（恢复前会自动建安全 checkpoint）。`)) return
  restoring.value = true
  try {
    await waterApi.checkpointRestore(sessionId.value, checkpointId)
    showCheckpoints.value = false
  } finally {
    restoring.value = false
  }
}

// ── 审查入口：WaterReviewDialog（checkpoint ↔ 当前工作区对照）──
function openReview(checkpointId: string) {
  if (!sessionId.value) return
  emitViewAction({
    viewId: 'water-review-dialog', action: 'open',
    params: { sessionId: sessionId.value, checkpointId, title: '审查改动' },
  })
}
// 方案 C'（内部计划）：usage 展开入口 → 上下文存档查看/对比 dialog
function onOpenContextReplay(turnId: string, buildId: string) {
  if (!sessionId.value) return
  emitViewAction({
    viewId: 'water-context-replay', action: 'open',
    params: { sessionId: sessionId.value, turnId, buildId },
  })
}
function onOpenContextCompare(turnId: string) {
  if (!sessionId.value) return
  emitViewAction({
    viewId: 'water-context-replay', action: 'open',
    params: { sessionId: sessionId.value, turnId, compare: true },
  })
}
async function openLatestReview() {
  // 依赖 checkpoints 已加载——面板未开过则先拉取
  if (!checkpoints.value.length) await toggleCheckpoints()
  const latest = checkpoints.value[checkpoints.value.length - 1]
  if (latest) openReview(latest.checkpointId)
}

// 错误卡重试：重发该错误之前最近一条用户消息（本地乐观项与历史重建项都带 content.text）
function onRetry(item: WaterItem) {
  const list = items.value
  const idx = list.findIndex((i) => i.itemId === item.itemId)
  for (let i = idx - 1; i >= 0; i--) {
    const t = list[i].content?.text
    if (list[i].type === 'user' && typeof t === 'string' && t.trim()) {
      void onSend(t)
      return
    }
  }
}

// 审批与工具卡关联（启发式）：pending 按 session 过滤 + tool 匹配，兜底首个
function approvalForItem(item: WaterItem): ApprovalRequest | undefined {
  if (item.type !== 'toolCall' || item.status !== 'streaming') return undefined
  return pendingOfSession.value.find((a) => a.tool === item.content?.tool)
    ?? pendingOfSession.value[0]
}
</script>

<template>
  <div
    ref="chatRootEl"
    class="water-chat"
    data-view-id="water-chat"
    tabindex="-1"
    :class="{
      'wc-full': contentWidthMode === 'full',
      'nav-left': navSide === 'left',
      'nav-right': navSide === 'right',
      'has-nav': (prompts.length || items.filter(i => i.type === 'user').length) >= 2,
    }"
    @keydown="onChatKeydown"
  >
    <NavDots
      :items="items"
      :prompts="prompts"
      :scroll-el="timelineEl"
      :side="navSide"
      :jumping-seq="navJumpingSeq"
      @jump="onNavJump"
      @toggle-side="toggleNavSide"
    />
    <button
      v-if="!searchOpen && items.length > 0"
      type="button"
      class="wc-search-trigger"
      title="搜索本会话历史内容 (Ctrl+F)"
      data-test="chat-search-trigger"
      @click="openSearch"
    >
      <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
        <circle cx="7" cy="7" r="4.6" />
        <path d="M10.6 10.6L14 14" stroke-linecap="round" />
      </svg>
    </button>
    <ChatSearchBar
      ref="searchBarRef"
      :open="searchOpen"
      :query="searchQuery"
      :matches="searchMatches"
      :total-matches="searchTotalMatches"
      :active-index="searchActiveIndex"
      :searching="searching"
      :error="searchError"
      :navigating-seq="searchNavigatingSeq"
      @update:query="onSearchQueryUpdate"
      @prev="onSearchPrev"
      @next="onSearchNext"
      @select="jumpToSearchHit"
      @close="closeSearch"
    />
    <button
      v-if="showBottomPill"
      class="bottom-pill"
      type="button"
      :style="{ bottom: dockHeight + 8 + 'px' }"
      @click="scrollToEnd"
    >↓ 回到底部</button>
    <div
      ref="timelineEl"
      class="wc-timeline"
      :style="{ paddingBottom: dockHeight + 16 + 'px' }"
      @scroll="onScroll"
      @click="onTimelineClick"
      @keydown="onTimelineKeydown"
    >
      <div class="tl-col">
        <!-- 更早历史入口（权威时间线向前翻页；点击或滚到顶触发） -->
        <button
          v-if="canLoadOlder || loadingOlder"
          class="load-older"
          type="button"
          :disabled="loadingOlder"
          data-test="load-older"
          @click="onLoadOlder"
        >{{ loadingOlder ? '加载更早的消息…' : '↑ 加载更早的消息' }}</button>
        <div v-if="sessionError" class="session-error" data-test="session-error" @click="water.errorBySession.value = { ...water.errorBySession.value, [sessionId]: '' }">{{ sessionError }} ✕</div>
        <TimelineItem
          v-for="it in items"
          :key="it.itemId"
          :class="{ 'search-hit-active': searchActiveItemId === it.itemId }"
          :item="it"
          :approval="approvalForItem(it)"
          :agent-task="it.type === 'toolCall' ? agentTaskBySeq.get(it.seq) : undefined"
          :bash-job="it.type === 'toolCall' ? bashJobBySeq.get(it.seq) : undefined"
          :force-expand="searchActiveItemId === it.itemId"
          @decide="onDecide"
          @open-editor="onOpenEditor"
          @open-session="onOpenSubSession"
          @fork="onFork"
          @fork-at="onForkAt"
          @restore="restore"
          @retry="onRetry(it)"
          @open-context-replay="onOpenContextReplay"
          @open-context-compare="onOpenContextCompare"
        />
        <div v-if="!items.length" class="wc-empty">输入消息开始会话</div>
      </div>
    </div>
    <div ref="dockEl" class="wc-floating-dock">
      <ApprovalFloat v-if="pendingOfSession.length" :approval="pendingOfSession[0]" @decide="onDecide" />
      <!-- todo 清单 / 分派中子代理看板：任一非空即渲染（两段各自按需；退场判据见上 computed） -->
      <TodoBar v-if="todos.length || boardAgents.length" :items="todos" :agents="boardAgents" @open-session="onOpenSubSession" @close="water.closeTodos(sessionId)" />
      <div class="wc-composer-area">
        <Composer
          ref="composerRef"
          :generating="generating"
          :queue-items="water.queueOf(sessionId)"
          :posture="posture"
          :model="session?.model || (isDraft ? '默认' : '')"
          :agent-target="session?.agentTarget"
          :workspace-free="session ? !session.rootPath : false"
          :agent-root="session?.rootPath ?? ''"
          :session-root="session?.rootPath ?? ''"
          :dir-editable="isDraft"
          :dir-options="dirOptions"
          :model-groups="modelGroups"
          :budget="budgetForComposer"
          :compacting="compacting"
          :status-chip="pendingOfSession.length ? 'appr' : generating ? 'gen' : ''"
          @send="onSend"
          @select-dir="onSelectDir"
          @compact="onCompact"
          @steer="(t) => water.steer(sessionId, t)"
          @queue="onQueueAdd"
          @queue-remove="onQueueRemove"
          @queue-edit="onQueueEdit"
          @stop="onStop"
          @select-posture="onPostureChange"
          @select-model="onModelChange"
          @select-agent="onAgentChange"
          @fork="onFork"
          @toggle-checkpoints="toggleCheckpoints"
          @toggle-tasks="toggleTasks"
          @review="openLatestReview"
          @menu-action="onMenuAction"
        />
        <TaskTimeline
          v-if="showTasks"
          ref="taskRoot"
          class="cp-popover task-popover"
          :snapshots="taskSnapshots"
          @jump="jumpToTaskItem"
        />
        <div v-if="showCheckpoints" ref="cpRoot" class="cp-popover">
          <div class="cp-title">CHECKPOINTS · 本会话</div>
          <div v-if="!checkpoints.length" class="cp-empty">暂无 checkpoint</div>
          <div v-for="cp in checkpoints" :key="cp.checkpointId" class="cp-row">
            <span class="cp-id">⚑ #{{ cp.seq }}</span>
            <span class="cp-time">{{ new Date(cp.createdAt * 1000).toLocaleTimeString() }}</span>
            <span class="spacer" />
            <button @click="openReview(cp.checkpointId)">审查</button>
            <button :disabled="restoring" @click="restore(cp.checkpointId)">恢复</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.water-chat {
  display: flex;
  flex-direction: column;
  height: 100%;
  position: relative;
  outline: none;
  /* 独立层叠上下文：防止内部 NavDots/搜索浮层穿透 IDE 浮动侧边栏 */
  isolation: isolate;
  background: var(--bg-darkest);
  color: var(--text-primary);
  /* 同 AiAssistantView：覆盖 App.vue 全局 user-select:none，会话内容支持选择/复制 */
  user-select: text;
  -webkit-user-select: text;
}
.wc-search-trigger {
  position: absolute;
  top: 10px;
  right: 18px;
  z-index: 46;
  width: 28px;
  height: 28px;
  border-radius: 7px;
  border: 1px solid var(--border-color);
  background: color-mix(in srgb, var(--bg-dark) 85%, transparent);
  backdrop-filter: blur(4px);
  color: var(--text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: .72;
  transition: opacity .15s, background .15s, color .15s;
}
.wc-search-trigger:hover { opacity: 1; background: var(--bg-medium); color: var(--text-bright); }
.wc-timeline { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 12px; }
/* 内容列宽度：layout.contentWidthMode=full 时 useLayout 在根节点写 --content-max-width:none
   （居中缺省不写，回落 840px）。子组件 Composer/ApprovalFloat/TodoBar 同变量消费。 */
.tl-col { max-width: var(--content-max-width, 840px); margin: 0 auto; position: relative; }
/* 提问导航存在时按停靠侧预留最小边距（全宽与窄视口均不遮挡消息边条或正文） */
.has-nav.nav-left .wc-timeline { padding-left: 34px; }
.has-nav.nav-right .wc-timeline { padding-right: 34px; }
.wc-full.nav-left .wc-timeline { padding-left: 34px; }
.wc-full.nav-right .wc-timeline { padding-right: 34px; }
.wc-empty { color: var(--text-secondary); font-size: 12px; text-align: center; margin-top: 40px; }
/* 更早历史入口（居中弱化；加载中禁点防重入） */
.load-older { display: block; margin: 0 auto 8px; background: none; border: 1px solid var(--border-color);
  border-radius: 12px; color: var(--text-secondary); font-size: 11.5px; padding: 3px 14px; cursor: pointer;
  font-family: inherit; }
.load-older:hover { background: var(--bg-dark); color: var(--text-bright); }
.load-older:disabled { opacity: 0.5; cursor: default; }
/* 会话级错误条（含旧后端升级提示；点击清除） */
.session-error { border: 1px solid color-mix(in srgb, var(--accent-red) 45%, transparent);
  background: color-mix(in srgb, var(--accent-red) 10%, transparent); color: var(--accent-red);
  border-radius: 8px; font-size: 12px; padding: 8px 12px; margin-bottom: 8px; cursor: pointer; }
/* 悬浮底座：绝对定位叠在时间线之上，渐变遮罩衔接透明区与时间线内容 */
.wc-floating-dock {
  position: absolute;
  z-index: 30;
  right: 0;
  bottom: 0;
  left: 0;
  box-sizing: border-box;
  padding: 36px 12px 12px;
  background: linear-gradient(to bottom, transparent 0, var(--bg-darkest) 36px);
  pointer-events: none;
}
.wc-floating-dock > * { pointer-events: auto; }
.wc-floating-dock :deep(.approval-float),
.wc-floating-dock :deep(.todo-bar) {
  box-sizing: border-box;
  width: 100%;
  max-width: var(--content-max-width, 840px);
  margin-right: auto;
  margin-left: auto;
}
.wc-floating-dock :deep(.approval-float) { margin-bottom: 6px; }
.wc-composer-area { position: relative; flex-shrink: 0; max-width: var(--content-max-width, 840px); margin: 0 auto; }
/* 回到底部浮标（bottom 随悬浮底座高度动态偏移） */
.bottom-pill { position: absolute; left: 50%; transform: translateX(-50%);
  background: var(--bg-dark); border: 1px solid var(--border-color); color: var(--text-bright);
  font-size: 11.5px; padding: 4px 14px; border-radius: 13px; box-shadow: 0 4px 12px rgba(0, 0, 0, .4);
  z-index: 40; cursor: pointer; font-family: inherit; }
.bottom-pill:hover { background: var(--bg-light); }
/* checkpoints 向上弹层（prototype-v2 .cp-panel 变量化翻译） */
/* 任务时间线：cp-popover 同构定位，长清单限高滚动 */
.task-popover { max-height: 380px; overflow-y: auto; }
.cp-popover { position: absolute; bottom: calc(100% + 8px); right: 12px; width: 430px; z-index: 65;
  background: var(--bg-darkest); border: 1px solid var(--border-color); border-radius: 9px;
  box-shadow: 0 -8px 24px rgba(0, 0, 0, .5); padding: 6px; display: flex; flex-direction: column; gap: 2px; }
.cp-title { font-size: 11px; color: var(--text-secondary); letter-spacing: .5px; padding: 4px 8px 6px;
  border-bottom: 1px solid var(--border-color); margin-bottom: 4px; }
.cp-row { display: flex; align-items: center; gap: 10px; padding: 5px 8px; border-radius: 5px; font-size: 12px; }
.cp-row:hover { background: var(--bg-dark); }
.cp-id { font-family: var(--font-mono, monospace); color: var(--accent-orange); }
.cp-time { color: var(--text-secondary); }
.cp-empty { color: var(--text-secondary); font-size: 12px; padding: 6px 8px; }
.spacer { flex: 1; }
.cp-row button {
  background: transparent;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  padding: 2px 10px;
  cursor: pointer;
  font-size: 11px;
  font-family: inherit;
}
.cp-row button:hover { background: var(--bg-light); }
.cp-row button:disabled { opacity: 0.4; cursor: default; }
</style>

<style>
/* .nav-flash 由 NavDots.jump 打在 TimelineItem 根（子组件元素），scoped 选择器够不到，须全局；
   关键帧同 prototype-v2 flashBg（0% 32% 橙 → 100% 10% 橙，对应 .user-msg 常态底色） */
.nav-flash { animation: nav-flash 1.4s ease; }
@keyframes nav-flash {
  0% { background: color-mix(in srgb, var(--accent-orange) 32%, transparent); }
  100% { background: color-mix(in srgb, var(--accent-orange) 10%, transparent); }
}
/* 会话历史搜索：当前激活命中项描边 + CSS Custom Highlight API 无损关键词底色 */
.search-hit-active {
  outline: 1px solid color-mix(in srgb, var(--accent-orange) 55%, transparent);
  outline-offset: 2px;
  border-radius: 6px;
}
::highlight(water-search) {
  background-color: rgba(255, 213, 79, 0.3);
  color: inherit;
}
::highlight(water-search-active) {
  background-color: rgba(255, 152, 0, 0.56);
  color: inherit;
}
</style>
