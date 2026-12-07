import { describe, it, expect } from 'vitest'
import { itemsToMarkdown } from '../exportMarkdown'

describe('exportMarkdown.itemsToMarkdown', () => {
  it('user/text/toolCall/usage 分段导出', () => {
    const md = itemsToMarkdown([
      { id: '1', type: 'user', status: 'completed', content: { text: '问题一' } },
      { id: '2', type: 'text', status: 'completed', content: { text: '回答一' } },
      { id: '3', type: 'toolCall', status: 'completed', content: { tool: 'read', args: { path: 'a' } } },
      { id: '4', type: 'usage', status: 'completed', content: { inputTokens: 1, outputTokens: 2, stopReason: 'end_turn' } },
    ] as any, '会话标题')
    expect(md).toContain('# 会话标题'); expect(md).toContain('## 你')
    expect(md).toContain('问题一'); expect(md).toContain('回答一')
    expect(md).toContain('read'); expect(md).toContain('end_turn')
  })
  it('thinking/checkpoint/compaction/error 分支覆盖', () => {
    const md = itemsToMarkdown([
      { id: '1', type: 'thinking', status: 'completed', content: { text: '想一想\n第二行' } },
      { id: '2', type: 'checkpoint', status: 'completed', content: { checkpointId: 'cp9' } },
      { id: '3', type: 'compaction', status: 'completed', content: { summary: '摘要' } },
      { id: '4', type: 'error', status: 'failed', content: { message: ' boom' } },
    ] as any, 't')
    expect(md).toContain('💭 想一想'); expect(md).toContain('> 第二行')
    expect(md).toContain('cp9')
    expect(md).toContain('上下文已压缩：摘要')
    expect(md).toContain('boom')
  })
})
