// useStatusBarPrefs 单测：加载形状防御 / 写入 / 容错（configApi 全量 mock）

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
  loadStatusBarPrefs,
  isSegmentVisible,
  setSegmentVisible,
  resetStatusBarPrefs,
  _resetStatusBarPrefsForTest,
} from '../useStatusBarPrefs'

const mockedGet = vi.mocked(configApi.get)
const mockedSet = vi.mocked(configApi.set)
const mockedDelete = vi.mocked(configApi.delete)

beforeEach(() => {
  vi.clearAllMocks()
  mockedGet.mockResolvedValue(null)
  mockedSet.mockResolvedValue(undefined)
  mockedDelete.mockResolvedValue(undefined)
  _resetStatusBarPrefsForTest()
})

describe('useStatusBarPrefs 加载', () => {
  it('null → 全部段显示', async () => {
    await loadStatusBarPrefs()
    expect(isSegmentVisible('git-branch')).toBe(true)
  })

  it('落盘 hidden 列表生效，畸形元素丢弃', async () => {
    mockedGet.mockResolvedValue({ hidden: ['git-branch', 42, null, 'app-version'] })
    await loadStatusBarPrefs()
    expect(isSegmentVisible('git-branch')).toBe(false)
    expect(isSegmentVisible('app-version')).toBe(false)
    expect(isSegmentVisible('lsp-status')).toBe(true)
  })

  it('get 失败容错为默认，不抛', async () => {
    mockedGet.mockRejectedValue(new Error('offline'))
    await expect(loadStatusBarPrefs()).resolves.toBeUndefined()
    expect(isSegmentVisible('git-branch')).toBe(true)
  })
})

describe('useStatusBarPrefs 写入', () => {
  it('setSegmentVisible 即时生效 + 整 section 落盘', () => {
    setSegmentVisible('git-branch', false)
    expect(isSegmentVisible('git-branch')).toBe(false)
    expect(mockedSet).toHaveBeenCalledWith('layout/statusbar', { hidden: ['git-branch'] }, 'shared')
  })

  it('再显示同一段：从 hidden 移除', () => {
    setSegmentVisible('git-branch', false)
    setSegmentVisible('git-branch', true)
    expect(isSegmentVisible('git-branch')).toBe(true)
    expect(mockedSet).toHaveBeenLastCalledWith('layout/statusbar', { hidden: [] }, 'shared')
  })

  it('set 失败仅 warn 不抛，本地状态保留', () => {
    mockedSet.mockRejectedValue(new Error('offline'))
    expect(() => setSegmentVisible('git-branch', false)).not.toThrow()
    expect(isSegmentVisible('git-branch')).toBe(false)
  })

  it('reset 清空并删 section', async () => {
    setSegmentVisible('git-branch', false)
    await resetStatusBarPrefs()
    expect(isSegmentVisible('git-branch')).toBe(true)
    expect(mockedDelete).toHaveBeenCalledWith('layout/statusbar', 'shared')
  })
})
