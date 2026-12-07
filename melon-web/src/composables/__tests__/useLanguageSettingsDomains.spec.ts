// useLanguageSettingsDomains 单测：语言注册表 → settingsRegistry 动态域同步
// 覆盖：import 即注册内置 LSP 语言域 / load·reload 差量同步 / apply handler 补位热刷新 /
// schema 顶层三键完整（validateSection 整 section 覆盖不丢字段）/ 非内置语言默认基底 /
// 域生命周期动作（createLanguageDomain 全新·补 lsp·冲突·非法输入 / deleteLanguageDomain）
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { nextTick } from 'vue'

const { configListMock, configGetMock, configSetMock, configDeleteMock, applyCalls, reloadLanguagesMock } =
  vi.hoisted(() => ({
    configListMock: vi.fn(),
    configGetMock: vi.fn(),
    configSetMock: vi.fn(),
    configDeleteMock: vi.fn(),
    /** registerApply 调用捕获（普通数组，不受 clearAllMocks 影响） */
    applyCalls: [] as [string, () => void][],
    reloadLanguagesMock: vi.fn(),
  }))

vi.mock('@/api/config', () => ({
  configApi: {
    get: configGetMock,
    set: configSetMock,
    list: configListMock,
    delete: configDeleteMock,
  },
}))

// mock useSettings（registerPrefixRoute 注册期调用；registerApply 供 handler 行为断言）
vi.mock('../useSettings', () => ({
  registerPrefixRoute: vi.fn(),
  useSettings: () => ({
    registerApply: (id: string, handler: () => void) => applyCalls.push([id, handler]),
  }),
}))

// mock lspApi（仅 reloadLanguages；避免拉入 monaco/rpcClient 链）
vi.mock('@/api/lsp', () => ({
  lspApi: { reloadLanguages: reloadLanguagesMock },
}))

import '../useLanguageSettingsDomains'
import {
  createLanguageDomain,
  deleteLanguageDomain,
  isBuiltinLanguage,
  isValidLanguageId,
} from '../useLanguageSettingsDomains'
import { settingsRegistry } from '../settings-registry'
import { validateSection } from '../settings-validate'
import { useLanguageRegistry } from '../useLanguageRegistry'

const { loadLanguageRegistry, reloadLanguageEntry } = useLanguageRegistry()

/** 内置默认表中含 lsp 声明的 8 语言 */
const BUILTIN_LSP_LANGS = ['cpp', 'css', 'html', 'json', 'python', 'rust', 'typescript', 'vue']

describe('useLanguageSettingsDomains（语言设置域动态注册）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    configListMock.mockResolvedValue([])
    configGetMock.mockResolvedValue(null)
    configSetMock.mockResolvedValue(undefined)
    reloadLanguagesMock.mockResolvedValue({ loaded: BUILTIN_LSP_LANGS })
  })

  it('import 即注册：内置 8 个 LSP 语言域，纯高亮语言与 lsp 占位域不注册', () => {
    for (const lang of BUILTIN_LSP_LANGS) {
      const reg = settingsRegistry.getById(`languages/${lang}`)
      expect(reg, `languages/${lang}`).toBeDefined()
      expect(reg!.category).toBe('lsp')
      expect(reg!.scope).toBe('global')
      expect(reg!.label).toBe(lang)
    }
    // javascript 是 typescript.handles 归一的纯前端推断条目（无 lsp 声明）
    expect(settingsRegistry.getById('languages/javascript')).toBeUndefined()
    expect(settingsRegistry.getById('lsp')).toBeUndefined()
  })

  it('schema 顶层键与 LanguageEntry 同形：extensions/aliases/lsp（整 section 覆盖不丢字段）', () => {
    const reg = settingsRegistry.getById('languages/rust')!
    expect(Object.keys(reg.schema).sort()).toEqual(['aliases', 'extensions', 'lsp'])
    const lsp = reg.schema.lsp as any
    expect(Object.keys(lsp.properties).sort()).toEqual([
      'binaryPath',
      'enabled',
      'envVar',
      'handles',
      'pathBin',
      'readyStrategy',
      'serverName',
      'spawnArgs',
    ])
    // 内置基底：rust 的 readyStrategy 缺省 rustAnalyzer、binaryPath 缺省空（PATH 自动发现）
    expect(lsp.properties.readyStrategy.default).toBe('rustAnalyzer')
    expect(lsp.properties.binaryPath.default).toBe('')
    expect(lsp.properties.enabled.default).toBe(true)
  })

  it('validateSection 归一化保留三顶层键与 lsp 未知子键（setDomain 写回不丢字段）', () => {
    const reg = settingsRegistry.getById('languages/rust')!
    // 模拟 SettingsView onApply 提交的原始 section 值（无 aliases、lsp 含未来新增子键）
    const raw = {
      extensions: ['rs'],
      lsp: { serverName: 'rust-analyzer', binaryPath: 'D:/tools/rust-analyzer.exe', futureField: 1 },
    }
    const { ok, normalized } = validateSection(reg.schema, raw as Record<string, unknown>)
    expect(ok).toBe(true)
    expect(normalized.extensions).toEqual(['rs'])
    expect(normalized.aliases).toEqual([]) // schema default 兜底补齐
    const lsp = normalized.lsp as Record<string, unknown>
    expect(lsp.binaryPath).toBe('D:/tools/rust-analyzer.exe')
    expect(lsp.futureField).toBe(1) // lsp 子对象内未知子键保留
  })

  it('load 差量同步：配置新增带 lsp 的语言（go+zls）→ 注册域，默认基底取条目值', async () => {
    configListMock.mockResolvedValue(['languages/go'])
    configGetMock.mockImplementation((section: string) =>
      section === 'languages/go'
        ? { extensions: ['go'], lsp: { serverName: 'zls', binaryPath: '/opt/zls' } }
        : null,
    )
    await loadLanguageRegistry()
    await nextTick()
    const reg = settingsRegistry.getById('languages/go')
    expect(reg).toBeDefined()
    const lsp = (reg!.schema.lsp as any).properties
    expect(lsp.serverName.default).toBe('zls')
    expect(lsp.binaryPath.default).toBe('/opt/zls') // 非内置语言：条目值为默认基底
    expect(lsp.readyStrategy.default).toBe('initializeDone') // 缺省策略
    expect(lsp.handles.default).toEqual(['go'])
  })

  it('reload 差量注销：lsp 声明消失（go 回落仅高亮）→ 域注销', async () => {
    // 自包含前置：先注册带 lsp 的 go
    configListMock.mockResolvedValue(['languages/go'])
    configGetMock.mockResolvedValue({ extensions: ['go'], lsp: { serverName: 'zls' } })
    await loadLanguageRegistry()
    await nextTick()
    expect(settingsRegistry.getById('languages/go')).toBeDefined()

    configGetMock.mockResolvedValue({ extensions: ['go'] }) // 无 lsp 键
    await reloadLanguageEntry('go')
    await nextTick()
    expect(settingsRegistry.getById('languages/go')).toBeUndefined()
  })

  it('apply handler 补位：刷新前端注册表条目 + 后端 specs 热重载', async () => {
    // 自包含前置：注册 zig 并捕获其 apply handler（import 期的注册记录已被 clearAllMocks 清除）
    configListMock.mockResolvedValue(['languages/zig'])
    configGetMock.mockResolvedValue({ extensions: ['zig'], lsp: { serverName: 'zls' } })
    await loadLanguageRegistry()
    await nextTick()
    const zigApply = applyCalls.find(([id]) => id === 'languages/zig')?.[1]
    expect(zigApply).toBeTypeOf('function')
    expect(zigApply).toBeDefined()

    configGetMock.mockClear()
    configGetMock.mockResolvedValue({ extensions: ['zig'], lsp: { serverName: 'zls' } })
    zigApply!()
    await nextTick()
    await nextTick()
    expect(configGetMock).toHaveBeenCalledWith('languages/zig', 'shared')
    expect(reloadLanguagesMock).toHaveBeenCalled()
  })

  // ── 域生命周期动作（createLanguageDomain / deleteLanguageDomain）──

  /** 内存 section 存储（create/delete 测试共用；set/delete 落 Map，get 从 Map 读） */
  function useSectionStore(): Map<string, unknown> {
    const sections = new Map<string, unknown>()
    configGetMock.mockImplementation((s: string) => (sections.has(s) ? sections.get(s) : null))
    configSetMock.mockImplementation(async (s: string, v: unknown) => {
      sections.set(s, v)
    })
    configDeleteMock.mockImplementation(async (s: string) => {
      sections.delete(s)
    })
    configListMock.mockImplementation(async () => [...sections.keys()])
    return sections
  }

  it('createLanguageDomain 全新语言：最小完整条目写入 + 域同步注册 + 后端重载', async () => {
    useSectionStore()
    const id = await createLanguageDomain({
      languageId: 'zig',
      extensions: 'zig, .zon;',
      serverName: 'zls',
      binaryPath: 'D:/tools/zls.exe',
    })
    expect(id).toBe('languages/zig')
    expect(configSetMock).toHaveBeenCalledWith(
      'languages/zig',
      {
        extensions: ['zig', 'zon'], // 分隔符切分 + 去点 + 小写归一
        lsp: { serverName: 'zls', binaryPath: 'D:/tools/zls.exe', enabled: true },
      },
      'shared',
    )
    expect(reloadLanguagesMock).toHaveBeenCalled()
    // createLanguageDomain resolve 时域已注册（补位同步不等广播）
    expect(settingsRegistry.getById('languages/zig')).toBeDefined()
  })

  it('createLanguageDomain 补 lsp：读-改-写保留现有 extensions/aliases', async () => {
    const sections = useSectionStore()
    sections.set('languages/go', { extensions: ['go'], aliases: ['Golang'] })
    await createLanguageDomain({ languageId: 'go', extensions: 'ignored', serverName: 'gopls' })
    expect(configSetMock).toHaveBeenCalledWith(
      'languages/go',
      {
        extensions: ['go'], // 沿用现有，不采信输入
        aliases: ['Golang'], // 未知顶层键原样保留
        lsp: { serverName: 'gopls', binaryPath: '', enabled: true },
      },
      'shared',
    )
    expect(settingsRegistry.getById('languages/go')).toBeDefined()
  })

  it('createLanguageDomain 冲突/非法输入：拒绝且不写', async () => {
    const sections = useSectionStore()
    sections.set('languages/rust', { extensions: ['rs'], lsp: { serverName: 'rust-analyzer' } })
    await expect(
      createLanguageDomain({ languageId: 'rust', extensions: 'rs', serverName: 'x' }),
    ).rejects.toThrow('已存在')
    await expect(
      createLanguageDomain({ languageId: 'bad id!', extensions: 'x', serverName: 'x' }),
    ).rejects.toThrow('语言 id')
    await expect(createLanguageDomain({ languageId: 'zig', extensions: 'zig', serverName: '' })).rejects.toThrow(
      'serverName',
    )
    await expect(createLanguageDomain({ languageId: 'zig', extensions: '  ', serverName: 'x' })).rejects.toThrow(
      '后缀',
    )
    expect(configSetMock).not.toHaveBeenCalled()
    expect(isValidLanguageId('zig')).toBe(true)
    expect(isValidLanguageId('bad id!')).toBe(false)
  })

  it('deleteLanguageDomain：自建语言删除 → 域注销；section 不存在抛错', async () => {
    const sections = useSectionStore()
    sections.set('languages/zig', { extensions: ['zig'], lsp: { serverName: 'zls' } })
    await useLanguageRegistry().loadLanguageRegistry()
    await nextTick()
    expect(settingsRegistry.getById('languages/zig')).toBeDefined()

    await deleteLanguageDomain('zig')
    expect(configDeleteMock).toHaveBeenCalledWith('languages/zig', 'shared')
    expect(settingsRegistry.getById('languages/zig')).toBeUndefined()

    await expect(deleteLanguageDomain('zig')).rejects.toThrow('不存在')
  })

  it('deleteLanguageDomain 内置语言：删除 = 回落内置默认，域保留', async () => {
    const sections = useSectionStore()
    sections.set('languages/rust', {
      extensions: ['rs'],
      lsp: { serverName: 'rust-analyzer', binaryPath: 'D:/custom/ra.exe' },
    })
    expect(isBuiltinLanguage('rust')).toBe(true)
    expect(isBuiltinLanguage('zig')).toBe(false)
    await deleteLanguageDomain('rust')
    expect(configDeleteMock).toHaveBeenCalledWith('languages/rust', 'shared')
    // 回落内置默认（含 lsp 声明）→ 域仍在注册表
    expect(settingsRegistry.getById('languages/rust')).toBeDefined()
  })
})
