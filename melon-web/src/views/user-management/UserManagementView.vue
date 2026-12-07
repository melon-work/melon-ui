<template>
  <div class="user-management-view">
    <!-- 加载中（照 PluginsView：首载无数据时整区提示） -->
    <div v-if="loading && users.length === 0" class="users-loading">加载用户列表中…</div>

    <!-- 空态 -->
    <div v-else-if="users.length === 0" class="users-empty">
      <div class="empty-icon">👤</div>
      <div class="empty-title">暂无用户</div>
    </div>

    <!-- 用户列表（窄面板适配：显示名与时间可换行） -->
    <div v-else class="user-list">
      <div v-for="u in users" :key="u.username" class="user-row">
        <!-- 行主体点击 → main 区用户详情页（操作按钮区/会话面板不触发） -->
        <div class="row-main clickable" title="点击在 main 区打开用户详情" @click="openDetail(u)">
          <span class="online-cell">
            <span class="online-dot" :class="u.online ? 'on' : 'off'"></span>
            <span v-if="u.online" class="online-text">在线 {{ onlineMinutes(u) }} 分钟</span>
          </span>
          <span class="user-name">{{ u.username }}</span>
          <span class="user-display">{{ u.displayName }}</span>
          <span class="scope-tags">
            <span v-if="isAllScope(u)" class="scope-tag all">全部权限</span>
            <template v-else>
              <span v-for="s in u.scope" :key="s" class="scope-tag">{{ s }}</span>
            </template>
          </span>
          <span class="user-created">{{ formatDate(u.createdAt) }}</span>
        </div>
        <div class="row-actions">
          <button class="op-btn" @click="onEdit(u)">编辑</button>
          <button class="op-btn" @click="onResetPassword(u)">重置密码</button>
          <!-- 已登录设备（未公开的设计文档 §8）：展开该用户会话（token）列表 -->
          <button class="op-btn" @click="toggleSessions(u)">会话</button>
          <button
            class="op-btn danger"
            :disabled="isSelf(u)"
            :title="isSelf(u) ? '不能删除当前登录账号' : undefined"
            @click="confirmDelete(u)"
          >
            删除
          </button>
        </div>

        <!-- 会话列表面板（「已登录设备」= 会话 token 列表，非活跃连接；数据源与
             UserDetailView 共享 useUserSessions 单例缓存） -->
        <div v-if="expandedUser === u.username" class="session-panel">
          <div v-if="sessionsLoading[u.username]" class="session-empty">加载会话中…</div>
          <template v-else>
            <div v-if="(sessionsOf[u.username] ?? []).length === 0" class="session-empty">暂无已登录设备</div>
            <div v-for="s in sessionsOf[u.username]" :key="s.sessionId" class="session-row">
              <span class="session-device">{{ s.device }}</span>
              <span class="session-time">最近活跃 {{ formatTime(s.lastActiveAt) }}</span>
              <span class="session-time">登录 {{ formatTime(s.createdAt) }}</span>
              <span class="session-time">过期 {{ formatTime(s.expiresAt) }}</span>
              <button class="op-btn danger" @click="revokeSession(u.username, s.sessionId)">吊销</button>
            </div>
          </template>
        </div>
      </div>
    </div>

    <!-- 删除确认（三级文案：基础 / 在线追加 / tunnel- 隧道账号追加） -->
    <ModalDialog
      v-model:visible="deleteDialogVisible"
      title="删除用户"
      confirm-text="删除"
      @confirm="doDelete"
    >
      <p v-for="(msg, i) in deleteMessages" :key="i">{{ msg }}</p>
    </ModalDialog>
  </div>
</template>

<!-- 用户管理面板（用户管理 v2 Task 4，设计依据 未公开的设计文档 §4；
     清单留面板、详情进 main）：列表 + 行内操作（仿 PluginsView）；行主体点击经
     emitViewAction 在 main 区打开用户详情页（user-detail：基本信息/会话设备聚合，
     params.username/detailId/title）；headerActions（new/refresh）经 panel-action 事件路由
     （TestView 同款过滤 viewId）；编辑/重置密码/新建只 emit view-action，Dialog 组件由后续任务落地。 -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useUsers, type UserRow } from '@/composables/useUsers'
import { useUserSessions } from '@/composables/useUserSessions'
import { onPanelAction, emitViewAction } from '@/composables/useEventBus'
import { rpcClient } from '@/api/client'
import { describeUserError } from '@/api/user'
import { pushNotification } from '@/composables/useNotifications'
import ModalDialog from '@/components/ModalDialog.vue'

const { users, loading, refresh, deleteUser } = useUsers()

// ── 展示辅助 ──

/** 在线时长（分钟，向下取整）：onlineSeconds 是 elapsed 秒数（契约陷阱见 未公开的设计文档 §6） */
function onlineMinutes(u: UserRow): number {
  return Math.floor(u.onlineSeconds / 60)
}

/** createdAt 是 unix 秒 */
function formatDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString()
}

/** 会话时间（unix 秒 → 本地日期时间；含时刻，区别于仅日期的 formatDate） */
function formatTime(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString()
}

/** scope 展示：["*"] → 单个"全部权限" tag；否则逐个 tag */
function isAllScope(u: UserRow): boolean {
  return u.scope.length === 1 && u.scope[0] === '*'
}

// ── 自我保护（D5）──

/** 当前登录账号不可删除（否则会把自己踢下线） */
function isSelf(u: UserRow): boolean {
  return u.username === rpcClient.target
}

// ── 行主体点击 → main 区用户详情页（detailId=username 参与 App.vue
//    resolveTabId 去重：重开同一用户激活已有 tab 而非新建） ──

function openDetail(u: UserRow): void {
  emitViewAction({
    viewId: 'user-detail',
    action: 'open',
    params: { username: u.username, detailId: u.username, title: u.username },
  })
}

// ── 行操作：编辑 / 重置密码只发 view-action（Dialog 组件在 Task 5/6 落地）──

function onEdit(u: UserRow): void {
  emitViewAction({
    viewId: 'edit-user-dialog',
    action: 'open',
    params: { username: u.username, displayName: u.displayName, scope: u.scope },
  })
}

function onResetPassword(u: UserRow): void {
  emitViewAction({
    viewId: 'reset-password-dialog',
    action: 'open',
    params: { username: u.username },
  })
}

// ── 删除流程：内嵌 ModalDialog 确认（三级文案，D5 分级警示）──

const deleteDialogVisible = ref(false)
const deleteTarget = ref<UserRow | null>(null)

function confirmDelete(u: UserRow): void {
  deleteTarget.value = u
  deleteDialogVisible.value = true
}

/** 三级文案：基础 / 目标在线追加 / tunnel- 前缀隧道账号追加 */
const deleteMessages = computed<string[]>(() => {
  const u = deleteTarget.value
  if (!u) return []
  const msgs = [`确定删除用户 "${u.username}"？该操作不可恢复。`]
  if (u.online) msgs.push('该用户当前在线，连接不会被强制下线，重连时失效。')
  if (u.username.startsWith('tunnel-')) {
    msgs.push('疑似移动端隧道绑定账号，删除将导致对应移动端连接失效。')
  }
  return msgs
})

async function doDelete(): Promise<void> {
  const target = deleteTarget.value
  deleteTarget.value = null
  if (!target) return
  try {
    await deleteUser(target.username)
  } catch (e) {
    // 错误码 → 中文（useUsers 不吞错，View 层统一 toast——未公开的设计文档 §3）
    const code = (e as { code?: number })?.code ?? 0
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `删除失败：${describeUserError(code, message)}`, { source: 'user' })
  }
}

// ── 已登录设备（未公开的设计文档 §8）：会话（token）列表 + 吊销 ──
// 语义注意：「已登录设备」= 服务端会话表快照（含断线未过期设备），非活跃连接。
// 数据源与吊销逻辑 = useUserSessions 模块级单例（与 UserDetailView 详情页共享缓存）。

const expandedUser = ref<string | null>(null)
const { sessionsOf, sessionsLoading, loadSessions, revokeSession } = useUserSessions()

/** 展开/收起某用户的会话列表（展开时拉取 useradmin/sessionList {username}） */
async function toggleSessions(u: UserRow): Promise<void> {
  if (expandedUser.value === u.username) {
    expandedUser.value = null
    return
  }
  expandedUser.value = u.username
  await loadSessions(u.username)
}

// ── headerActions：new → 打开新建用户 Dialog；refresh → 刷新列表 ──

let unsubPanel: (() => void) | null = null
onMounted(() => {
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId !== 'user-management') return
    if (actionId === 'new') {
      emitViewAction({ viewId: 'create-user-dialog', action: 'open' })
    } else if (actionId === 'refresh') {
      void refresh()
    }
  })
})
onUnmounted(() => {
  unsubPanel?.()
})
</script>

<style scoped>
.user-management-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  font-size: 12px;
}

.users-loading {
  padding: 16px 10px;
  color: var(--text-secondary);
  text-align: center;
}

.users-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  gap: 8px;
  color: var(--text-secondary);
}

.empty-icon {
  font-size: 32px;
  opacity: 0.5;
}

.empty-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.user-list {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}

.user-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
  /* 会话面板展开时占满一整行（未公开的设计文档 §8） */
  flex-wrap: wrap;
}

.user-row:hover {
  background: var(--bg-hover);
}

/* 已登录设备（未公开的设计文档 §8）：会话（token）列表展开区 */
.session-panel {
  flex-basis: 100%;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  margin-top: 2px;
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  border-radius: 4px;
}

.session-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 3px 4px;
  font-size: 11px;
}

.session-device {
  min-width: 72px;
  color: var(--text-bright);
}

.session-time {
  color: var(--text-secondary);
  white-space: nowrap;
}

.session-empty {
  font-size: 11px;
  color: var(--text-secondary);
  padding: 2px 4px;
}

.row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

/* 行主体可点击开详情（操作按钮区/会话面板不受影响） */
.row-main.clickable {
  cursor: pointer;
}

.online-cell {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.online-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.online-dot.on {
  background: #4ec9b0;
}

.online-dot.off {
  background: var(--bg-lighter, #4a4d4f);
}

.online-text {
  font-size: 11px;
  color: #4ec9b0;
  white-space: nowrap;
}

.user-name {
  font-family: monospace;
  font-size: 12px;
  color: var(--text-bright);
  word-break: break-all;
}

.user-display {
  font-size: 12px;
  color: var(--text-primary);
  min-width: 0;
  word-break: break-all;
}

.scope-tags {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.scope-tag {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  background: var(--bg-light);
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
}

.scope-tag.all {
  color: #d7ba7d;
  background: rgba(215, 186, 125, 0.12);
  border-color: rgba(215, 186, 125, 0.4);
}

.user-created {
  font-size: 11px;
  color: var(--text-secondary);
  white-space: nowrap;
}

.row-actions {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
}

.op-btn {
  padding: 2px 8px;
  font-size: 11px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  background: var(--bg-darkest);
  color: var(--text-primary);
  cursor: pointer;
}

.op-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.op-btn.danger:hover:not(:disabled) {
  border-color: #f14c4c;
  color: #f14c4c;
}

.op-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
