/**
 * 设置系统 schema 类型定义（声明式注册表基础设施）
 *
 * 设计依据：未公开的设计文档 §1.2
 *
 * 本文件只定义类型（含 JSDoc），不含运行时逻辑。
 * 与 useCommandRegistry 的注册表范式对称：各模块声明式注册配置域，
 * SettingsView 从注册表动态渲染，新增配置域零 UI 改动。
 */

/**
 * 单个配置字段的 schema。
 *
 * - type 标识字段值类型，驱动 UI 渲染与校验
 * - default 是字段唯一默认值来源（消除 DEFAULT_CONFIG 与 getEditorOptions 分歧）
 * - description 同时作为 UI 说明文案与搜索匹配字段
 */
export interface SettingFieldSchema {
  /**
   * 字段值类型，决定 UI 控件与校验规则。
   * array 语义：string 列表（tag/chips 编辑），default 惯例为 []。
   */
  type: 'string' | 'number' | 'boolean' | 'enum' | 'object' | 'array'
  /** 唯一默认值来源（schema 演进时旧字段由 default 经 deepMerge 补齐） */
  default: unknown
  /** UI 显示在设置项下方；同时作为搜索匹配字段 */
  description?: string
  /** type=enum 时的可选值列表 */
  enum?: (string | number)[]
  /** enum 值的中文标签（如 { off: '关闭' }），key 为 enum 值字符串形式 */
  enumLabels?: Record<string, string>
  /** type=number 下限 */
  min?: number
  /** type=number 上限 */
  max?: number
  /** type=number 步长（默认 1） */
  step?: number
  /** type=string 占位符 */
  placeholder?: string
  /** 是否支持工作区覆盖；false 表示仅全局（如 appearance 主题）。默认 true */
  workspaceOverride?: boolean
  /** 嵌套对象（type=object 时使用，一级嵌套，递归用 SettingFieldSchema） */
  properties?: Record<string, SettingFieldSchema>
}

/**
 * 一个配置域的注册项。
 *
 * - id 既是域唯一标识，也是 section 名（如 'editor'、'appearance'、'keybindings/default'）
 * - schema 是字段 schema 集合，key 即字段名
 * - scope 域级开关：'workspace' 支持工作区覆盖，'global' 仅全局
 */
export interface SettingsRegistration {
  /** 域唯一标识，同时是 section 名（如 'editor'、'appearance'） */
  id: string
  /** 显示名（如 '编辑器'、'外观'） */
  label: string
  /** 分组分类（如 'editor'、'appearance'、'terminal'） */
  category: string
  /** 左侧树图标 */
  icon?: string
  /** 同 category 内排序（小在前，缺省为 0） */
  order?: number
  /** 字段 schema 集合，key 即字段名。page 型域恒归一化为 {}（无字段可持久化，保存链路全旁路） */
  schema: Record<string, SettingFieldSchema>
  /** 该域是否支持工作区级覆盖（域级开关，与字段级 workspaceOverride 取与）。默认 'workspace' */
  scope?: 'workspace' | 'global'
  /** page 型域（未公开的设计文档 §3.3）：引用的视图全名，设置页右栏派发嵌入视图；声明式域缺省 */
  view?: string
  /** 搜索关键词（纯搜索元数据，不涉数据层）：≤8 条、每条 ≤32 字符，越界剔除该字段 */
  keywords?: string[]
  /** 来源插件 id（插件域由 usePluginManager 填，供来源标识）；内建域缺省 */
  pluginId?: string
  /** 来源插件显示名（缺省回退插件 id）；内建域缺省 */
  pluginName?: string
}

/**
 * 注册表 API 接口。
 *
 * 与 useCommandRegistry 的注册表范式对称：模块级单例，提供注册/查询方法。
 * 重复 id 时 console.warn 并忽略（与 useCommandRegistry 一致，不抛错）。
 */
export interface SettingsRegistry {
  /** 注册一个配置域；重复 id 时 console.warn 并忽略 */
  register(reg: SettingsRegistration): void
  /** 注销一个配置域（插件 ui.settings Unloaded 对称清理）；未注册返回 false */
  unregister(id: string): boolean
  /** 返回全部注册项，按 order 升序排序后的副本 */
  getAll(): SettingsRegistration[]
  /** 按 category 分组返回；组内保持 order 排序 */
  getByCategory(): Map<string, SettingsRegistration[]>
  /** 按 id 查询注册项；未注册返回 undefined */
  getById(id: string): SettingsRegistration | undefined
}

/**
 * 配置变更应用回调。
 *
 * 注册到 useSettings 的 apply 注册表，配置 load/变更 后触发，
 * 将合并后的值应用到目标（如 editor.updateOptions）。
 */
export type ApplyHandler = (merged: Record<string, unknown>) => void
