import { describe, it, expect } from 'vitest'
import { parseViewAction, resolveIconBarClick } from '@/utils/viewAction'

describe('parseViewAction', () => {
  it('解析 view:{viewId}', () => {
    expect(parseViewAction('view:settings')).toEqual({ viewId: 'settings', target: undefined })
  })
  it('解析 view:{viewId}:{target}', () => {
    expect(parseViewAction('view:settings:dialog')).toEqual({ viewId: 'settings', target: 'dialog' })
  })
  it('非 view: 前缀返回 null', () => {
    expect(parseViewAction('cmd:save')).toBeNull()
  })
  it('viewId 为空返回 null', () => {
    expect(parseViewAction('view:')).toBeNull()
  })
  it('非法 target 段视为未指定', () => {
    expect(parseViewAction('view:settings:nowhere')).toEqual({ viewId: 'settings', target: undefined })
  })
})

describe('resolveIconBarClick', () => {
  const own = ['right', 'bottom-right'] as const

  it('有效 target 属本栏区域 → toggle', () => {
    expect(resolveIconBarClick({ viewId: 'structure' }, 'right', own)).toEqual({
      viewId: 'structure',
      action: 'toggle',
      target: 'right',
    })
  })
  it('显式 target 离开本栏区域 → open', () => {
    expect(resolveIconBarClick({ viewId: 'settings', target: 'main' }, 'right', own)).toEqual({
      viewId: 'settings',
      action: 'open',
      target: 'main',
    })
  })
  it('defaultTarget 为 dialog → open', () => {
    expect(resolveIconBarClick({ viewId: 'about' }, 'dialog', own)).toEqual({
      viewId: 'about',
      action: 'open',
      target: 'dialog',
    })
  })
  it('无显式 target 且无 defaultTarget → 回落本栏区域 toggle', () => {
    expect(resolveIconBarClick({ viewId: 'x' }, undefined, own)).toEqual({
      viewId: 'x',
      action: 'toggle',
      target: 'right',
    })
  })
})
