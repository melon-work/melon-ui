// workspaces 接线冒烟：@melon-work/rpc 经 workspace 链接能被本应用的测试与类型检查管线解析。
// 协议常量的行为契约见 未公开的设计文档。
import { describe, it, expect } from 'vitest'
import { CANCEL_BODY, FRAME_MODES, HEADER_NAMES } from '@melon-work/rpc'

describe('@melon-work/rpc workspace 接线', () => {
  it('包经 workspace 链接可解析，导出与协议常量一致', () => {
    expect(HEADER_NAMES.mode).toBe('Mode')
    expect(FRAME_MODES).toEqual(['notify', 'cancel', 'heartbeat', 'progress', 'final'])
    expect(JSON.parse(CANCEL_BODY)).toEqual({ jsonrpc: '2.0', method: '$/cancel', params: {} })
  })
})
