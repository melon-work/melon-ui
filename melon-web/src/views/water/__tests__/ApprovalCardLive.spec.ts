import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ApprovalCard from '../components/ApprovalCard.vue'
import type { ApprovalRequest } from '@/api/water'

const api = vi.hoisted(() => ({
  lastShot: vi.fn(async () => ({ display: 0, width: 1920, height: 1080, path: 'x:/shot.jpg' })),
  liveFrame: vi.fn(async () => ({ display: 0, width: 480, height: 270, mediaType: 'image/png', image: 'BBB' })),
}))
vi.mock('@/api/water', () => ({ usecomputerApi: api }))

function approval(tool: string, args?: Record<string, unknown>): ApprovalRequest {
  return {
    sessionId: 's1', approvalId: 'a1', tool,
    argsSummary: `{"x":960,"y":540}`, risk: 'c',
    args, receivedAt: Date.now(),
  }
}

describe('ApprovalCard live view 缩略图', () => {
  it('computer_* 带坐标：显示缩略图 + 比例落点 + 坐标标注', async () => {
    const w = mount(ApprovalCard, { props: { approval: approval('computer_click', { x: 960, y: 540, display: 0 }) } })
    await flushPromises()
    expect(api.lastShot).toHaveBeenCalledWith('s1')
    expect(api.liveFrame).toHaveBeenCalledWith({ display: 0, maxWidth: 480 })
    expect(w.find('.ac-thumb img').attributes('src')).toBe('data:image/png;base64,BBB')
    // 960/1920=50%、540/1080=50%
    expect(w.get('.ac-dot').attributes('style')).toContain('left: 50%')
    expect(w.get('.ac-dot').attributes('style')).toContain('top: 50%')
    expect(w.get('.ac-coord').text()).toBe('(960, 540)')
  })

  it('computer_type 无坐标：无缩略图；非 computer 工具：不调 API', async () => {
    const w1 = mount(ApprovalCard, { props: { approval: approval('computer_type', { text: 'hi' }) } })
    await flushPromises()
    // 无 x/y：coord 为空 → isComputer false（不渲染缩略图块）
    expect(w1.find('.ac-thumb').exists()).toBe(false)

    api.lastShot.mockClear()
    const w2 = mount(ApprovalCard, { props: { approval: approval('bash', { cmd: 'ls' }) } })
    await flushPromises()
    expect(api.lastShot).not.toHaveBeenCalled()
    expect(w2.find('.ac-thumb').exists()).toBe(false)
  })

  it('lastShot 失败静默降级（无截图上下文的会话）', async () => {
    api.lastShot.mockRejectedValueOnce(new Error('no ctx'))
    const w = mount(ApprovalCard, { props: { approval: approval('computer_click', { x: 1, y: 2 }) } })
    await flushPromises()
    expect(w.find('.ac-thumb').exists()).toBe(false)
    // 审批主体不受影响
    expect(w.text()).toContain('computer_click')
  })
})
