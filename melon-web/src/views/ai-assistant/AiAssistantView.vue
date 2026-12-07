<template>
  <div class="ai-assistant-view" :data-claude-session-id="claudeSessionId">
    <template v-if="claudeSessionId">
      <!-- 会话级错误提示（发送失败/会话已关闭/onError），点击消除 -->
      <div v-if="sessionError" class="session-error-bar" @click="dismissError">
        <span class="session-error-icon">⚠</span>
        <span class="session-error-text">{{ sessionError }}</span>
        <span class="session-error-dismiss">✕</span>
      </div>
      <!-- 权限拒绝提示条：headless 下需审批工具被 CLI 立即自动拒绝（无弹窗通道），
           提供模式切换+重试的补救入口；写类建议精准切"接受编辑"，其余建议"绕过权限" -->
      <div v-if="permissionDenied" class="perm-denied-bar">
        <span class="pd-icon">⛔</span>
        <span class="pd-text">
          <b>{{ permissionDenied.toolName }}</b> 被权限拒绝：{{ permissionDenied.message }}
        </span>
        <button class="pd-btn primary" @click="onApproveRetry" :disabled="isGenerating(claudeSessionId)">
          {{ permissionDenied.isWrite ? '切到接受编辑并重试' : '切到绕过权限并重试' }}
        </button>
        <button class="pd-btn" @click="dismissPermissionDenied(claudeSessionId)">忽略</button>
      </div>
      <div class="ai-messages" ref="messagesEl">
        <template v-for="(msg, i) in messages" :key="i">
          <!-- 用户消息 -->
          <div v-if="msg.role === 'user'" class="msg msg-user">
            <div class="bubble">{{ msgText(msg) }}</div>
          </div>

          <!-- 助手文本：markdown 渲染（流式拼接中显示原文 + 末尾光标，完成后渲染）。
               链接点击经 onMdClick 拦截（阻止默认导航——Electron 下 file:// 同窗
               导航会把整个应用导航走，界面黑屏且无法恢复） -->
          <div v-else-if="msg.type === 'text'" class="msg msg-assistant">
            <template v-if="msg.done">
              <div class="md-body" v-html="renderMarkdown(msg)" @click="onMdClick"></div>
            </template>
            <template v-else>
              <span class="stream-text">{{ msgText(msg) }}</span>
              <span v-if="i === messages.length - 1" class="cursor">▋</span>
            </template>
          </div>

          <!-- 思考过程（默认折叠 + 体 v-if 懒渲染；markdown 渲染，链接同 onMdClick 拦截） -->
          <details
            v-else-if="msg.type === 'thinking'"
            class="msg msg-thinking"
            @toggle="onDetailsToggle(msg, $event)"
          >
            <summary><span class="coll-toggle">{{ msg.open ? '▾' : '▸' }}</span>💭 思考过程</summary>
            <div v-if="msg.open" class="md-body thinking-body" v-html="renderMarkdown(msg)" @click="onMdClick"></div>
          </details>

          <!-- 工具调用（默认折叠：大 input 的 stringify 与 DOM 惰性化，展开才渲染；
               input 为 JSON —— 语法高亮着色） -->
          <div v-else-if="msg.type === 'tool_use'" class="msg msg-tool-use">
            <details class="tool-card" @toggle="onDetailsToggle(msg, $event)">
              <summary class="tool-name">
                <span class="coll-toggle">{{ msg.open ? '▾' : '▸' }}</span>🔧 {{ msgToolName(msg) }}
              </summary>
              <pre v-if="msg.open" class="tool-input" v-html="renderToolInput(msg)"></pre>
            </details>
          </div>

          <!-- 工具结果（默认折叠，体 v-if 惰性——大结果文本不渲染；
               JSON → 语法高亮，markdown 强特征 → md 渲染，否则等宽纯文本） -->
          <details
            v-else-if="msg.type === 'tool_result'"
            class="msg msg-tool-result"
            @toggle="onDetailsToggle(msg, $event)"
          >
            <summary><span class="coll-toggle">{{ msg.open ? '▾' : '▸' }}</span>📋 工具结果</summary>
            <div v-if="msg.open" class="tool-result-body" v-html="renderToolResult(msg)" @click="onMdClick"></div>
          </details>

          <!-- diff split（默认折叠：LCS 惰性计算；未决 accepted===null 的活跃 diff 始终展开） -->
          <div
            v-else-if="msg.type === 'diff'"
            class="msg msg-diff"
            :class="{ accepted: msg.accepted === true, rejected: msg.accepted === false }"
          >
            <div class="diff-header">
              <span class="diff-path" @click="msg.open = !msg.open">
                <span class="coll-toggle">{{ diffOpen(msg) ? '▾' : '▸' }}</span>📝 {{ msg.filePath }}
              </span>
              <div v-if="msg.accepted === null" class="diff-actions">
                <button class="btn-accept" @click="acceptDiff(claudeSessionId, i)">Accept</button>
                <button class="btn-reject" @click="rejectDiff(claudeSessionId, i)">Reject</button>
              </div>
              <span v-else-if="msg.accepted === true" class="diff-status accepted">已接受</span>
              <span v-else-if="msg.accepted === false" class="diff-status rejected">已拒绝并回滚</span>
            </div>
            <!-- 展开才计算/渲染（LCS 惰性）：未决活跃 diff 始终展开 -->
            <div v-if="diffOpen(msg)" class="diff-split">
              <div class="diff-col">
                <div class="diff-col-title">原文</div>
                <div
                  v-for="(line, idx) in getDiff(msg).left"
                  :key="'l' + idx"
                  class="diff-line"
                  :class="line.type"
                >{{ line.text || ' ' }}</div>
              </div>
              <div class="diff-col">
                <div class="diff-col-title">修改</div>
                <div
                  v-for="(line, idx) in getDiff(msg).right"
                  :key="'r' + idx"
                  class="diff-line"
                  :class="line.type"
                >{{ line.text || ' ' }}</div>
              </div>
            </div>
          </div>
        </template>
        <div v-if="isLoading(claudeSessionId)" class="msg-empty">正在加载会话历史…</div>
        <div v-else-if="!messages.length" class="msg-empty">开始与 Claude 对话…</div>
        <!-- 生成中状态行：发送后到事件流到达之间的静默期反馈（活动摘要 + 计时） -->
        <div v-if="isGenerating(claudeSessionId)" class="msg-generating">
          <span class="g-spinner" />
          <span class="g-label">{{ activityLabel }}</span>
          <span class="g-elapsed">{{ elapsedSec }}s</span>
        </div>
      </div>

      <!-- 悬浮输入卡片 -->
      <div class="ai-input">
        <div class="input-card">
          <textarea
            ref="inputEl"
            v-model="input"
            rows="1"
            @keydown.enter.exact.prevent="doSend"
            @input="onInput"
            placeholder="描述任务，/ 用命令，@ 引用文件，回车发送…"
            :disabled="isGenerating(claudeSessionId)"
          />
          <div class="input-toolbar">
            <button class="tool-btn" @click="addFile" title="添加文件">📎<span>添加</span></button>
            <button class="tool-btn" @click="insertText('@')" title="@ 引用文件">@<span>引用</span></button>
            <button class="tool-btn" @click="insertText('/')" title="斜杠命令">/<span>命令</span></button>
            <span class="tool-divider" />
            <!-- 模型：别名快捷项 + 自由输入完整模型 ID（datalist）；清空 = 会话默认 -->
            <input
              class="tool-model"
              list="ai-model-options"
              v-model="sessModel"
              title="模型：别名（sonnet/opus）或完整模型 ID，清空则会话默认；修改对本会话即时生效"
              placeholder="模型"
            />
            <datalist id="ai-model-options">
              <option value="sonnet" />
              <option value="opus" />
              <option value="haiku" />
            </datalist>
            <select
              class="tool-select"
              v-model="sessEffort"
              title="思考强度（/effort，会话内即时生效）"
              :disabled="isGenerating(claudeSessionId)"
            >
              <option value="">强度·默认</option>
              <option value="low">强度·低</option>
              <option value="medium">强度·中</option>
              <option value="high">强度·高</option>
              <option value="xhigh">强度·超高</option>
              <option value="max">强度·最大</option>
            </select>
            <select class="tool-select" v-model="sessPermission" title="权限模式（会话内即时生效）。注意：无弹窗审批通道——被闸工具由 CLI 立即自动拒绝，经提示条切换模式重试">
              <option value="默认" title="读类工具与安全命令直接执行；文件写入与复杂命令将被自动拒绝（无弹窗补救，经提示条可切模式重试）">默认</option>
              <option value="Plan" title="只读规划模式，不做任何修改">Plan</option>
              <option value="接受编辑" title="文件编辑自动允许；Bash 等其他需审批工具仍会被自动拒绝">接受编辑</option>
              <option value="绕过权限" title="全部放行（跳过所有权限确认），仅建议可信环境使用">绕过权限</option>
            </select>
            <!-- 会话实际模型（init 事件回读：自定义网关下 alias 会解析为别的模型） -->
            <span v-if="actualModel" class="tool-info" :title="`会话实际模型：${actualModel}`">🧠 {{ actualModel }}</span>
            <span v-if="lastUsageText" class="tool-info" title="最近一轮 token 用量">{{ lastUsageText }}</span>
            <button
              v-if="!isGenerating(claudeSessionId)"
              class="btn-send"
              @click="doSend"
              :disabled="!input.trim()"
            >发送 ⏎</button>
            <button v-else class="btn-cancel" @click="cancel(claudeSessionId)">停止</button>
          </div>
          <!-- @ 引用候选浮层 -->
          <div class="mention-hint" v-if="showMention">
            <div v-for="f in mentionCandidates" :key="f" @click="insertMention(f)">📄 {{ f }}</div>
          </div>
        </div>
      </div>
    </template>

    <!-- 无会话选中（不应发生：tab 仅由 openSessionTab 带 claudeSessionId 打开） -->
    <div v-else class="no-session">请从左侧「AI 会话」侧栏选择或新建会话</div>
  </div>
</template>

<script setup lang="ts">
// AI 助手主区域（main，singleton:false，每会话一个 tab）
//
// 设计依据：未公开的设计文档 §4.2
//
// ★ claudeSessionId 来源：MainView 为每个 viewId 渲染单一组件实例，通过 :data prop 传递当前活跃 tab 的
//   params（与 EditorView 接收 filePath 同模式，见 MainView.vue / useModelManager.getViewData）。
//   故用 defineProps<{ data?: { claudeSessionId?: string } }>() 接收，而非设计文档字面的
//   defineProps<{ claudeSessionId: string }>()。切换 tab 时 data 变化，claudeSessionId 为 computed 响应。

import { ref, computed, nextTick, watch, onMounted, onUnmounted } from 'vue'
import { useAi, type AiPermissionMode, type AiEffort } from '@/composables/useAi'
import { onPanelAction, emitViewAction } from '@/composables/useEventBus'
import { resolveViewId } from '@/composables/useIntentRouting'
import { confirmDialog, promptDialog } from '@/composables/useConfirmDialog'
import { diffLines, type DiffLine } from '@/utils/diff'
import type { AiChatMessage } from '@/composables/useAi'

const props = defineProps<{
  data?: { claudeSessionId?: string } | null
}>()

const {
  messagesBySession,
  errorBySession,
  isGenerating,
  isLoading,
  setActiveSession,
  rootPath,
  send,
  cancel,
  clearMessages,
  acceptDiff,
  rejectDiff,
  model,
  permissionMode,
  effort,
  modelBySession,
  settingsBySession,
  usageBySession,
  updateSessionSettings,
  permissionDeniedBySession,
  approveAndRetry,
  dismissPermissionDenied,
} = useAi()

const claudeSessionId = computed(() => props.data?.claudeSessionId || '')
const messages = computed(() => messagesBySession.value[claudeSessionId.value] || [])
const sessionError = computed(() => errorBySession.value[claudeSessionId.value] || '')

// ── 每会话设置绑定：get 取该会话设置（切 tab 回显真实值），set 经 ai/updateSettings
//    会话内即时生效（model/权限走 control_request，思考强度走 /effort；均无需重建会话）。
//    model/权限非乐观：权威事件 ai/onSettings 回读后 UI 才变（control 往返极快，
//    被拒时 ai/onError 错误条给出原因，UI 保持原值）──
const sessSettings = computed(() => settingsBySession.value[claudeSessionId.value])

const sessModel = computed({
  get: () => sessSettings.value?.model ?? model.value,
  set: (v: string) => {
    const sid = claudeSessionId.value
    if (sid) void updateSessionSettings(sid, { model: v })
  },
})

const sessEffort = computed({
  get: () => sessSettings.value?.effort ?? effort.value,
  set: (v: string) => {
    const sid = claudeSessionId.value
    if (sid) void updateSessionSettings(sid, { effort: v as AiEffort })
  },
})

const sessPermission = computed({
  get: () => sessSettings.value?.permissionMode ?? permissionMode.value,
  set: async (m: AiPermissionMode) => {
    const sid = claudeSessionId.value
    if (!sid) return
    // 切入"绕过权限"需确认；取消则不写入底层状态（select 视觉自动回弹原值）
    if (m === '绕过权限' && sessPermission.value !== '绕过权限') {
      const ok = await confirmDialog({
        title: '绕过权限模式',
        message: '将向当前会话下发 bypassPermissions，Claude 将跳过所有权限确认（含 shell 命令与文件写入）。',
        hint: 'Melon 会话均以 bypass 基座启动，运行中可随时切换/切回；仅建议在可信项目或隔离环境中开启。',
        confirmText: '继续切换',
      })
      if (!ok) return
    }
    void updateSessionSettings(sid, { permissionMode: m })
  },
})

/** 会话实际模型（init/set_model 回执回读；工具栏输入的是请求值，
 *  自定义网关下 sonnet/opus 等 alias 可能解析为完全不同的模型） */
const actualModel = computed(() => modelBySession.value[claudeSessionId.value] || '')

/** 最近一轮 token 用量（onCompleted usage；字段兼容 camelCase/snake_case） */
const lastUsageText = computed(() => {
  const u = usageBySession.value[claudeSessionId.value]
  if (!u) return ''
  const i = u.inputTokens ?? u.input_tokens
  const o = u.outputTokens ?? u.output_tokens
  if (i == null && o == null) return ''
  return `↑${i ?? 0} ↓${o ?? 0} tok`
})

// ── 权限拒绝提示（该会话最近一条）──
const permissionDenied = computed(() => permissionDeniedBySession.value[claudeSessionId.value])

/** 补救动作：写类精准切 acceptEdits，其余切 bypass（bypass 有确认弹窗） */
async function onApproveRetry() {
  const d = permissionDenied.value
  const sid = claudeSessionId.value
  if (!d || !sid) return
  if (!d.isWrite) {
    const ok = await confirmDialog({
      title: '切换到绕过权限并重试',
      message: `将把会话切换为 bypassPermissions 并让 Claude 重试 ${d.toolName}，之后本会话内所有工具调用均放行。`,
      hint: '仅建议在可信项目或隔离环境中使用。',
      confirmText: '切换并重试',
    })
    if (!ok) return
  }
  approveAndRetry(sid, d.isWrite ? 'acceptEdits' : 'bypassPermissions')
}

// ── 生成中状态行：计时 + 活动摘要 ──
// 发送后到首个流事件之间（模型启动/网络/首块生成）是纯静默期，
// 计时让用户确认"正在工作"；活动摘要随事件流推进（思考/工具/输出）
const elapsedSec = ref(0)
let genTimer: ReturnType<typeof setInterval> | null = null
const generatingNow = computed(() => !!claudeSessionId.value && isGenerating(claudeSessionId.value))

function stopGenTimer() {
  if (genTimer) {
    clearInterval(genTimer)
    genTimer = null
  }
  elapsedSec.value = 0
}

watch(
  generatingNow,
  (g) => {
    if (g) {
      stopGenTimer()
      genTimer = setInterval(() => {
        elapsedSec.value++
      }, 1000)
    } else {
      stopGenTimer()
    }
  },
  { immediate: true },
)

/** 活动摘要：本轮（最后一条 user 之后）最后一条 assistant 消息的形态 */
const activityLabel = computed(() => {
  const list = messages.value
  let lastUser = -1
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].role === 'user') {
      lastUser = i
      break
    }
  }
  const round = list.slice(lastUser + 1)
  if (!round.length) return '正在思考…'
  const last = round[round.length - 1]
  if (last.type === 'tool_use') return `正在调用工具 ${(last.content as { name?: string })?.name || ''}…`
  if (last.type === 'tool_result') return '正在处理工具结果…'
  if (last.type === 'thinking') return '深度思考中…'
  if (last.type === 'text') return '正在生成回复…'
  return '正在思考…'
})

function dismissError() {
  errorBySession.value = { ...errorBySession.value, [claudeSessionId.value]: '' }
}

const input = ref('')
const inputEl = ref<HTMLTextAreaElement | null>(null)
const messagesEl = ref<HTMLElement | null>(null)
const showMention = ref(false)
const mentionCandidates = ref(['src/main.rs', 'Cargo.toml', 'README.md'])
const mentions = ref<string[]>([])

// 切换会话 tab 时保留各会话输入草稿（单实例组件，input 需按会话存档）
const inputBySession = ref<Record<string, string>>({})
watch(claudeSessionId, (newId, oldId) => {
  if (oldId) inputBySession.value[oldId] = input.value
  input.value = newId ? inputBySession.value[newId] || '' : ''
  showMention.value = false
  // tab 视图状态联动：当前活跃 tab 的会话（列表选中背景），切走（data null -> ''）自动还原
  setActiveSession(newId)
  nextTick(() => {
    if (inputEl.value) autoResize(inputEl.value)
    if (messagesEl.value) messagesEl.value.scrollTop = messagesEl.value.scrollHeight
  })
})

// ── 内容访问辅助（类型安全，避免模板内 as any）──
function msgText(msg: AiChatMessage): string {
  return (msg.content as { text?: string })?.text || ''
}
function msgToolName(msg: AiChatMessage): string {
  return (msg.content as { name?: string })?.name || ''
}

// ── 助手 markdown 渲染（marked + DOMPurify，同 MarkdownPreview 模式）──
// 缓存按消息对象存 { text, html }：text 未变（done 后不变）直接命中，
// 避免长消息在切换 tab / 列表重渲染时反复 parse。
import { marked } from 'marked'
import DOMPurify from 'dompurify'
const mdCache = new WeakMap<AiChatMessage, { text: string; html: string }>()
function renderMarkdown(msg: AiChatMessage): string {
  const text = msgText(msg)
  const hit = mdCache.get(msg)
  if (hit && hit.text === text) return hit.html
  // breaks：chat 语境单换行渲染为换行（GFM 基础上）
  const html = DOMPurify.sanitize(
    marked.parse(text, { async: false, breaks: true, gfm: true }) as string,
  )
  mdCache.set(msg, { text, html })
  return html
}

// ── 大会话懒渲染（打开卡顿根因修复）──
// 1. tool input/result 的 JSON.stringify 结果按消息对象缓存（WeakMap），
//    避免流式/重渲染期间对大 payload 反复序列化；
// 2. 卡片默认折叠 + 体 v-if：历史消息的巨型文本/DOM 与 diff 的 LCS 计算
//    均推迟到用户展开（未决 diff 例外，始终展开——见 diffOpen）。
const toolInputCache = new WeakMap<AiChatMessage, string>()
function msgToolInput(msg: AiChatMessage): string {
  let s = toolInputCache.get(msg)
  if (s === undefined) {
    s = JSON.stringify((msg.content as { input?: unknown })?.input, null, 2) ?? ''
    toolInputCache.set(msg, s)
  }
  return s
}
const toolResultCache = new WeakMap<AiChatMessage, string>()
function msgToolResult(msg: AiChatMessage): string {
  let s = toolResultCache.get(msg)
  if (s === undefined) {
    const c = msg.content as { content?: unknown }
    s = typeof c.content === 'string' ? c.content : JSON.stringify(c.content, null, 2) ?? ''
    toolResultCache.set(msg, s)
  }
  return s
}

// ── 工具卡片内容美化（JSON 高亮 / markdown，展开时才计算并按消息缓存）──

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** JSON 语法着色（词法级轻量实现，避免引入高亮库增大 bundle）。
 *  先整体 HTML 转义再按 token 着色：key/string/number/bool/null 各配色 */
function highlightJson(json: string): string {
  const escaped = escapeHtml(json)
  return escaped.replace(
    /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false)\b|\bnull\b|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g,
    (match, str: string, colon: string) => {
      if (str !== undefined) {
        return colon !== undefined
          ? `<span class="json-key">${str}</span>${colon}`
          : `<span class="json-str">${str}</span>`
      }
      if (match === 'true' || match === 'false') return `<span class="json-bool">${match}</span>`
      if (match === 'null') return '<span class="json-null">null</span>'
      return `<span class="json-num">${match}</span>`
    },
  )
}

/** markdown 强特征启发式（保守判定：仅围栏代码块与表格分隔行——
 *  普通代码/日志文本误判为 md 的视觉代价高，宁缺毋滥） */
function isLikelyMarkdown(s: string): boolean {
  return /(^|\n)```/.test(s) || /(^|\n)\|[-: |]+\|(\n|$)/.test(s)
}

const toolInputHtmlCache = new WeakMap<AiChatMessage, string>()
/** 工具调用 input：JSON.stringify 产物必为合法 JSON → 语法高亮 */
function renderToolInput(msg: AiChatMessage): string {
  let html = toolInputHtmlCache.get(msg)
  if (html === undefined) {
    const raw = msgToolInput(msg)
    html = raw ? DOMPurify.sanitize(highlightJson(raw)) : ''
    toolInputHtmlCache.set(msg, html)
  }
  return html
}

const toolResultHtmlCache = new WeakMap<AiChatMessage, string>()
/** 工具结果三分支：
 *  1. JSON（对象 stringify 或本身就是 JSON 字符串）→ 归一 pretty + 语法高亮
 *  2. markdown 强特征（围栏/表格）→ marked + DOMPurify 渲染
 *  3. 其余 → 转义等宽纯文本（保留换行） */
function renderToolResult(msg: AiChatMessage): string {
  let html = toolResultHtmlCache.get(msg)
  if (html === undefined) {
    const raw = msgToolResult(msg)
    const trimmed = raw.trim()
    if (/^[[{]/.test(trimmed)) {
      try {
        const pretty = JSON.stringify(JSON.parse(trimmed), null, 2)
        html = `<pre class="json-pre">${DOMPurify.sanitize(highlightJson(pretty))}</pre>`
      } catch {
        html = `<pre class="plain-pre">${escapeHtml(raw)}</pre>`
      }
    } else if (isLikelyMarkdown(raw)) {
      html = `<div class="md-body">${DOMPurify.sanitize(
        marked.parse(raw, { async: false, breaks: true, gfm: true }) as string,
      )}</div>`
    } else {
      html = `<pre class="plain-pre">${escapeHtml(raw)}</pre>`
    }
    toolResultHtmlCache.set(msg, html)
  }
  return html
}

/** details 展开/收起 → 同步 msg.open（驱动体 v-if 懒渲染） */
function onDetailsToggle(msg: AiChatMessage, e: Event) {
  msg.open = (e.target as HTMLDetailsElement).open
}

/** diff 展开态：未决（待 Accept/Reject）的活跃 diff 始终展开；历史 diff 用户手动展开 */
function diffOpen(msg: AiChatMessage): boolean {
  return msg.accepted === null || msg.open === true
}

/** markdown 内链接点击（事件委托）：
 *  - 一律 preventDefault：Electron 下默认 <a> 同窗导航会导航走整个应用
 *    （file:// 目标）→ 界面全黑、无法恢复（用户实测）；主进程另有 will-navigate
 *    兜底拦截，此处在渲染层先行分流
 *  - http(s)：window.open 经主进程 setWindowOpenHandler（shell.openExternal + deny）
 *    走系统浏览器
 *  - file:///E:/... 或盘符绝对路径（E:\... / E:/...）：AI 常返回绝对路径链接，
 *    直接按绝对路径打开（不得拼接到 root——旧实现会拼出 root/file:///E:/... 错误路径）
 *  - 相对路径：视为工作区文件，走搜索结果同款跳转链路（resolveViewId + view-action
 *    open，md 文件路由到 markdown-preview，其余到 editor） */
function onMdClick(e: MouseEvent) {
  const anchor = (e.target as HTMLElement).closest('a')
  if (!anchor) return
  e.preventDefault()
  const href = anchor.getAttribute('href') || ''
  if (/^https?:\/\//i.test(href)) {
    window.open(href)
    return
  }
  if (/^(mailto:|javascript:|#)/i.test(href)) return
  // 去_fragment/query 后再 URL 解码（%20 等；先解码会把 %23 解成 # 误当锚点切掉）
  let p = href.split('#')[0].split('?')[0].trim()
  try {
    p = decodeURIComponent(p)
  } catch {
    /* 含非法转义序列时保留原样 */
  }
  // 统一分隔符；file:// 协议前缀去掉（file:///E:/x → E:/x）
  p = p.replace(/\\/g, '/')
  p = p.replace(/^file:\/\/\//i, '')
  let filePath: string
  if (/^[a-zA-Z]:\//.test(p)) {
    // Windows 盘符绝对路径：原样使用
    filePath = p
  } else {
    const root = rootPath.value
    if (!root) return
    // 相对路径：去前导 ./ 与 /（锚定 root 写法），拼接到工作区根
    const rel = p.replace(/^\.?\//, '')
    if (!rel) return
    filePath = `${root.replace(/[\\/]+$/, '')}/${rel}`
  }
  const title = filePath.split('/').pop() || filePath
  emitViewAction({
    viewId: resolveViewId(filePath),
    action: 'open',
    target: 'main',
    params: { title, filePath },
  })
}

// ── diff 缓存（按消息对象引用 memoize，避免每次渲染重算 LCS）──
const diffCache = new WeakMap<AiChatMessage, { left: DiffLine[]; right: DiffLine[] }>()
function getDiff(msg: AiChatMessage): { left: DiffLine[]; right: DiffLine[] } {
  if (msg.original != null && msg.modified != null && !diffCache.has(msg)) {
    diffCache.set(msg, diffLines(msg.original, msg.modified))
  }
  return diffCache.get(msg) || { left: [], right: [] }
}

async function doSend() {
  const text = input.value.trim()
  const sid = claudeSessionId.value
  if (!text || !sid || isGenerating(sid)) return
  input.value = ''
  inputBySession.value[sid] = ''
  showMention.value = false
  nextTick(() => {
    if (inputEl.value) autoResize(inputEl.value)
  })
  await send(sid, text, mentions.value)
  mentions.value = []
}

function onInput() {
  const text = input.value
  const lastAt = text.lastIndexOf('@')
  showMention.value = lastAt >= 0 && !text.slice(lastAt + 1).includes(' ')
  if (inputEl.value) autoResize(inputEl.value)
}

/** 输入框自适应高度：默认 1 行，随内容增高，最多 10 行后滚动 */
function autoResize(el: HTMLTextAreaElement) {
  el.style.height = 'auto'
  const max = 220 // 约 10 行
  el.style.height = Math.min(el.scrollHeight, max) + 'px'
  el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden'
}

function insertText(t: string) {
  // L1：追加到末尾（L2 可按光标位置插入）
  input.value = input.value + t
  nextTick(() => {
    if (inputEl.value) {
      autoResize(inputEl.value)
      inputEl.value.focus()
    }
  })
}

async function addFile() {
  // L1 用文件路径输入；L2 接文件选择器/项目树拖拽
  const f = await promptDialog({
    title: '添加文件',
    message: '输入要添加的文件路径：',
    placeholder: 'src/main.rs',
    confirmText: '添加',
  })
  if (f) {
    mentions.value.push(f)
    insertText('@' + f + ' ')
  }
}

function insertMention(file: string) {
  const text = input.value
  const lastAt = text.lastIndexOf('@')
  input.value = text.slice(0, lastAt) + '@' + file + ' '
  mentions.value.push(file)
  showMention.value = false
  nextTick(() => {
    if (inputEl.value) {
      autoResize(inputEl.value)
      inputEl.value.focus()
    }
  })
}

// 消息流自动滚到底
watch(
  () => messages.value.length,
  async () => {
    await nextTick()
    if (messagesEl.value) messagesEl.value.scrollTop = messagesEl.value.scrollHeight
  },
)

// headerAction: ai:clear（main 区域无 headerActions 按钮，保留监听以备外部触发）
let offPanel: (() => void) | null = null
onMounted(() => {
  offPanel = onPanelAction((p) => {
    if (p.viewId === 'ai-assistant' && p.actionId === 'clear') {
      if (claudeSessionId.value) clearMessages(claudeSessionId.value)
    }
  })
})
onUnmounted(() => {
  offPanel?.()
  offPanel = null
  stopGenTimer()
})
</script>

<style scoped>
.ai-assistant-view {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  background: var(--bg-darkest);
  /* 覆盖 App.vue .app 全局 user-select:none——会话内容是阅读型文本，
     需支持选择/复制；折叠标题等点击部件单独恢复 none */
  user-select: text;
  -webkit-user-select: text;
}

/* ── 会话级错误条 ── */
.session-error-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  background: rgba(188, 63, 60, 0.15);
  border-bottom: 1px solid var(--accent-red);
  color: var(--accent-red);
  font-size: 12px;
  cursor: pointer;
  flex-shrink: 0;
}
.session-error-bar:hover {
  background: rgba(188, 63, 60, 0.25);
}
.session-error-icon {
  font-size: 14px;
}
.session-error-text {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.session-error-dismiss {
  font-size: 11px;
  opacity: 0.7;
}

/* ── 权限拒绝提示条 ── */
.perm-denied-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  background: rgba(220, 160, 40, 0.14);
  border-bottom: 1px solid var(--accent-orange);
  color: var(--text-bright);
  font-size: 12px;
  flex-shrink: 0;
}
.perm-denied-bar .pd-icon {
  font-size: 13px;
  flex-shrink: 0;
}
.perm-denied-bar .pd-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.perm-denied-bar .pd-btn {
  border: 1px solid var(--border-color);
  background: transparent;
  color: var(--text-secondary);
  border-radius: 3px;
  padding: 2px 10px;
  font-size: 11px;
  cursor: pointer;
  font-family: inherit;
  flex-shrink: 0;
}
.perm-denied-bar .pd-btn:hover {
  background: var(--bg-light);
  color: var(--text-white);
}
.perm-denied-bar .pd-btn.primary {
  border-color: var(--accent-orange);
  color: var(--accent-orange);
}
.perm-denied-bar .pd-btn.primary:hover {
  background: var(--accent-orange);
  color: #fff;
}
.perm-denied-bar .pd-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* ── 消息流 ── */
.ai-messages {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  /* App.vue .app 全局 user-select:none（IDE chrome 防误选），
     此处对消息内容重新开启，支持选择/复制后向 AI 提问 */
  user-select: text;
  -webkit-user-select: text;
}
.ai-messages::-webkit-scrollbar {
  width: 10px;
}
.ai-messages::-webkit-scrollbar-thumb {
  /* 默认 thumb 提亮一档（原 var(--bg-lighter) 与背景对比过弱，视觉上"无滚动条"） */
  background: #5a5d5f;
  border-radius: 5px;
  border: 2px solid transparent;
  background-clip: content-box;
}
.ai-messages::-webkit-scrollbar-thumb:hover {
  background: #6e7275;
  border: 2px solid transparent;
  background-clip: content-box;
}

.msg {
  line-height: 1.5;
  word-break: break-word;
}

.msg-user {
  align-self: flex-end;
  max-width: 70%;
}
.msg-user .bubble {
  background: var(--accent-blue);
  color: #fff;
  padding: 6px 10px;
  border-radius: 10px;
  font-size: 12px;
}

.msg-assistant {
  align-self: flex-start;
  max-width: 90%;
  color: var(--text-bright);
  font-size: 12px;
}
/* 流式中显示原文（完成后走 md-body 渲染，不再 pre-wrap） */
.msg-assistant .stream-text {
  white-space: pre-wrap;
}

/* md-body 排版与 JSON 高亮样式见文件末尾全局 <style> 块：
   v-html 注入的元素无 scoped data 属性，:deep 无法以注入元素自身为锚，
   需以组件根 .ai-assistant-view 限定的全局选择器命中（assistant text、
   thinking、tool_result md 渲染三处共用同一套排版） */

.cursor {
  display: inline-block;
  color: var(--accent-green);
  animation: ai-blink 0.8s infinite;
}
@keyframes ai-blink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0;
  }
}

.msg-thinking {
  align-self: flex-start;
  max-width: 90%;
  font-size: 11px;
  color: var(--text-secondary);
}
.msg-thinking details {
  background: var(--bg-medium);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  padding: 4px 8px;
}
.msg-thinking summary {
  cursor: pointer;
  font-style: italic;
  user-select: none; /* 折叠标题是点击部件，不参与文本选择 */
}
.msg-thinking .thinking-body {
  padding-top: 6px;
  white-space: pre-wrap;
}

.msg-tool-use {
  align-self: flex-start;
  max-width: 90%;
}
.tool-card {
  background: var(--bg-medium);
  border: 1px solid var(--border-color);
  border-left: 3px solid var(--accent-orange);
  border-radius: 4px;
  padding: 6px 8px;
  font-size: 11px;
}
.tool-card .tool-name {
  color: var(--accent-orange);
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 4px;
  cursor: pointer;
  list-style: none; /* summary 去原生 marker，用 coll-toggle 箭头 */
  user-select: none; /* 折叠标题是点击部件，不参与文本选择 */
}
.tool-card .tool-name::-webkit-details-marker {
  display: none;
}
.coll-toggle {
  flex-shrink: 0;
  width: 12px;
  color: var(--text-secondary);
  font-size: 10px;
  user-select: none;
}
.tool-card .tool-input {
  color: var(--text-secondary);
  white-space: pre-wrap;
  font-family: Consolas, monospace;
  font-size: 10px;
  margin: 0;
}

.msg-tool-result {
  align-self: flex-start;
  max-width: 90%;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  font-size: 11px;
}
.msg-tool-result summary {
  padding: 4px 8px;
  color: var(--accent-green);
  cursor: pointer;
  list-style: none; /* 去原生 marker，用 coll-toggle 箭头 */
  display: flex;
  align-items: center;
  gap: 4px;
  user-select: none; /* 折叠标题是点击部件，不参与文本选择 */
}
.msg-tool-result summary::-webkit-details-marker {
  display: none;
}
.msg-tool-result .tool-result-body {
  border-top: 1px solid var(--border-color);
}

/* ── diff split ── */
.msg-diff {
  align-self: flex-start;
  max-width: 95%;
  width: 100%;
  background: var(--bg-medium);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  overflow: hidden;
}
.msg-diff.accepted {
  border-color: var(--accent-green);
}
.msg-diff.rejected {
  border-color: var(--accent-red);
}
.diff-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 8px;
  background: var(--bg-dark);
  border-bottom: 1px solid var(--border-color);
  font-size: 11px;
}
.diff-path {
  color: var(--text-bright);
  cursor: pointer; /* 点击折叠/展开 diff 内容 */
}
.diff-actions {
  display: flex;
  gap: 6px;
}
.diff-actions button,
.diff-status {
  border: none;
  border-radius: 3px;
  padding: 2px 8px;
  font-size: 10px;
  cursor: pointer;
  font-weight: 500;
}
.btn-accept {
  background: rgba(73, 156, 84, 0.25);
  color: var(--accent-green);
}
.btn-accept:hover {
  background: var(--accent-green);
  color: #fff;
}
.btn-reject {
  background: rgba(188, 63, 60, 0.25);
  color: var(--accent-red);
}
.btn-reject:hover {
  background: var(--accent-red);
  color: #fff;
}
.diff-status.accepted {
  background: rgba(73, 156, 84, 0.25);
  color: var(--accent-green);
}
.diff-status.rejected {
  background: rgba(188, 63, 60, 0.25);
  color: var(--accent-red);
}
.diff-split {
  display: flex;
}
.diff-col {
  flex: 1;
  min-width: 0;
  overflow-x: auto;
}
.diff-col + .diff-col {
  border-left: 1px solid var(--border-color);
}
.diff-col-title {
  padding: 2px 8px;
  font-size: 10px;
  color: var(--text-secondary);
  background: var(--bg-dark);
  border-bottom: 1px solid var(--border-color);
  user-select: none;
}
.diff-line {
  padding: 1px 8px;
  font-family: Consolas, monospace;
  font-size: 10px;
  white-space: pre;
  min-height: 15px;
  line-height: 15px;
}
.diff-line.removed {
  background: rgba(188, 63, 60, 0.18);
  color: #f14c4c;
}
.diff-line.added {
  background: rgba(73, 156, 84, 0.18);
  color: #5cb85c;
}
.diff-line.same {
  color: var(--text-secondary);
}

.msg-empty {
  color: var(--text-secondary);
  font-size: 12px;
  text-align: center;
  padding: 24px 0;
}

/* ── 悬浮输入卡片 ── */
.ai-input {
  flex-shrink: 0;
  padding: 8px 16px 14px;
  display: flex;
  justify-content: center;
  position: relative;
}
.ai-input::before {
  content: '';
  position: absolute;
  top: -32px;
  left: 0;
  right: 0;
  height: 32px;
  background: linear-gradient(to top, var(--bg-darkest), transparent);
  pointer-events: none;
}
.input-card {
  width: 100%;
  max-width: 760px;
  background: var(--bg-medium);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  overflow: hidden;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
  position: relative;
}
.input-card:focus-within {
  border-color: var(--accent-blue);
  box-shadow: 0 4px 16px rgba(53, 146, 196, 0.25);
}
.input-card textarea {
  width: 100%;
  background: transparent;
  border: none;
  color: var(--text-white);
  padding: 8px 12px;
  font-size: 13px;
  font-family: inherit;
  line-height: 1.5;
  resize: none;
  min-height: 22px;
  max-height: 220px;
  overflow-y: auto;
  outline: none;
  user-select: text; /* 兜底：部分浏览器下祖先 none 会波及输入框 */
}
.input-card textarea::placeholder {
  color: var(--text-secondary);
}
.input-card textarea:disabled {
  opacity: 0.6;
}

.input-toolbar {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 5px 6px;
  border-top: 1px solid var(--border-color);
  background: var(--bg-darkest);
  /* 模型输入/强度/权限/实际模型/用量并排可能超宽（卡片 max-width 760px），放不下时换行 */
  flex-wrap: wrap;
}
.tool-btn {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
  border-radius: 4px;
  padding: 4px 7px;
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 3px;
  font-family: inherit;
}
.tool-btn:hover {
  background: var(--bg-light);
  color: var(--text-white);
}
.tool-btn span {
  font-size: 11px;
}
.tool-divider {
  width: 1px;
  height: 16px;
  background: var(--border-color);
  margin: 0 4px;
}
.tool-select {
  background: transparent;
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  padding: 3px 6px;
  font-size: 11px;
  cursor: pointer;
  outline: none;
  font-family: inherit;
}
.tool-select:hover {
  background: var(--bg-light);
  color: var(--text-white);
}
.tool-select option {
  background: var(--bg-medium);
  color: var(--text-primary);
}
/* 模型自由输入框（datalist 快捷项 + 完整模型 ID），样式对齐 tool-select */
.tool-model {
  background: transparent;
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  padding: 3px 6px;
  font-size: 11px;
  width: 90px;
  cursor: text;
  outline: none;
  font-family: inherit;
}
.tool-model:hover {
  background: var(--bg-light);
  color: var(--text-white);
}
.tool-model:focus {
  border-color: var(--accent-blue);
  color: var(--text-white);
}
/* 工具栏只读信息（会话实际模型 / token 用量） */
.tool-info {
  color: var(--text-secondary);
  font-size: 10px;
  padding: 0 4px;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* ── 生成中状态行（活动摘要 + 计时）── */
.msg-generating {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--text-secondary);
  padding: 2px 2px;
  user-select: none;
}
.g-spinner {
  width: 10px;
  height: 10px;
  border: 1.5px solid var(--accent-orange);
  border-top-color: transparent;
  border-radius: 50%;
  display: inline-block;
  animation: g-spin 0.8s linear infinite;
  flex-shrink: 0;
}
@keyframes g-spin {
  to {
    transform: rotate(360deg);
  }
}
.g-elapsed {
  font-size: 10px;
  opacity: 0.7;
}
.btn-send {
  margin-left: auto;
  background: var(--accent-orange);
  color: #fff;
  border: none;
  border-radius: 4px;
  padding: 5px 14px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
}
.btn-send:hover {
  background: var(--accent-orange-hover);
}
.btn-send:disabled {
  background: var(--bg-lighter);
  cursor: not-allowed;
}
.btn-cancel {
  margin-left: auto;
  background: var(--accent-red);
  color: #fff;
  border: none;
  border-radius: 4px;
  padding: 5px 14px;
  cursor: pointer;
  font-size: 12px;
  font-family: inherit;
}
.btn-cancel:hover {
  background: #d04944;
}

.mention-hint {
  position: absolute;
  bottom: 100%;
  left: 0;
  right: 0;
  background: var(--bg-medium);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  margin-bottom: 4px;
  max-height: 160px;
  overflow-y: auto;
  box-shadow: 0 -2px 8px rgba(0, 0, 0, 0.3);
}
.mention-hint > div {
  padding: 6px 12px;
  font-size: 12px;
  color: var(--text-bright);
  cursor: pointer;
}
.mention-hint > div:hover {
  background: var(--bg-hover);
  color: var(--text-white);
}

.no-session {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  font-size: 13px;
}
</style>

<style>
/* ── AI 消息 markdown 排版与 JSON 高亮（全局块：v-html 注入的元素无 scoped
      data 属性，scoped/:deep 无法以注入元素自身为锚；以组件根 .ai-assistant-view
      限定作用域，assistant text / thinking / tool_result md 渲染三处共用）── */

/* md 排版：紧凑 chat 尺寸，色板同 MarkdownPreview */
.ai-assistant-view .md-body {
  line-height: 1.55;
}
.ai-assistant-view .md-body p {
  margin: 0 0 6px 0;
}
.ai-assistant-view .md-body p:last-child {
  margin-bottom: 0;
}
.ai-assistant-view .md-body h1,
.ai-assistant-view .md-body h2,
.ai-assistant-view .md-body h3,
.ai-assistant-view .md-body h4,
.ai-assistant-view .md-body h5,
.ai-assistant-view .md-body h6 {
  color: var(--text-bright);
  font-weight: 600;
  margin: 10px 0 6px 0;
  line-height: 1.3;
}
.ai-assistant-view .md-body h1 { font-size: 16px; }
.ai-assistant-view .md-body h2 { font-size: 15px; }
.ai-assistant-view .md-body h3 { font-size: 14px; }
.ai-assistant-view .md-body h4,
.ai-assistant-view .md-body h5,
.ai-assistant-view .md-body h6 { font-size: 13px; }
.ai-assistant-view .md-body h1:first-child,
.ai-assistant-view .md-body h2:first-child,
.ai-assistant-view .md-body h3:first-child {
  margin-top: 0;
}
.ai-assistant-view .md-body ul,
.ai-assistant-view .md-body ol {
  margin: 0 0 6px 0;
  padding-left: 20px;
}
.ai-assistant-view .md-body li {
  margin-bottom: 2px;
}
.ai-assistant-view .md-body code {
  font-family: Consolas, monospace;
  background: var(--bg-dark);
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 11px;
  color: var(--text-primary);
}
.ai-assistant-view .md-body pre {
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  padding: 8px 10px;
  border-radius: 4px;
  overflow-x: auto;
  margin: 0 0 6px 0;
}
.ai-assistant-view .md-body pre code {
  background: transparent;
  padding: 0;
  border-radius: 0;
  font-size: 11px;
  line-height: 1.5;
}
.ai-assistant-view .md-body blockquote {
  margin: 0 0 6px 0;
  padding: 2px 8px;
  border-left: 3px solid var(--accent-orange);
  color: var(--text-secondary);
  background: var(--bg-dark);
  border-radius: 0 4px 4px 0;
}
.ai-assistant-view .md-body a {
  color: var(--accent-orange);
  text-decoration: none;
}
.ai-assistant-view .md-body a:hover {
  text-decoration: underline;
}
.ai-assistant-view .md-body table {
  width: 100%;
  border-collapse: collapse;
  margin: 0 0 6px 0;
  font-size: 11px;
  display: block;
  overflow-x: auto;
}
.ai-assistant-view .md-body th,
.ai-assistant-view .md-body td {
  padding: 4px 8px;
  border: 1px solid var(--border-color);
  text-align: left;
}
.ai-assistant-view .md-body th {
  background: var(--bg-dark);
  color: var(--text-bright);
  font-weight: 600;
}
.ai-assistant-view .md-body hr {
  border: none;
  border-top: 1px solid var(--border-color);
  margin: 8px 0;
}
.ai-assistant-view .md-body strong {
  color: var(--text-white);
}

/* thinking / tool_result 内的 md-body 缩小一档（次要信息层级） */
.ai-assistant-view .msg-thinking .md-body {
  font-size: 11px;
  color: var(--text-secondary);
}
.ai-assistant-view .tool-result-body .md-body {
  font-size: 11px;
  color: var(--text-primary);
}

/* 工具结果：JSON 高亮与纯文本分支（等宽、保留换行） */
.ai-assistant-view .tool-result-body .json-pre,
.ai-assistant-view .tool-result-body .plain-pre {
  margin: 0;
  padding: 6px 8px;
  white-space: pre-wrap;
  font-family: Consolas, monospace;
  font-size: 10px;
  color: var(--text-secondary);
}

/* JSON 语法配色（tool_use input 的 .tool-input 内同样命中） */
.ai-assistant-view .json-key {
  color: var(--accent-orange);
}
.ai-assistant-view .json-str {
  color: #5cb85c;
}
.ai-assistant-view .json-num {
  color: #569cd6;
}
.ai-assistant-view .json-bool {
  color: #c586c0;
}
.ai-assistant-view .json-null {
  color: #858585;
  font-style: italic;
}
</style>
