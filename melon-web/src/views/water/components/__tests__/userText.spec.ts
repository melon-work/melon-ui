import { describe, it, expect } from 'vitest'
import { parseUserText } from '../userText'

describe('parseUserText', () => {
  it('无 @ → 单 text 段', () => {
    expect(parseUserText('你好')).toEqual([{ type: 'text', text: '你好' }])
  })
  it('@路径 → chip 段', () => {
    expect(parseUserText('看下 @src/auth/mod.rs 这个文件')).toEqual([
      { type: 'text', text: '看下 ' },
      { type: 'chip', text: 'src/auth/mod.rs' },
      { type: 'text', text: ' 这个文件' },
    ])
  })
  it('多个 @ + 首尾边界', () => {
    const segs = parseUserText('@a.ts 和 @b/c.rs')
    expect(segs.filter(s => s.type === 'chip')).toHaveLength(2)
    expect(segs[0]).toEqual({ type: 'chip', text: 'a.ts' })
    expect(segs[segs.length - 1]).toEqual({ type: 'chip', text: 'b/c.rs' })
  })
})
