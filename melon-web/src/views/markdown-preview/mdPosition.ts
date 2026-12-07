// Markdown 预览的位置映射（纯函数，不依赖 Vue / DOM）。
//
// 预览 ⇄ 编辑切换时保持浏览位置：把一侧的坐标（源码行号 / 预览滚动偏移）经锚点
// 映射到另一侧。锚点一一对应，例如「各块起始行」↔「各块在预览里的像素偏移」。

/**
 * 分段线性映射。srcAnchors 升序、与 dstAnchors 等长（一一对应的锚点，如「块起始行」↔「块像素偏移」）。
 * value 落在 [srcAnchors[i], srcAnchors[i+1]) → dst[i] + frac * (dst[i+1] - dst[i])；
 * value 不超过首锚点返回 dst[0]，不小于末锚点返回 dst[last]。
 */
export function mapThroughAnchors(srcAnchors: number[], dstAnchors: number[], value: number): number {
  // 两侧长度不等时按较短的一侧取，保证 dst[i] 不会取到 undefined
  const n = Math.min(srcAnchors.length, dstAnchors.length)
  // NaN 与任何数比较都是 false，会让下面所有判断走偏，先统一回落到首锚点
  if (Number.isNaN(value)) return n > 0 ? dstAnchors[0] : 0
  // 没有可用锚点：无映射关系可言，原样返回
  if (n === 0) return value
  // 只有一个锚点，或 value 落在首锚点之前：钳到首锚点
  if (n === 1 || value <= srcAnchors[0]) return dstAnchors[0]

  // 二分找最后一个 <= value 的锚点，即 value 所在段 [src[i], src[i+1]) 的左端点
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (srcAnchors[mid] <= value) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }
  // value 不小于末锚点：钳到末锚点
  if (lo === n - 1) return dstAnchors[lo]

  const span = srcAnchors[lo + 1] - srcAnchors[lo]
  // 相邻锚点重合（span 为 0）时不插值，直接取左端点，避免除零
  const frac = span > 0 ? (value - srcAnchors[lo]) / span : 0
  return dstAnchors[lo] + frac * (dstAnchors[lo + 1] - dstAnchors[lo])
}
