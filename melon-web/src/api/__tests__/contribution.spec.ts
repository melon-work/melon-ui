// 贡献点统一管理面板 retarget 契约（M4 复评拍板 #4）：三读面 + 根源开关写面
// 全部经 #core-info 信息面门面转发 #host——与 entity/list/plugin/list* 同族
//（未公开的设计文档 §5.2；后端接线见 plugin-info lib.rs 转发白名单）。

import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  callMock: vi.fn(async (_target: string, _method: string, _params?: any): Promise<any> => ({})),
}))

vi.mock('@/api/client', () => ({
  rpcClient: { call: h.callMock },
}))

vi.mock('@/api/error-handler', () => ({
  handleRpcError: vi.fn(),
}))

import { contributionApi } from '@/api/contribution'

describe('贡献点面板 api retarget → #core-info', () => {
  beforeEach(() => h.callMock.mockClear())

  it('info/extensionPoints → #core-info', async () => {
    await contributionApi.extensionPoints()
    expect(h.callMock).toHaveBeenCalledWith('#core-info', 'info/extensionPoints', {})
  })

  it('info/contributions 携带 extensionPoint', async () => {
    await contributionApi.contributions('tools')
    expect(h.callMock).toHaveBeenCalledWith('#core-info', 'info/contributions', { extensionPoint: 'tools' })
  })

  it('info/contributionSwitches → #core-info', async () => {
    await contributionApi.switches()
    expect(h.callMock).toHaveBeenCalledWith('#core-info', 'info/contributionSwitches', {})
  })

  it('info/contributionSetEnabled 写面 #host 直达（管理操作不走只读门面）', async () => {
    await contributionApi.setEnabled('#water-tools', 'tools', 'bash', false)
    expect(h.callMock).toHaveBeenCalledWith('#host', 'info/contributionSetEnabled', {
      contributor: '#water-tools', extensionPoint: 'tools', id: 'bash', enabled: false,
    })
  })
})
