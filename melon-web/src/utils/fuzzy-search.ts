// 模糊匹配算法 —— 从 CommandPalette.vue 提取的公共工具
//
// 设计依据：未公开的设计文档 §5.3、未公开的设计文档 §3.6
// 提取自 src/views/command-palette/CommandPalette.vue 阶段 6 实现（matchScore + itemScore），
// 保留原算法语义（子串层 60 - indexOf、字符序列层连续加分、空 query 返回 1），
// 仅从组件内提取到独立文件，供 CommandPalette 与 SettingsView 设置搜索复用。
//
// 算法两层：
//   1. 子串层：字段 toLowerCase().includes(query) -> 完全匹配 100 / 前缀匹配 80 / 子串匹配 60 - indexOf
//   2. 字符序列层：query 的字符按序出现在字段中（非连续），按连续命中数加分
//   取两层中最高分；query 为空返回 1（匹配所有，与原 matchScore 行为一致）。

/**
 * 单字段模糊匹配得分（保留 CommandPalette.vue matchScore 原语义，不做改动）。
 *
 * 两层逻辑：
 * 1. 子串层：text 小写后 includes query 小写
 *    - 完全相等 -> 100
 *    - 前缀匹配 -> 80
 *    - 子串匹配 -> 60 - indexOf（越靠前得分越高）
 * 2. 字符序列层：query 字符按序（非连续）出现在 text 中
 *    - 连续命中加分（1 + consecutive 累加），全部命中返回累加得分
 *    - 未全部命中返回 0
 *
 * 特例：query 为空返回 1（视为匹配，得分 1），与原组件行为一致。
 *
 * @param q 查询串（原样，内部 toLowerCase）
 * @param text 候选字段文本（原样，内部 toLowerCase）
 * @returns 得分；0 表示不匹配
 */
function matchScore(q: string, text: string): number {
  const ql = q.toLowerCase()
  const tl = text.toLowerCase()
  if (!ql) return 1
  // 第 1 层：子串匹配
  if (tl.includes(ql)) {
    if (tl === ql) return 100
    if (tl.startsWith(ql)) return 80
    return 60 - tl.indexOf(ql)
  }
  // 第 2 层：字符序列匹配（非连续，按序）
  let qi = 0
  let score = 0
  let consecutive = 0
  for (let ti = 0; ti < tl.length && qi < ql.length; ti++) {
    if (tl[ti] === ql[qi]) {
      qi++
      consecutive++
      score += 1 + consecutive
    } else {
      consecutive = 0
    }
  }
  return qi === ql.length ? score : 0
}

/**
 * 对一组字段计算模糊匹配得分，返回最高分。
 *
 * 遍历 fields，对每个字段调 matchScore 取最大值。字段加权（如 CommandPalette 的
 * label 4x > id 3x > category 2x > description 1x）由调用方在调用前后自行处理，
 * 本函数仅做字段级最大值聚合，不内置权重。
 *
 * @param query 查询串（原样，内部 toLowerCase）
 * @param fields 候选字段数组；空字符串或缺省字段视为不参与（matchScore 对空 text 返回 0，除非 query 也为空）
 * @returns 最高得分；0 表示无字段匹配。query 为空返回 1（匹配所有）
 */
export function fuzzyScore(query: string, fields: string[]): number {
  let max = 0
  for (const field of fields) {
    const s = matchScore(query, field || '')
    if (s > max) max = s
  }
  return max
}

/**
 * 通用模糊匹配：对 items 用 getFields 提取字段后调 fuzzyScore，返回 score > 0 的项按 score 降序。
 *
 * @param query 查询串（原样，内部 toLowerCase）
 * @param items 候选项数组
 * @param getFields 从候选项提取参与匹配的字段数组的函数
 * @returns 命中项数组（含原 item 与 score），按 score 降序排列；query 为空时全部命中（score=1）
 */
export function fuzzyMatch<T>(
  query: string,
  items: T[],
  getFields: (item: T) => string[],
): Array<{ item: T; score: number }> {
  return items
    .map((item) => ({ item, score: fuzzyScore(query, getFields(item)) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
}
