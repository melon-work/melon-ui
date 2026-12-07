// Markdown 预览的分块渲染与标题大纲（纯函数，不依赖 Vue / DOM）。
//
// 预览 ⇄ 编辑切换时要保持浏览位置，需要「源码行号 ↔ 渲染块」双向映射。这里对源码只做
// 一次词法分析，同时产出两样东西：
// - html：每个顶层块包一层 <div class="md-block" data-line="N">（N 为块起始行，1 基）；
// - headings：标题大纲（id / level / 纯文本 / 起始行），与 html 同源。
// 去掉分块包装与注入的标题 id 后，html 与 marked.parse(src, { async: false }) 逐字相等。
// 不做 HTML 消毒：调用方对整篇 html 统一过 DOMPurify。

import { marked } from 'marked'
import type { MarkedOptions, Token, Tokens } from 'marked'

export interface MdHeading {
  /** 锚点 id（文档内唯一；与渲染出的 <hN id> 一致） */
  id: string
  level: 1 | 2 | 3 | 4 | 5 | 6
  /** 去掉行内标记后的纯文本 */
  text: string
  /** 标题在源码中的起始行（1 基） */
  line: number
}

export interface MdRenderResult {
  /** 整篇 HTML：每个顶层块包在 <div class="md-block" data-line="N">…</div>\n 里（N=块起始行，1 基） */
  html: string
  headings: MdHeading[]
}

/** 与既有实现逐字保持一致（老 outline 的 id 算法，不要改语义） */
export function headingId(text: string): string {
  return 'heading-' + text
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\w一-龥-]/g, '')
}

/** 一次词法分析同时产出「分块 HTML」与「标题大纲」 */
export function renderMarkdown(src: string): MdRenderResult {
  if (!src) return { html: '', headings: [] }
  try {
    return renderBlocks(src)
  } catch {
    // lexer / parser 抛异常不能连累调用方的 computed：退化为转义后的原文
    return { html: `<pre class="md-block" data-line="1">${escapeHtml(src)}</pre>\n`, headings: [] }
  }
}

/** 与 marked.parse(src, { async: false }) 等价的解析选项 */
function parseOptions(): MarkedOptions {
  // marked.parse 内部就是 { ...defaults, ...调用方选项 } 这同一个对象先后交给 lexer 与 parser。
  // 必须浅拷贝而不能直接传 marked.defaults：_Lexer / _Parser 构造时会往 options 上挂
  // tokenizer / renderer，传本体会改写全局默认值。
  return { ...marked.defaults, async: false }
}

function renderBlocks(src: string): MdRenderResult {
  const options = parseOptions()
  const tokens = marked.lexer(src, options)
  const locate = createLineLocator(src)
  const usedIds = new Set<string>()
  const headings: MdHeading[] = []
  const parts: string[] = []

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    // space token 不渲染
    if (token.type === 'space') continue

    // 连续 text token 会被 Parser.parse 在顶层用 \n 并成一个段落，归为同一块以保持整篇等价
    // （中间隔着 space token 的不算连续，整篇解析时它们是两个段落）
    const group: Token[] = [token]
    if (token.type === 'text') {
      while (tokens[i + 1]?.type === 'text') {
        i++
        group.push(tokens[i])
      }
    }

    const line = locate(token.raw)
    // 组内其余 text token 也定位一遍，让游标推进到块尾
    for (let j = 1; j < group.length; j++) {
      locate(group[j].raw)
    }

    let blockHtml = marked.parser(group, options)
    if (token.type === 'heading') {
      // Token 联合里的 Generic（扩展 token）type 是 string，也满足上面的判断，这里收窄回 Heading
      const heading = token as Tokens.Heading
      // setext 标题的 text 会带首尾空白（ATX 的已 trim），统一去掉
      const text = inlinePlainText(heading.tokens).trim()
      // 空标题（单独一个 #、只含行内 HTML）不进大纲也不加锚点：目录里一个空条目没有意义，
      // 与旧的行正则 outline 行为一致
      if (text) {
        const id = uniqueHeadingId(headingId(text), usedIds)
        blockHtml = withHeadingId(blockHtml, id)
        headings.push({ id, level: heading.depth as MdHeading['level'], text, line })
      }
    }
    parts.push(`<div class="md-block" data-line="${line}">${blockHtml}</div>\n`)
  }

  return { html: parts.join(''), headings }
}

/**
 * 行号定位器：按 token.raw 在归一化文本里找出块起始行（1 基）。
 * 游标只向前走，整体 O(n)。
 */
function createLineLocator(src: string): (raw: string) => number {
  // 与 marked.lexer 的预处理保持一致（CRLF/CR → LF、行首 Tab → 4 空格）：token.raw 是在
  // 处理后的文本上截取的，只有用同样的文本才能逐字命中。两种处理都不改变行数。
  // 先用 indexOf 探测再替换：文档不含 CR / Tab 时省掉两次正则全文扫描。
  let text = src
  if (text.indexOf('\r') !== -1) text = text.replace(/\r\n|\r/g, '\n')
  if (text.indexOf('\t') !== -1) {
    text = text.replace(/^( *)(\t+)/gm, (_, leading: string, tabs: string) => leading + '    '.repeat(tabs.length))
  }
  // lineStarts[i] 为第 i+1 行行首的下标
  const lineStarts: number[] = [0]
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) {
    lineStarts.push(i + 1)
  }
  // 全局匹配：置 lastIndex 后 exec 即「从游标起找第一个非空白字符」
  const nonSpace = /\S/g
  let cursor = 0

  // 二分：行首下标 <= pos 的最后一行
  function lineAt(pos: number): number {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (lineStarts[mid] <= pos) {
        lo = mid
      } else {
        hi = mid - 1
      }
    }
    return lo + 1
  }

  return (raw: string) => {
    // 首选：整段 raw 在游标之后首次出现的位置
    const idx = text.indexOf(raw, cursor)
    if (idx !== -1) {
      cursor = idx + raw.length
      return lineAt(idx)
    }
    // 回退 1：raw 不是逐字子串（marked 会裁剪 / 合并块内空白）→ 用首行定位起始行
    const body = raw.trimEnd()
    const firstNl = body.indexOf('\n')
    const firstLine = (firstNl === -1 ? body : body.slice(0, firstNl)).trimEnd()
    const firstIdx = firstLine ? text.indexOf(firstLine, cursor) : -1
    if (firstIdx !== -1) {
      cursor = firstIdx + firstLine.length
      // 多行块再用末行把游标推到块尾，免得下一块在本块内部提前命中
      // （末行只会在本块真实末行或更早处命中，不会越过块尾）
      const lastNl = body.lastIndexOf('\n')
      if (lastNl !== -1) {
        const lastLine = body.slice(lastNl + 1)
        const endIdx = text.indexOf(lastLine, cursor)
        if (endIdx !== -1) cursor = endIdx + lastLine.length
      }
      return lineAt(firstIdx)
    }
    // 回退 2：游标起第一个非空白字符所在行
    nonSpace.lastIndex = cursor
    const match = nonSpace.exec(text)
    return lineAt(match ? match.index : text.length)
  }
}

/**
 * 标题 id 去重：首个保留原 id，之后重复的依次追加 -2、-3…
 * （连 id 恰好撞上的情况也一并处理，如正文里同时有 "A" 与 "A-2"），保证文档内唯一。
 */
function uniqueHeadingId(base: string, usedIds: Set<string>): string {
  let id = base
  for (let n = 2; usedIds.has(id); n++) {
    id = `${base}-${n}`
  }
  usedIds.add(id)
  return id
}

/**
 * 把 id 写进块的 <hN> 开标签：已有的 id 属性替换掉，其余属性保留，id 统一放在属性末尾。
 * 只处理块内第一个 <hN>，即标题自身（行内原始 HTML 里的标签只会排在它后面）。
 */
function withHeadingId(blockHtml: string, id: string): string {
  return blockHtml.replace(/<h([1-6])(\s[^>]*)?>/, (_, level: string, attrs?: string) => {
    const rest = (attrs ?? '').replace(/\s+id=(?:"[^"]*"|'[^']*'|[^\s>]+)/, '')
    return `<h${level}${rest} id="${id}">`
  })
}

/**
 * 行内 token → 纯文本。与 marked 的 TextRenderer 等价，另有两处修正：
 * - 行内原始 HTML 标签（<b>、<!-- 注释 --> 等）不算文本，剔除；
 * - marked 在词法阶段已把 & < > " ' 转义成实体，这里解码回真实字符，
 *   使大纲文案与 id 和旧实现（直接取源码文本）一致。
 */
function inlinePlainText(tokens: Token[]): string {
  let out = ''
  for (const token of tokens) {
    switch (token.type) {
      // 叶子节点
      case 'text':
      case 'escape':
      case 'codespan':
      case 'image':
        out += decodeEntities(token.text)
        break
      // 容器节点：取子 token 的纯文本（扩展 token 可能没有子 token）
      case 'link':
      case 'strong':
      case 'em':
      case 'del':
        out += inlinePlainText(token.tokens ?? [])
        break
      // 换行与行内原始 HTML 标签不是文本
      case 'html':
      case 'br':
        break
      default: {
        // 其余只可能是扩展 token（Generic 的 type 是 string，不会被上面的分支收窄）：
        // 有子 token 就递归，否则退回 text / raw
        const other = token as Tokens.Generic
        out += other.tokens ? inlinePlainText(other.tokens) : decodeEntities(String(other.text ?? other.raw))
      }
    }
  }
  return out
}

/** 解码 marked 词法阶段生成的 HTML 实体（只有这五种；&amp; 放最后，避免连锁解码） */
function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
}

/** 最小 HTML 转义（仅回退路径使用） */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (ch) => HTML_ESCAPES[ch])
}
