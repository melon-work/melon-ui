import { rpcClient } from './client'
import { handleRpcError } from './error-handler'
import type { TaskDefinition } from './task'

/**
 * 配置作用域
 * - shared: 全局共享配置
 * - private: 按调用者 source 隔离的私有配置
 */
export type ConfigScope = 'shared' | 'private'

/**
 * 读取一个 section 的整体值。
 *
 * section 支持 `/` 分隔的子目录结构（后端 #core-config 已支持）：
 * - `workspace.recent` → `shared/workspace.recent.json`
 * - `snippets/rust` → `shared/snippets/rust.json`
 * - `snippets/user/rust` → `shared/snippets/user/rust.json`
 *
 * @returns section 不存在时返回 null
 */
export const configApi = {
  get: async (section: string, scope: ConfigScope = 'shared'): Promise<any | null> => {
    try {
      const result = await rpcClient.call('#core-config', 'config/get', { section, scope })
      // 后端约定：section 不存在时返回 null
      return result === null || result === undefined ? null : result
    } catch (err: any) {
      handleRpcError('config/get', err.code, err.message)
      throw err
    }
  },

  /**
   * 整体覆盖写入一个 section（无部分更新语义）。
   * 若 section 含 `/`，会自动创建子目录。
   */
  set: async (section: string, value: any, scope: ConfigScope = 'shared'): Promise<void> => {
    try {
      await rpcClient.call('#core-config', 'config/set', { section, value, scope })
    } catch (err: any) {
      handleRpcError('config/set', err.code, err.message)
      throw err
    }
  },

  /**
   * 删除一个 section。会自动清理空的父目录。
   */
  delete: async (section: string, scope: ConfigScope = 'shared'): Promise<void> => {
    try {
      await rpcClient.call('#core-config', 'config/delete', { section, scope })
    } catch (err: any) {
      handleRpcError('config/delete', err.code, err.message)
      throw err
    }
  },

  /**
   * 列出当前 scope 下的所有 section 名。
   * 返回的 section 名包含完整路径（如 `snippets/rust`、`workspace.recent`）。
   */
  list: async (scope: ConfigScope = 'shared'): Promise<string[]> => {
    try {
      const result = await rpcClient.call('#core-config', 'config/list', { scope })
      return Array.isArray(result) ? result : []
    } catch (err: any) {
      handleRpcError('config/list', err.code, err.message)
      throw err
    }
  },
}

/**
 * 设置系统语义层作用域（在 ConfigScope 之上封装 global/workspace 语义）
 * - global: 全局配置，映射到 shared scope + section = {domain}
 * - workspace: 工作区配置，映射到 private scope + section = workspace/{workspaceKey}/{domain}
 *   （private 的 source=username 由后端注入，自动 per-user 隔离，section 不含 username）
 */
export type SettingsScope = 'global' | 'workspace'

/**
 * rootPath -> 稳定短串（避免路径分隔符 \ / : 进 section 名）。
 * djb2 同步哈希，输出 8 位 hex；rootPath 统一 normalize（小写、/ 分隔、去尾部 /）后哈希。
 * 此哈希为前端设置系统专用，与后端 plugin-workspace encode_root_path（SipHash + ws 前缀，
 * 用于 workspace.state/ section）独立，勿混。
 */
export function workspaceKey(rootPath: string): string {
  const norm = rootPath.replace(/\\/g, '/').toLowerCase().replace(/\/$/, '')
  let h = 5381
  for (let i = 0; i < norm.length; i++) h = ((h << 5) + h + norm.charCodeAt(i)) >>> 0
  return h.toString(16).padStart(8, '0')
}

/**
 * 拼 section + 选 scope：
 * - global -> {domain}
 * - workspace -> workspace/{workspaceKey}/{domain}
 */
function resolveSection(domain: string, scope: SettingsScope, rootPath: string): string {
  if (scope === 'global') return domain
  return `workspace/${workspaceKey(rootPath)}/${domain}`
}

/**
 * 选底层 ConfigScope：
 * - global -> shared（全局共享，广播 config/changed）
 * - workspace -> private（source=username 由后端注入，自动 per-user 隔离，不广播）
 */
function resolveConfigScope(scope: SettingsScope): ConfigScope {
  return scope === 'global' ? 'shared' : 'private'
}

/**
 * 设置系统语义层 API：封装 global/workspace scope -> section 拼装与 ConfigScope 选择。
 * 内部委托 configApi（shared/private），#core-config 无感知。
 * useSettings 等设置系统组件使用；其他 composable（如 lsp/snippets）仍直接用 configApi。
 */
export const settingsApi = {
  /** 读取某域某 scope 的整体值；section 不存在返回 null */
  async get(domain: string, scope: SettingsScope, rootPath: string): Promise<any | null> {
    return configApi.get(resolveSection(domain, scope, rootPath), resolveConfigScope(scope))
  },
  /** 整体覆盖写入某域某 scope */
  async set(domain: string, value: any, scope: SettingsScope, rootPath: string): Promise<void> {
    return configApi.set(resolveSection(domain, scope, rootPath), value, resolveConfigScope(scope))
  },
  /** 删除某域某 scope 的 section（用于 resetDomain 恢复默认） */
  async delete(domain: string, scope: SettingsScope, rootPath: string): Promise<void> {
    return configApi.delete(resolveSection(domain, scope, rootPath), resolveConfigScope(scope))
  },
}

// ── 阶段10：通用任务（未公开的设计文档 §1.2）──
//
// 通用任务走 #core-config 直连，section 前缀 tasks/generic/，shared scope（全局共享）。
// 薄封装在 configApi 之上，不重写既有封装。返回契约（已核对 plugin-config 源码）：
//   config/list → string[]（裸数组，section 名列表）
//   config/get  → value 本体（裸值；section 不存在时为 null）
const GENERIC_TASK_SECTION_PREFIX = 'tasks/generic/'

export const genericTaskApi = {
  /** 列出全部通用任务（前缀过滤 + 逐 section 取裸值聚合） */
  async list(): Promise<TaskDefinition[]> {
    const sections = await configApi.list('shared')
    const defs: TaskDefinition[] = []
    for (const s of sections.filter((s) => s.startsWith(GENERIC_TASK_SECTION_PREFIX))) {
      const v = await configApi.get(s, 'shared')
      if (v) defs.push(v as TaskDefinition)
    }
    return defs
  },
  /** 保存（整体覆盖 upsert）一个通用任务 */
  async save(def: TaskDefinition): Promise<void> {
    return configApi.set(GENERIC_TASK_SECTION_PREFIX + def.id, def, 'shared')
  },
  /** 删除一个通用任务 */
  async remove(taskId: string): Promise<void> {
    return configApi.delete(GENERIC_TASK_SECTION_PREFIX + taskId, 'shared')
  },
}

/**
 * 订阅通用任务变更：config/changed 广播中仅 scope==='shared' 且 section 前缀匹配
 * tasks/generic/ 时触发 handler（用于刷新通用任务列表）。
 */
export function onGenericTaskChanged(handler: () => void): () => void {
  return rpcClient.onNotification('config/changed', (p: any) => {
    if (
      p?.scope === 'shared' &&
      typeof p?.section === 'string' &&
      p.section.startsWith(GENERIC_TASK_SECTION_PREFIX)
    ) {
      handler()
    }
  })
}
