// mdRender 单测——Markdown 预览「分块 HTML + 标题大纲」的纯函数部分。
//
// 核心不变量：去掉 <div class="md-block" data-line="N"> 包装与注入的标题 id 后，
// html 必须与既有实现 marked.parse(src, { async: false }) 逐字相等——
// 分块只是为了定位，不能改变预览效果。

import { describe, it, expect, vi, afterEach } from 'vitest'
import { marked } from 'marked'
import type { MarkedOptions, Token, TokensList } from 'marked'
import { headingId, renderMarkdown } from '../mdRender'

/** 分块包装的闭合标签：固定是每段块 HTML 之后的 7 个字符 */
const CLOSE = '</div>\n'

/** 抽出各块的 data-line 序列（即各块起始行，1 基） */
function blockLines(html: string): number[] {
  return Array.from(html.matchAll(/<div class="md-block" data-line="(\d+)">/g), (m) => Number(m[1]))
}

/**
 * 去掉分块包装与注入的标题 id，得到可与整篇解析逐字比对的 HTML。
 * 按包装开标签 split 后，每段末尾的 </div>\n 必属包装自身（块内嵌套的 </div> 排在它前面）。
 */
function unwrap(html: string): string {
  return html
    .split(/<div class="md-block" data-line="\d+">/)
    .slice(1)
    .map((part) => part.slice(0, -CLOSE.length))
    .join('')
    .replace(/(<h[1-6]) id="[^"]*"/g, '$1')
}

/** 既有实现（改造前 MarkdownPreview.vue）的整篇渲染，作为对照基准 */
function legacyParse(src: string): string {
  return marked.parse(src, { async: false }) as string
}

/** 与实现内部等价的解析选项，供「手造 token」的用例对照 */
function parseOptions(): MarkedOptions {
  return { ...marked.defaults, async: false }
}

/** 手造一个顶层 text token（这类 token 只在列表项 / 引用内部出现，顶层需要伪造） */
function textToken(raw: string): Token {
  return { type: 'text', raw, text: raw }
}

/** 手造 marked.lexer 的返回类型（Token 数组外加 links 表） */
function tokenList(tokens: Token[]): TokensList {
  return Object.assign(tokens, { links: {} })
}

// 各类语法混在一起的大样本；行号见下方 data-line 用例的手算结果。
// 统一成 LF：Windows 检出时本文件是 CRLF，样本的换行不应随检出方式变化。
const richSrc = `# Title

Intro paragraph with **bold**, *italic*, \`inline code\`, [a link](https://example.com "Title"),
and a [reference link][ref] plus a bare <https://auto.link>.

## Use \`npm i\`

1. First ordered
2. Second ordered
   \`\`\`js
   const x = 1
   \`\`\`
3. Third

- bullet one
- bullet two
  - nested bullet
  - another
- [ ] todo
- [x] done

> A quote
> spanning lines
>
> - list in quote

\`\`\`ts
# not a heading
const y = 2
\`\`\`

    indented code
    # also not a heading

| Col A | Col B |
| ----- | :---: |
| a     | b     |
| \`c\`  | d     |

---

<div class="raw">
  <p>raw html block</p>
</div>

~~struck through~~ text

Para one
still para one

Para two

[ref]: https://example.org "Ref Title"
`.replace(/\r\n/g, '\n')

// 覆盖各类块级 / 行内语法的样本，逐个验证「分块后拼回整篇 === marked.parse」
const samples: Array<[string, string]> = [
  ['标题 + 段落', '# Title\n\nHello **world**.\n\n## Sub\n\nBye.\n'],
  [
    '行内标记：粗体 / 斜体 / 行内代码 / 链接 / 自动链接 / 删除线 / 转义',
    'Text with **bold**, *italic*, ***both***, `code`, [link](https://example.com "Title"), ' +
      '<https://auto.link>, ~~strike~~ and a \\*star.\n',
  ],
  [
    '引用式链接（定义在文末）',
    'See [reference][ref], [ref][] and ![pic][img].\n\n[ref]: https://example.org "Ref"\n[img]: https://example.org/a.png\n',
  ],
  ['链接定义紧跟段落（并入段落 raw）', 'See [reference][ref].\n[ref]: https://example.org\n'],
  ['有序列表（含嵌套围栏代码）', '1. First\n2. Second\n   ```js\n   const x = 1\n   # not a heading\n   ```\n3. Third\n'],
  ['无序列表与嵌套', '- a\n- b\n  - b1\n  - b2\n- c\n'],
  ['松散列表', '- a\n\n- b\n'],
  ['引用（含引用内列表）', '> quote line 1\n> quote line 2\n>\n> - item in quote\n'],
  ['围栏代码（里面的 # 不是标题）', '```ts\n# not a heading\nconst y = 2\n```\n'],
  ['未闭合围栏代码', '```\nunclosed\n# x'],
  ['缩进代码', 'para\n\n    indented code\n    # not a heading\n'],
  ['表格', '| Col A | Col B |\n| :--- | ---: |\n| a | `b` |\n| \\| not a cell |\n'],
  ['分隔线', 'before\n\n---\n\nafter\n\n***\n\n_ _ _\n'],
  ['HTML 块（嵌套 div）', '<div class="raw">\n<div>inner</div>\n</div>\n\n<!-- a comment -->\n'],
  ['任务列表（紧凑）', '- [ ] todo\n- [x] done\n'],
  ['任务列表（松散）', '- [x] a\n\n- [ ] b\n'],
  ['删除线', '~~gone~~ stays\n'],
  ['连续多段', 'Para one\nstill one\n\nPara two\n\nPara three\n'],
  ['文末无换行', '# A\n\ntext'],
  ['文末有换行', '# A\n\ntext\n'],
  ['CRLF 换行', '# A\r\n\r\ntext\r\n\r\n- b\r\n\r\n\t- nested\r\n'],
  ['CR 换行', '# A\r\rcode\r\r## B\r'],
  ['行首 Tab（Tab 展开后的 raw）', '- a\n\t- nested\n\n>\tquote\n'],
  ['行首 Tab 的列表续行与后文相同', '- a\n\tfoo bar\n\nfoo bar\n'],
  ['段落里接缩进代码（raw 非逐字子串）', 'para a\npara b\n     ---\n---\nnext\n'],
  ['Setext 标题', 'Title\n=====\n\nSub\n---\n'],
  ['空标题 / 特殊字符', '#\n\n## A & B < C\n'],
  ['纯空白', '  \n\n\t\n'],
  ['综合样本', richSrc],
]

afterEach(() => {
  vi.restoreAllMocks()
})

describe('headingId（与旧 outline 的 id 算法一致）', () => {
  it('小写 + 空白转连字符 + 去掉非单词字符', () => {
    expect(headingId('Section A')).toBe('heading-section-a')
    expect(headingId("What's new? (v2)")).toBe('heading-whats-new-v2')
  })

  it('中文标题保留汉字', () => {
    expect(headingId('中文 标题')).toBe('heading-中文-标题')
    expect(headingId('一级标题')).toBe('heading-一级标题')
  })
})

describe('renderMarkdown：分块 HTML 与整篇解析逐字等价', () => {
  it.each(samples)('%s', (_name, src) => {
    expect(unwrap(renderMarkdown(src).html)).toBe(legacyParse(src))
  })

  it.each(samples)('%s：data-line 非递减、不越界、指向非空行', (_name, src) => {
    const lines = blockLines(renderMarkdown(src).html)
    const srcLines = src.split(/\r\n|\r|\n/)
    expect(lines).toEqual([...lines].sort((a, b) => a - b))
    for (const line of lines) {
      expect(line).toBeGreaterThanOrEqual(1)
      expect(line).toBeLessThanOrEqual(srcLines.length)
      expect(srcLines[line - 1].trim()).not.toBe('')
    }
  })

  it('每个顶层块各包一层 md-block，标题块多出 id 属性', () => {
    const { html } = renderMarkdown('# Title\n\nHello **world**.\n')
    expect(html).toBe(
      '<div class="md-block" data-line="1"><h1 id="heading-title">Title</h1>\n</div>\n' +
        '<div class="md-block" data-line="3"><p>Hello <strong>world</strong>.</p>\n</div>\n',
    )
  })

  it('块数 = 顶层非 space token 数（space token 不出块）', () => {
    const tokens = marked.lexer(richSrc, parseOptions())
    const expected = tokens.filter((t) => t.type !== 'space').length
    expect(blockLines(renderMarkdown(richSrc).html).length).toBe(expected)
  })

  it('嵌套 </div> 的 HTML 块只算一块', () => {
    expect(blockLines(renderMarkdown('<div>\n<div>inner</div>\n</div>\n').html)).toEqual([1])
  })

  it('整篇只调用一次 marked.lexer', () => {
    const spy = vi.spyOn(marked, 'lexer')
    const { html, headings } = renderMarkdown(richSrc)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(headings.length).toBeGreaterThan(0)
    expect(html).not.toBe('')
  })
})

describe('renderMarkdown：块起始行 data-line', () => {
  it('块前 0 / 1 / 3 个空行、空行带空白', () => {
    const src = [
      '# A', // 1
      'para right after heading (0 blank lines)', // 2
      '', // 3
      '## B', // 4
      '', // 5
      '', // 6
      '', // 7
      'para after 3 blank lines', // 8
      '   ', // 9（仅有空格）
      '\t', // 10（仅有 Tab）
      '## C', // 11
      '', // 12
      'last', // 13
    ].join('\n') + '\n'
    const { html, headings } = renderMarkdown(src)
    expect(blockLines(html)).toEqual([1, 2, 4, 8, 11, 13])
    expect(headings.map((h) => h.line)).toEqual([1, 4, 11])
  })

  it('综合样本的 data-line 与手算一致（含缩进块、分隔线、HTML 块）', () => {
    const { html, headings } = renderMarkdown(richSrc)
    expect(blockLines(html)).toEqual([1, 3, 6, 8, 15, 22, 27, 32, 35, 40, 42, 46, 48, 51])
    expect(headings.map((h) => h.line)).toEqual([1, 6])
  })

  it('CRLF / CR 文件的行号与 LF 一致', () => {
    const lf = ['# A', '', 'text', '', '', '', '## B', '', '- item', '  - nested', '', 'last'].join('\n')
    for (const src of [lf + '\n', lf.replace(/\n/g, '\r\n') + '\r\n', lf.replace(/\n/g, '\r') + '\r']) {
      const { html, headings } = renderMarkdown(src)
      expect(blockLines(html)).toEqual([1, 3, 7, 9, 12])
      expect(headings.map((h) => h.line)).toEqual([1, 7])
    }
  })

  it('首行即标题 / 末行标题（有无结尾换行）', () => {
    expect(blockLines(renderMarkdown('# First\n').html)).toEqual([1])
    expect(renderMarkdown('# First\n').headings[0].line).toBe(1)
    for (const suffix of ['', '\n']) {
      const { html, headings } = renderMarkdown('para\n\n# Last' + suffix)
      expect(blockLines(html)).toEqual([1, 3])
      expect(headings[0].line).toBe(3)
    }
  })

  it('块前有缩进：取块第一个非空白字符所在行', () => {
    const src = [
      'text', // 1
      '', // 2
      '   ## Indented heading', // 3
      '', // 4
      '   - indented list', // 5
      '', // 6
      '  > quote', // 7
      '', // 8
      ' ```', // 9
      'code',
      ' ```',
    ].join('\n')
    const { html, headings } = renderMarkdown(src)
    expect(blockLines(html)).toEqual([1, 3, 5, 7, 9])
    expect(headings.map((h) => h.line)).toEqual([3])
  })

  it('多行块取起始行：Setext 取文字行而非下划线行，列表取首项行', () => {
    const src = [
      '# H', // 1
      '', // 2
      'para line 1', // 3
      'para line 2', // 4
      '', // 5
      'Title', // 6（Setext 标题从文字行开始）
      '=====', // 7
      '', // 8
      '- a', // 9
      '- b', // 10
      '  - nested', // 11
    ].join('\n') + '\n'
    const { html, headings } = renderMarkdown(src)
    expect(blockLines(html)).toEqual([1, 3, 6, 9])
    expect(headings.map((h) => [h.level, h.text, h.line])).toEqual([
      [1, 'H', 1],
      [1, 'Title', 6],
    ])
  })
})

describe('renderMarkdown：标题大纲', () => {
  it('标题纯文本去掉行内标记，id 写进 <hN>', () => {
    const { html, headings } = renderMarkdown('## Use `npm i`\n')
    expect(headings).toEqual([{ id: 'heading-use-npm-i', level: 2, text: 'Use npm i', line: 1 }])
    expect(html).toContain('<h2 id="heading-use-npm-i">Use <code>npm i</code></h2>')
  })

  it('粗体 / 斜体 / 链接 / 行内代码标记不进纯文本', () => {
    expect(renderMarkdown('# **Bold** and *em*\n').headings[0]).toMatchObject({ text: 'Bold and em', level: 1 })
    expect(renderMarkdown('## [Melon](https://melon.dev) & `code`\n').headings[0]).toMatchObject({
      text: 'Melon & code',
      id: 'heading-melon--code',
    })
  })

  it('实体解码为真实字符，行内原始 HTML 标签剔除', () => {
    const { headings } = renderMarkdown('## A & B < C > " D\n\n## <b>Bold</b> &copy; &amp;lt;\n')
    expect(headings.map((h) => h.text)).toEqual(['A & B < C > " D', 'Bold &copy; &lt;'])
    expect(headings[0].id).toBe(headingId('A & B < C > " D'))
  })

  it('重复标题：首个保留原 id，之后依次追加 -2、-3', () => {
    const { headings } = renderMarkdown('# Same\n\n# Same\n\n# Same\n')
    expect(headings.map((h) => h.id)).toEqual(['heading-same', 'heading-same-2', 'heading-same-3'])
    expect(headings.map((h) => h.line)).toEqual([1, 3, 5])
  })

  it('去重后缀恰好撞上另一标题的 id 时也保持唯一', () => {
    const { html, headings } = renderMarkdown('# A-2\n\n# A\n\n# A\n')
    const ids = headings.map((h) => h.id)
    expect(ids).toEqual(['heading-a-2', 'heading-a', 'heading-a-3'])
    for (const id of ids) {
      expect(html.split(` id="${id}"`).length).toBe(2)
    }
  })

  it('空标题（单独的 #、只含行内 HTML）不进大纲，也不注入 id', () => {
    const { html, headings } = renderMarkdown('#\n\n## <br>\n\n## A\n')
    expect(headings.map((h) => h.text)).toEqual(['A'])
    expect(html).toContain('<h1></h1>')
    // 只有 A 这一个 id
    expect(html.split(' id="').length - 1).toBe(1)
  })

  it('围栏 / 缩进代码、引用、列表里的 # 不进大纲', () => {
    const src = '```md\n# x\n```\n\n    # y\n\n> # z\n\n- # w\n'
    const { html, headings } = renderMarkdown(src)
    expect(headings).toEqual([])
    expect(html).not.toContain('id="heading-')
  })

  it('Setext 标题进大纲且 level 正确', () => {
    const { headings } = renderMarkdown('Title\n=====\n\nSub\n---\n')
    expect(headings).toEqual([
      { id: 'heading-title', level: 1, text: 'Title', line: 1 },
      { id: 'heading-sub', level: 2, text: 'Sub', line: 4 },
    ])
  })

  it('Setext 标题带缩进 / 行内标记：纯文本去掉首尾空白', () => {
    const { headings } = renderMarkdown('   Sub *title*   \n   ---\n')
    expect(headings).toEqual([{ id: 'heading-sub-title', level: 2, text: 'Sub title', line: 1 }])
  })

  it('段落下一行的 ATX 标题也是标题', () => {
    const { html, headings } = renderMarkdown('para text\n# Heading\n')
    expect(headings).toEqual([{ id: 'heading-heading', level: 1, text: 'Heading', line: 2 }])
    expect(blockLines(html)).toEqual([1, 2])
  })

  it('ATX 六个级别', () => {
    const { headings } = renderMarkdown('# H1\n## H2\n### H3\n#### H4\n##### H5\n###### H6\n   ## Indented\n')
    expect(headings.map((h) => h.level)).toEqual([1, 2, 3, 4, 5, 6, 2])
    expect(headings.map((h) => h.line)).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('标题已有 id 属性时替换，其余属性保留', () => {
    const realParser = marked.parser
    vi.spyOn(marked, 'parser').mockImplementation((tokens, options) => {
      const html = realParser(tokens, options)
      return tokens[0]?.type === 'heading' ? html.replace('<h2>', `<h2 class="x" id='old' data-k="1">`) : html
    })
    const { html, headings } = renderMarkdown('## Title\n')
    expect(html).toContain('<h2 class="x" data-k="1" id="heading-title">Title</h2>')
    expect(headings[0].id).toBe('heading-title')
  })

  it('大纲 id 与 html 里的 <hN id> 一一对应，行号与所在块一致', () => {
    const { html, headings } = renderMarkdown(richSrc)
    const ids = headings.map((h) => h.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const h of headings) {
      const open = `<h${h.level} id="${h.id}">`
      const at = html.indexOf(open)
      expect(at).toBeGreaterThanOrEqual(0)
      expect(html.indexOf(open, at + 1)).toBe(-1) // 只出现一次
      // 标题所在块的 data-line 与大纲行号一致
      const blockStart = html.lastIndexOf('<div class="md-block" data-line="', at)
      expect(html.slice(blockStart).startsWith(`<div class="md-block" data-line="${h.line}">`)).toBe(true)
    }
  })
})

describe('renderMarkdown：连续 text token 归为同一块', () => {
  it('相邻 text token 并成一块（与 Parser.parse 顶层的合并行为一致）', () => {
    const tokens = tokenList([textToken('alpha'), textToken('beta'), textToken('gamma')])
    vi.spyOn(marked, 'lexer').mockReturnValue(tokens)
    const { html } = renderMarkdown('alpha\nbeta\ngamma\n')
    expect(html).toBe(
      `<div class="md-block" data-line="1">${marked.parser([tokens[0], tokens[1], tokens[2]], parseOptions())}</div>\n`,
    )
    expect(html).toContain('<p>alpha\nbeta\ngamma</p>')
  })

  it('中间隔着 space token 的 text token 是两块（整篇解析时也是两个段落）', () => {
    const tokens = tokenList([textToken('alpha'), { type: 'space', raw: '\n\n' }, textToken('beta')])
    expect(marked.parser(tokens, parseOptions())).toBe('<p>alpha</p>\n<p>beta</p>\n')
    vi.spyOn(marked, 'lexer').mockReturnValue(tokens)
    const { html } = renderMarkdown('alpha\n\nbeta\n')
    expect(html).toBe(
      '<div class="md-block" data-line="1"><p>alpha</p>\n</div>\n' +
        '<div class="md-block" data-line="3"><p>beta</p>\n</div>\n',
    )
  })
})

describe('renderMarkdown：行号定位回退链（raw 不是原文逐字子串时）', () => {
  /** 透传真实 lexer，只改写指定 token 的 raw，模拟 marked 改写了块内空白的情况 */
  function tamperRaw(rewrite: (tokens: TokensList) => void) {
    const realLexer = marked.lexer
    vi.spyOn(marked, 'lexer').mockImplementation((src, options) => {
      const tokens = realLexer(src, options)
      rewrite(tokens)
      return tokens
    })
  }

  it('回退 1：整段找不到 → 用首行定起始行，再用末行把游标推到块尾', () => {
    tamperRaw((tokens) => {
      tokens[0].raw = 'para a\n\npara b' // 原文是单个换行，这里多出一个
    })
    const { html, headings } = renderMarkdown('para a\npara b\n\n# Heading\n')
    expect(blockLines(html)).toEqual([1, 4])
    expect(headings[0].line).toBe(4)
  })

  // 回归：marked 把紧跟段落的缩进代码并入段落 raw 时会多出一个换行（raw 非逐字），
  // 段落里恰好有一行包含下一块的 raw（"---"）。若回退后游标停在首行末尾，
  // 下一块（分隔线）会在段落内部提前命中，行号错位。
  it('回退 1 的游标推进：下一块不会在本块内部提前命中', () => {
    const { html } = renderMarkdown('para a\npara b\n     ---\n---\nnext\n')
    expect(blockLines(html)).toEqual([1, 4, 5])
  })

  it('回退 2：首行也找不到 → 取游标起第一个非空白字符所在行', () => {
    tamperRaw((tokens) => {
      const heading = tokens.find((t) => t.type === 'heading')
      if (heading) heading.raw = '<<<ghost>>>'
    })
    const { html, headings } = renderMarkdown('\n\n\n# Heading\n')
    expect(blockLines(html)).toEqual([4])
    expect(headings[0].line).toBe(4)
  })

  // 回归：marked 会把行首 Tab 展开成 4 空格后再截取 raw，列表项的续行因此不是原文的逐字子串。
  // 定位时必须用同样展开过的文本：否则退回首行定位后游标停得太早，
  // 下一块（foo bar）会在本块的 Tab 缩进续行里提前命中。
  it('行首 Tab：在同样展开过的文本里定位，下一块不会提前命中', () => {
    const { html } = renderMarkdown('- a\n\tfoo bar\n\nfoo bar\n')
    expect(blockLines(html)).toEqual([1, 4])
  })
})

describe('renderMarkdown：退化输入与异常回退', () => {
  it('空串', () => {
    expect(renderMarkdown('')).toEqual({ html: '', headings: [] })
  })

  it('纯空白：没有任何块', () => {
    expect(renderMarkdown('  \n\n\t\n')).toEqual({ html: '', headings: [] })
    expect(renderMarkdown('\n')).toEqual({ html: '', headings: [] })
  })

  it('lexer 抛异常：回退为转义后的原文，大纲为空', () => {
    vi.spyOn(marked, 'lexer').mockImplementation(() => {
      throw new Error('lexer boom')
    })
    const src = '# a <b & "c">\n\n- [x] <script>alert(1)</script>'
    expect(renderMarkdown(src)).toEqual({
      html: '<pre class="md-block" data-line="1"># a &lt;b &amp; &quot;c&quot;&gt;\n\n- [x] &lt;script&gt;alert(1)&lt;/script&gt;</pre>\n',
      headings: [],
    })
  })

  it('parser 抛异常：同样回退', () => {
    const realParser = marked.parser
    vi.spyOn(marked, 'parser').mockImplementation((tokens, options) => {
      realParser(tokens, options)
      throw new Error('parser boom')
    })
    const { html, headings } = renderMarkdown('# T\n\ntext with <tag>')
    expect(html).toBe('<pre class="md-block" data-line="1"># T\n\ntext with &lt;tag&gt;</pre>\n')
    expect(headings).toEqual([])
  })

  it('不污染 marked 的全局默认选项（options 传的是浅拷贝）', () => {
    const before = JSON.stringify(marked.defaults)
    renderMarkdown(richSrc)
    expect(JSON.stringify(marked.defaults)).toBe(before)
    expect(marked.defaults.renderer).toBeNull()
    expect(marked.defaults.tokenizer).toBeNull()
  })
})

describe('renderMarkdown：大文档', () => {
  it('2000 行文档：不抛错、大纲数量正确、与整篇解析逐字等价', () => {
    // 666 组「标题 / 空行 / 段落」= 1998 行，再加一个空行与收尾标题凑满 2000 行
    const lines: string[] = []
    for (let i = 0; i < 666; i++) {
      lines.push(`## Heading ${i}`, '', `Paragraph ${i} with some **bold** and \`code ${i}\`.`)
    }
    lines.push('', '## Heading 666')
    const src = lines.join('\n') + '\n'
    const srcLines = src.split('\n')

    const { html, headings } = renderMarkdown(src)

    expect(lines.length).toBe(2000)
    expect(srcLines.length).toBe(2001) // 结尾换行后的空串
    expect(headings).toHaveLength(667)
    expect(blockLines(html)).toHaveLength(1333)
    expect(unwrap(html)).toBe(legacyParse(src))
    headings.forEach((h, i) => {
      expect(srcLines[h.line - 1]).toBe(`## Heading ${i}`)
    })
    expect(headings[666].line).toBe(2000)
  })
})
