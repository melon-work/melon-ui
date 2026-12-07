// useActivityBarPrefs 单测：加载形状防御 / delta 写入合并 / 语义函数 / 容错
// configApi 全量 mock，不发真实 RPC。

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
  loadActivityBarPrefs,
  setSideVisible,
  setItemGroup,
  isSideVisible,
  effectiveItemGroup,
  resetActivityBarPrefs,
  _resetActivityBarPrefsForTest,
} from '../useActivityBarPrefs'

const mockedGet = vi.mocked(configApi.get)
const mockedSet = vi.mocked(configApi.set)
const mockedDelete = vi.mocked(configApi.delete)

beforeEach(() => {
  vi.clearAllMocks()
  mockedGet.mockResolvedValue(null)
  mockedSet.mockResolvedValue(undefined)
  mockedDelete.mockResolvedValue(undefined)
  _resetActivityBarPrefsForTest()
})

describe('useActivityBarPrefs 加载', () => {
  it('section 不存在（null）→ 空偏好，按声明侧默认', async () => {
    await loadActivityBarPrefs()
    expect(isSideVisible('projects', 'left', 'left')).toBe(true)
    expect(isSideVisible('projects', 'right', 'left')).toBe(false)
    // 声明在右的条目镜像成立
    expect(isSideVisible('structure', 'right', 'right')).toBe(true)
    expect(isSideVisible('structure', 'left', 'right')).toBe(false)
  })

  it('读取落盘值并做形状防御：畸形字段丢弃、合法字段保留', async () => {
    mockedGet.mockResolvedValue({
      visibility: {
        ok: { left: false, right: true },
        bad1: 'not-object',
        bad2: { left: 'yes' }, // 非布尔两侧全丢 → 整条丢弃
        bad3: [1, 2],
      },
      groupOverrides: { a: 'top', b: 'middle', c: 3 },
    })
    await loadActivityBarPrefs()
    expect(isSideVisible('ok', 'left', 'left')).toBe(false)
    expect(isSideVisible('ok', 'right', 'left')).toBe(true)
    expect(isSideVisible('bad1', 'left', 'left')).toBe(true) // 回默认
    expect(effectiveItemGroup('a', 'bottom')).toBe('top')
    expect(effectiveItemGroup('b', 'bottom')).toBe('bottom') // 非法值丢弃
    expect(effectiveItemGroup('c', 'bottom')).toBe('bottom')
  })

  it('get 失败 → 容错为空偏好，不抛不阻塞', async () => {
    mockedGet.mockRejectedValue(new Error('offline'))
    await expect(loadActivityBarPrefs()).resolves.toBeUndefined()
    expect(isSideVisible('projects', 'left', 'left')).toBe(true)
  })
})

describe('useActivityBarPrefs 写入', () => {
  it('setSideVisible 本地即时生效 + 整 section 幂等落盘', () => {
    setSideVisible('git', 'left', true)
    expect(isSideVisible('git', 'left', 'right')).toBe(true)
    expect(mockedSet).toHaveBeenCalledWith(
      'layout/activitybar',
      { visibility: { git: { left: true } }, groupOverrides: {} },
      'shared',
    )
  })

  it('同条目两次写：两侧状态合并不互相覆盖', () => {
    setSideVisible('git', 'left', true)
    setSideVisible('git', 'right', false)
    expect(isSideVisible('git', 'left', 'right')).toBe(true)
    expect(isSideVisible('git', 'right', 'right')).toBe(false)
  })

  it('setItemGroup 覆盖生效并落盘', () => {
    setItemGroup('terminal', 'top')
    expect(effectiveItemGroup('terminal', 'bottom')).toBe('top')
    expect(mockedSet).toHaveBeenCalledWith(
      'layout/activitybar',
      { visibility: {}, groupOverrides: { terminal: 'top' } },
      'shared',
    )
  })

  it('set 失败仅 warn 不抛，本地状态保留（下次写自动重试全量）', () => {
    mockedSet.mockRejectedValue(new Error('offline'))
    expect(() => setSideVisible('git', 'left', true)).not.toThrow()
    expect(isSideVisible('git', 'left', 'right')).toBe(true)
  })

  it('reset 清空本地状态并删除 section', async () => {
    setSideVisible('git', 'left', true)
    setItemGroup('terminal', 'top')
    await resetActivityBarPrefs()
    expect(isSideVisible('git', 'left', 'right')).toBe(false)
    expect(effectiveItemGroup('terminal', 'bottom')).toBe('bottom')
    expect(mockedDelete).toHaveBeenCalledWith('layout/activitybar', 'shared')
  })
})
