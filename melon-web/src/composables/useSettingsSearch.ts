// 设置搜索 composable —— 复用 CommandPalette 模糊匹配算法
//
// 设计依据：未公开的设计文档 §5.3、未公开的设计文档 §3.6
// 复用 utils/fuzzy-search.ts（从 CommandPalette 提取的两层模糊匹配），遍历 settingsRegistry
// 全量配置域 + 字段，按得分降序返回前 50 条命中。
//
// 加权策略：
//   - 域级命中（label / category）：fuzzyScore 得分 * 2（域级加权，提供建议入口的优先级）
//   - 字段级命中（key / description）：fuzzyScore 得分原值
//   - keywords 命中（reg.keywords，未公开的设计文档 §3.3）：字段级权重 * 1——
//     不与域级同乘 2，否则插件可用常见词把自己排到内建字段前面
// 排序后取前 50 条，避免命中过多导致 UI 渲染压力。

import { computed } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import { settingsRegistry } from './settings-registry'
import { fuzzyScore } from '@/utils/fuzzy-search'

/**
 * 设置搜索命中项。
 * - domain：命中的配置域 id（如 'editor'、'appearance'、'keybindings/default'）
 * - fieldKey：命中的字段 key；空串表示域级命中（非字段级，用于跳转到域首页）
 * - label：显示标签；域级为 reg.label，字段级为 '${reg.label} > ${key}'
 * - score：模糊匹配得分（label/category 域级 *2；keywords 与字段级同档 *1），用于排序
 */
export interface SearchHit {
  domain: string
  fieldKey: string
  label: string
  score: number
}

/**
 * 设置搜索 composable。
 *
 * 接收响应式 query，返回 computed 命中列表：
 * - query 为空（trim 后）：返回 null（不显示结果列表，区别于"无结果"的空数组）
 * - query 非空：遍历 settingsRegistry.getAll()，对每个域做域级 + 字段级两层匹配，
 *   按 score 降序取前 50 条
 *
 * q = query.value.toLowerCase().trim()，避免大小写与首尾空白影响匹配。
 *
 * @param query 响应式搜索串
 * @returns computed 命中列表；null 表示无搜索（不显示列表），SearchHit[] 表示搜索结果（可能为空）
 */
export function useSettingsSearch(query: Ref<string>): ComputedRef<SearchHit[] | null> {
  return computed(() => {
    if (!query.value.trim()) return null
    const q = query.value.toLowerCase().trim()
    const hits: SearchHit[] = []
    for (const reg of settingsRegistry.getAll()) {
      // 域级匹配（label / category）：命中则加权 2x
      const labelScore = fuzzyScore(q, [reg.label, reg.category])
      const domainScore = labelScore > 0 ? labelScore * 2 : 0
      // keywords 匹配（未公开的设计文档 §3.3）：字段级权重 ×1（不上域级 ×2），
      // 与 fuzzyScore 多字段取最大值同款聚合——label/category 与 keywords 同时命中取最高档
      const keywordScore = reg.keywords?.length ? fuzzyScore(q, reg.keywords) : 0
      if (domainScore > 0 || keywordScore > 0) {
        hits.push({
          domain: reg.id,
          fieldKey: '',
          label: reg.label,
          score: Math.max(domainScore, keywordScore),
        })
      }
      // 字段级匹配（key / description）：原值得分
      for (const [key, field] of Object.entries(reg.schema)) {
        const score = fuzzyScore(q, [key, field.description ?? ''])
        if (score > 0) {
          hits.push({
            domain: reg.id,
            fieldKey: key,
            label: `${reg.label} > ${key}`,
            score,
          })
        }
      }
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, 50)
  })
}
