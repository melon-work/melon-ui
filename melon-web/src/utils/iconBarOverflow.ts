// 图标栏溢出切分 —— 上/下两组在给定容量下的可见/收起策略（纯函数，ActivityIconBar 使用）
//
// 策略（VSCode Activity Bar 同款语义）：
// - 容量充足：全展示，无 ⋯ 按钮
// - 溢出：下组（Bottom Panel 工具项：终端/输出/设置等）优先保全，
//   上组让位，收起项进上组尾部 ⋯ 菜单
// - 下组自身放不下：下组从组首收起进自己的 ⋯（组首位置，贴近锚点）；
//   上组若还有项，保留 1 槽给自己的 ⋯（可见数 0）
// - 容量 ≤ 1（极端矮窗口）：单个 ⋯ 兜底收起上下全部（single）

export interface IconBarOverflowLayout {
  /** 上组可见数（取前 N 项，顶部锚定） */
  topVisible: number
  /** 下组可见数（取后 N 项，底部锚定） */
  bottomVisible: number
  /** 上组是否需要 ⋯ 按钮（single 时收起全量） */
  topOverflow: boolean
  /** 下组是否需要 ⋯ 按钮 */
  bottomOverflow: boolean
  /** 极端矮窗口兜底：仅上组位一个 ⋯，上下全部收起 */
  single: boolean
}

export function partitionIconBarOverflow(
  topCount: number,
  bottomCount: number,
  capacity: number,
): IconBarOverflowLayout {
  if (topCount + bottomCount <= capacity) {
    return { topVisible: topCount, bottomVisible: bottomCount, topOverflow: false, bottomOverflow: false, single: false }
  }
  if (capacity <= 1) {
    return { topVisible: 0, bottomVisible: 0, topOverflow: true, bottomOverflow: false, single: true }
  }
  // 下组保全（留 1 槽给上组 ⋯；能走到这说明 topCount ≥ 1），上组吃剩余槽位
  if (bottomCount <= capacity - 1) {
    return {
      topVisible: capacity - bottomCount - 1,
      bottomVisible: bottomCount,
      topOverflow: true,
      bottomOverflow: false,
      single: false,
    }
  }
  // 下组自身溢出：上组有项时为其 ⋯ 预留 1 槽（capacity ≥ 2 保证下组至少 0 可见 + ⋯）
  const topBtnSlots = topCount > 0 ? 1 : 0
  return {
    topVisible: 0,
    bottomVisible: capacity - 1 - topBtnSlots,
    topOverflow: topCount > 0,
    bottomOverflow: true,
    single: false,
  }
}
