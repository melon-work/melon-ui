import { type Component, ref } from 'vue'
import type { PanelAction } from '@/types/config'
import viewsConfig from '@/config/views.json'
import { createAsyncViewComponent } from './AsyncViewComponent'

export type ViewTarget = 'left' | 'right' | 'bottom-left' | 'bottom-right' | 'dialog' | 'main'

export interface DialogOptions {
  width?: string
  height?: string
  /** 点击遮罩是否关闭（缺省 true）；false = 仅标题栏 ✕ / Esc 可关（Esc 恒可关，保键盘逃生通道） */
  closeOnOverlay?: boolean
}

/**
 * 面板首选尺寸声明（panelSize）：视图在 left/right 面板取 width（px）、
 * bottom 面板取 height（px）。仅作打开/切换时的初始值，用户拖拽与
 * 双击重置语义见 usePanelResize（localStorage 按 槽位:视图 记忆 + 清除）。
 * 上限恒为 容器 − 对侧面板 − MainArea 最小尺寸（固定值，非百分比）。
 */
export interface PanelSizeOptions {
  width?: number
  height?: number
}

export type ViewContextMenuMode = 'framework' | 'custom' | 'none'

export interface ViewDefinition {
  id: string
  component: Component
  title: string
  icon?: string
  singleton: boolean
  closable: boolean
  defaultTarget?: ViewTarget
  showHeader?: boolean
  headerActions?: PanelAction[]
  editable?: boolean
  dialog?: DialogOptions // defaultTarget=dialog 时的可选宽高声明（未公开的设计文档 §3.3）
  /** 面板首选尺寸（defaultTarget=left/right 时取 width、bottom 时取 height） */
  panelSize?: PanelSizeOptions
  /**
   * 右键菜单三态（未公开的设计文档 D6，缺省 framework）：
   * - framework：视图空白区右键走统一菜单（视图自绑 view/<selfId>/context；
   *   DOM 冒泡 claim：内层 prevent+stopPropagation 先 claim，未 claim 冒泡兜底）
   * - custom：视图/内嵌库自理（Monaco、xterm），事件不冒泡即天然 claim，框架零改动
   * - none：视图根 @contextmenu.prevent 吞掉（不弹菜单）
   */
  contextMenu?: ViewContextMenuMode
  /**
   * 面板视图实例缓存（缺省 false）：true 时底部面板用 KeepAlive 按视图 id
   * 缓存组件实例——切走/收起面板仅失活不卸载，切回原样恢复。
   * 终端等有状态视图（xterm 会话）依赖此标志保活；普通视图保持 v-if
   * 卸载语义，避免 onMounted 数据加载等生命周期行为被隐式改变。
   */
  keepAlive?: boolean
}

// Vite import.meta.glob 自动发现所有 .vue 组件
const componentModules = import.meta.glob<{ default: Component }>('./**/*.vue')

export const globKeys = Object.keys(componentModules)

export const viewRegistry = new Map<string, ViewDefinition>()

/**
 * 注册表版本（registerView/unregisterView 成功时递增）：viewRegistry 是普通 Map，
 * 自身变更不触发响应——消费方 computed（MainView 的 mainViewIds 等）依赖本版本号，
 * 使动态注册的视图（插件 ui.views 贡献，如 water 详情页）即时进入渲染列表。
 */
export const viewRegistryVersion = ref(0)

// @ts-ignore
if (typeof window !== 'undefined') window.__viewRegistry = viewRegistry

/**
 * 视图声明原始输入：views.json 条目与插件 ui.views 贡献共用的字段面
 * （component 为字符串路径，由注册处解析为异步组件）。
 */
export interface ViewDeclInput {
  title: string
  icon?: string
  singleton?: boolean
  closable?: boolean
  defaultTarget?: ViewTarget | string
  showHeader?: boolean
  headerActions?: PanelAction[]
  editable?: boolean
  dialog?: DialogOptions
  panelSize?: PanelSizeOptions
  contextMenu?: ViewContextMenuMode | string
  keepAlive?: boolean
}

/**
 * 视图声明共享归一化——views.json 静态加载与插件 ui.views 动态注册的
 * 唯一解析点：缺省值填充只此一处，杜绝两条注册路径行为漂移。
 * ViewDefinition 新增字段时必须同步此处（漂移哨兵测试锁定）。
 */
export function normalizeViewDecl(decl: ViewDeclInput): Omit<ViewDefinition, 'id' | 'component'> {
  return {
    title: decl.title,
    icon: decl.icon,
    singleton: decl.singleton ?? false,
    closable: decl.closable ?? true,
    defaultTarget: decl.defaultTarget as ViewTarget | undefined,
    showHeader: decl.showHeader !== false,
    headerActions: decl.headerActions,
    editable: decl.editable ?? false,
    dialog: decl.dialog,
    panelSize: decl.panelSize,
    contextMenu: decl.contextMenu as ViewContextMenuMode | undefined,
    keepAlive: decl.keepAlive ?? false,
  }
}

for (const entry of viewsConfig as any[]) {
  if (!entry.component) {
    console.error(`[ViewRegistry] 视图 "${entry.id}" 缺少 component 字段，请在 views.json 中补全`)
    continue
  }
  const componentPath = `./${entry.component}`
  const lazyImport = componentModules[componentPath]
  if (!lazyImport) {
    console.warn(`[ViewRegistry] 组件文件未找到: ${componentPath} (view: ${entry.id})`)
    continue
  }

  viewRegistry.set(entry.id, {
    ...normalizeViewDecl(entry),
    id: entry.id,
    component: createAsyncViewComponent(lazyImport),
  })
}

/**
 * 动态注册视图（插件贡献点 v2：ui.views 的 component 形态——引用内建组件）。
 * component 为 src/views/ 下相对路径（与 views.json 的 component 字段同语义），
 * 缺省值经 normalizeViewDecl 归一（与 views.json 完全一致）；
 * 组件未找到时拒绝注册并 warn。hosted/url 形态不走这里（经 usePluginManager 注册为
 * wujie 插件清单）。
 */
export function registerView(id: string, decl: ViewDeclInput & { component: string }): boolean {
  const lazyImport = componentModules[`./${decl.component}`]
  if (!lazyImport) {
    console.warn(`[ViewRegistry] 动态注册失败，组件文件未找到: ./${decl.component} (view: ${id})`)
    return false
  }
  viewRegistry.set(id, {
    ...normalizeViewDecl(decl),
    id,
    component: createAsyncViewComponent(lazyImport),
  })
  viewRegistryVersion.value += 1
  return true
}

/** 注销动态注册的视图（插件 Unloaded 时对称移除） */
export function unregisterView(id: string): void {
  viewRegistry.delete(id)
  viewRegistryVersion.value += 1
}
