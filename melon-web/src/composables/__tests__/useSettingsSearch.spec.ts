// useSettingsSearch 单测（keywords 搜索：未公开的设计文档 §3.3「搜索」）
// 覆盖：
// 1. keywords 命中返回该域（域级条目 fieldKey=''，label 为域 label）
// 2. keywords 权重为字段级 ×1（不上域级 ×2）：
//    a. 同词下 label 命中（×2）排在 keywords 命中（×1）之前；
//    b. keywords 命中与字段 key 命中同分（同档位）；
//    c. label 与 keywords 同时命中取最高档（×2，不叠加）
// 3. 无 keywords 域行为不变：label ×2 / category ×2 / 字段 ×1 / 仅 keywords 词不命中
// 4. 空 query 返回 null（既有行为）

import { describe, it, expect, afterEach } from 'vitest'
import { ref } from 'vue'
import { settingsRegistry } from '../settings-registry'
import { useSettingsSearch } from '../useSettingsSearch'
import type { SearchHit } from '../useSettingsSearch'
import type { SettingsRegistration } from '../settings-types'

const TEST_CAT = 'search-test-cat'

function makeReg(id: string, overrides: Partial<SettingsRegistration> = {}): SettingsRegistration {
  return {
    id,
    label: id,
    category: TEST_CAT,
    schema: {},
    ...overrides,
  }
}

/** 清理本文件注册的测试域（注册表是模块级单例） */
function cleanup() {
  for (const r of settingsRegistry.getAll()) {
    if (r.category === TEST_CAT) settingsRegistry.unregister(r.id)
  }
}

/** 对 query 搜索，过滤出本文件的测试域命中（注册表可能含内建域，断言按 id 过滤隔离） */
function searchHits(query: string, ...ids: string[]): SearchHit[] {
  const q = ref(query)
  const hits = useSettingsSearch(q)
  return hits.value?.filter((h) => ids.includes(h.domain)) ?? []
}

describe('useSettingsSearch keywords（未公开的设计文档 §3.3）', () => {
  afterEach(cleanup)

  it('keywords 命中返回该域（域级条目，fieldKey 空）', () => {
    settingsRegistry.register(
      makeReg('t-kw-hit', { label: '接口面板', keywords: ['连结池'] }),
    )
    const hits = searchHits('连结池', 't-kw-hit')
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ domain: 't-kw-hit', fieldKey: '', label: '接口面板' })
  })

  it('keywords 权重 ×1：同词 label 命中（×2）排在 keywords 命中前', () => {
    settingsRegistry.register(makeReg('t-kw-only', { label: '甲面板', keywords: ['共享词'] }))
    settingsRegistry.register(makeReg('t-label-hit', { label: '共享词' }))
    const hits = searchHits('共享词', 't-kw-only', 't-label-hit')
    // 两条域级命中；label 完全匹配 100*2=200，keyword 完全匹配 100*1=100
    expect(hits.map((h) => h.domain)).toEqual(['t-label-hit', 't-kw-only'])
    expect(hits[0].score).toBe(200)
    expect(hits[1].score).toBe(100)
  })

  it('keywords 命中与字段级命中同分（同为 ×1 档）', () => {
    settingsRegistry.register(
      makeReg('t-kw-tier', { label: '乙面板', keywords: ['唯一词'] }),
    )
    settingsRegistry.register(
      makeReg('t-field-tier', {
        label: '丙域',
        schema: { 唯一词: { type: 'boolean', default: false } },
      }),
    )
    const hits = searchHits('唯一词', 't-kw-tier', 't-field-tier')
    expect(hits).toHaveLength(2)
    const kwScore = hits.find((h) => h.domain === 't-kw-tier')!.score
    const fieldScore = hits.find((h) => h.domain === 't-field-tier')!.score
    // keyword 完全匹配与字段 key 完全匹配同为 100（字段级权重档，不上 ×2）
    expect(kwScore).toBe(100)
    expect(fieldScore).toBe(100)
    expect(kwScore).toBe(fieldScore)
  })

  it('label 与 keywords 同时命中取最高档（×2，不叠加）', () => {
    settingsRegistry.register(
      makeReg('t-both', { label: '双重词', keywords: ['双重词'] }),
    )
    const hits = searchHits('双重词', 't-both')
    expect(hits).toHaveLength(1)
    expect(hits[0].score).toBe(200)
  })

  it('无 keywords 域行为不变：label/category ×2、字段 ×1、仅 keywords 词不命中', () => {
    settingsRegistry.register(
      makeReg('t-plain', {
        label: '外观甲',
        category: '界面组',
        schema: { theme: { type: 'string', default: 'dark', description: '主题色' } },
      }),
    )
    // label 完全匹配 → ×2 = 200
    expect(searchHits('外观甲', 't-plain')).toEqual([
      { domain: 't-plain', fieldKey: '', label: '外观甲', score: 200 },
    ])
    // category 完全匹配 → ×2 = 200
    expect(searchHits('界面组', 't-plain')[0].score).toBe(200)
    // 字段 key 完全匹配 → 原值 100
    const themeHits = searchHits('theme', 't-plain')
    expect(themeHits).toEqual([
      { domain: 't-plain', fieldKey: 'theme', label: '外观甲 > theme', score: 100 },
    ])
    // 字段 description 子串命中 → 原值档（60 - indexOf）
    expect(searchHits('主题色', 't-plain')[0].fieldKey).toBe('theme')
  })

  it('page 型域（schema 归一化 {}）仅凭 keywords 命中且不产生字段级命中', () => {
    settingsRegistry.register(
      makeReg('t-page-like', {
        label: '页面域甲',
        view: '#plugin-x/some-view',
        keywords: ['页面别名'],
      }),
    )
    expect(searchHits('页面别名', 't-page-like')).toHaveLength(1)
    // 任意查询下该域只可能出现域级条目（schema 为空无字段级）
    expect(searchHits('页面域甲', 't-page-like').every((h) => h.fieldKey === '')).toBe(true)
  })

  it('空 query 返回 null（既有行为）', () => {
    settingsRegistry.register(makeReg('t-empty', { label: '空查询域' }))
    const q = ref('   ')
    expect(useSettingsSearch(q).value).toBeNull()
  })
})
