// AI Claude 多会话 Mock
//
// 设计依据：未公开的设计文档 §5
// 模拟多会话：listSessions 返回示例列表；newSession/resumeSession/sendMessage 触发流式通知。
// 通知通过 rpcClient.dispatchNotification 派发（与真实后端通知走同一派发路径），
// 动态 import rpcClient 避免与 client.ts 的循环依赖（同 mock/index.ts configGetMock 约定）。

import type { MockHandler } from './index'

let seq = 100  // 从 100 起，避免与预设 mock-1/mock-2 冲突
const active = new Set<string>() // 活跃会话集合

// 会话元数据（模拟 #core-config private 索引 + claude jsonl 真相）
interface MockSession {
  claudeSessionId: string
  title: string
  pinned: boolean
  createdAt: number
  lastActiveAt: number
  // 会话设置快照（对齐真实后端 SessionMeta 新字段）
  model?: string | null
  permissionMode?: string | null
  effort?: string | null
  worktree?: string | null
}
const sessionStore: MockSession[] = [
  { claudeSessionId: 'mock-1', title: '重构 main.rs', pinned: true, createdAt: 1, lastActiveAt: 2 },
  { claudeSessionId: 'mock-2', title: '修复登录 bug', pinned: false, createdAt: 1, lastActiveAt: 1 },
]

export const aiMockHandlers: Record<string, MockHandler> = {
  'ai/listSessions': async () => ({
    sessions: sessionStore.map((s) => ({ ...s, active: active.has(s.claudeSessionId) })),
  }),

  'ai/newSession': async (p: any) => {
    const id = `mock-${++seq}`
    active.add(id)
    sessionStore.unshift({
      claudeSessionId: id,
      title: `新会话 ${sessionStore.length + 1}`,
      pinned: false,
      createdAt: Math.floor(Date.now() / 1000),
      lastActiveAt: Math.floor(Date.now() / 1000),
      model: p.model ?? null,
      permissionMode: p.permissionMode ?? null,
      effort: p.effort ?? null,
      worktree: p.isolation === 'worktree' ? id : null,
    })
    // 对齐真实后端契约：spawn 时 init 事件（携带实际模型+权限）+ onSessionCreated 广播
    dispatch(id, 'ai/onMessage', {
      type: 'system',
      content: { subtype: 'init', model: 'mock-model-sonnet', permissionMode: p.permissionMode ?? 'default' },
    })
    dispatch(id, 'ai/onSettings', { model: 'mock-model-sonnet', permissionMode: p.permissionMode ?? 'default' })
    dispatch(id, 'ai/onSessionCreated', {})
    return { claudeSessionId: id }
  },

  'ai/updateSettings': async (p: any) => {
    const s = sessionStore.find((x) => x.claudeSessionId === p.claudeSessionId)
    if (s) {
      if (p.model !== undefined) s.model = p.model || null
      if (p.permissionMode !== undefined) s.permissionMode = p.permissionMode
      if (p.effort !== undefined) s.effort = p.effort || null
    }
    // 权威状态回读（模拟 system status / set_model 回执；effort 为本地命令无事件）
    const payload: Record<string, string> = {}
    if (p.permissionMode !== undefined) payload.permissionMode = p.permissionMode || 'default'
    if (p.model !== undefined) payload.model = `mock-model-${p.model || 'default'}`
    if (Object.keys(payload).length) dispatch(p.claudeSessionId, 'ai/onSettings', payload)
    return { ok: true }
  },

  'ai/resumeSession': async (p: any) => {
    active.add(p.claudeSessionId)
    return { ok: true }
  },

  'ai/sendMessage': async (p: any) => {
    mockReply(p.claudeSessionId, p.message as string)
    return { ok: true }
  },

  'ai/cancel': async () => ({ ok: true }),

  'ai/closeSession': async (p: any) => {
    active.delete(p.claudeSessionId)
    return { ok: true }
  },

  'ai/deleteSession': async (p: any) => {
    active.delete(p.claudeSessionId)
    const idx = sessionStore.findIndex((s) => s.claudeSessionId === p.claudeSessionId)
    if (idx >= 0) sessionStore.splice(idx, 1)
    return { ok: true }
  },

  'ai/renameSession': async (p: any) => {
    const s = sessionStore.find((x) => x.claudeSessionId === p.claudeSessionId)
    if (s) s.title = p.title
    return { ok: true }
  },

  'ai/getMessages': async (_p: any) => {
    // mock 预设会话无历史消息；新建会话也无历史
    // 真实场景下历史从 jsonl 读取，mock 下返回空列表
    return { messages: [] }
  },

  'ai/listProviders': async () => ({ providers: ['claude'] }),

  'ai/worktreeDiff': async () => ({
    diff: [
      ' src/main.rs | 2 ++',
      ' 1 file changed, 2 insertions(+)',
      '',
      'diff --git a/src/main.rs b/src/main.rs',
      '@@ -1,3 +1,4 @@',
      ' fn main() {',
      '+    log::info!("app started");',
      '     println!("Hello, world!");',
      ' }',
      '(mock diff)',
    ].join(String.fromCharCode(10)),
  }),

  'ai/approveAndRetry': async (p: any) => {
    dispatch(p.claudeSessionId, 'ai/onSettings', { permissionMode: p.permissionMode })
    return { ok: true }
  },

  'ai/mergeWorktree': async (p: any) => ({
    ok: true,
    output: p.conflictStrategy ? `mock merged (conflicts resolved by ${p.conflictStrategy})` : 'mock merged',
  }),
}

/** 派发通知（动态 import 避免循环依赖） */
function dispatch(sid: string, method: string, payload: object): void {
  import('@/api/client')
    .then(({ rpcClient }) => {
      rpcClient.dispatchNotification(method, { claudeSessionId: sid, ...payload })
    })
    .catch((e) => console.error('[Mock ai] dispatch failed:', e))
}

/** 模拟 claude 流式回复：thinking -> text -> diff -> completed */
function mockReply(sid: string, message: string): void {
  dispatch(sid, 'ai/onMessage', { type: 'thinking', content: { text: '分析: ' + message } })
  setTimeout(() => {
    dispatch(sid, 'ai/onMessage', { type: 'text', content: { text: '处理中…' } })
  }, 200)
  setTimeout(() => {
    dispatch(sid, 'ai/onMessage', { type: 'tool_use', content: { name: 'Read', input: { file_path: 'src/main.rs' } } })
    dispatch(sid, 'ai/onMessage', { type: 'tool_result', content: { content: 'fn main() {\n    println!("Hello, world!");\n}' } })
    dispatch(sid, 'ai/onMessage', { type: 'text', content: { text: '已应用修改。' } })
    dispatch(sid, 'ai/onDiff', {
      filePath: 'src/main.rs',
      original: 'fn main() {\n    println!("Hello, world!");\n}',
      modified: 'fn main() {\n    log::info!("app started");\n    println!("Hello, world!");\n}',
    })
    dispatch(sid, 'ai/onCompleted', { usage: { inputTokens: 120, outputTokens: 80 } })
  }, 600)
}
