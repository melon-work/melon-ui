// pathLinkify —— assistant 文本文件路径链接化（渲染）+ 点击期分层解析
//
// 渲染（renderMarkdownBlock）：parse → sanitize → 链接化 → 模块级缓存。
// 三条不可破坏的约束（改动前必读）：
// 1. 产物必须是块文本的纯函数（上下文无关）——<a> 只存原始匹配文本
//    （data-path/data-line/data-col），不拼 root、不存绝对路径、不带存在性；
//    否则模块缓存跨会话/跨工作区串值（A 会话产物被 B 会话命中、打开错文件）。
// 2. 链接化必须在 DOMPurify 之后，且只准 DOM API 构造 <a>（textContent/dataset
//    自动转义）；禁止正则替换 HTML 字符串再拼回——等于把已消毒内容重新裸拼。
// 3. 归属/存在性裁决全部推迟到点击期（resolveLinkTarget）：渲染层零 RPC，
//    误点由 openEditorTab 的 readFile 失败通知兜底（App.vue openTab catch）。
//
// 匹配策略（宽松模式）：扩展名白名单 + 边界断言产生候选；pre/a 子树跳过
// （代码块与既有链接不参与；行内 code 保留——它是模型"这是文件名"的语义
// 信号）；误报代价 = 一次点击失败通知，无破坏性。

import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { isAbsolutePath, joinPath, normalizeSeparators } from '@/utils/trace-parser'

// ── 候选正则 ──
// 前边界挡 URL 中段（example.com/app.js 的 app 前是 /）与标识符中段；
// 路径主体二选一：≥1 个目录段的相对路径 | 绝对根（盘符:\ 或 POSIX /）——盘符
// 必须走根分支：A 分支的段字符类不含":"，且 E:\ 后首段前字符是"\"会被前边界
// 挡住（曾因此整体漏匹配）；
// 裸文件名（package.json）不匹配——用户诉求是"项目相对位置"，单名误报率高；
// 扩展名白名单挡版本号（18.19.1）/crate::sync/node:fs 等无扩展形态；
// 后边界要求行号组完整（a.rs:42px 整组回溯为 a.rs）。
const EXT_ALTS = 'rs|ts|tsx|js|jsx|mjs|cjs|mts|cts|vue|svelte|astro|py|pyi|c|h|cpp|hpp|cc|cxx|go|java|rb|php|kt|kts|swift|dart|scala|clj|toml|json|yaml|yml|xml|html|htm|css|scss|less|md|markdown|sql|sh|bash|zsh|fish|bat|cmd|ps1|ini|cfg|conf|env|lock|txt|proto|gradle|properties|log|png|jpg|jpeg|gif|svg|webp|ico|bmp|pdf'

const PATH_RE = new RegExp(
  String.raw`(?<![\w.@\\/-])((?:[\w.@-]+[\\/])+[\w.@-]+\.(?:` + EXT_ALTS +
  String.raw`)|(?:[A-Za-z]:[\\/]|/)(?:[\w.@-]+[\\/])*[\w.@-]+\.(?:` + EXT_ALTS +
  String.raw`))(?::(\d+)(?::(\d+))?)?(?![\w\\/])`,
  'gi',
)

// ── 链接化已消毒 HTML（detached 容器：零回流、零资源加载）──

const SKIP_TAGS = new Set(['PRE', 'A', 'SCRIPT', 'STYLE']) // SCRIPT/STYLE 防御（DOMPurify 已删）

export function linkifySanitizedHtml(html: string): string {
  const host = document.createElement('div')
  host.innerHTML = html
  // 先快照待处理文本节点再改树（避免遍历中节点被替换）
  const targets: Text[] = []
  collectTextNodes(host, targets)
  for (const node of targets) replaceTextNode(node)
  return host.innerHTML
}

function collectTextNodes(node: Node, out: Text[]): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      if (SKIP_TAGS.has((child as Element).tagName)) continue
      collectTextNodes(child, out)
    } else if (
      child.nodeType === Node.TEXT_NODE &&
      child.textContent &&
      child.textContent.search(PATH_RE) >= 0 // search 不受 g flag lastIndex 影响，安全快筛
    ) {
      out.push(child as Text)
    }
  }
}

function replaceTextNode(node: Text): void {
  const doc = node.ownerDocument!
  const text = node.textContent!
  const frag = doc.createDocumentFragment()
  let last = 0
  PATH_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = PATH_RE.exec(text)) !== null) {
    if (m.index > last) frag.appendChild(doc.createTextNode(text.slice(last, m.index)))
    frag.appendChild(buildLink(doc, m))
    last = m.index + m[0].length
  }
  if (last < text.length) frag.appendChild(doc.createTextNode(text.slice(last)))
  node.replaceWith(frag)
}

function buildLink(doc: Document, m: RegExpExecArray): HTMLElement {
  const a = doc.createElement('a')
  a.className = 'md-path-link'
  a.setAttribute('role', 'link')
  a.tabIndex = 0 // 无 href 的 <a> 不进 Tab 序，显式补
  a.dataset.path = m[1]
  if (m[2]) a.dataset.line = m[2]
  if (m[3]) a.dataset.col = m[3]
  a.textContent = m[0]
  return a
}

// ── 冻结块渲染（parse → sanitize → linkify → 缓存；顺序敏感，勿调换）──
// 模块级缓存跨组件实例/跨会话共享——产物纯函数是它的正确性前提（文件头约束 1）。
// 实例级缓存（旧实现）切走再切回会话即全量重 parse；共享后重访直接命中。
const blockCache = new Map<string, string>()
const CACHE_LIMIT = 2000

export function renderMarkdownBlock(text: string): string {
  const hit = blockCache.get(text)
  if (hit !== undefined) return hit
  const html = linkifySanitizedHtml(
    DOMPurify.sanitize(marked.parse(text, { async: false, breaks: true, gfm: true }) as string),
  )
  blockCache.set(text, html)
  if (blockCache.size > CACHE_LIMIT) blockCache.delete(blockCache.keys().next().value!)
  return html
}

// ── 点击期分层解析（渲染层不依赖，文件头约束 3）──
// 相对路径命中顺序：会话工具路径集（模型"说"由工具"做"印证，直接取其绝对
// 形态，零歧义）→ sessionRoot 拼接 → 工作区 root 回落；全部无根才拒绝。

/** 归一化相对 key：分隔符统一 + 去头 ./ + 小写（Windows 大小写不敏感） */
function relKey(rel: string): string {
  return normalizeSeparators(rel).replace(/^\.\//, '').toLowerCase()
}

/** 工具路径集索引：归一化相对形态 → 可打开绝对路径（相对参数 + 无会话根的产不出绝对形态，跳过） */
export function buildToolPathIndex(toolPaths: string[], sessionRoot: string): Map<string, string> {
  const idx = new Map<string, string>()
  for (const p of toolPaths) {
    if (typeof p !== 'string' || !p) continue
    if (isAbsolutePath(p)) {
      const filePath = normalizeSeparators(p)
      let key = filePath.toLowerCase()
      if (sessionRoot) {
        const rootPfx = normalizeSeparators(sessionRoot).replace(/\/+$/, '').toLowerCase() + '/'
        if (key.startsWith(rootPfx)) key = key.slice(rootPfx.length) // 剥根成相对形态作 key
      }
      idx.set(key, filePath)
    } else if (sessionRoot) {
      idx.set(relKey(p), joinPath(sessionRoot, p))
    }
  }
  return idx
}

export type LinkTarget = { ok: true; filePath: string } | { ok: false; reason: 'no-root' }

export function resolveLinkTarget(
  path: string,
  toolIndex: Map<string, string>,
  roots: { sessionRoot: string; workspaceRoot: string },
): LinkTarget {
  if (isAbsolutePath(path)) return { ok: true, filePath: normalizeSeparators(path) }
  const hit = toolIndex.get(relKey(path))
  if (hit) return { ok: true, filePath: hit }
  const root = roots.sessionRoot || roots.workspaceRoot
  if (root) return { ok: true, filePath: joinPath(root, path) }
  return { ok: false, reason: 'no-root' }
}
