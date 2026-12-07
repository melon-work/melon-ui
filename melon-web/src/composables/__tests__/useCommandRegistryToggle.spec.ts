// 声明式 toggle 命令（handlerType: 'toggle'）执行测试：
// loadDomain 读合并值 → 布尔翻转 → setDomain 写回（带域 scope）；
// 运行时防御：未知域 / 非布尔当前值 / setDomain 抛错均 console.error 后放弃
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: vi.fn(),
}))

vi.mock('@/composables/useIntentRouting', () => ({
  resolveIntent: vi.fn(),
}))

// 隔离真实配置读写：loadDomain/setDomain 为受控 mock。
// settingsRegistry 不 mock——用真实注册表（layout=global / editor=workspace 均为
// 真实内建域，未知域 getById 天然 undefined，恰好覆盖防御分支）
const mockLoadDomain = vi.fn()
const mockSetDomain = vi.fn()
vi.mock('@/composables/useSettings', () => ({
  useSettings: () => ({
    loadDomain: (...args: unknown[]) => mockLoadDomain(...args),
    setDomain: (...args: unknown[]) => mockSetDomain(...args),
    // useKeybindings 模块加载期注册 apply 回调（与 toggle 无关，占位即可）
    registerApply: () => () => {},
    triggerApply: vi.fn(),
    resetDomain: vi.fn(),
  }),
}))

import { executeCommand, registerCommand, unregisterCommand, getCommand } from '../useCommandRegistry'
// 触发内建域注册（layout/editor 域 import 期进 settingsRegistry；本测试的依赖链
// 不会自然经过 useLayout/useEditorConfig，须显式引入）
import '../builtin-settings'

const TOGGLE_CMD = 'test.titlebar-toggle'

function registerToggleCmd(toggle?: { domain: string; field: string }) {
  registerCommand({
    id: TOGGLE_CMD,
    label: '测试翻转',
    handlerType: 'toggle',
    toggle,
    source: 'builtin',
  })
}

beforeEach(() => {
  mockLoadDomain.mockReset()
  mockSetDomain.mockReset().mockResolvedValue(undefined)
  const existing = getCommand(TOGGLE_CMD)
  if (existing) unregisterCommand(TOGGLE_CMD)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('executeCommand toggle 分支（声明式翻转）', () => {
  it('commands.json 内建 toggle 命令：定义可查且带 toggle 声明', () => {
    const cmd = getCommand('titlebar.command-palette-toggle')
    expect(cmd?.handlerType).toBe('toggle')
    expect(cmd?.toggle).toEqual({ domain: 'layout', field: 'titlebarCommandPalette' })
    // checked 显式声明（与存量四条同构，无派生）
    expect(cmd?.checked).toBe('layout.titlebarCommandPalette')
  })

  it('true → 翻转为 false：loadDomain 读合并值、setDomain 写回全量+翻转值与域 scope', async () => {
    registerToggleCmd({ domain: 'layout', field: 'titlebarSave' })
    mockLoadDomain.mockResolvedValue({ titlebarSave: true, panelLeftDisplayMode: 'embedded' })

    await executeCommand(TOGGLE_CMD)

    expect(mockLoadDomain).toHaveBeenCalledWith('layout')
    expect(mockSetDomain).toHaveBeenCalledWith(
      'layout',
      { titlebarSave: false, panelLeftDisplayMode: 'embedded' },
      'global',
    )
    unregisterCommand(TOGGLE_CMD)
  })

  it('false → 翻转为 true', async () => {
    registerToggleCmd({ domain: 'layout', field: 'titlebarSave' })
    mockLoadDomain.mockResolvedValue({ titlebarSave: false })

    await executeCommand(TOGGLE_CMD)

    expect(mockSetDomain).toHaveBeenCalledWith('layout', { titlebarSave: true }, 'global')
    unregisterCommand(TOGGLE_CMD)
  })

  it('未注册域：console.error 后放弃，不触碰 loadDomain/setDomain', async () => {
    registerToggleCmd({ domain: 'no-such-domain', field: 'x' })

    await executeCommand(TOGGLE_CMD)

    expect(console.error).toHaveBeenCalled()
    expect(mockLoadDomain).not.toHaveBeenCalled()
    expect(mockSetDomain).not.toHaveBeenCalled()
    unregisterCommand(TOGGLE_CMD)
  })

  it('缺 toggle 声明：console.error 后放弃', async () => {
    registerToggleCmd(undefined as unknown as { domain: string; field: string })

    await executeCommand(TOGGLE_CMD)

    expect(console.error).toHaveBeenCalled()
    expect(mockSetDomain).not.toHaveBeenCalled()
    unregisterCommand(TOGGLE_CMD)
  })

  it('非布尔当前值：console.error 后放弃，不落盘', async () => {
    registerToggleCmd({ domain: 'layout', field: 'panelLeftDisplayMode' })
    mockLoadDomain.mockResolvedValue({ panelLeftDisplayMode: 'embedded' })

    await executeCommand(TOGGLE_CMD)

    expect(console.error).toHaveBeenCalled()
    expect(mockSetDomain).not.toHaveBeenCalled()
    unregisterCommand(TOGGLE_CMD)
  })

  it('setDomain 抛错：捕获并 console.error（不向调用方抛出）', async () => {
    registerToggleCmd({ domain: 'layout', field: 'titlebarSave' })
    mockLoadDomain.mockResolvedValue({ titlebarSave: true })
    mockSetDomain.mockRejectedValue(new Error('配置校验失败'))

    await expect(executeCommand(TOGGLE_CMD)).resolves.toBeUndefined()
    expect(console.error).toHaveBeenCalled()
    unregisterCommand(TOGGLE_CMD)
  })

  it('不查 handlers：即使同名 handler 已注册，toggle 类型仍走声明式执行', async () => {
    registerToggleCmd({ domain: 'layout', field: 'titlebarSave' })
    const { registerHandler } = await import('../useCommandRegistry')
    const handler = vi.fn()
    const un = registerHandler(TOGGLE_CMD, handler)
    mockLoadDomain.mockResolvedValue({ titlebarSave: true })

    await executeCommand(TOGGLE_CMD)

    expect(handler).not.toHaveBeenCalled()
    expect(mockSetDomain).toHaveBeenCalled()
    un()
    unregisterCommand(TOGGLE_CMD)
  })

  it('workspace scope 域：setDomain 收到 workspace 而非缺省 global', async () => {
    registerToggleCmd({ domain: 'editor', field: 'someFlag' })
    mockLoadDomain.mockResolvedValue({ someFlag: false })

    await executeCommand(TOGGLE_CMD)

    expect(mockSetDomain).toHaveBeenCalledWith('editor', { someFlag: true }, 'workspace')
    unregisterCommand(TOGGLE_CMD)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})
