// ── 上下文投影存档的前端纯函数（方案 C' 内部计划 §3）──
// 序列化规则（五轮定案）：严格接口格式——`#N role` 结构行 + 块内容原文；
// 不含 token/段名等元数据（对比只按接口格式对齐，标注不混入 diff 正文）。

export interface ProjectionMessage {
  role: string
  content: Array<{
    type: string
    text?: string
    thinking?: string
    name?: string
    input?: unknown
    content?: string
    toolUseId?: string
    tool_use_id?: string
    isError?: boolean
  }>
}

export interface Projection {
  buildId: string
  turnId: string
  system: string
  messages: ProjectionMessage[]
}

/** 块内容文本（text/thinking 原文；toolUse=参数 JSON；toolResult=结果原文） */
export function blockText(b: ProjectionMessage['content'][number]): string {
  switch (b.type) {
    case 'text': return b.text ?? ''
    case 'thinking': return b.thinking ?? ''
    case 'toolUse': return JSON.stringify(b.input ?? {}, null, 2)
    case 'toolResult': return b.content ?? ''
    case 'image': return '（图片）'
    default: return JSON.stringify(b)
  }
}

/** 块标签（结构树二级用）：块类型 + 工具名/摘要 */
export function blockLabel(b: ProjectionMessage['content'][number]): string {
  switch (b.type) {
    case 'toolUse': return `toolUse · ${b.name ?? ''}`
    case 'toolResult': return `toolResult · ${firstLine(b.content ?? '')}`
    default: return b.type
  }
}

export function firstLine(s: string, n = 48): string {
  const flat = s.split('\n')[0] ?? ''
  return flat.length > n ? flat.slice(0, n) + '…' : flat
}

/**
 * 规范序列化（对比视图两侧文本）：`#system` + system 全文，随后逐条
 * `#N role` + 各块内容原文。role 行是接口结构事实（非元数据）。
 */
export function serializeProjection(p: Pick<Projection, 'system' | 'messages'>): string {
  const out: string[] = ['#system', p.system]
  p.messages.forEach((m, i) => {
    out.push(`#${i} ${m.role}`)
    for (const b of m.content) {
      const text = blockText(b)
      if (text !== '') out.push(text)
    }
  })
  return out.join('\n')
}
