// #core-git API 封装
// 阶段4设计：未公开的设计文档 §1
// per-root 多仓库（未公开的设计文档）：全方法必传 rootPath 路由

import { rpcClient } from './client'
import type { DiffContent, GitStatusInfo } from '@/types/git'

export const gitApi = {
  /** 工作区打开时初始化 Git（探测仓库、订阅 fs/watch、首次状态）；同 root 幂等 */
  initialize: (rootPath: string): Promise<GitStatusInfo> =>
    rpcClient.call('#core-git', 'git/initialize', { rootPath }),

  /** 工作区关闭时关闭 Git（per-root，不影响其他已开工作区） */
  shutdown: (rootPath: string): Promise<void> =>
    rpcClient.call('#core-git', 'git/shutdown', { rootPath }),

  /** 主动查询当前状态（前端刷新按钮） */
  status: (rootPath: string): Promise<GitStatusInfo> =>
    rpcClient.call('#core-git', 'git/status', { rootPath }),

  /** 暂存指定路径；空数组 = 全暂存 */
  stage: (rootPath: string, paths: string[]): Promise<void> =>
    rpcClient.call('#core-git', 'git/stage', { rootPath, paths }),

  /** 取消暂存；空数组 = 全部重置到 HEAD */
  unstage: (rootPath: string, paths: string[]): Promise<void> =>
    rpcClient.call('#core-git', 'git/unstage', { rootPath, paths }),

  /** 丢弃工作区改动（危险操作，前端必须二次确认） */
  discard: (rootPath: string, paths: string[]): Promise<void> =>
    rpcClient.call('#core-git', 'git/discard', { rootPath, paths }),

  /** 提交已暂存 */
  commit: (rootPath: string, message: string): Promise<{ commitId: string }> =>
    rpcClient.call('#core-git', 'git/commit', { rootPath, message }),

  /** 双栏 diff：staged=false 比工作区 vs HEAD；staged=true 比暂存区 vs HEAD */
  diffFile: (rootPath: string, path: string, staged = false): Promise<DiffContent> =>
    rpcClient.call('#core-git', 'git/diffFile', { rootPath, path, staged }),

  /** unified diff 文本（MVP 前端不消费） */
  diffText: (rootPath: string, path: string, staged = false): Promise<{ patch: string }> =>
    rpcClient.call('#core-git', 'git/diffText', { rootPath, path, staged }),

  /** 分支信息 */
  branch: (rootPath: string): Promise<{ current?: string; isUnborn?: boolean; initialBranch?: string; ahead: number; behind: number }> =>
    rpcClient.call('#core-git', 'git/branch', { rootPath }),
}

// ── 通知订阅辅助 ──

export function onGitStatusChanged(handler: (params: GitStatusInfo) => void): () => void {
  return rpcClient.onNotification('git/statusChanged', (params) => {
    handler(params as GitStatusInfo)
  })
}
