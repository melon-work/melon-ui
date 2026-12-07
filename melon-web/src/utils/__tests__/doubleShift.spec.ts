import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createDoubleShiftDetector, DOUBLE_SHIFT_INTERVAL_MS } from '@/utils/doubleShift'

/** 构造 keydown 事件（jsdom KeyboardEvent；shift 默认 true 模拟按下 Shift 键自身的 keydown） */
function keydown(opts: Partial<KeyboardEventInit> = {}): KeyboardEvent {
  return new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true, ...opts })
}

describe('createDoubleShiftDetector', () => {
  beforeEach(() => vi.useFakeTimers({ now: 100_000 }))
  afterEach(() => vi.useRealTimers())

  it('窗口内两次裸 Shift 触发一次', () => {
    const onDoubleShift = vi.fn()
    const detect = createDoubleShiftDetector(onDoubleShift)
    expect(detect(keydown())).toBe(false)
    vi.advanceTimersByTime(100)
    expect(detect(keydown())).toBe(true)
    expect(onDoubleShift).toHaveBeenCalledTimes(1)
  })

  it('单次 Shift 不触发', () => {
    const onDoubleShift = vi.fn()
    const detect = createDoubleShiftDetector(onDoubleShift)
    detect(keydown())
    vi.advanceTimersByTime(DOUBLE_SHIFT_INTERVAL_MS + 1)
    expect(onDoubleShift).not.toHaveBeenCalled()
  })

  it('第二次超出窗口不触发（重新起算）', () => {
    const onDoubleShift = vi.fn()
    const detect = createDoubleShiftDetector(onDoubleShift)
    detect(keydown())
    vi.advanceTimersByTime(DOUBLE_SHIFT_INTERVAL_MS + 1)
    expect(detect(keydown())).toBe(false)
    vi.advanceTimersByTime(50)
    expect(detect(keydown())).toBe(true)
    expect(onDoubleShift).toHaveBeenCalledTimes(1)
  })

  it('中间夹其他按键打断计时', () => {
    const onDoubleShift = vi.fn()
    const detect = createDoubleShiftDetector(onDoubleShift)
    detect(keydown())
    vi.advanceTimersByTime(50)
    detect(keydown({ key: 'a' }))
    vi.advanceTimersByTime(50)
    expect(detect(keydown())).toBe(false)
    expect(onDoubleShift).not.toHaveBeenCalled()
  })

  it('组合键中的 Shift（Ctrl/Alt/Meta 伴随）打断计时且自身不计入', () => {
    const onDoubleShift = vi.fn()
    const detect = createDoubleShiftDetector(onDoubleShift)
    detect(keydown())
    vi.advanceTimersByTime(50)
    // Ctrl+Shift+N 的 Shift keydown：ctrlKey=true
    detect(keydown({ ctrlKey: true }))
    vi.advanceTimersByTime(50)
    expect(detect(keydown())).toBe(false)
    expect(onDoubleShift).not.toHaveBeenCalled()
  })

  it('按住产生的自动重复（repeat）不触发也不计入', () => {
    const onDoubleShift = vi.fn()
    const detect = createDoubleShiftDetector(onDoubleShift)
    detect(keydown())
    vi.advanceTimersByTime(50)
    detect(keydown({ repeat: true }))
    vi.advanceTimersByTime(50)
    expect(detect(keydown())).toBe(true)
    expect(onDoubleShift).toHaveBeenCalledTimes(1)
  })

  it('快速三连击只在第二击触发（第三击重新起算）', () => {
    const onDoubleShift = vi.fn()
    const detect = createDoubleShiftDetector(onDoubleShift)
    detect(keydown())
    vi.advanceTimersByTime(100)
    expect(detect(keydown())).toBe(true)
    vi.advanceTimersByTime(100)
    expect(detect(keydown())).toBe(false)
    expect(onDoubleShift).toHaveBeenCalledTimes(1)
  })

  it('自定义窗口生效', () => {
    const onDoubleShift = vi.fn()
    const detect = createDoubleShiftDetector(onDoubleShift, 1000)
    detect(keydown())
    vi.advanceTimersByTime(500)
    expect(detect(keydown())).toBe(true)
    expect(onDoubleShift).toHaveBeenCalledTimes(1)
  })
})
