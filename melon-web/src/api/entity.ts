import { rpcClient } from './client'
import type { EntityType, ProvidesDecl, RequiresDecl } from './plugin'

export type { EntityType }

/** entity/list 输出项：声明八字段 ⊕ 服务端权威字段（id/type/state/base_dir） */
export interface EntityInfo {
  id: string
  name: string
  version: string
  description: string
  type: EntityType
  state: string // 'Running' | 'Stopped' | 'Error' | ...
  category: string[]
  attributes: Record<string, unknown>
  provides: ProvidesDecl
  /** §4.3 target 主键依赖/授权声明（与 melon-protocol RequiresDecl 镜像） */
  requires: RequiresDecl[]
  /** 插件贡献点 v2：ui 节点（声明原样透传，仅展示用） */
  ui?: unknown
  config?: Record<string, unknown>
  baseDir?: string | null
  dependencies?: string[] // 插件域声明透传，仅插件条目
  enabled?: boolean // 插件域声明透传，仅插件条目
}

export const entityApi = {
  // target = #core-info 信息面门面（权限体系 §5.2：普通用户 scope 不含 #host，
  // entity/list 为良性读，经门面转发 #host 同名实现）
  list: async (): Promise<EntityInfo[]> => await rpcClient.call('#core-info', 'entity/list'),
}

// DEV 调试钩子（同 __melonPluginApi 先例）：e2e 用 app 同源实例
if (import.meta.env.DEV) {
  ;(window as any).__melonEntityApi = entityApi
}
