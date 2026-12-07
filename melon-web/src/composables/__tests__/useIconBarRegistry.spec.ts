// useIconBarRegistry 单测（插件贡献点 未公开的设计文档 §2.3）
// 覆盖：
// 1. 无贡献时 mergedLeftBar/mergedRightBar 恒等于静态 config
// 2. 贡献合并：静态组在前，插件项按 order 升序追加
// 3. removeIconBarContribution 对称移除
// 4. setIconBarDisabled 置灰与恢复
// 5. left/right 两栏互不影响

import { describe, it, expect, beforeEach } from 'vitest'
import leftConfig from '@/config/left-icon-bar.json'
import rightConfig from '@/config/right-icon-bar.json'
import {
  mergedLeftBar,
  mergedRightBar,
  addIconBarContribution,
  removeIconBarContribution,
  setIconBarDisabled,
  _resetIconBarRegistryForTest,
} from '../useIconBarRegistry'
import { _setActivityBarPrefsForTest } from '../useActivityBarPrefs'
import { getItems } from '../useContextMenuRegistry'

const P1 = '#plugin-alpha'
const P2 = '#plugin-beta'

beforeEach(() => {
  _resetIconBarRegistryForTest()
})

describe('useIconBarRegistry 静态基线', () => {
  it('无贡献时合并输出恒等于静态 config', () => {
    expect(mergedLeftBar.value.top.map((i) => i.title)).toEqual(
      leftConfig.top.map((i) => i.title),
    )
    expect(mergedLeftBar.value.bottom.map((i) => i.title)).toEqual(
      leftConfig.bottom.map((i) => i.title),
    )
    expect(mergedRightBar.value.top.map((i) => i.title)).toEqual(
      rightConfig.top.map((i) => i.title),
    )
  })
})

describe('useIconBarRegistry 贡献合并', () => {
  it('插件项追加在静态组后，按 order 升序', () => {
    addIconBarContribution(P1, {
      left: {
        top: [
          { icon: '🔵', title: 'B', action: 'view:b', order: 20 },
          { icon: '🔴', title: 'A', action: 'view:a', order: 10 },
        ],
        bottom: [{ icon: '⚙', title: 'C', action: 'cmd:c/ping' }],
      },
    })

    const top = mergedLeftBar.value.top
    expect(top.length).toBe(leftConfig.top.length + 2)
    expect(top[leftConfig.top.length].title).toBe('A')
    expect(top[leftConfig.top.length + 1].title).toBe('B')

    const bottom = mergedLeftBar.value.bottom
    expect(bottom.length).toBe(leftConfig.bottom.length + 1)
    expect(bottom[leftConfig.bottom.length].title).toBe('C')
    // key 命名空间隔离
    expect(top[leftConfig.top.length].key).toBe(`plugin-${P1}-view:a`)
  })

  it('多插件贡献：同组内按注册序追加', () => {
    addIconBarContribution(P1, { right: { top: [{ icon: '🅰', title: 'Alpha', action: 'view:a' }] } })
    addIconBarContribution(P2, { right: { top: [{ icon: '🅱', title: 'Beta', action: 'view:b' }] } })

    const top = mergedRightBar.value.top
    const titles = top.map((i) => i.title)
    expect(titles.indexOf('Alpha')).toBeLessThan(titles.indexOf('Beta'))
  })

  it('removeIconBarContribution 后恢复静态', () => {
    addIconBarContribution(P1, { left: { top: [{ icon: '🔴', title: 'A', action: 'view:a' }] } })
    removeIconBarContribution(P1)
    expect(mergedLeftBar.value.top.length).toBe(leftConfig.top.length)
  })
})

describe('useIconBarRegistry 置灰（Stopped/Error）', () => {
  it('setIconBarDisabled(true)：该插件图标置灰；恢复后取消；静态项不受影响', () => {
    addIconBarContribution(P1, { left: { top: [{ icon: '🔴', title: 'A', action: 'view:a' }] } })

    setIconBarDisabled(P1, true)
    const item = mergedLeftBar.value.top.find((i) => i.pluginId === P1)!
    expect(item.disabled).toBe(true)
    const staticItem = mergedLeftBar.value.top.find((i) => !i.pluginId)!
    expect(staticItem.disabled).toBeUndefined()

    setIconBarDisabled(P1, false)
    expect(mergedLeftBar.value.top.find((i) => i.pluginId === P1)!.disabled).toBe(false)
  })
})

describe('useIconBarRegistry 栏位隔离', () => {
  it('leftIconBar 贡献不影响 right 栏', () => {
    addIconBarContribution(P1, { left: { top: [{ icon: '🔴', title: 'A', action: 'view:a' }] } })
    expect(mergedRightBar.value.top.length).toBe(rightConfig.top.length)
  })
})

describe('useIconBarRegistry 稳定 id', () => {
  it('静态项输出声明 id；插件项缺省回退 action 串', () => {
    expect(mergedLeftBar.value.top[0].id).toBe('projects')
    addIconBarContribution(P1, { left: { top: [{ icon: '🔵', title: 'B', action: 'view:b', id: 'custom-id' }] } })
    const withFallback = mergedLeftBar.value.top[mergedLeftBar.value.top.length - 1]
    expect(withFallback.id).toBe('custom-id')
    removeIconBarContribution(P1)
    addIconBarContribution(P1, { left: { top: [{ icon: '🔵', title: 'B', action: 'view:b' }] } })
    const fallback = mergedLeftBar.value.top[mergedLeftBar.value.top.length - 1]
    expect(fallback.id).toBe('view:b')
  })

  it('输出项携带声明侧（declaredSide），静态/插件各归其位', () => {
    expect(mergedLeftBar.value.top.every((i) => i.declaredSide === 'left')).toBe(true)
    addIconBarContribution(P1, { right: { top: [{ icon: '🔴', title: 'A', action: 'view:a' }] } })
    expect(mergedRightBar.value.top.some((i) => i.declaredSide === 'right' && i.pluginId === P1)).toBe(true)
  })
})

describe('useIconBarRegistry 用户偏好消费（每侧显隐 + 组覆盖）', () => {
  it('隐藏本侧：visibility delta 从本侧输出移除，对侧不受影响', () => {
    _setActivityBarPrefsForTest({ visibility: { projects: { left: false } } })
    expect(mergedLeftBar.value.top.map((i) => i.id)).not.toContain('projects')
    expect(mergedRightBar.value.top.map((i) => i.id)).toEqual(rightConfig.top.map((i) => i.id!))
  })

  it('两侧同显：声明在左的项额外显示在右栏同组尾部（左栏保持默认）', () => {
    _setActivityBarPrefsForTest({ visibility: { projects: { right: true } } })
    const rightIds = mergedRightBar.value.top.map((i) => i.id)
    expect(rightIds[rightIds.length - 1]).toBe('projects')
    expect(mergedLeftBar.value.top.length).toBe(leftConfig.top.length)
  })

  it('跨侧移动：本侧 false + 对侧 true，声明项只出现在对侧', () => {
    _setActivityBarPrefsForTest({ visibility: { git: { right: false, left: true } } })
    expect(mergedRightBar.value.bottom.map((i) => i.id)).not.toContain('git')
    const leftBottom = mergedLeftBar.value.bottom.map((i) => i.id)
    expect(leftBottom[leftBottom.length - 1]).toBe('git')
  })

  it('组覆盖：bottom 条目上移 top 组（全局单值，本侧输出）', () => {
    _setActivityBarPrefsForTest({ groupOverrides: { terminal: 'top' } })
    expect(mergedLeftBar.value.top.map((i) => i.id)).toContain('terminal')
    expect(mergedLeftBar.value.bottom.map((i) => i.id)).not.toContain('terminal')
  })

  it('偏好可作用于插件贡献项（id 键控），跨侧显示追加对侧尾部', () => {
    addIconBarContribution(P1, { left: { top: [{ icon: '🔵', title: 'B', action: 'view:b', order: 5 }] } })
    _setActivityBarPrefsForTest({ visibility: { 'view:b': { right: true } } })
    expect(mergedLeftBar.value.top.some((i) => i.id === 'view:b')).toBe(true)
    const rightIds = mergedRightBar.value.top.map((i) => i.id)
    expect(rightIds[rightIds.length - 1]).toBe('view:b')
  })

  it('偏好引用不存在的 id 无副作用（插件卸载残留条目安全）', () => {
    _setActivityBarPrefsForTest({
      visibility: { ghost: { left: true } },
      groupOverrides: { ghost: 'top' },
    })
    expect(mergedLeftBar.value.top.length).toBe(leftConfig.top.length)
    expect(mergedLeftBar.value.bottom.length).toBe(leftConfig.bottom.length)
  })

  it('无偏好时输出与静态基线逐项一致（默认显隐=声明侧、组=声明组）', () => {
    expect(mergedLeftBar.value.top.map((i) => i.title)).toEqual(leftConfig.top.map((i) => i.title))
    expect(mergedLeftBar.value.bottom.map((i) => i.title)).toEqual(leftConfig.bottom.map((i) => i.title))
    expect(mergedRightBar.value.top.map((i) => i.title)).toEqual(rightConfig.top.map((i) => i.title))
    expect(mergedRightBar.value.bottom.map((i) => i.title)).toEqual(rightConfig.bottom.map((i) => i.title))
  })
})


describe('useIconBarRegistry 空白右键勾选菜单（provider）', () => {
  beforeEach(() => {
    _resetIconBarRegistryForTest()
  })

  it('左栏菜单 = 全集勾选列表（不按声明侧裁剪），按上下组两节展示', () => {
    const items = getItems('activitybar/left/container/context')
    // 全集 = 静态 12（左）+ 9（右）
    expect(items.length).toBe(21)
    const top = items.filter((i) => i.group === '0_top')
    const bottom = items.filter((i) => i.group === '1_bottom')
    expect(top.length).toBe(13) // 左 8 + 右 5
    expect(bottom.length).toBe(8) // 左 4 + 右 4
    // ✓ 默认态：声明在本侧 = 勾选，对侧 = 未勾选
    const projects = items.find((i) => i.label === '项目')!
    const structure = items.find((i) => i.label === '结构')!
    expect(projects.checked).toBe(true)
    expect(structure.checked).toBe(false)
  })

  it('onSelect 切换写 per-side 偏好：勾选对侧条目 → 对侧出现（两侧同显）', () => {
    const items = getItems('activitybar/left/container/context')
    const structure = items.find((i) => i.label === '结构')!
    structure.onSelect!()
    expect(mergedLeftBar.value.top.some((i) => i.id === 'structure')).toBe(true)
    // 右栏不受影响（仍默认显示）
    expect(mergedRightBar.value.top.some((i) => i.id === 'structure')).toBe(true)
  })

  it('onSelect 取消本侧条目 → 本侧消失；插件贡献项也在列表中', () => {
    addIconBarContribution(P1, { left: { top: [{ icon: '🔵', title: 'B', action: 'view:b' }] } })
    const items = getItems('activitybar/left/container/context')
    expect(items.length).toBe(22)
    const projects = items.find((i) => i.label === '项目')!
    projects.onSelect!()
    expect(mergedLeftBar.value.top.some((i) => i.id === 'projects')).toBe(false)
  })

  it('组覆盖偏好改变条目所属菜单节', () => {
    _setActivityBarPrefsForTest({ groupOverrides: { terminal: 'top' } })
    const items = getItems('activitybar/left/container/context')
    const terminal = items.find((i) => i.label === '终端')!
    expect(terminal.group).toBe('0_top')
  })
})


describe('useIconBarRegistry icon 右键动作菜单（provider）', () => {
  beforeEach(() => {
    _resetIconBarRegistryForTest()
  })

  it('按 targetId 供给三项动作（隐藏/移侧/移组），无 target 或未知 id 返回空', () => {
    expect(getItems('activitybar/left/item/context', undefined, { targetId: 'git', side: 'left' }).map((i) => i.label)).toEqual([
      '隐藏「Git」',
      '移到右栏（显示）',
      '移到上方组',
    ])
    expect(getItems('activitybar/left/item/context')).toEqual([])
    expect(getItems('activitybar/left/item/context', undefined, { targetId: 'ghost' })).toEqual([])
  })

  it('隐藏动作：本侧取消显示', () => {
    const items = getItems('activitybar/left/item/context', undefined, { targetId: 'projects', side: 'left' })
    items[0].onSelect!()
    expect(mergedLeftBar.value.top.some((i) => i.id === 'projects')).toBe(false)
  })

  it('移侧动作：本侧消失、对侧出现', () => {
    const items = getItems('activitybar/left/item/context', undefined, { targetId: 'terminal', side: 'left' })
    items[1].onSelect!()
    expect(mergedLeftBar.value.bottom.some((i) => i.id === 'terminal')).toBe(false)
    expect(mergedRightBar.value.bottom.some((i) => i.id === 'terminal')).toBe(true)
  })

  it('移组动作：组覆盖生效，动作标签随当前组翻转', () => {
    const first = getItems('activitybar/left/item/context', undefined, { targetId: 'terminal', side: 'left' })
    expect(first[2].label).toBe('移到上方组')
    first[2].onSelect!()
    expect(mergedLeftBar.value.top.some((i) => i.id === 'terminal')).toBe(true)
    const second = getItems('activitybar/left/item/context', undefined, { targetId: 'terminal', side: 'left' })
    expect(second[2].label).toBe('移到下方组')
  })
})
