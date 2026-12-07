export interface DiffRow {
  type: 'ctx' | 'add' | 'del' | 'fold'
  text: string
  lnOld?: number
  lnNew?: number
}

/** 行级 LCS diff。n*m ≤ 160k 走 DP；超限退化为「全删 + 全增」（工具参数规模内不会触发）。 */
export function computeDiffLines(before: string, after: string): DiffRow[] {
  const a = before === '' ? [] : before.split('\n')
  const b = after === '' ? [] : after.split('\n')
  const n = a.length, m = b.length
  const raw: DiffRow[] = []
  if (n * m <= 160_000) {
    const w = m + 1
    const dp = new Uint32Array((n + 1) * w)
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        dp[i * w + j] = a[i] === b[j]
          ? dp[(i + 1) * w + j + 1] + 1
          : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1])
    let i = 0, j = 0
    while (i < n && j < m) {
      if (a[i] === b[j]) { raw.push({ type: 'ctx', text: a[i], lnOld: i + 1, lnNew: j + 1 }); i++; j++ }
      else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) { raw.push({ type: 'del', text: a[i], lnOld: i + 1 }); i++ }
      else { raw.push({ type: 'add', text: b[j], lnNew: j + 1 }); j++ }
    }
    while (i < n) { raw.push({ type: 'del', text: a[i], lnOld: i + 1 }); i++ }
    while (j < m) { raw.push({ type: 'add', text: b[j], lnNew: j + 1 }); j++ }
  } else {
    a.forEach((t, i) => raw.push({ type: 'del', text: t, lnOld: i + 1 }))
    b.forEach((t, j) => raw.push({ type: 'add', text: t, lnNew: j + 1 }))
  }
  // 折叠 >7 行连续 ctx：头 2 + fold + 尾 2
  const out: DiffRow[] = []
  let p = 0
  while (p < raw.length) {
    if (raw[p].type !== 'ctx') { out.push(raw[p]); p++; continue }
    let q = p
    while (q < raw.length && raw[q].type === 'ctx') q++
    const run = q - p
    if (run > 7) {
      out.push(...raw.slice(p, p + 2))
      out.push({ type: 'fold', text: `… ${run - 4} 行未变更 …` })
      out.push(...raw.slice(q - 2, q))
    } else out.push(...raw.slice(p, q))
    p = q
  }
  return out
}

export function diffStat(rows: DiffRow[]): { add: number; del: number } {
  let add = 0, del = 0
  for (const r of rows) { if (r.type === 'add') add++; else if (r.type === 'del') del++ }
  return { add, del }
}
