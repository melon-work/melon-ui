// pathLinkify spec —— 三层验证：候选正则（误报防线）、DOM 遍历规则（pre/a 跳过、
// 行内 code 保留）、点击期分层解析（工具路径集 → sessionRoot → 工作区回落）。
// 渲染产物上下文无关（缓存纯函数约束）由「缓存命中返回同引用」用例守护。
import { describe, it, expect } from 'vitest'
import {
  linkifySanitizedHtml, renderMarkdownBlock, buildToolPathIndex, resolveLinkTarget,
} from '../pathLinkify'

function links(html: string): HTMLElement[] {
  const host = document.createElement('div')
  host.innerHTML = html
  return Array.from(host.querySelectorAll('a.md-path-link'))
}

describe('linkifySanitizedHtml —— 候选与防线', () => {
  it('相对路径+行号 → data-path/data-line，前后文本保留', () => {
    const html = linkifySanitizedHtml('<p>修改了 src/main.rs:42 的逻辑</p>')
    const a = links(html)
    expect(a).toHaveLength(1)
    expect(a[0].dataset.path).toBe('src/main.rs')
    expect(a[0].dataset.line).toBe('42')
    expect(a[0].textContent).toBe('src/main.rs:42')
    expect(html).toContain('修改了')
    expect(html).toContain('的逻辑')
  })

  it('行内 code 内路径链接化（模型语义信号，code 元素保留）', () => {
    const html = linkifySanitizedHtml('<p>编辑 <code>melon-sys/crates/router/src/lib.rs</code> 后</p>')
    const code = document.createElement('div')
    code.innerHTML = html
    const inner = code.querySelector('code a.md-path-link') as HTMLElement | null
    expect(inner).not.toBeNull()
    expect(inner!.dataset.path).toBe('melon-sys/crates/router/src/lib.rs')
  })

  it('pre 代码块内不链接化', () => {
    const html = linkifySanitizedHtml('<pre><code>read "src/a.rs"\n</code></pre>')
    expect(links(html)).toHaveLength(0)
  })

  it('既有链接（a）内文本不重复链接化', () => {
    const html = linkifySanitizedHtml('<p>见 <a href="https://e.com/app.js">https://e.com/app.js</a> 文档</p>')
    expect(html.match(/md-path-link/g)).toBeNull()
  })

  it('裸 URL 文本不误报（前边界挡 //example.com 中段）', () => {
    expect(links(linkifySanitizedHtml('<p>see https://example.com/app.js docs</p>'))).toHaveLength(0)
  })

  it('版本号 / crate 路径 / node 协议形态不误报', () => {
    expect(links(linkifySanitizedHtml('<p>升级到 18.19.1</p>'))).toHaveLength(0)
    expect(links(linkifySanitizedHtml('<p>用 crate::sync::mpsc</p>'))).toHaveLength(0)
    expect(links(linkifySanitizedHtml('<p>import node:fs</p>'))).toHaveLength(0)
  })

  it('中文紧邻边界可匹配', () => {
    const a = links(linkifySanitizedHtml('<p>请检查config/melon-sys.toml配置</p>'))
    expect(a).toHaveLength(1)
    expect(a[0].dataset.path).toBe('config/melon-sys.toml')
  })

  it('反斜杠 / POSIX 绝对 / 盘符绝对均匹配且 data-path 原样', () => {
    expect(links(linkifySanitizedHtml('<p>crates\\router\\src\\lib.rs 已改</p>'))[0].dataset.path)
      .toBe('crates\\router\\src\\lib.rs')
    expect(links(linkifySanitizedHtml('<p>/usr/local/etc/app.conf</p>'))[0].dataset.path)
      .toBe('/usr/local/etc/app.conf')
    expect(links(linkifySanitizedHtml('<p>E:\\ws\\src\\a.rs</p>'))[0].dataset.path)
      .toBe('E:\\ws\\src\\a.rs')
  })

  it('裸文件名（无目录段）不匹配', () => {
    expect(links(linkifySanitizedHtml('<p>package.json 很重要</p>'))).toHaveLength(0)
  })

  it('行号+列号完整捕获；行号后缀粘连时整组回退', () => {
    const full = links(linkifySanitizedHtml('<p>src/a.rs:12:34</p>'))[0]
    expect(full.dataset.line).toBe('12')
    expect(full.dataset.col).toBe('34')
    const glued = links(linkifySanitizedHtml('<p>src/a.rs:42px</p>'))[0]
    expect(glued.textContent).toBe('src/a.rs')
    expect(glued.dataset.line).toBeUndefined()
  })
})

describe('renderMarkdownBlock —— 渲染管线与缓存', () => {
  it('markdown 渲染 + 链接化（裸文本与行内 code 双命中）', () => {
    const html = renderMarkdownBlock('改了 `src/a.rs`，顺带调整 docs/b.md')
    expect(html.match(/md-path-link/g)).toHaveLength(2)
  })

  it('围栏代码块不链接化', () => {
    const html = renderMarkdownBlock('```\nuse crate::src/a.rs;\n```')
    expect(html.match(/md-path-link/g)).toBeNull()
  })

  it('模块级缓存：同块文本命中同引用（产物纯函数的正确性面）', () => {
    const text = '缓存验证块 unique-cache-check/x.rs'
    expect(renderMarkdownBlock(text)).toBe(renderMarkdownBlock(text))
  })
})

describe('buildToolPathIndex / resolveLinkTarget —— 点击期分层解析', () => {
  const roots = (sessionRoot = '', workspaceRoot = '') => ({ sessionRoot, workspaceRoot })

  it('相对工具参数 + 会话根 → 命中得绝对形态', () => {
    const idx = buildToolPathIndex(['src/a.rs'], 'E:/ws/proj')
    expect(resolveLinkTarget('src/a.rs', idx, roots('E:/ws/proj')))
      .toEqual({ ok: true, filePath: 'E:/ws/proj/src/a.rs' })
  })

  it('绝对工具参数剥会话根成 key → 相对提及命中', () => {
    const idx = buildToolPathIndex(['E:\\ws\\proj\\src\\a.rs'], 'E:/ws/proj')
    expect(resolveLinkTarget('src/a.rs', idx, roots('E:/ws/proj')))
      .toEqual({ ok: true, filePath: 'E:/ws/proj/src/a.rs' })
  })

  it('大小写与 ./ 前缀归一后仍命中', () => {
    const idx = buildToolPathIndex(['src/a.rs'], 'E:/ws/proj')
    expect(resolveLinkTarget('SRC/A.RS', idx, roots('E:/ws/proj')).ok).toBe(true)
    expect(resolveLinkTarget('./src/a.rs', idx, roots('E:/ws/proj')).ok).toBe(true)
  })

  it('未命中 → sessionRoot 拼接；无会话根回落工作区根', () => {
    const idx = buildToolPathIndex([], 'E:/ws/proj')
    expect(resolveLinkTarget('docs/x.md', idx, roots('E:/ws/proj')))
      .toEqual({ ok: true, filePath: 'E:/ws/proj/docs/x.md' })
    expect(resolveLinkTarget('docs/x.md', new Map(), roots('', 'E:/ws/ws1')))
      .toEqual({ ok: true, filePath: 'E:/ws/ws1/docs/x.md' })
  })

  it('无目录会话且无工作区 → 归因正确的拒绝（no-root）', () => {
    expect(resolveLinkTarget('src/a.rs', new Map(), roots('', '')))
      .toEqual({ ok: false, reason: 'no-root' })
  })

  it('绝对路径输入直接规范化透传（不依赖索引/根）', () => {
    expect(resolveLinkTarget('E:\\x\\y.rs', new Map(), roots('', '')))
      .toEqual({ ok: true, filePath: 'E:/x/y.rs' })
  })
})
