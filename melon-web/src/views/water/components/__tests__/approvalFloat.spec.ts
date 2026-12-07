import { mount } from '@vue/test-utils'
import { describe, it, expect } from 'vitest'
import ApprovalFloat from '../ApprovalFloat.vue'

const approval = { sessionId: 's1', approvalId: 'ap1', tool: 'Bash', argsSummary: 'cargo check -p x', risk: 'b' as const, receivedAt: Date.now() - 65_000 }

describe('ApprovalFloat', () => {
  it('渲染工具/摘要/风险/倒计时（m:ss）', () => {
    const w = mount(ApprovalFloat, { props: { approval } })
    expect(w.text()).toContain('Bash'); expect(w.text()).toContain('cargo check -p x')
    expect(w.find('.af-risk').text()).toContain('B')
    expect(w.find('.af-count').text()).toMatch(/^4:\d{2}$/)
  })
  it('四级决策按钮 emit（带数字键提示文案；本会话允许=allowForSession 词表）', async () => {
    const w = mount(ApprovalFloat, { props: { approval } })
    const btns = w.findAll('.af-btns button')
    await btns[0].trigger('click'); expect(w.emitted('decide')![0]).toEqual(['ap1', 'allow'])
    await btns[1].trigger('click'); expect(w.emitted('decide')![1]).toEqual(['ap1', 'allowForSession'])
    await btns[3].trigger('click'); expect(w.emitted('decide')![2]).toEqual(['ap1', 'deny'])
  })
  it('总是：首点展规则预览，确认才 emit always', async () => {
    const w = mount(ApprovalFloat, { props: { approval } })
    await w.find('[data-k="always"]').trigger('click')
    expect(w.emitted('decide')).toBeUndefined()
    expect(w.find('.af-rule').isVisible()).toBe(true)
    await w.find('.af-rule-ok').trigger('click')
    expect(w.emitted('decide')![0]).toEqual(['ap1', 'always'])
  })
  it('数字键 1-4 决策；textarea 聚焦时不劫持', async () => {
    const w = mount(ApprovalFloat, { props: { approval }, attachTo: document.body })
    const ta = document.createElement('textarea'); document.body.appendChild(ta); ta.focus()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))
    expect(w.emitted('decide')).toBeUndefined()
    ta.remove(); document.body.focus()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '4', bubbles: true }))
    expect(w.emitted('decide')![0]).toEqual(['ap1', 'deny'])
    w.unmount()
  })
})
