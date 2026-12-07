// useEntities 单测：groupOf 分组 + grouped 排序（host 置顶）+ stateChanged 联动
//
// Mock @/api/client（rpcClient）：onNotification 捕获 handler；@/api/entity：list 返回合成实体。

import { describe, it, expect, vi, beforeEach } from 'vitest'

const onNotifHandlers = new Map<string, (params: any) => void>()

vi.mock('@/api/client', () => ({
  rpcClient: {
    onNotification: (method: string, handler: (params: any) => void) => {
      onNotifHandlers.set(method, handler)
      return () => onNotifHandlers.delete(method)
    },
  },
}))

const fakeEntities = [
  { id: '#core-config', type: 'internal', state: 'Running', name: 'Config', version: '0.1.0', description: '', category: ['core'], attributes: {}, provides: { requests: [], notifications: [] }, requires: [], views: [] },
  { id: '#plugin-ai-claude', type: 'plugin-stdio', state: 'Running', name: 'AI Claude', version: '0.2.0', description: '', category: ['ai'], attributes: {}, provides: { requests: [], notifications: [] }, requires: [], views: [] },
  { id: 'admin', type: 'client-ws', state: 'Running', name: 'admin', version: '1.0.0', description: '', category: ['user'], attributes: {}, provides: { requests: [], notifications: [] }, requires: [], views: [] },
  { id: '#host', type: 'host', state: 'Running', name: 'Melon Host', version: '0.1.0', description: '', category: ['core'], attributes: {}, provides: { requests: [], notifications: [] }, requires: [], views: [] },
]

const listMock = vi.fn()
vi.mock('@/api/entity', () => ({
  entityApi: { list: (...a: any[]) => listMock(...a) },
}))

import { useEntities, groupOf } from '@/composables/useEntities'

describe('useEntities', () => {
  beforeEach(() => {
    listMock.mockReset().mockResolvedValue(JSON.parse(JSON.stringify(fakeEntities)))
  })

  it('groupOf 按类型词汇表三分组', () => {
    expect(groupOf('host')).toBe('core')
    expect(groupOf('internal')).toBe('core')
    expect(groupOf('plugin-stdio')).toBe('plugins')
    expect(groupOf('plugin-tcp')).toBe('plugins')
    expect(groupOf('client-ws')).toBe('clients')
    expect(groupOf('client-tcp')).toBe('clients')
    expect(groupOf('client-stdio')).toBe('clients')
  })

  it('refresh 填充 entities，grouped 三分组 + host 置顶', async () => {
    const { entities, grouped, refresh } = useEntities()
    await refresh()
    expect(entities.value).toHaveLength(4)

    expect(grouped.value.core.map((e) => e.id)).toEqual(['#host', '#core-config'])
    expect(grouped.value.plugins.map((e) => e.id)).toEqual(['#plugin-ai-claude'])
    expect(grouped.value.clients.map((e) => e.id)).toEqual(['admin'])
  })

  it('stateChanged：局部更新状态；Unloaded 移除', async () => {
    const { grouped, refresh } = useEntities()
    await refresh()

    onNotifHandlers.get('plugin/stateChanged')!({ id: '#plugin-ai-claude', state: 'Stopped' })
    expect(grouped.value.plugins[0].state).toBe('Stopped')

    onNotifHandlers.get('plugin/stateChanged')!({ id: '#plugin-ai-claude', state: 'Unloaded' })
    expect(grouped.value.plugins).toHaveLength(0)
  })

  it('refresh 失败不抛且 entities 保持旧值（断连窗口 onMounted 裸挂安全）', async () => {
    listMock.mockReset().mockResolvedValue(JSON.parse(JSON.stringify(fakeEntities)))
    const { entities, refresh } = useEntities()
    await refresh()
    listMock.mockRejectedValueOnce(new Error('Connection closed'))
    await expect(refresh()).resolves.toBeUndefined()
    expect(entities.value).toHaveLength(fakeEntities.length) // 旧值保持
  })
})
