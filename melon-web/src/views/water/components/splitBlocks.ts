// ── 冻结块切分：闭合块进冻结区（memo 渲染），活跃尾部轻渲染 ──
// 块边界 = 空行；代码围栏（```）未闭合时其内容整体属活跃区（防上下文重析抖动）

export interface SplitResult {
  frozen: string[]
  active: string
}

export function splitBlocks(text: string, streaming: boolean): SplitResult {
  if (!text) return { frozen: [], active: '' }
  const lines = text.split('\n')
  const blocks: string[] = []
  let cur: string[] = []
  let inFence = false

  const flush = () => {
    const b = cur.join('\n').trimEnd()
    if (b.trim()) blocks.push(b)
    cur = []
  }

  for (const line of lines) {
    const isFence = line.trimStart().startsWith('```')
    if (isFence) inFence = !inFence
    if (!inFence && !isFence && line.trim() === '') {
      flush() // 空行且不在围栏内 → 块边界
      continue
    }
    cur.push(line)
    if (isFence && !inFence) flush() // 围栏刚闭合 → 整块冻结
  }
  flush()

  if (!streaming) return { frozen: blocks, active: '' }
  if (blocks.length === 0) return { frozen: [], active: '' }
  // 流式中：最后一块视情况——围栏未闭合（inFence）或尾部无空行收尾，最后一块即活跃区
  const active = blocks[blocks.length - 1]
  return { frozen: blocks.slice(0, -1), active }
}
