import { describe, it, expect } from 'vitest'
import {
  stripAnsi,
  cleanOutputLine,
  decodeOutputLine,
  createOutputLineSplitter,
} from '../outputText'

const bytes = (...arr: number[]) => new Uint8Array(arr)
const utf8 = (s: string) => new TextEncoder().encode(s)

describe('stripAnsi', () => {
  it('剥离 cargo/rustc 风格 SGR 颜色序列', () => {
    expect(stripAnsi('\x1b[0m\x1b[1m\x1b[33mwarning\x1b[0m: unused variable')).toBe(
      'warning: unused variable'
    )
  })

  it('剥离 EL/CUP 等光标控制序列', () => {
    expect(stripAnsi('\x1b[2K\x1b[1Gtext\x1b[?25h')).toBe('text')
  })

  it('剥离 OSC 8 超链接（保留链接文字）', () => {
    const line = '\x1b]8;;file:///E:/work/main.rs\x1b\\src/main.rs\x1b]8;;\x1b\\:1:1'
    expect(stripAnsi(line)).toBe('src/main.rs:1:1')
  })

  it('剥离 DCS 字符串与其余两字符 ESC 序列', () => {
    expect(stripAnsi('\x1bP1;2q\x1b\\ok')).toBe('ok')
    expect(stripAnsi('a\x1b(Bb\x1b7c')).toBe('abc')
  })

  it('未终止的 OSC 不残留控制字符', () => {
    expect(stripAnsi('a\x1b]8;;trunc')).toBe('a')
  })
})

describe('cleanOutputLine', () => {
  it('取 \\r 单行重绘的最后一段（进度条语义）', () => {
    expect(cleanOutputLine('Compiling a\rCompiling b\rCompiling c')).toBe('Compiling c')
  })

  it('吞掉 \\r\\n 残留的行尾 \\r', () => {
    expect(cleanOutputLine('line\r')).toBe('line')
  })

  it('剥离 ANSI 后剔除残余控制字符（保留 \\t）', () => {
    expect(cleanOutputLine('a\x00b\x07c\x7fd')).toBe('abcd')
    expect(cleanOutputLine('a\tb')).toBe('a\tb')
  })

  it('剔除 BOM（U+FEFF 无字形显示为方框）', () => {
    expect(cleanOutputLine('\uFEFFhello')).toBe('hello')
  })

  it('剥离后为空的行返回空串（调用方按旧行为丢弃）', () => {
    expect(cleanOutputLine('\x1b[0m')).toBe('')
  })
})

describe('decodeOutputLine', () => {
  it('ASCII / UTF-8 内容按 UTF-8 解码', () => {
    expect(decodeOutputLine(utf8('hello'))).toBe('hello')
    expect(decodeOutputLine(utf8('编译警告'))).toBe('编译警告')
  })

  it('GBK 字节回退按 GBK 解码（中文 Windows 子进程输出）', () => {
    // "编译警告" 的 GBK 编码
    const gbkBytes = bytes(0xb1, 0xe0, 0xd2, 0xeb, 0xbe, 0xaf, 0xb8, 0xe6)
    expect(decodeOutputLine(gbkBytes)).toBe('编译警告')
  })

  it('两种编码都非法时退 UTF-8 宽松解码不抛错（U+FFFD 替换）', () => {
    // 0x81 0x23：UTF-8 非法前导；GBK 双字节缺合法尾字节（0x23 < 0x40）
    const text = decodeOutputLine(bytes(0x61, 0x81, 0x23, 0x62))
    expect(text).toContain('\uFFFD')
    expect(text.startsWith('a')).toBe(true)
  })
})

describe('createOutputLineSplitter', () => {
  const decodeAll = (arr: Uint8Array[]) => arr.map((l) => new TextDecoder().decode(l))

  it('跨 chunk 的行合并后再切分', () => {
    const splitter = createOutputLineSplitter()
    expect(splitter.append(utf8('Compil'))).toEqual([])
    expect(decodeAll(splitter.append(utf8('ing melon\r\nRunni')))).toEqual(['Compiling melon\r'])
    expect(decodeAll(splitter.append(utf8('ng\r\n')))).toEqual(['Running\r'])
    expect(splitter.append(new Uint8Array(0))).toEqual([])
  })

  it('单个 chunk 多行一次全部切出（不含换行符）', () => {
    const splitter = createOutputLineSplitter()
    const lines = splitter.append(utf8('a\nb\nc'))
    expect(decodeAll(lines)).toEqual(['a', 'b'])
    // 尾部 "c" 无换行，留待下一 chunk 补齐
    expect(decodeAll(splitter.append(utf8('\n')))).toEqual(['c'])
  })

  it('flush 冲出无尾随换行的残余行并清空缓冲（任务终态兜底）', () => {
    const splitter = createOutputLineSplitter()
    expect(splitter.append(utf8('last line no newline'))).toEqual([])
    expect(decodeAll(splitter.flush())).toEqual(['last line no newline'])
    expect(splitter.flush()).toEqual([])
  })

  it('无换行的超长缓冲达到上限时强制 flush，之后重新积累', () => {
    const splitter = createOutputLineSplitter()
    const big = new Uint8Array((1 << 20) + 1).fill(0x61)
    const flushed = splitter.append(big)
    expect(flushed).toHaveLength(1)
    expect(flushed[0].length).toBe((1 << 20) + 1)
    expect(splitter.append(utf8('x'))).toEqual([])
  })
})
