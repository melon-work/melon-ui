// #core-git Mock 处理器
// 阶段4设计：未公开的设计文档 §4

import { rpcClient } from '@/api/client'
import type { GitStatusInfo, GitStatusCode } from '@/types/git'

let mockStatusMap: Record<string, GitStatusCode> = {
  'E:/mock/project/src/main.rs': 'modified',
  'E:/mock/project/src/new-file.rs': 'untracked',
  'E:/mock/project/src/staged.rs': 'staged',
  'E:/mock/project/src/staged-modified.rs': 'staged-modified',
}

function mockStatusInfo(): GitStatusInfo {
  return {
    isRepo: true,
    repoRoot: 'E:/mock/project',
    branch: 'main',
    ahead: 0,
    behind: 0,
    statusMap: { ...mockStatusMap },
    changesCount: Object.keys(mockStatusMap).length,
  }
}

function dispatchStatusChanged() {
  rpcClient.dispatchNotification('git/statusChanged', mockStatusInfo())
}

export function initializeMock(): GitStatusInfo {
  return mockStatusInfo()
}

export function shutdownMock(): Record<string, never> {
  mockStatusMap = {}
  dispatchStatusChanged()
  return {}
}

export function statusMock(): GitStatusInfo {
  return mockStatusInfo()
}

export function stageMock(params: any): Record<string, never> {
  const paths: string[] = params?.paths || []
  if (paths.length === 0) {
    for (const key of Object.keys(mockStatusMap)) {
      mockStatusMap[key] = 'staged'
    }
  } else {
    for (const p of paths) {
      if (mockStatusMap[p]) mockStatusMap[p] = 'staged'
    }
  }
  dispatchStatusChanged()
  return {}
}

export function unstageMock(params: any): Record<string, never> {
  const paths: string[] = params?.paths || []
  if (paths.length === 0) {
    for (const key of Object.keys(mockStatusMap)) {
      mockStatusMap[key] = 'modified'
    }
  } else {
    for (const p of paths) {
      if (mockStatusMap[p] === 'staged' || mockStatusMap[p] === 'staged-modified') {
        mockStatusMap[p] = 'modified'
      }
    }
  }
  dispatchStatusChanged()
  return {}
}

export function discardMock(params: any): Record<string, never> {
  const paths: string[] = params?.paths || []
  for (const p of paths) {
    delete mockStatusMap[p]
  }
  dispatchStatusChanged()
  return {}
}

export function commitMock(): { commitId: string } {
  for (const key of Object.keys(mockStatusMap)) {
    if (mockStatusMap[key] === 'staged' || mockStatusMap[key] === 'staged-modified') {
      delete mockStatusMap[key]
    }
  }
  dispatchStatusChanged()
  return { commitId: `mock-commit-${Date.now()}` }
}

export function diffFileMock(params: any): { original: string; modified: string } {
  const path = params?.path || ''
  const staged = params?.staged || false
  const name = path.split('/').pop() || 'file'

  return {
    original: `// HEAD 版本（${name}）\nfn main() {\n    println!("old");\n}`,
    modified: staged
      ? `// 暂存区版本（${name}）\nfn main() {\n    println!("staged");\n}`
      : `// 工作区版本（${name}）\nfn main() {\n    println!("new");\n}`,
  }
}

export function branchMock(): { current: string; ahead: number; behind: number } {
  return { current: 'main', ahead: 0, behind: 0 }
}
