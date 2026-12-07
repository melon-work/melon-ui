// 面板悬浮显示模式组件测试：
// 1. Left/Right/BottomPanel 的 floating prop → floating class（绝对定位 + 阴影由该 class 驱动）
// 2. SplitterHandle 悬浮定位：floatingSide/floatingOffset → 贴悬浮面板内缘的内联定位
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import LeftPanel from '@/components/LeftPanel.vue'
import RightPanel from '@/components/RightPanel.vue'
import BottomPanel from '@/components/BottomPanel.vue'
import SplitterHandle from '@/components/SplitterHandle.vue'

// 视图 id 用不存在的值：面板非 collapsed（尺寸 style 生效）但 viewDef 查不到，
// 渲染轻量 .empty 分支，避免挂载真实视图组件
describe('面板悬浮显示模式（floating class / 分割条悬浮定位）', () => {
  it('LeftPanel/RightPanel：floating 挂 class，宽度 style 保留', () => {
    const l = mount(LeftPanel, { props: { viewId: 'nonexistent', width: 300, floating: true } })
    expect(l.classes()).toContain('floating')
    expect(l.attributes('style')).toContain('width: 300px')

    const r = mount(RightPanel, { props: { viewId: 'nonexistent', width: 320, floating: true } })
    expect(r.classes()).toContain('floating')
    expect(r.attributes('style')).toContain('width: 320px')

    const off = mount(LeftPanel, { props: { viewId: 'nonexistent', width: 300 } })
    expect(off.classes()).not.toContain('floating')
  })

  it('BottomPanel：floating 挂 class，高度 style 保留；两侧全空仍 collapsed', () => {
    const b = mount(BottomPanel, { props: { leftViewId: 'nonexistent', rightViewId: null, height: 240, floating: true } })
    expect(b.classes()).toContain('floating')
    expect(b.classes()).not.toContain('collapsed')
    expect(b.attributes('style')).toContain('height: 240px')

    const collapsed = mount(BottomPanel, { props: { leftViewId: null, rightViewId: null, height: 240, floating: true } })
    expect(collapsed.classes()).toContain('collapsed')
  })

  it('SplitterHandle：floatingSide 定位贴悬浮面板内缘；不传则无悬浮 class 与内联定位', () => {
    const left = mount(SplitterHandle, {
      props: { direction: 'vertical', currentSize: 300, floatingSide: 'left', floatingOffset: 300 },
    })
    expect(left.attributes('style')).toContain('left: 300px')
    expect(left.classes()).toContain('floating')

    const right = mount(SplitterHandle, {
      props: { direction: 'vertical', currentSize: 320, floatingSide: 'right', floatingOffset: 320 },
    })
    expect(right.attributes('style')).toContain('right: 320px')

    const bottom = mount(SplitterHandle, {
      props: { direction: 'horizontal', currentSize: 240, floatingSide: 'bottom', floatingOffset: 240 },
    })
    expect(bottom.attributes('style')).toContain('bottom: 240px')

    const embedded = mount(SplitterHandle, { props: { direction: 'vertical', currentSize: 300 } })
    expect(embedded.attributes('style')).toBeUndefined()
    expect(embedded.classes()).not.toContain('floating')
  })
})
