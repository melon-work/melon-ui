// 编辑画布的可测纯助手（原型 #104 迭代对齐）：边标签文案、节点 chips、
// 校验问题 → 画布元素标红集合。与 FlowEditor 的视图模型共用。
import type { EdgeWhen } from '@/api/flow'

/** where 紧凑显示：&{nodes.X.output.Y} → X.Y */
export function shortWhere(w: string): string {
  return w.replace(/&\{nodes\.([\w-]+)\.output\.([\w.-]+)\}/g, '$1.$2')
}

export interface EdgeTag {
  text: string
  cls: string[]
}

/**
 * 边标签（原型 renderCanvas 边 tag 同构）：
 * - where 存在 → 紧凑谓词短语
 * - 无 where 且同源出边存在谓词 → else 徽标
 * - when ≠ success → when 文本
 * - 其余 → 空（不显示）
 */
export function edgeTag(
  when: EdgeWhen,
  where: string | undefined,
  sourceOutgoing: number,
  sourceHasWhereEdge: boolean,
): EdgeTag | null {
  if (where) return { text: shortWhere(where), cls: ['where'] }
  const isElse = sourceOutgoing > 1 && sourceHasWhereEdge
  if (isElse) return { text: 'else', cls: ['else'] }
  if (when !== 'success') return { text: when, cls: [] }
  return null
}

/** 节点 chips：起点 / join 形态 / 超时 / 产出 key（前三 + 溢出计数） */
export function nodeChips(
  incomingCount: number,
  join: string | undefined,
  timeout: unknown,
  outputKeys: string[],
): { text: string; cls: string }[] {
  const chips: { text: string; cls: string }[] = []
  if (incomingCount === 0) chips.push({ text: '起点', cls: 'start' })
  if (join && join !== 'all') {
    chips.push({ text: `∪ ${join.length > 6 ? 'expr' : join}`, cls: 'join' })
  }
  if (typeof timeout === 'number' && timeout > 0) chips.push({ text: `⏱${timeout}s`, cls: '' })
  for (const k of outputKeys.slice(0, 3)) chips.push({ text: k, cls: '' })
  if (outputKeys.length > 3) chips.push({ text: `+${outputKeys.length - 3}`, cls: '' })
  return chips
}

export interface IssueMarks {
  nodeIds: Set<string>
  edgeIds: Set<string>
  flowLevel: boolean
}

/** 校验问题 path → 画布元素标红集合（nodes.<id>… → 节点；dependsOn[<上游>] → 边） */
export function issueMarks(paths: string[]): IssueMarks {
  const marks: IssueMarks = { nodeIds: new Set(), edgeIds: new Set(), flowLevel: false }
  for (const p of paths) {
    const m = p.match(/^nodes\.([\w-]+)(?:\.dependsOn\[([\w-]+)\])?/)
    if (m) {
      if (m[2]) marks.edgeIds.add(`${m[2]}=>${m[1]}`)
      else marks.nodeIds.add(m[1])
    } else {
      marks.flowLevel = true
    }
  }
  return marks
}
