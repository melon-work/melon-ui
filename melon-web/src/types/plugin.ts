import type { PanelAction, ViewTarget } from './config'
import type { PanelSizeOptions } from '@/views/ViewRegistry'

export type PluginEntryType = 'internal' | 'wujie' | 'iframe'

export interface PluginSlot {
  bar: 'left-bar' | 'right-bar' | 'bottom-left-bar' | 'bottom-right-bar'
  icon?: string
  title?: string
  order?: number
}

export interface TitleBarComponentDef {
  zone: 'left' | 'center' | 'right'
  id: string
  viewId: string
  order?: number
}

export interface PluginManifest {
  id: string
  name: string
  version: string
  icon?: string
  description?: string
  entry: {
    type: PluginEntryType
    viewId?: string        // internal
    url?: string           // wujie / iframe
  }
  slots: PluginSlot[]
  titlebarComponents?: TitleBarComponentDef[]
  permissions?: string[]
  activate?: {
    onStartup?: boolean
    singleton?: boolean
  }
  showHeader?: boolean
  headerActions?: PanelAction[]
  defaultTarget?: ViewTarget
  /** 面板首选尺寸（hosted/url 形态视图经插件清单携带；left/right 取 width、bottom 取 height） */
  panelSize?: PanelSizeOptions
}

export interface LoadedPlugin {
  manifest: PluginManifest
  loaded: boolean
  component?: any
}
