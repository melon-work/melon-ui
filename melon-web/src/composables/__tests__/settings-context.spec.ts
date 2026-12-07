// settings-context 单测（配置上下文：全量镜像 / 键名派生 / 合并快照 / 配置键枚举）
// 设计依据：未公开的设计文档 §2-3
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  mirrorDomainValues,
  configContextState,
  configSnapshot,
  combinedSnapshot,
  configContextKeys,
  _resetSettingsContextForTest,
} from '../settings-context'
import { setContext, _resetContextKeysForTest } from '../useContextKeys'
import { settingsRegistry } from '../settings-registry'

// 枚举测试用临时域（含可求值类型与不可求值类型字段）：每个用例前注册、用例后注销
beforeEach(() => {
  settingsRegistry.register({
    id: 't-ctx',
    label: '枚举测试域',
    category: 'test-ctx',
    schema: {
      mode: { type: 'enum', default: 'a', enum: ['a', 'b'] },
      flag: { type: 'boolean', default: false },
      obj: { type: 'object', default: {} },
    },
  })
})
afterEach(() => settingsRegistry.unregister('t-ctx'))

beforeEach(() => {
  _resetSettingsContextForTest()
  _resetContextKeysForTest()
})

describe('settings-context（配置上下文）', () => {
  it('全量镜像：键名 ${domain}.${field} 自动派生，primitive 值全部进入', () => {
    mirrorDomainValues('layout', {
      panelLeftDisplayMode: 'floating',
      count: 3,
      enabled: true,
      nothing: null,
    })
    const state = configContextState()
    expect(state['layout.panelLeftDisplayMode']).toBe('floating')
    expect(state['layout.count']).toBe(3)
    expect(state['layout.enabled']).toBe(true)
    expect(state['layout.nothing']).toBeNull()
  })

  it('object/array 字段跳过（when 求值器不支持），不产生配置键', () => {
    mirrorDomainValues('t-ctx', { mode: 'a', obj: { deep: true } })
    expect(configContextState()['t-ctx.mode']).toBe('a')
    expect('t-ctx.obj' in configContextState()).toBe(false)
  })

  it('configSnapshot 返回纯拷贝：改拷贝不污染 store', () => {
    mirrorDomainValues('layout', { panelLeftDisplayMode: 'floating' })
    const snap = configSnapshot()
    snap['layout.panelLeftDisplayMode'] = 'embedded'
    expect(configContextState()['layout.panelLeftDisplayMode']).toBe('floating')
  })

  it('combinedSnapshot：瞬态键 ∪ 配置键合并；点号命名空间与裸标识符无碰撞', () => {
    setContext('tabCount', 2)
    mirrorDomainValues('layout', { panelLeftDisplayMode: 'floating' })
    const combined = combinedSnapshot()
    expect(combined['tabCount']).toBe(2)
    expect(combined['layout.panelLeftDisplayMode']).toBe('floating')
    // 裸键不因配置镜像被覆盖、配置键不因瞬态写入被覆盖
    setContext('connected', true)
    mirrorDomainValues('appearance', { theme: 'dark' })
    expect(combinedSnapshot()['connected']).toBe(true)
    expect(combinedSnapshot()['appearance.theme']).toBe('dark')
  })

  it('configContextKeys：从 settingsRegistry 枚举派生，排除 object/array 字段', () => {
    const keys = configContextKeys()
    expect(keys).toContain('t-ctx.mode')
    expect(keys).toContain('t-ctx.flag')
    expect(keys).not.toContain('t-ctx.obj')
  })
})
