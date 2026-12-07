// ── Water 会话搜索纯逻辑 + CSS Custom Highlight API 无损正文高亮 ──

export interface SnippetPart {
  text: string
  hit: boolean
}

const HIGHLIGHT_ALL = 'water-search'
const HIGHLIGHT_ACTIVE = 'water-search-active'
const MAX_HIGHLIGHT_RANGES = 2000

const KIND_LABELS: Record<string, string> = {
  user: '提问',
  text: '回复',
  thinking: '思考',
  toolCall: '工具',
  error: '错误',
  compaction: '压缩',
  notice: '提示',
}

export function searchKindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? kind
}

/** 将摘要文本按关键词大小写不敏感拆分为普通/高亮片段（纯文本渲染，无 v-html） */
export function splitHighlightParts(text: string, query: string): SnippetPart[] {
  const needle = query.trim()
  if (!text || !needle) return text ? [{ text, hit: false }] : []
  const lower = text.toLowerCase()
  const needleLower = needle.toLowerCase()
  const out: SnippetPart[] = []
  let cursor = 0
  let pos = lower.indexOf(needleLower, cursor)
  while (pos >= 0) {
    if (pos > cursor) out.push({ text: text.slice(cursor, pos), hit: false })
    out.push({ text: text.slice(pos, pos + needle.length), hit: true })
    cursor = pos + needle.length
    pos = lower.indexOf(needleLower, cursor)
  }
  if (cursor < text.length) out.push({ text: text.slice(cursor), hit: false })
  return out
}

function getCssHighlights(): Map<string, unknown> | null {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return null
  if (typeof (globalThis as any).Highlight !== 'function') return null
  return (CSS as any).highlights as Map<string, unknown>
}

export function clearTimelineHighlights(): void {
  const registry = getCssHighlights()
  if (!registry) return
  registry.delete(HIGHLIGHT_ALL)
  registry.delete(HIGHLIGHT_ACTIVE)
}

/**
 * 利用浏览器原生 CSS Custom Highlight API 在已渲染时间线内无损高亮关键词：
 * 不改写任何 DOM 节点，零破坏 FrozenMarkdown 冻结块缓存与文本选中复制；
 * 不支持该 API 的环境（如 jsdom）静默降级，由容器 `.search-hit-active` 承接高亮。
 */
export function applyTimelineHighlights(
  root: HTMLElement | null,
  query: string,
  activeItemId: string | null,
): void {
  const registry = getCssHighlights()
  if (!registry) return
  const needle = query.trim().toLowerCase()
  if (!root || !needle) {
    clearTimelineHighlights()
    return
  }

  const allRanges: Range[] = []
  const activeRanges: Range[] = []
  const activeHost = activeItemId
    ? root.querySelector(`[data-item-id="${activeItemId}"]`)
    : null

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  while (node && allRanges.length + activeRanges.length < MAX_HIGHLIGHT_RANGES) {
    const val = node.nodeValue
    if (val && val.length >= needle.length) {
      const parent = node.parentElement
      if (parent && parent.tagName !== 'SCRIPT' && parent.tagName !== 'STYLE') {
        const lower = val.toLowerCase()
        const inActive = !!(activeHost && activeHost.contains(node))
        let pos = lower.indexOf(needle)
        while (pos >= 0 && allRanges.length + activeRanges.length < MAX_HIGHLIGHT_RANGES) {
          const range = document.createRange()
          range.setStart(node, pos)
          range.setEnd(node, pos + needle.length)
          if (inActive) activeRanges.push(range)
          else allRanges.push(range)
          pos = lower.indexOf(needle, pos + needle.length)
        }
      }
    }
    node = walker.nextNode()
  }

  const HighlightCtor = (globalThis as any).Highlight
  if (allRanges.length > 0) registry.set(HIGHLIGHT_ALL, new HighlightCtor(...allRanges))
  else registry.delete(HIGHLIGHT_ALL)

  if (activeRanges.length > 0) registry.set(HIGHLIGHT_ACTIVE, new HighlightCtor(...activeRanges))
  else registry.delete(HIGHLIGHT_ACTIVE)
}
