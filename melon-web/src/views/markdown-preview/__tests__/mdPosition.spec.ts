// mdPosition 单测——分段线性映射 mapThroughAnchors（预览 ⇄ 编辑切换时保持浏览位置用）。
//
// 典型用法：srcAnchors = 各块起始行，dstAnchors = 各块在预览里的像素偏移（反之亦然）。
// 重点覆盖：锚点精确命中、段内插值、首尾钳制，以及空锚点 / 长度不等 / NaN 等退化输入不抛错。

import { describe, it, expect } from 'vitest'
import { mapThroughAnchors } from '../mdPosition'

// 刻意用不等距的锚点，插值系数算错（比如误用整体线性）会立刻暴露
const src = [1, 10, 20, 30]
const dst = [100, 190, 390, 590]

describe('mapThroughAnchors', () => {
  it('精确命中锚点', () => {
    expect(mapThroughAnchors(src, dst, 1)).toBe(100)
    expect(mapThroughAnchors(src, dst, 10)).toBe(190)
    expect(mapThroughAnchors(src, dst, 20)).toBe(390)
    expect(mapThroughAnchors(src, dst, 30)).toBe(590)
  })

  it('段内插值：按所在段的两端锚点线性映射', () => {
    // [1, 10) → [100, 190)：5.5 在 50% 处 → 145
    expect(mapThroughAnchors(src, dst, 5.5)).toBeCloseTo(145)
    // [10, 20) → [190, 390)：14 在 40% 处 → 190 + 0.4 × 200 = 270
    expect(mapThroughAnchors(src, dst, 14)).toBeCloseTo(270)
    // [20, 30) → [390, 590)：25 在 50% 处 → 490
    expect(mapThroughAnchors(src, dst, 25)).toBeCloseTo(490)
  })

  it('首尾钳制：不超过首锚点取 dst[0]，不小于末锚点取 dst[last]', () => {
    expect(mapThroughAnchors(src, dst, 0)).toBe(100)
    expect(mapThroughAnchors(src, dst, -99)).toBe(100)
    expect(mapThroughAnchors(src, dst, 31)).toBe(590)
    expect(mapThroughAnchors(src, dst, 1e9)).toBe(590)
    expect(mapThroughAnchors(src, dst, -Infinity)).toBe(100)
    expect(mapThroughAnchors(src, dst, Infinity)).toBe(590)
  })

  it('空锚点：没有映射关系，原样返回', () => {
    expect(mapThroughAnchors([], [], 42)).toBe(42)
    expect(mapThroughAnchors([], dst, 42)).toBe(42)
    expect(mapThroughAnchors(src, [], 42)).toBe(42)
  })

  it('只有一个锚点：一律返回 dst[0]', () => {
    expect(mapThroughAnchors([7], [300], 0)).toBe(300)
    expect(mapThroughAnchors([7], [300], 7)).toBe(300)
    expect(mapThroughAnchors([7], [300], 999)).toBe(300)
    // 另一侧再长也只有第一个锚点能配上
    expect(mapThroughAnchors([7], dst, 50)).toBe(100)
    expect(mapThroughAnchors(src, [300], 50)).toBe(300)
  })

  it('两侧长度不等：按较短的一侧取，不抛错', () => {
    // dst 更短：只有前两个锚点可用，10 之后都钳到 dst[1]
    expect(mapThroughAnchors(src, [100, 190], 5.5)).toBeCloseTo(145)
    expect(mapThroughAnchors(src, [100, 190], 10)).toBe(190)
    expect(mapThroughAnchors(src, [100, 190], 25)).toBe(190)
    // src 更短：同理
    expect(mapThroughAnchors([1, 10], dst, 5.5)).toBeCloseTo(145)
    expect(mapThroughAnchors([1, 10], dst, 20)).toBe(190)
    expect(mapThroughAnchors([1, 10, 20], dst, 25)).toBe(390)
  })

  it('value 为 NaN：回落到首锚点，锚点为空时为 0', () => {
    expect(mapThroughAnchors(src, dst, NaN)).toBe(100)
    expect(mapThroughAnchors([], [], NaN)).toBe(0)
    expect(mapThroughAnchors([], dst, NaN)).toBe(0)
    expect(mapThroughAnchors(src, [], NaN)).toBe(0)
  })

  it('相邻 srcAnchors 相等：不除零、不出 NaN，返回该锚点的 dst', () => {
    // 重合锚点的 dst 故意取不同值，确认取的是锚点自身的 dst 而不是插值结果
    const dupSrc = [1, 3, 3, 5]
    const dupDst = [10, 20, 25, 30]
    const mapped = mapThroughAnchors(dupSrc, dupDst, 3)
    expect(Number.isNaN(mapped)).toBe(false)
    expect(mapped).toBe(25)
    expect(mapThroughAnchors(dupSrc, dupDst, 4)).toBeCloseTo(27.5)
    // 重合锚点出现在开头同理
    expect(mapThroughAnchors([0, 1, 1, 2], [4, 8, 9, 13], 1)).toBe(9)
  })

  it('零高度的渲染块（相邻 dst 相等）：映射结果恒为同值', () => {
    expect(mapThroughAnchors([1, 3, 3, 5], [10, 20, 20, 30], 3)).toBe(20)
    expect(mapThroughAnchors([1, 3], [50, 50], 2)).toBe(50)
  })

  it('实际用途：源码行 ↔ 预览像素偏移 双向映射', () => {
    const lines = [1, 5, 9]
    const tops = [0, 120, 260]
    // 行 7 在 [5, 9) 的正中 → 120 + 0.5 × 140 = 190
    expect(mapThroughAnchors(lines, tops, 7)).toBeCloseTo(190)
    // 像素 130 在 [120, 260) 的 10/140 处 → 行 5 + 10/140 × 4
    expect(mapThroughAnchors(tops, lines, 130)).toBeCloseTo(5 + (10 / 140) * 4)
    // 编辑器滚到文首之前 / 文末之后：钳到首尾块
    expect(mapThroughAnchors(lines, tops, 1)).toBe(0)
    expect(mapThroughAnchors(lines, tops, 9)).toBe(260)
  })
})
