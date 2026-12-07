import { describe, it, expect, vi, beforeEach } from 'vitest'

// vi.hoisted 确保 mock 变量在 vi.mock 工厂中可访问
const { configListMock, configGetMock, configSetMock } = vi.hoisted(() => ({
  configListMock: vi.fn(),
  configGetMock: vi.fn(),
  configSetMock: vi.fn(),
}))

vi.mock('@/api/config', () => ({
  configApi: { get: configGetMock, set: configSetMock, list: configListMock },
}))

// mock useSettings 的 registerPrefixRoute（注册表模块加载期调用；不 mock 会拉入真实 useSettings → api/client 链）
vi.mock('../useSettings', () => ({
  registerPrefixRoute: vi.fn(),
  useSettings: () => ({ registerApply: vi.fn(), loadDomain: vi.fn(), setDomain: vi.fn() }),
}))

import { useLanguageRegistry } from '../useLanguageRegistry'
import { inferLanguageFromPath } from '@/utils/language'
import { needsLsp, normalizeServerLanguage, serverLanguages } from '@/api/lsp'

const { entries, loadLanguageRegistry, reloadLanguageEntry, ensureBuiltinLanguages } =
  useLanguageRegistry()

describe('useLanguageRegistry（language-registry TC-03）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    configListMock.mockResolvedValue([])
    configGetMock.mockResolvedValue(null)
    configSetMock.mockResolvedValue(undefined)
  })

  it('TC-03-01 config/list 失败退化为内置默认（不抛出）', async () => {
    configListMock.mockRejectedValue(new Error('rpc down'))
    await expect(loadLanguageRegistry()).resolves.toBeUndefined()
    // 内置表兜底：rust/cpp 推断可用，needsLsp('cpp')=true
    expect(inferLanguageFromPath('a.rs')).toBe('rust')
    expect(inferLanguageFromPath('main.c')).toBe('cpp')
    expect(inferLanguageFromPath('util.hpp')).toBe('cpp')
    expect(needsLsp('cpp')).toBe(true)
  })

  it('TC-03-02/04 配置整体覆盖内置（extensions 覆盖生效）', async () => {
    configListMock.mockResolvedValue(['languages/rust'])
    configGetMock.mockImplementation((section: string) =>
      section === 'languages/rust'
        ? { extensions: ['rs', 'rust2'], lsp: { serverName: 'rust-analyzer' } }
        : null,
    )
    await loadLanguageRegistry()
    expect(inferLanguageFromPath('x.rust2')).toBe('rust')
    expect(inferLanguageFromPath('a.rs')).toBe('rust')
    // 整体覆盖：serverName 来自配置
    expect(entries.value.rust.lsp?.serverName).toBe('rust-analyzer')
  })

  it('TC-03-02 动态新增仅高亮语言（无 lsp 键 → needsLsp=false 但推断生效）', async () => {
    configListMock.mockResolvedValue(['languages/go'])
    configGetMock.mockImplementation((section: string) =>
      section === 'languages/go' ? { extensions: ['go'] } : null,
    )
    await loadLanguageRegistry()
    expect(inferLanguageFromPath('main.go')).toBe('go')
    expect(needsLsp('go')).toBe(false)
    expect(serverLanguages()).not.toContain('go')
  })

  it('TC-03-03 serverLanguages/needsLsp/normalize 派生（含 handles 归一）', () => {
    // 内置默认：cpp 有 lsp；yaml 无；javascript 经 typescript.handles 归一
    expect(serverLanguages()).toContain('cpp')
    expect(needsLsp('javascript')).toBe(true)
    expect(normalizeServerLanguage('javascript')).toBe('typescript')
    expect(normalizeServerLanguage('cpp')).toBe('cpp')
    expect(needsLsp('yaml')).toBe(false)
    expect(normalizeServerLanguage('toml')).toBeNull()
  })

  it('损坏配置条目跳过 + warn（其余语言正常）', async () => {
    configListMock.mockResolvedValue(['languages/broken', 'languages/rust'])
    configGetMock.mockImplementation((section: string) =>
      section === 'languages/broken' ? { extensions: [] } : null, // extensions 空 = 非法
    )
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await loadLanguageRegistry()
    expect(
      warn.mock.calls.some((c) => String(c[0]).includes('broken')),
      '损坏条目应 warn 跳过',
    ).toBe(true)
    expect(entries.value.rust).toBeDefined() // rust 退化为内置默认
    warn.mockRestore()
  })

  it('enabled=false 移出 LSP 清单（仅高亮语义）', async () => {
    configListMock.mockResolvedValue(['languages/python'])
    configGetMock.mockImplementation((section: string) =>
      section === 'languages/python'
        ? { extensions: ['py'], lsp: { serverName: 'pyright-langserver', enabled: false } }
        : null,
    )
    await loadLanguageRegistry()
    expect(needsLsp('python')).toBe(false)
    expect(serverLanguages()).not.toContain('python')
    expect(inferLanguageFromPath('a.py')).toBe('python') // 推断不受影响
  })

  it('reloadLanguageEntry：更新/删除回落内置', async () => {
    // 更新
    configGetMock.mockResolvedValue({ extensions: ['zig'], lsp: { serverName: 'zls' } })
    await reloadLanguageEntry('zig')
    expect(inferLanguageFromPath('a.zig')).toBe('zig')
    // 删除（get null）：非内置语言移除
    configGetMock.mockResolvedValue(null)
    await reloadLanguageEntry('zig')
    expect(inferLanguageFromPath('a.zig')).toBe('plaintext')
    // 删除（get null）：内置语言回落默认
    await reloadLanguageEntry('rust')
    expect(inferLanguageFromPath('a.rs')).toBe('rust')
  })

  it('ensureBuiltinLanguages：缺失才写入（已存在不覆盖）', async () => {
    configGetMock.mockResolvedValue(null)
    await ensureBuiltinLanguages()
    const sections = configSetMock.mock.calls.map((c) => c[0])
    expect(sections).toContain('languages/rust')
    expect(sections).toContain('languages/cpp')
    // 值形状：extensions + lsp（binaryPath/enabled 补默认）
    const rustCall = configSetMock.mock.calls.find((c) => c[0] === 'languages/rust')
    expect(rustCall?.[1].extensions).toEqual(['rs'])
    expect(rustCall?.[1].lsp.binaryPath).toBe('')
    expect(rustCall?.[1].lsp.enabled).toBe(true)

    // 已存在 → 不再 set
    configGetMock.mockResolvedValue({ extensions: ['rs'] })
    configSetMock.mockClear()
    await ensureBuiltinLanguages()
    expect(configSetMock).not.toHaveBeenCalled()
  })
})
