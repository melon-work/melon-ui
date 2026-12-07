// 行级 LCS 对齐 diff 工具（AI diff split 视图用）
//
// 设计依据：未公开的设计文档 §4.2
// 不引入第三方依赖，自实现 LCS（最长公共子序列）行级对齐。
// 返回左右两栏：same 两边同显；removed 左栏红行 + 右栏占位空行；added 右栏绿行 + 左栏占位空行。
// 占位空行用 type:'same' + text:'' （无背景，仅占位保对齐高度）。

export type DiffLineType = 'same' | 'removed' | 'added'

export interface DiffLine {
  type: DiffLineType
  text: string
}

/**
 * 行级 LCS 对齐：返回 { left, right } 两栏 DiffLine 数组。
 * - same：两边均显示该行
 * - removed：左栏显示红行，右栏显示空占位（type 'same'，text ''）
 * - added：右栏显示绿行，左栏显示空占位（type 'same'，text ''）
 */
export function diffLines(original: string, modified: string): { left: DiffLine[]; right: DiffLine[] } {
  const a = (original || '').split('\n')
  const b = (modified || '').split('\n')
  const m = a.length
  const n = b.length

  // dp[i][j] = a[i..] 与 b[j..] 的 LCS 长度（自底向上填表）
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }

  const left: DiffLine[] = []
  const right: DiffLine[] = []
  let i = 0
  let j = 0

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      left.push({ type: 'same', text: a[i] })
      right.push({ type: 'same', text: b[j] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      // a[i] 在 b 中无对应 -> removed
      left.push({ type: 'removed', text: a[i] })
      right.push({ type: 'same', text: '' })
      i++
    } else {
      // b[j] 在 a 中无对应 -> added
      left.push({ type: 'same', text: '' })
      right.push({ type: 'added', text: b[j] })
      j++
    }
  }
  while (i < m) {
    left.push({ type: 'removed', text: a[i] })
    right.push({ type: 'same', text: '' })
    i++
  }
  while (j < n) {
    left.push({ type: 'same', text: '' })
    right.push({ type: 'added', text: b[j] })
    j++
  }

  return { left, right }
}
