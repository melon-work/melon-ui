<template>
  <div class="user-detail-view">
    <!-- 加载中（首载无数据时整区提示） -->
    <div v-if="loading && users.length === 0" class="loading-hint">加载用户列表…</div>

    <!-- 空态：username 无效 / 用户已被删除 -->
    <div v-else-if="!user" class="detail-empty">
      <div class="empty-icon">👤</div>
      <div class="empty-title">该用户不存在或已被删除</div>
      <div class="empty-id">{{ username || '（未指定 username）' }}</div>
    </div>

    <template v-else>
      <!-- 头部：用户名/显示名/在线状态 + 操作聚合（编辑/重置密码开既有 dialog） -->
      <div class="detail-header">
        <span class="detail-icon">👤</span>
        <div class="detail-title-block">
          <div class="detail-name-row">
            <span class="detail-name">{{ user.username }}</span>
            <span class="online-badge" :class="user.online ? 'on' : 'off'">
              {{ user.online ? `在线 ${onlineMinutes(user)} 分钟` : '离线' }}
            </span>
          </div>
          <div class="detail-sub">{{ user.displayName }}</div>
        </div>
        <div class="detail-actions">
          <button class="op-btn" @click="onEdit">编辑</button>
          <button class="op-btn" @click="onResetPassword">重置密码</button>
          <button class="op-btn" :disabled="loading" @click="refreshAll">刷新</button>
        </div>
      </div>

      <!-- 正文（滚动区）：基本信息（scopes 全量 tag）+ 已登录设备 -->
      <div class="detail-body">
        <section class="detail-section">
          <div class="section-title">基本信息</div>
          <div class="info-grid">
            <span class="info-label">用户名</span>
            <span class="info-value mono">{{ user.username }}</span>
            <span class="info-label">显示名</span>
            <span class="info-value">{{ user.displayName }}</span>
            <span class="info-label">创建时间</span>
            <span class="info-value">{{ formatTime(user.createdAt) }}</span>
            <span class="info-label">在线状态</span>
            <span class="info-value">
              <template v-if="user.online">在线（{{ onlineMinutes(user) }} 分钟）</template>
              <template v-else>离线</template>
            </span>
            <span class="info-label">scope</span>
            <span class="info-value">
              <span v-if="isAllScope(user)" class="scope-tag all">全部权限</span>
              <template v-else>
                <span v-for="s in user.scope" :key="s" class="scope-tag">{{ s }}</span>
                <span v-if="!user.scope.length" class="info-none">无</span>
              </template>
            </span>
          </div>
        </section>

        <section class="detail-section section-sessions">
          <div class="section-title">已登录设备（{{ sessions.length }}）</div>
          <!-- 「已登录设备」= 服务端会话表快照（含断线未过期设备），非活跃连接 -->
          <div v-if="loadingSessions" class="session-empty">加载会话中…</div>
          <div v-else-if="sessions.length === 0" class="session-empty">暂无已登录设备</div>
          <div v-else class="session-table">
            <div v-for="s in sessions" :key="s.sessionId" class="session-row">
              <span class="session-device">{{ s.device }}</span>
              <span class="session-id mono">{{ s.sessionId }}</span>
              <span class="session-time">最近活跃 {{ formatTime(s.lastActiveAt) }}</span>
              <span class="session-time">登录 {{ formatTime(s.createdAt) }}</span>
              <span class="session-time">过期 {{ formatTime(s.expiresAt) }}</span>
              <button class="op-btn danger" @click="revokeSession(user.username, s.sessionId)">
                吊销
              </button>
            </div>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>

<!-- 用户详情页（main 区视图，user-detail）：
     由 UserManagementView 面板行点击 emitViewAction 打开（params.username/
     detailId/title）；数据源 = useUsers 模块级单例（与面板共享 user/list +
     client/list + scope/get join 缓存）。头部（用户名/显示名/在线徽标）+
     基本信息（创建时间/scope 全量 tag——["*"] 单"全部权限" tag）+
     已登录设备区段（useUserSessions 共享面板的会话数据源与吊销逻辑，
     username/用户出现即拉取）+ 操作聚合（「编辑」「重置密码」开既有 dialog，
     复用面板 emitViewAction params）。删除留在面板行内（三级确认文案面板已有）。 -->
<script setup lang="ts">
import { computed, watch } from 'vue'
import { useUsers, type UserRow } from '@/composables/useUsers'
import { useUserSessions } from '@/composables/useUserSessions'
import { emitViewAction } from '@/composables/useEventBus'

// MainView 按 viewId 单挂载点 v-show 复用组件实例：切 tab 时 data 原地变化，
// 必须 computed 响应（SystemEntityDetailView 的 entityId 同范式），不得 setup 期快照。
const props = defineProps<{
  data?: { username?: string }
}>()

const { users, loading, refresh } = useUsers()
const { sessionsOf, sessionsLoading, loadSessions, revokeSession } = useUserSessions()

const username = computed(() => props.data?.username || '')
const user = computed(() => users.value.find((u) => u.username === username.value) ?? null)

const sessions = computed(() => sessionsOf.value[username.value] ?? [])
const loadingSessions = computed(() => !!sessionsLoading.value[username.value])

// 用户出现（列表首载完成或 tab 原地切换）即拉取其会话；吊销后由共享层自动刷新
watch(
  () => user.value?.username,
  (u) => {
    if (u) void loadSessions(u)
  },
  { immediate: true },
)

// ── 展示辅助（与 UserManagementView 同源规则） ──

/** 在线时长（分钟，向下取整）：onlineSeconds 是 elapsed 秒数（契约陷阱见 未公开的设计文档 §6） */
function onlineMinutes(u: UserRow): number {
  return Math.floor(u.onlineSeconds / 60)
}

/** 会话/创建时间（unix 秒 → 本地日期时间，含时刻） */
function formatTime(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString()
}

/** scope 展示：["*"] → 单个"全部权限" tag；否则逐个 tag */
function isAllScope(u: UserRow): boolean {
  return u.scope.length === 1 && u.scope[0] === '*'
}

// ── 操作聚合：复用面板行操作的 emitViewAction params 开既有 dialog ──

function onEdit(): void {
  if (!user.value) return
  emitViewAction({
    viewId: 'edit-user-dialog',
    action: 'open',
    params: {
      username: user.value.username,
      displayName: user.value.displayName,
      scope: user.value.scope,
    },
  })
}

function onResetPassword(): void {
  if (!user.value) return
  emitViewAction({
    viewId: 'reset-password-dialog',
    action: 'open',
    params: { username: user.value.username },
  })
}

/** 刷新兜底：用户列表（基本信息/在线态）+ 会话设备两路 */
function refreshAll(): void {
  void refresh()
  if (username.value) void loadSessions(username.value)
}
</script>

<style scoped>
.user-detail-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  overflow: hidden;
  font-size: 12px;
}

.loading-hint {
  padding: 24px;
  color: var(--text-secondary);
  text-align: center;
}

.detail-empty {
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

.empty-id {
  font-family: monospace;
  font-size: 11px;
}

.detail-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border-color);
}

.detail-icon {
  font-size: 32px;
}

.detail-title-block {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.detail-name-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.detail-name {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-bright);
  font-family: monospace;
  word-break: break-all;
}

.detail-sub {
  font-size: 12px;
  color: var(--text-secondary);
}

.online-badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 3px;
  white-space: nowrap;
}

.online-badge.on {
  color: #4ec9b0;
  background: rgba(78, 201, 176, 0.12);
}

.online-badge.off {
  color: var(--text-secondary);
  background: var(--bg-light);
}

.detail-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.detail-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.detail-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.section-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-bright);
  border-bottom: 1px solid var(--border-color);
  padding-bottom: 4px;
}

.info-grid {
  display: grid;
  grid-template-columns: 56px 1fr;
  gap: 6px 12px;
  align-items: baseline;
}

.info-label {
  color: var(--text-secondary);
}

.info-value {
  color: var(--text-primary);
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  align-items: baseline;
}

.info-none {
  color: var(--text-secondary);
}

.mono {
  font-family: monospace;
}

.scope-tag {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  background: var(--bg-light);
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
  font-family: monospace;
}

.scope-tag.all {
  color: #d7ba7d;
  background: rgba(215, 186, 125, 0.12);
  border-color: rgba(215, 186, 125, 0.4);
}

.session-empty {
  color: var(--text-secondary);
}

.session-table {
  border: 1px solid var(--border-color);
  border-radius: 4px;
  overflow: hidden;
}

.session-row {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 4px 10px;
}

.session-row + .session-row {
  border-top: 1px solid var(--border-color);
}

.session-device {
  min-width: 96px;
  color: var(--text-bright);
}

.session-id {
  font-size: 11px;
  color: var(--text-secondary);
}

.session-time {
  color: var(--text-secondary);
  white-space: nowrap;
}

.session-row .op-btn {
  margin-left: auto;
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
