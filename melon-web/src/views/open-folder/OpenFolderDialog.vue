<template>
  <div class="open-folder-dialog" @keydown="handleKeydown">
    <div class="dialog-content">
    <!-- 左侧快捷入口栏 -->
    <div class="sidebar">
      <div class="sidebar-section">
        <div class="sidebar-title">位置</div>
        <div
          class="sidebar-item"
          :class="{ active: currentPath === homePath }"
          @click="navigateTo(homePath)"
        >
          <span class="sidebar-icon">🏠</span>
          <span>Home</span>
        </div>
      </div>
      <div v-if="recentProjects.length > 0" class="sidebar-section">
        <div class="sidebar-title">最近项目</div>
        <div
          v-for="proj in recentProjects.slice(0, 6)"
          :key="proj.path"
          class="sidebar-item"
          :class="{ active: currentPath === proj.path }"
          :title="proj.path"
          @click="navigateTo(proj.path)"
        >
          <span class="sidebar-icon">📂</span>
          <span class="sidebar-label">{{ proj.name }}</span>
        </div>
      </div>
    </div>

    <!-- 右侧主内容区 -->
    <div class="main-content">
      <!-- 路径输入 + 工具栏 -->
      <div class="top-bar">
        <button
          class="tool-btn"
          title="上级目录"
          :disabled="!canGoUp"
          @click="navigateUp"
        >
          ↑
        </button>
        <input
          ref="pathInput"
          v-model="pathInputValue"
          class="path-input"
          placeholder="输入路径按 Enter 跳转..."
          @keydown.enter="handlePathInput"
        />
        <button class="tool-btn" title="刷新" @click="refresh">⟳</button>
        <button class="tool-btn" title="新建文件夹" @click="startNewFolder">🗁</button>
      </div>

      <!-- 面包屑 -->
      <div class="breadcrumb-bar">
        <span
          v-for="(segment, idx) in breadcrumbSegments"
          :key="segment.path || segment.name"
          class="breadcrumb-segment"
          :class="{ root: idx === 0 }"
          @click="navigateToSegment(idx)"
        >
          {{ segment.name }}
        </span>
      </div>

      <!-- 搜索框 -->
      <div class="search-bar">
        <span class="search-icon">🔍</span>
        <input
          ref="searchInput"
          v-model="filterText"
          class="search-input"
          placeholder="搜索当前文件夹... (Ctrl+F)"
          @keydown="handleSearchKeydown"
        />
        <button v-if="filterText" class="search-clear" @click="filterText = ''">✕</button>
      </div>

      <!-- 文件列表 -->
      <div class="file-list-container">
        <!-- 列头 -->
        <div class="file-list-header">
          <div class="header-cell header-name" @click="toggleSort('name')">
            名称
            <span v-if="sortBy === 'name'" class="sort-indicator">{{ sortAsc ? '▲' : '▼' }}</span>
          </div>
          <div class="header-cell header-size" @click="toggleSort('size')">
            大小
            <span v-if="sortBy === 'size'" class="sort-indicator">{{ sortAsc ? '▲' : '▼' }}</span>
          </div>
          <div class="header-cell header-modified" @click="toggleSort('modified')">
            修改时间
            <span v-if="sortBy === 'modified'" class="sort-indicator">{{ sortAsc ? '▲' : '▼' }}</span>
          </div>
        </div>

        <div ref="fileListEl" class="file-list" tabindex="0" @click.self="clearSelection" @keydown="handleListKeydown">
          <div v-if="loading" class="loading-state">⟳ 加载中...</div>
          <div v-else-if="error" class="error-state">
            <span class="error-icon">⚠</span> {{ error }}
          </div>
          <div v-else-if="entries.length === 0 && !showNewFolderInput" class="empty-state">(空文件夹)</div>

          <!-- 新建文件夹输入行 -->
          <div v-if="showNewFolderInput" class="file-item new-folder-row">
            <span class="file-icon folder">📁</span>
            <input
              ref="newFolderInput"
              v-model="newFolderName"
              class="new-folder-input"
              placeholder="新文件夹名称..."
              @keydown.enter="confirmNewFolder"
              @keydown.esc="cancelNewFolder"
              @blur="cancelNewFolder"
            />
          </div>

          <div
            v-for="entry in filteredEntries"
            :key="entry.name"
            class="file-item"
            :class="{ selected: selectedName === entry.name, 'is-folder': entry.isDirectory }"
            @click="selectEntry(entry)"
            @dblclick="handleDoubleClick(entry)"
          >
            <div class="file-name-cell">
              <span class="file-icon" :class="{ folder: entry.isDirectory }">{{ getIcon(entry) }}</span>
              <span class="file-name" :class="{ 'is-file': !entry.isDirectory }">{{ entry.name }}</span>
            </div>
            <div class="file-size-cell">{{ formatSize(entry) }}</div>
            <div class="file-modified-cell">{{ formatDate(entry.modified) }}</div>
          </div>
        </div>
      </div>

      <!-- 底部状态栏 -->
      <div class="status-bar">
        <span>{{ filteredEntries.length }} 个项目</span>
        <span v-if="selectedName" class="selected-info">已选择: {{ selectedName }}</span>
      </div>
    </div>
    </div>
    <!-- 自带按钮栏（未公开的设计文档 §3.5：按钮由页面自己负责） -->
    <div class="dialog-footer-bar">
      <button class="dialog-btn primary" @click="handleOpen">{{ isSelectMode ? '选择此文件夹' : '打开' }}</button>
      <button class="dialog-btn" @click="handleClose">取消</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch, nextTick } from 'vue'
import { fsApi } from '@/api/fs'
import { workspaceApi } from '@/api/workspace'
import { emitViewAction , emit } from '@/composables/useEventBus'
import { switchWorkspace } from '@/composables/useWorkspaceSwitch'

interface FsEntry {
  name: string
  isDirectory: boolean
  size?: number
  modified?: number
}

const props = defineProps<{
  params?: any
}>()

const currentPath = ref('.')
const pathInputValue = ref('.')
const initialPathLoaded = ref(false)
const entries = ref<FsEntry[]>([])
const selectedName = ref('')
const loading = ref(false)
const error = ref('')
const recentProjects = ref<{ path: string; name: string; lastOpened: number }[]>([])
const homePath = ref('.')
const platform = ref<'windows' | 'linux' | 'macos'>('linux')
const drives = ref<string[]>([])

// 新建文件夹状态
const showNewFolderInput = ref(false)
const newFolderName = ref('')
const newFolderInput = ref<HTMLInputElement>()
const pathInput = ref<HTMLInputElement>()

// 搜索
const filterText = ref('')
const searchInput = ref<HTMLInputElement>()
const fileListEl = ref<HTMLDivElement>()

// 排序
const sortBy = ref<'name' | 'size' | 'modified'>('name')
const sortAsc = ref(true)

// ══════════════════════════════════════════
//  路径工具函数（跨平台兼容）
// ══════════════════════════════════════════

/** 规范化路径：统一使用正斜杠，移除多余斜杠 */
function normalizePath(path: string): string {
  return path.replace(/\\+/g, '/').replace(/\/+/g, '/')
}

/** 获取父路径（支持 Windows 盘符与 Unix 绝对路径） */
function getParentPath(path: string): string {
  const n = normalizePath(path)
  // Windows 盘符根，如 C: 或 C:/
  if (/^[a-zA-Z]:\/?$/.test(n)) {
    return ''
  }
  // Unix 根目录
  if (n === '/') {
    return ''
  }
  const trimmed = n.replace(/\/$/, '')
  const idx = trimmed.lastIndexOf('/')
  if (idx <= 0) {
    if (n.startsWith('/')) return '/'
    if (/^[a-zA-Z]:\//.test(n)) return n.slice(0, 2) // C:
    return '.'
  }
  return trimmed.slice(0, idx)
}

/** 连接路径片段 */
function joinPath(...parts: string[]): string {
  const filtered = parts.filter((p) => p !== '' && p !== '.')
  if (filtered.length === 0) return '.'
  return normalizePath(filtered.join('/'))
}

// ══════════════════════════════════════════
//  计算属性
// ══════════════════════════════════════════

// 计算面包屑段
const breadcrumbSegments = computed(() => {
  const n = normalizePath(currentPath.value)

  // Windows 绝对路径，如 C:/Users/Alice 或 C:
  const winMatch = n.match(/^([a-zA-Z]):\/?(.*)?$/)
  if (winMatch) {
    const drive = winMatch[1] + ':'
    const rest = winMatch[2] || ''
    const segments: { name: string; path: string }[] = [{ name: '💻', path: '' }]
    segments.push({ name: drive, path: drive + '/' })
    if (rest) {
      const parts = rest.split('/').filter(Boolean)
      let accumulated = drive
      for (const part of parts) {
        accumulated = accumulated + '/' + part
        segments.push({ name: part, path: accumulated })
      }
    }
    return segments
  }

  // Unix 绝对路径，如 /home/user
  if (n.startsWith('/')) {
    const parts = n.slice(1).split('/').filter(Boolean)
    const segments: { name: string; path: string }[] = [{ name: '/', path: '/' }]
    let accumulated = '/'
    for (const part of parts) {
      accumulated = accumulated === '/' ? '/' + part : accumulated + '/' + part
      segments.push({ name: part, path: accumulated })
    }
    return segments
  }

  // 空路径或当前目录
  if (!n || n === '.') {
    if (normalizePath(homePath.value) === '.' || !homePath.value) {
      return [{ name: '🏠', path: homePath.value }]
    }
    return [{ name: platform.value === 'windows' ? '💻' : '/', path: '' }]
  }

  // 相对路径（fallback）
  const parts = n.split('/').filter(Boolean)
  const segments: { name: string; path: string }[] = [{ name: '🏠', path: homePath.value }]
  let accumulated = ''
  for (const part of parts) {
    accumulated = accumulated ? `${accumulated}/${part}` : part
    segments.push({ name: part, path: accumulated })
  }
  return segments
})

// 是否可返回上级
const canGoUp = computed(() => {
  const n = normalizePath(currentPath.value)
  if (!n || n === '.' || n === '/') return false
  if (/^[a-zA-Z]:\/?$/.test(n)) return false
  if (n === normalizePath(homePath.value)) return false
  return true
})

// 排序后的条目
const sortedEntries = computed(() => {
  const list = [...entries.value]
  list.sort((a, b) => {
    // 文件夹始终排在前面（除非是修改时间排序）
    if (sortBy.value !== 'modified' && a.isDirectory !== b.isDirectory) {
      return a.isDirectory ? -1 : 1
    }

    let cmp = 0
    switch (sortBy.value) {
      case 'name':
        cmp = a.name.localeCompare(b.name, undefined, { numeric: true })
        break
      case 'size': {
        const sizeA = a.isDirectory ? -1 : (a.size ?? 0)
        const sizeB = b.isDirectory ? -1 : (b.size ?? 0)
        cmp = sizeA - sizeB
        break
      }
      case 'modified': {
        const timeA = a.modified ?? 0
        const timeB = b.modified ?? 0
        cmp = timeA - timeB
        break
      }
    }
    return sortAsc.value ? cmp : -cmp
  })
  return list
})

// 过滤后的条目
const filteredEntries = computed(() => {
  if (!filterText.value.trim()) return sortedEntries.value
  const query = filterText.value.toLowerCase()
  return sortedEntries.value.filter((entry) =>
    entry.name.toLowerCase().includes(query)
  )
})

// ══════════════════════════════════════════
//  生命周期
// ══════════════════════════════════════════

onMounted(async () => {
  // 获取系统平台
  try {
    platform.value = await fsApi.getPlatform()
  } catch {
    platform.value = navigator.platform.startsWith('Win') ? 'windows' : 'linux'
  }

  // Windows 下获取磁盘列表
  if (platform.value === 'windows') {
    try {
      drives.value = await fsApi.getDrives()
    } catch {
      drives.value = []
    }
  }

  // 获取 Home 目录作为初始路径
  let initialPath = '.'
  try {
    initialPath = await fsApi.getHomeDir()
    homePath.value = initialPath
  } catch {
    // fallback 到当前目录
  }
  currentPath.value = initialPath
  pathInputValue.value = initialPath
  initialPathLoaded.value = true

  // 显式加载初始目录（防止 watch 因值未变化而不触发）
  await loadDirectory(initialPath)

  try {
    const result = await workspaceApi.getRecent()
    recentProjects.value = result.projects || []
  } catch {
    // 忽略错误
  }
})

// 同步路径输入框
watch(currentPath, (newPath) => {
  pathInputValue.value = newPath
})

// 监听当前路径变化，自动加载
watch(currentPath, () => {
  selectedName.value = ''
  loadDirectory(currentPath.value)
})

// ══════════════════════════════════════════
//  核心方法
// ══════════════════════════════════════════

async function loadDirectory(path: string) {
  // 防御：裸盘符 'X:' 统一为 'X:/'（避免后端 read_dir 把 'E:' 解读为进程 CWD）
  if (/^[a-zA-Z]:$/.test(path)) {
    path = path + '/'
  }
  loading.value = true
  error.value = ''
  try {
    if (path === '' && platform.value === 'windows' && drives.value.length > 0) {
      // Windows 磁盘列表视图
      entries.value = drives.value.map((d) => ({
        name: d,
        isDirectory: true,
        size: 0,
      }))
    } else {
      const result = await fsApi.readDir(path || '.')
      entries.value = result
    }
  } catch (err: any) {
    const msg = err.message || ''
    if (msg.includes('目录不存在') || msg.includes('not found') || msg.includes('不存在')) {
      error.value = `目录不存在: ${path}`
    } else if (msg.includes('权限') || msg.includes('permission')) {
      error.value = `权限不足，无法访问: ${path}`
    } else {
      error.value = `加载目录失败: ${msg}`
    }
    entries.value = []
  } finally {
    loading.value = false
  }
}

function navigateTo(path: string) {
  let p = normalizePath(path)
  // 盘符根统一为 X:/ 形式（避免后端 read_dir 把 'E:' 解读为进程 CWD）
  if (/^[a-zA-Z]:$/.test(p)) {
    p = p + '/'
  }
  currentPath.value = p
}

function navigateUp() {
  if (!canGoUp.value) return
  currentPath.value = getParentPath(currentPath.value)
}

function navigateToSegment(index: number) {
  const segments = breadcrumbSegments.value
  if (index >= 0 && index < segments.length) {
    currentPath.value = segments[index].path
  }
}

function handlePathInput() {
  let path = normalizePath(pathInputValue.value.trim())
  if (!path) return
  // Remove leading ./ unless it's just .
  if (path.startsWith('./') && path !== '.') {
    path = path.slice(2)
  }
  currentPath.value = path
}

function refresh() {
  loadDirectory(currentPath.value)
}

function selectEntry(entry: FsEntry) {
  selectedName.value = entry.name
}

function clearSelection() {
  selectedName.value = ''
}

function handleDoubleClick(entry: FsEntry) {
  if (entry.isDirectory) {
    const newPath = joinPath(currentPath.value, entry.name)
    navigateTo(newPath)
  }
}

function toggleSort(column: 'name' | 'size' | 'modified') {
  if (sortBy.value === column) {
    sortAsc.value = !sortAsc.value
  } else {
    sortBy.value = column
    sortAsc.value = true
  }
}

function getIcon(entry: FsEntry): string {
  if (entry.isDirectory) return '📁'
  const ext = entry.name.split('.').pop()?.toLowerCase() || ''
  const iconMap: Record<string, string> = {
    rs: 'R',
    toml: 'T',
    md: 'M',
    json: '{}',
    js: 'JS',
    ts: 'TS',
    html: '</>',
    css: '#',
    yaml: 'Y',
    yml: 'Y',
    png: '🖼',
    jpg: '🖼',
    jpeg: '🖼',
    svg: '🖼',
    gif: '🖼',
  }
  return iconMap[ext] || '📄'
}

// ══════════════════════════════════════════
//  格式化工具
// ══════════════════════════════════════════

function formatSize(entry: FsEntry): string {
  if (entry.isDirectory) return '—'
  const size = entry.size ?? 0
  if (size === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let i = 0
  let s = size
  while (s >= 1024 && i < units.length - 1) {
    s /= 1024
    i++
  }
  return `${s.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

function formatDate(timestamp: number | undefined): string {
  if (!timestamp) return ''
  const date = new Date(timestamp)
  const now = new Date()
  const isToday = date.toDateString() === now.toDateString()
  const isYesterday = new Date(now.getTime() - 86400000).toDateString() === date.toDateString()

  const timeStr = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })

  if (isToday) return `今天 ${timeStr}`
  if (isYesterday) return `昨天 ${timeStr}`

  const dateStr = date.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' })
  if (date.getFullYear() === now.getFullYear()) {
    return `${dateStr} ${timeStr}`
  }
  return date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' })
}

// ══════════════════════════════════════════
//  键盘处理
// ══════════════════════════════════════════

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'f' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault()
    searchInput.value?.focus()
  }
}

function handleListKeydown(e: KeyboardEvent) {
  const list = filteredEntries.value
  if (list.length === 0) return

  const currentIdx = list.findIndex((entry) => entry.name === selectedName.value)

  switch (e.key) {
    case 'ArrowDown': {
      e.preventDefault()
      const nextIdx = currentIdx < list.length - 1 ? currentIdx + 1 : 0
      selectedName.value = list[nextIdx].name
      scrollSelectedIntoView()
      break
    }
    case 'ArrowUp': {
      e.preventDefault()
      const prevIdx = currentIdx > 0 ? currentIdx - 1 : list.length - 1
      selectedName.value = list[prevIdx].name
      scrollSelectedIntoView()
      break
    }
    case 'Enter': {
      e.preventDefault()
      const entry = list[currentIdx]
      if (entry?.isDirectory) {
        const newPath = joinPath(currentPath.value, entry.name)
        navigateTo(newPath)
      }
      break
    }
    case 'Backspace': {
      e.preventDefault()
      navigateUp()
      break
    }
  }
}

function scrollSelectedIntoView() {
  nextTick(() => {
    const el = fileListEl.value?.querySelector('.file-item.selected') as HTMLElement
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' })
    }
  })
}

function handleSearchKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    filterText.value = ''
    fileListEl.value?.focus()
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    fileListEl.value?.focus()
    if (filteredEntries.value.length > 0 && !selectedName.value) {
      selectedName.value = filteredEntries.value[0].name
    }
  }
}

// ══════════════════════════════════════════
//  新建文件夹
// ══════════════════════════════════════════

function startNewFolder() {
  showNewFolderInput.value = true
  newFolderName.value = ''
  nextTick(() => {
    newFolderInput.value?.focus()
  })
}

function cancelNewFolder() {
  showNewFolderInput.value = false
  newFolderName.value = ''
}

async function confirmNewFolder() {
  const name = newFolderName.value.trim()
  if (!name) {
    cancelNewFolder()
    return
  }
  const newPath = joinPath(currentPath.value, name)
  try {
    await fsApi.mkdir(newPath)
    await refresh()
    showNewFolderInput.value = false
    newFolderName.value = ''
  } catch (err: any) {
    error.value = `创建文件夹失败: ${err.message || '未知错误'}`
    showNewFolderInput.value = false
  }
}

// ══════════════════════════════════════════
//  底部按钮（自管理，未公开的设计文档 §3.5）
// ══════════════════════════════════════════

/** 选择模式（params.mode==='select'）：浏览选目录回传调用方（如新建项目选位置），
 * 不打开工作区——调用方必须经 resultEvent 指定 useEventBus 回传事件。 */
const isSelectMode = computed(() => props.params?.mode === 'select')
const resultEvent = computed<string>(() => props.params?.resultEvent ?? '')

async function handleOpen() {
  const path = currentPath.value
  if (isSelectMode.value) {
    if (!resultEvent.value) {
      error.value = '目录选择缺少 resultEvent 回传事件'
      return
    }
    emit(resultEvent.value, path)
    emitViewAction({ viewId: 'open-folder-dialog', action: 'close' })
    return
  }
  try {
    // ★ 经可 await 的切换器（设计 §3.4）：未保存确认前置到 RPC 之前，
    //   返回 false=用户取消（对话框保持打开）；RPC 失败抛出走下方错误展示。
    //   openFolder + 面板打开 + LSP 重启均在切换器内完成，此处只关心结果。
    const ok = await switchWorkspace(path)
    if (!ok) return
    emitViewAction({ viewId: 'open-folder-dialog', action: 'close' })
  } catch (err: any) {
    const msg = err.message || ''
    if (msg.includes('不存在')) {
      error.value = `无法打开: 目录不存在 (${path})`
    } else if (msg.includes('权限')) {
      error.value = `无法打开: 权限不足 (${path})`
    } else {
      error.value = `打开文件夹失败: ${msg}`
    }
    // 失败保持 dialog 打开（原 confirm 协议行为对齐）
  }
}

function handleClose() {
  emitViewAction({ viewId: 'open-folder-dialog', action: 'close' })
}
</script>

<style scoped>
.open-folder-dialog {
  display: flex;
  flex-direction: column;
  min-width: 560px;
  min-height: 360px;
  max-height: 60vh;
}

.dialog-content {
  display: flex;
  flex: 1;
  min-height: 0;
}

.dialog-footer-bar {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid var(--border-color);
}

.dialog-btn {
  padding: 5px 16px;
  font-size: 12px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  background: var(--bg-dark);
  color: var(--text-primary);
  cursor: pointer;
  outline: none;
}

.dialog-btn:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.dialog-btn.primary {
  background: var(--accent-orange);
  border-color: var(--accent-orange);
  color: white;
}

/* 左侧边栏 */
.sidebar {
  width: 150px;
  flex-shrink: 0;
  border-right: 1px solid var(--border-color);
  padding: 8px 4px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow-y: auto;
  background: var(--bg-dark);
}

.sidebar-section {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sidebar-title {
  font-size: 10px;
  font-weight: 600;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.6px;
  padding: 0 6px 4px;
}

.sidebar-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
  color: var(--text-primary);
}

.sidebar-item:hover {
  background: var(--bg-hover);
}

.sidebar-item.active {
  background: var(--bg-active);
  color: var(--text-bright);
}

.sidebar-icon {
  font-size: 12px;
  flex-shrink: 0;
}

.sidebar-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 右侧主内容 */
.main-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  min-width: 0;
}

.top-bar {
  display: flex;
  align-items: center;
  gap: 6px;
}

.tool-btn {
  padding: 3px 8px;
  font-size: 12px;
  background: var(--bg-light);
  border: 1px solid var(--border-color);
  border-radius: 3px;
  color: var(--text-primary);
  cursor: pointer;
  flex-shrink: 0;
}

.tool-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.tool-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.path-input {
  flex: 1;
  padding: 4px 8px;
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  border-radius: 3px;
  color: var(--text-primary);
  font-size: 12px;
  outline: none;
  min-width: 0;
}

.path-input:focus {
  border-color: var(--accent-orange);
}

.search-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
}

.search-icon {
  font-size: 11px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.search-input {
  flex: 1;
  background: transparent;
  border: none;
  color: var(--text-primary);
  font-size: 12px;
  outline: none;
  min-width: 0;
}

.search-clear {
  padding: 0 4px;
  font-size: 11px;
  background: transparent;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
  flex-shrink: 0;
}

.search-clear:hover {
  color: var(--text-bright);
}

.breadcrumb-bar {
  display: flex;
  align-items: center;
  gap: 2px;
  font-size: 12px;
  white-space: nowrap;
  overflow-x: auto;
  padding: 2px 0;
}

.breadcrumb-segment {
  padding: 2px 6px;
  border-radius: 3px;
  cursor: pointer;
  color: var(--text-primary);
}

.breadcrumb-segment:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.breadcrumb-segment:not(:last-child)::after {
  content: '/';
  margin-left: 4px;
  color: var(--text-secondary);
  opacity: 0.5;
}

.breadcrumb-segment.root {
  padding: 2px 4px;
}

/* 文件列表容器 */
.file-list-container {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 160px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: var(--bg-darkest);
  overflow: hidden;
}

.file-list-header {
  display: flex;
  align-items: center;
  padding: 4px 10px;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-dark);
  font-size: 11px;
  color: var(--text-secondary);
  user-select: none;
  flex-shrink: 0;
}

.header-cell {
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px 4px;
  border-radius: 3px;
}

.header-cell:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.header-name {
  flex: 1;
  min-width: 0;
}

.header-size {
  width: 70px;
  text-align: right;
  justify-content: flex-end;
  flex-shrink: 0;
}

.header-modified {
  width: 130px;
  text-align: right;
  justify-content: flex-end;
  flex-shrink: 0;
}

.sort-indicator {
  font-size: 9px;
  color: var(--accent-orange);
}

.file-list {
  flex: 1;
  overflow-y: auto;
  padding: 2px 0;
  outline: none;
}

.file-list:focus {
  border-color: var(--accent-orange);
}

/* 深色滚动条，与 Left/Right/Bottom 面板保持一致（sidebar/breadcrumb-bar/file-list 三处） */
.sidebar::-webkit-scrollbar,
.breadcrumb-bar::-webkit-scrollbar,
.file-list::-webkit-scrollbar { width: 8px; height: 8px; }
.sidebar::-webkit-scrollbar-track,
.breadcrumb-bar::-webkit-scrollbar-track,
.file-list::-webkit-scrollbar-track { background: transparent; }
.sidebar::-webkit-scrollbar-thumb,
.breadcrumb-bar::-webkit-scrollbar-thumb,
.file-list::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.sidebar::-webkit-scrollbar-thumb:hover,
.breadcrumb-bar::-webkit-scrollbar-thumb:hover,
.file-list::-webkit-scrollbar-thumb:hover { background: #5a5d5f; }

.file-item {
  display: flex;
  align-items: center;
  padding: 5px 10px;
  cursor: pointer;
  font-size: 12px;
  color: var(--text-primary);
  user-select: none;
}

.file-item:hover {
  background: var(--bg-hover);
}

.file-item.selected {
  background: var(--bg-active);
}

.file-name-cell {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  overflow: hidden;
}

.file-icon {
  width: 18px;
  text-align: center;
  font-size: 11px;
  flex-shrink: 0;
}

.file-icon.folder {
  color: var(--accent-orange);
  font-size: 12px;
}

.file-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-name.is-file {
  color: var(--text-secondary);
}

.file-size-cell {
  width: 70px;
  text-align: right;
  color: var(--text-secondary);
  font-size: 11px;
  flex-shrink: 0;
  padding-right: 8px;
}

.file-modified-cell {
  width: 130px;
  text-align: right;
  color: var(--text-secondary);
  font-size: 11px;
  flex-shrink: 0;
}

.new-folder-row {
  background: var(--bg-dark);
}

.new-folder-input {
  flex: 1;
  padding: 2px 6px;
  background: var(--bg-darkest);
  border: 1px solid var(--accent-orange);
  border-radius: 3px;
  color: var(--text-primary);
  font-size: 12px;
  outline: none;
}

.loading-state,
.error-state,
.empty-state {
  padding: 20px;
  text-align: center;
  font-size: 12px;
  color: var(--text-secondary);
}

.error-state {
  color: var(--accent-red);
}

.error-icon {
  margin-right: 4px;
}

/* 底部状态栏 */
.status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 2px;
  font-size: 11px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.selected-info {
  color: var(--text-primary);
}
</style>