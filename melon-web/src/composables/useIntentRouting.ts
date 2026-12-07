// IntentRouter —— 策略驱动的意图路由
//
// 设计依据：未公开的设计文档 §4.2「IntentRouter — 策略驱动的意图路由」
//           未公开的设计文档 §2.5（插件贡献）
//
// intent-routing.json 声明每个意图的 strategy（路由策略），策略根据传入参数的某个字段解析，
// 输出 { viewId, params }。当前支持：
//   - file-extension：从指定字段提取扩展名，在 routes 中查找（如 .png→image-preview），兜底 fallback
//   - 运行时注册：IntentRouter.register(intentId, fn) 覆盖 JSON 配置（最高优先级）
//   - 插件贡献（ui.intentRouting）：pattern→viewId 追加到意图路由空间；冲突规则内建优先，
//     插件间先注册者优先；Unloaded 对称移除（打开该类型文件回退 fallback/editor）
//
// 兼容：保留旧 resolveViewId(filePath)（ProjectPanel 直接调用），内部委托通用解析逻辑。

import intentRouting from '@/config/intent-routing.json'

export interface IntentRoute {
  viewId: string
  params?: Record<string, any>
}

// 每个意图的策略配置（当前仅 file-extension；array-length/param-value 为未来扩展预留）
export interface FileExtensionConfig {
  strategy: 'file-extension'
  field: string
  routes: Record<string, string>
  fallback: string
}

export type IntentConfig = FileExtensionConfig
export type IntentRoutingConfig = Record<string, IntentConfig>

type StrategyResolver = (
  intentId: string,
  config: IntentConfig,
  params: Record<string, any>,
) => IntentRoute

const strategies = new Map<string, StrategyResolver>()
strategies.set('file-extension', resolveFileExtension)

const intentConfigs: IntentRoutingConfig = intentRouting as IntentRoutingConfig
// 运行时 resolver：intentId → 自定义解析函数（最高优先级，覆盖 JSON 配置）
const runtimeResolvers = new Map<string, (params: Record<string, any>) => IntentRoute | null>()

// ── 插件路由贡献（插件贡献点 未公开的设计文档 §2.5）──
// pluginId → intentId → pattern → viewId（Map 保持插入顺序 = 注册顺序）。
// 解析为命令式调用（打开文件时触发），无响应式消费者，用普通 Map
const pluginRouteContribs = new Map<string, Map<string, Map<string, string>>>()

/** pattern 归一化：设计文档示例的 "*.ipynb" 前缀 → file-extension 匹配语义的 ".ipynb" */
function normalizePattern(pattern: string): string {
  return pattern.startsWith('*.') ? pattern.slice(1) : pattern
}

/**
 * 应用插件 ui.intentRouting 贡献。
 * 冲突规则：内建路由优先（pattern 已在内建 routes → warn 跳过）；插件间先注册者优先。
 * 重复调用（Running 重放）为替换语义——幂等。
 */
export function addIntentRouteContribution(
  pluginId: string,
  decls: { intent: string; routes: Record<string, string> }[],
): void {
  const next = new Map<string, Map<string, string>>()
  for (const decl of decls) {
    if (!decl?.intent || !intentConfigs[decl.intent]) {
      console.warn(`[IntentRouting] ${pluginId} 贡献到未知意图 "${decl?.intent}"，已跳过`)
      continue
    }
    const routes = new Map<string, string>()
    for (const [rawPattern, viewId] of Object.entries(decl.routes || {})) {
      const pattern = normalizePattern(rawPattern)
      if (!pattern || !viewId) {
        console.warn(`[IntentRouting] ${pluginId} 路由条目 "${rawPattern}" 缺 pattern/viewId，已跳过`)
        continue
      }
      if (pattern in intentConfigs[decl.intent].routes) {
        console.warn(
          `[IntentRouting] ${pluginId} 的 pattern "${pattern}" 与内建路由冲突（内建优先），已跳过`
        )
        continue
      }
      const takenBy = findPatternOwner(decl.intent, pattern, pluginId)
      if (takenBy) {
        console.warn(
          `[IntentRouting] ${pluginId} 的 pattern "${pattern}" 与插件 ${takenBy} 冲突（先注册者优先），已跳过`
        )
        continue
      }
      routes.set(pattern, viewId)
    }
    if (routes.size > 0) next.set(decl.intent, routes)
  }
  pluginRouteContribs.set(pluginId, next)
}

/** 移除插件全部路由贡献（Unloaded 对称注销） */
export function removeIntentRouteContribution(pluginId: string): void {
  pluginRouteContribs.delete(pluginId)
}

/** pattern 当前被哪个插件占用（不含内建与自身——自身旧贡献在替换语义下不算冲突）；未占用返回 null */
function findPatternOwner(intentId: string, pattern: string, excludePluginId?: string): string | null {
  for (const [pid, byIntent] of pluginRouteContribs) {
    if (pid === excludePluginId) continue
    if (byIntent.get(intentId)?.has(pattern)) return pid
  }
  return null
}

/** 查插件贡献路由（注册顺序遍历）：命中返回 viewId，否则 null */
function lookupPluginRoute(intentId: string, lowerPath: string): string | null {
  for (const byIntent of pluginRouteContribs.values()) {
    for (const [pattern, viewId] of byIntent.get(intentId) || []) {
      if (lowerPath.endsWith(pattern.toLowerCase())) return viewId
    }
  }
  return null
}

/** 注册运行时意图解析器（覆盖同名 JSON 配置） */
export function registerIntentResolver(
  intentId: string,
  resolver: (params: Record<string, any>) => IntentRoute | null,
): () => void {
  runtimeResolvers.set(intentId, resolver)
  return () => runtimeResolvers.delete(intentId)
}

/**
 * 解析意图为路由结果 { viewId, params }。
 * 优先级：运行时注册 > JSON 配置。找不到返回 null。
 */
export function resolveIntent(intentId: string, params: Record<string, any> = {}): IntentRoute | null {
  const runtime = runtimeResolvers.get(intentId)
  if (runtime) return runtime(params)

  const config = intentConfigs[intentId]
  if (!config) return null

  const strategy = strategies.get(config.strategy)
  if (!strategy) return null

  return strategy(intentId, config, params)
}

function resolveFileExtension(
  intentId: string,
  config: FileExtensionConfig,
  params: Record<string, any>,
): IntentRoute {
  const filePath: string = params[config.field] || ''
  const lowerPath = filePath.toLowerCase()
  // 内建路由优先，未命中再查插件贡献（注册顺序）
  let viewId = config.fallback
  let matched = false
  for (const [ext, route] of Object.entries(config.routes)) {
    if (lowerPath.endsWith(ext.toLowerCase())) {
      viewId = route
      matched = true
      break
    }
  }
  if (!matched) {
    viewId = lookupPluginRoute(intentId, lowerPath) || config.fallback
  }

  // 附加文件名/语言等展示参数（与旧 resolveViewId 调用方约定保持一致）
  const fileName = filePath.split(/[\\/]/).pop() || filePath
  return {
    viewId,
    params: {
      ...params,
      title: fileName,
    },
  }
}

// ── 向后兼容：旧 resolveViewId(filePath) → string（ProjectPanel 直接调用） ──

/**
 * @deprecated 新代码应使用 resolveIntent('open-file', { filePath })。
 * 保留以兼容 ProjectPanel 现有调用（仅返回 viewId）。
 */
export function resolveViewId(filePath: string): string {
  const config = intentConfigs['open-file']
  if (!config) return 'editor'
  const route = resolveIntent('open-file', { filePath })
  return route?.viewId ?? config.fallback
}

/** 测试隔离用：清空全部插件路由贡献 */
export function _resetIntentRoutingForTest() {
  pluginRouteContribs.clear()
}
