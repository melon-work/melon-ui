import { ref } from 'vue'
import type { PanelSizeOptions } from '@/views/ViewRegistry'

/**
 * 面板尺寸约束配置
 */
interface PanelConstraint {
  default: number
  min: number
}

export type PanelTarget = 'left' | 'right' | 'bottom'

const constraints: Record<PanelTarget, PanelConstraint> = {
  left: { default: 260, min: 150 },
  right: { default: 280, min: 150 },
  bottom: { default: 220, min: 100 },
}

/** MainArea 最小尺寸：面板上限恒为 容器 − 对侧面板 − 此固定值（非百分比，与窗口大小无关） */
const MAIN_AREA_MIN_WIDTH = 150
const MAIN_AREA_MIN_HEIGHT = 100

/** localStorage key 前缀（版本化：尺寸规则变更时递增，避免旧会话数据污染） */
const STORAGE_PREFIX = 'melon:panelSize:v1:'

/**
 * 宿主注入的槽位上下文：视图身份 / preferred 尺寸 / 容器测量由 App.vue 提供，
 * usePanelResize 不感知视图注册表与插件仓库（可独立单测）。
 */
export interface PanelResizeContext {
  /** 槽位当前活跃视图的存储 key（bottom 合并两槽返回；wujie 面板用 pluginId 全名） */
  getSlotViewKeys: (slot: PanelTarget) => string[]
  /** 视图声明的 preferred 尺寸（views.json/组件形态走 viewRegistry，wujie 走插件清单） */
  getPreferredSize: (viewKey: string) => PanelSizeOptions | undefined
  /** 槽位容器尺寸测量（打开/重置时 clamp 用；拖拽路径由 startResize 入参提供） */
  getContainerSize: () => { width: number; height: number }
  /** 对侧面板当前宽度（left/right 互为对侧，bottom 恒 0） */
  getOtherPanelWidth: (slot: PanelTarget) => number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function storageKey(slot: PanelTarget, viewKey: string): string {
  return `${STORAGE_PREFIX}${slot}:${viewKey}`
}

// localStorage 在隐私模式/受限 webview 可能抛异常，读写恒兜底不冒泡
function readStoredSize(slot: PanelTarget, viewKey: string): number | null {
  try {
    const raw = localStorage.getItem(storageKey(slot, viewKey))
    if (raw === null) return null
    const n = Number(raw)
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

function writeStoredSize(slot: PanelTarget, viewKey: string, size: number): void {
  try {
    localStorage.setItem(storageKey(slot, viewKey), String(Math.round(size)))
  } catch {
    /* 持久化失败静默降级为会话内记忆 */
  }
}

function clearStoredSizes(slot: PanelTarget, viewKeys: string[]): void {
  try {
    viewKeys.forEach((k) => localStorage.removeItem(storageKey(slot, k)))
  } catch {
    /* 同上 */
  }
}

/**
 * 面板尺寸管理 composable
 *
 * 尺寸取值链（按 槽位:视图 独立记忆）：
 * localStorage 用户手调值 > 视图 panelSize 声明 > 面板默认值。
 * - 打开/切换槽位视图时经 applyViewSize 应用（恒 clamp——容器可能小于上次会话）
 * - 拖拽结束后按当前活跃视图落 localStorage（bottom 双槽共享高度，两边各记一份）
 * - 双击重置回到当前视图预设（panelSize ?? 默认值）并清除其 localStorage——预设恒可达
 * - 上限公式与拖拽一致：容器 − 对侧面板 − MainArea 最小尺寸（固定值）
 */
export function usePanelResize(ctx: PanelResizeContext) {
  const leftWidth = ref(constraints.left.default)
  const rightWidth = ref(constraints.right.default)
  const bottomHeight = ref(constraints.bottom.default)

  const isResizing = ref<PanelTarget | null>(null)

  function currentSize(slot: PanelTarget): number {
    return slot === 'left' ? leftWidth.value : slot === 'right' ? rightWidth.value : bottomHeight.value
  }

  function setSize(slot: PanelTarget, value: number): void {
    if (slot === 'left') leftWidth.value = value
    else if (slot === 'right') rightWidth.value = value
    else bottomHeight.value = value
  }

  /** 面板动态上限：容器 − 对侧面板 − MainArea 最小尺寸（确保不小于 min） */
  function computeMaxSize(
    slot: PanelTarget,
    containerWidth: number,
    containerHeight: number,
    otherPanelWidth: number,
  ): number {
    const maxSize = slot === 'bottom'
      ? containerHeight - MAIN_AREA_MIN_HEIGHT
      : containerWidth - otherPanelWidth - MAIN_AREA_MIN_WIDTH
    return Math.max(maxSize, constraints[slot].min)
  }

  /**
   * 视图目标尺寸（取值链终点恒有值）：
   * 用户 localStorage 记忆 > panelSize 声明（left/right 取 width、bottom 取 height）> 面板默认值
   */
  function desiredSizeFor(slot: PanelTarget, viewKey: string): number {
    const stored = readStoredSize(slot, viewKey)
    if (stored !== null) return stored
    const declared = slot === 'bottom' ? ctx.getPreferredSize(viewKey)?.height : ctx.getPreferredSize(viewKey)?.width
    if (typeof declared === 'number' && declared > 0) return declared
    return constraints[slot].default
  }

  /**
   * 打开/切换槽位视图后应用尺寸：单视图槽取该视图目标值；
   * bottom 双槽取各活跃视图目标值的 max（两边内容都要放得下）。
   * 恒 clamp 后写入（用户记忆可能来自更大的窗口）。
   */
  function applyViewSize(slot: PanelTarget): void {
    const keys = ctx.getSlotViewKeys(slot)
    if (!keys.length) return
    const { width, height } = ctx.getContainerSize()
    const maxSize = computeMaxSize(slot, width, height, ctx.getOtherPanelWidth(slot))
    const desired = Math.max(...keys.map((k) => desiredSizeFor(slot, k)))
    setSize(slot, clamp(desired, constraints[slot].min, maxSize))
  }

  /**
   * 双击重置：回到当前视图预设（panelSize ?? 默认值；bottom 取活跃视图预设 max），
   * 并清除该槽位活跃视图的 localStorage 记忆——预设恒一次双击可达。
   */
  function resetToDefault(slot: PanelTarget): void {
    const keys = ctx.getSlotViewKeys(slot)
    clearStoredSizes(slot, keys)
    const presets = keys
      .map((k) => (slot === 'bottom' ? ctx.getPreferredSize(k)?.height : ctx.getPreferredSize(k)?.width))
      .filter((n): n is number => typeof n === 'number' && n > 0)
    const desired = presets.length ? Math.max(...presets) : constraints[slot].default
    const { width, height } = ctx.getContainerSize()
    const maxSize = computeMaxSize(slot, width, height, ctx.getOtherPanelWidth(slot))
    setSize(slot, clamp(desired, constraints[slot].min, maxSize))
  }

  /**
   * 拖拽结束后把最终尺寸落到当前活跃视图的 localStorage key 上。
   * 仅在拖拽真实改变过尺寸时写（纯点击分割条不冻结当前值）。
   */
  function persistUserSize(slot: PanelTarget): void {
    ctx.getSlotViewKeys(slot).forEach((k) => writeStoredSize(slot, k, currentSize(slot)))
  }

  /**
   * 开始拖拽调整面板尺寸
   *
   * @param slot 目标面板
   * @param startX 鼠标起始 X 坐标
   * @param startY 鼠标起始 Y 坐标
   * @param containerWidth center-area 的当前宽度（用于计算动态最大值）
   * @param containerHeight center-column 的当前高度（用于计算动态最大值）
   * @param otherPanelWidth 对侧面板的当前宽度（左面板调整时传右面板宽度，反之亦然）
   */
  function startResize(
    slot: PanelTarget,
    startX: number,
    startY: number,
    containerWidth: number,
    containerHeight: number,
    otherPanelWidth: number,
  ) {
    isResizing.value = slot

    const c = constraints[slot]
    const isHorizontal = slot === 'bottom'

    // 在拖拽开始时计算一次最大值，避免拖拽过程中因布局变化导致抖动
    const maxSize = computeMaxSize(slot, containerWidth, containerHeight, otherPanelWidth)

    const startSize = currentSize(slot)

    document.body.style.cursor = isHorizontal ? 'ns-resize' : 'ew-resize'
    document.body.style.userSelect = 'none'
    document.body.classList.add('panel-resizing')

    let rafId = 0
    let changed = false

    function onMouseMove(e: MouseEvent) {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        if (isHorizontal) {
          // 底部面板：向上拖增大，向下拖减小
          const delta = startY - e.clientY
          bottomHeight.value = clamp(startSize + delta, c.min, maxSize)
        } else if (slot === 'left') {
          // 左面板：向右拖增大
          const delta = e.clientX - startX
          leftWidth.value = clamp(startSize + delta, c.min, maxSize)
        } else {
          // 右面板：向左拖增大
          const delta = startX - e.clientX
          rightWidth.value = clamp(startSize + delta, c.min, maxSize)
        }
        changed = true
      })
    }

    function onMouseUp() {
      cancelAnimationFrame(rafId)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      document.body.classList.remove('panel-resizing')
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
      isResizing.value = null
      if (changed) persistUserSize(slot)
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }

  /**
   * 清理（供 onUnmounted 调用）
   * 注意：mouseup handler 中已自动清理 window 监听器，
   * 此函数作为安全兜底。
   */
  function cleanup() {
    isResizing.value = null
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    document.body.classList.remove('panel-resizing')
  }

  return {
    leftWidth,
    rightWidth,
    bottomHeight,
    isResizing,
    startResize,
    applyViewSize,
    resetToDefault,
    cleanup,
  }
}
