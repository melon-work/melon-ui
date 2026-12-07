// 未公开的设计文档 §3：profiles 单测——播种（desktop / web 两形态）、CRUD 与 active、
// token 存取、removeProfile 清 token、密码任何形态不落盘（本层不接触密码，
// 扫描 localStorage 全量序列化断言无敏感字段）。

import { describe, it, expect, beforeEach } from 'vitest'
import {
  listProfiles,
  saveProfile,
  removeProfile,
  getActiveId,
  setActive,
  getToken,
  setToken,
  clearToken,
  type Profile,
} from '@/api/profiles'

/** 断言 localStorage 全量键值序列化结果不含敏感字段名/值 */
function assertNoSecretInStorage() {
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!
    const value = localStorage.getItem(key)!
    expect(`${key}=${value}`).not.toMatch(/password|secret|passwd/i)
  }
}

describe('profiles 首次播种', () => {
  beforeEach(() => {
    localStorage.clear()
    delete (window as any).melon
  })

  it('desktop 形态：首次读操作播种 [local]，active 指向它，url 不落盘', () => {
    // desktop 判定现状：preload 注入 window.melon.isDesktop（跟随 useBoot.ts）
    ;(window as any).melon = { isDesktop: true }
    const list = listProfiles()
    expect(list).toHaveLength(1)
    expect(list[0].type).toBe('local')
    expect(list[0].name).toBe('本地')
    expect(list[0].url).toBeUndefined()
    expect(localStorage.getItem('melon.profiles')).not.toContain('url')
    expect(getActiveId()).toBe(list[0].id)
  })

  it('web 形态：同样播种 local（url 留空走同源推导，落盘数据与 desktop 同构）', () => {
    const list = listProfiles()
    expect(list).toHaveLength(1)
    expect(list[0].type).toBe('local')
    expect(list[0].url).toBeUndefined()
    expect(getActiveId()).toBe(list[0].id)
  })

  it('已有数据时不重复播种', () => {
    listProfiles()
    getActiveId()
    listProfiles()
    expect(listProfiles()).toHaveLength(1)
  })
})

describe('profiles CRUD 与 active', () => {
  beforeEach(() => {
    localStorage.clear()
    delete (window as any).melon
  })

  it('saveProfile：remote 带 url 落盘；local 强制去 url（desktop 桥地址不得落盘）；缺 id 自动生成', () => {
    saveProfile({ id: '', name: '远程A', type: 'remote', url: 'ws://remote-a:9001' } as Profile)
    const remote = listProfiles().find((p) => p.name === '远程A')!
    expect(remote.id).toBeTruthy()
    expect(remote.url).toBe('ws://remote-a:9001')

    saveProfile({ id: 'loc-1', name: '本地2', type: 'local', url: 'ws://127.0.0.1:52387' })
    const local = listProfiles().find((p) => p.id === 'loc-1')!
    expect(local.url).toBeUndefined()
    expect(localStorage.getItem('melon.profiles')).not.toContain('52387')
  })

  it('setActive / getActiveId：未知 id 拒绝；active 非法时回退首个 profile', () => {
    const [local] = listProfiles()
    saveProfile({ id: 'r-1', name: '远程', type: 'remote', url: 'ws://r:1' })
    setActive('r-1')
    expect(getActiveId()).toBe('r-1')
    setActive(local.id)
    expect(getActiveId()).toBe(local.id)
    expect(() => setActive('nope')).toThrow(/未知的 profile/)

    // active 指向不存在的 id：回退首个 profile 并写回
    localStorage.setItem('melon.activeProfile', 'ghost')
    expect(getActiveId()).toBe(local.id)
    expect(localStorage.getItem('melon.activeProfile')).toBe(local.id)
  })

  it('removeProfile：同步清理该 profile 的 token；恰为 active 时回退首个剩余项', () => {
    saveProfile({ id: 'r-1', name: '远程', type: 'remote', url: 'ws://r:1' })
    setToken('r-1', { username: 'admin', token: 'tok-abc' })
    expect(getToken('r-1')).toEqual({ username: 'admin', token: 'tok-abc' })
    setActive('r-1')

    removeProfile('r-1')
    expect(getToken('r-1')).toBeNull()
    expect(listProfiles().find((p) => p.id === 'r-1')).toBeUndefined()
    expect(localStorage.getItem('melon.tokens.r-1')).toBeNull()
    // active 回退到剩余的 local profile
    expect(getActiveId()).toBe(listProfiles()[0].id)
  })

  it('removeProfile：不存在的 id 无操作（不误清他人 token）', () => {
    const [local] = listProfiles()
    setToken(local.id, { username: 'u', token: 't' })
    removeProfile('ghost-id')
    expect(listProfiles()).toHaveLength(1)
    expect(getToken(local.id)).toEqual({ username: 'u', token: 't' })
  })
})

describe('token 存取与密码不落盘', () => {
  beforeEach(() => {
    localStorage.clear()
    delete (window as any).melon
  })

  it('setToken / getToken / clearToken 闭环；未知与损坏数据返回 null', () => {
    const id = getActiveId()!
    expect(getToken(id)).toBeNull()
    setToken(id, { username: 'u1', token: 't1' })
    expect(getToken(id)).toEqual({ username: 'u1', token: 't1' })
    clearToken(id)
    expect(getToken(id)).toBeNull()
    expect(getToken('unknown-profile')).toBeNull()

    localStorage.setItem(`melon.tokens.${id}`, '{broken-json')
    expect(getToken(id)).toBeNull()
    localStorage.setItem(`melon.tokens.${id}`, JSON.stringify({ username: 'u' })) // 缺 token 字段
    expect(getToken(id)).toBeNull()
  })

  it('密码任何形态不落盘：全量操作后扫描 localStorage 序列化结果，仅白名单字段', () => {
    listProfiles()
    saveProfile({ id: 'r-9', name: 'R9', type: 'remote', url: 'ws://r9:9001' })
    setActive('r-9')
    setToken('r-9', { username: 'admin', token: 'tok-1' })

    // localStorage 键白名单：本阶段新增键与旧键零交集
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i)!)
    expect(keys).toContain('melon.profiles')
    expect(keys).toContain('melon.activeProfile')
    expect(keys).toContain('melon.tokens.r-9')
    expect(keys.every((k) => k.startsWith('melon.'))).toBe(true)

    // profile 结构仅 id/name/type(/url)；token 结构仅 username/token
    const rawProfiles: Array<Record<string, unknown>> = JSON.parse(localStorage.getItem('melon.profiles')!)
    for (const p of rawProfiles) {
      expect(Object.keys(p).every((k) => ['id', 'name', 'type', 'url'].includes(k))).toBe(true)
    }
    const rawToken = JSON.parse(localStorage.getItem('melon.tokens.r-9')!)
    expect(Object.keys(rawToken)).toEqual(['username', 'token'])

    // 无 password / secret 等敏感字段名与值
    assertNoSecretInStorage()
  })
})
