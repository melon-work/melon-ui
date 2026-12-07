// when 表达式求值器 —— VS Code 子集（phase15 15A）
//
// 设计依据：未公开的设计文档 §2.3
//          未公开的设计文档 §1.2
//
// 文法：
//   expr    := or
//   or      := and ('||' and)*
//   and     := cmp ('&&' cmp)*
//   cmp     := term (('=='|'!='|'<'|'<='|'>'|'>=') term)?
//   term    := '!' term | '(' expr ')' | literal | identifier
//   literal := true | false | number | 'string' | "string"
//
// 语义细则（未公开的设计文档 §2.1）：
//   - 裸键 ≡ key == true（数字/字符串不隐式真值：tabCount 单独出现恒 false，
//     必须写 tabCount > 0）；undefined/null/false 同为假
//   - ==/!= 支持同类型比较（字符串仅 ==/!=）；< <= > >= 仅数值（任一侧非
//     number → false）
//   - 解析失败：console.warn + 恒 false（隐藏比错显示安全）
//   - 编译产物按表达式字符串缓存：解析贵求值便宜（未公开的设计文档 D4 性能纪律①）
//
// 手写递归下降，不引第三方解析库。

import type { ContextKeyValue } from '@/composables/useContextKeys'

export type ContextKeyGetter = (k: string) => ContextKeyValue | undefined
export type Predicate = (get: ContextKeyGetter) => boolean

// ── tokenizer ──

type TokenType = 'op' | 'ident' | 'number' | 'string' | 'true' | 'false'
interface Token {
  type: TokenType
  value: string | number | boolean
}

const TWO_CHAR_OPS = new Set(['||', '&&', '==', '!=', '<=', '>='])
const ONE_CHAR_OPS = new Set(['(', ')', '<', '>', '!'])
const CMP_OPS = new Set(['==', '!=', '<', '<=', '>', '>='])
const IDENT_START_RE = /[A-Za-z_]/
// 标识符字符集与键名一致（未公开的设计文档 §2.2；不含 #，故插件前缀键天然不可引用——v1 语义）
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_.\-]*/
const NUM_RE = /^[0-9]+(\.[0-9]+)?/

function tokenize(src: string): Token[] | null {
  const tokens: Token[] = []
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++
      continue
    }
    const two = src.slice(i, i + 2)
    if (TWO_CHAR_OPS.has(two)) {
      tokens.push({ type: 'op', value: two })
      i += 2
      continue
    }
    if (ONE_CHAR_OPS.has(ch)) {
      tokens.push({ type: 'op', value: ch })
      i++
      continue
    }
    if (ch === '"' || ch === "'") {
      const end = src.indexOf(ch, i + 1)
      if (end === -1) return null // 未闭合字符串
      tokens.push({ type: 'string', value: src.slice(i + 1, end) })
      i = end + 1
      continue
    }
    if (ch >= '0' && ch <= '9') {
      const m = NUM_RE.exec(src.slice(i))
      tokens.push({ type: 'number', value: parseFloat(m![0]) })
      i += m![0].length
      continue
    }
    if (IDENT_START_RE.test(ch)) {
      const m = IDENT_RE.exec(src.slice(i))!
      if (m[0] === 'true') tokens.push({ type: 'true', value: true })
      else if (m[0] === 'false') tokens.push({ type: 'false', value: false })
      else tokens.push({ type: 'ident', value: m[0] })
      i += m[0].length
      continue
    }
    return null // 非法字符
  }
  return tokens
}

// ── 求值语义 ──

/** undefined/null 视为同一「缺失」态；跨类型 == 为 false（不隐式转换） */
function valEq(a: ContextKeyValue | undefined, b: ContextKeyValue | undefined): boolean {
  const aNull = a === null || a === undefined
  const bNull = b === null || b === undefined
  if (aNull || bNull) return aNull && bNull
  if (typeof a !== typeof b) return false
  return a === b
}

type ValEval = (get: ContextKeyGetter) => ContextKeyValue | undefined
type BoolEval = (get: ContextKeyGetter) => boolean

/** 裸键真值：=== true（数字/字符串不隐式真值） */
function truthy(v: ContextKeyValue | undefined): boolean {
  return v === true
}

interface Term {
  /** 值形态（identifier/字面量）或布尔形态（!x / (expr)） */
  kind: 'val' | 'bool'
  val?: ValEval
  bool?: BoolEval
}

function termValue(t: Term): ValEval {
  return t.kind === 'val' ? t.val! : t.bool!
}

function termBool(t: Term): BoolEval {
  if (t.kind === 'bool') return t.bool!
  const v = t.val!
  return (get) => truthy(v(get))
}

function makeCmp(op: string, l: Term, r: Term): BoolEval {
  const lv = termValue(l)
  const rv = termValue(r)
  switch (op) {
    case '==':
      return (get) => valEq(lv(get), rv(get))
    case '!=':
      return (get) => !valEq(lv(get), rv(get))
    default: {
      // < <= > >=：任一侧非 number → false
      const cmp: (a: number, b: number) => boolean =
        op === '<' ? (a, b) => a < b
        : op === '<=' ? (a, b) => a <= b
        : op === '>' ? (a, b) => a > b
        : (a, b) => a >= b
      return (get) => {
        const a = lv(get)
        const b = rv(get)
        if (typeof a !== 'number' || typeof b !== 'number') return false
        return cmp(a, b)
      }
    }
  }
}

// ── 递归下降解析（产物为闭包谓词） ──

function parse(tokens: Token[]): BoolEval | null {
  let pos = 0
  const peek = (): Token | undefined => tokens[pos]
  const next = (): Token | undefined => tokens[pos++]

  function parseExpr(): BoolEval | null {
    return parseOr()
  }

  function parseOr(): BoolEval | null {
    let left = parseAnd()
    if (!left) return null
    while (peek()?.type === 'op' && peek()!.value === '||') {
      next()
      const right = parseAnd()
      if (!right) return null
      const l: BoolEval = left
      left = (get) => l(get) || right(get)
    }
    return left
  }

  function parseAnd(): BoolEval | null {
    let left = parseCmp()
    if (!left) return null
    while (peek()?.type === 'op' && peek()!.value === '&&') {
      next()
      const right = parseCmp()
      if (!right) return null
      const l: BoolEval = left
      left = (get) => l(get) && right(get)
    }
    return left
  }

  function parseCmp(): BoolEval | null {
    const left = parseTerm()
    if (!left) return null
    const t = peek()
    if (t?.type === 'op' && CMP_OPS.has(t.value as string)) {
      next()
      const right = parseTerm()
      if (!right) return null
      return makeCmp(t.value as string, left, right)
    }
    return termBool(left)
  }

  function parseTerm(): Term | null {
    const t = next()
    if (!t) return null
    if (t.type === 'op' && t.value === '!') {
      const inner = parseTerm()
      if (!inner) return null
      const ib = termBool(inner)
      return { kind: 'bool', bool: (get) => !ib(get) }
    }
    if (t.type === 'op' && t.value === '(') {
      const inner = parseExpr()
      if (!inner) return null
      const close = next()
      if (!close || close.type !== 'op' || close.value !== ')') return null
      return { kind: 'bool', bool: inner }
    }
    if (t.type === 'ident') {
      const name = t.value as string
      return { kind: 'val', val: (get) => get(name) }
    }
    if (t.type === 'true' || t.type === 'false' || t.type === 'number' || t.type === 'string') {
      const v = t.value as ContextKeyValue
      return { kind: 'val', val: () => v }
    }
    return null
  }

  const result = parseExpr()
  if (!result) return null
  if (pos !== tokens.length) return null // 尾随 token（如连续运算符）
  return result
}

// ── 公开 API ──

const cache = new Map<string, Predicate>()

/** 编译表达式为谓词（按字符串缓存）。解析失败：warn + 恒 false。 */
export function compileWhen(expr: string): Predicate {
  const hit = cache.get(expr)
  if (hit) return hit

  let pred: Predicate
  const tokens = tokenize(expr)
  const ast = tokens ? parse(tokens) : null
  if (ast) {
    pred = ast
  } else {
    console.warn(`[when] 表达式解析失败（恒 false）: "${expr}"`)
    pred = () => false
  }
  cache.set(expr, pred)
  return pred
}

/** 对快照求值（求值器唯一消费入口；菜单打开瞬间调用） */
export function evalWhen(
  expr: string,
  snap: Readonly<Record<string, ContextKeyValue>>,
): boolean {
  return compileWhen(expr)((k) => snap[k])
}

/**
 * 提取表达式引用的全部键名（tokenizer 标识符；true/false 除外）。
 * 贡献应用期静态检查用（ContextMenuRegistry）。tokenize 失败返回 null。
 */
export function extractIdentifiers(expr: string): string[] | null {
  const tokens = tokenize(expr)
  if (!tokens) return null
  return tokens.filter((t) => t.type === 'ident').map((t) => t.value as string)
}

/** 测试辅助：清空编译缓存 */
export function _resetWhenCacheForTest(): void {
  cache.clear()
}
