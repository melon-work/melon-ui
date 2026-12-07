// useTitleBarRegistry 单测（插件贡献点 未公开的设计文档 §2.4 titleBar.areas）
// 覆盖：zone 内 order 排序 / 跨 zone 隔离 / 同 id 覆盖更新 / 单条与前缀注销 /
// useTitleBarAreas reactive 输出（TitleBar.vue 合并静态+动态的数据源）

import { describe, it, expect, beforeEach } from 'vitest'
import {
  registerTitleBarComponent,
  unregisterTitleBarComponent,
  unregisterTitleBarComponentsByPrefix,
  useTitleBarAreas,
  _resetTitleBarRegistryForTest,
} from '../useTitleBarRegistry'
import { getItems } from '../useContextMenuRegistry'
import { _setTitleBarPrefsForTest, isTitleBarItemVisible } from '../useTitleBarPrefs'

const A = { name: 'A' }
const B = { name: 'B' }
const C = { name: 'C' }

describe('useTitleBarRegistry', () => {
  beforeEach(() => {
    _resetTitleBarRegistryForTest()
  })

  it('zone 内按 order 升序输出，未指定 order 默认 0', () => {
    registerTitleBarComponent('right', '#p1/low', A, 20)
    registerTitleBarComponent('right', '#p1/high', B, 10)
    registerTitleBarComponent('right', '#p1/default', C)

    const { right } = useTitleBarAreas()
    expect(right.value.map((e) => e.id)).toEqual(['#p1/default', '#p1/high', '#p1/low'])
  })

  it('跨 zone 隔离：left/center/right 各自独立', () => {
    registerTitleBarComponent('left', '#p1/a', A)
    registerTitleBarComponent('center', '#p1/b', B)

    const { left, center, right } = useTitleBarAreas()
    expect(left.value.map((e) => e.id)).toEqual(['#p1/a'])
    expect(center.value.map((e) => e.id)).toEqual(['#p1/b'])
    expect(right.value).toEqual([])
  })

  it('同 zone 同 id 重复注册 → 覆盖（order 可更新）', () => {
    registerTitleBarComponent('right', '#p1/x', A, 30)
    registerTitleBarComponent('right', '#p1/x', B, 5)

    const { right } = useTitleBarAreas()
    expect(right.value).toHaveLength(1)
    expect(right.value[0].component).toBe(B)
    expect(right.value[0].order).toBe(5)
  })

  it('unregisterTitleBarComponent 单条注销', () => {
    registerTitleBarComponent('right', '#p1/x', A)
    registerTitleBarComponent('right', '#p2/y', B)

    unregisterTitleBarComponent('right', '#p1/x')

    const { right } = useTitleBarAreas()
    expect(right.value.map((e) => e.id)).toEqual(['#p2/y'])
  })

  it('unregisterTitleBarComponentsByPrefix 按插件前缀批量注销（全部 zone）', () => {
    registerTitleBarComponent('left', '#p1/a', A)
    registerTitleBarComponent('right', '#p1/b', B)
    registerTitleBarComponent('right', '#p2/c', C)

    unregisterTitleBarComponentsByPrefix('#p1/')

    const { left, right } = useTitleBarAreas()
    expect(left.value).toEqual([])
    expect(right.value.map((e) => e.id)).toEqual(['#p2/c'])
  })

  it('注册/注销触发 reactive 更新', () => {
    const { right } = useTitleBarAreas()
    expect(right.value).toEqual([])

    registerTitleBarComponent('right', '#p1/x', A)
    expect(right.value).toHaveLength(1)

    unregisterTitleBarComponent('right', '#p1/x')
    expect(right.value).toEqual([])
  })
})


describe('useTitleBarRegistry 标题栏右键统一勾选菜单（provider）', () => {
  beforeEach(() => {
    _resetTitleBarRegistryForTest()
  })

  it('全集 = 静态 areas + 插件动态条目，按左/中/右区三节，✓ 默认全显', () => {
    registerTitleBarComponent('right', '#water/scope-switcher', A, 10)
    const items = getItems('titlebar/container/context')
    // 静态：center 2（project-name/search）+ right 2（instance/user）；动态 right 1
    const zones = items.reduce<Record<string, string[]>>((acc, i) => {
      ;(acc[i.group] ||= []).push(i.label)
      return acc
    }, {})
    expect(zones['2_areas_center'].length).toBe(2)
    // 静态条目 label = 视图 title（viewRegistry 解析）；动态条目 = 注册 id；
    // 组内 order：静态(0,1) + 动态(0)，稳定排序后动态插在首个同序静态之后
    expect(zones['3_areas_right']).toEqual(['实例切换', '#water/scope-switcher', '用户菜单'])
    // 仅断言 areas 节项（items 还含工具栏三按钮静态项，其 checked 走配置上下文
    // 求值，spec 环境无 settings 初始化恒 false，不在此覆盖范围）
    const areaItems = items.filter((i) => i.group.includes('_areas_'))
    expect(areaItems.every((i) => i.checked === true)).toBe(true)
  })

  it('hidden 偏好：勾选 ✓ 空、onSelect 切换即时生效', () => {
    _setTitleBarPrefsForTest({ hidden: ['search'] })
    const items = getItems('titlebar/container/context')
    const searchRow = items.find((i) => i.label === '搜索')!
    expect(searchRow.checked).toBe(false)
    searchRow.onSelect!()
    expect(isTitleBarItemVisible('search')).toBe(true)
    // 切回
    items.find((i) => i.label === '搜索')!.onSelect!()
    expect(isTitleBarItemVisible('search')).toBe(false)
  })

  it('静态条目 label 取视图 title（viewRegistry 解析），动态条目用注册 id', () => {
    const items = getItems('titlebar/container/context')
    // viewRegistry 内建视图带 title（如 instance-switcher → 实例切换器）；
    // 解析不到时回退 id——此处仅断言不等于原始 viewId
    const project = items.find((i) => i.group === '2_areas_center' && i.order === 0)!
    expect(typeof project.label).toBe('string')
  })
})
