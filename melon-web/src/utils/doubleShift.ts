// Double Shift 双击手势检测（随处搜索触发器）
//
// "连按两次 Shift"无法用快捷键串表达（eventMatchesShortcut 是单事件匹配，
// 格式 Ctrl+Shift+Alt+Key），需独立计时检测。只认裸 Shift：无 Ctrl/Alt/Meta
// 伴随、无按住自动重复；任何非裸 Shift 按键都会打断计时，因此不影响
// Shift 组合键（Ctrl+Shift+T 等）与大写字母输入（Shift 与字母之间必然
// 夹着字母 keydown）。

export const DOUBLE_SHIFT_INTERVAL_MS = 400

/**
 * 创建双击 Shift 检测器。
 *
 * @param onDoubleShift 两次裸 Shift 按下间隔在窗口内时的回调
 * @param intervalMs 双击判定窗口（毫秒），默认 400
 * @returns keydown 处理函数，返回 true 表示手势命中（调用方应 preventDefault 并停止分发）
 */
export function createDoubleShiftDetector(
  onDoubleShift: () => void,
  intervalMs: number = DOUBLE_SHIFT_INTERVAL_MS,
): (e: KeyboardEvent) => boolean {
  let lastShiftAt = 0
  return (e: KeyboardEvent): boolean => {
    // 计时打断：连按必须是两次紧邻的裸 Shift，中间夹任何按键（含
    // Ctrl+Shift 等组合中的 Shift）都不算
    if (e.key !== 'Shift' || e.ctrlKey || e.altKey || e.metaKey) {
      lastShiftAt = 0
      return false
    }
    // 按住产生的自动重复属于同一次物理按下：不触发也不打断计时
    if (e.repeat) return false
    const now = Date.now()
    if (now - lastShiftAt <= intervalMs) {
      lastShiftAt = 0
      onDoubleShift()
      return true
    }
    lastShiftAt = now
    return false
  }
}
