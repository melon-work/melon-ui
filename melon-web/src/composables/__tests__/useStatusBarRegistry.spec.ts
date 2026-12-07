// useStatusBarRegistry 单测（插件贡献点 未公开的设计文档 §2.6）
// 覆盖：静态项在前 + 插件项按 order 升序追加 / left-right 区域独立 /
// 容错跳过缺字段条目 / remove 对称移除 / reactive 更新

import { describe, it, expect, beforeEach } from 'vitest'
import {
  mergedStatusBarLeft,
  mergedStatusBarRight,
  allStatusBarLeft,
  allStatusBarRight,
  addStatusBarContribution,
  removeStatusBarContribution,
  _resetStatusBarRegistryForTest,
} from '../useStatusBarRegistry'
import { getItems } from '../useContextMenuRegistry'
import { isSegmentVisible, _setStatusBarPrefsForTest } from '../useStatusBarPrefs'

describe('useStatusBarRegistry', () => {
  beforeEach(() => {
    _resetStatusBarRegistryForTest()
  })

  it('无贡献时输出 = 静态 status-bar.json 条目', () => {
    expect(mergedStatusBarLeft.value.map((i) => i.viewId)).toContain('lsp-status')
    expect(mergedStatusBarLeft.value.every((i) => !i.pluginId)).toBe(true)
    expect(mergedStatusBarRight.value.map((i) => i.viewId)).toContain('app-version')
  })

  it('插件项追加在静态项之后，按 order 升序（未指定默认 0）', () => {
    addStatusBarContribution('#p1', {
      right: [
        { id: 'low', viewId: 'lsp-status', order: 20 },
        { id: 'high', viewId: 'lsp-status', order: 10 },
        { id: 'default', viewId: 'lsp-status' },
      ],
    })

    const ids = mergedStatusBarRight.value.map((i) => i.key)
    const staticCount = ids.filter((k) => k.startsWith('static-')).length
    expect(ids.length).toBe(staticCount + 3)
    // 插件项按 order 升序（default(0) < high(10) < low(20)）
    expect(ids.slice(staticCount)).toEqual([
      'plugin-#p1-default',
      'plugin-#p1-high',
      'plugin-#p1-low',
    ])
  })

  it('left/right 区域独立', () => {
    addStatusBarContribution('#p1', {
      left: [{ id: 'a', viewId: 'lsp-status' }],
    })

    expect(mergedStatusBarLeft.value.some((i) => i.pluginId === '#p1')).toBe(true)
    expect(mergedStatusBarRight.value.some((i) => i.pluginId === '#p1')).toBe(false)
  })

  it('缺 id/viewId 的条目容错跳过', () => {
    addStatusBarContribution('#p1', {
      right: [{ id: 'ok', viewId: 'lsp-status' }, { id: 'no-view' } as any, { viewId: 'lsp-status' } as any],
    })

    const pluginItems = mergedStatusBarRight.value.filter((i) => i.pluginId === '#p1')
    expect(pluginItems.map((i) => i.id)).toEqual(['ok'])
  })

  it('remove 后插件项消失（静态不受影响）', () => {
    addStatusBarContribution('#p1', { right: [{ id: 'x', viewId: 'lsp-status' }] })
    expect(mergedStatusBarRight.value.some((i) => i.pluginId === '#p1')).toBe(true)

    removeStatusBarContribution('#p1')
    expect(mergedStatusBarRight.value.some((i) => i.pluginId === '#p1')).toBe(false)
    expect(mergedStatusBarRight.value.some((i) => i.viewId === 'app-version')).toBe(true)
  })

  it('注册/注销触发 reactive 更新', () => {
    expect(mergedStatusBarLeft.value.every((i) => i.pluginId !== '#p1')).toBe(true)
    addStatusBarContribution('#p1', { left: [{ id: 'y', viewId: 'git-branch' }] })
    expect(mergedStatusBarLeft.value.some((i) => i.pluginId === '#p1')).toBe(true)
  })
})


describe('useStatusBarRegistry 段显隐偏好', () => {
  beforeEach(() => {
    _resetStatusBarRegistryForTest()
  })

  it('hidden 偏好：merged 过滤隐藏段，all 全集保留（勾选菜单枚举用）', () => {
    _setStatusBarPrefsForTest({ hidden: ['git-branch', 'app-version'] })
    expect(mergedStatusBarLeft.value.map((i) => i.id)).not.toContain('git-branch')
    expect(mergedStatusBarRight.value.map((i) => i.id)).not.toContain('app-version')
    expect(allStatusBarLeft.value.map((i) => i.id)).toContain('git-branch')
    expect(allStatusBarRight.value.map((i) => i.id)).toContain('app-version')
  })

  it('空白右键勾选菜单（provider）：全段两节展示，✓=显示中，onSelect 切换即时生效', () => {
    _setStatusBarPrefsForTest({ hidden: ['git-branch'] })
    const items = getItems('statusbar/container/context')
    // 全集 = 左 3 + 右 7 静态段
    expect(items.length).toBe(10)
    const leftSection = items.filter((i) => i.group === '0_left')
    const rightSection = items.filter((i) => i.group === '1_right')
    expect(leftSection.length).toBe(3)
    expect(rightSection.length).toBe(7)
    const git = items.find((i) => i.label === 'git-branch')!
    expect(git.checked).toBe(false)
    git.onSelect!()
    expect(isSegmentVisible('git-branch')).toBe(true)
    expect(mergedStatusBarLeft.value.map((i) => i.id)).toContain('git-branch')
  })
})


describe('useStatusBarRegistry 段右键动作菜单（provider）', () => {
  beforeEach(() => {
    _resetStatusBarRegistryForTest()
  })

  it('按 targetId 供给「隐藏」动作，执行后 merged 消失（空白菜单可恢复）', () => {
    const items = getItems('statusbar/item/context', undefined, { targetId: 'git-branch' })
    expect(items.map((i) => i.label)).toEqual(['隐藏「git-branch」'])
    items[0].onSelect!()
    expect(mergedStatusBarLeft.value.map((i) => i.id)).not.toContain('git-branch')
    // 空白菜单勾选列表仍在（全集）
    const container = getItems('statusbar/container/context')
    expect(container.some((i) => i.label === 'git-branch')).toBe(true)
  })

  it('无 target 或未知 id 返回空', () => {
    expect(getItems('statusbar/item/context')).toEqual([])
    expect(getItems('statusbar/item/context', undefined, { targetId: 'ghost' })).toEqual([])
  })
})
