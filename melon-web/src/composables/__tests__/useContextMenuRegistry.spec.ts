import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// useEventBus 是 useCommandRegistry 的依赖（经 getCommand 拉入），mock 隔离真实总线
vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: vi.fn(),
  on: vi.fn(() => vi.fn()),
  emit: vi.fn(),
}))

import {
  addContribution,
  removeContribution,
  setContributionDisabled,
  getItems,
  isKnownLocation,
  registerItemsProvider,
  unregisterItemsProvider,
  _resetContextMenuRegistryForTest,
} from '../useContextMenuRegistry'
import { registerCommand, unregisterCommand } from '@/composables/useCommandRegistry'
import { addContribution as addCtxContribution } from '../useContextMenuRegistry'
import { setContext, _resetContextKeysForTest } from '@/composables/useContextKeys'
import { mirrorDomainValues, _resetSettingsContextForTest } from '@/composables/settings-context'
// 注册 layout/appearance 域：configContextKeys 白名单枚举依赖（builtin-settings loader）
import '../builtin-settings'

/** 测试命令注册（getItems 从 CommandRegistry 解析 label/icon/shortcut） */
function declareCommands(defs: { id: string; label: string; shortcut?: string }[]) {
  for (const d of defs) {
    registerCommand({
      id: d.id,
      label: d.label,
      handlerType: 'action',
      shortcut: d.shortcut,
      source: 'test',
    })
  }
  return () => defs.forEach((d) => unregisterCommand(d.id))
}

let cleanups: (() => void)[] = []

beforeEach(() => {
  _resetContextMenuRegistryForTest()
  _resetContextKeysForTest()
  _resetSettingsContextForTest()
  cleanups = []
})

afterEach(() => {
  cleanups.forEach((off) => off())
  cleanups = []
})

describe('useContextMenuRegistry', () => {
  describe('location key 空间', () => {
    it('静态 JSON key / 宿主面固定清单 / 已注册视图 pattern 均已知', () => {
      expect(isKnownLocation('editor/tab/context')).toBe(true)
      expect(isKnownLocation('panel/header/context')).toBe(true)
      expect(isKnownLocation('statusbar/item/context')).toBe(true)
      expect(isKnownLocation('activitybar/left/item/context')).toBe(true)
      expect(isKnownLocation('view/project-panel/item/context')).toBe(true) // views.json 注册视图
      expect(isKnownLocation('view/project-panel/context')).toBe(true)
    })

    it('未知 location：任意字符串 / 未注册视图 / 错误 pattern', () => {
      expect(isKnownLocation('menu/whatever')).toBe(false)
      expect(isKnownLocation('view/not-registered-view/item/context')).toBe(false)
      expect(isKnownLocation('view/project-panel/foo/context')).toBe(false)
      expect(isKnownLocation('editor/tab')).toBe(false)
    })
  })

  describe('三源合并与排序', () => {
    it('静态项 + 插件贡献 + 动态项合并；group 字母序 + 组内 order；组边界由渲染层画分隔线', () => {
      const off = declareCommands([
        { id: 'cmdA', label: 'A' },
        { id: 'cmdB', label: 'B' },
        { id: 'cmdP', label: 'P' },
      ])
      cleanups.push(off)
      addContribution('plugin-x', {
        'editor/tab/context': [{ command: 'cmdP', group: '0_close', order: 2 }],
      })

      const items = getItems('editor/tab/context', [
        { label: '动态项', onSelect: () => {}, group: '1_clipboard', order: 1 },
      ])

      // 0_close 组内：插件 cmdP（显式 order 2）< 静态 closeTab（缺省 order 50）；
      // 1_clipboard 组内：动态项（order 1）< 静态 copyTabPath（缺省 order 50）；
      // tabCount 未设置 → closeOtherTabs/closeRightTabs（when tabCount > 1）隐藏
      const closeGroup = items.filter((i) => i.group === '0_close')
      expect(closeGroup.map((i) => i.label)).toEqual(['P', '关闭标签页'])
      expect(items.map((i) => i.label)).toEqual(['P', '关闭标签页', '动态项', '复制标签页文件路径'])
    })

    it('无 group 的声明/动态项归末组 9_plugins 沉底', () => {
      const off = declareCommands([{ id: 'cmdN', label: 'N' }])
      cleanups.push(off)
      addContribution('plugin-x', { 'view/ai-sessions/item/context': [{ command: 'cmdN' }] })

      const items = getItems('view/ai-sessions/item/context', [
        { label: '动态无组', onSelect: () => {} },
      ])
      expect(items[items.length - 2].group).toBe('9_plugins') // 插件声明项
      expect(items[items.length - 1].group).toBe('9_plugins') // 动态项
      expect(items[0].group).not.toBe('9_plugins') // 静态项在前
    })

    it('动态项与声明项同一 group/order 命名空间混排', () => {
      // 批1 迁移后 water 会话菜单来自插件贡献（静态 context-menus.json 已删）
      const off = declareCommands([
        { id: 'renameWater', label: '重命名会话' },
        { id: 'forkWater', label: '⎇ 分叉新会话' },
        { id: 'deleteWater', label: '删除会话' },
      ])
      cleanups.push(off)
      addContribution('plugin-water', {
        'view/water-sessions/item/context': [
          { command: 'renameWater', group: '0_modify' },
          { command: 'forkWater', group: '1_session' },
          { command: 'deleteWater', group: '2_danger' },
        ],
      })
      const items = getItems('view/water-sessions/item/context', [
        { label: '插在分叉前', onSelect: () => {}, group: '1_session', order: 0 },
      ])
      expect(items.map((i) => i.label)).toEqual(['重命名会话', '插在分叉前', '⎇ 分叉新会话', '删除会话'])
    })
  })

  describe('command 解析', () => {
    it('label/shortcut 单源于 CommandRegistry', () => {
      const off = declareCommands([{ id: 'cmdS', label: '有快捷键', shortcut: 'Ctrl+K' }])
      cleanups.push(off)
      addContribution('plugin-x', { 'statusbar/item/context': [{ command: 'cmdS' }] })
      const [item] = getItems('statusbar/item/context')
      expect(item.label).toBe('有快捷键')
      expect(item.shortcut).toBe('Ctrl+K')
    })

    it('command 未注册 → warn 跳过该项', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      addContribution('plugin-x', { 'statusbar/item/context': [{ command: 'no-such-cmd' }] })
      const items = getItems('statusbar/item/context')
      expect(items).toEqual([])
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('no-such-cmd'))
      warn.mockRestore()
    })
  })

  describe('when 过滤（打开瞬间求值）', () => {
    it('when 命中显示 / 不命中隐藏；空 when 直过', () => {
      setContext('tabCount', 1)
      const items = getItems('editor/tab/context')
      // tabCount=1：closeOtherTabs/closeRightTabs（when tabCount > 1）隐藏
      expect(items.map((i) => i.command)).toEqual(['closeTab', 'copyTabPath'])

      setContext('tabCount', 3)
      expect(getItems('editor/tab/context').map((i) => i.command)).toEqual([
        'closeTab',
        'closeOtherTabs',
        'closeRightTabs',
        'copyTabPath',
      ])
    })

    it('解析失败的 when 恒 false（项隐藏）', () => {
      const off = declareCommands([{ id: 'cmdBad', label: '坏表达式' }])
      cleanups.push(off)
      addContribution('plugin-x', {
        'statusbar/item/context': [{ command: 'cmdBad', when: 'a && &&' }],
      })
      expect(getItems('statusbar/item/context')).toEqual([])
    })

    it('键快照定格：getItems 后键变化不影响已返回列表（下次调用重新求值）', () => {
      setContext('tabCount', 3)
      const first = getItems('editor/tab/context')
      setContext('tabCount', 1)
      expect(first).toHaveLength(4) // 定格
      expect(getItems('editor/tab/context')).toHaveLength(2) // 重新求值
    })
  })

  describe('插件贡献', () => {
    it('未知 locationId → warn 跳过整 key', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const off = declareCommands([{ id: 'cmdK', label: 'K' }])
      cleanups.push(off)
      addContribution('plugin-x', {
        'menu/not-exist': [{ command: 'cmdK' }],
        'view/not-registered/item/context': [{ command: 'cmdK' }],
      })
      expect(warn).toHaveBeenCalledTimes(2)
      warn.mockRestore()
    })

    it('when 引用未知键（非内建/非配置）→ 静态检查 warn（不拒绝，恒 false 已安全）', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const off = declareCommands([{ id: 'cmdK', label: 'K' }])
      cleanups.push(off)
      addContribution('plugin-x', {
        'statusbar/item/context': [{ command: 'cmdK', when: 'pluginPrivate == 2' }],
      })
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('未知上下文键'))
      // 内建键引用不 warn
      warn.mockClear()
      addContribution('plugin-y', {
        'statusbar/item/context': [{ command: 'cmdK', when: 'tabCount > 0' }],
      })
      expect(warn).not.toHaveBeenCalled()
      warn.mockRestore()
    })

    it('when 引用配置键 ${domain}.${field}（白名单 v2 扩展）不 warn', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const off = declareCommands([{ id: 'cmdK', label: 'K' }])
      cleanups.push(off)
      addContribution('plugin-z', {
        'statusbar/item/context': [
          // layout 域由 builtin-settings loader 注册（本 spec 模块图内）
          { command: 'cmdK', when: "layout.panelLeftDisplayMode == 'embedded'", checked: 'isGitRepo' },
        ],
      })
      expect(warn).not.toHaveBeenCalled()
      warn.mockRestore()
    })

    it('Stopped 置灰：贡献项保留但 disabled；恢复 Running 解除', () => {
      const off = declareCommands([{ id: 'cmdD', label: 'D' }])
      cleanups.push(off)
      addContribution('plugin-x', { 'statusbar/item/context': [{ command: 'cmdD' }] })
      expect(getItems('statusbar/item/context')[0].disabled).toBe(false)

      setContributionDisabled('plugin-x', true)
      expect(getItems('statusbar/item/context')[0].disabled).toBe(true)

      setContributionDisabled('plugin-x', false)
      expect(getItems('statusbar/item/context')[0].disabled).toBe(false)
    })

    it('removeContribution 注销（Unloaded 对称移除）', () => {
      const off = declareCommands([{ id: 'cmdR', label: 'R' }])
      cleanups.push(off)
      addContribution('plugin-x', { 'statusbar/item/context': [{ command: 'cmdR' }] })
      expect(getItems('statusbar/item/context')).toHaveLength(1)
      removeContribution('plugin-x')
      expect(getItems('statusbar/item/context')).toEqual([])
    })

    it('多插件按注册序合并', () => {
      const off = declareCommands([
        { id: 'cmdP1', label: 'P1' },
        { id: 'cmdP2', label: 'P2' },
      ])
      cleanups.push(off)
      addContribution('plugin-a', { 'statusbar/item/context': [{ command: 'cmdP1' }] })
      addContribution('plugin-b', { 'statusbar/item/context': [{ command: 'cmdP2' }] })
      expect(getItems('statusbar/item/context').map((i) => i.label)).toEqual(['P1', 'P2'])
    })
  })

  describe('未知静态 location 的 getItems', () => {
    it('返回空数组（openMenu 空菜单抑制生效）', () => {
      expect(getItems('menu/whatever')).toEqual([])
    })
  })

  describe('checked 勾选态（打开瞬间对合并快照求值）', () => {
    it('checked 表达式可引用配置上下文键 ${domain}.${field}；true → checked', () => {
      const off = declareCommands([{ id: 'cmdChk', label: '勾选' }])
      cleanups.push(off)
      mirrorDomainValues('layout', { panelLeftDisplayMode: 'floating' })
      addContribution('plugin-x', {
        'statusbar/item/context': [
          { command: 'cmdChk', checked: "layout.panelLeftDisplayMode == 'floating'" },
        ],
      })
      const [item] = getItems('statusbar/item/context')
      expect(item.checked).toBe(true)
    })

    it('求值 false / 未声明 checked → false / undefined（渲染层不画 ✓）', () => {
      const off = declareCommands([
        { id: 'cmdOff', label: '关' },
        { id: 'cmdPlain', label: '无声明' },
      ])
      cleanups.push(off)
      addContribution('plugin-x', {
        'statusbar/item/context': [
          { command: 'cmdOff', checked: "layout.panelRightDisplayMode == 'floating'" },
          { command: 'cmdPlain' },
        ],
      })
      const items = getItems('statusbar/item/context')
      expect(items[0].checked).toBe(false)
      expect(items[1].checked).toBeUndefined()
    })

    it('动态项 checked 布尔直接透传（不走表达式）', () => {
      const items = getItems('statusbar/item/context', [
        { label: '动态勾选', checked: true, onSelect: () => {} },
        { label: '动态未勾', checked: false, onSelect: () => {} },
      ])
      expect(items[0].checked).toBe(true)
      expect(items[1].checked).toBe(false)
    })
  })
})


describe('ContextMenuRegistry provider 注册表（宿主动态项供给）', () => {
  it('registerItemsProvider：供给项并入 getItems，缺省组/序与动态项一致', () => {
    registerItemsProvider('statusbar/container/context', () => [
      { label: '勾选项', checked: true, onSelect: () => {} },
      { label: '普通项', onSelect: () => {} },
    ])
    const items = getItems('statusbar/container/context')
    expect(items.map((i) => i.label)).toEqual(['勾选项', '普通项'])
    expect(items[0].checked).toBe(true)
    expect(items[0].group).toBe('9_plugins')
    expect(items[0].order).toBe(50)
  })

  it('异常 provider 隔离：单个失败跳过自身，其余正常并入', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    registerItemsProvider('statusbar/container/context', () => {
      throw new Error('boom')
    })
    registerItemsProvider('statusbar/container/context', () => [
      { label: '好项', onSelect: () => {} },
    ])
    const items = getItems('statusbar/container/context')
    expect(items.map((i) => i.label)).toEqual(['好项'])
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('幂等：同引用重复注册不产生重复项', () => {
    const provider = () => [{ label: '唯一', onSelect: () => {} }]
    registerItemsProvider('statusbar/container/context', provider)
    registerItemsProvider('statusbar/container/context', provider)
    expect(getItems('statusbar/container/context').length).toBe(1)
  })

  it('unregisterItemsProvider 对称移除', () => {
    const provider = () => [{ label: '临时', onSelect: () => {} }]
    registerItemsProvider('statusbar/container/context', provider)
    unregisterItemsProvider('statusbar/container/context', provider)
    expect(getItems('statusbar/container/context')).toEqual([])
  })

  it('容器级新 location 进宿主面（isKnownLocation 对插件开放）', () => {
    for (const loc of [
      'titlebar/container/context',
      'activitybar/left/container/context',
      'activitybar/right/container/context',
      'statusbar/container/context',
    ]) {
      expect(isKnownLocation(loc)).toBe(true)
    }
  })
})


describe('ContextMenuRegistry 菜单目标上下文（menuTargetId/menuTargetSide）', () => {
  it('menuArgs 派生键注入 when 求值：targetId 匹配才出现', () => {
    cleanups.push(
      declareCommands([{ id: 'test.target-cmd', label: '目标操作' }]),
    )
    addCtxContribution('#p-target', {
      'activitybar/left/item/context': [
        { command: 'test.target-cmd', when: "menuTargetId == 'water-sessions'" },
      ],
    })
    // 无 args：menuTargetId 未定义 → when 恒 false → 项被过滤
    expect(getItems('activitybar/left/item/context')).toEqual([])
    // 匹配目标：项出现
    const hit = getItems('activitybar/left/item/context', undefined, { targetId: 'water-sessions', side: 'left' })
    expect(hit.map((i) => i.label)).toEqual(['目标操作'])
    // 不匹配目标：过滤
    const miss = getItems('activitybar/left/item/context', undefined, { targetId: 'projects' })
    expect(miss).toEqual([])
  })

  it('menuTargetSide 同源派生（args.side）；itemKey/id 兼容作 targetId', () => {
    cleanups.push(declareCommands([{ id: 'test.side-cmd', label: '侧操作' }]))
    addCtxContribution('#p-side', {
      'activitybar/right/item/context': [
        { command: 'test.side-cmd', when: "menuTargetSide == 'right' && menuTargetId == 'git'" },
      ],
    })
    expect(
      getItems('activitybar/right/item/context', undefined, { itemKey: 'git', side: 'right' }).length,
    ).toBe(1)
    expect(getItems('activitybar/right/item/context', undefined, { id: 'git', side: 'right' }).length).toBe(1)
    expect(getItems('activitybar/right/item/context', undefined, { targetId: 'git', side: 'left' })).toEqual([])
  })

  it('provider 收到 menuArgs 入参', () => {
    let received: Record<string, unknown> | undefined
    registerItemsProvider('statusbar/container/context', (args) => {
      received = args
      return []
    })
    getItems('statusbar/container/context', undefined, { targetId: 'git-branch' })
    expect(received).toEqual({ targetId: 'git-branch' })
  })
})
