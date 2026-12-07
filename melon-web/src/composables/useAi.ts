// useAi - AI Claude 多会话编排核心（模块级单例）
//
// 设计依据：未公开的设计文档 §3
//
// 职责：管理多会话状态（sessions/messagesBySession/generating）、通知按 claudeSessionId 路由、
// diff Accept/Reject（Reject 调 fsApi.writeFile 回滚 original）、会话生命周期方法。
// 多会话并存：每个会话独立消息历史与 generating 状态，通知按 claudeSessionId 路由到对应 tab。

import { ref, computed, shallowRef } from 'vue'
import {
  aiApi,
  onAiMessage,
  onAiDiff,
  onAiCompleted,
  onAiError,
  onAiSessionClosed,
  onAiSessionCreated,
  onAiSettings,
  onAiPermissionDenied,
  type AiMessageEvent,
  type SessionMeta,
  type AiUsage,
} from '@/api/ai'
import { fsApi } from '@/api/fs'
import { emitViewAction } from '@/composables/useEventBus'

export interface AiChatMessage {
  role: 'user' | 'assistant'
  type: AiMessageEvent['type'] | 'user-text' | 'diff'
  content: unknown
  claudeSessionId?: string
  done?: boolean
  filePath?: string
  original?: string
  modified?: string
  accepted?: boolean | null
  /** 工具调用/工具结果/diff 卡片展开态（默认折叠，点击展开；大会话懒渲染用） */
  open?: boolean
}

/** 权限模式（前端展示名 <-> claude --permission-mode 参数）。
 *  bypassPermissions 跳过所有权限检查，选择时前端有确认弹窗；
 *  运行时切入 bypass 仅对以 bypass 启动的会话生效（CLI 约束，实测确认） */
export type AiPermissionMode = '默认' | 'Plan' | '接受编辑' | '绕过权限'
export const AI_MODE_ARG: Record<AiPermissionMode, string> = {
  '默认': 'default',
  Plan: 'plan',
  '接受编辑': 'acceptEdits',
  '绕过权限': 'bypassPermissions',
}
/** 反向映射：CLI 参数 -> 展示名（onSettings/listSessions 回读的权威值翻译） */
export const AI_MODE_LABEL: Record<string, AiPermissionMode> = {
  default: '默认',
  plan: 'Plan',
  acceptEdits: '接受编辑',
  bypassPermissions: '绕过权限',
}

/** 思考强度（claude --effort / /effort；空串 = auto/不传，CLI 默认） */
export type AiEffort = '' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** 新会话隔离模式：shared = 共享主工作区；worktree = 每会话独立 git worktree
 *  （防止多个 AI 会话并发修改项目时互相影响，改动经"合并"回到主分支） */
export type AiIsolation = 'shared' | 'worktree'

/** 会话设置（每会话一份；切 tab 回显，变更即经 ai/updateSettings 下发） */
export interface AiSessionSettings {
  model: string
  permissionMode: AiPermissionMode
  effort: AiEffort
}

// ── 模块级单例状态 ──

const sessions = ref<SessionMeta[]>([])
const rootPath = ref<string>('')
const messagesBySession = ref<Record<string, AiChatMessage[]>>({})
const generating = ref<Set<string>>(new Set()) // 生成中的 claudeSessionId
const errorBySession = ref<Record<string, string>>({})
const usageBySession = shallowRef<Record<string, AiUsage>>({})
/** 会话实际模型（init/set_model 回执回读，claude 解析 alias 后的真实值；
 *  自定义网关下 spawn 传 sonnet 实际跑的可能是别的模型，以此为准展示） */
const modelBySession = ref<Record<string, string>>({})
/** 每会话设置（spawn 快照 + updateSettings 最近值 + onSettings 权威修正） */
const settingsBySession = ref<Record<string, AiSessionSettings>>({})
/** 权限被拒提示（每会话最近一条；isWrite 预判建议切换的目标模式） */
export interface AiPermissionDenied {
  toolName: string
  message: string
  isWrite: boolean
}
const permissionDeniedBySession = ref<Record<string, AiPermissionDenied>>({})

// ── 新建会话默认设置（模块级单例：➕ 无活跃会话可继承时的兜底）──
const model = ref<string>('sonnet')
// 权限默认"绕过权限"：bypass 启动的会话运行时可自由双向切换（bypass <-> 其他模式，
// 实测确认 未公开的设计文档 §7.13），免去"普通会话想切 bypass 必须重建"的限制；
// 切回 bypass 时工具栏仍有确认弹窗作为安全减速带
const permissionMode = ref<AiPermissionMode>('绕过权限')
const effort = ref<AiEffort>('')
/** 新会话隔离模式（持久化到 localStorage；仅对新会话生效，存量会话不变） */
const isolationMode = ref<AiIsolation>(
  typeof localStorage !== 'undefined' && localStorage.getItem('ai.isolation') === 'worktree'
    ? 'worktree'
    : 'shared',
)
/** worktree 会话 diff 文本（查看改动对话框数据源；key = claudeSessionId） */
const worktreeDiffBySession = shallowRef<Record<string, string>>({})
// 会话 tab 视图状态（列表样式联动，与后端 s.active（进程运行）语义分离）：
// - openedSessionIds：main 区有对应 tab（橙色左边条）
// - activeSessionId：当前活跃 tab 的会话（列表选中背景）；切走/关闭 tab 还原
// - loadingBySession：openSession 正在拉历史消息（tab 内"加载中"提示）
const openedSessionIds = ref<Set<string>>(new Set())
const activeSessionId = ref<string>('')
const loadingBySession = ref<Set<string>>(new Set())
// 会话级操作（new/open/close/delete/rename/refresh）错误提示。
// key 为操作名（'newSession' / 'openSession' / ...），value 为最近一次错误信息。
// 空字符串表示无错误。onAiError 走 errorBySession（按 claudeSessionId 路由），与此处独立。
const opError = ref<Record<string, string>>({})

let subscribed = false

/** 用户主动调用 closeSession 关闭的会话：其后端 kill 子进程 -> stdout EOF -> onSessionClosed
 *  通知是设计的清理路径（reason="exited"），属预期行为，不应作为错误提示展示；
 *  仅非预期退出（崩溃等）才提示"会话已关闭" */
const intentionalCloses = new Set<string>()

/** 确保通知订阅只注册一次（多会话通知按 claudeSessionId 路由） */
export function ensureSubscribed() {
  if (subscribed) return
  subscribed = true

  onAiMessage((e) => {
    const list = messagesBySession.value[e.claudeSessionId] || (messagesBySession.value[e.claudeSessionId] = [])
    appendAssistant(list, e)
  })

  // 会话设置权威状态（init 携带 model+permissionMode / system status 携带切换后的
  // permissionMode / set_model 回执携带解析后模型名）：合并进每会话设置与实际模型展示。
  // model 为解析后的真实名（如 "sonnet (glm-5.3-flash[1M])"），只进 modelBySession
  // 展示层，不回写输入框值（输入框保持用户请求的 alias）
  onAiSettings((e) => {
    const sid = e.claudeSessionId
    if (e.model) modelBySession.value = { ...modelBySession.value, [sid]: e.model }
    if (e.permissionMode) {
      const label = AI_MODE_LABEL[e.permissionMode]
      if (label) {
        const cur = settingsBySession.value[sid]
        settingsBySession.value = {
          ...settingsBySession.value,
          [sid]: { ...(cur || defaultSettings()), permissionMode: label },
        }
      }
    }
  })

  // 工具被权限闸自动拒绝（headless 无弹窗）：记录供提示条展示补救入口。
  // 不算错误（轮次正常完成），与 errorBySession 分离
  onAiPermissionDenied((e) => {
    if (!e.claudeSessionId) return
    const toolName = e.toolName || ''
    permissionDeniedBySession.value = {
      ...permissionDeniedBySession.value,
      [e.claudeSessionId]: {
        toolName,
        message: e.message || '',
        // 写类工具被拒 -> 建议精准切 acceptEdits；其余 -> 建议 bypass
        isWrite: ['Edit', 'Write', 'NotebookEdit'].includes(toolName),
      },
    }
  })

  onAiDiff((e) => {
    const list = messagesBySession.value[e.claudeSessionId] || (messagesBySession.value[e.claudeSessionId] = [])
    list.push({
      role: 'assistant',
      type: 'diff',
      content: {},
      claudeSessionId: e.claudeSessionId,
      filePath: e.filePath,
      original: e.original,
      modified: e.modified,
      accepted: null,
      done: true,
    })
  })

  onAiCompleted(({ claudeSessionId, usage, interrupted }) => {
    usageBySession.value = { ...usageBySession.value, [claudeSessionId]: usage }
    generating.value.delete(claudeSessionId)
    generating.value = new Set(generating.value)
    markPendingDone(claudeSessionId)
    // interrupted：用户取消，不视为错误
    if (interrupted) {
      // no-op
    }
    // 会话首轮完成后，根据首条用户消息自动生成标题（覆盖默认"新会话"）。
    // 失败不阻塞主流程（仅记录警告）。
    void autoTitleFromFirstMessage(claudeSessionId)
  })

  onAiError(({ claudeSessionId, code, message }) => {
    errorBySession.value[claudeSessionId] = `错误 ${code}: ${message}`
    generating.value.delete(claudeSessionId)
    generating.value = new Set(generating.value)
  })

  onAiSessionClosed(({ claudeSessionId, reason }) => {
    generating.value.delete(claudeSessionId)
    generating.value = new Set(generating.value)
    const s = sessions.value.find((x) => x.claudeSessionId === claudeSessionId)
    if (s) s.active = false
    // 主动关闭的 EOF 通知是预期行为，不提示（delete 返回 true 即命中并消费标记）
    if (intentionalCloses.delete(claudeSessionId)) return
    // 非预期退出：提示用户会话已关闭，避免用户继续发消息但无反馈
    errorBySession.value[claudeSessionId] = `会话已关闭${reason ? `：${reason}` : ''}`
    errorBySession.value = { ...errorBySession.value }
  })

  // 会话创建广播（后端 newSession 落地后发出）：刷新列表并打开 tab。
  // 覆盖 titleBar 菜单"新建会话"等"裸 RPC"路径（其响应 claudeSessionId 无人消费）；
  // 工具栏 ➕ 路径自身也会刷新+开 tab，此处重复执行为幂等（tab 按会话 id 去重）。
  onAiSessionCreated(async ({ claudeSessionId }) => {
    if (!rootPath.value) return
    await refreshSessions()
    openSessionTab(claudeSessionId)
  })
}

/** 新建会话默认设置快照（当前全局默认值） */
function defaultSettings(): AiSessionSettings {
  return { model: model.value, permissionMode: permissionMode.value, effort: effort.value }
}

/** 从 SessionMeta 回填每会话设置（listSessions 输出；无记录回落全局默认） */
function settingsFromMeta(s: SessionMeta): AiSessionSettings {
  return {
    model: s.model || '',
    permissionMode: AI_MODE_LABEL[s.permissionMode || ''] || '默认',
    effort: (s.effort as AiEffort) || '',
  }
}

/** 流式文本/思考追加：同类型未完成且同流式块（blockIdx）则拼接，否则新增消息。
 *  blockIdx 来自 --include-partial-messages 的 content_block 下标——同一轮的
 *  两个 text 块（如工具调用前后各一段）下标不同，不误拼接到上一块。 */
function appendAssistant(list: AiChatMessage[], e: AiMessageEvent) {
  const last = list[list.length - 1]
  const blockIdx = (e.content as { blockIdx?: number } | null)?.blockIdx
  const lastBlockIdx = (last?.content as { blockIdx?: number } | null)?.blockIdx
  if (
    (e.type === 'text' || e.type === 'thinking') &&
    last &&
    last.role === 'assistant' &&
    last.type === e.type &&
    !last.done &&
    lastBlockIdx === blockIdx
  ) {
    const prev = (last.content as { text?: string }).text || ''
    const next = (e.content as { text?: string }).text || ''
    last.content = { text: prev + next, blockIdx }
  } else {
    list.push({
      role: 'assistant',
      type: e.type,
      content: e.content,
      claudeSessionId: e.claudeSessionId,
      done: false,
    })
  }
}

/** 轮次完成：把该会话所有未完成的 assistant 消息置 done。
 *  流式增量按块分多条消息（blockIdx），仅置最后一条会让中间块停留在
 *  "流式原文"渲染（不走 markdown），故整轮收尾。 */
function markPendingDone(claudeSessionId: string) {
  const list = messagesBySession.value[claudeSessionId]
  if (!list) return
  for (const m of list) {
    if (m.role === 'assistant' && !m.done) m.done = true
  }
}

/**
 * 会话首轮完成后根据首条用户消息自动生成标题。
 * - 仅当当前 title 为"新会话"或空时触发（用户已手动改名则跳过）
 * - 取首条 user-text 消息前 30 个字符（去首尾空白，单行化）
 * - 失败仅记录警告，不阻塞主流程
 */
async function autoTitleFromFirstMessage(claudeSessionId: string) {
  const current = sessions.value.find((s) => s.claudeSessionId === claudeSessionId)
  if (!current) return
  // 仅默认标题才自动改名（已手动改名则保留）：
  // - 后端 newSession 默认 "新会话"
  // - 后端 listSessions 兜底 "会话 {id前8位}"
  // - mock 默认 "新会话 N"
  // 用前缀匹配覆盖三种默认形态
  const isDefaultTitle =
    !current.title ||
    current.title === '新会话' ||
    current.title.startsWith('新会话 ') ||
    current.title.startsWith('会话 ')
  if (!isDefaultTitle) return

  const list = messagesBySession.value[claudeSessionId]
  if (!list || list.length === 0) return
  const firstUser = list.find((m) => m.role === 'user' && m.type === 'user-text')
  if (!firstUser) return
  const rawText = ((firstUser.content as { text?: string })?.text || '').trim()
  if (!rawText) return

  // 单行化 + 截断到 30 字符
  const title = rawText.replace(/\s+/g, ' ').slice(0, 30) + (rawText.length > 30 ? '…' : '')
  if (!title || title === '新会话') return

  try {
    await aiApi.renameSession(claudeSessionId, rootPath.value, title)
    current.title = title
    // 重发 openSessionTab 携带新 title，触发 App.vue 更新已打开 tab 的标题
    // （直接 emitViewAction 而非调 openSessionTab：避免重置 opened/active 视图状态的副作用）
    emitViewAction({
      viewId: 'ai-assistant',
      action: 'open',
      params: { claudeSessionId, title },
    })
  } catch (e) {
    console.warn('[AI] autoTitle failed:', e)
  }
}

/** 刷新会话列表（模块级：onSessionCreated 通知处理与 useAi() 内部共用） */
async function refreshSessions() {
  if (!rootPath.value) return
  try {
    const { sessions: s } = await aiApi.listSessions(rootPath.value)
    sessions.value = s
    // 回填每会话设置（切 tab 回显用）；已有更新值（onSettings/乐观值）不覆盖
    const next = { ...settingsBySession.value }
    for (const item of s) {
      if (!next[item.claudeSessionId]) next[item.claudeSessionId] = settingsFromMeta(item)
    }
    settingsBySession.value = next
    opError.value = { ...opError.value, refreshSessions: '' }
  } catch (err: any) {
    const msg = err?.message ? `错误 ${err.code ?? ''}: ${err.message}` : String(err)
    opError.value = { ...opError.value, refreshSessions: msg }
    console.error('[AI] refreshSessions failed:', err)
  }
}

/** 打开会话对应 main tab（模块级：onSessionCreated 通知处理与 useAi() 内部共用） */
function openSessionTab(claudeSessionId: string) {
  // tab 视图状态：打开即入 opened（橙条）并成为当前活跃会话（选中背景）
  openedSessionIds.value = new Set([...openedSessionIds.value, claudeSessionId])
  activeSessionId.value = claudeSessionId
  const s = sessions.value.find((x) => x.claudeSessionId === claudeSessionId)
  emitViewAction({
    viewId: 'ai-assistant',
    action: 'open',
    params: { claudeSessionId, title: s?.title },
  })
}

export function useAi() {
  async function newSession() {
    if (!rootPath.value) {
      opError.value = { ...opError.value, newSession: '未打开工作区（rootPath 为空），请先在项目面板打开文件夹' }
      console.error('[AI] newSession aborted: rootPath is empty')
      return
    }
    ensureSubscribed()
    // 继承当前活跃会话的设置（无活跃会话回落全局默认）：新会话与正在用的一致，
    // 避免"工具栏看着 bypass、新会话却默默用默认权限"的意外
    const inherit = activeSessionId.value ? settingsBySession.value[activeSessionId.value] : undefined
    const spawnSettings: AiSessionSettings = inherit || defaultSettings()
    try {
      const modelArg = spawnSettings.model.trim()
      const { claudeSessionId } = await aiApi.newSession(
        rootPath.value,
        undefined,
        modelArg || undefined,
        AI_MODE_ARG[spawnSettings.permissionMode],
        spawnSettings.effort || undefined,
        isolationMode.value,
      )
      opError.value = { ...opError.value, newSession: '' }
      settingsBySession.value = { ...settingsBySession.value, [claudeSessionId]: { ...spawnSettings, model: modelArg } }
      // onSessionCreated 通知也会刷新+开 tab（幂等）；此处先返回前手动执行一遍，
      // 让 ➕ 点击路径不依赖通知往返时序
      await refreshSessions()
      openSessionTab(claudeSessionId)
    } catch (err: any) {
      const msg = err?.message ? `错误 ${err.code ?? ''}: ${err.message}` : String(err)
      opError.value = { ...opError.value, newSession: msg }
      console.error('[AI] newSession failed:', err)
    }
  }

  /** 会话内即时切换设置（ai/updateSettings，无需重建会话）：
   *  - model/permissionMode 非乐观——等权威事件 ai/onSettings 回读后 UI 才变
   *    （control 往返极快；被拒时 ai/onError 会话错误条给出原因，UI 保持原值）；
   *  - effort 乐观更新——/effort 为本地命令无权威事件，失败（如生成中 NotIdle）回滚 */
  async function updateSessionSettings(
    claudeSessionId: string,
    patch: { model?: string; permissionMode?: AiPermissionMode; effort?: AiEffort },
  ) {
    const cur = settingsBySession.value[claudeSessionId] || defaultSettings()
    if (patch.effort !== undefined) {
      settingsBySession.value = {
        ...settingsBySession.value,
        [claudeSessionId]: { ...cur, effort: patch.effort },
      }
    }
    try {
      await aiApi.updateSettings(claudeSessionId, {
        model: patch.model,
        permissionMode: patch.permissionMode !== undefined ? AI_MODE_ARG[patch.permissionMode] : undefined,
        effort: patch.effort !== undefined ? patch.effort || undefined : undefined,
      })
    } catch (err: any) {
      if (patch.effort !== undefined) {
        settingsBySession.value = { ...settingsBySession.value, [claudeSessionId]: cur }
      }
      const msg = err?.message ? `设置切换失败 ${err.code ?? ''}: ${err.message}` : `设置切换失败: ${err}`
      errorBySession.value[claudeSessionId] = msg
      errorBySession.value = { ...errorBySession.value }
      console.error('[AI] updateSettings failed:', err)
    }
  }

  async function openSession(claudeSessionId: string) {
    ensureSubscribed()
    // 1. 先开 tab（立即响应）：大 jsonl 的 getMessages 可能数百 ms，
    //    先让 tab 出现 + tab 内显示"加载中"，数据异步填充（用户反馈体验问题）
    openSessionTab(claudeSessionId)
    loadingBySession.value = new Set([...loadingBySession.value, claudeSessionId])
    try {
      await aiApi.resumeSession(claudeSessionId, rootPath.value)
      opError.value = { ...opError.value, openSession: '' }
      // 重开成功：清除残留的会话级错误（如上次退出留下的"会话已关闭：exited"）与失效的主动关闭标记
      intentionalCloses.delete(claudeSessionId)
      if (errorBySession.value[claudeSessionId]) {
        delete errorBySession.value[claudeSessionId]
        errorBySession.value = { ...errorBySession.value }
      }
      // resume touch 了 lastActiveAt，后台刷新列表（不阻塞 tab 内容加载）
      refreshSessions().catch(() => {})
      // 2. 拉取历史消息填充 messagesBySession（重新登录后恢复历史对话）
      //    仅当本地无缓存时拉取，避免覆盖正在进行的流式消息
      if (!messagesBySession.value[claudeSessionId] || messagesBySession.value[claudeSessionId].length === 0) {
        try {
          const { messages } = await aiApi.getMessages(claudeSessionId, rootPath.value)
          messagesBySession.value[claudeSessionId] = messages.map((m) => ({
            role: m.role,
            type: m.type as AiChatMessage['type'],
            content: m.content,
            claudeSessionId,
            done: m.done ?? true,
          }))
        } catch (e) {
          console.warn('[AI] getMessages failed:', e)
        }
      }
    } catch (err: any) {
      const msg = err?.message ? `错误 ${err.code ?? ''}: ${err.message}` : String(err)
      opError.value = { ...opError.value, openSession: msg }
      console.error('[AI] openSession failed:', err)
    } finally {
      loadingBySession.value.delete(claudeSessionId)
      loadingBySession.value = new Set(loadingBySession.value)
    }
  }

  /** 关闭会话对应的 main tab（closeSession/deleteSession 成功后调用；
   *  tabId 规则 = `ai-assistant:{claudeSessionId}`，与 openSessionTab 对应） */
  function closeSessionTab(claudeSessionId: string) {
    openedSessionIds.value.delete(claudeSessionId)
    openedSessionIds.value = new Set(openedSessionIds.value)
    if (activeSessionId.value === claudeSessionId) activeSessionId.value = ''
    emitViewAction({
      viewId: 'ai-assistant',
      action: 'close',
      params: { claudeSessionId },
    })
  }

  /** 用户在 tab 栏点 × 关闭 AI 会话 tab（App.vue closeMainTab 联动）：
   *  仅清 tab 视图状态（橙条熄灭），不动会话进程（绿点不变，与关闭会话区分） */
  function onTabClosed(claudeSessionId: string) {
    openedSessionIds.value.delete(claudeSessionId)
    openedSessionIds.value = new Set(openedSessionIds.value)
    // active 的还原由 AiAssistantView watch(claudeSessionId) 自动完成（data 变 null -> ''）
  }

  /** 当前活跃 tab 的会话变化（AiAssistantView watch data.claudeSessionId 联动；
   *  切到 AI tab -> 对应 id；切走/关闭 -> ''，列表选中背景随还原） */
  function setActiveSession(claudeSessionId: string) {
    activeSessionId.value = claudeSessionId
  }

  /** 工作区切换/关闭（App.vue resetMainToWelcome）：AI tab 全部关闭，清 tab 视图状态 */
  function clearTabs() {
    openedSessionIds.value = new Set()
    activeSessionId.value = ''
  }

  async function send(claudeSessionId: string, message: string, mentions?: string[]) {
    if (generating.value.has(claudeSessionId)) return
    ensureSubscribed()
    const list =
      messagesBySession.value[claudeSessionId] || (messagesBySession.value[claudeSessionId] = [])
    list.push({ role: 'user', type: 'user-text', content: { text: message }, claudeSessionId })
    generating.value.add(claudeSessionId)
    generating.value = new Set(generating.value)
    try {
      await aiApi.sendMessage(claudeSessionId, message, mentions)
    } catch (err: any) {
      generating.value.delete(claudeSessionId)
      generating.value = new Set(generating.value)
      // 回滚乐观推入的用户消息（避免消息挂在对话框无响应）
      const idx = list.findIndex(
        (m) => m.role === 'user' && m.type === 'user-text' && (m.content as { text?: string })?.text === message,
      )
      if (idx >= 0) list.splice(idx, 1)
      // 设置错误提示（不静默吞掉），让用户看到为什么"不工作"
      const msg = err?.message ? `发送失败 ${err.code ?? ''}: ${err.message}` : `发送失败: ${err}`
      errorBySession.value[claudeSessionId] = msg
      errorBySession.value = { ...errorBySession.value }
    }
  }

  async function cancel(claudeSessionId: string) {
    if (!generating.value.has(claudeSessionId)) return
    await aiApi.cancel(claudeSessionId)
  }

  /** 切换新会话隔离模式（持久化；仅影响之后新建的会话） */
  function setIsolation(m: AiIsolation) {
    isolationMode.value = m
    if (typeof localStorage !== 'undefined') localStorage.setItem('ai.isolation', m)
  }

  /** 查看 worktree 会话改动：拉 diff 存入状态并打开对话框 */
  async function openWorktreeDiff(claudeSessionId: string) {
    if (!rootPath.value) return
    try {
      const { diff } = await aiApi.worktreeDiff(claudeSessionId, rootPath.value)
      worktreeDiffBySession.value = { ...worktreeDiffBySession.value, [claudeSessionId]: diff }
      opError.value = { ...opError.value, worktreeDiff: '' }
      // singleton 对话框已开时 open 不会刷新 params：先 close 再 open
      emitViewAction({ viewId: 'ai-worktree-diff-dialog', action: 'close' })
      emitViewAction({
        viewId: 'ai-worktree-diff-dialog',
        action: 'open',
        target: 'dialog',
        params: { claudeSessionId },
      })
    } catch (err: any) {
      const msg = err?.message ? `错误 ${err.code ?? ''}: ${err.message}` : String(err)
      opError.value = { ...opError.value, worktreeDiff: msg }
      console.error('[AI] worktreeDiff failed:', err)
    }
  }

  /** 权限被拒后的补救：切换模式并注入重试指令（成功后清除提示条） */
  async function approveAndRetry(claudeSessionId: string, mode: 'acceptEdits' | 'bypassPermissions') {
    try {
      await aiApi.approveAndRetry(claudeSessionId, mode)
      dismissPermissionDenied(claudeSessionId)
      opError.value = { ...opError.value, approveAndRetry: '' }
    } catch (err: any) {
      const msg = err?.message ? `错误 ${err.code ?? ''}: ${err.message}` : String(err)
      opError.value = { ...opError.value, approveAndRetry: msg }
      console.error('[AI] approveAndRetry failed:', err)
    }
  }

  /** 忽略权限拒绝提示 */
  function dismissPermissionDenied(claudeSessionId: string) {
    if (!permissionDeniedBySession.value[claudeSessionId]) return
    const next = { ...permissionDeniedBySession.value }
    delete next[claudeSessionId]
    permissionDeniedBySession.value = next
  }

  /** 合并 worktree 分支到主工作区当前分支。
   *  返回 {ok, conflict?}：conflict 非空 = 后端报 -32081 冲突（已自动复原），
   *  值为冲突文件列表——调用方弹确认后带 conflictStrategy 重试一键解决 */
  async function mergeWorktree(
    claudeSessionId: string,
    conflictStrategy?: 'ours' | 'theirs',
  ): Promise<{ ok: boolean; conflict?: string }> {
    if (!rootPath.value) return { ok: false }
    try {
      await aiApi.mergeWorktree(claudeSessionId, rootPath.value, conflictStrategy)
      opError.value = { ...opError.value, mergeWorktree: '' }
      await refreshSessions()
      return { ok: true }
    } catch (err: any) {
      if (err?.code === -32081) {
        return { ok: false, conflict: String(err.message || '').replace(/^merge conflict:?\s*/, '') }
      }
      const msg = err?.message ? `错误 ${err.code ?? ''}: ${err.message}` : String(err)
      opError.value = { ...opError.value, mergeWorktree: msg }
      console.error('[AI] mergeWorktree failed:', err)
      return { ok: false }
    }
  }

  async function closeSession(claudeSessionId: string) {
    try {
      // 标记主动关闭：kill 进程后 EOF 触发的 onSessionClosed 不再作为错误提示
      intentionalCloses.add(claudeSessionId)
      await aiApi.closeSession(claudeSessionId)
      opError.value = { ...opError.value, closeSession: '' }
      // 联动关闭该会话在 main 区的 tab（会话进程已终止，tab 留着无意义）
      closeSessionTab(claudeSessionId)
      await refreshSessions()
    } catch (err: any) {
      intentionalCloses.delete(claudeSessionId)
      opError.value = { ...opError.value, closeSession: `错误 ${err?.code ?? ''}: ${err?.message ?? err}` }
      console.error('[AI] closeSession failed:', err)
    }
  }

  async function deleteSession(claudeSessionId: string) {
    try {
      await aiApi.deleteSession(claudeSessionId, rootPath.value)
      delete messagesBySession.value[claudeSessionId]
      opError.value = { ...opError.value, deleteSession: '' }
      // 会话已删，联动关闭对应 tab
      closeSessionTab(claudeSessionId)
      await refreshSessions()
    } catch (err: any) {
      opError.value = { ...opError.value, deleteSession: `错误 ${err?.code ?? ''}: ${err?.message ?? err}` }
      console.error('[AI] deleteSession failed:', err)
    }
  }

  async function renameSession(claudeSessionId: string, title: string) {
    try {
      await aiApi.renameSession(claudeSessionId, rootPath.value, title)
      opError.value = { ...opError.value, renameSession: '' }
      await refreshSessions()
      // 重发 openSessionTab 携带新 title，触发 App.vue 更新已打开 tab 的标题
      openSessionTab(claudeSessionId)
    } catch (err: any) {
      opError.value = { ...opError.value, renameSession: `错误 ${err?.code ?? ''}: ${err?.message ?? err}` }
      console.error('[AI] renameSession failed:', err)
    }
  }

  function clearMessages(claudeSessionId: string) {
    messagesBySession.value[claudeSessionId] = []
  }

  function acceptDiff(claudeSessionId: string, index: number) {
    const list = messagesBySession.value[claudeSessionId]
    if (list) list[index].accepted = true
  }

  async function rejectDiff(claudeSessionId: string, index: number) {
    const list = messagesBySession.value[claudeSessionId]
    if (!list) return
    const msg = list[index]
    if (!msg.filePath || msg.original == null) return
    await fsApi.writeFile(msg.filePath, msg.original)
    msg.accepted = false
  }

  function isGenerating(claudeSessionId: string) {
    return generating.value.has(claudeSessionId)
  }

  /** openSession 拉历史中（tab 内加载提示用） */
  function isLoading(claudeSessionId: string) {
    return loadingBySession.value.has(claudeSessionId)
  }

  /** 登出重置：清空模块级单例状态（会话列表/消息/生成态/错误）。
   *  模块级 ref 跨登录存活，不清理则重登（尤其换账号）后残留上次的会话列表与对话内容
   *  （refreshSessions 因 rootPath 为空提前返回，旧 sessions 直接显示）。
   *  模型/权限/思考强度是工具栏偏好而非用户数据，跨登录保留。 */
  function resetState() {
    rootPath.value = ''
    sessions.value = []
    messagesBySession.value = {}
    generating.value = new Set()
    errorBySession.value = {}
    usageBySession.value = {}
    modelBySession.value = {}
    settingsBySession.value = {}
    worktreeDiffBySession.value = {}
    permissionDeniedBySession.value = {}
    opError.value = {}
    openedSessionIds.value = new Set()
    activeSessionId.value = ''
    loadingBySession.value = new Set()
    intentionalCloses.clear()
  }

  function messagesOf(claudeSessionId: string) {
    return computed(() => messagesBySession.value[claudeSessionId] || [])
  }

  return {
    sessions,
    rootPath,
    messagesBySession,
    generating,
    errorBySession,
    opError,
    usageBySession,
    modelBySession,
    settingsBySession,
    openedSessionIds,
    activeSessionId,
    loadingBySession,
    model,
    permissionMode,
    effort,
    isolationMode,
    setIsolation,
    worktreeDiffBySession,
    permissionDeniedBySession,
    approveAndRetry,
    dismissPermissionDenied,
    ensureSubscribed,
    refreshSessions,
    newSession,
    updateSessionSettings,
    openWorktreeDiff,
    mergeWorktree,
    openSession,
    send,
    cancel,
    closeSession,
    deleteSession,
    renameSession,
    clearMessages,
    acceptDiff,
    rejectDiff,
    isGenerating,
    isLoading,
    messagesOf,
    onTabClosed,
    setActiveSession,
    clearTabs,
    setRootPath: (p: string) => {
      rootPath.value = p
    },
    resetState,
  }
}
