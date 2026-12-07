export interface MenuItem {
  label: string
  shortcut?: string
  action?: string
  separator?: boolean
  /** 插件 Stopped/Error 时其贡献项置灰（MenuRegistry 合并期计算） */
  disabled?: boolean
  /**
   * 勾选态 when 表达式（声明即 opt-in）：求值 true 时渲染 ✓。
   * 求值输入 = combinedSnapshot（瞬态上下文键 ∪ 配置上下文，键如
   * isFullscreen / layout.panelLeftDisplayMode）；未声明的条目不查询、绝不显示 ✓。
   */
  checked?: string
  /** 可见性 when 表达式（同上求值输入）：求值 false 隐藏。右键菜单已消费；titlebar 本期仅定义 */
  when?: string
}

export interface MenuGroup {
  /** 宿主菜单稳定 id（file/edit/view/run/tools/help）；插件一级菜单为 top:${pluginId} */
  id?: string
  label: string
  items: MenuItem[]
}

export interface TitleBarAreaItem {
  id: string
  viewId: string
}

export interface TitleBarConfig {
  logo: {
    icon: string
    /** 品牌图片地址（public 下相对路径）；缺省时顶栏回落渲染字母 icon */
    iconUrl?: string
    text: string
  }
  menus: MenuGroup[]
  toolbar: ToolbarButton[]
  areas?: {
    left?: TitleBarAreaItem[]
    center?: TitleBarAreaItem[]
    right?: TitleBarAreaItem[]
  }
}

export interface ToolbarButton {
  icon: string
  title: string
  action: string
  variant?: 'default' | 'run' | 'debug'
  /** 插件贡献项混排权重（MenuRegistry 合并期使用） */
  order?: number
  /** 插件 Stopped/Error 时其贡献项置灰（MenuRegistry 合并期计算） */
  disabled?: boolean
  /** 显隐 when 表达式（声明即 opt-in，求值输入与菜单勾选态同款：瞬态上下文 ∪ 配置上下文）。
   *  未声明恒显示；典型用法 = 引用 settings boolean 字段实现用户可配置显隐 */
  when?: string
}

export interface IconBarItem {
  /** 稳定条目 id（用户级偏好键锚点：每侧显隐/组覆盖）；缺省时注册表回退 action 串 */
  id?: string
  icon: string
  title: string
  action?: string
}

export interface IconBarConfig {
  top: IconBarItem[]
  bottom: IconBarItem[]
}

export interface BottomPaneConfig {
  id: string
  name: string
}

export interface ThemeConfig {
  name: string
  colors: Record<string, string>
}

// Panel action system
export interface PanelAction {
  id: string
  icon: string
  tooltip?: string
  event: string
  toggleable?: boolean
  /** 勾选态 when 表达式（声明即 opt-in）：求值 true 时按钮高亮。
   *  求值输入 = combinedSnapshot（瞬态上下文键 ∪ 配置上下文）；
   *  视图持有真实状态时上行 setContext，替代 toggleable 本地翻转 */
  checked?: string
  /** 紧凑文字按钮（icon 为多字文本时声明）：突破 20px 图标方钮宽度，
   *  auto 宽 + 收紧字号字距——面板标题栏窄空间用 */
  compact?: boolean
}

export interface PanelActionPayload {
  panel: 'left' | 'right' | 'bottomLeft' | 'bottomRight'
  viewId: string
  actionId: string
}

// View action system
export type ViewTarget = 'left' | 'right' | 'bottom-left' | 'bottom-right' | 'dialog' | 'main'

export interface ViewActionPayload {
  viewId: string
  action: 'open' | 'toggle' | 'close'
  target?: ViewTarget   // 显式指定打开位置，覆盖 defaultTarget
  params?: Record<string, any>
}

export interface ActiveViewState {
  left: string | null
  right: string | null
  bottomLeft: string | null
  bottomRight: string | null
}

export interface MainTab {
  id: string
  viewId: string
  title: string
  params?: Record<string, any>
  modified?: boolean
}

export interface MainTabState {
  tabs: MainTab[]
  activeTabId: string | null
}

export interface DialogInstance {
  id: string
  viewId: string
  params?: Record<string, any>
}

// Status bar
export interface StatusBarAreaItem {
  id: string
  viewId: string
}

export interface StatusBarConfig {
  left?: StatusBarAreaItem[]
  right?: StatusBarAreaItem[]
}
