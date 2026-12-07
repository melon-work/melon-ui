<template>
  <div class="ai-sessions-view">
    <!-- 会话级操作错误提示（new/open/close/delete/rename/refresh）-->
    <div v-if="visibleErrors.length" class="op-errors">
      <div v-for="e in visibleErrors" :key="e.op" class="op-error-item" @click="dismissOpError(e.op)">
        <span class="op-error-op">{{ e.op }}</span>
        <span class="op-error-msg">{{ e.msg }}</span>
      </div>
    </div>
    <!-- 新会话隔离模式开关（仅影响新建；worktree = 每会话独立 git worktree，防并发修改互相影响） -->
    <div class="isolation-bar" title="仅影响之后新建的会话；worktree 会话的改动需经右键「合并到当前分支」回到主分支">
      <span class="iso-label">新会话</span>
      <button class="iso-btn" :class="{ on: isolationMode === 'shared' }" @click="setIsolation('shared')">共享</button>
      <button class="iso-btn" :class="{ on: isolationMode === 'worktree' }" @click="setIsolation('worktree')">🌳 隔离</button>
    </div>
    <div class="sessions-list" @contextmenu.self.prevent="onBlankContextMenu">
      <div
        v-for="s in sortedSessions"
        :key="s.claudeSessionId"
        class="session-item"
        :class="{ opened: openedSessionIds.has(s.claudeSessionId), current: activeSessionId === s.claudeSessionId, pinned: s.pinned }"
        :data-claude-session-id="s.claudeSessionId"
        :title="s.title"
        @click="openSession(s.claudeSessionId)"
        @contextmenu.prevent="onContext($event, s)"
      >        <div class="s-title">
          <span v-if="s.pinned" class="pin">📌</span>
          <span class="s-title-text">{{ s.title }}</span>
        </div>
        <div class="s-meta">
          <span class="s-dot" :class="{ running: s.active }" />
          <span v-if="s.worktree" class="s-wt" :title="`worktree 隔离（分支 worktree-${s.worktree}）`">🌳{{ s.worktree }}</span>
          <!-- 执行中徽标：会话正在生成回复（generating）时显示，完成/出错自动消失。
               与绿点语义正交：绿点=进程存活，此=正在产出内容 -->
          <span v-if="isGenerating(s.claudeSessionId)" class="s-busy" title="正在生成回复">
            <span class="s-spinner" />执行中
          </span>
          <span>{{ formatTime(s.lastActiveAt) }}{{ s.active ? ' · 活跃' : '' }}</span>
          <!-- 关闭会话：kill 后端 claude 子进程（绿点熄灭；历史保留，可重新打开） -->
          <button
            v-if="s.active"
            class="s-close"
            title="关闭会话：终止后端进程（历史保留，可重新打开）"
            @click.stop="onCloseSession(s)"
          >
            关闭
          </button>
        </div>
      </div>
      <div v-if="listLoading" class="empty">会话列表加载中…</div>
      <div v-else-if="!sortedSessions.length" class="empty">暂无会话，点击头部 ➕ 新建</div>
    </div>
    <!-- 统一右键菜单（phase15）：单例浮层由 App.vue 的 ContextMenuHost 渲染 -->
  </div>
</template>

<script setup lang="ts">
// AI 会话历史侧栏（left panel，singleton）
//
// 设计依据：未公开的设计文档 §4.1
// 头部标题与「新建」按钮由 PanelContainer 的 headerActions 渲染（views.json ai-sessions.headerActions），
// 点击「新建」-> PanelContainer 派发 panel-action{viewId:'ai-sessions', actionId:'new-session'} -> 本组件调 newSession。
// 右键会话项（phase15 统一菜单）：编辑/关闭/删除 + worktree 项；重命名/删除为声明命令
// （context-menus.json，handler 下方注册），关闭（disabled 两态）与 worktree 项为动态项。

import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useAi } from '@/composables/useAi'
import { onPanelAction } from '@/composables/useEventBus'
import { confirmDialog, promptDialog } from '@/composables/useConfirmDialog'
import { openMenu } from '@/composables/useContextMenuService'
import type { DynamicMenuItem } from '@/composables/useContextMenuRegistry'
import { registerHandler } from '@/composables/useCommandRegistry'
import type { SessionMeta } from '@/api/ai'

const {
  sessions,
  opError,
  openedSessionIds,
  activeSessionId,
  isGenerating,
  isolationMode,
  setIsolation,
  refreshSessions,
  newSession,
  openSession,
  closeSession,
  deleteSession,
  renameSession,
  openWorktreeDiff,
  mergeWorktree,
} = useAi()

/** 列表首次加载中（会话多的项目冷启动需读全部 jsonl 头部，骨架提示避免"暂无会话"误判） */
const listLoading = ref(true)

/** 固定置顶，其余按创建时间倒序。
 *  刻意不用 lastActiveAt 排序：点击/恢复会话会 touch lastActiveAt（显示"活跃时间"用），
 *  若参与排序则每次点击列表重排，项位置跳动难以点中（用户反馈）。 */
const sortedSessions = computed(() =>
  [...sessions.value].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return b.createdAt - a.createdAt
  }),
)

/** opError 中非空错误列表（op + msg），用于模板渲染 */
const visibleErrors = computed(() =>
  Object.entries(opError.value)
    .filter(([, msg]) => msg && msg.trim())
    .map(([op, msg]) => ({ op, msg })),
)

/** 点击错误项清除该条提示 */
function dismissOpError(op: string) {
  opError.value = { ...opError.value, [op]: '' }
}

let offPanel: (() => void) | null = null

onMounted(async () => {
  await refreshSessions()
  listLoading.value = false
  offPanel = onPanelAction((p) => {
    if (p.viewId === 'ai-sessions' && p.actionId === 'new-session') {
      newSession()
    }
  })
})

onUnmounted(() => {
  offPanel?.()
  offPanel = null
  unregisterMenuCommands.forEach((off) => off())
})

/** 右键会话项（phase15 统一菜单）：重命名/删除为声明命令（handler 见下），
 *  关闭会话（disabled 两态）与 worktree 项为动态项（打开瞬间构建，随该次打开定格） */
function onContext(e: MouseEvent, s: SessionMeta) {  const dynamic: DynamicMenuItem[] = []
  if (s.worktree) {
    dynamic.push(
      {
        label: `查看改动（worktree-${s.worktree}）`,
        onSelect: () => openWorktreeDiff(s.claudeSessionId),
        group: '0_worktree',
        order: 1,
      },
      {
        label: '合并到当前分支',
        onSelect: () => void mergeWorktreeFlow(s),
        group: '0_worktree',
        order: 2,
      },
    )
  }
  // 仅活跃会话可关闭（终止后端进程；历史保留，可重新打开）——disabled 两态为存量等价基线
  dynamic.push({
    label: '关闭会话',
    disabled: !s.active,
    onSelect: () => void closeSessionFlow(s),
    group: '1_session',
    order: 1,
  })
  openMenu({
    x: e.clientX,
    y: e.clientY,
    locationId: 'view/ai-sessions/item/context',
    args: { session: s },
    dynamicItems: dynamic,
  })
}

/** 列表空白区右键 → framework 三态（.self 与会话项右键配对，防冒泡双重触发；
 *  v1 view/ai-sessions/context 无静态项 → 空菜单抑制（右键无反应） */
function onBlankContextMenu(e: MouseEvent) {
  openMenu({
    x: e.clientX,
    y: e.clientY,
    locationId: 'view/ai-sessions/context',
    args: {},
  })
}

/** 重命名会话（命令 handler，args 契约 { session }）：promptDialog 确认后执行 */
async function renameSessionFlow(s: SessionMeta) {
  const title = await promptDialog({
    title: '重命名会话',
    message: `会话「${s.title}」`,
    hint: '输入新标题。',
    defaultValue: s.title,
    confirmText: '重命名',
  })
  // 空输入/与原标题相同均不执行
  if (title && title !== s.title) renameSession(s.claudeSessionId, title)
}

/** 关闭会话（动态项）：确认后 kill 后端进程 */
async function closeSessionFlow(s: SessionMeta) {
  const ok = await confirmDialog({
    title: '关闭会话',
    message: `确定关闭会话「${s.title}」？`,
    hint: '后端进程将被终止；历史保留，可随时重新打开继续对话。',
    confirmText: '关闭',
  })
  if (ok) closeSession(s.claudeSessionId)
}

/** 合并 worktree 改动（动态项）：确认 → 合并；冲突（后端已自动复原）时二次确认采用会话版本 */
async function mergeWorktreeFlow(s: SessionMeta) {
  const ok = await confirmDialog({
    title: '合并 worktree 改动',
    message: `将 worktree-${s.worktree} 分支合并到当前分支？`,
    hint: '冲突时自动复原工作区并提示；需要手动处理时请使用 Git 面板。',
    confirmText: '合并',
  })
  if (!ok) return
  const res = await mergeWorktree(s.claudeSessionId)
  // 冲突（后端已自动复原）：一键采用会话版本解决并完成合并
  if (res?.conflict) {
    const resolve = await confirmDialog({
      title: '合并遇到冲突',
      message: `冲突文件：${res.conflict}`,
      hint: '确认后全部采用会话（worktree）版本解决并完成合并；如需保留主分支版本或逐文件处理，请使用 Git 面板。',
      confirmText: '采用会话版本',
    })
    if (resolve) await mergeWorktree(s.claudeSessionId, 'theirs')
  }
}

/** 删除会话（命令 handler，args 契约 { session }）：confirmDialog 确认后执行 */
async function deleteSessionFlow(s: SessionMeta) {
  const ok = await confirmDialog({
    title: '删除会话',
    message: `确定删除会话「${s.title}」？`,
    hint: '此操作不可恢复。',
    confirmText: '删除',
  })
  if (ok) deleteSession(s.claudeSessionId)
}

/** 从命令参数解析会话（args.session） */
function sessionFromArgs(params?: Record<string, any>): SessionMeta | null {
  return (params?.args?.session as SessionMeta) ?? null
}

// 声明命令 handler 注册（context-menus.json 的 view/ai-sessions/item/context 两项）
const unregisterMenuCommands = [
  registerHandler('renameSession', async (params) => {
    const s = sessionFromArgs(params)
    if (s) await renameSessionFlow(s)
  }),
  registerHandler('deleteSession', async (params) => {
    const s = sessionFromArgs(params)
    if (s) await deleteSessionFlow(s)
  }),
]

/** 关闭会话（列表内快捷按钮）：与右键菜单关闭同一确认流程 */
async function onCloseSession(s: SessionMeta) {
  await closeSessionFlow(s)
}

function formatTime(t: number): string {
  if (!t) return ''
  const d = new Date(t * 1000)
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
}
</script>

<style scoped>
.ai-sessions-view {
  /* 父容器 .panel-body 非 flex（overflow:hidden 直裁剪），flex:1 会失效导致
     .sessions-list 高度由内容决定、超出部分被裁掉而非滚动 -> "没有滚动条"根因。
     对齐 ProjectPanel 用 height:100% 撑满，内部再 flex 分配。 */
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-dark);
}

/* 会话级操作错误提示条 */
.op-errors {
  padding: 4px 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-bottom: 1px solid var(--bg-lighter);
  background: var(--bg-darkest);
  max-height: 30%;
  overflow-y: auto;
}
.op-error-item {
  padding: 4px 6px;
  background: rgba(220, 80, 80, 0.12);
  border-left: 3px solid #dc5050;
  border-radius: 2px;
  font-size: 11px;
  color: var(--text-bright);
  cursor: pointer;
  line-height: 1.4;
  word-break: break-all;
}
.op-error-item:hover {
  background: rgba(220, 80, 80, 0.2);
}
.op-error-op {
  font-weight: 600;
  color: #ff8080;
  margin-right: 6px;
}
.op-error-msg {
  color: var(--text-bright);
}

/* 新会话隔离模式开关条 */
.isolation-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--bg-lighter);
  background: var(--bg-darkest);
  flex-shrink: 0;
  user-select: none;
}
.iso-label {
  font-size: 10px;
  color: var(--text-secondary);
  margin-right: 2px;
}
.iso-btn {
  border: 1px solid var(--border-color);
  background: transparent;
  color: var(--text-secondary);
  font-size: 10px;
  padding: 2px 8px;
  border-radius: 3px;
  cursor: pointer;
  font-family: inherit;
}
.iso-btn:hover {
  background: var(--bg-light);
  color: var(--text-white);
}
.iso-btn.on {
  background: var(--accent-blue);
  border-color: var(--accent-blue);
  color: #fff;
}

/* worktree 隔离徽标 */
.s-wt {
  color: var(--accent-green);
  font-size: 10px;
  flex-shrink: 0;
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sessions-list {
  flex: 1;
  overflow-y: auto;
  padding: 6px 4px;
}

.sessions-list::-webkit-scrollbar {
  width: 10px;
}
.sessions-list::-webkit-scrollbar-thumb {
  /* 默认 thumb 提亮一档（原 var(--bg-lighter) 与面板背景对比过弱，视觉上"无滚动条"） */
  background: #5a5d5f;
  border-radius: 5px;
  border: 2px solid transparent;
  background-clip: content-box;
}
.sessions-list::-webkit-scrollbar-thumb:hover {
  background: #6e7275;
  border: 2px solid transparent;
  background-clip: content-box;
}

.session-item {
  padding: 8px 8px;
  border-radius: 4px;
  cursor: pointer;
  margin-bottom: 2px;
  border-left: 3px solid transparent;
}
.session-item:hover {
  background: var(--bg-medium);
}
/* 状态语义拆分（与后端 s.active 进程状态解耦）：
   - opened（橙条）：main 区存在该会话的 tab，tab 关闭即还原
   - current（背景高亮）：该会话 tab 是当前活跃 tab，切走/关闭即还原 */
.session-item.opened {
  border-left-color: var(--accent-orange);
}
.session-item.current {
  background: var(--bg-medium);
}

.s-title {
  font-size: 12px;
  color: var(--text-bright);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  display: flex;
  align-items: center;
  gap: 4px;
}
.s-title .pin {
  flex-shrink: 0;
}
.s-title-text {
  overflow: hidden;
  text-overflow: ellipsis;
}

.s-meta {
  font-size: 10px;
  color: var(--text-secondary);
  margin-top: 2px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.s-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--bg-lighter);
  display: inline-block;
  flex-shrink: 0;
}
.s-dot.running {
  background: var(--accent-green);
}

/* 执行中徽标：橙色旋转 spinner + 文案（generating 时显示，结束后消失） */
.s-busy {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--accent-orange);
  font-size: 10px;
  flex-shrink: 0;
}
.s-spinner {
  width: 8px;
  height: 8px;
  border: 1.5px solid var(--accent-orange);
  border-top-color: transparent;
  border-radius: 50%;
  display: inline-block;
  animation: s-spin 0.8s linear infinite;
  flex-shrink: 0;
}
@keyframes s-spin {
  to {
    transform: rotate(360deg);
  }
}

/* 关闭会话按钮：仅活跃会话显示，右对齐，hover 转红提示终止语义 */
.s-close {
  margin-left: auto;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 10px;
  line-height: 1.4;
  padding: 1px 6px;
  border-radius: 3px;
  cursor: pointer;
  flex-shrink: 0;
}
.s-close:hover {
  background: var(--bg-lighter);
  color: #ff8080;
}

.empty {
  padding: 16px 8px;
  text-align: center;
  color: var(--text-secondary);
  font-size: 12px;
}
</style>
