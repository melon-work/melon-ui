// useLayout 单测（panelDisplayModes 派生 + toggle 唯一写入路径）
// 域声明经 builtin-settings loader 从 src/config/settings/layout.json 注册（JSON 化）
// useSettings mock 为共享实例：捕获 registerApply 注册的 apply 回调，供测试直接驱动状态刷新。
// toggle 竞态加固后判向前先 loadLayout 重读后端——mock loadDomain 返回 backendState，
// setDomain 模拟整体覆盖落库（与 #core-config config/set 语义一致），测试据此断言判向。
import { describe, it, expect, vi, beforeEach } from 'vitest'

/** 模拟后端 shared/layout 落盘状态（loadDomain 读它，setDomain 整体覆盖写它） */
const backendState: Record<string, unknown> = vi.hoisted(() => ({}))

const settingsInstance = vi.hoisted(() => ({
  registerApply: vi.fn(),
  loadDomain: vi.fn(async () => ({ ...backendState })),
  setDomain: vi.fn(async (_domain: string, value: Record<string, unknown>) => {
    Object.keys(backendState).forEach((k) => delete backendState[k])
    Object.assign(backendState, value)
  }),
}))

vi.mock('@/composables/useSettings', () => ({
  useSettings: () => settingsInstance,
}))

import '../builtin-settings'
import { settingsRegistry } from '../settings-registry'
import { useLayout } from '../useLayout'

/** 驱动模块注册时挂到 useSettings 的 layout apply 回调（真实链路中由 loadDomain/setDomain 触发） */
function applyLayoutWith(merged: Record<string, unknown>) {
  const call = settingsInstance.registerApply.mock.calls.find(([id]) => id === 'layout')
  expect(call).toBeDefined()
  call![1](merged)
}

describe('useLayout（布局设置域：面板显示模式）', () => {
  beforeEach(() => {
    settingsInstance.setDomain.mockClear()
    settingsInstance.loadDomain.mockClear()
    // 重置模拟后端与本地派生状态到全 embedded/centered 起点
    Object.keys(backendState).forEach((k) => delete backendState[k])
    Object.assign(backendState, {
      panelLeftDisplayMode: 'embedded',
      panelRightDisplayMode: 'embedded',
      panelBottomDisplayMode: 'embedded',
      contentWidthMode: 'centered',
    })
    applyLayoutWith({ ...backendState })
    document.documentElement.style.removeProperty('--content-max-width')
  })

  it('域注册：layout 域 + 3 个面板 enum 字段（缺省 embedded）+ contentWidthMode（缺省 centered）', () => {
    const reg = settingsRegistry.getById('layout')
    expect(reg).toBeDefined()
    expect(reg!.label).toBe('布局')
    expect(reg!.scope).toBe('global')
    for (const f of ['panelLeftDisplayMode', 'panelRightDisplayMode', 'panelBottomDisplayMode']) {
      const field = reg!.schema[f] as { type: string; default: string; enum: string[] }
      expect(field.type).toBe('enum')
      expect(field.default).toBe('embedded')
      expect(field.enum).toEqual(['embedded', 'floating'])
    }
    const widthField = reg!.schema.contentWidthMode as { type: string; default: string; enum: string[] }
    expect(widthField.type).toBe('enum')
    expect(widthField.default).toBe('centered')
    expect(widthField.enum).toEqual(['centered', 'full'])
  })

  it('panelDisplayModes 派生：apply 写入后刷新，非法值回退 embedded', () => {
    const { panelDisplayModes } = useLayout()

    applyLayoutWith({ panelLeftDisplayMode: 'floating', panelBottomDisplayMode: 'floating', panelRightDisplayMode: 'garbage' })
    expect(panelDisplayModes.value).toEqual({ left: 'floating', right: 'embedded', bottom: 'floating' })
  })

  it('togglePanelDisplayMode：按后端当前值翻转并经 setDomain 持久化到 layout 域 global scope', async () => {
    const { togglePanelDisplayMode } = useLayout()

    await togglePanelDisplayMode('left')
    expect(settingsInstance.setDomain).toHaveBeenCalledWith(
      'layout',
      { panelLeftDisplayMode: 'floating', panelRightDisplayMode: 'embedded', panelBottomDisplayMode: 'embedded', contentWidthMode: 'centered' },
      'global',
    )

    // setDomain 落库 + apply 刷新（真实链路自动），再切回应翻回 embedded
    applyLayoutWith({ ...backendState })
    await togglePanelDisplayMode('left')
    expect(settingsInstance.setDomain).toHaveBeenLastCalledWith(
      'layout',
      { panelLeftDisplayMode: 'embedded', panelRightDisplayMode: 'embedded', panelBottomDisplayMode: 'embedded', contentWidthMode: 'centered' },
      'global',
    )
  })

  it('toggle 判向前重读后端权威值：本地 UI 状态滞后时不翻转错方向', async () => {
    // 后端已是 floating（如另一入口/其它客户端刚设置），本地 apply 状态因广播延迟仍停在 embedded
    backendState.panelBottomDisplayMode = 'floating'
    applyLayoutWith({ panelLeftDisplayMode: 'embedded', panelRightDisplayMode: 'embedded', panelBottomDisplayMode: 'embedded', contentWidthMode: 'centered' })

    const { togglePanelDisplayMode, panelDisplayModes } = useLayout()
    expect(panelDisplayModes.value.bottom).toBe('embedded') // 前提：本地确实滞后

    await togglePanelDisplayMode('bottom')
    // 按后端权威值 floating 判向 → 写 embedded（用户"取消悬浮"意图生效）
    expect(settingsInstance.setDomain).toHaveBeenLastCalledWith(
      'layout',
      { panelLeftDisplayMode: 'embedded', panelRightDisplayMode: 'embedded', panelBottomDisplayMode: 'embedded', contentWidthMode: 'centered' },
      'global',
    )
  })

  it('toggle in-flight 去抖：上一次未落盘时忽略并发触发，避免连点方向成对抵消', async () => {
    const { togglePanelDisplayMode } = useLayout()

    // 第一次不 await（模拟尚未落盘），立即发起第二次（连点/双击）
    const first = togglePanelDisplayMode('bottom')
    const second = togglePanelDisplayMode('bottom')
    await Promise.all([first, second])

    // 仅第一次生效：embedded → floating 一次翻转，第二次被去抖忽略
    expect(settingsInstance.setDomain).toHaveBeenCalledTimes(1)
    expect(backendState.panelBottomDisplayMode).toBe('floating')
  })

  it('contentWidthMode 派生：full 识别，非法值/未加载回退 centered（现状居中不回归）', () => {
    const { contentWidthMode } = useLayout()
    expect(contentWidthMode.value).toBe('centered')

    applyLayoutWith({ contentWidthMode: 'full' })
    expect(contentWidthMode.value).toBe('full')

    applyLayoutWith({ contentWidthMode: 'garbage' })
    expect(contentWidthMode.value).toBe('centered')
  })

  it('apply 同步根节点 CSS 变量：full 写 --content-max-width:none，centered 移除（视图 var() 回落居中默认）', () => {
    const rootStyle = document.documentElement.style

    applyLayoutWith({ contentWidthMode: 'full' })
    expect(rootStyle.getPropertyValue('--content-max-width')).toBe('none')

    applyLayoutWith({ contentWidthMode: 'centered' })
    expect(rootStyle.getPropertyValue('--content-max-width')).toBe('')

    // 非法值同 centered：不写变量
    applyLayoutWith({ contentWidthMode: 42 })
    expect(rootStyle.getPropertyValue('--content-max-width')).toBe('')
  })

  it('toggleContentWidthMode：centered → full 持久化，判向前重读后端（滞后不翻转错方向）', async () => {
    const { toggleContentWidthMode } = useLayout()

    await toggleContentWidthMode()
    expect(settingsInstance.setDomain).toHaveBeenLastCalledWith(
      'layout',
      { panelLeftDisplayMode: 'embedded', panelRightDisplayMode: 'embedded', panelBottomDisplayMode: 'embedded', contentWidthMode: 'full' },
      'global',
    )
    expect(backendState.contentWidthMode).toBe('full')

    // 后端已是 full，本地滞后仍 centered：按权威值判向应写回 centered（用户"取消全宽"意图生效）
    applyLayoutWith({ panelLeftDisplayMode: 'embedded', panelRightDisplayMode: 'embedded', panelBottomDisplayMode: 'embedded', contentWidthMode: 'centered' })
    backendState.contentWidthMode = 'full'
    await toggleContentWidthMode()
    expect(settingsInstance.setDomain).toHaveBeenLastCalledWith(
      'layout',
      { panelLeftDisplayMode: 'embedded', panelRightDisplayMode: 'embedded', panelBottomDisplayMode: 'embedded', contentWidthMode: 'centered' },
      'global',
    )
  })
})
