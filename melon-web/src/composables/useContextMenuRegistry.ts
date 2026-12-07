// ContextMenuRegistry —— 统一右键菜单注册表（phase15 15B）
//
// 设计依据：未公开的设计文档 §1.3
//          未公开的设计文档 D2/D3/D8
//
// 职责：locationId → 菜单项合并（静态 context-menus.json + 插件贡献 + 宿主动态项）
//       → command 解析（label/icon/shortcut 单源于 CommandRegistry，D3）
//       → when 过滤（打开瞬间对 snapshot() 求值，D4）
// getItems 调用即求值、无缓存（菜单打开频率低，未公开的设计文档 D4 性能纪律）。

import contextMenusConfig from '@/config/context-menus.json'
import { getCommand } from '@/composables/useCommandRegistry'
import { getMergedKeybindings } from '@/composables/useKeybindings'
import { viewRegistry } from '@/views/ViewRegistry'
import { BUILTIN_CONTEXT_KEYS, type ContextKeyValue } from '@/composables/useContextKeys'
import { combinedSnapshot, configContextKeys } from '@/composables/settings-context'
import { evalWhen, extractIdentifiers } from '@/utils/when'

/** 菜单项声明（与后端 ContextMenuItemDecl 同构，camelCase） */
export interface ContextMenuItemDecl {
  command: string
  group?: string
  order?: number
  when?: string
  /** 勾选态 when 表达式（声明即 opt-in）：打开瞬间求值，true 渲染 ✓ */
  checked?: string
}

/** 宿主函数式动态项（不进 JSON/协议；宿主在 contextmenu 处理器内构建，即用即弃） */
export interface DynamicMenuItem {
  label: string
  icon?: string
  shortcut?: string
  disabled?: boolean
  danger?: boolean
  checked?: boolean
  onSelect: () => void
  group?: string
  order?: number
}

/** 渲染层输入（getItems 产物） */
export interface ResolvedMenuItem {
  command?: string
  label: string
  icon?: string
  shortcut?: string
  disabled: boolean // 插件 Stopped 置灰；动态项自带
  danger?: boolean
  /** 勾选态（打开瞬间对 checked 表达式求值的布尔结果）；动态项可直接传布尔 */
  checked?: boolean
  onSelect?: () => void // 动态项
  group: string // 归一化后（缺省 9_plugins）
  order: number // 归一化后（组内缺省 50）
}

// ── location key 空间（公共 API，未公开的设计文档 D2 v1 清单冻结） ──

const staticMenus = contextMenusConfig as Record<string, ContextMenuItemDecl[]>

/** 宿主面固定 location（不依赖视图实例） */
const HOST_LOCATIONS = new Set([
  'editor/tab/context',
  'panel/header/context',
  'activitybar/left/item/context',
  'activitybar/right/item/context',
  'statusbar/item/context',
  // 容器级（bar 空白区域右键 = 该 bar 的配置菜单，2026-11-05 定调）
  'titlebar/container/context',
  'activitybar/left/container/context',
  'activitybar/right/container/context',
  'statusbar/container/context',
])

const VIEW_LOCATION_RE = /^view\/([^/]+)\/(item\/)?context$/

/** locationId 是否已知：静态 JSON key ∪ 宿主面固定清单 ∪ 已注册视图的 view/<id>/... */
export function isKnownLocation(locationId: string): boolean {
  if (locationId in staticMenus) return true
  if (HOST_LOCATIONS.has(locationId)) return true
  const m = VIEW_LOCATION_RE.exec(locationId)
  if (m && viewRegistry.has(m[1])) return true
  return false
}

// ── 模块级单例状态 ──

// pluginId → { locationId → 声明项[] }（Map 序即注册序）
const contributions = new Map<string, Record<string, ContextMenuItemDecl[]>>()

// ── 宿主 provider 注册表（locationId → 供给者列表） ──
//
// 与 settingsRegistry 同范式：宿主功能模块在自己的 registry 文件顶层注册
// 「该 location 打开时由我供项」，组件只报告右键发生（openMenu 不携带菜单内容）。
// 适用场景 = 条目集合动态的勾选/操作菜单（icon bar 全集勾选、状态栏段勾选）；
// 固定宿主项走 context-menus.json 静态声明，插件项走 ui.contextMenus 贡献。

/** 供给者：打开菜单瞬间调用一次（定格语义与 when/checked 一致），异常隔离跳过。
 * 入参 = openMenu 的 args（右键目标上下文，如 { targetId, side }），无目标菜单传 undefined */
export type ItemsProvider = (args?: Record<string, unknown>) => DynamicMenuItem[]

const providers = new Map<string, ItemsProvider[]>()

/** 注册某 location 的动态项供给者（幂等：同引用重复注册忽略） */
export function registerItemsProvider(locationId: string, provider: ItemsProvider): void {
  const list = providers.get(locationId) ?? []
  if (list.includes(provider)) return
  list.push(provider)
  providers.set(locationId, list)
}

/** 对称注销（provider 归属模块卸载/重置场景） */
export function unregisterItemsProvider(locationId: string, provider: ItemsProvider): void {
  const list = providers.get(locationId)
  if (!list) return
  const idx = list.indexOf(provider)
  if (idx >= 0) list.splice(idx, 1)
  if (!list.length) providers.delete(locationId)
}

/**
 * 从 openMenu args 派生菜单目标上下文键（when/checked 求值注入）。
 * menuTargetId 取 targetId / id / itemKey 中的首个字符串（三种 args 契约统一），
 * menuTargetSide 取 side。无目标菜单（container 级）返回空对象。
 */
function menuTargetContextKeys(args?: Record<string, unknown>): Record<string, ContextKeyValue> {
  if (!args) return {}
  const targetId = [args.targetId, args.id, args.itemKey].find((v) => typeof v === 'string')
  const keys: Record<string, ContextKeyValue> = {}
  if (targetId !== undefined) keys.menuTargetId = targetId
  if (typeof args.side === 'string') keys.menuTargetSide = args.side
  return keys
}

/** Stopped/Error 插件 id 集合：其贡献项保留但置灰（对齐 iconbar 语义） */
const disabledPluginIds = new Set<string>()

/** 缺省组：无 group 的声明/动态项沉底（未公开的设计文档 D8） */
const DEFAULT_GROUP = '9_plugins'
/** 组内缺省序（设计约定 50，自然居于显式小序之前、大序之后的中位） */
const DEFAULT_ORDER = 50

/**
 * 应用插件贡献（usePluginManager 在插件 Running 时调用）。
 * - 未知 locationId → warn 跳过整 key（同 menus key 空间规则）
 * - when 静态检查：表达式引用的标识符不在内建键清单 → warn（不拒绝；恒 false 已是安全行为，
 *   未公开的设计文档 §8 风险缓解）
 * - command 存在性/引用合法性校验在 usePluginManager（15D），此处只做结构合并
 */
export function addContribution(pluginId: string, items: Record<string, ContextMenuItemDecl[]>): void {
  const filtered: Record<string, ContextMenuItemDecl[]> = {}
  for (const [locationId, decls] of Object.entries(items)) {
    if (!isKnownLocation(locationId)) {
      console.warn(`[ContextMenuRegistry] 插件 ${pluginId} 贡献了未知 location "${locationId}"，已跳过`)
      continue
    }
    for (const decl of decls || []) {
      // 插件表达式静态键名校验（v2）：内建瞬态键 ∪ 配置键（${domain}.${field}，
      // settingsRegistry 枚举派生——与内建域同权，声明格式无关）
      const allowedKeys = [
        ...BUILTIN_CONTEXT_KEYS,
        ...configContextKeys(),
        // 菜单目标上下文键（打开瞬间由 openMenu args 派生注入，非全局瞬态键）：
        // menuTargetId = 右键条目稳定 id（icon/状态栏段），menuTargetSide = 所在侧
        'menuTargetId',
        'menuTargetSide',
      ]
      for (const expr of [decl.when, decl.checked]) {
        if (!expr) continue
        const idents = extractIdentifiers(expr)
        if (idents) {
          for (const k of idents) {
            if (!allowedKeys.includes(k)) {
              console.warn(
                `[ContextMenuRegistry] 插件 ${pluginId} 的表达式 "${expr}" 引用了未知上下文键 "${k}"（仅内建键/配置键），该项将恒为 false`,
              )
            }
          }
        }
      }
    }
    filtered[locationId] = decls || []
  }
  contributions.set(pluginId, filtered)
}

/** 注销插件贡献（Unloaded 对称移除） */
export function removeContribution(pluginId: string): void {
  contributions.delete(pluginId)
  disabledPluginIds.delete(pluginId)
}

/** 插件 Stopped/Error → true（贡献项置灰保留）；恢复 Running → false */
export function setContributionDisabled(pluginId: string, disabled: boolean): void {
  if (disabled) {
    disabledPluginIds.add(pluginId)
  } else {
    disabledPluginIds.delete(pluginId)
  }
}

/**
 * 合并 + 解析 + 求值（打开瞬间调用）。
 * 管线：静态项 → 插件贡献（按注册序）→ 动态项（openMenu 入参 ∪ provider 供给），四路合并；
 *       command 存在性校验（查不到 warn 跳过）→ when 过滤 → group/order 排序。
 * menuArgs（openMenu 的 args）派生 menuTargetId/menuTargetSide 注入 when/checked
 * 求值上下文：插件静态项可按右键目标过滤（如 "when": "menuTargetId == water-sessions"）。
 * 返回按 group 字母序、组内 order 升序的项列表；组间分隔线由渲染层按 group 边界画。
 */
export function getItems(
  locationId: string,
  dynamicItems?: DynamicMenuItem[],
  menuArgs?: Record<string, unknown>,
): ResolvedMenuItem[] {
  const out: ResolvedMenuItem[] = []

  const pushDecl = (decl: ContextMenuItemDecl, disabled: boolean) => {
    const cmd = getCommand(decl.command)
    if (!cmd) {
      console.warn(`[ContextMenuRegistry] 菜单项 command "${decl.command}" 未注册（location ${locationId}），已跳过`)
      return
    }
    // 打开定格语义（未公开的设计文档 D4）：when 过滤与 checked 求值共用同一份合并快照
    // （瞬态上下文键 ∪ 配置上下文 ∪ 菜单目标派生键），菜单打开期间状态变化不实时联动
    const ctx = { ...combinedSnapshot(), ...menuTargetContextKeys(menuArgs) }
    if (decl.when && !evalWhen(decl.when, ctx)) return
    const merged = getMergedKeybindings()
    out.push({
      command: decl.command,
      label: cmd.label,
      icon: cmd.icon,
      shortcut: merged[decl.command] || cmd.shortcut,
      disabled,
      checked: decl.checked ? evalWhen(decl.checked, ctx) : undefined,
      group: decl.group ?? DEFAULT_GROUP,
      order: decl.order ?? DEFAULT_ORDER,
    })
  }

  for (const decl of staticMenus[locationId] || []) {
    pushDecl(decl, false)
  }
  for (const [pluginId, contrib] of contributions) {
    const disabled = disabledPluginIds.has(pluginId)
    for (const decl of contrib[locationId] || []) {
      pushDecl(decl, disabled)
    }
  }
  // 宿主 provider 供给项（异常隔离：单个 provider 失败只跳过自身，不影响整菜单）
  const providerItems: DynamicMenuItem[] = []
  for (const p of providers.get(locationId) || []) {
    try {
      providerItems.push(...p(menuArgs))
    } catch (e) {
      console.warn(`[ContextMenuRegistry] provider 异常（location ${locationId}），已跳过`, e)
    }
  }
  for (const item of [...(dynamicItems || []), ...providerItems]) {
    out.push({
      label: item.label,
      icon: item.icon,
      shortcut: item.shortcut,
      disabled: item.disabled === true,
      danger: item.danger,
      checked: item.checked,
      onSelect: item.onSelect,
      group: item.group ?? DEFAULT_GROUP,
      order: item.order ?? DEFAULT_ORDER,
    })
  }

  out.sort((a, b) => (a.group !== b.group ? (a.group < b.group ? -1 : 1) : a.order - b.order))
  return out
}

// 组合式入口
export function useContextMenuRegistry() {
  return {
    addContribution,
    removeContribution,
    setContributionDisabled,
    getItems,
    isKnownLocation,
    registerItemsProvider,
    unregisterItemsProvider,
  }
}

/** 测试辅助：重置全部模块级状态 */
export function _resetContextMenuRegistryForTest(): void {
  contributions.clear()
  disabledPluginIds.clear()
  providers.clear()
}
