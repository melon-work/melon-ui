import { describe, it, expect } from 'vitest'
import { splitBlocks } from '../splitBlocks'

describe('splitBlocks 冻结块切分', () => {
  it('纯文本按空行分段', () => {
    const { frozen, active } = splitBlocks('第一段。\n\n第二段。', true)
    expect(frozen).toEqual(['第一段。'])
    expect(active).toBe('第二段。')
  })

  it('未闭合代码围栏整体进活跃区', () => {
    const text = '前文。\n\n```ts\nconst a = 1\nconst b = 2'
    const { frozen, active } = splitBlocks(text, true)
    expect(frozen).toEqual(['前文。'])
    expect(active).toContain('```ts')
    expect(active).toContain('const b = 2')
  })

  it('闭合围栏后整块冻结', () => {
    const text = '前文。\n\n```ts\nconst a = 1\n```\n\n尾部。'
    const { frozen, active } = splitBlocks(text, true)
    expect(frozen).toEqual(['前文。', '```ts\nconst a = 1\n```'])
    expect(active).toBe('尾部。')
  })

  it('非流式：全部冻结无活跃区', () => {
    const { frozen, active } = splitBlocks('a\n\nb', false)
    expect(frozen).toEqual(['a', 'b'])
    expect(active).toBe('')
  })

  it('空文本', () => {
    const { frozen, active } = splitBlocks('', true)
    expect(frozen).toEqual([])
    expect(active).toBe('')
  })
})
