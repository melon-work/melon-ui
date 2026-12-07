// 权限体系 PR-2 步骤 5（未公开的设计文档 §5.2/§5.5）：前端 retarget 契约。
// 良性三族（health/ping、entity/list、plugin/list* 只读列举）→ #core-info 信息面门面；
// 特权面（plugin 生命周期 / plugin/info / client/list 管理面 / 握手帧）保持 #host 直达。
// 心跳的 health/ping retarget 断言在 client.spec.ts（需 FakeWebSocket 帧级断言）。

import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  callMock: vi.fn(async (_target: string, _method: string, _params?: any): Promise<any> => []),
}))

vi.mock('@/api/client', () => ({
  rpcClient: { call: h.callMock },
  authState: { isConnected: true, isAuthenticated: true, isReady: true },
}))

vi.mock('@/api/error-handler', () => ({
  handleRpcError: vi.fn(),
}))

import { entityApi } from '@/api/entity'
import { pluginApi } from '@/api/plugin'
import { userApi } from '@/api/user'

describe('#core-info 信息面门面 retarget（§5.2 良性三族）', () => {
  beforeEach(() => h.callMock.mockClear())

  it('entity/list → #core-info', async () => {
    await entityApi.list()
    expect(h.callMock).toHaveBeenCalledWith('#core-info', 'entity/list')
  })

  it('plugin/listInstalled → #core-info', async () => {
    await pluginApi.listInstalled()
    expect(h.callMock).toHaveBeenCalledWith('#core-info', 'plugin/listInstalled', {})
  })
})

describe('特权面保持 #host（§5.5 契约表，不随门面迁移）', () => {
  beforeEach(() => h.callMock.mockClear())

  it('plugin/info（只读但不在 plugin/list* 门面契约内）→ #host', async () => {
    h.callMock.mockResolvedValueOnce({ id: '#plugin-x' })
    await pluginApi.info('#plugin-x')
    expect(h.callMock).toHaveBeenCalledWith('#host', 'plugin/info', { id: '#plugin-x' })
  })

  it('plugin 生命周期（start/stop/restart/scan/unload）→ #host', async () => {
    h.callMock.mockResolvedValue({})
    await pluginApi.start('#plugin-x')
    await pluginApi.stop('#plugin-x')
    await pluginApi.restart('#plugin-x')
    await pluginApi.scan()
    await pluginApi.unload('#plugin-x')
    expect(h.callMock).toHaveBeenNthCalledWith(1, '#host', 'plugin/start', { id: '#plugin-x' })
    expect(h.callMock).toHaveBeenNthCalledWith(2, '#host', 'plugin/stop', { id: '#plugin-x' })
    expect(h.callMock).toHaveBeenNthCalledWith(3, '#host', 'plugin/restart', { id: '#plugin-x' })
    expect(h.callMock).toHaveBeenNthCalledWith(4, '#host', 'plugin/scan', {})
    expect(h.callMock).toHaveBeenNthCalledWith(5, '#host', 'plugin/unload', { id: '#plugin-x' })
  })

  it('client/list（用户管理页在线快照，管理面）→ #host', async () => {
    await userApi.listClients()
    expect(h.callMock).toHaveBeenCalledWith('#host', 'client/list')
  })
})
