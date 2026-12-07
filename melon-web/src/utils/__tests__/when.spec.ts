import { describe, it, expect, vi, beforeEach } from 'vitest'

import { compileWhen, evalWhen, extractIdentifiers, _resetWhenCacheForTest } from '../../utils/when'
import type { ContextKeyValue } from '@/composables/useContextKeys'

/** 便捷：以键值表直接求值 */
function ev(expr: string, keys: Record<string, ContextKeyValue> = {}): boolean {
  return evalWhen(expr, keys)
}

describe('utils/when —— when 表达式求值器（VS Code 子集）', () => {
  beforeEach(() => {
    _resetWhenCacheForTest()
  })

  describe('裸键真值规则', () => {
    it('裸键 ≡ key == true', () => {
      expect(ev('resourceIsFolder', { resourceIsFolder: true })).toBe(true)
      expect(ev('resourceIsFolder', { resourceIsFolder: false })).toBe(false)
    })

    it('undefined/null/false 同为假', () => {
      expect(ev('k', {})).toBe(false)
      expect(ev('k', { k: null })).toBe(false)
      expect(ev('k', { k: false })).toBe(false)
    })

    it('数字/字符串不隐式真值（tabCount 单独出现恒 false，必须写 tabCount > 0）', () => {
      expect(ev('tabCount', { tabCount: 3 })).toBe(false)
      expect(ev('tabCount', { tabCount: 0 })).toBe(false)
      expect(ev('resourcePath', { resourcePath: 'src' })).toBe(false)
      expect(ev('tabCount > 0', { tabCount: 3 })).toBe(true)
    })

    it('true/false 字面量', () => {
      expect(ev('true')).toBe(true)
      expect(ev('false')).toBe(false)
    })
  })

  describe('! 运算符', () => {
    it('!裸键', () => {
      expect(ev('!resourceIsFolder', { resourceIsFolder: false })).toBe(true)
      expect(ev('!resourceIsFolder', {})).toBe(true) // 未设置也满足 !
      expect(ev('!resourceIsFolder', { resourceIsFolder: true })).toBe(false)
    })

    it('!嵌套', () => {
      expect(ev('!!k', { k: true })).toBe(true)
      expect(ev('!!k', { k: false })).toBe(false)
      expect(ev('!(!k || k)', { k: true })).toBe(false)
    })
  })

  describe('== / !=', () => {
    it('字符串比较（单双引号均可）', () => {
      expect(ev(`resourcePath == 'src/main.rs'`, { resourcePath: 'src/main.rs' })).toBe(true)
      expect(ev(`resourcePath == "src/main.rs"`, { resourcePath: 'src/main.rs' })).toBe(true)
      expect(ev(`resourcePath != 'x'`, { resourcePath: 'y' })).toBe(true)
      expect(ev(`resourcePath == 'x'`, { resourcePath: 'y' })).toBe(false)
    })

    it('数值相等', () => {
      expect(ev('tabCount == 1', { tabCount: 1 })).toBe(true)
      expect(ev('tabCount == 2', { tabCount: 1 })).toBe(false)
    })

    it('布尔与裸键混用：resourceIsFolder == true', () => {
      expect(ev('resourceIsFolder == true', { resourceIsFolder: true })).toBe(true)
      expect(ev('resourceIsFolder == false', { resourceIsFolder: false })).toBe(true)
    })

    it('跨类型 == 为 false（不隐式转换）', () => {
      expect(ev('tabCount == "1"', { tabCount: 1 })).toBe(false)
      expect(ev('tabCount == true', { tabCount: 1 })).toBe(false)
    })

    it('undefined/null 相互 ==（缺失态等同）', () => {
      expect(ev('k == null', {})).toBe(true)
      expect(ev('k == null', { k: null })).toBe(true)
      expect(ev('k == null', { k: false })).toBe(false)
      expect(ev('k != null', { k: 'x' })).toBe(true)
    })
  })

  describe('< <= > >=（仅数值）', () => {
    it('数值比较', () => {
      expect(ev('tabCount > 1', { tabCount: 2 })).toBe(true)
      expect(ev('tabCount > 1', { tabCount: 1 })).toBe(false)
      expect(ev('tabCount >= 1', { tabCount: 1 })).toBe(true)
      expect(ev('tabCount < 3', { tabCount: 2 })).toBe(true)
      expect(ev('tabCount <= 2', { tabCount: 2 })).toBe(true)
    })

    it('任一侧非 number → false', () => {
      expect(ev('tabCount > 1', {})).toBe(false)
      expect(ev('resourcePath > 1', { resourcePath: 'abc' })).toBe(false)
      expect(ev('tabCount > "a"', { tabCount: 1 })).toBe(false)
    })

    it('小数字面量', () => {
      expect(ev('tabCount > 0.5', { tabCount: 1 })).toBe(true)
    })
  })

  describe('&& || 优先级与括号', () => {
    it('&& 优先于 ||', () => {
      // a || b && c  ≡  a || (b && c)
      const keys = { a: true, b: false, c: true }
      expect(ev('a || b && c', keys)).toBe(true)
      const keys2 = { a: false, b: false, c: true }
      expect(ev('a || b && c', keys2)).toBe(false)
    })

    it('括号改变结合', () => {
      expect(ev('(a || b) && c', { a: true, b: false, c: false })).toBe(false)
      expect(ev('(tabCount > 1) && resourceIsFolder', { tabCount: 2, resourceIsFolder: true })).toBe(true)
    })

    it('典型菜单条件', () => {
      expect(
        ev('resourceIsFolder && !resourceIsRoot', { resourceIsFolder: true, resourceIsRoot: false }),
      ).toBe(true)
      expect(
        ev('resourceIsFolder && !resourceIsRoot', { resourceIsFolder: true, resourceIsRoot: true }),
      ).toBe(false)
      expect(ev('tabCount > 1 && connected', { tabCount: 3, connected: true })).toBe(true)
    })
  })

  describe('未知键为假', () => {
    it('未设置的键参与比较按缺失语义', () => {
      expect(ev('nope > 1', {})).toBe(false)
      expect(ev('nope == true', {})).toBe(false)
      expect(ev('!nope', {})).toBe(true)
    })
  })

  describe('非法表达式恒 false + warn', () => {
    it.each([
      ['空串', ''],
      ['连续运算符', 'a && && b'],
      ['连续标识符', 'a b'],
      ['未闭合括号', '(a && b'],
      ['多余右括号', 'a) && b'],
      ['未闭合字符串', `k == 'abc`],
      ['悬空比较', 'a =='],
      ['单 ==', 'a = b'],
      ['非法字符', 'k == @'],
      ['单 |', 'a | b'],
    ])('%s → 恒 false + warn', (_name, expr) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      expect(ev(expr)).toBe(false)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toContain('解析失败')
      warn.mockRestore()
    })

    it('同一非法表达式 warn 一次（缓存）', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      ev('a ==')
      ev('a ==')
      expect(warn).toHaveBeenCalledTimes(1)
      warn.mockRestore()
    })
  })

  describe('编译缓存', () => {
    it('同表达式编译一次（谓词单例）', () => {
      const p1 = compileWhen('tabCount > 1 && connected')
      const p2 = compileWhen('tabCount > 1 && connected')
      expect(p1).toBe(p2)
    })

    it('不同表达式各自编译', () => {
      const p1 = compileWhen('a')
      const p2 = compileWhen('b')
      expect(p1).not.toBe(p2)
    })
  })

  describe('compileWhen 谓词形态（getter 注入）', () => {
    it('以 getter 求值而非仅快照', () => {
      const pred = compileWhen('tabCount > 1')
      expect(pred((k) => (k === 'tabCount' ? 5 : undefined))).toBe(true)
      expect(pred(() => undefined)).toBe(false)
    })
  })

  describe('extractIdentifiers（贡献静态检查用）', () => {
    it('提取全部标识符（true/false 除外）', () => {
      expect(extractIdentifiers('resourceIsFolder && !resourceIsRoot == true')).toEqual([
        'resourceIsFolder',
        'resourceIsRoot',
      ])
      expect(extractIdentifiers('tabCount > 1')).toEqual(['tabCount'])
    })

    it('tokenize 失败返回 null（extractIdentifiers 工作在词法层，不判语法）', () => {
      expect(extractIdentifiers('k == @')).toBeNull()
      expect(extractIdentifiers("k == 'unclosed")).toBeNull()
      expect(extractIdentifiers('a &&')).toEqual(['a']) // 词法合法（语法错误由 compileWhen warn）
      expect(extractIdentifiers('')).toEqual([]) // 空串无 token，非失败
    })
  })
})
