// settings-registry 单测（注册表基础 + unregister + 响应式）
// 覆盖：
// 1. register/getAll/getById/getByCategory 基础行为（order 排序、重复 id 忽略）
// 2. unregister：移除、返回值、未注册 false
// 3. version ref 响应式：register/unregister 后 computed 重算（插件 ui.settings 动态注册依赖）

import { describe, it, expect, afterEach } from 'vitest'
import { computed } from 'vue'
import { settingsRegistry } from '../settings-registry'
import type { SettingsRegistration } from '../settings-types'

function makeReg(id: string, overrides: Partial<SettingsRegistration> = {}): SettingsRegistration {
  return {
    id,
    label: id,
    category: 'test-cat',
    schema: { flag: { type: 'boolean', default: false } },
    ...overrides,
  }
}

/** 清理本文件注册的测试域（注册表是模块级单例） */
function cleanup() {
  for (const r of settingsRegistry.getAll()) {
    if (r.category === 'test-cat') settingsRegistry.unregister(r.id)
  }
}

describe('settings-registry', () => {
  afterEach(cleanup)

  describe('register/getAll', () => {
    it('注册后 getAll/getById 可查，order 升序排序', () => {
      settingsRegistry.register(makeReg('t-b', { order: 2 }))
      settingsRegistry.register(makeReg('t-a', { order: 1 }))
      const all = settingsRegistry.getAll().filter((r) => r.category === 'test-cat')
      expect(all.map((r) => r.id)).toEqual(['t-a', 't-b'])
      expect(settingsRegistry.getById('t-a')?.label).toBe('t-a')
    })

    it('order 缺省为 0（排在显式正值之前）', () => {
      settingsRegistry.register(makeReg('t-zero'))
      settingsRegistry.register(makeReg('t-big', { order: 5 }))
      const all = settingsRegistry.getAll().filter((r) => r.category === 'test-cat')
      expect(all.map((r) => r.id)).toEqual(['t-zero', 't-big'])
    })

    it('重复 id warn 并忽略（后注册者不生效）', () => {
      settingsRegistry.register(makeReg('t-dup', { label: 'first' }))
      settingsRegistry.register(makeReg('t-dup', { label: 'second' }))
      expect(settingsRegistry.getById('t-dup')?.label).toBe('first')
    })

    it('getByCategory 按 category 分组，组内保持 order', () => {
      settingsRegistry.register(makeReg('t-g2', { order: 2 }))
      settingsRegistry.register(makeReg('t-g1', { order: 1 }))
      settingsRegistry.register(makeReg('t-other', { category: 'test-other' }))
      const grouped = settingsRegistry.getByCategory()
      expect(grouped.get('test-cat')?.map((r) => r.id)).toEqual(['t-g1', 't-g2'])
      expect(grouped.get('test-other')?.map((r) => r.id)).toEqual(['t-other'])
    })
  })

  describe('unregister（插件 ui.settings 对称清理）', () => {
    it('注销后 getAll/getById 不再可见', () => {
      settingsRegistry.register(makeReg('t-rm'))
      expect(settingsRegistry.unregister('t-rm')).toBe(true)
      expect(settingsRegistry.getById('t-rm')).toBeUndefined()
      expect(settingsRegistry.getAll().some((r) => r.id === 't-rm')).toBe(false)
    })

    it('未注册 id 返回 false', () => {
      expect(settingsRegistry.unregister('t-not-exist')).toBe(false)
    })

    it('注销后可用同 id 重新注册（插件重启场景）', () => {
      settingsRegistry.register(makeReg('t-re', { label: 'v1' }))
      settingsRegistry.unregister('t-re')
      settingsRegistry.register(makeReg('t-re', { label: 'v2' }))
      expect(settingsRegistry.getById('t-re')?.label).toBe('v2')
    })
  })

  describe('响应式（动态注册驱动 computed 重算）', () => {
    it('register 后依赖 getAll 的 computed 更新', () => {
      const count = computed(() => settingsRegistry.getAll().filter((r) => r.category === 'test-cat').length)
      expect(count.value).toBe(0)
      settingsRegistry.register(makeReg('t-react1'))
      expect(count.value).toBe(1)
      settingsRegistry.register(makeReg('t-react2'))
      expect(count.value).toBe(2)
    })

    it('unregister 后依赖 getAll/getById 的 computed 更新', () => {
      settingsRegistry.register(makeReg('t-react3'))
      const label = computed(() => settingsRegistry.getById('t-react3')?.label)
      expect(label.value).toBe('t-react3')
      settingsRegistry.unregister('t-react3')
      expect(label.value).toBeUndefined()
    })
  })
})
