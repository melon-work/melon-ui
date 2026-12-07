import { describe, it, expect } from 'vitest'
import { computeDiffLines, diffStat } from '../diffLines'

describe('computeDiffLines', () => {
  it('完全相同 → 全 ctx（长文折叠）', () => {
    const t = Array.from({ length: 10 }, (_, i) => `l${i}`).join('\n')
    const rows = computeDiffLines(t, t)
    expect(rows.every(r => r.type !== 'add' && r.type !== 'del')).toBe(true)
    expect(rows.some(r => r.type === 'fold')).toBe(true) // 10 > 7 折叠
  })
  it('纯新增行（before 空）→ 全 add', () => {
    const rows = computeDiffLines('', 'a\nb\nc')
    expect(rows.filter(r => r.type === 'add')).toHaveLength(3)
    expect(rows.every(r => r.type === 'add')).toBe(true)
  })
  it('修改行 → del 紧跟 add，行号正确', () => {
    const rows = computeDiffLines('x\nold\nz', 'x\nnew\nz')
    const del = rows.find(r => r.type === 'del')!
    const add = rows.find(r => r.type === 'add')!
    expect(del.text).toBe('old'); expect(del.lnOld).toBe(2)
    expect(add.text).toBe('new'); expect(add.lnNew).toBe(2)
  })
  it('diffStat 统计 add/del（fold/ctx 不计）', () => {
    const rows = computeDiffLines('a\nb', 'a\nc\nd')
    expect(diffStat(rows)).toEqual({ add: 2, del: 1 })
  })
  it('超长上下文 >7 行折叠为 头2+fold+尾2', () => {
    const before = ['h1','h2','m1','m2','m3','m4','m5','m6','m7','t1','t2'].join('\n')
    const rows = computeDiffLines(before, ['h1','h2','m1','m2','m3','m4','m5','m6','m7','t1','t2','END'].join('\n'))
    const fold = rows.find(r => r.type === 'fold')!
    expect(fold.text).toContain('行未变更')
    expect(rows[0].text).toBe('h1')
    expect(rows[rows.length - 1].text).toBe('END')
  })
})
