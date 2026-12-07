<template>
  <!-- 用户徽章 + 下拉（用户管理 v2 D9）：登录后显示当前用户，未登录/登出自动隐藏。
       target 为普通 getter 非响应式，用 authState.isAuthenticated（reactive）做渲染门 -->
  <div v-if="authState.isAuthenticated && rpcClient.target" class="user-menu" ref="rootRef">
    <div class="user-badge" @click.stop="toggleUserMenu">👤 {{ rpcClient.target }}</div>
    <div v-if="userMenuExpanded" class="user-menu-popup submenu-popup">
      <div class="submenu-item" @click="onUserChangePassword"><span>修改密码</span></div>
      <div class="submenu-item" @click="onOpenUserManagement"><span>用户管理</span></div>
      <div class="submenu-item" @click="onLogout"><span>退出登录</span></div>
    </div>
  </div>
</template>

<script setup lang="ts">
// UserMenu —— TitleBar areas.right 自治组件（title-bar.json 配置驱动）
// 从 TitleBar.vue 抽取：登录身份展示 + 修改密码 / 用户管理 / 退出登录入口。
// 自治契约：直接读 rpcClient/authState/profiles，经事件总线打开对话框/面板，
// 自带点击外部收起守卫，不依赖 TitleBar 任何内部状态。
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { emitViewAction } from '@/composables/useEventBus'
import { rpcClient, authState } from '@/api/client'
import { api } from '@/api/index'
import { listProfiles, getActiveId } from '@/api/profiles'
import { isDesktopMode } from '@/composables/useBoot'

const rootRef = ref<HTMLElement | null>(null)
const userMenuExpanded = ref(false)

function toggleUserMenu() {
  userMenuExpanded.value = !userMenuExpanded.value
}

function closeUserMenu() {
  userMenuExpanded.value = false
}

/** 当前 profile 类型（onLogout 判定 desktop 本地桥语义是否适用） */
const activeProfileType = computed(
  () => listProfiles().find((p) => p.id === getActiveId())?.type ?? 'local',
)

/** 下拉项：修改密码（个人改密 Dialog） */
function onUserChangePassword() {
  emitViewAction({ viewId: 'change-my-password-dialog', action: 'open' })
  closeUserMenu()
}

/** 下拉项：用户管理面板（与图标栏 👤 等价入口） */
function onOpenUserManagement() {
  emitViewAction({ viewId: 'user-management', action: 'open' })
  closeUserMenu()
}

/** 下拉项：退出登录（未公开的设计文档 §7 身份级）——吊销当前实例会话 token + 断开 + 清本机
 * 凭据落登录页（logout 内部 sessionRevokeSelf → disconnect → 清落盘 token）。
 * desktop **本地**（skipAuth 桥）无凭据可吊销，保留既有语义（关窗口）；
 * desktop + remote 有真实凭据，与 web 同构走 logout（否则点登出变成关整个 IDE 窗口） */
function onLogout() {
  closeUserMenu()
  if (isDesktopMode() && activeProfileType.value !== 'remote') {
    api.close()
    return
  }
  rpcClient.logout().catch((e) => console.warn('[UserMenu] logout failed:', e))
}

// 点击组件外部收起下拉（自治守卫，不再依赖 TitleBar onDocClick）
function onDocClick(e: MouseEvent) {
  if (userMenuExpanded.value && rootRef.value && !rootRef.value.contains(e.target as HTMLElement)) {
    userMenuExpanded.value = false
  }
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
})

onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
})
</script>

<style scoped>
.user-menu {
  position: relative;
  display: flex;
  align-items: center;
  margin-right: 4px;
  /* 徽章需交互，禁拖拽 */
  -webkit-app-region: no-drag;
}

.user-badge {
  height: 24px;
  display: flex;
  align-items: center;
  padding: 0 8px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
  color: var(--text-primary);
  white-space: nowrap;
}

.user-badge:hover { background: var(--bg-hover); color: var(--text-bright); }

/* 下拉面板：叠加 submenu-popup 复用其视觉（背景/边框/阴影/条目样式），
   此处只补相对徽章的锚定 */
.user-menu-popup {
  top: calc(100% + 2px);
  left: 0;
}

/* ── submenu-popup 视觉模式（与 TitleBar 主菜单同构，scoped 自治副本） ── */
.submenu-popup {
  position: absolute;
  min-width: 180px;
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  border-radius: 0 0 6px 6px;
  padding: 4px 0;
  display: flex;
  flex-direction: column;
  box-shadow: 0 4px 12px rgba(0,0,0,0.5);
  z-index: 1001;
}

.submenu-item {
  padding: 6px 16px;
  cursor: pointer;
  font-size: 12px;
  color: var(--text-primary);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.submenu-item:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}
</style>
