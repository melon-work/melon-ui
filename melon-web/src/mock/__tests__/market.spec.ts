// mock/market 单测：阶段 12 e2e 补齐的三处 mock 能力——
// 1) shadowed 可注入（setMockShadowed）+ 卸载清理路径联动移除
// 2) market/uninstall 调用记录（targets + purgeConfig 传递）
// 3) #plugin-market-demo 的 zh-CN i18n 描述（搜索命中数据源）

import { describe, it, expect, beforeEach } from 'vitest'
import { listMock, uninstallMock, setMockShadowed, getMockUninstallCalls } from '../market'
import { getMockPlugins, upsertMockPlugin } from '../plugin'
import type { ShadowedInfo } from '@/api/market'

const DEMO_SHADOWED: ShadowedInfo[] = [
  { id: '#plugin-market-demo', userVersion: '0.9.0', effectiveVersion: '1.2.0' },
]

beforeEach(() => {
  // shadowed 剧本值是模块级单例，测试间清场
  setMockShadowed([])
})

describe('mock/market：shadowed 注入与清理联动', () => {
  it('listMock 缺省 shadowed 为空；setMockShadowed 注入后 market/list 带出（返回深拷贝）', () => {
    expect(listMock().shadowed).toEqual([])
    setMockShadowed(DEMO_SHADOWED)
    const shadowed = listMock().shadowed
    expect(shadowed).toEqual(DEMO_SHADOWED)
    // 改返回值不影响剧本单例
    ;(shadowed as ShadowedInfo[]).push({ id: '#x', userVersion: '1', effectiveVersion: '2' })
    expect(listMock().shadowed).toHaveLength(1)
  })

  it('清理用户副本路径：卸载 shadowed 条目成功后，market/list 不再返回它', () => {
    setMockShadowed(DEMO_SHADOWED)
    // 条目不在已装仓库（用户副本模型简化为不在册），卸载守卫不拦 → 成功并移除剧本条目
    expect(uninstallMock({ targets: [{ id: '#plugin-market-demo' }], purgeConfig: false })).toEqual(
      {},
    )
    expect(listMock().shadowed).toEqual([])
  })

  it('卸载失败路径（bundled -32076）不动 shadowed 剧本', () => {
    setMockShadowed([
      { id: '#plugin-ai-claude', userVersion: '0.1.0', effectiveVersion: '0.2.0' },
    ])
    const r = uninstallMock({
      targets: [{ id: '#plugin-ai-claude' }],
      purgeConfig: false,
    }) as { error?: { code?: number } }
    expect(r.error?.code).toBe(-32076)
    expect(listMock().shadowed).toHaveLength(1)
  })
})

describe('mock/market：uninstall 调用记录（purgeConfig 传递）', () => {
  it('记录 targets 与 purgeConfig（显式 true / 显式 false / 缺省按 false）', () => {
    const before = getMockUninstallCalls().length
    // bundled 条目 → -32076 失败，但记录在守卫之前，仍入账
    uninstallMock({ targets: [{ id: '#water-tools' }], purgeConfig: true })
    uninstallMock({ targets: [{ id: '#plugin-market-demo' }], purgeConfig: false })
    uninstallMock({ targets: [{ id: '#plugin-market-fail' }] }) // 缺省 → false（与 api 层序列化一致）
    const calls = getMockUninstallCalls()
    expect(calls.length).toBe(before + 3)
    expect(calls[before]).toEqual({ targets: [{ id: '#water-tools' }], purgeConfig: true })
    expect(calls[before + 1]).toEqual({
      targets: [{ id: '#plugin-market-demo' }],
      purgeConfig: false,
    })
    expect(calls[before + 2]).toEqual({
      targets: [{ id: '#plugin-market-fail' }],
      purgeConfig: false,
    })
  })

  it('卸载 market 托管插件成功：仓库移除 + 记录 purgeConfig=true', () => {
    upsertMockPlugin({
      id: '#mock-spec-market-held',
      state: 'Running',
      name: 'Held',
      version: '1.0.0',
      description: '',
      type: 'plugin-stdio',
      enabled: true,
      category: [],
      attributes: {},
      provides: { requests: [], notifications: [] },
      requires: [],
      installSource: 'market',
      managed: true,
    })
    expect(
      uninstallMock({ targets: [{ id: '#mock-spec-market-held' }], purgeConfig: true }),
    ).toEqual({})
    expect(getMockPlugins()['#mock-spec-market-held']).toBeUndefined()
    const calls = getMockUninstallCalls()
    expect(calls[calls.length - 1]).toEqual({
      targets: [{ id: '#mock-spec-market-held' }],
      purgeConfig: true,
    })
  })
})

describe('mock/market：zh-CN i18n 描述数据（搜索命中数据源）', () => {
  it('#plugin-market-demo 携带 description_i18n["zh-CN"]', () => {
    const demo = listMock().plugins.find((p) => p.id === '#plugin-market-demo')
    expect(demo?.description_i18n?.['zh-CN']).toContain('一键装好')
  })
})
