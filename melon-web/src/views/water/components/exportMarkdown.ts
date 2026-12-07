import type { WaterItem } from '@/api/water'

export function itemsToMarkdown(items: WaterItem[], title: string): string {
  const out: string[] = [`# ${title}`, '']
  const text = (it: WaterItem) => it.content?.text ?? String(it.content ?? '')
  for (const it of items) {
    switch (it.type) {
      case 'user': out.push('## 你', '', text(it), ''); break
      case 'text': out.push(text(it), ''); break
      case 'thinking': out.push('> 💭 ' + text(it).replace(/\n/g, '\n> '), ''); break
      case 'toolCall': {
        const c = it.content ?? {}
        out.push(`🔧 **${c.tool ?? 'tool'}**（${it.status}）`, '', '```json', JSON.stringify(c.args ?? {}, null, 2), '```', '')
        break
      }
      case 'checkpoint': out.push(`---`, `⚑ checkpoint ${it.content?.checkpointId ?? ''}`, ''); break
      case 'usage': out.push(`<sub>↑ ${it.content?.inputTokens ?? '—'} ↓ ${it.content?.outputTokens ?? '—'} tok · ${it.content?.stopReason ?? ''}</sub>`, ''); break
      case 'compaction': out.push(`> 📦 上下文已压缩${it.content?.summary ? '：' + it.content.summary : ''}`, ''); break
      case 'error': out.push(`> ✗ ${it.content?.message ?? '错误'}`, ''); break
    }
  }
  return out.join('\n')
}
