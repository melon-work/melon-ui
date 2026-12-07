// useWorkspaceSwitch：模块级单例委托——未注册 reject、注册后正确透传（设计 §3.4）
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  registerWorkspaceSwitcher,
  confirmWorkspaceSwitch,
  switchWorkspace,
} from '@/composables/useWorkspaceSwitch'

describe('useWorkspaceSwitch', () => {
  beforeEach(() => {
    // 模块级单例：每例重置（App.vue 卸载时的 registerWorkspaceSwitcher(null) 同款清理）
    registerWorkspaceSwitcher(null)
  })

  it('未注册时 reject 明确错误（confirm 与 switch 均如此）', async () => {
    await expect(confirmWorkspaceSwitch('/any/root')).rejects.toThrow('工作区切换器未注册')
    await expect(switchWorkspace('/any/root')).rejects.toThrow('工作区切换器未注册')
  })

  it('注册后 confirmWorkspaceSwitch 委托 impl.confirm', async () => {
    const confirm = vi.fn().mockResolvedValue(true)
    registerWorkspaceSwitcher({ confirm, switch: vi.fn() })

    await expect(confirmWorkspaceSwitch('/target/root')).resolves.toBe(true)
    expect(confirm).toHaveBeenCalledWith('/target/root')
  })

  it('注册后 switchWorkspace 委托 impl.switch（opts 原样透传）', async () => {
    const confirm = vi.fn().mockResolvedValue(true)
    const switchImpl = vi.fn().mockResolvedValue(false)
    registerWorkspaceSwitcher({ confirm, switch: switchImpl })

    await expect(switchWorkspace('/root/path', { confirmed: true })).resolves.toBe(false)
    expect(switchImpl).toHaveBeenCalledWith('/root/path', { confirmed: true })
    expect(confirm).not.toHaveBeenCalled() // switch 不自行调用 confirm，由 impl 决定
  })

  it('再次注册覆盖旧实现（App 重挂载场景）', async () => {
    registerWorkspaceSwitcher({ confirm: vi.fn().mockResolvedValue(false), switch: vi.fn() })
    const confirm = vi.fn().mockResolvedValue(true)
    registerWorkspaceSwitcher({ confirm, switch: vi.fn() })

    await expect(confirmWorkspaceSwitch('/x')).resolves.toBe(true)
  })
})
