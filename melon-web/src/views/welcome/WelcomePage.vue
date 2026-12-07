<template>
  <div class="welcome-scroll">
    <div class="welcome-page">
      <div class="welcome-logo">
        <img class="logo-icon" :src="watermelonLogo" alt="Melon" />
        <div class="logo-text">Melon Work</div>
      </div>
      <p class="welcome-version">版本 {{ MELON_VERSION }}（{{ MELON_BUILD_ID }}）</p>
      <p class="welcome-desc">基于 AI Harness 的插件化 Web IDE——前后端分离，Web / 桌面 / 移动多端接入，能力随插件扩展。</p>
      <div class="welcome-actions">
        <div class="welcome-btn" @click="openNewProject"><span class="btn-icon">+</span> 新建项目</div>
        <div class="welcome-btn" @click="handleOpenFolder"><span class="btn-icon">📂</span> 打开文件夹</div>
      </div>

      <!-- 最近工作区列表 -->
      <div v-if="recentProjects.length > 0" class="recent-section">
        <div class="recent-title">最近打开</div>
        <div class="recent-list">
          <div
            v-for="proj in recentProjects"
            :key="proj.path"
            class="recent-item"
            :title="proj.path"
            @click="openRecent(proj.path)"
          >
            <span class="recent-icon">📁</span>
            <div class="recent-info">
              <div class="recent-name">{{ proj.name }}</div>
              <div class="recent-path">{{ proj.path }}</div>
            </div>
            <span class="recent-time">{{ formatTime(proj.lastOpened) }}</span>
            <button
              class="recent-remove"
              title="从最近打开中移除"
              @click.stop="removeRecent(proj.path)"
            >×</button>
          </div>
        </div>
      </div>

      <!-- 加载中提示 -->
      <div v-if="loading" class="loading-hint">⟳ 加载最近工作区...</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import watermelonLogo from '@/assets/watermelon-mascot-128.png'
import { emitViewAction, emit } from '@/composables/useEventBus'
import { workspaceApi } from '@/api/workspace'
import { MELON_VERSION, MELON_BUILD_ID } from '@/version'

interface RecentProject {
  path: string
  name: string
  lastOpened: number
}

const recentProjects = ref<RecentProject[]>([])
const loading = ref(false)

function openNewProject() {
  emitViewAction({ viewId: 'new-project', action: 'open' })
}

function handleOpenFolder() {
  emitViewAction({ viewId: 'open-folder-dialog', action: 'open' })
}

/** 点击最近工作区：加载该工作区并恢复其上次打开的文件（per-workspace state） */
function openRecent(rootPath: string) {
  // 由 App.vue 订阅 workspace:load 事件统一处理：调 workspace/load(restore=true)
  // -> 后端恢复 per-workspace 文档 -> 前端恢复 tabs + 项目面板 + LSP/Git/AI 上下文
  emit('workspace:load', { rootPath, restore: true })
}

/** 从最近打开列表中移除一条（仅影响持久化列表，不影响工作区本身） */
async function removeRecent(rootPath: string) {
  try {
    await workspaceApi.removeRecent(rootPath)
    // 直接从本地 ref 移除，避免再次 getRecent
    recentProjects.value = recentProjects.value.filter(p => p.path !== rootPath)
  } catch {
    // 失败不阻塞欢迎页使用；后续可接 toast 提示
  }
}

function formatTime(ts: number): string {
  if (!ts) return ''
  const date = new Date(ts)
  const now = new Date()
  const isToday = date.toDateString() === now.toDateString()
  const yesterday = new Date(now.getTime() - 86400000)
  const isYesterday = date.toDateString() === yesterday.toDateString()
  const timeStr = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  if (isToday) return `今天 ${timeStr}`
  if (isYesterday) return `昨天 ${timeStr}`
  return date.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' })
}

onMounted(async () => {
  loading.value = true
  try {
    const result = await workspaceApi.getRecent()
    recentProjects.value = (result?.projects || []).slice(0, 8)
  } catch (e) {
    // 获取最近工作区失败不阻塞欢迎页使用
    recentProjects.value = []
  } finally {
    loading.value = false
  }
})
</script>

<style scoped>
/* 外层滚动容器：贴右边的滚动条，无 padding，无横向滚动。
   flex:1 + min-width:0 确保作为 .main-view 的 flex item 填满宽度，
   否则宽度按内容收缩、右侧留白，滚动条不贴边。 */
.welcome-scroll {
  flex: 1;
  min-width: 0;
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
}

/* 深色滚动条，与 Left/Right/Bottom 面板保持一致 */
.welcome-scroll::-webkit-scrollbar { width: 8px; height: 8px; }
.welcome-scroll::-webkit-scrollbar-track { background: transparent; }
.welcome-scroll::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.welcome-scroll::-webkit-scrollbar-thumb:hover { background: #5a5d5f; }

/* 内层居中容器：min-height: 100% 保证内容不足一屏时垂直居中，
   内容超出一屏时自然向下扩展，由外层滚动 */
.welcome-page {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 100%;
  color: var(--text-primary);
  gap: 12px;
  padding: 24px;
  box-sizing: border-box;
}

.welcome-logo {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 8px;
}

.logo-icon {
  width: 56px;
  height: 56px;
  border-radius: 10px;
}

.logo-text { font-size: 24px; font-weight: 700; color: var(--text-bright); }

.welcome-version { font-size: 12px; color: var(--text-secondary); }

.welcome-desc {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.6;
  max-width: 400px;
  text-align: center;
}

.welcome-actions {
  display: flex;
  gap: 12px;
  margin-top: 16px;
}

.welcome-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  background: var(--bg-medium);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  font-size: 12px;
  cursor: pointer;
  color: var(--text-primary);
}

.welcome-btn:hover {
  background: var(--bg-hover);
  border-color: var(--accent-orange);
}

.btn-icon { font-size: 14px; }

/* 最近工作区列表 */
.recent-section {
  width: 100%;
  max-width: 520px;
  margin-top: 20px;
}

.recent-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.6px;
  margin-bottom: 8px;
  padding: 0 4px;
}

.recent-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.recent-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 6px;
  cursor: pointer;
  border: 1px solid transparent;
}

.recent-item:hover {
  background: var(--bg-hover);
  border-color: var(--border-color);
}

.recent-icon {
  font-size: 18px;
  flex-shrink: 0;
}

.recent-info {
  flex: 1;
  min-width: 0;
}

.recent-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-bright);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-path {
  font-size: 11px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-top: 2px;
}

.recent-time {
  font-size: 10px;
  color: var(--text-secondary);
  flex-shrink: 0;
  white-space: nowrap;
}

/* hover 才显示的删除按钮（参考 NotificationCenter.vue .nc-item-close） */
.recent-remove {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  border-radius: 3px;
  opacity: 0;
  transition: opacity 0.15s ease;
}
.recent-item:hover .recent-remove {
  opacity: 1;
}
.recent-remove:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.loading-hint {
  font-size: 11px;
  color: var(--text-secondary);
  margin-top: 8px;
}
</style>
