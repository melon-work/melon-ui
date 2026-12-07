import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'

import ContextMenuHost from '../ContextMenuHost.vue'
import { openMenu, closeMenu, menuState } from '@/composables/useContextMenuService'
import { onCmdAction } from '@/composables/useEventBus'
import {
  _resetContextMenuRegistryForTest,
  addContribution as addMenuContribution,
} from '@/composables/useContextMenuRegistry'
import { registerCommand, unregisterCommand } from '@/composables/useCommandRegistry'
import { _resetContextKeysForTest } from '@/composables/useContextKeys'

/** 批1 迁移后 water 会话菜单来自插件贡献——测试内种子（镜像 usePluginManager
 *  的 apply 路径：命令注册 + contextMenus 贡献） */
function seedWaterSessionMenu() {
  const cmds: [string, string][] = [
    ['renameSession', '重命名会话'],
    ['forkSession', '⎇ 分叉新会话'],
    ['deleteSession', '删除会话'],
  ]
  for (const [id, title] of cmds) {
    registerCommand({ id: `#water-session/${id}`, label: title, handlerType: 'action', source: '#water-session' })
  }
  // 贡献条目用全名命令 id（usePluginManager apply 路径同款拼法；短名会撞
  // commands.json 的 ai 域同名命令）
  addMenuContribution('#water-session', {
    'view/water-sessions/item/context': [
      { command: '#water-session/renameSession', group: '0_modify' },
      { command: '#water-session/forkSession', group: '1_session' },
      { command: '#water-session/deleteSession', group: '2_danger' },
    ],
  })
}

/** 菜单项文案列表（Teleport 到 body） */
function menuLabels(): string[] {
  return Array.from(document.querySelectorAll('.ctx-item .ctx-item-label')).map(
    (el) => el.textContent ?? '',
  )
}

/** 菜单元素 */
function menuEl(): HTMLElement | null {
  return document.querySelector('.ctx-host-menu')
}

function overlayEl(): HTMLElement | null {
  return document.querySelector('.ctx-host-overlay')
}

/** jsdom 的 getBoundingClientRect 恒 0：桩成固定尺寸供钳制逻辑测量 */
function stubMenuRect(width: number, height: number) {
  const el = menuEl()
  expect(el).toBeTruthy()
  return vi
    .spyOn(el as HTMLElement, 'getBoundingClientRect')
    .mockReturnValue({ width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) } as DOMRect)
}

const mounted: VueWrapper[] = []

function mountHost(): VueWrapper {
  const w = mount(ContextMenuHost, { attachTo: document.body })
  mounted.push(w)
  return w
}

let unsubBus: (() => void) | null = null
const cmdActions: { cmd: string; params?: Record<string, any> }[] = []

beforeEach(() => {
  _resetContextMenuRegistryForTest()
  _resetContextKeysForTest()
  seedWaterSessionMenu()
  cmdActions.length = 0
  // onCmdAction 为真实事件总线（cmd-action 派发断言）
  unsubBus = onCmdAction((p) => cmdActions.push(p))
})

afterEach(() => {
  closeMenu()
  while (mounted.length) mounted.pop()?.unmount()
  for (const id of ['renameSession', 'forkSession', 'deleteSession']) {
    unregisterCommand(`#water-session/${id}`)
  }
  unsubBus?.()
  unsubBus = null
})

describe('ContextMenuHost', () => {
  it('openMenu 渲染菜单，closeMenu 移除', async () => {
    mountHost()
    openMenu({
      x: 10, y: 10,
      locationId: 'view/water-sessions/item/context',
      args: { sessionId: 'ws-1' },
    })
    await nextTick()
    expect(menuLabels()).toEqual(['重命名会话', '⎇ 分叉新会话', '删除会话'])
    expect(menuState.value?.args).toEqual({ sessionId: 'ws-1' })

    closeMenu()
    await nextTick()
    expect(menuEl()).toBeNull()
  })

  it('空菜单抑制：items 为空的 location 不打开', () => {
    mountHost()
    openMenu({ x: 10, y: 10, locationId: 'statusbar/item/context' }) // v1 静态项为空
    expect(menuState.value).toBeNull()
    expect(menuEl()).toBeNull()
  })

  it('单开互斥：打开新菜单自动替换旧菜单（DOM 中始终只有一个）', async () => {
    mountHost()
    openMenu({ x: 10, y: 10, locationId: 'view/water-sessions/item/context' })
    await nextTick()
    openMenu({ x: 50, y: 50, locationId: 'view/ai-sessions/item/context' })
    await nextTick()
    expect(document.querySelectorAll('.ctx-host-menu')).toHaveLength(1)
    // 旧菜单内容被替换（ai-sessions 声明两项）
    expect(menuLabels()).toEqual(['编辑会话（重命名）', '删除会话'])
  })

  it('视口钳制：右/下溢出向内翻转', async () => {
    mountHost()
    // 视口 800x600，菜单桩 200x100，开在 (790, 580) → 翻到 (596, 496)
    ;(window as any).innerWidth = 800
    ;(window as any).innerHeight = 600
    openMenu({ x: 790, y: 580, locationId: 'view/water-sessions/item/context' })
    await nextTick()
    stubMenuRect(200, 100)
    // 重新触发测量：再开一次（同一位置；元素未重建，测量桩仍生效）
    openMenu({ x: 790, y: 580, locationId: 'view/water-sessions/item/context' })
    // watch 回调内部还有一次 nextTick 才 clamp，多等一拍
    await nextTick()
    await nextTick()
    await nextTick()
    const style = menuEl()!.style
    expect(style.left).toBe('596px')
    expect(style.top).toBe('496px')
  })

  it('未溢出时保持原位', async () => {
    mountHost()
    ;(window as any).innerWidth = 800
    ;(window as any).innerHeight = 600
    openMenu({ x: 100, y: 100, locationId: 'view/water-sessions/item/context' })
    await nextTick()
    await nextTick()
    await nextTick()
    expect(menuEl()!.style.left).toBe('100px')
    expect(menuEl()!.style.top).toBe('100px')
  })

  it('组间分隔线：group 边界渲染 separator（v-if 行渲染）', async () => {
    mountHost()
    openMenu({ x: 10, y: 10, locationId: 'view/water-sessions/item/context' })
    await nextTick()
    // 0_modify / 1_session / 2_danger → 两条分隔线
    expect(document.querySelectorAll('.ctx-separator')).toHaveLength(2)
  })

  it('声明项点击 → cmd-action 派发（command + args 透传）并关闭', async () => {
    mountHost()
    openMenu({
      x: 10, y: 10,
      locationId: 'view/water-sessions/item/context',
      args: { sessionId: 'ws-9' },
    })
    await nextTick()
    const el = Array.from(document.querySelectorAll('.ctx-item')).find(
      (n) => n.querySelector('.ctx-item-label')?.textContent === '删除会话',
    )!
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()

    expect(cmdActions).toEqual([
      { cmd: '#water-session/deleteSession', params: { args: { sessionId: 'ws-9' } } },
    ])
    expect(menuEl()).toBeNull()
  })

  it('动态项点击 → onSelect 闭包直执行（不经命令系统）', async () => {
    mountHost()
    const onSelect = vi.fn()
    openMenu({
      x: 10, y: 10,
      locationId: 'view/ai-sessions/item/context',
      dynamicItems: [{ label: '动态动作', onSelect }],
    })
    await nextTick()
    const el = Array.from(document.querySelectorAll('.ctx-item')).find(
      (n) => n.querySelector('.ctx-item-label')?.textContent === '动态动作',
    )!
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()

    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(cmdActions).toEqual([])
    expect(menuEl()).toBeNull()
  })

  it('disabled 项点击不执行', async () => {
    mountHost()
    const onSelect = vi.fn()
    openMenu({
      x: 10, y: 10,
      locationId: 'view/ai-sessions/item/context',
      dynamicItems: [{ label: '禁用项', disabled: true, onSelect }],
    })
    await nextTick()
    const el = Array.from(document.querySelectorAll('.ctx-item')).find(
      (n) => n.querySelector('.ctx-item-label')?.textContent === '禁用项',
    )!
    expect(el.classList.contains('disabled')).toBe(true)
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()
    expect(onSelect).not.toHaveBeenCalled()
    expect(menuEl()).not.toBeNull() // 菜单保持
  })

  it('overlay 外点关闭；overlay 右键只 suppress 原生菜单不关闭（存量语义）', async () => {
    mountHost()
    openMenu({ x: 10, y: 10, locationId: 'view/water-sessions/item/context' })
    await nextTick()
    const overlay = overlayEl()!

    overlay.dispatchEvent(new MouseEvent('contextmenu'))
    await nextTick()
    expect(menuEl()).not.toBeNull() // 右键不关闭

    overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(menuEl()).toBeNull() // 左键外点关闭
  })

  it('Escape 关闭（document 捕获，菜单打开期间才监听）', async () => {
    mountHost()
    openMenu({ x: 10, y: 10, locationId: 'view/water-sessions/item/context' })
    await nextTick()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(menuEl()).toBeNull()
  })

  it('滚动关闭（捕获阶段，含内部滚动容器）', async () => {
    mountHost()
    openMenu({ x: 10, y: 10, locationId: 'view/water-sessions/item/context' })
    await nextTick()
    document.body.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(menuEl()).toBeNull()
  })

  describe('键盘导航', () => {
    async function openAiMenu() {
      // 编辑会话（声明）→ 关闭会话（动态 disabled）→ 删除会话（声明）
      openMenu({
        x: 10, y: 10,
        locationId: 'view/ai-sessions/item/context',
        dynamicItems: [{ label: '关闭会话', disabled: true, onSelect: () => {}, group: '1_session', order: 1 }],
      })
      await nextTick()
    }

    function focusedLabel(): string | null {
      const el = document.querySelector('.ctx-item.focused .ctx-item-label')
      return el?.textContent ?? null
    }

    it('ArrowDown/ArrowUp 移动焦点，跳过 disabled', async () => {
      mountHost()
      await openAiMenu()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
      await nextTick()
      expect(focusedLabel()).toBe('编辑会话（重命名）') // 第一项

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
      await nextTick()
      expect(focusedLabel()).toBe('删除会话') // 跳过 disabled 的 关闭会话

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }))
      await nextTick()
      expect(focusedLabel()).toBe('编辑会话（重命名）')

      // 循环：首项再向上 → 末项
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }))
      await nextTick()
      expect(focusedLabel()).toBe('删除会话')
    })

    it('Enter 选中焦点项 → cmd-action 派发', async () => {
      mountHost()
      await openAiMenu()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
      await nextTick()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
      await flushPromises()
      expect(cmdActions.map((a) => a.cmd)).toEqual(['renameSession'])
      expect(menuEl()).toBeNull()
    })
  })
})
