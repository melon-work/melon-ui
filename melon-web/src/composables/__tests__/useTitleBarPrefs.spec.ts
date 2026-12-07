// useTitleBarPrefs 单测：加载形状防御 / 写入 / 容错（configApi 全量 mock，与 statusbar prefs 同构）

import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@/api/config', () => ({
  configApi: {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  },
}))

import { configApi } from '@/api/config'
import {
  loadTitleBarPrefs,
  isTitleBarItemVisible,
  setTitleBarItemVisible,
  resetTitleBarPrefs,
  _resetTitleBarPrefsForTest,
} from '../useTitleBarPrefs'

const mockedGet = vi.mocked(configApi.get)
const mockedSet = vi.mocked(configApi.set)
const mockedDelete = vi.mocked(configApi.delete)

beforeEach(() => {
  vi.clearAllMocks()
  mockedGet.mockResolvedValue(null)
  mockedSet.mockResolvedValue(undefined)
  mockedDelete.mockResolvedValue(undefined)
  _resetTitleBarPrefsForTest()
})

describe('useTitleBarPrefs 加载', () => {
  it('null → 全部条目显示', async () => {
    await loadTitleBarPrefs()
    expect(isTitleBarItemVisible('search')).toBe(true)
  })

  it('落盘 hidden 列表生效，畸形元素丢弃', async () => {
    mockedGet.mockResolvedValue({ hidden: ['search', 42, null, 'instance'] })
    await loadTitleBarPrefs()
    expect(isTitleBarItemVisible('search')).toBe(false)
    expect(isTitleBarItemVisible('instance')).toBe(false)
    expect(isTitleBarItemVisible('user')).toBe(true)
  })

  it('get 失败容错为默认，不抛', async () => {
    mockedGet.mockRejectedValue(new Error('offline'))
    await expect(loadTitleBarPrefs()).resolves.toBeUndefined()
    expect(isTitleBarItemVisible('search')).toBe(true)
  })
})

describe('useTitleBarPrefs 写入', () => {
  it('setTitleBarItemVisible 即时生效 + 整 section 落盘', () => {
    setTitleBarItemVisible('search', false)
    expect(isTitleBarItemVisible('search')).toBe(false)
    expect(mockedSet).toHaveBeenCalledWith('layout/titlebar', { hidden: ['search'] }, 'shared')
  })

  it('再显示同一条目：从 hidden 移除', () => {
    setTitleBarItemVisible('search', false)
    setTitleBarItemVisible('search', true)
    expect(isTitleBarItemVisible('search')).toBe(true)
    expect(mockedSet).toHaveBeenLastCalledWith('layout/titlebar', { hidden: [] }, 'shared')
  })

  it('set 失败仅 warn 不抛，本地状态保留', () => {
    mockedSet.mockRejectedValue(new Error('offline'))
    expect(() => setTitleBarItemVisible('search', false)).not.toThrow()
    expect(isTitleBarItemVisible('search')).toBe(false)
  })

  it('reset 清空并删 section', async () => {
    setTitleBarItemVisible('search', false)
    await resetTitleBarPrefs()
    expect(isTitleBarItemVisible('search')).toBe(true)
    expect(mockedDelete).toHaveBeenCalledWith('layout/titlebar', 'shared')
  })
})
