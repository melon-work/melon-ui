// useSettings 保存链路守卫单测（page 型设置域 = 空 schema 域全旁路）
// 设计依据：未公开的设计文档 §3.3
//
// page 型域（view 非空）注册时 schema 归一化 {}（usePluginManager page 分支），
// 无字段可持久化、数据面插件自管——统一保存链路四处入口对其全旁路：
// ensureAllConfigsLoaded（不 ensure 落盘）/ parseDomainFromSection（不匹配分发）/
// loadDomain（不发 config/get）/ setDomain（不写 config/set）。
// 守卫判据 = 空 schema（而非 view 字段）：贴近守卫本意（无字段可持久化）。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { configGetMock, configSetMock, onNotificationMock } = vi.hoisted(() => ({
  configGetMock: vi.fn(),
  configSetMock: vi.fn(),
  onNotificationMock: vi.fn(
    (_method: string, _handler: (params: any) => void | Promise<void>) => vi.fn(),
  ),
}))

// mock configApi（ensureAllConfigsLoaded/loadDomain/setDomain 均经其读写 #core-config）
vi.mock('@/api/config', () => ({
  configApi: {
    get: configGetMock,
    set: configSetMock,
  },
  // useSettings 导入了 workspaceKey（workspace scope 域拼 section 用），补桩防 ESM 缺名
  workspaceKey: () => 'deadbeef',
}))

vi.mock('@/api/client', () => ({
  rpcClient: {
    call: vi.fn().mockResolvedValue({}),
    onNotification: onNotificationMock,
  },
}))

import { settingsRegistry } from '../settings-registry'
import type { SettingsRegistration } from '../settings-types'
import { useSettings, ensureAllConfigsLoaded, initConfigChangedDispatch } from '../useSettings'

// ── 测试域：字段域（对照组）+ page 型域（空 schema，注册形态对齐 usePluginManager 归一化产物）──

const FIELD_DOMAIN: SettingsRegistration = {
  id: 't-fields',
  label: '字段域',
  category: 'test',
  scope: 'global',
  schema: { flag: { type: 'boolean', default: true } },
}

const PAGE_DOMAIN: SettingsRegistration = {
  id: '#plugin-x/panel-page',
  label: '页面域',
  category: 'test',
  schema: {}, // 空 schema = 无字段可持久化（page 型域归一化形态）
  scope: 'global',
  view: '#plugin-x/panel',
  keywords: ['页面'],
  pluginId: '#plugin-x',
  pluginName: 'Plugin X',
}

beforeEach(() => {
  configGetMock.mockReset().mockResolvedValue(null)
  configSetMock.mockReset().mockResolvedValue(undefined)
  settingsRegistry.register(FIELD_DOMAIN)
  settingsRegistry.register(PAGE_DOMAIN)
})

afterEach(() => {
  settingsRegistry.unregister('t-fields')
  settingsRegistry.unregister('#plugin-x/panel-page')
})

// ── config/changed 分发中心：模块级单例初始化一次，捕获 handler 供分发用例直接调用 ──

initConfigChangedDispatch()
const configChangedHandler = onNotificationMock.mock.calls.find(
  (c) => c[0] === 'config/changed',
)![1] as (params: { section: string; scope: string }) => Promise<void>

describe('useSettings 保存链路守卫（空 schema 域 = page 型域）', () => {
  it('ensureAllConfigsLoaded：字段域照常 ensure + load；空 schema 域跳过（不 get 不 set，不落盘空文件）', async () => {
    await ensureAllConfigsLoaded()

    // 字段域（对照组）：ensure（null → 写 DEFAULT）+ load
    expect(configGetMock).toHaveBeenCalledWith('t-fields', 'shared')
    expect(configSetMock).toHaveBeenCalledWith('t-fields', { flag: true }, 'shared')
    // page 型域：不发 config/get、不写 config/set
    expect(configGetMock).not.toHaveBeenCalledWith('#plugin-x/panel-page', 'shared')
    expect(configSetMock).not.toHaveBeenCalledWith('#plugin-x/panel-page', expect.anything(), 'shared')
  })

  it('loadDomain：空 schema 域不发 config/get，返回 {}（字段域照常三层合并）', async () => {
    configGetMock.mockResolvedValue({ flag: false })

    const merged = await useSettings().loadDomain('#plugin-x/panel-page')
    expect(merged).toEqual({})
    expect(configGetMock).not.toHaveBeenCalled()

    // 对照组：字段域正常发 RPC
    const fieldMerged = await useSettings().loadDomain('t-fields')
    expect(configGetMock).toHaveBeenCalledWith('t-fields', 'shared')
    expect(fieldMerged.flag).toBe(false)
  })

  it('setDomain：空 schema 域直接跳过（不写 config/set、不 loadDomain/apply）', async () => {
    await useSettings().setDomain('#plugin-x/panel-page', {}, 'global')

    expect(configSetMock).not.toHaveBeenCalled()
    expect(configGetMock).not.toHaveBeenCalled()
  })

  it('config/changed 到达空 schema 域 section：parseDomainFromSection 不匹配 → 不重载（无 config/get）', async () => {
    configGetMock.mockClear()

    // 命中 page 域 section：不匹配任何 A 类域（空 schema 跳过）、不进前缀路由 → 无任何重载
    await configChangedHandler({ section: '#plugin-x/panel-page', scope: 'shared' })
    expect(configGetMock).not.toHaveBeenCalled()

    // 对照组：字段域 section 正常分发重载（loadDomain → config/get）
    await configChangedHandler({ section: 't-fields', scope: 'shared' })
    expect(configGetMock).toHaveBeenCalledWith('t-fields', 'shared')
  })
})
