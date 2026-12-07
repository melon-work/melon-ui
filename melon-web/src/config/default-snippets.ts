/**
 * 默认 snippet 集合（首次启动时写入 #core-config）。
 *
 * 格式与 VSCode snippet 完全兼容：
 * - 顶层 key 是 snippet 名称（仅用于标识，不参与触发）
 * - prefix: 触发前缀（输入后 Tab 触发）
 * - body: 模板内容，支持 TextMate snippet 语法（${1} 占位符、${2:default} 带默认值的占位符）
 * - description: 描述（显示在建议列表中）
 *
 * 占位符语法：
 * - ${1}        第一个 tab stop
 * - ${2:foo}    第二个 tab stop，默认值 "foo"
 * - ${1|a,b,c|} 第一个 tab stop，可选值枚举
 * - $0          最终光标位置
 */

export interface Snippet {
  prefix: string
  body: string
  description?: string
}

export interface SnippetFile {
  [name: string]: Snippet
}

/** Rust 默认 snippet（参考 rust-analyzer 内置 snippet + IDEA 常用模板） */
export const DEFAULT_RUST_SNIPPETS: SnippetFile = {
  main: {
    prefix: 'main',
    body: 'fn main() {\n    ${1}\n}',
    description: 'fn main() { ... }',
  },
  fn: {
    prefix: 'fn',
    body: 'fn ${1:name}(${2}) -> ${3:()} {\n    ${4}\n}',
    description: 'fn name(args) -> Ret { ... }',
  },
  pfn: {
    prefix: 'pfn',
    body: 'pub fn ${1:name}(${2}) -> ${3:()} {\n    ${4}\n}',
    description: 'pub fn name(args) -> Ret { ... }',
  },
  struct: {
    prefix: 'struct',
    body: 'struct ${1:Name} {\n    ${2}\n}',
    description: 'struct Name { ... }',
  },
  pstruct: {
    prefix: 'pstruct',
    body: 'pub struct ${1:Name} {\n    ${2}\n}',
    description: 'pub struct Name { ... }',
  },
  enum: {
    prefix: 'enum',
    body: 'enum ${1:Name} {\n    ${2}\n}',
    description: 'enum Name { ... }',
  },
  impl: {
    prefix: 'impl',
    body: 'impl ${1:Name} {\n    ${2}\n}',
    description: 'impl Name { ... }',
  },
  trait: {
    prefix: 'trait',
    body: 'trait ${1:Name} {\n    ${2}\n}',
    description: 'trait Name { ... }',
  },
  println: {
    prefix: 'println',
    body: 'println!("${1}"${2:, ${3}});',
    description: 'println! 宏',
  },
  eprintln: {
    prefix: 'eprintln',
    body: 'eprintln!("${1}"${2:, ${3}});',
    description: 'eprintln! 宏',
  },
  format: {
    prefix: 'format',
    body: 'format!("${1}"${2:, ${3}})',
    description: 'format! 宏',
  },
  vec: {
    prefix: 'vec',
    body: 'vec![${1}]',
    description: 'vec![] 宏',
  },
  for: {
    prefix: 'for',
    body: 'for ${1:i} in ${2:0}..${3:n} {\n    ${4}\n}',
    description: 'for 循环（range）',
  },
  forin: {
    prefix: 'forin',
    body: 'for ${1:item} in ${2:iter} {\n    ${3}\n}',
    description: 'for-in 循环（迭代器）',
  },
  while: {
    prefix: 'while',
    body: 'while ${1:condition} {\n    ${2}\n}',
    description: 'while 循环',
  },
  loop: {
    prefix: 'loop',
    body: 'loop {\n    ${1}\n}',
    description: 'loop 循环',
  },
  if: {
    prefix: 'if',
    body: 'if ${1:condition} {\n    ${2}\n}',
    description: 'if 分支',
  },
  iflet: {
    prefix: 'iflet',
    body: 'if let ${1:Some(v)} = ${2:expr} {\n    ${3}\n}',
    description: 'if let 模式匹配',
  },
  match: {
    prefix: 'match',
    body: 'match ${1:expr} {\n    ${2} => ${3},\n}',
    description: 'match 表达式',
  },
  test: {
    prefix: 'test',
    body: '#[test]\nfn ${1:name}() {\n    ${2}\n}',
    description: '#[test] 测试函数',
  },
  mod: {
    prefix: 'mod',
    body: 'mod ${1:name} {\n    ${2}\n}',
    description: 'mod name { ... }',
  },
  use: {
    prefix: 'use',
    body: 'use ${1:crate::path};',
    description: 'use 导入',
  },
}

/** Markdown 默认 snippet */
export const DEFAULT_MARKDOWN_SNIPPETS: SnippetFile = {
  h1: {
    prefix: 'h1',
    body: '# ${1:标题}',
    description: '一级标题',
  },
  h2: {
    prefix: 'h2',
    body: '## ${1:标题}',
    description: '二级标题',
  },
  h3: {
    prefix: 'h3',
    body: '### ${1:标题}',
    description: '三级标题',
  },
  bold: {
    prefix: 'bold',
    body: '**${1:加粗}**',
    description: '加粗',
  },
  italic: {
    prefix: 'italic',
    body: '*${1:斜体}*$0',
    description: '斜体',
  },
  code: {
    prefix: 'code',
    body: '```${1:rust}\n${2}\n```',
    description: '代码块',
  },
  inlinecode: {
    prefix: 'inlinecode',
    body: '`${1:code}`',
    description: '行内代码',
  },
  link: {
    prefix: 'link',
    body: '[${1:文本}](${2:url})',
    description: '链接',
  },
  image: {
    prefix: 'image',
    body: '![${1:alt}](${2:url})',
    description: '图片',
  },
  quote: {
    prefix: 'quote',
    body: '> ${1:引用}',
    description: '引用',
  },
  ul: {
    prefix: 'ul',
    body: '- ${1:项}',
    description: '无序列表项',
  },
  ol: {
    prefix: 'ol',
    body: '1. ${1:项}',
    description: '有序列表项',
  },
  task: {
    prefix: 'task',
    body: '- [ ] ${1:任务}',
    description: '任务列表项',
  },
  hr: {
    prefix: 'hr',
    body: '---',
    description: '水平分隔线',
  },
  table: {
    prefix: 'table',
    body: '| ${1:列1} | ${2:列2} |\n| --- | --- |\n| ${3} | ${4} |',
    description: '表格',
  },
}

/** 所有语言的默认 snippet（按 section 名组织） */
export const DEFAULT_SNIPPETS: Record<string, SnippetFile> = {
  'snippets/rust': DEFAULT_RUST_SNIPPETS,
  'snippets/markdown': DEFAULT_MARKDOWN_SNIPPETS,
}
