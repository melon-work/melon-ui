import { describe, it, expect, vi } from 'vitest'

// useEventBus 和 useIntentRouting 是 useCommandRegistry 的依赖，需 mock
vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: vi.fn(),
}))

vi.mock('@/composables/useIntentRouting', () => ({
  resolveIntent: vi.fn(),
}))

import {
  matchShortcut,
  executeCommand,
  registerHandler,
  registerCommand,
  unregisterCommand,
  getCommand,
  listCommands,
} from '../useCommandRegistry'

describe('useCommandRegistry', () => {
  describe('matchShortcut', () => {
    it('matches Ctrl+S', () => {
      const cmd = matchShortcut(new KeyboardEvent('keydown', { ctrlKey: true, key: 's' }))
      expect(cmd?.id).toBe('save')
    })

    it('matches Ctrl+Z', () => {
      const cmd = matchShortcut(new KeyboardEvent('keydown', { ctrlKey: true, key: 'z' }))
      expect(cmd?.id).toBe('undo')
    })

    it('matches Ctrl+Y', () => {
      const cmd = matchShortcut(new KeyboardEvent('keydown', { ctrlKey: true, key: 'y' }))
      expect(cmd?.id).toBe('redo')
    })

    it('matches Ctrl+F', () => {
      const cmd = matchShortcut(new KeyboardEvent('keydown', { ctrlKey: true, key: 'f' }))
      expect(cmd?.id).toBe('find')
    })

    it('matches Ctrl+H', () => {
      const cmd = matchShortcut(new KeyboardEvent('keydown', { ctrlKey: true, key: 'h' }))
      expect(cmd?.id).toBe('replace')
    })

    it('matches Ctrl+Shift+S (save-as)', () => {
      const cmd = matchShortcut(
        new KeyboardEvent('keydown', { ctrlKey: true, shiftKey: true, key: 's' }),
      )
      expect(cmd?.id).toBe('save-as')
    })

    it('matches Ctrl+Shift+O (open-folder)', () => {
      const cmd = matchShortcut(
        new KeyboardEvent('keydown', { ctrlKey: true, shiftKey: true, key: 'o' }),
      )
      expect(cmd?.id).toBe('open-folder')
    })

    it('matches Ctrl+Shift+W (close-project)', () => {
      const cmd = matchShortcut(
        new KeyboardEvent('keydown', { ctrlKey: true, shiftKey: true, key: 'w' }),
      )
      expect(cmd?.id).toBe('close-project')
    })

    it('matches Ctrl+` (terminal.new)', () => {
      const cmd = matchShortcut(new KeyboardEvent('keydown', { ctrlKey: true, key: '`' }))
      expect(cmd?.id).toBe('terminal.new')
    })

    it('is case-insensitive on key', () => {
      // KeyboardEvent.key 在 Shift 按下时返回大写，但 matchShortcut 用 toLowerCase
      const cmd = matchShortcut(new KeyboardEvent('keydown', { ctrlKey: true, key: 'S' }))
      expect(cmd?.id).toBe('save')
    })

    it('returns null when no shortcut matches', () => {
      const cmd = matchShortcut(new KeyboardEvent('keydown', { ctrlKey: true, key: 'x' }))
      expect(cmd).toBeNull()
    })

    it('returns null when modifier does not match', () => {
      // Ctrl+S 配置，但事件是 Ctrl+Shift+S → 应匹配 save-as 而非 save
      const cmd = matchShortcut(
        new KeyboardEvent('keydown', { ctrlKey: true, shiftKey: true, key: 's' }),
      )
      expect(cmd?.id).toBe('save-as')
    })

    it('returns null for plain key without modifier', () => {
      const cmd = matchShortcut(new KeyboardEvent('keydown', { key: 's' }))
      expect(cmd).toBeNull()
    })
  })

  describe('getCommand / listCommands', () => {
    it('returns command definition by id', () => {
      const cmd = getCommand('save')
      expect(cmd).toBeDefined()
      expect(cmd?.id).toBe('save')
      expect(cmd?.shortcut).toBe('Ctrl+S')
      expect(cmd?.handlerType).toBe('action')
    })

    it('returns undefined for unknown command id', () => {
      const cmd = getCommand('nonexistent-command')
      expect(cmd).toBeUndefined()
    })

    it('listCommands returns all commands', () => {
      const list = listCommands()
      expect(list.length).toBeGreaterThan(0)
      const ids = list.map((c) => c.id)
      expect(ids).toContain('save')
      expect(ids).toContain('undo')
      expect(ids).toContain('redo')
      expect(ids).toContain('find')
      expect(ids).toContain('replace')
    })
  })

  describe('registerHandler / executeCommand', () => {
    it('executes registered action handler', async () => {
      const handler = vi.fn().mockResolvedValue(undefined)
      const unregister = registerHandler('save', handler)

      await executeCommand('save')

      expect(handler).toHaveBeenCalled()
      unregister()
    })

    it('passes params to handler', async () => {
      const handler = vi.fn().mockResolvedValue(undefined)
      const unregister = registerHandler('save', handler)

      await executeCommand('save', { foo: 'bar' })

      expect(handler).toHaveBeenCalledWith({ foo: 'bar' })
      unregister()
    })

    it('unregister removes handler', async () => {
      const handler = vi.fn().mockResolvedValue(undefined)
      const unregister = registerHandler('save', handler)
      unregister()

      await executeCommand('save')

      expect(handler).not.toHaveBeenCalled()
    })

    it('does not throw when handler is not registered', async () => {
      // save 已在 commands.json 声明但无 handler 注册（测试环境）
      // 应静默忽略，仅 DEV 模式 console.warn
      await expect(executeCommand('save')).resolves.toBeUndefined()
    })

    it('catches handler errors and logs to console.error', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const handler = vi.fn().mockRejectedValue(new Error('save failed'))
      const unregister = registerHandler('save', handler)

      await executeCommand('save')

      expect(handler).toHaveBeenCalled()
      expect(errorSpy).toHaveBeenCalledWith(
        '[CommandRegistry] handler "save" error:',
        expect.any(Error),
      )
      errorSpy.mockRestore()
      unregister()
    })
  })

  // 插件贡献点 v2：动态注册/注销（ContributionApplier 经 ui.commands 调用）
  describe('registerCommand / unregisterCommand（插件动态命令）', () => {
    const pluginCmdId = '#plugin-test/ping'

    it('动态注册：定义可查、handler 可执行、source 记录 pluginId', async () => {
      const handler = vi.fn().mockResolvedValue(undefined)
      registerCommand(
        { id: pluginCmdId, label: 'Ping', handlerType: 'action', source: '#plugin-test' },
        handler,
      )

      const def = getCommand(pluginCmdId)
      expect(def?.label).toBe('Ping')
      expect(def?.source).toBe('#plugin-test')
      expect(listCommands().map((c) => c.id)).toContain(pluginCmdId)

      await executeCommand(pluginCmdId)
      expect(handler).toHaveBeenCalledTimes(1)

      unregisterCommand(pluginCmdId)
    })

    it('动态注册的快捷键进入 matchShortcut', () => {
      registerCommand(
        { id: pluginCmdId, label: 'Ping', handlerType: 'action', shortcut: 'Ctrl+Alt+9' },
        vi.fn(),
      )

      const cmd = matchShortcut(new KeyboardEvent('keydown', { ctrlKey: true, altKey: true, key: '9' }))
      expect(cmd?.id).toBe(pluginCmdId)

      unregisterCommand(pluginCmdId)
    })

    it('注销后：定义消失、handler 不执行、快捷键不再匹配', async () => {
      const handler = vi.fn().mockResolvedValue(undefined)
      registerCommand(
        { id: pluginCmdId, label: 'Ping', handlerType: 'action', shortcut: 'Ctrl+Alt+9' },
        handler,
      )
      unregisterCommand(pluginCmdId)

      expect(getCommand(pluginCmdId)).toBeUndefined()
      expect(listCommands().map((c) => c.id)).not.toContain(pluginCmdId)
      await executeCommand(pluginCmdId)
      expect(handler).not.toHaveBeenCalled()
      const cmd = matchShortcut(new KeyboardEvent('keydown', { ctrlKey: true, altKey: true, key: '9' }))
      expect(cmd).toBeNull()
    })
  })
})
