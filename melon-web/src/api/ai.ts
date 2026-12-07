// #plugin-ai-claude API 封装
//
// 设计依据：未公开的设计文档 §2.1 + 未公开的设计文档 §6
//
// 会话标识全链路统一用 claudeSessionId（claude session UUID），无映射层。
// 流式模式：sendMessage 立即返回 {ok}，结果走 ai/onMessage 等通知。

import { rpcClient } from './client'

// ── 类型 ──

export type AiMessageType = 'text' | 'thinking' | 'tool_use' | 'tool_result' | 'system'

export interface AiMessageEvent {
  claudeSessionId: string
  type: AiMessageType
  content: unknown
}

export interface AiDiffEvent {
  claudeSessionId: string
  filePath: string
  original: string
  modified: string
}

export interface AiUsage {
  inputTokens?: number
  outputTokens?: number
  /** claude result 事件原始 usage 为 snake_case（input_tokens/output_tokens），展示层兼容两种 */
  input_tokens?: number
  output_tokens?: number
}

export interface SessionMeta {
  claudeSessionId: string
  title: string
  pinned: boolean
  createdAt: number
  lastActiveAt: number
  active: boolean
  /** 会话设置快照（spawn 参数/最近切换值；null = 未记录，运行时权威状态走 ai/onSettings） */
  model?: string | null
  permissionMode?: string | null
  effort?: string | null
  /** worktree 隔离会话的 worktree 名（null = 共享主工作区；分支 worktree-<name>） */
  worktree?: string | null
}

/** 后端 getMessages 返回的原始消息格式（与 AiChatMessage 兼容） */
export interface AiChatMessageRaw {
  role: 'user' | 'assistant'
  type: string
  content: unknown
  done?: boolean
}

// ── 会话方法（target = #plugin-ai-claude）──

export const aiApi = {
  /** 列出当前工作区所有会话（claude jsonl 为真相 + melon 索引 overlay） */
  listSessions(rootPath: string): Promise<{ sessions: SessionMeta[] }> {
    return rpcClient.call('#plugin-ai-claude', 'ai/listSessions', { rootPath })
  },

  /** 新建会话（spawn claude --session-id <uuid>，cwd=rootPath）。
   *  model：别名（sonnet/opus/...）或完整模型 ID，空串不传（CLI 默认）；
   *  effort：思考强度 low/medium/high/xhigh/max，空串不传；
   *  isolation：'worktree' = 每会话独立 git worktree（防多会话并发修改互相影响），缺省共享 */
  newSession(
    rootPath: string,
    title?: string,
    model?: string,
    permissionMode?: string,
    effort?: string,
    isolation?: 'shared' | 'worktree',
  ): Promise<{ claudeSessionId: string }> {
    return rpcClient.call('#plugin-ai-claude', 'ai/newSession', {
      rootPath,
      title,
      model: model || undefined,
      permissionMode,
      effort: effort || undefined,
      isolation,
    })
  },

  /** 恢复历史会话（spawn claude -r <uuid>，恢复多轮上下文） */
  resumeSession(claudeSessionId: string, rootPath: string): Promise<{ ok: boolean }> {
    return rpcClient.call('#plugin-ai-claude', 'ai/resumeSession', { claudeSessionId, rootPath })
  },

  /** 发送消息（立即返回 {ok}，结果走 ai/on* 通知） */
  sendMessage(claudeSessionId: string, message: string, mentions?: string[]): Promise<{ ok: boolean }> {
    return rpcClient.call('#plugin-ai-claude', 'ai/sendMessage', { claudeSessionId, message, mentions })
  },

  /** 运行时切换模型/权限/思考强度（会话内即时生效，无需重建）。
   *  只传要改的字段；model 空串 = 重置默认；effort 空串 = auto。
   *  生效结果异步回读：ai/onSettings（权威状态）/ ai/onError（被拒，如非 bypass 会话切 bypass） */
  updateSettings(
    claudeSessionId: string,
    patch: { model?: string; permissionMode?: string; effort?: string },
  ): Promise<{ ok: boolean }> {
    return rpcClient.call('#plugin-ai-claude', 'ai/updateSettings', { claudeSessionId, ...patch })
  },

  /** 取消当前回复（control_request interrupt，进程存活） */
  cancel(claudeSessionId: string): Promise<{ ok: boolean }> {
    return rpcClient.call('#plugin-ai-claude', 'ai/cancel', { claudeSessionId })
  },

  /** 关闭会话（kill 子进程，历史保留，可再 resume） */
  closeSession(claudeSessionId: string): Promise<{ ok: boolean }> {
    return rpcClient.call('#plugin-ai-claude', 'ai/closeSession', { claudeSessionId })
  },

  /** 删除会话（kill + 删 jsonl + 删 melon 元数据，永久删除） */
  deleteSession(claudeSessionId: string, rootPath: string): Promise<{ ok: boolean }> {
    return rpcClient.call('#plugin-ai-claude', 'ai/deleteSession', { claudeSessionId, rootPath })
  },

  /** 重命名会话（仅改 melon 元数据 title） */
  renameSession(claudeSessionId: string, rootPath: string, title: string): Promise<{ ok: boolean }> {
    return rpcClient.call('#plugin-ai-claude', 'ai/renameSession', { claudeSessionId, rootPath, title })
  },

  /** 读取会话历史消息（从 claude jsonl 解析，重新登录后恢复历史） */
  getMessages(claudeSessionId: string, rootPath: string): Promise<{ messages: AiChatMessageRaw[] }> {
    return rpcClient.call('#plugin-ai-claude', 'ai/getMessages', { claudeSessionId, rootPath })
  },

  /** 列出可用 provider（L1 仅 claude） */
  listProviders(): Promise<{ providers: string[] }> {
    return rpcClient.call('#plugin-ai-claude', 'ai/listProviders', {})
  },

  /** 查看 worktree 会话分支相对基线的改动（stat + 完整 diff，后端截断 200KB） */
  worktreeDiff(claudeSessionId: string, rootPath: string): Promise<{ diff: string }> {
    return rpcClient.call('#plugin-ai-claude', 'ai/worktreeDiff', { claudeSessionId, rootPath })
  },

  /** 权限被拒后的补救：切换权限模式并注入重试指令（acceptEdits=精准放行写类，
   *  bypassPermissions=全放行；仅 Idle 可发）。实测工具级 allowedTools 运行时放行不可达 */
  approveAndRetry(claudeSessionId: string, permissionMode: 'acceptEdits' | 'bypassPermissions'): Promise<{ ok: boolean }> {
    return rpcClient.call('#plugin-ai-claude', 'ai/approveAndRetry', { claudeSessionId, permissionMode })
  },

  /** 把 worktree 分支合并进主工作区当前分支。
   *  冲突且未带 conflictStrategy：后端自动 abort 复原并报 -32081（message 为冲突文件列表）；
   *  带 conflictStrategy('ours' 保留主分支 / 'theirs' 采用会话版本)：逐文件按该侧解决后完成合并 */
  mergeWorktree(
    claudeSessionId: string,
    rootPath: string,
    conflictStrategy?: 'ours' | 'theirs',
  ): Promise<{ ok: boolean; output: string }> {
    return rpcClient.call('#plugin-ai-claude', 'ai/mergeWorktree', { claudeSessionId, rootPath, conflictStrategy })
  },
}

// ── 通知订阅辅助（全部携带 claudeSessionId，按会话路由）──

/** 订阅 AI 流式消息（text/thinking/tool_use/tool_result/system） */
export function onAiMessage(h: (e: AiMessageEvent) => void): () => void {
  return rpcClient.onNotification('ai/onMessage', (p) => h(p as AiMessageEvent))
}

/** 订阅 AI diff（original/modified 已配对） */
export function onAiDiff(h: (e: AiDiffEvent) => void): () => void {
  return rpcClient.onNotification('ai/onDiff', (p) => h(p as AiDiffEvent))
}

/** 订阅本次回复完成（result，携带 usage 与 interrupted 标志） */
export function onAiCompleted(
  h: (p: { claudeSessionId: string; usage: AiUsage; interrupted?: boolean }) => void,
): () => void {
  return rpcClient.onNotification('ai/onCompleted', (p) => h(p))
}

/** 订阅 AI 错误 */
export function onAiError(
  h: (p: { claudeSessionId: string; code: number; message: string }) => void,
): () => void {
  return rpcClient.onNotification('ai/onError', (p) => h(p))
}

/** 订阅会话创建（newSession 落地广播，含 titleBar 命令等"裸 RPC"路径——
 *  这些路径的响应无人消费，前端靠此通知刷新列表并打开 tab） */
export function onAiSessionCreated(h: (p: { claudeSessionId: string }) => void): () => void {
  return rpcClient.onNotification('ai/onSessionCreated', (p) => h(p))
}

/** 订阅工具被权限拒绝（default/acceptEdits 下 CLI 立即自动拒绝，无弹窗通道——
 *  前端据此展示提示条并提供模式切换重试入口） */
export function onAiPermissionDenied(
  h: (p: { claudeSessionId: string; toolName?: string | null; toolUseId?: string | null; message?: string | null }) => void,
): () => void {
  return rpcClient.onNotification('ai/onPermissionDenied', (p) => h(p))
}

/** 订阅会话设置权威状态（init/system status/set_model 回执触发；
 *  model 为解析后的真实模型名，permissionMode 为 CLI 参数值如 acceptEdits） */
export function onAiSettings(
  h: (p: { claudeSessionId: string; model?: string | null; permissionMode?: string | null; effort?: string | null }) => void,
): () => void {
  return rpcClient.onNotification('ai/onSettings', (p) => h(p))
}

/** 订阅会话被关闭（子进程崩溃/被 kill 等） */
export function onAiSessionClosed(
  h: (p: { claudeSessionId: string; reason: string }) => void,
): () => void {
  return rpcClient.onNotification('ai/onSessionClosed', (p) => h(p))
}
