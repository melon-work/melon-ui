// pluginState 徽标映射单测（PluginsView / PluginDetailView 共用）
// 覆盖：
// 1. 运行态映射：Running / Stopped / 过渡态 / Error
// 2. 未装载伪状态：Conflict（ID 冲突）/ Unsatisfied（无法装载）→ 红色徽标 + 中文文案
// 3. isNotLoaded：只有两个伪状态为 true（已注册的各运行态均为 false）

import { describe, it, expect } from 'vitest'
import { stateClass, stateLabel, isNotLoaded } from '../pluginState'

describe('pluginState', () => {
  it('maps runtime states', () => {
    expect(stateLabel('Running')).toBe('运行中')
    expect(stateClass('Running')).toBe('running')
    expect(stateLabel('Stopped')).toBe('已停止')
    expect(stateClass('Unloaded')).toBe('stopped')
    expect(stateLabel('Starting')).toBe('启动中')
    expect(stateClass('Restarting')).toBe('transitioning')
    expect(stateLabel('Error("boom")')).toBe('错误')
    expect(stateClass('Error("boom")')).toBe('error')
  })

  it('maps not-loaded pseudo states to error badge with chinese labels', () => {
    expect(stateLabel('Conflict')).toBe('ID 冲突')
    expect(stateClass('Conflict')).toBe('error')
    expect(stateLabel('Unsatisfied')).toBe('无法装载')
    expect(stateClass('Unsatisfied')).toBe('error')
  })

  it('isNotLoaded is true only for pseudo states', () => {
    expect(isNotLoaded('Conflict')).toBe(true)
    expect(isNotLoaded('Unsatisfied')).toBe(true)
    for (const state of ['Running', 'Stopped', 'Starting', 'Restarting', 'Error("x")', 'Unloaded']) {
      expect(isNotLoaded(state)).toBe(false)
    }
  })
})
