import { describe, it, expect } from 'vitest'
import { blockLabel, blockText, firstLine, serializeProjection } from '../contextProjection'

// ── 方案 C' 序列化纯函数：严格接口格式（#N role 行 + 块内容原文），
//    元数据（token/段名）不得混入（对比正文混淆防护，五/七轮裁决）──

const proj = {
  system: 'SYS-TEXT',
  messages: [
    { role: 'user', content: [
      { type: 'text', text: '帮我排查缓存问题' },
      { type: 'toolUse', name: 'read', input: { path: 'src/a.rs' } },
    ] },
    { role: 'assistant', content: [
      { type: 'toolResult', content: 'ok 65 passed' },
      { type: 'text', text: '结论如下' },
    ] },
  ],
}

describe('serializeProjection', () => {
  it('接口格式：#system/#N role 结构行 + 块内容；不含任何元数据', () => {
    const s = serializeProjection(proj)
    const lines = s.split('\n')
    expect(lines[0]).toBe('#system')
    expect(lines[1]).toBe('SYS-TEXT')
    expect(lines[2]).toBe('#0 user')
    expect(lines).toContain('帮我排查缓存问题')
    expect(s).toContain(JSON.stringify({ path: 'src/a.rs' }, null, 2))
    expect(lines[7]).toBe('#1 assistant') // #0 的 toolUse 多行 JSON 占 3 行（4-6）
    expect(lines).toContain('ok 65 passed')
    expect(lines).toContain('结论如下')
    // 元数据隔离：token/段名类标注不出现
    expect(s).not.toContain('tok')
  })

  it('空消息投影只含 system 段', () => {
    const s = serializeProjection({ system: 'S', messages: [] })
    expect(s).toBe('#system\nS')
  })
})

describe('blockText / blockLabel / firstLine', () => {
  it('块文本分派：text 原文 / toolUse 参数 JSON / toolResult 结果原文 / image 占位', () => {
    expect(blockText({ type: 'text', text: 'A' })).toBe('A')
    expect(blockText({ type: 'toolUse', input: { p: 1 } })).toBe('{\n  "p": 1\n}')
    expect(blockText({ type: 'toolResult', content: 'R' })).toBe('R')
    expect(blockText({ type: 'image' })).toBe('（图片）')
  })
  it('块标签：toolUse 带名 / toolResult 带首行摘要', () => {
    expect(blockLabel({ type: 'toolUse', name: 'bash' })).toBe('toolUse · bash')
    expect(blockLabel({ type: 'toolResult', content: 'line1\nline2' })).toBe('toolResult · line1')
    expect(blockLabel({ type: 'text' })).toBe('text')
  })
  it('firstLine 截断带省略号', () => {
    expect(firstLine('abcdefg', 4)).toBe('abcd…')
    expect(firstLine('a\nb')).toBe('a')
  })
})
