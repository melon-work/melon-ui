import { describe, it, expect, vi, beforeEach } from 'vitest'

import {
  setContext,
  getContext,
  snapshot,
  subscribe,
  resetPrefix,
  _resetContextKeysForTest,
} from '../useContextKeys'

describe('useContextKeys', () => {
  beforeEach(() => {
    _resetContextKeysForTest()
  })

  it('setContext/getContext 基本设值读取', () => {
    setContext('tabCount', 3)
    setContext('resourcePath', 'src/main.rs')
    setContext('connected', true)
    setContext('resourceIsFolder', null)

    expect(getContext('tabCount')).toBe(3)
    expect(getContext('resourcePath')).toBe('src/main.rs')
    expect(getContext('connected')).toBe(true)
    expect(getContext('resourceIsFolder')).toBeNull()
    expect(getContext('neverSet')).toBeUndefined()
  })

  it('同值 set 不通知订阅者', () => {
    const cb = vi.fn()
    subscribe({}, cb)
    setContext('connected', true)
    expect(cb).toHaveBeenCalledTimes(1)
    setContext('connected', true) // 同值去重
    expect(cb).toHaveBeenCalledTimes(1)
    setContext('connected', false)
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('非法键名 warn 拒绝且不写入', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    setContext('bad key!', true)
    setContext('', true)
    setContext('#water.foo', true) // # 不在标识符字符集（插件前缀键由此天然隔离）
    expect(warn).toHaveBeenCalledTimes(3)
    expect(getContext('bad key!')).toBeUndefined()
    expect(getContext('#water.foo')).toBeUndefined()
    warn.mockRestore()
  })

  it('subscribe 无 filter：任一键变更触发；返回退订函数', () => {
    const cb = vi.fn()
    const unsub = subscribe({}, cb)
    setContext('a', 1)
    setContext('b', 2)
    expect(cb).toHaveBeenCalledTimes(2)
    unsub()
    setContext('c', 3)
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('subscribe prefix filter：仅前缀匹配键触发', () => {
    const cb = vi.fn()
    subscribe({ prefix: 'resource' }, cb)
    setContext('resourcePath', 'x') // 命中
    expect(cb).toHaveBeenCalledTimes(1)
    setContext('tabCount', 2) // 不命中
    expect(cb).toHaveBeenCalledTimes(1)
    setContext('resourceIsFolder', true) // 命中
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('resetPrefix 删除该前缀全部键并触发一次通知；无匹配键不通知', () => {
    setContext('resourcePath', 'x')
    setContext('resourceIsFolder', true)
    setContext('tabCount', 1)

    const cb = vi.fn()
    const prefixCb = vi.fn()
    subscribe({}, cb)
    subscribe({ prefix: 'resource' }, prefixCb)

    resetPrefix('resource')
    expect(getContext('resourcePath')).toBeUndefined()
    expect(getContext('resourceIsFolder')).toBeUndefined()
    expect(getContext('tabCount')).toBe(1) // 前缀外保留
    expect(cb).toHaveBeenCalledTimes(1)
    expect(prefixCb).toHaveBeenCalledTimes(1)

    resetPrefix('resource') // 已无匹配键：不通知
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('snapshot 返回只读副本：改返回值不污染 store', () => {
    setContext('tabCount', 5)
    const snap = snapshot() as Record<string, unknown>
    snap['tabCount'] = 99
    snap['injected'] = true
    expect(getContext('tabCount')).toBe(5)
    expect(getContext('injected')).toBeUndefined()
    // 后续快照不受污染
    expect('injected' in snapshot()).toBe(false)
  })

  it('reactive 内部实现：watch(() => getContext(k)) 可监听', async () => {
    const { watch, nextTick } = await import('vue')
    const seen: number[] = []
    watch(
      () => getContext('tabCount'),
      (v) => seen.push(v as number),
    )
    setContext('tabCount', 1)
    await nextTick()
    setContext('tabCount', 2)
    await nextTick()
    expect(seen).toEqual([1, 2])
  })

  it('window.__contextKeys 调试暴露（只读面，不含 set）', () => {
    setContext('isGitRepo', true)
    expect(window.__contextKeys?.get('isGitRepo')).toBe(true)
    expect(window.__contextKeys?.snapshot().isGitRepo).toBe(true)
    expect(window.__contextKeys && 'set' in window.__contextKeys).toBe(false)
  })
})
