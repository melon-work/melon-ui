// 边三态与 join 裁决的纯推导（14C2 路径可视化，设计 §3.1【⑭ 补⑤⑨】）：
// 监控画布从节点终态推导边 walked/skipped/pending——where 谓词运行期值前端不可求，
// 推导为保守近似（target 已推进 = 上游通过；target skipped = 级联跳过），
// 精确裁决以 join 入边徽标（同样按此推导）呈现，权威在后端 FlowRun。
import type { EdgeWhen, FlowNodeStatus } from '@/api/flow'

export type EdgeState = 'walked' | 'skipped' | 'pending'

/** when 终态门判定（对齐后端 D4：success=completed；failure=failed/skipped/cancelled；always 恒过） */
export function whenPassed(when: EdgeWhen, src: FlowNodeStatus): boolean {
  if (when === 'always') return true
  if (when === 'failure') return src === 'failed' || src === 'skipped' || src === 'cancelled'
  return src === 'completed'
}

/**
 * 边三态：
 * - 上游未终态 → pending（含挂起中）
 * - target skipped → skipped（级联跳过/入边零通过）
 * - when 不过 → skipped
 * - target 未推进 → pending（join 未全裁决 / where 待判）
 * - 其余 → walked
 */
export function edgeStateOf(
  src: FlowNodeStatus | 'unknown',
  tgt: FlowNodeStatus,
  when: EdgeWhen = 'success',
): EdgeState {
  if (src === 'unknown' || src === 'pending' || src === 'running' || src === 'interrupted') {
    return 'pending'
  }
  if (tgt === 'skipped') return 'skipped'
  if (!whenPassed(when, src)) return 'skipped'
  return tgt === 'pending' ? 'pending' : 'walked'
}

/** join 裁决进度：入边已裁决数（上游终态即裁决）/ 总入边数 */
export function joinVerdict(
  sourceIds: string[],
  srcStatus: (nodeId: string) => FlowNodeStatus | 'unknown',
): { decided: number; total: number } {
  let decided = 0
  for (const id of sourceIds) {
    const src = srcStatus(id)
    if (src !== 'unknown' && src !== 'pending' && src !== 'running' && src !== 'interrupted') decided++
  }
  return { decided, total: sourceIds.length }
}
