import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { usePanelResize, type PanelResizeContext } from '@/composables/usePanelResize'

// 面板尺寸策略单测：取值链（localStorage 用户记忆 > panelSize 声明 > 面板默认值）、
// 上限 clamp（容器 − 对侧面板 − MainArea 最小值，固定 150/100）、
// 双击重置清 storage 回预设、拖拽结束落 storage、bottom 双槽取 max。

const PREFIX = 'melon:panelSize:v1:'

function makeCtx(over: Partial<PanelResizeContext> = {}): PanelResizeContext {
  return {
    getSlotViewKeys: (slot) => [`${slot}-view`],
    getPreferredSize: () => undefined,
    getContainerSize: () => ({ width: 1200, height: 800 }),
    getOtherPanelWidth: () => 0,
    ...over,
  }
}

describe('usePanelResize（按 槽位:视图 尺寸记忆 + localStorage）', () => {
  beforeEach(() => {
    localStorage.clear()
    // jsdom 默认未启用 pretendToBeVisual，rAF 桩为立即执行（拖拽路径依赖）
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('applyViewSize 取值链终点：无记忆无声明 → 面板默认值（260/280/220）', () => {
    const p = usePanelResize(makeCtx())
    p.applyViewSize('left')
    p.applyViewSize('right')
    p.applyViewSize('bottom')
    expect(p.leftWidth.value).toBe(260)
    expect(p.rightWidth.value).toBe(280)
    expect(p.bottomHeight.value).toBe(220)
  })

  it('applyViewSize：panelSize 声明生效——left/right 取 width、bottom 取 height', () => {
    const p = usePanelResize(
      makeCtx({
        getPreferredSize: (k) =>
          k === 'left-view' ? { width: 400 } : k === 'right-view' ? { width: 320, height: 999 } : { height: 300 },
      }),
    )
    p.applyViewSize('left')
    p.applyViewSize('right')
    p.applyViewSize('bottom')
    expect(p.leftWidth.value).toBe(400)
    expect(p.rightWidth.value).toBe(320)
    expect(p.bottomHeight.value).toBe(300) // bottom 只看 height，width 声明不参与
  })

  it('applyViewSize：localStorage 用户记忆优先于 panelSize 声明', () => {
    localStorage.setItem(`${PREFIX}left:left-view`, '500')
    const p = usePanelResize(
      makeCtx({ getPreferredSize: () => ({ width: 400 }) }),
    )
    p.applyViewSize('left')
    expect(p.leftWidth.value).toBe(500)
  })

  it('applyViewSize 恒 clamp：声明超 容器−对侧面板−150/100 时封顶；低于 min 时托底', () => {
    // 容器 1200、对侧 300 → left/right 上限 750；容器高 800 → bottom 上限 700
    const p = usePanelResize(
      makeCtx({
        getPreferredSize: (k) =>
          k === 'left-view' ? { width: 900 } : k === 'right-view' ? { width: 50 } : { height: 999 },
        getOtherPanelWidth: (slot) => (slot === 'bottom' ? 0 : 300),
      }),
    )
    p.applyViewSize('left')
    p.applyViewSize('right')
    p.applyViewSize('bottom')
    expect(p.leftWidth.value).toBe(750)
    expect(p.rightWidth.value).toBe(150) // min 150 托底（声明 50 不允许缩到不可用）
    expect(p.bottomHeight.value).toBe(700)
  })

  it('applyViewSize bottom 双槽：取各活跃视图目标值的 max（两边内容都要放得下）', () => {
    localStorage.setItem(`${PREFIX}bottom:problems`, '400')
    const p = usePanelResize(
      makeCtx({
        getSlotViewKeys: (slot) => (slot === 'bottom' ? ['terminal', 'problems'] : [`${slot}-view`]),
        getPreferredSize: (k) => (k === 'terminal' ? { height: 200 } : undefined),
      }),
    )
    p.applyViewSize('bottom') // terminal 200 vs problems 记忆 400 → 400
    expect(p.bottomHeight.value).toBe(400)
  })

  it('拖拽改变尺寸后按活跃视图落 localStorage；纯点击（无 move）不落', () => {
    const p = usePanelResize(makeCtx())
    // 纯点击：mousedown 后直接 mouseup
    p.startResize('left', 100, 0, 1200, 800, 0)
    window.dispatchEvent(new MouseEvent('mouseup'))
    expect(localStorage.getItem(`${PREFIX}left:left-view`)).toBeNull()

    // 真实拖拽：右移 340 → 260 + 340 = 600
    p.startResize('left', 100, 0, 1200, 800, 0)
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 440, clientY: 0 }))
    window.dispatchEvent(new MouseEvent('mouseup'))
    expect(p.leftWidth.value).toBe(600)
    expect(localStorage.getItem(`${PREFIX}left:left-view`)).toBe('600')
  })

  it('resetToDefault：回到当前视图预设（panelSize ?? 默认值）并清除其 localStorage 记忆', () => {
    localStorage.setItem(`${PREFIX}left:left-view`, '700')
    const p = usePanelResize(makeCtx({ getPreferredSize: () => ({ width: 360 }) }))
    p.applyViewSize('left')
    expect(p.leftWidth.value).toBe(700) // 记忆生效

    p.resetToDefault('left')
    expect(p.leftWidth.value).toBe(360) // 回到视图预设
    expect(localStorage.getItem(`${PREFIX}left:left-view`)).toBeNull() // 记忆已清，预设恒可达

    // 清记忆后再次打开回到声明值，而非旧的手调值
    p.applyViewSize('left')
    expect(p.leftWidth.value).toBe(360)
  })

  it('resetToDefault：无声明视图回到面板默认值；bottom 双槽取预设 max', () => {
    localStorage.setItem(`${PREFIX}bottom:terminal`, '500')
    const p = usePanelResize(
      makeCtx({
        getSlotViewKeys: (slot) => (slot === 'bottom' ? ['terminal', 'problems'] : [`${slot}-view`]),
        getPreferredSize: (k) => (k === 'terminal' ? { height: 260 } : undefined), // problems 无声明
      }),
    )
    p.resetToDefault('bottom')
    expect(p.bottomHeight.value).toBe(260) // max(260, 默认220) = 260
    expect(localStorage.getItem(`${PREFIX}bottom:terminal`)).toBeNull()
    expect(localStorage.getItem(`${PREFIX}bottom:problems`)).toBeNull() // 双槽两边记忆都清
  })
})
