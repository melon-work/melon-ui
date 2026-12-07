import type { WaterSubagentQuestion } from '../../../api/water'

// ── 子代理待确认问题（needs_input；内部计划 §5.2 / §5.3「结构化 question 仅随行展示」）──
// 纯文本渲染，TodoBar 看板行与 ToolCard 派发卡共用。2a 阶段为文本降级闭环：主代理以自然
// 语言向用户转述，决定经 task_resume 送回——前端只展示，不提供交互式作答控件。

/** 单行摘要（行内展示）：标题 +（选项标签，/ 分隔）；无问题结构时为空 */
export function questionLine(q: WaterSubagentQuestion | undefined): string {
  if (!q) return ''
  const opts = q.options?.map((o) => o.label).filter(Boolean) ?? []
  return opts.length ? `${q.title}（${opts.join(' / ')}）` : q.title
}

/** 多行全文（卡片展开体 / 悬浮 title）：种类 + 标题 + 背景 + 选项清单（推荐标注）+
 *  多选 / 自由补充标注 */
export function questionText(q: WaterSubagentQuestion | undefined): string {
  if (!q) return ''
  const kind = q.kind === 'confirm' ? '确认' : q.kind === 'choice' ? (q.multiSelect ? '多选' : '单选') : '自由输入'
  const lines = [`问题（${kind}）：${q.title}`]
  if (q.context) lines.push(`背景：${q.context}`)
  if (q.options?.length) {
    lines.push('选项：')
    for (const o of q.options) {
      lines.push(`  - ${o.id}：${o.label}${o.description ? `（${o.description}）` : ''}${o.id === q.recommendedOptionId ? ' ← 子代理推荐' : ''}`)
    }
  }
  if (q.allowFreeText && q.kind !== 'input') lines.push('允许在选项之外自由补充')
  return lines.join('\n')
}
