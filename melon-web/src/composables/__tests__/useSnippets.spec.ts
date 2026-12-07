import { describe, it, expect, vi, beforeEach } from 'vitest'

// vi.hoisted 确保 mock 变量在 vi.mock 工厂中可访问（避免 hoisting 问题）
const { configGetMock, configSetMock, registerProviderMock } = vi.hoisted(() => ({
  configGetMock: vi.fn(),
  configSetMock: vi.fn(),
  registerProviderMock: vi.fn(),
}))

// mock configApi（避免真实 RPC 调用）
vi.mock('@/api/config', () => ({
  configApi: {
    get: configGetMock,
    set: configSetMock,
  },
}))

// mock monaco-editor（useSnippets.ts 用 import * as monaco，需要 named exports）
// useSnippets.ts 访问 monaco.languages.CompletionItemKind.Snippet 和
// monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
vi.mock('monaco-editor', () => ({
  languages: {
    registerCompletionItemProvider: registerProviderMock,
    CompletionItemKind: { Snippet: 15 },
    CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
  },
  KeyMod: { CtrlCmd: 2048, Shift: 1024 },
  KeyCode: { KeyS: 49 },
}))

import {
  loadSnippets,
  registerSnippetProvider,
  ensureBuiltinSnippets,
  initSnippets,
  saveSnippets,
  _resetForTest,
  _getCachedSnippets,
} from '../useSnippets'
import { DEFAULT_SNIPPETS } from '@/config/default-snippets'

describe('useSnippets', () => {
  beforeEach(() => {
    _resetForTest()
    configGetMock.mockReset()
    configSetMock.mockReset()
    registerProviderMock.mockReset()
  })

  describe('loadSnippets', () => {
    it('从 #core-config 加载 snippet 并缓存', async () => {
      configGetMock.mockResolvedValue({
        main: { prefix: 'main', body: 'fn main() {}', description: 'main fn' },
        fn: { prefix: 'fn', body: 'fn ${1:name}() {}' },
      })

      const result = await loadSnippets('rust')

      expect(configGetMock).toHaveBeenCalledWith('snippets/rust', 'shared')
      expect(result).toHaveLength(2)
      expect(result[0]).toMatchObject({ prefix: 'main', body: 'fn main() {}' })
      // 缓存命中
      const cached = _getCachedSnippets('rust')
      expect(cached).toHaveLength(2)
    })

    it('命中缓存时不重复 RPC', async () => {
      configGetMock.mockResolvedValue({ main: { prefix: 'main', body: 'fn main()' } })
      await loadSnippets('rust')
      await loadSnippets('rust')
      expect(configGetMock).toHaveBeenCalledTimes(1)
    })

    it('section 不存在时返回空数组', async () => {
      configGetMock.mockResolvedValue(null)
      const result = await loadSnippets('rust')
      expect(result).toEqual([])
    })

    it('数据非对象时返回空数组', async () => {
      configGetMock.mockResolvedValue('not an object')
      const result = await loadSnippets('rust')
      expect(result).toEqual([])
    })

    it('过滤掉缺少 prefix 或 body 的无效 snippet', async () => {
      configGetMock.mockResolvedValue({
        valid: { prefix: 'valid', body: 'valid body' },
        noPrefix: { body: 'no prefix' },
        noBody: { prefix: 'noBody' },
        notObject: 'string',
      })
      const result = await loadSnippets('rust')
      expect(result).toHaveLength(1)
      expect(result[0].prefix).toBe('valid')
    })

    it('RPC 失败时静默返回空数组', async () => {
      configGetMock.mockRejectedValue(new Error('RPC failed'))
      const result = await loadSnippets('rust')
      expect(result).toEqual([])
    })

    it('并发调用同一语言只触发一次 RPC', async () => {
      configGetMock.mockResolvedValue({ main: { prefix: 'main', body: 'fn main()' } })
      await Promise.all([loadSnippets('rust'), loadSnippets('rust'), loadSnippets('rust')])
      expect(configGetMock).toHaveBeenCalledTimes(1)
    })
  })

  describe('registerSnippetProvider', () => {
    it('注册 Monaco CompletionItemProvider', async () => {
      configGetMock.mockResolvedValue({ main: { prefix: 'main', body: 'fn main()' } })
      await loadSnippets('rust')

      registerSnippetProvider('rust')

      expect(registerProviderMock).toHaveBeenCalledTimes(1)
      expect(registerProviderMock).toHaveBeenCalledWith('rust', expect.any(Object))
    })

    it('同一语言重复调用只注册一次（幂等）', () => {
      registerSnippetProvider('rust')
      registerSnippetProvider('rust')
      registerSnippetProvider('rust')
      expect(registerProviderMock).toHaveBeenCalledTimes(1)
    })

    it('Provider 的 provideCompletionItems 返回 snippet 建议', async () => {
      configGetMock.mockResolvedValue({
        main: { prefix: 'main', body: 'fn main() {\n    ${1}\n}', description: 'main fn' },
      })
      await loadSnippets('rust')
      registerSnippetProvider('rust')

      const provider = registerProviderMock.mock.calls[0][1]
      const mockModel = {
        getWordUntilPosition: () => ({ startColumn: 1, endColumn: 5 }),
      }
      const result = await provider.provideCompletionItems(mockModel, { lineNumber: 1, column: 5 })

      expect(result.suggestions).toHaveLength(1)
      const suggestion = result.suggestions[0]
      expect(suggestion.label).toBe('main')
      expect(suggestion.insertText).toBe('fn main() {\n    ${1}\n}')
      expect(suggestion.kind).toBeDefined() // CompletionItemKind.Snippet
      expect(suggestion.insertTextRules).toBeDefined() // InsertAsSnippet
      expect(suggestion.detail).toBe('main fn')
    })

    it('无 snippet 时返回空建议', async () => {
      configGetMock.mockResolvedValue(null)
      await loadSnippets('rust')
      registerSnippetProvider('rust')

      const provider = registerProviderMock.mock.calls[0][1]
      const mockModel = {
        getWordUntilPosition: () => ({ startColumn: 1, endColumn: 1 }),
      }
      const result = await provider.provideCompletionItems(mockModel, { lineNumber: 1, column: 1 })
      expect(result.suggestions).toEqual([])
    })
  })

  describe('ensureBuiltinSnippets', () => {
    it('section 不存在时写入默认 snippet', async () => {
      configGetMock.mockResolvedValue(null)

      await ensureBuiltinSnippets(['rust'])

      expect(configSetMock).toHaveBeenCalledWith(
        'snippets/rust',
        DEFAULT_SNIPPETS['snippets/rust'],
        'shared'
      )
    })

    it('section 已存在时不覆盖', async () => {
      configGetMock.mockResolvedValue({ custom: { prefix: 'custom', body: 'custom' } })

      await ensureBuiltinSnippets(['rust'])

      expect(configSetMock).not.toHaveBeenCalled()
    })

    it('多语言并行预置', async () => {
      configGetMock.mockResolvedValue(null)

      await ensureBuiltinSnippets(['rust', 'markdown'])

      expect(configSetMock).toHaveBeenCalledTimes(2)
      expect(configSetMock).toHaveBeenCalledWith(
        'snippets/rust',
        DEFAULT_SNIPPETS['snippets/rust'],
        'shared'
      )
      expect(configSetMock).toHaveBeenCalledWith(
        'snippets/markdown',
        DEFAULT_SNIPPETS['snippets/markdown'],
        'shared'
      )
    })

    it('RPC 失败时不抛错（静默降级）', async () => {
      configGetMock.mockRejectedValue(new Error('RPC failed'))

      await expect(ensureBuiltinSnippets(['rust'])).resolves.not.toThrow()
      expect(configSetMock).not.toHaveBeenCalled()
    })

    it('未知语言跳过（无默认 snippet）', async () => {
      configGetMock.mockResolvedValue(null)

      await ensureBuiltinSnippets(['unknown-lang' as any])

      expect(configSetMock).not.toHaveBeenCalled()
    })
  })

  describe('initSnippets', () => {
    it('完整初始化：预置 + 注册 Provider + 预加载', async () => {
      configGetMock.mockResolvedValue(null)

      await initSnippets(['rust', 'markdown'])

      // 预置默认
      expect(configSetMock).toHaveBeenCalledTimes(2)
      // 注册 Provider
      expect(registerProviderMock).toHaveBeenCalledTimes(2)
      // 预加载到缓存
      expect(_getCachedSnippets('rust')).toEqual([])
      expect(_getCachedSnippets('markdown')).toEqual([])
    })

    it('已存在 snippet 时不预置但仍然注册和加载', async () => {
      configGetMock.mockResolvedValue({
        main: { prefix: 'main', body: 'fn main()' },
      })

      await initSnippets(['rust'])

      expect(configSetMock).not.toHaveBeenCalled()
      expect(registerProviderMock).toHaveBeenCalledTimes(1)
      expect(_getCachedSnippets('rust')).toHaveLength(1)
    })
  })

  describe('saveSnippets', () => {
    it('写入 #core-config 并刷新缓存', async () => {
      const newSnippets = {
        custom: { prefix: 'custom', body: 'custom body', description: '自定义' },
      }

      await saveSnippets('rust', newSnippets)

      expect(configSetMock).toHaveBeenCalledWith('snippets/rust', newSnippets, 'shared')
      expect(_getCachedSnippets('rust')).toHaveLength(1)
      expect(_getCachedSnippets('rust')![0].prefix).toBe('custom')
    })

    it('过滤无效 snippet 后写入缓存', async () => {
      const invalid = {
        valid: { prefix: 'valid', body: 'valid' },
        noPrefix: { body: 'no prefix' },
      }

      // 故意传入含无效 snippet 的数据，测试 saveSnippets 的过滤逻辑
      await saveSnippets('rust', invalid as any)

      expect(_getCachedSnippets('rust')).toHaveLength(1)
      expect(_getCachedSnippets('rust')![0].prefix).toBe('valid')
    })
  })
})
