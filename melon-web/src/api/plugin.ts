import { rpcClient } from './client'
import { handleRpcError } from './error-handler'
import type { DialogOptions, PanelSizeOptions } from '@/views/ViewRegistry'

const HOST = '#host'
/** 信息面门面（权限体系 §5.2）：良性只读列举（plugin/list*）经 #core-info 转发 #host */
const INFO = '#core-info'

export type EntityType =
  | 'host' | 'internal'
  | 'plugin-stdio' | 'plugin-tcp' | 'plugin-static'
  | 'client-stdio' | 'client-tcp' | 'client-ws'

export interface MethodDecl { method: string; description?: string; schema?: any; target?: string; nodeable?: boolean }

export type NotificationDirection = 'inbound' | 'outbound'
export interface NotificationDecl {
  method: string
  direction: NotificationDirection
  description?: string
  schema?: any
}

export interface ProvidesDecl {
  requests: MethodDecl[]
  notifications: NotificationDecl[]
}

/**
 * 运行时依赖/授权声明（未公开的设计文档 §4.3 RequiresDecl，target 主键）。
 * 与 melon-protocol entity.rs 的 RequiresDecl 镜像：target 即授权单元（最小合法声明
 * {target} 恰好一个 grant）；methods 为可选审计/文档字段，无强制力。
 * client/authorize 的 requires 自我声明与 entity/list 输出共用此结构。
 */
export interface RequiresDecl { target: string; methods?: string[]; description?: string }

// ── 插件贡献点 v2（未公开的设计文档）──
// ui 节点：前端每个 config JSON = 一个贡献点，插件按需贡献其中某几个。
// 与 melon-protocol entity.rs 的 UiContributions 结构镜像（camelCase 契约）。

/** → views.json 贡献。加载方式三选一：component（内建组件引用）/ hosted / url */
export interface UiViewDecl {
  id: string
  title: string
  icon?: string
  component?: string
  hosted?: string
  url?: string
  singleton?: boolean
  closable?: boolean
  defaultTarget?: string
  showHeader?: boolean
  headerActions?: any[]
  /** 弹窗声明（镜像前端 DialogOptions：width/height/closeOnOverlay，协议层透传） */
  dialog?: DialogOptions
  /** 面板首选尺寸（镜像前端 PanelSizeOptions：left/right 取 width、bottom 取 height，协议层透传） */
  panelSize?: PanelSizeOptions
  editable?: boolean
  contextMenu?: string
}

/** 命令确认弹窗声明（未公开的设计文档 §4.4） */
export interface CommandConfirmDecl {
  message: string
  hint?: string
  confirmText?: string
}

/** 命令输入弹窗声明：defaultValue 支持 ${context.xxx}；param=输入值并入 params 的键名 */
export interface CommandPromptDecl {
  message: string
  hint?: string
  defaultValue?: string
  param: string
  confirmText?: string
}

export interface CommandDecl {
  id: string
  title: string
  category?: string
  /** 目标 RPC 方法；纯 openView 命令（如 plugin-static 插件的菜单入口）可省——
   *  与 openView 至少其一必填（usePluginManager 运行时校验） */
  method?: string
  params?: Record<string, any>
  shortcut?: string
  openView?: string
  confirm?: CommandConfirmDecl
  prompt?: CommandPromptDecl
}

export interface MenuItemDecl {
  command: string
  group?: string
  title?: string
  /** 勾选态 when 表达式（前端 TitleBar 求值渲染 ✓；输入 = 瞬态上下文键 ∪ 配置上下文） */
  checked?: string
}

export interface ToolbarItemDecl {
  icon: string
  title: string
  action: string // cmd:xxx（引用本插件命令）/ view:xxx
  order?: number
  variant?: string
}

export interface AreaItemDecl {
  id: string
  viewId: string // 须为内建/component 形态视图（viewRegistry 有定义）；hosted/url 无 Component 可挂，warn 跳过
  order?: number
}

export interface AreasContrib {
  left?: AreaItemDecl[]
  center?: AreaItemDecl[]
  right?: AreaItemDecl[]
}

export interface IntentRouteDecl {
  intent: string // 意图 id（如 open-file）；未知意图 warn 跳过
  routes: Record<string, string> // pattern → viewId（与 intent-routing.json routes 同语义）
}

export interface StatusBarItemDecl {
  id: string
  viewId: string // 须为内建 statusbar 组件或本插件 component 形态视图；解析不到 warn 跳过
  order?: number
}

export interface StatusBarContrib {
  left?: StatusBarItemDecl[]
  right?: StatusBarItemDecl[]
}

export interface TitleBarContrib {
  menus?: Record<string, MenuItemDecl[]> // key = 宿主菜单 id | "$self"
  topLevelMenu?: { title: string }
  areas?: AreasContrib
  toolbar?: ToolbarItemDecl[]
}

export interface IconBarItemDecl {
  /** 稳定条目 id（用户级偏好键锚点，建议全局唯一）；缺省时宿主回退 action 串 */
  id?: string
  icon: string
  title: string
  action: string // view:xxx / cmd:xxx
  order?: number
}

export interface IconBarContrib {
  top?: IconBarItemDecl[]
  bottom?: IconBarItemDecl[]
}

/** → context-menus.json 右键项贡献（phase15，镜像协议 ContextMenuItemDecl） */
export interface ContextMenuItemDecl {
  command: string // 引用本插件 commands[].id（短 id，usePluginManager 拼全）
  group?: string
  order?: number
  /** when 表达式（VS Code 子集，内建键 + 配置键 ${domain}.${field}；utils/when.ts 求值） */
  when?: string
  /** 勾选态 when 表达式（打开瞬间求值，true 渲染 ✓） */
  checked?: string
}

/**
 * → ui.settings 贡献项（镜像协议 SettingsDomainDecl）：插件声明一个设置域。
 * 字段面与 settings-types 的 SettingsRegistration 一致，仅 id 为本地短 id——
 * usePluginManager 拼全 `${pluginId}/${id}` 后同时用作落盘 section 名（#core-config
 * 自动建子目录）；schema 为不可信 manifest JSON，注册前经 validateManifestSchema
 * 运行时校验（结构由内建 SettingFieldSchema 定义，未知字段丢弃）。
 *
 * page 型域（未公开的设计文档 §3.1）：view 非空即 page 型（设置子页面入口，
 * 页面本体复用 ui.views 既有通道，数据面插件自管、不进统一保存链路）；view 型域不带
 * schema（域内单形态，同时声明 → 拒绝），故 schema 可选。协议侧 serde 对
 * view/keywords 均 skip_serializing_if = "Option::is_none"（旧声明无此二键），
 * 前端一律按真值判断识别 page 型。
 */
export interface SettingsDomainDecl {
  id: string
  label: string
  category?: string
  icon?: string
  order?: number
  scope?: 'workspace' | 'global'
  /** page 型域：视图全名（component/hosted/url、本插件/其他插件/内建视图均可，与图标栏 view: 引用同等） */
  view?: string
  /** 搜索元数据（任意插件设置域可用）：≤8 条、每条 ≤32 字符，越界剔除该字段 */
  keywords?: string[]
  /** 声明式字段 schema；page 型域不声明（可选仅为其让路，无 view 域缺 schema 仍拒绝） */
  schema?: Record<string, any>
}

export interface UiContributions {
  views?: UiViewDecl[]
  commands?: CommandDecl[]
  titleBar?: TitleBarContrib
  leftIconBar?: IconBarContrib
  rightIconBar?: IconBarContrib
  intentRouting?: IntentRouteDecl[]
  statusBar?: StatusBarContrib
  /** key = menu location id（editor/tab/context、view/<viewId>/item/context 等） */
  contextMenus?: Record<string, ContextMenuItemDecl[]>
  /** → 设置面板贡献：声明式设置域，注册进 settingsRegistry */
  settings?: SettingsDomainDecl[]
}

/**
 * plugin/listInstalled / plugin/info 输出项。
 * 8c：pluginType → type（统一词汇表）；listInstalled 收窄为仅外部插件，
 * type 只可能是 plugin-stdio | plugin-tcp | plugin-static（后端保证，运行时不断言）。
 * 未装载伪状态条目（后端合成，未注册）：Conflict（ID 冲突，只带 id/state/conflictSource）
 * 与 Unsatisfied（发现期被拒、无法装载，声明元数据齐全并带 reason）。
 */
export interface PluginInfo {
  id: string
  // PluginState Debug 串 | "Unloaded" | 伪状态 "Conflict" / "Unsatisfied"
  state: string
  name: string
  version: string
  description: string
  type: EntityType
  enabled: boolean
  category: string[]
  attributes: Record<string, any>
  provides: ProvidesDecl
  requires: RequiresDecl[]
  /** 插件贡献点 v2：ui 节点（缺省 = 无贡献） */
  ui?: UiContributions
  /** 外部插件目录（内部插件无） */
  baseDir?: string
  /** Unsatisfied 专用：无法装载的原因（缺依赖 / 循环依赖 / 依赖方） */
  reason?: string
  /** Conflict 专用：同名后到者的来源目录 */
  conflictSource?: string
  // ── 阶段 12A/12B meta 投影（melon-manager lifecycle 透出，缺省 = 后端旧形态未携带）──
  /** manifest engines 原串（engines.melon，如 ">=0.10 <0.12"；缺省声明为 "*"） */
  engines?: string
  /** 加载门禁失败的原因（engines 不满足等，Error 态插件；discovery/启动期判定） */
  incompatibleReason?: string
  /** 安装来源：market（user_dir + .market.json）/ manual（user_dir 无标记）/ bundled（基线目录） */
  installSource?: 'market' | 'manual' | 'bundled'
  /** [plugin.override.<id>].ignore_engines 已声明，engines 门禁被越过（面板显示「已越过兼容声明」） */
  enginesOverridden?: boolean
  /** 目录存在合法 .market.json（market 托管溯源标记；与 installSource 分开，见 IMP-06） */
  managed?: boolean
}

export interface ScanResult { loaded: string[]; failed: { id: string; reason: string }[] }

async function call<T>(method: string, params: any = {}, target: string = HOST): Promise<T> {
  try {
    return (await rpcClient.call(target, method, params)) as T
  } catch (err: any) {
    handleRpcError(method, err.code, err.message)
    throw err
  }
}

export const pluginApi = {
  // 只读列举走信息面门面；info 与生命周期方法（start/stop/restart/scan/unload）
  // 属管理面/宿主固有特权，保持 #host 直达（未公开的设计文档 §5.5）
  listInstalled: (): Promise<PluginInfo[]> => call<PluginInfo[]>('plugin/listInstalled', {}, INFO),
  info: (id: string): Promise<PluginInfo> => call<PluginInfo>('plugin/info', { id }),
  start:   (id: string) => call('plugin/start', { id }),
  stop:    (id: string) => call('plugin/stop', { id }),
  restart: (id: string) => call('plugin/restart', { id }),
  scan:    () => call<ScanResult>('plugin/scan'),
  unload:  (id: string) => call('plugin/unload', { id }),
  setEnabled: (id: string, enabled: boolean) => call('plugin/setEnabled', { id, enabled }),
}

// DEV 调试钩子（同 usePluginManager __melonPluginManager 先例）：
// 供 e2e 的 page.evaluate 桩替换/调用与 app 同源的 pluginApi 实例。
if (import.meta.env.DEV) {
  ;(window as any).__melonPluginApi = pluginApi
}
