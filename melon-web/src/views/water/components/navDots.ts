/** scroll-spy：视口 30% 线上方最后一个用户消息点的下标 */
export function currentDotIndex(tops: number[], scrollTop: number, clientHeight: number): number {
  const y = scrollTop + clientHeight * 0.3
  let cur = 0
  for (let i = 0; i < tops.length; i++) if (tops[i] <= y) cur = i
  return cur
}

/**
 * 全量提问列表的 scroll-spy：支持早期未加载条目为 null（不在 DOM 中）。
 * 返回视口 30% 线上方最后一个已渲染条目的原始下标；若均在视口下方则返回首个已渲染下标。
 */
export function currentPromptIndex(
  tops: Array<number | null>,
  scrollTop: number,
  clientHeight: number,
): number {
  const y = scrollTop + clientHeight * 0.3
  let firstLoaded = -1
  let cur = -1
  for (let i = 0; i < tops.length; i++) {
    const t = tops[i]
    if (t == null) continue
    if (firstLoaded < 0) firstLoaded = i
    if (t <= y) cur = i
  }
  if (cur >= 0) return cur
  return firstLoaded >= 0 ? firstLoaded : 0
}

