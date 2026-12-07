// toDocumentSymbols：documentSymbol 响应两种协议形态（嵌套 DocumentSymbol / 扁平 SymbolInformation）
// 的归一。扁平样例取自真实 rust-analyzer 1.95 响应——客户端未声明
// hierarchicalDocumentSymbolSupport 时 server 返回该形态（无 selectionRange/children），
// 前端按 DocumentSymbol 直接消费导致结构面板点符号抛 "reading 'start'"（渲染异常）。
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  rpcClient: { call: vi.fn(), onNotification: vi.fn() },
}))

import { toDocumentSymbols } from '../lsp'

const range = (sl: number, sc: number, el: number, ec: number) => ({
  start: { line: sl, character: sc },
  end: { line: el, character: ec },
})

const URI = 'file:///e:/proj/src/main.rs'

// 真实 rust-analyzer 扁平响应原样（learn1/src/main.rs）
const raFlat = [
  {
    name: 'main',
    kind: 12,
    tags: [],
    deprecated: false,
    location: { uri: URI, range: range(7, 0, 26, 1) },
  },
  {
    name: 'open_serial',
    kind: 12,
    tags: [],
    deprecated: false,
    location: { uri: URI, range: range(28, 0, 69, 1) },
  },
]

describe('toDocumentSymbols - 扁平 SymbolInformation', () => {
  it('真实 rust-analyzer 扁平响应：每项都有 selectionRange（取 location.range），跳转不再读 undefined', () => {
    const syms = toDocumentSymbols(raFlat)

    expect(syms.map((s) => s.name)).toEqual(['main', 'open_serial'])
    for (const sym of syms) {
      expect(sym.selectionRange).toBeDefined()
      expect(sym.selectionRange.start).toEqual({ line: sym.range.start.line, character: 0 })
    }
  })

  it('按范围包含关系重建层级（乱序输入先排成文档序，祖先在前）', () => {
    const syms = toDocumentSymbols([
      { name: 'Point', kind: 5, location: { uri: URI, range: range(5, 0, 12, 1) } },
      { name: 'y', kind: 8, location: { uri: URI, range: range(7, 4, 7, 12) } },
      { name: 'new', kind: 6, location: { uri: URI, range: range(10, 4, 11, 5) } },
      { name: 'x', kind: 8, location: { uri: URI, range: range(6, 4, 6, 12) } },
      { name: 'main', kind: 12, location: { uri: URI, range: range(0, 0, 3, 1) } },
    ])

    expect(syms.map((s) => s.name)).toEqual(['main', 'Point'])
    expect(syms[1].children?.map((s) => s.name)).toEqual(['x', 'y', 'new'])
    expect(syms[0].children).toBeUndefined()
  })

  it('子项跨出内层容器后挂回外层容器（祖先链弹栈）', () => {
    const syms = toDocumentSymbols([
      { name: 'outer_fn', kind: 12, location: { uri: URI, range: range(0, 0, 20, 1) } },
      { name: 'inner_fn', kind: 12, location: { uri: URI, range: range(0, 10, 5, 5) } },
      { name: 'deepest', kind: 6, location: { uri: URI, range: range(1, 4, 3, 5) } },
      { name: 'after', kind: 12, location: { uri: URI, range: range(6, 4, 9, 5) } },
    ])

    expect(syms).toHaveLength(1)
    expect(syms[0].children?.map((s) => s.name)).toEqual(['inner_fn', 'after'])
    expect(syms[0].children?.[0].children?.map((s) => s.name)).toEqual(['deepest'])
  })

  it('范围相同的符号互不嵌套（兄弟），不产生环', () => {
    const syms = toDocumentSymbols([
      { name: 'a', kind: 12, location: { uri: URI, range: range(1, 0, 2, 1) } },
      { name: 'b', kind: 12, location: { uri: URI, range: range(1, 0, 2, 1) } },
    ])

    expect(syms.map((s) => s.name)).toEqual(['a', 'b'])
    expect(syms.every((s) => s.children === undefined)).toBe(true)
  })
})

describe('toDocumentSymbols - 嵌套 DocumentSymbol', () => {
  it('children 由 server 给定，直接采信（不按范围重排）', () => {
    const nested = [
      {
        name: 'Point',
        detail: 'struct',
        kind: 5,
        range: range(5, 0, 12, 1),
        selectionRange: range(5, 7, 5, 12),
        children: [
          { name: 'x', detail: 'i32', kind: 8, range: range(6, 4, 6, 12), selectionRange: range(6, 4, 6, 5) },
        ],
      },
    ]

    const syms = toDocumentSymbols(nested)

    expect(syms).toHaveLength(1)
    expect(syms[0].detail).toBe('struct')
    expect(syms[0].selectionRange).toEqual(range(5, 7, 5, 12))
    expect(syms[0].children?.map((s) => [s.name, s.detail])).toEqual([['x', 'i32']])
  })

  it('selectionRange 缺失时退回 range', () => {
    const syms = toDocumentSymbols([{ name: 'f', kind: 12, range: range(3, 0, 4, 1) }])

    expect(syms[0].selectionRange).toEqual(range(3, 0, 4, 1))
  })

  it('嵌套项的 children 内夹带扁平项：递归归一并重建该层层级', () => {
    const syms = toDocumentSymbols([
      {
        name: 'mod',
        kind: 2,
        range: range(0, 0, 10, 1),
        selectionRange: range(0, 4, 0, 7),
        children: [
          { name: 'inner', kind: 12, location: { uri: URI, range: range(2, 0, 4, 1) } },
          { name: 'helper', kind: 6, location: { uri: URI, range: range(3, 4, 3, 9) } },
        ],
      },
    ])

    expect(syms[0].children?.map((s) => s.name)).toEqual(['inner'])
    expect(syms[0].children?.[0].children?.map((s) => s.name)).toEqual(['helper'])
  })
})

describe('toDocumentSymbols - 边界', () => {
  it('null / 非数组 / 缺范围的脏项 → 过滤', () => {
    expect(toDocumentSymbols(null)).toEqual([])
    expect(toDocumentSymbols(undefined)).toEqual([])
    expect(toDocumentSymbols({})).toEqual([])
    expect(toDocumentSymbols([null, 'x', { name: 'no-range', kind: 12 }, { name: 'bad', location: {} }])).toEqual([])
  })

  it('幂等：归一结果再归一不变', () => {
    const once = toDocumentSymbols(raFlat)

    expect(toDocumentSymbols(once)).toEqual(once)
  })
})
