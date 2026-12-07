// #core-search Mock 处理器
// 阶段4设计：未公开的设计文档 §4

import { rpcClient } from '@/api/client'
import type { FileMatch, MatchResult } from '@/api/search'

let mockSearchCounter = 0
const cancelledSearchIds = new Set<string>()

const MOCK_FILES = [
  'E:/mock/project/src/main.rs',
  'E:/mock/project/src/lib.rs',
  'E:/mock/project/src/app.vue',
  'E:/mock/project/README.md',
  'E:/mock/project/Cargo.toml',
]

export function contentMock(params: any): { searchId: string } | { error: { code: number; message: string } } {
  const query = params?.query
  if (!query) return { error: { code: -32041, message: 'query 为空' } }

  const searchId = `mock-search-${++mockSearchCounter}`

  // 模拟流式结果：分 2 批推送
  const results: MatchResult[] = [
    {
      path: 'E:/mock/project/src/main.rs',
      lines: [
        { lineNumber: 1, text: `fn main() { println!("${query}"); }`, matches: [{ start: 25, end: 25 + query.length }] },
        { lineNumber: 5, text: `// TODO: ${query}`, matches: [{ start: 9, end: 9 + query.length }] },
      ],
    },
    {
      path: 'E:/mock/project/src/lib.rs',
      lines: [
        { lineNumber: 10, text: `pub fn ${query}() {}`, matches: [{ start: 8, end: 8 + query.length }] },
      ],
    },
  ]

  const batch1 = results.slice(0, 1)
  const batch2 = results.slice(1)

  setTimeout(() => {
    if (cancelledSearchIds.has(searchId)) return
    rpcClient.dispatchNotification('search/resultBatch', {
      searchId,
      results: batch1,
      stats: { matchedFiles: 1, totalMatches: 2 },
    })
  }, 150)

  setTimeout(() => {
    if (cancelledSearchIds.has(searchId)) return
    rpcClient.dispatchNotification('search/resultBatch', {
      searchId,
      results: batch2,
      stats: { matchedFiles: 2, totalMatches: 3 },
    })
  }, 400)

  setTimeout(() => {
    if (cancelledSearchIds.has(searchId)) {
      cancelledSearchIds.delete(searchId)
      rpcClient.dispatchNotification('search/completed', {
        searchId,
        stats: { matchedFiles: 0, totalMatches: 0, durationMs: 50 },
        cancelled: true,
      })
      return
    }
    rpcClient.dispatchNotification('search/completed', {
      searchId,
      stats: { matchedFiles: 2, totalMatches: 3, durationMs: 600 },
      cancelled: false,
    })
  }, 700)

  return { searchId }
}

export function filesMock(params: any): { files: FileMatch[] } {
  const query = params?.query || ''
  const q = query.toLowerCase()
  const files: FileMatch[] = MOCK_FILES
    .filter((f) => f.toLowerCase().includes(q))
    .map((f) => ({
      path: f,
      name: f.split('/').pop() || f,
      score: f.toLowerCase().indexOf(q) + 1,
    }))
    .slice(0, params?.options?.maxResults || 200)

  return { files }
}

export function cancelMock(params: any): { cancelled: boolean } {
  const searchId = params?.searchId
  if (!searchId) return { cancelled: false }
  cancelledSearchIds.add(searchId)
  return { cancelled: true }
}
