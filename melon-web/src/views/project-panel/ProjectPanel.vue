<template>
  <div class="project-panel" tabindex="-1">
    <div v-if="!rootPath" class="empty-state">
      <div class="empty-icon">📁</div>
      <div class="empty-title">没有打开的项目</div>
      <div class="empty-desc">点击按钮打开一个文件夹</div>
      <button class="open-btn" @click="handleOpenFolder">打开项目</button>
    </div>
    <template v-else>
      <FilterInput
        v-model="filterText"
        placeholder="输入以过滤文件..."
        @clear="filterText = ''"
      />
      <div
        ref="treeContentRef"
        class="tree-content"
        :class="{ 'drag-over': isDragOver }"
        @contextmenu.self.prevent="onBlankContextMenu"
        @dragover.prevent="handleDragOver"
        @dragenter.prevent="handleDragEnter"
        @dragleave.prevent="handleDragLeave"
        @drop.prevent="handleDrop"
      >
        <TreeNode
          v-for="node in visibleTreeData"
          :key="node.path"
          :node="node"
          :selected-path="selectedPath"
          :git-status-map="gitStatusMap"
          @toggle="handleToggle"
          @select="selectFile"
          @contextmenu="onNodeContextMenu"
        />
      </div>
      <div v-if="filterText && visibleTreeData.length === 0" class="no-results">
        无匹配结果
      </div>
    </template>
    <!-- 统一右键菜单（phase15）：单例浮层由 App.vue 的 ContextMenuHost 渲染 -->
    <!-- 隐藏的文件选择器，用于「上传文件…」 -->
    <input
      ref="fileInputRef"
      type="file"
      multiple
      style="display:none"
      @change="onFileInputChange"
    />
    <!-- 输入对话框 -->
    <div v-if="inputDialog.visible" class="input-dialog-overlay" @click="closeInputDialog">
      <div class="input-dialog" @click.stop>
        <div class="input-dialog-title">{{ inputDialog.title }}</div>
        <input
          ref="inputDialogRef"
          v-model="inputDialog.value"
          type="text"
          :placeholder="inputDialog.placeholder"
          @keydown.enter="confirmInputDialog"
          @keydown.esc="closeInputDialog"
        />
        <div class="input-dialog-buttons">
          <button class="btn btn-primary" @click="confirmInputDialog">确认</button>
          <button class="btn" @click="closeInputDialog">取消</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed, onMounted, onUnmounted, nextTick } from 'vue'
import TreeNode, { type TreeNodeData } from './TreeNode.vue'
import FilterInput from './FilterInput.vue'
import { isPathUnderRoot, collectAncestorDirs, findNodeLoose } from './locate'
import { openMenu } from '@/composables/useContextMenuService'
import type { DynamicMenuItem } from '@/composables/useContextMenuRegistry'
import { setContext } from '@/composables/useContextKeys'
import { registerHandler } from '@/composables/useCommandRegistry'
import { emitViewAction, onPanelAction, emit, type PanelActionPayload } from '@/composables/useEventBus'
import { fsApi, uploadFile } from '@/api/fs'
import { rpcClient } from '@/api/client'
import { inferLanguageFromPath } from '@/utils/language'
import { modelManager } from '@/composables/useModelManager'
import { savePanelState, getPanelState } from '@/composables/usePanelState'
import { resolveViewId } from '@/composables/useIntentRouting'
import { useGit } from '@/composables/useGit'
import { confirmDialog } from '@/composables/useConfirmDialog'
import { pushNotification } from '@/composables/useNotifications'

const git = useGit()

const props = defineProps<{
  params?: Record<string, any>
}>()

// 直接从 props 派生 rootPath，避免 watch 在 props 异步更新时不触发的问题
const rootPath = computed(() => props.params?.rootPath as string | undefined)
const treeData = ref<TreeNodeData[]>([])
const selectedPath = ref('')
const filterText = ref('')
/**
 * 显示全部文件：关闭时以 . 开头的条目（.gitignore/.git/ 等）不入树
 * （对齐 VSCode 默认行为）；开启后 buildNodes 不再过滤点开头条目。
 * 入口为面板标题栏眼睛按钮（views.json headerActions show-hidden，toggleable）；
 * 偏好经 localStorage 持久化（跨会话记住，默认值不写死）。
 */
const SHOW_HIDDEN_LS_KEY = 'melon.projectPanel.showHiddenFiles'
const showHiddenFiles = ref(localStorage.getItem(SHOW_HIDDEN_LS_KEY) === '1')
const gitStatusMap = computed(() => new Map(Object.entries(git.status.value.statusMap)))
/**
 * 监听排除全量结果（phase15 预取+订阅，frontend 设计 §4 评审 D2）：
 * 挂载/工作区切换时预取，watchExcludeChanged 通知时重取；右键打开瞬间同步读，
 * 破除存量"打开后异步 RPC 到达再原地插项"的可变菜单。null = 未取得（该项不显示）。
 */
const watchExcludeResult = ref<WatchExcludeResult | null>(null)

// 输入对话框
const inputDialog = ref({
  visible: false,
  title: '',
  placeholder: '',
  value: '',
  action: '',
  targetPath: '',
})
const inputDialogRef = ref<HTMLInputElement>()
const fileInputRef = ref<HTMLInputElement>()
const treeContentRef = ref<HTMLElement>()
// 上传文件时的目标目录（菜单触发用）
const pendingUploadDir = ref('')
const isDragOver = ref(false)

let unsubPanelAction: (() => void) | null = null
let unsubscribeWatch: (() => void) | null = null
let unsubscribeWatchExcludeChanged: (() => void) | null = null

// ── 状态持久化：在面板切换/隐藏时保存 tree 展开状态 ──

const PANEL_STATE_KEY = 'project-panel'

function collectExpandedPaths(nodes: TreeNodeData[]): Set<string> {
  const paths = new Set<string>()
  for (const node of nodes) {
    if (node.expanded && node.type === 'folder') {
      paths.add(node.path)
      if (node.children) {
        for (const p of collectExpandedPaths(node.children)) {
          paths.add(p)
        }
      }
    }
  }
  return paths
}

/**
 * 恢复面板 UI 状态（过滤词/选中/展开路径）。
 * 树数据本身以 loadRoot 的最新 readDir 为准——面板卸载期间磁盘可能已变化，
 * 若用卸载时的旧树快照直接覆盖，重新挂载后文件树会停在旧状态（变化不显示），
 * 因此只按缓存展开路径在新树上逐层重新加载目录内容。
 */
async function restorePanelState() {
  const cached = getPanelState(PANEL_STATE_KEY)
  if (!cached || cached.rootPath !== rootPath.value) return
  filterText.value = cached.filterText || ''
  selectedPath.value = cached.selectedPath || ''
  const expanded = new Set<string>((cached.expandedPaths as string[]) || [])
  if (expanded.size > 0) {
    await expandPaths(treeData.value, expanded)
  }
}

/** 按缓存的展开路径集合逐层展开并重新加载目录（目录已被删除则静默跳过该分支） */
async function expandPaths(nodes: TreeNodeData[], expanded: Set<string>): Promise<void> {
  for (const node of nodes) {
    if (node.type !== 'folder' || !expanded.has(node.path)) continue
    node.expanded = true
    if (!node.loaded) {
      try {
        const entries = await fsApi.readDir(node.path)
        node.children = buildNodes(entries, node.path)
        node.loaded = true
        node.isEmpty = entries.length === 0
      } catch (err) {
        console.warn('[ProjectPanel] restore expand: dir unreadable:', node.path, err)
        continue
      }
    }
    if (node.children) await expandPaths(node.children, expanded)
  }
}

// ── 加载根目录 ──

async function loadRoot() {
  const path = rootPath.value
  console.log('[ProjectPanel] loadRoot called, path:', path, 'props.params:', JSON.stringify(props.params))
  if (!path) {
    treeData.value = []
    return
  }
  try {
    const entries = await fsApi.readDir(path)
    const children = buildNodes(entries, path)
    treeData.value = [{
      name: path === '.' ? '项目' : path.split(/[\\/]/).pop() || path,
      type: 'folder',
      path,
      expanded: true,
      loaded: true,
      children,
    }]
    // 加载完成后尝试恢复之前保存的展开状态
    restorePanelState()
  } catch (err) {
    console.error('[ProjectPanel] failed to load root:', err)
    treeData.value = []
  }
}

watch(rootPath, () => {
  // "显示全部文件"偏好在模块初始化时已从 localStorage 恢复（唯一持久化源）
  loadRoot()
  void fetchWatchExclude() // phase15：工作区切换重取排除结果
}, { immediate: true })

// "显示全部文件"状态上行瞬态上下文键：面板标题栏眼睛按钮高亮（views.json
// headerActions show-hidden 的 checked 表达式）从此单源于本视图，替代
// PanelContainer 本地翻转 + setActionState 挂载同步的脆弱约定
watch(showHiddenFiles, (v) => setContext('showHiddenFiles', v), { immediate: true })

/**
 * "显示全部文件"开关翻转（面板标题栏眼睛按钮触发）：整树按新可见性重建
 * （buildNodes 依开关过滤点开头条目）。与 loadRoot 不同：不读面板状态缓存，
 * 保留的是切换时的实时展开路径（逐层重读）。偏好同步写 localStorage。
 */
async function toggleShowHidden(): Promise<void> {
  showHiddenFiles.value = !showHiddenFiles.value
  localStorage.setItem(SHOW_HIDDEN_LS_KEY, showHiddenFiles.value ? '1' : '0')
  const path = rootPath.value
  if (!path) return
  const expanded = collectExpandedPaths(treeData.value)
  try {
    const entries = await fsApi.readDir(path)
    treeData.value = [{
      name: path === '.' ? '项目' : path.split(/[\\/]/).pop() || path,
      type: 'folder',
      path,
      expanded: true,
      loaded: true,
      children: buildNodes(entries, path),
    }]
    if (expanded.size > 0) {
      await expandPaths(treeData.value, expanded)
    }
  } catch (err) {
    console.error('[ProjectPanel] rebuild tree for visibility failed:', err)
  }
}

// ── 懒加载 ──

async function handleToggle(path: string) {
  const node = findNode(treeData.value, path)
  if (!node || node.type !== 'folder') return

  node.expanded = !node.expanded

  if (!node.expanded) {
    // 折叠时重置加载标记：下次展开强制重新 readDir。增量更新依赖 watch 事件，
    // 但事件可能丢失（watch 排除目录 target/node_modules、缓冲满丢弃、面板卸载窗口），
    // 强制重读保证每次展开看到的都是磁盘最新状态。
    node.loaded = false
    return
  }

  if (!node.loaded) {
    await reloadFolder(node)
  }
}

/** 重新加载目录内容（内容以磁盘 readDir 为准），保留子目录的展开状态（逐层重读） */
async function reloadFolder(node: TreeNodeData): Promise<void> {
  node.loading = true
  try {
    const expanded = collectExpandedPaths(node.children || [])
    const entries = await fsApi.readDir(node.path)
    node.children = buildNodes(entries, node.path)
    node.loaded = true
    node.isEmpty = entries.length === 0
    if (expanded.size > 0) {
      await expandPaths(node.children, expanded)
    }
  } catch (err) {
    console.error('[ProjectPanel] failed to load dir:', node.path, err)
  } finally {
    node.loading = false
  }
}

// 排序规则：文件夹在前，同类型内按名称自然排序（数字按数值比较，test2 < test11）
function compareNodes(a: TreeNodeData, b: TreeNodeData): number {
  if (a.type !== b.type) return a.type === 'folder' ? -1 : 1
  return a.name.localeCompare(b.name, undefined, { numeric: true })
}

function buildNodes(entries: { name: string; isDirectory: boolean }[], parentPath: string): TreeNodeData[] {
  return entries
    .filter(e => showHiddenFiles.value || !e.name.startsWith('.'))
    .map((e): TreeNodeData => ({
      name: e.name,
      type: e.isDirectory ? 'folder' : 'file',
      path: `${parentPath}/${e.name}`,
      expanded: false,
      loaded: false,
      ...(e.isDirectory ? {} : { language: getLanguageFromName(e.name) }),
    }))
    .sort(compareNodes)
}

// 从文件名推断语言（使用统一的 inferLanguageFromPath）
function getLanguageFromName(name: string): string {
  // inferLanguageFromPath 需要完整路径，这里构造临时路径
  return inferLanguageFromPath(`./${name}`)
}

// ── 过滤 ──

const visibleTreeData = computed(() => {
  if (!filterText.value) return treeData.value
  const filter = filterText.value.toLowerCase()
  return treeData.value.map(node => filterNode(node, filter)).filter(Boolean) as TreeNodeData[]
})

function filterNode(node: TreeNodeData, filter: string): TreeNodeData | null {
  const nameMatch = node.name.toLowerCase().includes(filter)
  if (node.type === 'file') {
    return nameMatch ? { ...node } : null
  }
  const filteredChildren = node.children
    ?.map(child => filterNode(child, filter))
    .filter(Boolean) as TreeNodeData[] | undefined
  const childrenMatch = (filteredChildren?.length ?? 0) > 0
  if (nameMatch || childrenMatch) {
    return {
      ...node,
      expanded: true,
      children: filteredChildren,
    }
  }
  return null
}

// ── 文件选择 ──

function selectFile(node: TreeNodeData) {
  if (node.type !== 'file') return
  selectedPath.value = node.path

  const viewId = resolveViewId(node.path)
  const params: Record<string, any> = {
    title: node.name,
    filePath: node.path,
  }

  if (viewId === 'editor') {
    params.language = node.language || 'plaintext'
  }

  emitViewAction({
    viewId,
    action: 'open',
    target: 'main',
    params,
  })
}

// ── 右键菜单（phase15 统一服务：瞬时键 → openMenu；静态项在 context-menus.json，
//    动作经命令系统分发到下方注册的 handler）──

/**
 * 节点右键：set 瞬时键（值源 payload.node，右键不改选中态——未公开的设计文档 §3）
 * → openMenu；「从监听中排除/取消排除」为函数式动态项（同步读预取的本地集合，
 * when 表达不了集合成员判断）。
 */
function onNodeContextMenu(payload: { node: TreeNodeData; event: MouseEvent }) {
  const node = payload.node
  setContext('resourceIsFolder', node.type === 'folder')
  setContext('resourceIsRoot', node.path === rootPath.value)
  setContext('resourcePath', node.path)
  openMenu({
    x: payload.event.clientX,
    y: payload.event.clientY,
    locationId: 'view/project-panel/item/context',
    args: { node: { name: node.name, path: node.path, type: node.type }, path: node.path },
    dynamicItems: buildWatchDynamicItem(node),
  })
}

/** 空白区右键：命中语义 = 项目根目录（newXxx 命令无 args.node 时回退 rootPath） */
function onBlankContextMenu(event: MouseEvent) {
  const root = rootPath.value || ''
  setContext('resourceIsFolder', true)
  setContext('resourceIsRoot', true)
  setContext('resourcePath', root)
  openMenu({
    x: event.clientX,
    y: event.clientY,
    locationId: 'view/project-panel/context',
    args: {},
  })
}

/**
 * 监听排除动态项（评审 D2 数据流）：目录节点 + 预取结果已知时构建，
 * 根目录永不显示（存量 relativeDirToRoot 根返回 null 提前 return 语义）；
 * 预取失败/未完成时不显示（与存量"状态未知期间不显示"一致）。
 */
function buildWatchDynamicItem(node: TreeNodeData): DynamicMenuItem[] {
  if (node.type !== 'folder') return []
  const root = rootPath.value
  if (!root) return []
  const reldir = relativeDirToRoot(node.path, root)
  if (!reldir) return []
  const result = watchExcludeResult.value
  if (!result) return []
  const excluded = isDirWatchExcluded(result, reldir)
  return [
    {
      label: excluded ? '取消排除' : '从监听中排除',
      onSelect: () => void toggleWatchExclude(node, !excluded),
      group: '4_watch',
    },
  ]
}

// ── 监听排除（fs/watch 排除机制 L2 项目差量，设计 §6.3）──

/** workspace/getWatchExclude 返回结构（契约 §6.2） */
interface WatchExcludeResult {
  effective?: string[]
  layers?: {
    builtin?: string[]
    gitignore?: string[]
    global?: { add?: string[]; remove?: string[] }
    project?: { add?: string[]; remove?: string[] }
  }
}

/** 统一路径分隔符为 / 并去尾部斜杠（比较用） */
function normalizeFsPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '')
}

/** 节点路径相对工作区根的相对目录路径；根节点自身/不在根内返回 null */
function relativeDirToRoot(path: string, root: string): string | null {
  const r = normalizeFsPath(root)
  const p = normalizeFsPath(path)
  if (p === r) return null
  if (p.startsWith(r + '/')) return p.slice(r.length + 1)
  return null
}

/**
 * 判定目录是否已被监听排除（getWatchExclude 结果，简单字符串匹配）。
 * 优先级：project.remove 显式取消 > project.add 显式排除 > effective 中
 * 锚定（'/dir/'）或非锚定（'dir/'）等效 pattern（内置/gitignore/全局层）。
 */
function isDirWatchExcluded(result: WatchExcludeResult, reldir: string): boolean {
  const anchored = `/${reldir}/`
  const plain = `${reldir}/`
  const effective = Array.isArray(result?.effective) ? result.effective : []
  const projAdd = Array.isArray(result?.layers?.project?.add) ? result.layers!.project!.add! : []
  const projRemove = Array.isArray(result?.layers?.project?.remove)
    ? result.layers!.project!.remove!
    : []
  if (projRemove.includes(anchored)) return false
  if (projAdd.includes(anchored)) return true
  return effective.includes(anchored) || effective.includes(plain)
}

/**
 * 预取监听排除全量结果（挂载/工作区切换/watchExcludeChanged 时调用）。
 * 右键打开瞬间同步读该本地集合（零延迟，定格语义）；失败置 null（该项不显示）。
 */
async function fetchWatchExclude(): Promise<void> {
  const root = rootPath.value
  if (!root) {
    watchExcludeResult.value = null
    return
  }
  try {
    watchExcludeResult.value = (await rpcClient.call(
      '#core-workspace',
      'workspace/getWatchExclude',
      { rootPath: root },
    )) as WatchExcludeResult
  } catch (err) {
    console.warn('[ProjectPanel] getWatchExclude failed:', err)
    watchExcludeResult.value = null
  }
}

/**
 * 右键"从监听中排除/取消排除"：调 workspace/setWatchExclude（mode=append，
 * 后端锁内单点序列化追加，避免前端 get→改→set 读改写竞态）。
 * pattern 根锚定（'/dirname/'）：只排除工作区根下该目录，不误伤 src/dist 等同名子目录。
 * 成功后后端广播 watchExcludeChanged → 订阅重取本地结果（fetchWatchExclude）。
 */
async function toggleWatchExclude(node: TreeNodeData, exclude: boolean): Promise<void> {
  const root = rootPath.value
  if (!root) return
  const reldir = relativeDirToRoot(node.path, root)
  if (!reldir) return
  const pattern = `/${reldir}/`
  try {
    const params: Record<string, unknown> = { rootPath: root, mode: 'append' }
    if (exclude) params.add = [pattern]
    else params.remove = [pattern]
    await rpcClient.call('#core-workspace', 'workspace/setWatchExclude', params)
    pushNotification(
      'success',
      exclude ? `已从监听中排除：${reldir}/` : `已恢复监听：${reldir}/`,
      { source: 'project-panel' },
    )
  } catch (err: any) {
    console.error('[ProjectPanel] setWatchExclude failed:', err)
    const msg = err?.message || '未知错误'
    pushNotification(
      'error',
      `${exclude ? '从监听中排除' : '取消排除'}「${reldir}」失败：${msg}`,
      { source: 'project-panel' },
    )
  }
  void fetchWatchExclude()
}

// ── 菜单命令 handler 注册（未公开的设计文档 D3：存量字符串 switch 拆为命令；
//    args 契约 { node, path }，无命中点场景（命令面板）自读当前态：目标目录回退
//    rootPath / copyPath 回退 selectedPath）──

/** 从命令参数解析目标节点（args.node 或退化 null） */
function nodeFromArgs(params?: Record<string, any>): TreeNodeData | null {
  return (params?.args?.node as TreeNodeData) ?? null
}

/** new* 命令目标目录：命中节点路径 ?? 项目根（存量空白区语义） */
function targetDirFromArgs(params?: Record<string, any>): string {
  return nodeFromArgs(params)?.path ?? (rootPath.value || '')
}

const unregisterMenuCommands = [
  registerHandler('openFile', (params) => {
    const node = nodeFromArgs(params)
    if (node?.type === 'file') selectFile(node)
  }),
  registerHandler('expandFolder', (params) => {
    const node = nodeFromArgs(params)
    if (node?.type === 'folder') handleToggle(node.path)
  }),
  registerHandler('copyPath', (params) => {
    const node = nodeFromArgs(params)
    const path = node?.path ?? selectedPath.value
    if (path) navigator.clipboard.writeText(path).catch(() => {})
  }),
  registerHandler('newFile', (params) => {
    showInputDialog('新建文件', '输入文件名...', 'new-file', targetDirFromArgs(params))
  }),
  registerHandler('newFolder', (params) => {
    showInputDialog('新建文件夹', '输入文件夹名...', 'new-folder', targetDirFromArgs(params))
  }),
  registerHandler('uploadFiles', (params) => {
    triggerFilePicker(targetDirFromArgs(params))
  }),
  registerHandler('renameFile', (params) => {
    const node = nodeFromArgs(params)
    if (!node) return
    showInputDialog('重命名', '输入新名称...', 'rename', node.path, node.name)
  }),
  registerHandler('deleteFile', async (params) => {
    const node = nodeFromArgs(params)
    if (!node) return
    const ok = await confirmDialog({
      title: '删除',
      message: `确定要删除 ${node.name} 吗？`,
      hint: '此操作不可撤销。',
      confirmText: '删除',
    })
    if (ok) {
      await deleteNode(node)
    }
  }),
]

// ── 文件操作 ──

function showInputDialog(title: string, placeholder: string, action: string, targetPath: string, defaultValue = '') {
  inputDialog.value = {
    visible: true,
    title,
    placeholder,
    value: defaultValue,
    action,
    targetPath,
  }
  nextTick(() => inputDialogRef.value?.focus())
}

function closeInputDialog() {
  inputDialog.value.visible = false
}

async function confirmInputDialog() {
  const { action, value, targetPath } = inputDialog.value
  if (!value.trim() || !targetPath) {
    closeInputDialog()
    return
  }

  try {
    if (action === 'new-file') {
      const newPath = `${targetPath}/${value.trim()}`
      await fsApi.writeFile(newPath, '', true)
    } else if (action === 'new-folder') {
      const newPath = `${targetPath}/${value.trim()}`
      await fsApi.mkdir(newPath, true)
    } else if (action === 'rename') {
      const parentPath = targetPath.substring(0, targetPath.lastIndexOf('/'))
      const newPath = `${parentPath}/${value.trim()}`
      await fsApi.rename(targetPath, newPath)
    }
  } catch (err: any) {
    console.error('[ProjectPanel] operation failed:', err)
    const msg = err?.message || '操作失败'
    pushNotification('error', `操作失败：${msg}`, { source: 'project-panel' })
  }
  closeInputDialog()
}

async function deleteNode(node: TreeNodeData) {
  try {
    await fsApi.rm(node.path, node.type === 'folder')
  } catch (err) {
    console.error('[ProjectPanel] delete failed:', err)
    pushNotification('error', `删除「${node.name}」失败`, { source: 'project-panel' })
  }
}

// ── 上传文件（从本地复制到项目）──

/** 触发隐藏 <input type=file> 选择文件 */
function triggerFilePicker(targetDir: string) {
  if (!targetDir) return
  pendingUploadDir.value = targetDir
  if (fileInputRef.value) {
    fileInputRef.value.value = ''
    fileInputRef.value.click()
  }
}

/** 文件选择 change 回调 */
function onFileInputChange(event: Event) {
  const input = event.target as HTMLInputElement
  const files = input.files
  if (!files || files.length === 0) return
  void uploadFiles(Array.from(files), pendingUploadDir.value || rootPath.value || '')
}

/** 拖拽进入/移动/离开 */
function handleDragOver(_e: DragEvent) {
  // dragover.prevent 已在模板声明；这里仅占位，拖拽高亮由 dragenter/leave 控制
}
function handleDragEnter(e: DragEvent) {
  if (e.dataTransfer?.types?.includes('Files')) {
    isDragOver.value = true
  }
}
function handleDragLeave(e: DragEvent) {
  // 仅当离开 tree-content 本身时取消高亮
  const related = e.relatedTarget as Node | null
  if (!related || !(e.currentTarget as HTMLElement).contains(related)) {
    isDragOver.value = false
  }
}

/** 拖拽放下 */
async function handleDrop(e: DragEvent) {
  isDragOver.value = false
  const files = e.dataTransfer?.files
  if (!files || files.length === 0) return
  // 拖拽目标目录：默认用根目录；若当前选中节点是文件夹则用之
  const targetDir = resolveDropTarget()
  await uploadFiles(Array.from(files), targetDir)
}

function resolveDropTarget(): string {
  if (selectedPath.value) {
    const node = findNode(treeData.value, selectedPath.value)
    if (node?.type === 'folder') return node.path
  }
  return rootPath.value || ''
}

/**
 * 串行上传多个文件到目标目录（未公开的设计文档 §8 分块上传，批次 6）。
 * - 分块裸二进制（4MiB 块、≤2 在途），不再 base64——前端无帧级截断，
 *   服务端 saveMaxBytes 100MiB 资源保护兜底
 * - 目标已存在弹窗确认覆盖
 * - 支持任意字节（Binary-Length 帧）
 * - 写入成功后由 workspace/fsWatchEvent 自动刷新树
 */
async function uploadFiles(files: File[], targetDir: string) {
  if (!targetDir) {
    pushNotification('warning', '未确定上传目标目录', { source: 'project-panel' })
    return
  }
  for (const file of files) {
    try {
      const destPath = `${targetDir}/${file.name}`

      // 冲突检测：stat 不抛错即已存在
      let exists = false
      try {
        await fsApi.stat(destPath)
        exists = true
      } catch {
        exists = false
      }
      if (exists) {
        const ok = await confirmDialog({
          title: '覆盖确认',
          message: `文件「${file.name}」已存在，是否覆盖？`,
          confirmText: '覆盖',
        })
        if (!ok) continue
      }

      // 分块上传（uploadBegin → chunk×N → commit）
      await uploadFile(destPath, file, { overwrite: true })
    } catch (err: any) {
      console.error('[ProjectPanel] upload failed:', file.name, err)
      const msg = err?.message || '上传失败'
      pushNotification('error', `上传「${file.name}」失败：${msg}`, { source: 'project-panel' })
    }
  }
}

// ── 文件监视与增量更新 ──

// 防止同一路径的并发创建操作导致重复节点
const creatingPaths = new Set<string>()

/**
 * 把后端事件路径重写到当前树的路径空间。后端路径为 canonicalize 结果
 * （盘符统一大写、'/' 分隔），而树内部路径 = rootPath 原样 + '/' 拼接，
 * 大小写或分隔符不一致时 findNode 精确匹配会静默失败（增量更新全部丢失）。
 * 事件路径命中当前 root（大小写不敏感）→ 前缀替换为 rootPath 原样格式。
 */
function remapEventPath(p: string): string {
  const pNorm = p.replace(/\\/g, '/')
  const root = rootPath.value
  if (!root) return pNorm
  const rootNorm = root.replace(/\\/g, '/')
  const lowerP = pNorm.toLowerCase()
  const lowerRoot = rootNorm.toLowerCase()
  if (lowerP === lowerRoot) return root
  if (lowerP.startsWith(lowerRoot + '/')) {
    return root + pNorm.substring(rootNorm.length)
  }
  return pNorm
}

function subscribeWorkspaceWatch() {
  if (unsubscribeWatch) {
    unsubscribeWatch()
    unsubscribeWatch = null
  }

  unsubscribeWatch = rpcClient.onNotification('workspace/fsWatchEvent', async (params) => {
    const events = params.events || []
    // rescan（§4.8 丢事件补偿）：watcher 重建/溢出后增量不可信 → 放弃增量，全量刷新
    if (events.some((event: { kind?: string }) => event.kind === 'rescan')) {
      refreshTree()
      return
    }
    for (const event of events) {
      const path = remapEventPath(event.path as string)
      const newPath = event.new_path ? remapEventPath(event.new_path as string) : undefined
      switch (event.kind) {
        case 'create':
          if (!creatingPaths.has(path)) {
            creatingPaths.add(path)
            await handleFileCreated(path)
            creatingPaths.delete(path)
          }
          break
        case 'delete': handleFileDeleted(path); break
        case 'modify': handleFileModified(path); break
        case 'rename': handleFileRenamed(path, newPath!); break
      }
    }
  })
}

/**
 * 订阅 workspace/watchExcludeChanged（§4.7 排除变更传播）：
 * 排除差量变更后重取本地排除结果（phase15 预取+订阅：驱动下次右键的动态项）；
 * 文件树全量刷新由重建合成的 rescan 事件（§4.8）驱动，此处不重复刷树。
 */
function subscribeWatchExcludeChanged() {
  if (unsubscribeWatchExcludeChanged) {
    unsubscribeWatchExcludeChanged()
    unsubscribeWatchExcludeChanged = null
  }
  unsubscribeWatchExcludeChanged = rpcClient.onNotification(
    'workspace/watchExcludeChanged',
    (params: { rootPath?: string }) => {
      const root = rootPath.value
      if (!root || !params?.rootPath) return
      // 通知为定向投递，此处防御性过滤：仅响应当前工作区（Windows 大小写不敏感）
      const sameRoot =
        normalizeFsPath(params.rootPath).toLowerCase() === normalizeFsPath(root).toLowerCase()
      if (!sameRoot) return
      void fetchWatchExclude()
    },
  )
}

async function handleFileCreated(path: string) {
  const parentPath = path.substring(0, path.lastIndexOf('/'))
  const parentNode = findNode(treeData.value, parentPath)
  if (!parentNode) return

  const name = path.split('/').pop() || ''

  // 与 buildNodes 的可见性过滤一致：隐藏模式下点开头条目不入树
  // （否则外部新建 .gitignore 会出现在树里，刷新后又消失的不一致）
  if (!showHiddenFiles.value && name.startsWith('.')) return

  // 防御性检查：如果节点已存在，不再重复添加
  if (parentNode.children?.some((child: TreeNodeData) => child.name === name)) {
    return
  }

  // 通过 stat 确认是文件还是文件夹
  let isDirectory = false
  try {
    const stat = await fsApi.stat(path)
    isDirectory = stat.isDirectory
  } catch {
    // stat 失败时默认按文件处理
  }

  const newNode: TreeNodeData = {
    name,
    path,
    type: isDirectory ? 'folder' : 'file',
    expanded: false,
    loaded: false,
  }

  const insertIndex = parentNode.children?.findIndex(
    (child: TreeNodeData) => compareNodes(child, newNode) > 0
  ) ?? -1

  if (isDirectory) {
    newNode.isEmpty = true
  }

  if (!parentNode.children) parentNode.children = []
  if (insertIndex === -1) {
    parentNode.children.push(newNode)
  } else {
    parentNode.children.splice(insertIndex, 0, newNode)
  }
}

function handleFileDeleted(path: string) {
  const parentPath = path.substring(0, path.lastIndexOf('/'))
  const parentNode = findNode(treeData.value, parentPath)
  if (!parentNode || !parentNode.children) return

  const idx = parentNode.children.findIndex((c: TreeNodeData) => c.path === path)
  if (idx >= 0) {
    parentNode.children.splice(idx, 1)
  }
}

function handleFileModified(path: string) {
  const node = findNode(treeData.value, path)
  if (node) {
    // 如果文件在编辑器中打开，通知 ModelManager
    modelManager.handleExternalChange(path)
  } else if (!creatingPaths.has(path)) {
    // 某些平台下新建文件夹可能触发 modify 而非 create，防御性处理
    // 但需避免与正在进行的 create 操作竞争
    handleFileCreated(path)
  }
}

async function handleFileRenamed(oldPath: string, newPath: string) {
  // Windows 下 notify 会把重命名拆成 delete(old)+create(new) 两个事件，
  // 与 fs/rename 手动广播的 rename 事件存在竞争：
  // 若 delete 事件先到达，文件树节点已被删除，此时 findNode(oldPath) 为空。
  // 因此编辑器标签状态的更新必须与文件树节点是否存在解耦——无论节点是否还在，
  // 都要同步 modelManager 与 mainTabState，否则标签标题/内容不会更新。

  // 1. 文件树节点：仅当仍存在时更新（已被 delete 移除则由后续 create 事件重建）
  const node = findNode(treeData.value, oldPath)
  if (node) {
    const newName = newPath.split('/').pop() || ''
    if (!showHiddenFiles.value && newName.startsWith('.')) {
      // 隐藏模式下重命名为点开头条目：与 buildNodes 过滤一致，等同删除
      handleFileDeleted(oldPath)
    } else {
      node.path = newPath
      node.name = newName
    }
  }

  // 2. 编辑器标签状态：始终更新（与文件树无关）
  await modelManager.handleFileRenamed(oldPath, newPath)
  // 3. 通知 App 更新 mainTabState
  emit('file-renamed', { oldPath, newPath })
}

// ── 面板工具按钮 ──

/** 全量刷新文件树（面板刷新按钮 / rescan 事件共用动作） */
function refreshTree(): void {
  treeData.value.forEach(resetLoaded)
  loadRoot()
}

/**
 * 定位到当前文件（标题栏"定位到当前文件"按钮）：
 * 读 modelManager 当前激活 tab 的 filePath（与 App.vue mainTabState 双写同步，
 * 覆盖 editor 与 md/html 等文件类预览 tab；openTab 占位登记保证 editor tab
 * 加载窗口期也能查到条目）→ remapEventPath 归一到树路径空间
 * （rootPath 原样前缀 + '/' 拼接）→ 清过滤词（定位要求目标可见）→
 * expandPaths 展开祖先目录（懒加载逐层 readDir；祖先集合由 collectAncestorDirs
 * 按树空间拼写合成——rootPath 含 '\' 时也精确匹配）→ findNodeLoose 宽松命中
 * （大小写/分隔符归一，磁盘名与标签页路径的拼写漂移免疫）→ 以命中节点的
 * 树原样 path 高亮并滚动到可见。
 */
async function locateCurrentFile(): Promise<void> {
  const root = rootPath.value
  if (!root) return
  const tabId = modelManager.activeTabId.value
  const data = tabId ? modelManager.tabDataMap.value.get(tabId) : null
  const filePath = data?.filePath
  if (typeof filePath !== 'string' || !filePath) {
    pushNotification('warning', '当前标签页不是文件，无法定位', { source: 'project-panel' })
    return
  }
  const target = remapEventPath(filePath)
  if (!isPathUnderRoot(target, root)) {
    pushNotification('warning', '当前文件不在项目内，无法定位', { source: 'project-panel' })
    return
  }
  filterText.value = ''
  await expandPaths(treeData.value, collectAncestorDirs(target, root))
  const node = findNodeLoose(treeData.value, target)
  if (!node) {
    pushNotification('warning', '文件树中未找到该文件（可能已被删除或被隐藏过滤）', { source: 'project-panel' })
    return
  }
  // 选中/滚动用命中节点的树原样拼写（data-path 渲染自 node.path，target 的
  // 来源拼写可能与磁盘名有大小写差异，精确字符串会错失 DOM 查询）
  selectedPath.value = node.path
  await nextTick()
  // TreeNode 已渲染 data-path；等 DOM 更新后滚动到节点（居中）
  treeContentRef.value
    ?.querySelector<HTMLElement>(`[data-path="${CSS.escape(node.path)}"]`)
    ?.scrollIntoView({ block: 'center' })
}

function handlePanelAction(payload: PanelActionPayload) {
  if (payload.viewId !== 'project-panel') return
  switch (payload.actionId) {
    case 'refresh':
    case 'tree:refresh':
      refreshTree()
      break
    case 'locate-current':
    case 'tree:locate-current':
      void locateCurrentFile()
      break
    case 'collapse':
    case 'tree:collapse-all':
      treeData.value.forEach(collapseAll)
      break
    case 'show-hidden':
    case 'tree:show-hidden':
      void toggleShowHidden()
      break
  }
}

function resetLoaded(node: TreeNodeData) {
  node.loaded = false
  node.children = undefined
  node.isEmpty = false
}

function collapseAll(node: TreeNodeData) {
  if (node.type === 'folder') {
    node.expanded = false
    node.children?.forEach(collapseAll)
  }
}

// ── 工具函数 ──

function findNode(nodes: TreeNodeData[], path: string): TreeNodeData | null {
  for (const node of nodes) {
    if (node.path === path) return node
    if (node.children) {
      const found = findNode(node.children, path)
      if (found) return found
    }
  }
  return null
}

function handleOpenFolder() {
  emitViewAction({
    viewId: 'open-folder-dialog',
    action: 'open',
  })
}

// Escape 关闭菜单由 ContextMenuHost 统一处理（菜单打开期间监听 document）；
// 内联输入弹窗的 Escape 仍由其 input 的 @keydown.esc 响应，二者不再互截（设计 §4 基线 1）。

// ── 生命周期 ──

onMounted(() => {
  unsubPanelAction = onPanelAction(handlePanelAction)
  subscribeWorkspaceWatch()
  subscribeWatchExcludeChanged()
  void fetchWatchExclude() // phase15：预取排除结果，右键打开瞬间同步读
  // 眼睛按钮激活态不再走 setActionState 挂载同步：showHiddenFiles 经上方
  // watch 上行 showHiddenFiles 瞬态键，PanelContainer 由 checked 表达式求值
})

onUnmounted(() => {
  if (unsubPanelAction) unsubPanelAction()
  if (unsubscribeWatch) unsubscribeWatch()
  if (unsubscribeWatchExcludeChanged) unsubscribeWatchExcludeChanged()
  unregisterMenuCommands.forEach((off) => off())
  // 保存当前状态到全局缓存，供下次重新创建时恢复
  // （只存 UI 状态不存树数据：重新挂载时树以最新 readDir 为准，避免旧快照覆盖）
  savePanelState(PANEL_STATE_KEY, {
    rootPath: rootPath.value,
    filterText: filterText.value,
    selectedPath: selectedPath.value,
    expandedPaths: Array.from(collectExpandedPaths(treeData.value)),
  })
})
</script>

<style scoped>
.project-panel {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  outline: none;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 8px;
  color: var(--text-secondary);
}

.empty-icon {
  font-size: 32px;
  opacity: 0.5;
  margin-bottom: 4px;
}

.empty-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.empty-desc {
  font-size: 12px;
  opacity: 0.7;
}

.open-btn {
  margin-top: 8px;
  padding: 5px 16px;
  font-size: 12px;
  color: var(--text-bright);
  background: var(--accent-orange);
  border: none;
  border-radius: 4px;
  cursor: pointer;
  transition: background 0.15s;
}

.open-btn:hover {
  background: var(--accent-orange-hover, #e08030);
}

.tree-content {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}

.tree-content.drag-over {
  background: var(--bg-lighter, #3c3f41);
  outline: 1px dashed var(--accent-orange);
  outline-offset: -2px;
}

/* 深色滚动条，与 Left/Right/Bottom 面板保持一致 */
.tree-content::-webkit-scrollbar { width: 8px; height: 8px; }
.tree-content::-webkit-scrollbar-track { background: transparent; }
.tree-content::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.tree-content::-webkit-scrollbar-thumb:hover { background: #5a5d5f; }

.no-results {
  padding: 12px;
  text-align: center;
  font-size: 12px;
  color: var(--text-secondary);
}

.input-dialog-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.input-dialog {
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  padding: 16px;
  min-width: 300px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.input-dialog-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.input-dialog input {
  padding: 6px 10px;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  font-size: 13px;
  outline: none;
}

.input-dialog input:focus {
  border-color: var(--accent-orange);
}

.input-dialog-buttons {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.btn {
  padding: 5px 14px;
  font-size: 12px;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  background: var(--bg-lighter);
  color: var(--text-primary);
}

.btn-primary {
  background: var(--accent-orange);
  color: var(--text-bright);
}

.btn-primary:hover {
  background: var(--accent-orange-hover, #e08030);
}
</style>
