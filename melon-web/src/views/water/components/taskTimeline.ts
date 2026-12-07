// ── 任务时间线派生（TaskTimeline.vue 弹层 + 单测共用纯函数）──
// 数据零额外请求：每次 todo_write 都是持久化 toolCall 时间线事件（args.items 全量），
// 按 turn 分组取末次写入即该 turn 清单终态（全量覆写语义）——刷新不丢，与 TodoBar
// 实时镜像（onSessionEvent kind=todos）同一事实源的两个视图：输入框上方=最新 turn
// 的「现在」，弹层=全部历史的「档案」。跨 turn 续写同一份清单（末态相同）合并为
// 一组——不再出现两份一模一样的清单各立一组。
import type { TodoItem, WaterItem } from '../../../api/water'

export interface TaskSnapshot {
  /** 分组键：该 turn 的 turnId（无 turnId 的落 '' 组；合并组随末次写入） */
  turnId: string
  /** 末次 todo_write 工具卡投影（跳转锚 itemId / createdAt 展示） */
  itemId: string
  ts: number
  items: TodoItem[]
}

/** 清单指纹：(content, status, priority) 有序序列——跨 turn 续写同一份清单的判等 */
function fingerprintOf(items: TodoItem[]): string {
  return items.map((i) => `${i.status}\u0000${i.priority}\u0000${i.content}`).join('\u0001')
}

/** 时间线投影 → 任务快照（倒序：新→旧；相邻同内容组合并）。 */
export function taskSnapshotsOf(items: WaterItem[]): TaskSnapshot[] {
  const byTurn = new Map<string, TaskSnapshot>()
  for (const it of items) {
    if (it.type !== 'toolCall') continue
    const c = it.content ?? {}
    if (c.tool !== 'todo_write') continue
    const list = Array.isArray(c.args?.items) ? c.args.items : []
    if (!list.length) continue // 清空写入（空数组）不立组
    // 同 turn 多次写入（步骤推进）：末次覆盖=终态；事件序即 items 序（useWater 保序）
    byTurn.set(it.turnId ?? '', {
      turnId: it.turnId ?? '',
      itemId: it.itemId,
      ts: it.createdAt,
      items: list as TodoItem[],
    })
  }
  // 时序升序后相邻去重：turn 末态相同的连续组=同份清单存续（模型跨 turn 重写同
  // 内容清单不另立组）；锚（turnId/itemId/ts）随末次写入——跳转定位最近的写入卡
  const merged: TaskSnapshot[] = []
  for (const s of [...byTurn.values()].sort((a, b) => a.ts - b.ts)) {
    const prev = merged[merged.length - 1]
    if (prev && fingerprintOf(prev.items) === fingerprintOf(s.items)) {
      prev.turnId = s.turnId
      prev.itemId = s.itemId
      prev.ts = s.ts
      continue
    }
    merged.push(s)
  }
  return merged.reverse()
}
