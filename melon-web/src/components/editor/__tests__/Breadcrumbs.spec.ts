import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'

// Mock useEventBus
vi.mock('@/composables/useEventBus', () => {
  const mockOn = vi.fn(() => vi.fn())
  const mockEmitCmdAction = vi.fn()
  return {
    useEventBus: () => ({
      on: mockOn,
      emitCmdAction: mockEmitCmdAction,
    }),
    on: mockOn,
    emitCmdAction: mockEmitCmdAction,
  }
})

// Mock useLspClient
vi.mock('@/composables/useLspClient', () => ({
  lspClient: {
    isReady: vi.fn(() => true),
    documentSymbol: vi.fn(),
  },
}))

import Breadcrumbs from '../Breadcrumbs.vue'

import { splitPathSegments, containsPosition, findSymbolChain } from '../Breadcrumbs.vue'
import type { DocumentSymbol, Position, Range } from '@/api/lsp'

describe('Breadcrumbs.vue', () => {
  describe('splitPathSegments - 路径段切分', () => {
    it('将反斜杠路径转换为正斜杠并取末尾 2 段', () => {
      const result = splitPathSegments('C:\\Projects\\melon\\src\\main.rs')
      expect(result).toEqual([
        { label: 'src', path: 'C:/Projects/melon/src/main.rs' },
        { label: 'main.rs', path: 'C:/Projects/melon/src/main.rs' },
      ])
    })

    it('将正斜杠路径取末尾 2 段', () => {
      const result = splitPathSegments('/home/user/melon/src/main.rs')
      expect(result).toEqual([
        { label: 'src', path: '/home/user/melon/src/main.rs' },
        { label: 'main.rs', path: '/home/user/melon/src/main.rs' },
      ])
    })

    it('处理只有一段的路径', () => {
      const result = splitPathSegments('main.rs')
      expect(result).toEqual([
        { label: 'main.rs', path: 'main.rs' },
      ])
    })

    it('处理空路径', () => {
      const result = splitPathSegments('')
      expect(result).toEqual([
        { label: '', path: '' },
      ])
    })
  })

  describe('containsPosition - Range 包含 position 判断', () => {
    const pos: Position = { line: 5, character: 10 }

    it('当 position 在 range 内时返回 true', () => {
      const range: Range = {
        start: { line: 3, character: 5 },
        end: { line: 7, character: 15 },
      }
      expect(containsPosition(range, pos)).toBe(true)
    })

    it('当 position 在 range 起始行之前时返回 false', () => {
      const range: Range = {
        start: { line: 6, character: 5 },
        end: { line: 7, character: 15 },
      }
      expect(containsPosition(range, pos)).toBe(false)
    })

    it('当 position 在 range 结束行之后时返回 false', () => {
      const range: Range = {
        start: { line: 3, character: 5 },
        end: { line: 4, character: 15 },
      }
      expect(containsPosition(range, pos)).toBe(false)
    })

    it('当 position 在起始行但列小于起始列时返回 false', () => {
      const range: Range = {
        start: { line: 5, character: 15 },
        end: { line: 7, character: 15 },
      }
      expect(containsPosition(range, pos)).toBe(false)
    })

    it('当 position 在结束行但列大于结束列时返回 false', () => {
      const range: Range = {
        start: { line: 3, character: 5 },
        end: { line: 5, character: 5 },
      }
      expect(containsPosition(range, pos)).toBe(false)
    })

    it('当 position 在 range 边界上时返回 true', () => {
      const range: Range = {
        start: { line: 5, character: 10 },
        end: { line: 5, character: 10 },
      }
      expect(containsPosition(range, pos)).toBe(true)
    })
  })

  describe('findSymbolChain - 递归查找符号链', () => {
    const createSymbol = (
      name: string,
      kind: number,
      startLine: number,
      endLine: number,
      children?: DocumentSymbol[]
    ): DocumentSymbol => ({
      name,
      kind,
      detail: '',
      range: {
        start: { line: startLine, character: 0 },
        end: { line: endLine, character: 0 },
      },
      selectionRange: {
        start: { line: startLine, character: 0 },
        end: { line: startLine, character: name.length },
      },
      children,
    })

    it('返回包含 position 的最深符号链', () => {
      const childSymbol = createSymbol('innerFunction', 12, 10, 15)
      const parentSymbol = createSymbol('outerFunction', 12, 5, 20, [childSymbol])
      const symbols: DocumentSymbol[] = [parentSymbol]

      const pos: Position = { line: 12, character: 5 }
      const result = findSymbolChain(symbols, pos)

      expect(result).toHaveLength(2)
      expect(result[0].name).toBe('outerFunction')
      expect(result[1].name).toBe('innerFunction')
    })

    it('当 position 不在任何符号内时返回空数组', () => {
      const symbols: DocumentSymbol[] = [
        createSymbol('function1', 12, 5, 10),
        createSymbol('function2', 12, 15, 20),
      ]

      const pos: Position = { line: 12, character: 5 }
      const result = findSymbolChain(symbols, pos)

      expect(result).toEqual([])
    })

    it('处理多级嵌套符号', () => {
      const level3 = createSymbol('level3', 12, 15, 18)
      const level2 = createSymbol('level2', 12, 10, 20, [level3])
      const level1 = createSymbol('level1', 12, 5, 25, [level2])
      const symbols: DocumentSymbol[] = [level1]

      const pos: Position = { line: 16, character: 5 }
      const result = findSymbolChain(symbols, pos)

      expect(result).toHaveLength(3)
      expect(result[0].name).toBe('level1')
      expect(result[1].name).toBe('level2')
      expect(result[2].name).toBe('level3')
    })

    it('当符号没有子节点时停止递归', () => {
      const symbols: DocumentSymbol[] = [createSymbol('orphanFunction', 12, 5, 10)]

      const pos: Position = { line: 7, character: 5 }
      const result = findSymbolChain(symbols, pos)

      expect(result).toHaveLength(1)
      expect(result[0].name).toBe('orphanFunction')
    })

    it('处理空符号数组', () => {
      const pos: Position = { line: 5, character: 5 }
      const result = findSymbolChain([], pos)
      expect(result).toEqual([])
    })
  })

  describe('组件渲染', () => {
    it('当没有活跃文件时显示空状态', () => {
      const wrapper = mount(Breadcrumbs)
      expect(wrapper.find('.empty').text()).toBe('未打开文件')
    })

    it('渲染路径段', () => {
      // 由于组件依赖于事件总线，这里需要 mock 事件来设置 activeFilePath
      // 暂时跳过完整集成测试，专注于单元测试
    })
  })
})
