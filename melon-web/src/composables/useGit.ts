// useGit — 阶段4 Git 前端编排核心（模块级单例）
// 阶段4设计：未公开的设计文档 §2
//
// 职责：管理 Git 仓库生命周期、状态订阅、派生分组、写操作后刷新。

import { ref, computed, shallowRef } from 'vue'
import { gitApi, onGitStatusChanged } from '@/api/git'
import type { GitStatusInfo } from '@/types/git'
import { handleRpcError } from '@/api/error-handler'
import { setContext } from '@/composables/useContextKeys'

// ── 模块级单例状态 ──

const status = shallowRef<GitStatusInfo>({
  isRepo: false,
  ahead: 0,
  behind: 0,
  statusMap: {},
  changesCount: 0,
})
const loading = ref(false)
const initialized = ref(false)
/** 当前会话的工作区根（per-root 路由键；statusChanged 通知按此过滤） */
let currentRoot: string | null = null

let unsubStatusChanged: (() => void) | null = null

/** 派生分组：冲突 */
const conflictedChanges = computed(() => {
  const entries = Object.entries(status.value.statusMap)
  return entries.filter(([, code]) => code === 'conflicted').map(([path]) => path)
})

/** 派生分组：工作区更改（未暂存改动；added 为已暂存新文件，归 stagedChanges） */
const worktreeChanges = computed(() => {
  const entries = Object.entries(status.value.statusMap)
  return entries
    .filter(([, code]) => ['modified', 'deleted', 'untracked', 'staged-modified', 'renamed'].includes(code))
    .map(([path, code]) => ({ path, code }))
})

/** 派生分组：已暂存更改（含已暂存的新文件 added） */
const stagedChanges = computed(() => {
  const entries = Object.entries(status.value.statusMap)
  return entries
    .filter(([, code]) => ['added', 'staged', 'staged-modified', 'staged-renamed'].includes(code))
    .map(([path, code]) => ({ path, code }))
})

const branch = computed(() => status.value.branch)
const isRepo = computed(() => status.value.isRepo)
const changesCount = computed(() => status.value.changesCount)

/** 路径归一比较（Windows 盘符大小写 / 分隔符差异归一；与 applyStatus 过滤同一口径） */
function sameRoot(a: string, b: string): boolean {
  return a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase()
}

/** 应用后端状态（仅当前工作区归属的通知/响应；多窗口各端互不串扰） */
function applyStatus(info: GitStatusInfo) {
  if (info.rootPath && currentRoot && !sameRoot(info.rootPath, currentRoot)) {
    return
  }
  status.value = {
    ...info,
    statusMap: info.statusMap || {},
  }
  // 上下文键 isGitRepo 持续接线（phase15 15A）：工作区打开/重连即触发（未公开的设计文档 §3）
  setContext('isGitRepo', info.isRepo === true)
  if (import.meta.env.DEV) {
    ;(window as any).__gitStatus = status.value
  }
}

/** 初始化（工作区打开后调用；幂等守卫按 rootPath 判断）。
 *  切换到不同工作区时先 shutdown 旧 root（关后端 per-root watcher + 复位状态）再开新——
 *  否则分支/更改数停留在旧工作区，且 applyStatus 按 currentRoot 过滤会把新工作区的
 *  git/statusChanged 通知当外来通知丢弃，状态栏永远不更新。 */
async function initialize(rootPath: string): Promise<void> {
  if (initialized.value && currentRoot && sameRoot(currentRoot, rootPath)) return

  if (initialized.value && currentRoot) {
    await shutdown()
  }

  ensureSubscribed()
  loading.value = true
  currentRoot = rootPath

  try {
    const info = await gitApi.initialize(rootPath)
    applyStatus(info)
    initialized.value = true
  } catch (e: any) {
    console.error('[useGit] initialize failed:', e)
    handleRpcError('git/initialize', e?.code, e?.message || 'Git 初始化失败')
  } finally {
    loading.value = false
  }
}

/** 关闭（工作区关闭 / 断开连接时调用；per-root，只关当前工作区） */
async function shutdown(): Promise<void> {
  if (!initialized.value) return

  try {
    if (currentRoot) await gitApi.shutdown(currentRoot)
  } catch (e: any) {
    console.warn('[useGit] shutdown failed:', e)
  } finally {
    initialized.value = false
    currentRoot = null
    status.value = { isRepo: false, ahead: 0, behind: 0, statusMap: {}, changesCount: 0 }
  }
}

/** 主动刷新状态 */
async function refresh(): Promise<void> {
  if (!initialized.value || !status.value.isRepo || !currentRoot) return

  try {
    const info = await gitApi.status(currentRoot)
    applyStatus(info)
  } catch (e: any) {
    console.warn('[useGit] refresh failed:', e)
  }
}

/** 确保通知订阅只注册一次（通知带 rootPath 归属，applyStatus 内过滤） */
function ensureSubscribed() {
  if (unsubStatusChanged) return

  unsubStatusChanged = onGitStatusChanged((params) => {
    applyStatus(params)
  })
}

/** 暂存指定路径；空数组 = 全暂存 */
async function stage(paths: string[]): Promise<void> {
  if (!currentRoot) return
  try {
    await gitApi.stage(currentRoot, paths)
    await refresh()
  } catch (e: any) {
    handleRpcError('git/stage', e?.code, e?.message || '暂存失败')
    throw e
  }
}

/** 取消暂存；空数组 = 全部重置到 HEAD */
async function unstage(paths: string[]): Promise<void> {
  if (!currentRoot) return
  try {
    await gitApi.unstage(currentRoot, paths)
    await refresh()
  } catch (e: any) {
    handleRpcError('git/unstage', e?.code, e?.message || '取消暂存失败')
    throw e
  }
}

/** 丢弃工作区改动 */
async function discard(paths: string[]): Promise<void> {
  if (!currentRoot) return
  try {
    await gitApi.discard(currentRoot, paths)
    await refresh()
  } catch (e: any) {
    handleRpcError('git/discard', e?.code, e?.message || '丢弃改动失败')
    throw e
  }
}

/** 提交已暂存 */
async function commit(message: string): Promise<string> {
  if (!currentRoot) throw new Error('工作区未打开')
  try {
    const result = await gitApi.commit(currentRoot, message)
    await refresh()
    return result.commitId
  } catch (e: any) {
    handleRpcError('git/commit', e?.code, e?.message || '提交失败')
    throw e
  }
}

/** 双栏 diff */
async function diffFile(path: string, staged = false) {
  if (!currentRoot) throw new Error('工作区未打开')
  return gitApi.diffFile(currentRoot, path, staged)
}

export const useGit = () => ({
  status,
  loading,
  initialized,
  branch,
  isRepo,
  changesCount,
  conflictedChanges,
  worktreeChanges,
  stagedChanges,
  initialize,
  shutdown,
  refresh,
  stage,
  unstage,
  discard,
  commit,
  diffFile,
})
