<template>
  <!-- 无项目时徽章常驻并显示"最近项目"：标题栏始终保有打开/切换项目的入口 -->
  <div class="project-name-badge" ref="rootRef">
    <div class="badge-trigger" :title="projectName ? '切换项目' : '打开最近项目'" @click.stop="toggleMenu">
      <span class="project-name">{{ badgeLabel }}</span>
      <span class="badge-caret" :class="{ open: menuExpanded }">▾</span>
    </div>
    <div v-if="menuExpanded" class="project-menu-popup submenu-popup">
      <div v-if="loading" class="recent-hint">⟳ 加载最近项目...</div>
      <template v-else-if="recentProjects.length > 0">
        <div class="submenu-label">最近项目</div>
        <div
          v-for="proj in recentProjects"
          :key="proj.path"
          class="submenu-item recent-row"
          :title="proj.path"
          @click="openRecent(proj)"
        >
          <span class="recent-name">{{ proj.name }}</span>
          <span v-if="proj.path === currentRootPath" class="current-check">✓</span>
          <button
            v-else
            class="recent-remove"
            title="从最近项目中移除"
            @click.stop="removeRecent(proj)"
          >×</button>
        </div>
      </template>
      <div v-else class="recent-hint">暂无最近项目</div>
      <div class="submenu-separator"></div>
      <div class="submenu-item" @click="openFolder"><span>打开项目…</span></div>
    </div>
  </div>
</template>

<script setup lang="ts">
// ProjectNameBadge —— TitleBar areas.center 自治组件（title-bar.json 配置驱动）。
// 徽标 = 当前工作区显示名，点击弹出最近项目下拉 + 打开项目入口；
// 未打开项目时回落显示"最近项目"，保证标题栏随时可切换/打开项目。
// 自治契约（与 InstanceSwitcher/UserMenu 同交互模式）：直接经 workspaceApi 读写
// 最近项目列表，切换经 workspace:load 事件交 App.vue 统一处理（LSP 重启/面板恢复/
// 上下文注入），自带点击外部收起守卫，不依赖 TitleBar 任何内部状态。
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { on, emit, emitViewAction } from '@/composables/useEventBus'
import { workspaceApi } from '@/api/workspace'

interface RecentProject {
  path: string
  name: string
  lastOpened: number
}

const rootRef = ref<HTMLElement | null>(null)
const projectName = ref('')
const currentRootPath = ref('')
const menuExpanded = ref(false)
const loading = ref(false)
const recentProjects = ref<RecentProject[]>([])

/** 徽标文案：无项目时回落"最近项目"（下拉入口语义不变） */
const badgeLabel = computed(() => projectName.value || '最近项目')

let unsub: (() => void) | null = null

onMounted(() => {
  // 工作区显示名由 App.vue 在 workspace/opened 通知中广播（后端 Path::file_name
  // 生成的权威 name + rootPath）。禁止从文件路径猜测——旧实现取路径第一段，
  // Windows 下显示盘符 "E:"，POSIX 下为空串。rootPath 用于下拉中标记当前项目。
  unsub = on('project-name-update', (payload: { name?: string; rootPath?: string }) => {
    projectName.value = payload?.name || ''
    currentRootPath.value = payload?.rootPath || ''
  })
  document.addEventListener('click', onDocClick)
})

onUnmounted(() => {
  if (unsub) unsub()
  document.removeEventListener('click', onDocClick)
})

function toggleMenu(): void {
  if (menuExpanded.value) {
    menuExpanded.value = false
  } else {
    // 每次展开都重新拉取（切换/移除后回到徽标时列表不陈旧），失败显示空态不阻塞
    menuExpanded.value = true
    loading.value = true
    workspaceApi
      .getRecent()
      .then((result) => {
        recentProjects.value = result?.projects || []
      })
      .catch(() => {
        recentProjects.value = []
      })
      .finally(() => {
        loading.value = false
      })
  }
}

/** 点击最近项目：当前项目仅收起；其余经 workspace:load 事件由 App.vue 的
 *  loadWorkspace 统一切换（resetMainToWelcome + LSP shutdown + 恢复 per-workspace
 *  文档/面板 + 上下文注入），切换成功后 workspace/opened 会推回新项目名。 */
function openRecent(proj: RecentProject): void {
  menuExpanded.value = false
  if (proj.path === currentRootPath.value) return
  emit('workspace:load', { rootPath: proj.path, restore: true })
}

/** 打开项目…：弹出 open-folder-dialog 视图（与欢迎页"打开文件夹"同入口） */
function openFolder(): void {
  menuExpanded.value = false
  emitViewAction({ viewId: 'open-folder-dialog', action: 'open' })
}

/** 从最近项目列表移除一条（仅影响持久化列表，不影响工作区运行状态）；
 *  当前项目行显示 ✓ 不可移除，避免"移除当前项目"的歧义 */
async function removeRecent(proj: RecentProject): Promise<void> {
  try {
    await workspaceApi.removeRecent(proj.path)
    recentProjects.value = recentProjects.value.filter((p) => p.path !== proj.path)
  } catch {
    // 失败不阻塞下拉使用
  }
}

// 点击组件外部收起下拉（自治守卫，与 InstanceSwitcher 同模式）
function onDocClick(e: MouseEvent) {
  if (menuExpanded.value && rootRef.value && !rootRef.value.contains(e.target as HTMLElement)) {
    menuExpanded.value = false
  }
}
</script>

<style scoped>
.project-name-badge {
  position: relative;
  display: flex;
  align-items: center;
  font-size: 12px;
  white-space: nowrap;
  /* 徽标需交互，禁拖拽（Electron 下 drag region 会吞掉点击，见 SearchBox 355f9fa 同款修复） */
  -webkit-app-region: no-drag;
}

.badge-trigger {
  height: 24px;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border-radius: 4px;
  cursor: pointer;
  color: var(--text-secondary);
}

.badge-trigger:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.project-name {
  font-weight: 500;
}

.badge-caret {
  font-size: 10px;
  transition: transform 0.15s ease;
}

.badge-caret.open {
  transform: rotate(180deg);
}

.project-menu-popup {
  top: calc(100% + 2px);
  left: 0;
  right: auto;
  min-width: 240px;
  max-width: 380px;
}

.submenu-label {
  padding: 4px 16px 2px;
  font-size: 10px;
  font-weight: 600;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.6px;
}

.recent-row {
  gap: 8px;
}

.recent-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.current-check {
  color: var(--accent-green, #499c54);
  flex-shrink: 0;
}

/* hover 才显示的移除按钮（与欢迎页 recent-remove 同模式） */
.recent-remove {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  border-radius: 3px;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.recent-row:hover .recent-remove {
  opacity: 1;
}

.recent-remove:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.recent-hint {
  padding: 6px 16px;
  font-size: 11px;
  color: var(--text-secondary);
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
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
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

.submenu-separator {
  height: 1px;
  background: var(--border-color);
  margin: 4px 8px;
}
</style>
