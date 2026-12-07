import { describe, it, expect } from 'vitest'
import { validateField, validateSection } from '../settings-validate'
import type { SettingFieldSchema } from '../settings-types'

const arraySchema: SettingFieldSchema = { type: 'array', default: [] }

describe('settings-validate array 类型（string 列表语义）', () => {
  describe('validateField', () => {
    it('全字符串数组合法并原样返回', () => {
      const value = ['*.log', 'vendor/', '/dist/']
      expect(validateField('pats', value, arraySchema)).toEqual(value)
    })

    it('空数组合法', () => {
      expect(validateField('pats', [], arraySchema)).toEqual([])
    })

    it('非数组值抛错', () => {
      expect(() => validateField('pats', '*.log', arraySchema)).toThrow('设置项 pats 需要字符串列表')
      expect(() => validateField('pats', { add: [] }, arraySchema)).toThrow('需要字符串列表')
      expect(() => validateField('pats', null, arraySchema)).toThrow('需要字符串列表')
    })

    it('非字符串元素抛错', () => {
      expect(() => validateField('pats', ['a', 1], arraySchema)).toThrow(
        '设置项 pats 的列表元素需要字符串',
      )
      expect(() => validateField('pats', [null], arraySchema)).toThrow('列表元素需要字符串')
      expect(() => validateField('pats', [['nested']], arraySchema)).toThrow('列表元素需要字符串')
    })
  })

  describe('validateSection', () => {
    it('字段缺失时回退 schema.default（[]）', () => {
      const { ok, errors, normalized } = validateSection({ pats: arraySchema }, {})
      expect(ok).toBe(true)
      expect(errors).toEqual([])
      expect(normalized.pats).toEqual([])
    })

    it('非法 array 值收集错误并回退 default', () => {
      const { ok, errors, normalized } = validateSection({ pats: arraySchema }, { pats: 'oops' })
      expect(ok).toBe(false)
      expect(errors).toHaveLength(1)
      expect(errors[0]).toContain('需要字符串列表')
      expect(normalized.pats).toEqual([])
    })

    it('合法值归一化通过', () => {
      const { ok, normalized } = validateSection(
        { pats: arraySchema },
        { pats: ['*.log'] },
      )
      expect(ok).toBe(true)
      expect(normalized.pats).toEqual(['*.log'])
    })
  })
})

// ── 插件 ui.settings manifest schema 运行时校验 ──

import { validateManifestSchema, PLUGIN_SETTINGS_ID_RE } from '../settings-validate'

describe('validateManifestSchema（manifest 不可信 JSON → 归一化 schema）', () => {
  it('合法全类型 schema 通过并归一化', () => {
    const { ok, errors, normalized } = validateManifestSchema({
      str: { type: 'string', default: 'kimi', description: '模型', placeholder: 'm' },
      num: { type: 'number', default: 14, min: 8, max: 32, step: 2 },
      bool: { type: 'boolean', default: true },
      en: { type: 'enum', default: 'on', enum: ['off', 'on'], enumLabels: { on: '开启' } },
      arr: { type: 'array', default: ['a'] },
      obj: {
        type: 'object',
        default: { enabled: true },
        properties: { enabled: { type: 'boolean', default: true } },
      },
    })
    expect(ok).toBe(true)
    expect(errors).toEqual([])
    expect(normalized.num).toEqual({ type: 'number', default: 14, min: 8, max: 32, step: 2 })
    expect(normalized.en.enumLabels).toEqual({ on: '开启' })
    expect(normalized.obj.properties?.enabled.default).toBe(true)
  })

  it('未知字段丢弃（向前兼容），已知字段保留', () => {
    const { ok, normalized } = validateManifestSchema({
      f: { type: 'boolean', default: false, futureField: 'x', another: [1] },
    })
    expect(ok).toBe(true)
    expect(normalized.f).toEqual({ type: 'boolean', default: false })
  })

  it('非对象 / 空对象 schema 拒绝', () => {
    expect(validateManifestSchema(null).ok).toBe(false)
    expect(validateManifestSchema('x').ok).toBe(false)
    expect(validateManifestSchema([]).ok).toBe(false)
    expect(validateManifestSchema({}).ok).toBe(false)
    expect(validateManifestSchema({}).errors[0]).toContain('非空对象')
  })

  it('type 非法或缺 default 拒绝', () => {
    expect(validateManifestSchema({ f: { type: 'color', default: '#fff' } }).ok).toBe(false)
    expect(validateManifestSchema({ f: { type: 'string' } }).ok).toBe(false)
  })

  it('default 与 type 不匹配拒绝（逐类型）', () => {
    expect(validateManifestSchema({ f: { type: 'number', default: 'x' } }).ok).toBe(false)
    expect(validateManifestSchema({ f: { type: 'boolean', default: 1 } }).ok).toBe(false)
    expect(validateManifestSchema({ f: { type: 'string', default: 1 } }).ok).toBe(false)
    expect(validateManifestSchema({ f: { type: 'array', default: [1] } }).ok).toBe(false)
    expect(validateManifestSchema({ f: { type: 'object', default: [] } }).ok).toBe(false)
  })

  it('enum：缺 enum / default 不在 enum 内拒绝', () => {
    expect(validateManifestSchema({ f: { type: 'enum', default: 'a' } }).ok).toBe(false)
    expect(validateManifestSchema({ f: { type: 'enum', default: 'x', enum: ['a', 'b'] } }).ok).toBe(false)
  })

  it('number 边界：min>max、default 越界拒绝', () => {
    expect(validateManifestSchema({ f: { type: 'number', default: 5, min: 10, max: 1 } }).ok).toBe(false)
    expect(validateManifestSchema({ f: { type: 'number', default: 0, min: 1 } }).ok).toBe(false)
    expect(validateManifestSchema({ f: { type: 'number', default: 9, max: 8 } }).ok).toBe(false)
    expect(validateManifestSchema({ f: { type: 'number', default: 4, step: 0 } }).ok).toBe(false)
  })

  it('properties 仅 object 可用且递归校验', () => {
    expect(
      validateManifestSchema({ f: { type: 'string', default: 's', properties: {} } }).ok,
    ).toBe(false)
    expect(
      validateManifestSchema({
        f: { type: 'object', default: {}, properties: { bad: { type: 'nope', default: 1 } } },
      }).ok,
    ).toBe(false)
    const r = validateManifestSchema({
      f: { type: 'object', default: {}, properties: { ok1: { type: 'boolean', default: true } } },
    })
    expect(r.ok).toBe(true)
  })

  it('任一字段非法则整体拒绝且 normalized 为空', () => {
    const { ok, errors, normalized } = validateManifestSchema({
      good: { type: 'boolean', default: true },
      bad: { type: 'number', default: 'x' },
    })
    expect(ok).toBe(false)
    expect(errors.length).toBe(1)
    expect(normalized).toEqual({})
  })

  it('PLUGIN_SETTINGS_ID_RE：短标识合法，路径/空/超长非法', () => {
    expect(PLUGIN_SETTINGS_ID_RE.test('models')).toBe(true)
    expect(PLUGIN_SETTINGS_ID_RE.test('my-domain_2')).toBe(true)
    expect(PLUGIN_SETTINGS_ID_RE.test('a/b')).toBe(false)
    expect(PLUGIN_SETTINGS_ID_RE.test('')).toBe(false)
    expect(PLUGIN_SETTINGS_ID_RE.test('a'.repeat(65))).toBe(false)
    expect(PLUGIN_SETTINGS_ID_RE.test('../editor')).toBe(false)
  })
})
