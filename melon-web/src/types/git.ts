// Git 类型定义 — 与后端 #core-git 契约对齐
// 阶段4设计：未公开的设计文档

/** 9 种双维 Git 状态码 */
export type GitStatusCode =
  | 'modified'          // 工作区已修改（未暂存）
  | 'added'             // 工作区新增（未暂存）
  | 'deleted'           // 工作区已删除
  | 'untracked'         // 未跟踪
  | 'staged'            // 已暂存（工作区无进一步改动）
  | 'staged-modified'   // 已暂存且工作区又有改动
  | 'staged-renamed'    // 已暂存的重命名
  | 'renamed'           // 工作区重命名（未暂存）
  | 'conflicted'        // 合并冲突

/** Git 仓库状态信息 */
export interface GitStatusInfo {
  isRepo: boolean
  /** 状态归属的工作区根（per-root 多仓库路由键；statusChanged 通知必带） */
  rootPath?: string
  repoRoot?: string
  branch?: string
  /** unborn 仓库（git init 后零提交）：HEAD 符号引用的分支尚不存在 */
  isUnborn?: boolean
  /** unborn 时 HEAD 文本解析出的初始分支名（如 master/main） */
  initialBranch?: string
  ahead: number
  behind: number
  statusMap: Record<string, GitStatusCode>
  changesCount: number
}

/** 双栏 diff 内容 */
export interface DiffContent {
  original: string
  modified: string
}
