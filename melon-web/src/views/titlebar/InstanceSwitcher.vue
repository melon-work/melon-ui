<template>
  <!-- 实例切换器（未公开的设计文档 §7）：徽章 = activeProfile 名，下拉 = 本机实例 + 各远程 +
       管理连接…。与用户下拉同交互模式；实例切换是连接级（不吊销 token），区别于身份级登出 -->
  <div class="instance-menu" ref="rootRef">
    <div class="instance-badge" title="切换连接实例" @click.stop="toggleInstanceMenu">🖥 {{ activeProfileName }}</div>
    <div v-if="instanceMenuExpanded" class="instance-menu-popup submenu-popup">
      <div
        v-for="p in profiles"
        :key="p.id"
        class="submenu-item"
        :title="p.id === activeProfileId ? '当前连接的实例' : '将断开当前实例连接'"
        @click="onSelectProfile(p)"
      >
        <span>{{ p.name }}</span>
        <span v-if="p.id === activeProfileId" class="instance-check">✓</span>
      </div>
      <div class="submenu-separator"></div>
      <div class="submenu-item" @click="onOpenManageDialog"><span>管理连接…</span></div>
    </div>

    <!-- 管理连接 Dialog（未公开的设计文档 §7，轻量自包含）：profile 列表 + 新增/重命名/删除；
         不含「测试连接」（登录本身就是测试） -->
    <div v-if="manageVisible" class="manage-overlay" @click.self="manageVisible = false">
      <div class="manage-dialog">
        <div class="manage-header">管理连接</div>
        <div class="manage-list">
          <div v-for="p in profiles" :key="p.id" class="manage-row">
            <template v-if="renamingId === p.id">
              <input v-model="renamingName" class="manage-input name" @keydown.enter="commitRename(p)" />
              <button class="manage-op" @click="commitRename(p)">确定</button>
            </template>
            <template v-else>
              <span class="manage-name">{{ p.name }}</span>
              <span class="manage-url">{{ p.type === 'local' ? '（本机，自动推导）' : p.url }}</span>
            </template>
            <button class="manage-op" :disabled="renamingId === p.id" @click="startRename(p)">重命名</button>
            <button
              class="manage-op danger"
              :disabled="p.id === activeProfileId"
              :title="p.id === activeProfileId ? '当前连接的实例不可删除' : undefined"
              @click="deleteProfile(p)"
            >
              删除
            </button>
          </div>
        </div>
        <div class="manage-add">
          <input v-model="newName" class="manage-input" placeholder="名称（如 远程A）" />
          <input v-model="newUrl" class="manage-input" placeholder="地址 ws://host:port" />
          <button class="manage-op" :disabled="!newName.trim() || !newUrl.trim()" @click="addProfile">添加</button>
        </div>
        <div class="manage-footer">
          <button class="manage-op" @click="manageVisible = false">关闭</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// InstanceSwitcher —— TitleBar areas.right 自治组件（title-bar.json 配置驱动）
// 从 TitleBar.vue 抽取：连接实例徽章 + 切换下拉 + 管理连接 Dialog。
// 自治契约：直接读写 profiles 存储，切换经 setActive + reloadApp 全量复位，
// 自带点击外部收起守卫，不依赖 TitleBar 任何内部状态。
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { listProfiles, getActiveId, setActive, saveProfile, removeProfile, type Profile } from '@/api/profiles'
import { reloadApp } from '@/composables/useBoot'

const rootRef = ref<HTMLElement | null>(null)
const instanceMenuExpanded = ref(false)

const profiles = ref<Profile[]>([])
const activeProfileId = ref<string | null>(null)

function refreshProfiles(): void {
  profiles.value = listProfiles()
  activeProfileId.value = getActiveId()
}
refreshProfiles()

/** 徽章：local 显示「本地」；remote 显示 profile 名 */
const activeProfileName = computed(
  () => profiles.value.find((p) => p.id === activeProfileId.value)?.name ?? '本地',
)

function toggleInstanceMenu() {
  instanceMenuExpanded.value = !instanceMenuExpanded.value
}

/** 选择实例 = setActive + reload（立即执行，D2 全量状态复位；切走远程不吊销其 token，
 *  回来免登录——连接级切换，与退出登录的身份级语义相区分） */
function onSelectProfile(p: Profile) {
  if (p.id === activeProfileId.value) {
    instanceMenuExpanded.value = false
    return
  }
  setActive(p.id)
  reloadApp()
}

// ── 管理连接 Dialog（轻量）：新增 / 重命名 / 删除（active 不可删）──
const manageVisible = ref(false)
const newName = ref('')
const newUrl = ref('')
const renamingId = ref<string | null>(null)
const renamingName = ref('')

function onOpenManageDialog() {
  instanceMenuExpanded.value = false
  refreshProfiles()
  renamingId.value = null
  manageVisible.value = true
}

function addProfile(): void {
  const name = newName.value.trim()
  const url = newUrl.value.trim()
  if (!name || !url) return
  saveProfile({ id: '', name, type: 'remote', url })
  newName.value = ''
  newUrl.value = ''
  refreshProfiles()
}

function startRename(p: Profile): void {
  renamingId.value = p.id
  renamingName.value = p.name
}

function commitRename(p: Profile): void {
  const name = renamingName.value.trim()
  if (name) {
    saveProfile({ ...p, name })
    refreshProfiles()
  }
  renamingId.value = null
}

function deleteProfile(p: Profile): void {
  // active 不可删（api 层 removeProfile 有回退，UI 层先禁掉避免歧义）
  if (p.id === activeProfileId.value) return
  removeProfile(p.id)
  refreshProfiles()
}

// 点击组件外部收起下拉（自治守卫，不再依赖 TitleBar onDocClick）；
// 管理 Dialog 为 fixed 遮罩在组件 DOM 内，点击其中不收起（contains 判定自然覆盖）
function onDocClick(e: MouseEvent) {
  if (instanceMenuExpanded.value && rootRef.value && !rootRef.value.contains(e.target as HTMLElement)) {
    instanceMenuExpanded.value = false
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
.instance-menu {
  position: relative;
  display: flex;
  align-items: center;
  margin-right: 4px;
  /* 徽章需交互，禁拖拽 */
  -webkit-app-region: no-drag;
}

.instance-badge {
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

.instance-badge:hover { background: var(--bg-hover); color: var(--text-bright); }

.instance-menu-popup {
  top: calc(100% + 2px);
  left: 0;
  right: auto;
}

.instance-check {
  color: var(--accent-green, #499c54);
  margin-left: 12px;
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

.submenu-separator {
  height: 1px;
  background: var(--border-color);
  margin: 4px 8px;
}

/* ── 管理连接 Dialog（轻量，fixed 居中遮罩） ── */
.manage-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 3000;
  -webkit-app-region: no-drag;
}

.manage-dialog {
  width: 420px;
  max-width: 90vw;
  background: var(--bg-dark, #2b2d30);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
}

.manage-header {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-white, #dfdfdf);
}

.manage-list {
  display: flex;
  flex-direction: column;
  max-height: 220px;
  overflow-y: auto;
}

.manage-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 4px;
  border-bottom: 1px solid var(--border-color);
  font-size: 12px;
}

.manage-name {
  color: var(--text-bright);
  min-width: 64px;
}

.manage-url {
  flex: 1;
  min-width: 0;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.manage-add {
  display: flex;
  align-items: center;
  gap: 8px;
}

.manage-input {
  height: 28px;
  padding: 0 8px;
  flex: 1;
  min-width: 0;
  background: var(--bg-medium, #313336);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  font-size: 12px;
  outline: none;
}

.manage-input:focus { border-color: var(--accent-orange); }

.manage-input.name { min-width: 64px; flex: 0 0 96px; }

.manage-op {
  padding: 4px 10px;
  font-size: 11px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  background: var(--bg-darkest);
  color: var(--text-primary);
  cursor: pointer;
  flex-shrink: 0;
}

.manage-op:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.manage-op.danger:hover:not(:disabled) {
  border-color: #f14c4c;
  color: #f14c4c;
}

.manage-op:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.manage-footer {
  display: flex;
  justify-content: flex-end;
}
</style>
