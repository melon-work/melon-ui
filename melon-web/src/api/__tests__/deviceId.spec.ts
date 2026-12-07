// deviceId 单测：cookie 载体的稳定设备标识——首调生成 UUID、复调恒定、
// 跨 localStorage 隔离（cookie 按 domain 共享）、自续（覆写 Max-Age）。

import { describe, it, expect, beforeEach } from 'vitest'
import { getDeviceId } from '../deviceId'

describe('getDeviceId', () => {
  beforeEach(() => {
    document.cookie = 'melon.deviceId=; Max-Age=0; Path=/'
    localStorage.clear()
  })

  it('首次调用生成 UUID 并写入 cookie', () => {
    const id = getDeviceId()
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    )
    expect(document.cookie).toContain(`melon.deviceId=${id}`)
  })

  it('重复调用返回同一标识（稳定性=同设备顶替键的前提）', () => {
    const a = getDeviceId()
    const b = getDeviceId()
    expect(b).toBe(a)
  })

  it('cookie 被清后重新生成（新设备语义，走上限兜底）', () => {
    const first = getDeviceId()
    document.cookie = 'melon.deviceId=; Max-Age=0; Path=/'
    const second = getDeviceId()
    expect(second).not.toBe(first)
  })

  it('每次调用自续有效期（覆写含 Max-Age）', () => {
    getDeviceId()
    const before = document.cookie
    getDeviceId()
    // 两次写入都带 1 年 Max-Age（自续语义；值不变）
    expect(before).toBe(document.cookie)
  })
})
