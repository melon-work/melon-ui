import { describe, it, expect } from 'vitest'
import { partitionIconBarOverflow } from '../iconBarOverflow'

describe('partitionIconBarOverflow', () => {
  it('容量充足：全展示，无 ⋯ 按钮', () => {
    expect(partitionIconBarOverflow(7, 4, 11)).toEqual({
      topVisible: 7,
      bottomVisible: 4,
      topOverflow: false,
      bottomOverflow: false,
      single: false,
    })
    expect(partitionIconBarOverflow(7, 4, Number.POSITIVE_INFINITY).topOverflow).toBe(false)
  })

  it('常规溢出：下组保全，上组让位并出 ⋯', () => {
    // 容量 8：下组 4 全可见，上组可见 8-4-1=3，收起 4
    expect(partitionIconBarOverflow(7, 4, 8)).toEqual({
      topVisible: 3,
      bottomVisible: 4,
      topOverflow: true,
      bottomOverflow: false,
      single: false,
    })
  })

  it('上组可见数可为 0（只剩 ⋯）', () => {
    // 容量 5 = 下组 4 + 上组 ⋯，上组 7 项全部收起
    expect(partitionIconBarOverflow(7, 4, 5)).toMatchObject({ topVisible: 0, bottomVisible: 4, topOverflow: true })
  })

  it('下组自身溢出：两组各出 ⋯，上组可见 0', () => {
    // 容量 5：下组 6 > 4 → 可见 5-1-1=3；上组可见 0 但保留 ⋯
    expect(partitionIconBarOverflow(2, 6, 5)).toEqual({
      topVisible: 0,
      bottomVisible: 3,
      topOverflow: true,
      bottomOverflow: true,
      single: false,
    })
  })

  it('下组溢出且上组为空：只为上组省槽', () => {
    expect(partitionIconBarOverflow(0, 6, 3)).toEqual({
      topVisible: 0,
      bottomVisible: 2,
      topOverflow: false,
      bottomOverflow: true,
      single: false,
    })
  })

  it('容量 1：单 ⋯ 兜底收起全部', () => {
    expect(partitionIconBarOverflow(7, 4, 1)).toEqual({
      topVisible: 0,
      bottomVisible: 0,
      topOverflow: true,
      bottomOverflow: false,
      single: true,
    })
  })

  it('容量 2 极端：两组各剩一个 ⋯', () => {
    expect(partitionIconBarOverflow(1, 5, 2)).toEqual({
      topVisible: 0,
      bottomVisible: 0,
      topOverflow: true,
      bottomOverflow: true,
      single: false,
    })
  })
})
