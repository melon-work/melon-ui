// #core-search API 封装
// 阶段4设计：未公开的设计文档 §1

import { rpcClient } from './client'

export interface SearchOptions {
  regex?: boolean
  caseSensitive?: boolean
  wholeWord?: boolean
  includes?: string[]
  excludes?: string[]
  maxResults?: number
}

export interface MatchRange {
  start: number
  end: number
}

export interface LineMatch {
  lineNumber: number
  text: string
  matches: MatchRange[]
}

export interface MatchResult {
  path: string
  lines: LineMatch[]
}

export interface FileMatch {
  path: string
  name: string
  score: number
}

export interface SearchStats {
  matchedFiles: number
  totalMatches: number
  durationMs?: number
}

export const searchApi = {
  /** 启动内容搜索，立即返回 searchId；结果经 search/resultBatch 流式推送 */
  content: (query: string, rootPath: string, options?: SearchOptions): Promise<{ searchId: string }> =>
    rpcClient.call('#core-search', 'search/content', { query, rootPath, options }),

  /** 文件名模糊搜索，同步返回完整列表 */
  files: (query: string, rootPath: string, options?: { maxResults?: number }): Promise<{ files: FileMatch[] }> =>
    rpcClient.call('#core-search', 'search/files', { query, rootPath, options }),

  /** 取消进行中的内容搜索 */
  cancel: (searchId: string): Promise<{ cancelled: boolean }> =>
    rpcClient.call('#core-search', 'search/cancel', { searchId }),
}

// ── 通知订阅辅助 ──

export function onSearchResultBatch(
  handler: (params: { searchId: string; results: MatchResult[]; stats: SearchStats }) => void,
): () => void {
  return rpcClient.onNotification('search/resultBatch', (params) => {
    handler(params as { searchId: string; results: MatchResult[]; stats: SearchStats })
  })
}

export function onSearchCompleted(
  handler: (params: { searchId: string; stats: SearchStats; cancelled: boolean; timedOut?: boolean }) => void,
): () => void {
  return rpcClient.onNotification('search/completed', (params) => {
    handler(params as { searchId: string; stats: SearchStats; cancelled: boolean; timedOut?: boolean })
  })
}
