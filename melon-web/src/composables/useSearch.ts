// useSearch — 阶段4 搜索前端编排核心（模块级单例）
// 阶段4设计：未公开的设计文档 §2
//
// 职责：管理搜索会话生命周期、流式结果聚合、通知订阅、防竞态。

import { ref, shallowRef } from 'vue'
import { searchApi, onSearchResultBatch, onSearchCompleted, type MatchResult, type SearchStats, type FileMatch, type SearchOptions } from '@/api/search'
import { handleRpcError } from '@/api/error-handler'

// ── 模块级单例状态 ──

const currentSearchId = ref<string | null>(null)
const results = shallowRef<MatchResult[]>([])
const stats = shallowRef<SearchStats>({ matchedFiles: 0, totalMatches: 0 })
const isSearching = ref(false)
const isTimedOut = ref(false)
const error = ref<string | null>(null)

let unsubBatch: (() => void) | null = null
let unsubCompleted: (() => void) | null = null

/** 确保通知订阅只注册一次 */
function ensureSubscribed() {
  if (unsubBatch && unsubCompleted) return

  unsubBatch = onSearchResultBatch((params) => {
    if (params.searchId !== currentSearchId.value) return
    mergeBatch(params.results)
    stats.value = params.stats
  })

  unsubCompleted = onSearchCompleted((params) => {
    if (params.searchId !== currentSearchId.value) return
    isSearching.value = false
    stats.value = params.stats
    isTimedOut.value = !!params.timedOut
  })
}

/** 合并批次结果：按 path 聚合，追加新行 */
function mergeBatch(batch: MatchResult[]) {
  const map = new Map<string, MatchResult>()
  for (const r of results.value) {
    map.set(r.path, { ...r, lines: [...r.lines] })
  }

  for (const item of batch) {
    const existing = map.get(item.path)
    if (!existing) {
      map.set(item.path, { ...item, lines: [...item.lines] })
      continue
    }
    const lineMap = new Map(existing.lines.map((l) => [l.lineNumber, l]))
    for (const line of item.lines) {
      lineMap.set(line.lineNumber, line)
    }
    existing.lines = Array.from(lineMap.values()).sort((a, b) => a.lineNumber - b.lineNumber)
  }

  results.value = Array.from(map.values())
}

/** 启动内容搜索 */
async function content(query: string, rootPath: string, options?: SearchOptions): Promise<void> {
  ensureSubscribed()

  // 清空旧结果，防止竞态
  currentSearchId.value = null
  results.value = []
  stats.value = { matchedFiles: 0, totalMatches: 0 }
  error.value = null
  isSearching.value = true
  isTimedOut.value = false

  try {
    const { searchId } = await searchApi.content(query, rootPath, options)
    currentSearchId.value = searchId
  } catch (e: any) {
    isSearching.value = false
    error.value = e?.message || '搜索失败'
    handleRpcError('search/content', e?.code, e?.message || '搜索失败')
  }
}

/** 取消当前搜索 */
async function cancel(): Promise<void> {
  const searchId = currentSearchId.value
  if (!searchId) return

  try {
    await searchApi.cancel(searchId)
  } catch (e: any) {
    console.warn('[useSearch] cancel failed:', e)
  } finally {
    isSearching.value = false
    currentSearchId.value = null
  }
}

/** 重置搜索状态（项目关闭/切换时调用，清空单例残留结果） */
async function reset(): Promise<void> {
  // 取消进行中的搜索（参考 cancel 实现）
  const searchId = currentSearchId.value
  if (searchId) {
    try {
      await searchApi.cancel(searchId)
    } catch (e: any) {
      console.warn('[useSearch] reset cancel failed:', e)
    }
  }
  currentSearchId.value = null
  results.value = []
  stats.value = { matchedFiles: 0, totalMatches: 0 }
  isSearching.value = false
  isTimedOut.value = false
  error.value = null
}

/** 文件名模糊搜索（Quick Open） */
async function files(query: string, rootPath: string, options?: { maxResults?: number }): Promise<FileMatch[]> {
  try {
    const result = await searchApi.files(query, rootPath, options)
    return result.files || []
  } catch (e: any) {
    console.warn('[useSearch] files failed:', e)
    return []
  }
}

export const useSearch = () => ({
  currentSearchId,
  results,
  stats,
  isSearching,
  isTimedOut,
  error,
  content,
  cancel,
  reset,
  files,
})
