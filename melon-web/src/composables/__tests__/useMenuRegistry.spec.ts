// useMenuRegistry 单测（插件贡献点 未公开的设计文档 §2.4）
// 覆盖：
// 1. 无贡献时 mergedMenus/mergedToolbar 恒等于 title-bar.json 静态配置
// 2. 宿主菜单贡献：静态项后追加分隔线 + 插件组（group 字母序，无 group 最前）
// 3. 专属一级菜单：插「帮助」前，按注册顺序，空项不渲染
// 4. removeContribution 对称移除
// 5. setContributionDisabled 置灰（菜单项 + 工具栏项）
// 6. 工具栏合并：静态在前，插件项 order 混排

import { describe, it, expect, beforeEach } from 'vitest'
import config from '@/config/title-bar.json'
import {
  mergedMenus,
  mergedToolbar,
  addContribution,
  removeContribution,
  setContributionDisabled,
  _resetMenuRegistryForTest,
} from '../useMenuRegistry'

const P1 = '#plugin-alpha'
const P2 = '#plugin-beta'

beforeEach(() => {
  _resetMenuRegistryForTest()
})

describe('useMenuRegistry 静态基线', () => {
  it('无贡献时 mergedMenus 恒等于 title-bar.json 静态菜单', () => {
    const labels = mergedMenus.value.map((g) => g.label)
    expect(labels).toEqual(config.menus.map((g) => g.label))
    // 项数一致（无追加）
    mergedMenus.value.forEach((g, i) => {
      expect(g.items.length).toBe(config.menus[i].items.length)
    })
  })

  it('无贡献时 mergedToolbar 恒等于静态工具栏', () => {
    expect(mergedToolbar.value.map((t) => t.action)).toEqual(
      config.toolbar.map((t) => t.action),
    )
  })
})

describe('useMenuRegistry 宿主菜单贡献', () => {
  it('贡献项追加在静态项后：分隔线 + group 字母序分组（无 group 最前）', () => {
    addContribution(P1, {
      menus: {
        tools: [
          { label: 'Zeta 命令', action: `cmd:${P1}/zeta`, group: 'zeta' },
          { label: '裸命令', action: `cmd:${P1}/bare` },
          { label: 'Alpha 命令', action: `cmd:${P1}/alpha`, group: 'alpha' },
        ],
      },
    })

    const tools = mergedMenus.value.find((g) => g.id === 'tools')!
    const staticCount = config.menus.find((g) => g.id === 'tools')!.items.length
    const items = tools.items

    // 静态项数不变，追加 = 3 条分隔线（前置 1 + 组间 2）+ 3 个贡献项
    expect(items.length).toBe(staticCount + 3 + 3)
    expect(items[staticCount].separator).toBe(true)
    // 无 group 最前
    expect(items[staticCount + 1].label).toBe('裸命令')
    // 组间分隔线
    expect(items[staticCount + 2].separator).toBe(true)
    // group 字母序：alpha 在 zeta 前
    expect(items[staticCount + 3].label).toBe('Alpha 命令')
    expect(items[staticCount + 4].separator).toBe(true)
    expect(items[staticCount + 5].label).toBe('Zeta 命令')
  })

  it('多插件对同一宿主菜单的贡献按 group 聚合', () => {
    addContribution(P1, { menus: { tools: [{ label: 'A1', action: 'cmd:a/1', group: 'g' }] } })
    addContribution(P2, { menus: { tools: [{ label: 'B1', action: 'cmd:b/1', group: 'g' }] } })

    const tools = mergedMenus.value.find((g) => g.id === 'tools')!
    const labels = tools.items.map((i) => i.label)
    expect(labels).toContain('A1')
    expect(labels).toContain('B1')
  })

  it('removeContribution 后恢复静态', () => {
    addContribution(P1, { menus: { tools: [{ label: 'A1', action: 'cmd:a/1' }] } })
    removeContribution(P1)

    const tools = mergedMenus.value.find((g) => g.id === 'tools')!
    expect(tools.items.length).toBe(config.menus.find((g) => g.id === 'tools')!.items.length)
  })
})

describe('useMenuRegistry 专属一级菜单（$self）', () => {
  it('插在「帮助」之前', () => {
    addContribution(P1, {
      topMenu: { title: 'AI', items: [{ label: '新建会话', action: `cmd:${P1}/newSession` }] },
    })

    const labels = mergedMenus.value.map((g) => g.label)
    const aiIdx = labels.indexOf('AI')
    const helpIdx = labels.indexOf('帮助')
    expect(aiIdx).toBeGreaterThan(-1)
    expect(helpIdx).toBeGreaterThan(-1)
    expect(aiIdx).toBe(helpIdx - 1)
  })

  it('多插件一级菜单按注册顺序排列', () => {
    addContribution(P1, { topMenu: { title: 'Alpha', items: [{ label: 'x', action: 'cmd:a/x' }] } })
    addContribution(P2, { topMenu: { title: 'Beta', items: [{ label: 'y', action: 'cmd:b/y' }] } })

    const labels = mergedMenus.value.map((g) => g.label)
    expect(labels.indexOf('Alpha')).toBeLessThan(labels.indexOf('Beta'))
    expect(labels.indexOf('Beta')).toBe(labels.indexOf('帮助') - 1)
  })

  it('空 items 的一级菜单不渲染（内容驱动）', () => {
    addContribution(P1, { topMenu: { title: 'AI', items: [] } })
    expect(mergedMenus.value.map((g) => g.label)).not.toContain('AI')
  })

  it('Unloaded（removeContribution）后一级菜单消失', () => {
    addContribution(P1, { topMenu: { title: 'AI', items: [{ label: 'x', action: 'cmd:a/x' }] } })
    removeContribution(P1)
    expect(mergedMenus.value.map((g) => g.label)).not.toContain('AI')
  })
})

describe('useMenuRegistry 置灰（Stopped/Error）', () => {
  it('setContributionDisabled(true)：该插件菜单项与工具栏项置灰；恢复后取消', () => {
    addContribution(P1, {
      menus: { tools: [{ label: 'A1', action: 'cmd:a/1' }] },
      toolbar: [{ icon: '▶', title: 'Run', action: 'cmd:a/run' }],
    })

    setContributionDisabled(P1, true)
    const tools = mergedMenus.value.find((g) => g.id === 'tools')!
    const contribItem = tools.items.find((i) => i.label === 'A1')!
    expect(contribItem.disabled).toBe(true)
    const tbItem = mergedToolbar.value.find((t) => t.action === 'cmd:a/run')!
    expect(tbItem.disabled).toBe(true)

    setContributionDisabled(P1, false)
    const tools2 = mergedMenus.value.find((g) => g.id === 'tools')!
    expect(tools2.items.find((i) => i.label === 'A1')!.disabled).toBe(false)
    expect(mergedToolbar.value.find((t) => t.action === 'cmd:a/run')!.disabled).toBe(false)
  })

  it('静态项不受插件置灰影响', () => {
    addContribution(P1, { menus: { tools: [{ label: 'A1', action: 'cmd:a/1' }] } })
    setContributionDisabled(P1, true)

    const tools = mergedMenus.value.find((g) => g.id === 'tools')!
    const staticItem = tools.items.find((i) => i.label === '设置')!
    expect(staticItem.disabled).toBeUndefined()
  })
})

describe('useMenuRegistry 工具栏合并', () => {
  it('静态项在前，插件项按 order 混排追加', () => {
    addContribution(P1, {
      toolbar: [
        { icon: '🔵', title: 'B', action: 'cmd:a/b', order: 20 },
        { icon: '🔴', title: 'A', action: 'cmd:a/a', order: 10 },
      ],
    })

    const toolbar = mergedToolbar.value
    const staticCount = config.toolbar.length
    expect(toolbar.length).toBe(staticCount + 2)
    // 静态在前
    expect(toolbar[staticCount - 1].action).toBe(config.toolbar[staticCount - 1].action)
    // 插件项 order 升序
    expect(toolbar[staticCount].title).toBe('A')
    expect(toolbar[staticCount + 1].title).toBe('B')
  })
})
