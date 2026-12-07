import { reactive, ref } from 'vue'
import type { PluginManifest, LoadedPlugin, PluginSlot } from '@/types/plugin'
import type { ViewTarget } from '@/types/config'
import { pluginApi, type PluginInfo, type UiViewDecl, type IconBarItemDecl, type MenuItemDecl, type AreaItemDecl, type StatusBarItemDecl, type SettingsDomainDecl } from '@/api/plugin'
import { rpcClient, authState } from '@/api/client'
import { confirmDialog, promptDialog } from '@/composables/useConfirmDialog'
import { emitViewAction } from './useEventBus'
import { PANEL_TARGETS } from '@/utils/viewAction'
import { registerCommand, unregisterCommand, listCommands } from './useCommandRegistry'
import { registerView, unregisterView, viewRegistry } from '@/views/ViewRegistry'
import { settingsRegistry } from './settings-registry'
import type { SettingFieldSchema } from './settings-types'
import { validateManifestSchema, PLUGIN_SETTINGS_ID_RE } from './settings-validate'
import { defaultsFromSchema, useSettings } from './useSettings'
import { configApi } from '@/api/config'
import {
  addContribution,
  removeContribution,
  setContributionDisabled,
  HOST_MENU_IDS,
  type MenuContributionItem,
  type ToolbarContributionItem,
} from './useMenuRegistry'
import {
  addIconBarContribution,
  removeIconBarContribution,
  setIconBarDisabled,
  type IconBarGroups,
} from './useIconBarRegistry'
import {
  registerTitleBarComponent,
  unregisterTitleBarComponentsByPrefix,
  type TitleBarZone,
} from './useTitleBarRegistry'
import { addIntentRouteContribution, removeIntentRouteContribution } from './useIntentRouting'
import { addStatusBarContribution, removeStatusBarContribution } from './useStatusBarRegistry'
import {
  addContribution as addContextMenuContribution,
  removeContribution as removeContextMenuContribution,
  setContributionDisabled as setContextMenuDisabled,
  type ContextMenuItemDecl,
} from './useContextMenuRegistry'
import { pushNotification } from './useNotifications'

// 运行时插件仓库
const plugins = reactive<Map<string, LoadedPlugin>>(new Map())

// barId -> [{ pluginId, slot }]
const pluginSlots = ref<Map<string, Array<{ pluginId: string; slot: PluginSlot }>>>(new Map())

/** 后端插件非 Running（Stopped/Error）视图的置灰集合，元素为 `${pluginId}/${viewId}` */
const pluginViewsDisabled = ref<Set<string>>(new Set())

/** pluginId -> ui.views 注册产物（component = ViewRegistry id；wujie = 插件清单 id），
 *  供 Stopped/Error 置灰与 Unloaded 对称清理 */
const uiViewsByPlugin = new Map<string, { component: string[]; wujie: string[] }>()

/** pluginId -> ui.settings 注册产物（settingsRegistry 域全 id 列表），供 Unloaded 对称注销。
 *  Stopped/Error 不注销：配置值只是 JSON，编辑与持久化不依赖插件进程存活，
 *  插件恢复 Running 后照常读取（与视图置灰策略的差异点，见 removeSettingsContribution）。 */
const uiSettingsByPlugin = new Map<string, string[]>()

// ── 模块级实现（composable 导出与 stateChanged handler 复用）──

function addPlugin(manifest: PluginManifest) {
  if (plugins.has(manifest.id)) {
    console.warn(`[Plugin] ${manifest.id} already registered`)
    return
  }
  plugins.set(manifest.id, {
    manifest,
    loaded: false,
  })
  // 注册 slot 映射
  manifest.slots.forEach((slot) => {
    const barId = slot.bar
    const list = pluginSlots.value.get(barId) || []
    list.push({ pluginId: manifest.id, slot })
    // 按 order 排序
    list.sort((a, b) => (a.slot.order ?? 0) - (b.slot.order ?? 0))
    pluginSlots.value.set(barId, list)
  })
  console.log(`[Plugin] registered: ${manifest.id}`)
}

/** 注销插件：删 plugins 项 + 清 pluginSlots 中该 id 全部映射 */
function removePlugin(pluginId: string) {
  const plugin = plugins.get(pluginId)
  if (!plugin) return
  plugin.manifest.slots.forEach((slot) => {
    const list = pluginSlots.value.get(slot.bar) || []
    pluginSlots.value.set(
      slot.bar,
      list.filter((x) => x.pluginId !== pluginId),
    )
  })
  plugins.delete(pluginId)
  console.log(`[Plugin] unregistered: ${pluginId}`)
}

function addDisabled(ids: string[]) {
  if (!ids.length) return
  const next = new Set(pluginViewsDisabled.value)
  ids.forEach((id) => next.add(id))
  pluginViewsDisabled.value = next
}

function removeDisabled(ids: string[]) {
  if (!ids.length) return
  const next = new Set(pluginViewsDisabled.value)
  ids.forEach((id) => next.delete(id))
  pluginViewsDisabled.value = next
}

/** 插件 ui.views 已知产物 id 合集（component ∪ wujie），供 Stopped/Error 置灰 */
function knownViewIds(pluginId: string): string[] {
  const rec = uiViewsByPlugin.get(pluginId)
  return [...(rec?.component || []), ...(rec?.wujie || [])]
}

/** ui.views 校验容错：缺 id/title、component/hosted/url 非恰好一个 → 跳过并 warn（schema 演进兜底） */
function isValidUiView(p: PluginInfo, v: UiViewDecl): boolean {
  const forms = [v?.component, v?.hosted, v?.url].filter(Boolean).length
  const bad = !v || !v.id || !v.title || forms !== 1
  if (bad) {
    console.warn(`[Plugin] ${p.id} 的 ui.view 声明非法（缺 id/title 或加载方式非三选一），已跳过:`, v)
  }
  return !bad
}

/** §4.4：${context.xxx} 模板解析（xxx 取菜单命中上下文 args 的顶层键；缺失置空） */
function resolveContextTemplate(tpl: string, ctx: Record<string, any> | undefined): string {
  return tpl.replace(/\$\{context\.([A-Za-z0-9_]+)\}/g, (_, key) => {
    const v = ctx?.[key]
    return v === undefined || v === null ? '' : String(v)
  })
}

/**
 * ui.views 三形态注册（id 用 `${pluginId}/${viewId}` 命名空间隔离）：
 * - component：引用内建组件 → ViewRegistry 动态注册
 * - hosted：后端托管静态页 → wujie 插件清单（URL 经 melon-sys HTTP 托管，id 含 `#` 必须 percent-encode）
 * - url：插件自托管远程页 → wujie 插件清单（直载）
 */
function applyViewsContribution(p: PluginInfo): void {
  const rec = { component: [] as string[], wujie: [] as string[] }
  for (const v of p.ui?.views || []) {
    if (!isValidUiView(p, v)) continue
    const fullId = `${p.id}/${v.id}`
    if (v.component) {
      // 字段面与缺省值统一经 registerView → normalizeViewDecl 归一（与 views.json 一致），
      // 本处不再自设 singleton/closable 缺省值
      const ok = registerView(fullId, {
        component: v.component,
        title: v.title,
        icon: v.icon,
        singleton: v.singleton,
        closable: v.closable,
        defaultTarget: v.defaultTarget,
        showHeader: v.showHeader,
        headerActions: v.headerActions,
        dialog: v.dialog,
        panelSize: v.panelSize,
        editable: v.editable,
        contextMenu: v.contextMenu,
      })
      if (ok) rec.component.push(fullId)
    } else {
      const url = v.hosted
        ? `${rpcClient.httpBaseUrl}/plugins/${encodeURIComponent(p.id)}/index.html`
        : v.url!
      addPlugin({
        id: fullId,
        name: v.title,
        version: p.version,
        icon: v.icon,
        description: p.description,
        entry: { type: 'wujie', url }, // 复用现有 wujie 容器（iframe 降级）
        slots: [], // 图标栏入口已解耦：由 ui.leftIconBar/rightIconBar 贡献点独立声明
        defaultTarget: v.defaultTarget as ViewTarget | undefined,
        panelSize: v.panelSize, // wujie 面板首选尺寸经插件清单携带（打开时按 pluginId 查）
        activate: { singleton: v.singleton ?? true },
      })
      rec.wujie.push(fullId)
    }
  }
  uiViewsByPlugin.set(p.id, rec)
}

// ── ui.settings 贡献（声明式设置域 → settingsRegistry）──
// 插件 manifest 声明 schema 驱动的配置域，注册后自动进设置面板左侧树 / 搜索 /
// workspace 覆盖 / config/changed 分发（注册表驱动，SettingsView 零改动）。
// （page 型域实施后「零改动」仅对声明式域成立，见 未公开的设计文档 §3.3）
// id 拼 `${pluginId}/${localId}` 命名空间（与 views/commands 同构），全名同时是
// #core-config 落盘 section（后端自动建子目录），插件后端进程用同名 section
// config/get 即可读到自己的配置。

/** 插件域 order 基址：恒排内建域（order 0 起）之后；manifest order 在此之上微调 */
const PLUGIN_SETTINGS_ORDER_BASE = 1000

/** 内建设置视图全名（views.json "settings"）：page 型域引用它会无限嵌套（且经 lastDomain 持久化锁死） */
const SETTINGS_VIEW_ID = 'settings'

/** keywords 约束（未公开的设计文档 §3.1）：≤8 条、每条 ≤32 字符 */
const SETTINGS_KEYWORDS_MAX = 8
const SETTINGS_KEYWORD_MAX_LEN = 32

/** ui.settings 声明容错：id/label 必填 + id 合法短标识（防拼出逃逸命名空间的 section） */
function isValidSettingsDecl(p: PluginInfo, d: SettingsDomainDecl): boolean {
  const bad = !d || !d.id || !d.label || !PLUGIN_SETTINGS_ID_RE.test(d.id)
  if (bad) {
    console.warn(
      `[Plugin] ${p.id} 的 ui.settings 声明非法（缺 id/label 或 id 非法：仅字母/数字/_/-，≤64 字符），已跳过:`,
      d,
    )
  }
  return !bad
}

/**
 * page 型域两项必要校验（未公开的设计文档 §3.3；除此之外不对视图形态与归属做
 * 任何特殊处理——与图标栏 view: 引用同等）。非法 warn + 跳过该域（不阻塞其他域）：
 * ① 防自嵌套：拒绝引用内建设置视图自身；
 * ② 域内单形态：同时声明 view 与非空 schema → 拒绝（schema 缺省或空对象视为未声明——
 *    协议层 schema 为 #[serde(default)] 的 map，未声明下发即 {}）。
 */
function isValidSettingsPageDecl(p: PluginInfo, d: SettingsDomainDecl): boolean {
  if (d.view === SETTINGS_VIEW_ID) {
    console.warn(
      `[Plugin] ${p.id} 的 ui.settings 域 "${d.id}" 引用设置视图自身 "${SETTINGS_VIEW_ID}"（会无限嵌套），已跳过`,
    )
    return false
  }
  const schema: unknown = d.schema
  if (typeof schema === 'object' && schema !== null && Object.keys(schema).length > 0) {
    console.warn(
      `[Plugin] ${p.id} 的 ui.settings 域 "${d.id}" 同时声明 view 与 schema（一个设置域只能是一种形态），已跳过——` +
        '需要两种方式请拆为两个域：字段域（仅 schema）+ 页面域（仅 view）:',
      d,
    )
    return false
  }
  return true
}

/**
 * keywords 声明容错（纯搜索元数据，不拒域）：非数组 / 条数 >8 / 存在非字符串或长度 >32
 * 的项 → 剔除整个字段并 warn。null 与缺省同义（协议 Option::None），静默返回 undefined。
 */
function sanitizeSettingsKeywords(p: PluginInfo, d: SettingsDomainDecl): string[] | undefined {
  const raw: unknown = d.keywords
  if (raw === undefined || raw === null) return undefined
  const ok =
    Array.isArray(raw) &&
    raw.length <= SETTINGS_KEYWORDS_MAX &&
    raw.every((k) => typeof k === 'string' && k.length <= SETTINGS_KEYWORD_MAX_LEN)
  if (!ok) {
    console.warn(
      `[Plugin] ${p.id} 的 ui.settings 域 "${d.id}" keywords 非法（需为 ≤${SETTINGS_KEYWORDS_MAX} 条、` +
        `每条 ≤${SETTINGS_KEYWORD_MAX_LEN} 字符的字符串数组），已剔除该字段:`,
      raw,
    )
    return undefined
  }
  return raw as string[]
}

/**
 * 单域 ensure：全局 section 为 null 时写 DEFAULT（与 ensureAllConfigsLoaded 同语义）。
 * 插件域晚于 App 启动注册，不走启动门控，注册时各自 ensure 一次；幂等（已存在不动）。
 */
async function ensurePluginSettingsDomain(
  domain: string,
  schema: Record<string, SettingFieldSchema>,
): Promise<void> {
  try {
    const existing = await configApi.get(domain, 'shared')
    if (existing === null) {
      await configApi.set(domain, defaultsFromSchema(schema), 'shared')
    }
    // 走 loadDomain（而非裸 configApi 读）：合并默认值并镜像进配置上下文——
    // 插件域与内建域在 when/checked 表达式求值面同权（声明格式无关）
    await useSettings().loadDomain(domain)
  } catch (e) {
    console.warn(`[Plugin] ui.settings 域 ${domain} ensure 失败（下次注册/写入时重试）:`, e)
  }
}

/**
 * 应用插件 ui.settings 贡献：逐域校验 manifest schema → 注册进 settingsRegistry。
 *
 * - 非法域 warn + 跳过（不影响其他域），合法域才记入 uiSettingsByPlugin
 * - category 缺省回退插件显示名（左侧树分组标题）
 * - scope 缺省 global（保守：工作区覆盖需 manifest 显式声明）
 * - view 非空 → page 型域（设置子页面入口）：两项校验 + keywords 容错后注册
 *   view/keywords/pluginId/pluginName，schema 归一 {} + scope 归一 global（schema 是
 *   必填类型，多处直接 Object.entries(reg.schema)，undefined 会 TypeError；page 域
 *   无 scope 概念，归一 global 使 User/Workspace 切换按现行逻辑回落 global）。
 *   数据面插件自管（页面内走自己的 config RPC），**不做 ensure**（无 DEFAULT 层，
 *   不产生落盘 section，保存链路守卫见 useSettings）
 * - 重复注册（插件重启 stateChanged）被注册表 duplicate-warn 幂等吸收
 */
function applySettingsContribution(p: PluginInfo): void {
  const decls = p.ui?.settings || []
  if (!decls.length) return
  const ids: string[] = []
  for (const d of decls) {
    if (!isValidSettingsDecl(p, d)) continue
    const fullId = `${p.id}/${d.id}`
    if (d.view) {
      // page 型域：防自嵌套 + 域内单形态两项校验（validateManifestSchema 的空 schema
      // 拒绝仅对无 view 的声明式域保留，此处空 schema 放行）
      if (!isValidSettingsPageDecl(p, d)) continue
      settingsRegistry.register({
        id: fullId,
        label: d.label,
        category: d.category || p.name || p.id,
        icon: d.icon,
        order: PLUGIN_SETTINGS_ORDER_BASE + (d.order ?? 0),
        schema: {},
        scope: 'global',
        view: d.view,
        keywords: sanitizeSettingsKeywords(p, d),
        pluginId: p.id,
        pluginName: p.name || p.id,
      })
      ids.push(fullId)
      // 不 ensure：page 型域不写 DEFAULT、不触发首次 config/set 与 loadDomain
      continue
    }
    const { ok, errors, normalized } = validateManifestSchema(d.schema)
    if (!ok) {
      console.warn(`[Plugin] ${p.id} 的 ui.settings 域 "${d.id}" schema 非法，已跳过:`, errors)
      continue
    }
    settingsRegistry.register({
      id: fullId,
      label: d.label,
      category: d.category || p.name || p.id,
      icon: d.icon,
      order: PLUGIN_SETTINGS_ORDER_BASE + (d.order ?? 0),
      schema: normalized,
      scope: d.scope === 'workspace' ? 'workspace' : 'global',
      // 来源标识（§3.3：所有插件域都带）与搜索元数据（任意域可用）；不改变链路行为
      keywords: sanitizeSettingsKeywords(p, d),
      pluginId: p.id,
      pluginName: p.name || p.id,
    })
    ids.push(fullId)
    void ensurePluginSettingsDomain(fullId, normalized)
  }
  uiSettingsByPlugin.set(p.id, ids)
}

/** 移除插件 ui.settings 贡献（Unloaded 对称注销）。落盘 section 保留（配置值随重装恢复）。 */
function removeSettingsContribution(pluginId: string): void {
  const ids = uiSettingsByPlugin.get(pluginId)
  if (!ids) return
  for (const id of ids) settingsRegistry.unregister(id)
  uiSettingsByPlugin.delete(pluginId)
}

/** iconBar 条目解析：cmd: 引用本插件命令（拼全）；view: 原样透传（内建视图或本插件全名视图 id） */
function resolveIconBarItems(p: PluginInfo, items?: IconBarItemDecl[]) {
  return (items || [])
    .filter((i) => i && i.icon && i.title && i.action)
    .map((i) => ({
      icon: i.icon,
      title: i.title,
      action: i.action.startsWith('cmd:') ? `cmd:${p.id}/${i.action.slice(4)}` : i.action,
      order: i.order,
    }))
}

/** ui.leftIconBar / ui.rightIconBar 贡献应用 */
function applyIconBarContributions(p: PluginInfo): void {
  const contrib: Partial<Record<'left' | 'right', IconBarGroups>> = {}
  if (p.ui?.leftIconBar) {
    contrib.left = {
      top: resolveIconBarItems(p, p.ui.leftIconBar.top),
      bottom: resolveIconBarItems(p, p.ui.leftIconBar.bottom),
    }
  }
  if (p.ui?.rightIconBar) {
    contrib.right = {
      top: resolveIconBarItems(p, p.ui.rightIconBar.top),
      bottom: resolveIconBarItems(p, p.ui.rightIconBar.bottom),
    }
  }
  if (contrib.left || contrib.right) {
    addIconBarContribution(p.id, contrib)
  }
}

// ── ContributionApplier（插件贡献点 v2）──
// 把 ui 节点拆分分发到各注册表，生命周期统一：
// Running → applyUiContributions；Stopped/Error → 贡献项置灰；Unloaded → removeUiContributions。
// 范围：views（三形态）+ commands + titleBar（menus/toolbar/topLevelMenu/areas）+ leftIconBar/rightIconBar + statusBar + intentRouting。

/** 菜单项声明 → 已解析贡献项（短 command id 拼全、title 缺省回退命令 title） */
function resolveMenuItems(p: PluginInfo, decls: MenuItemDecl[]): MenuContributionItem[] {
  const cmdTitle = (localId: string) => p.ui?.commands?.find((c) => c.id === localId)?.title
  return decls
    .filter((d) => d && d.command)
    .map((d) => ({
      label: d.title ?? cmdTitle(d.command) ?? d.command,
      action: `cmd:${p.id}/${d.command}`,
      group: d.group,
      checked: d.checked,
    }))
}

/** 应用插件 ui 贡献（views + commands + titleBar + iconBar）。声明缺字段容错跳过并 warn（schema 演进兜底） */
function applyUiContributions(p: PluginInfo): void {
  const ui = p.ui
  if (!ui) return

  // views：component/hosted/url 三形态分发
  if (ui.views?.length) {
    applyViewsContribution(p)
    removeDisabled(knownViewIds(p.id))
  }

  // iconBar：左/右图标栏贡献
  applyIconBarContributions(p)

  // commands：注册动态命令，handler = openView（可选）+ 向本插件发 RPC（可选——
  // 纯 openView 命令不发 RPC，plugin-static 插件的本地菜单入口即此形态）
  for (const c of ui.commands || []) {
    if (!c.id || (!c.method && !c.openView)) {
      console.warn(`[Plugin] ${p.id} 的 command 声明缺 id 或 method/openView，已跳过:`, c)
      continue
    }
    const fullId = `${p.id}/${c.id}`
    registerCommand(
      {
        id: fullId,
        label: c.title || c.id,
        category: c.category,
        handlerType: 'action',
        shortcut: c.shortcut,
        source: p.id,
      },
      async (params?: Record<string, any>) => {
        if (c.openView) {
          emitViewAction({ viewId: c.openView, action: 'open' })
        }
        if (!c.method) return // 纯 openView 命令（本地动作，如 plugin-static 菜单入口）
        // §4.4 交互声明（运行时校验：message 缺失/param 非标识符 → 忽略该交互字段并 warn）
        const args = params?.args
        const confirmDecl = c.confirm?.message ? c.confirm : undefined
        const promptDecl =
          c.prompt?.message && /^[A-Za-z_][A-Za-z0-9_]*$/.test(c.prompt.param ?? '')
            ? c.prompt
            : undefined
        if (c.prompt && !promptDecl) {
          console.warn(`[Plugin] command "${fullId}" 的 prompt 声明非法（message/param），已忽略`)
        }
        // confirm：取消则不发 RPC
        if (confirmDecl) {
          const ok = await confirmDialog({
            title: c.title || c.id,
            message: resolveContextTemplate(confirmDecl.message, args),
            hint: confirmDecl.hint ? resolveContextTemplate(confirmDecl.hint, args) : undefined,
            confirmText: confirmDecl.confirmText || undefined,
          })
          if (!ok) return
        }
        // prompt：输入值按 param 键并入 params 顶层；空输入/未变更不发
        //（照 WaterSessionsView rename handler 语义）
        let prompted: Record<string, string> | undefined
        if (promptDecl) {
          const resolvedDefault = resolveContextTemplate(promptDecl.defaultValue ?? '', args)
          const val = await promptDialog({
            title: c.title || c.id,
            message: resolveContextTemplate(promptDecl.message, args),
            hint: promptDecl.hint ? resolveContextTemplate(promptDecl.hint, args) : undefined,
            defaultValue: resolvedDefault,
            confirmText: promptDecl.confirmText || undefined,
          })
          const t = val?.trim()
          if (!t || t === resolvedDefault) return
          prompted = { [promptDecl.param]: t }
        }
        // phase15：context 字段承载菜单命中上下文（args 整体透传），静态 params 保持不变。
        // args 必须整体 JSON 可序列化（跨进程边界）；失败 warn + 通知 + 不发 RPC（点击有反馈）
        const payload = { ...(c.params ?? {}), ...prompted }
        if (args !== undefined) {
          try {
            JSON.stringify(args)
            payload.context = args
          } catch {
            console.warn(`[Plugin] command "${fullId}" 的 args 不可 JSON 序列化，已丢弃本次 RPC`)
            pushNotification('warning', `命令「${c.title || c.id}」的参数不可序列化，未执行`, {
              source: p.name || p.id,
            })
            return
          }
        }
        try {
          await rpcClient.call(p.id, c.method, payload)
        } catch (err: any) {
          console.error(`[Plugin] command "${fullId}" RPC failed:`, err)
          pushNotification('error', `命令「${c.title || c.id}」执行失败：${err?.message ?? err}`, {
            source: p.name || p.id,
          })
        }
      },
    )
  }

  // titleBar：menus（宿主菜单 + $self 专属一级菜单）+ toolbar + areas
  const tb = ui.titleBar
  if (tb) {
    const menus: Record<string, MenuContributionItem[]> = {}
    let topMenu: { title: string; items: MenuContributionItem[] } | undefined
    for (const [key, decls] of Object.entries(tb.menus || {})) {
      if (key === '$self') {
        if (tb.topLevelMenu?.title) {
          topMenu = { title: tb.topLevelMenu.title, items: resolveMenuItems(p, decls) }
        } else {
          console.warn(`[Plugin] ${p.id} 向 $self 贡献菜单项但未声明 topLevelMenu，已跳过`)
        }
      } else if (HOST_MENU_IDS.has(key)) {
        menus[key] = resolveMenuItems(p, decls)
      } else {
        console.warn(`[Plugin] ${p.id} 贡献到未知菜单位置 "${key}"，已跳过`)
      }
    }
    const toolbar: ToolbarContributionItem[] = (tb.toolbar || [])
      .filter((t) => t && t.icon && t.title && t.action)
      .map((t) => ({
        icon: t.icon,
        title: t.title,
        // cmd: 引用本插件命令（拼全）；view: 原样透传
        action: t.action.startsWith('cmd:') ? `cmd:${p.id}/${t.action.slice(4)}` : t.action,
        order: t.order,
        variant: t.variant,
      }))
    addContribution(p.id, { menus, topMenu, toolbar })

    // areas：viewId 必须是 viewRegistry 有定义的视图（内建或本插件 component 形态）。
    // hosted/url 形态无 Component 可挂（32px 内嵌 wujie 成本高，v1 排除——设计 §6），
    // 解析不到时 warn 跳过该条目。id 拼全 `${pluginId}/${itemId}` 与命令/视图命名空间同构
    const zones: TitleBarZone[] = ['left', 'center', 'right']
    for (const zone of zones) {
      const items = (tb.areas?.[zone] || []).filter((a): a is AreaItemDecl => !!a && !!a.id && !!a.viewId)
      for (const item of items) {
        const def = viewRegistry.get(item.viewId)
        if (def?.component) {
          registerTitleBarComponent(zone, `${p.id}/${item.id}`, def.component, item.order ?? 0)
        } else {
          console.warn(
            `[Plugin] ${p.id} 的 titleBar.areas[${zone}] 条目 "${item.id}" 引用视图 "${item.viewId}" 不在 viewRegistry（内建/component 形态限定），已跳过`
          )
        }
      }
    }
  }

  // intentRouting：pattern→viewId 追加到意图路由空间（冲突规则内建优先，registry 内校验）
  if (ui.intentRouting?.length) {
    addIntentRouteContribution(
      p.id,
      ui.intentRouting.filter((d) => !!d && !!d.intent),
    )
  }

  // statusBar：条目引用 viewId（内建 statusbar 组件或本插件 component 形态视图）。
  // 与 areas 同款 viewRegistry 校验：解析不到（hosted/url/未知视图）warn 跳过该条目
  const sb = ui.statusBar
  if (sb && ((sb.left?.length ?? 0) > 0 || (sb.right?.length ?? 0) > 0)) {
    const filterItems = (items?: StatusBarItemDecl[]) =>
      (items || []).filter((s): s is StatusBarItemDecl => {
        if (!s?.id || !s?.viewId) return false
        if (!viewRegistry.get(s.viewId)?.component) {
          console.warn(
            `[Plugin] ${p.id} 的 statusBar 条目 "${s.id}" 引用视图 "${s.viewId}" 不在 viewRegistry（内建/component 形态限定），已跳过`
          )
          return false
        }
        return true
      })
    addStatusBarContribution(p.id, {
      left: filterItems(sb.left),
      right: filterItems(sb.right),
    })
  }

  // contextMenus（phase15）：右键菜单贡献。locationId 合法性（registry 内
  // isKnownLocation + when 键名静态检查）；command 必须引用本插件 commands
  // （短 id，前端拼 ${pluginId}/${id}），引用他人/内建命令 warn 跳过该条目
  if (ui.contextMenus && Object.keys(ui.contextMenus).length > 0) {
    const ownCommandIds = new Set((ui.commands || []).map((c) => c.id))
    const full: Record<string, ContextMenuItemDecl[]> = {}
    for (const [locationId, decls] of Object.entries(ui.contextMenus)) {
      const items: ContextMenuItemDecl[] = []
      for (const d of decls || []) {
        if (!d?.command) continue
        if (!ownCommandIds.has(d.command)) {
          console.warn(
            `[Plugin] ${p.id} 的 contextMenus["${locationId}"] 条目引用非本插件命令 "${d.command}"，已跳过`,
          )
          continue
        }
        items.push({ ...d, command: `${p.id}/${d.command}` })
      }
      full[locationId] = items
    }
    addContextMenuContribution(p.id, full)
  }

  // settings：声明式设置域注册进 settingsRegistry（schema 校验容错在 applySettingsContribution 内）
  if (ui.settings?.length) {
    applySettingsContribution(p)
  }
}

/** 移除插件 ui 贡献（Unloaded）：commands/menus/toolbar/iconBar/areas/statusBar/intentRouting/views 对称注销 */
function removeUiContributions(pluginId: string): void {
  // commands：按 source=pluginId 全量注销
  for (const cmd of listCommands()) {
    if (cmd.source === pluginId) {
      unregisterCommand(cmd.id)
    }
  }
  // titleBar（menus/toolbar/areas）+ iconBar + statusBar + intentRouting + contextMenus
  removeContribution(pluginId)
  removeIconBarContribution(pluginId)
  removeContextMenuContribution(pluginId)
  unregisterTitleBarComponentsByPrefix(`${pluginId}/`)
  removeStatusBarContribution(pluginId)
  removeIntentRouteContribution(pluginId)
  // views：component 形态从 ViewRegistry 注销（已打开的 tab/panel 发 close）；
  // wujie 形态 removePlugin + 对其打开的 wujie-plugin tab 发 close
  const rec = uiViewsByPlugin.get(pluginId)
  for (const fullId of rec?.component || []) {
    unregisterView(fullId)
    emitViewAction({ viewId: fullId, action: 'close' })
  }
  for (const fullId of rec?.wujie || []) {
    removePlugin(fullId)
    emitViewAction({
      viewId: 'wujie-plugin',
      action: 'close',
      params: { pluginId: fullId },
    })
  }
  removeDisabled(knownViewIds(pluginId))
  uiViewsByPlugin.delete(pluginId)
  // settings：设置域对称注销（落盘 section 保留）
  removeSettingsContribution(pluginId)
}

// ── plugin/stateChanged 生命周期联动（模块级订阅一次）──
// Running       → 拉 info 应用全部 ui 贡献（scan 新加载/重启恢复）+ 移出 disabled
// Stopped/Error → 视图 id 加入 disabled + 菜单/工具栏/图标栏贡献项置灰（已打开 tab 保留）
// Unloaded      → removeUiContributions 对称注销全部贡献
rpcClient.onNotification('plugin/stateChanged', (params: { id?: string; state?: string }) => {
  const { id, state } = params || {}
  if (!id || !state) return

  if (state === 'Running') {
    pluginApi
      .info(id)
      .then((info) => {
        if (info) {
          applyUiContributions(info)
        }
        setContributionDisabled(id, false)
        setIconBarDisabled(id, false)
        setContextMenuDisabled(id, false)
      })
      .catch((err) => console.error(`[Plugin] info(${id}) failed:`, err))
  } else if (state === 'Stopped' || state === 'Error') {
    addDisabled(knownViewIds(id))
    setContributionDisabled(id, true)
    setIconBarDisabled(id, true)
    setContextMenuDisabled(id, true)
  } else if (state === 'Unloaded') {
    removeUiContributions(id)
    setContributionDisabled(id, false)
    setIconBarDisabled(id, false)
    setContextMenuDisabled(id, false)
  }
})

export function usePluginManager() {
  function registerPlugin(manifest: PluginManifest) {
    addPlugin(manifest)
  }

  function unregisterPlugin(pluginId: string) {
    removePlugin(pluginId)
  }

  function loadPlugin(pluginId: string) {
    const plugin = plugins.get(pluginId)
    if (!plugin) {
      console.warn(`[Plugin] ${pluginId} not found`)
      return
    }
    if (plugin.loaded) return
    plugin.loaded = true
    console.log(`[Plugin] loaded: ${pluginId}`)
  }

  /** 图标栏插件图标点击语义（未公开的设计文档 §3.2 同静态图标）：面板区 target -> toggle（已激活则收回）；
   *  main/dialog -> open（singleton 复用聚焦，不收回） */
  function activatePlugin(pluginId: string, target?: string) {
    const plugin = plugins.get(pluginId)
    if (!plugin) return

    const m = plugin.manifest
    const entry = m.entry
    const defTarget = target || m.defaultTarget || 'left'
    const action = PANEL_TARGETS.includes(defTarget as ViewTarget) ? 'toggle' : 'open'

    if (entry.type === 'internal' && entry.viewId) {
      emitViewAction({
        viewId: entry.viewId,
        action,
        target: defTarget as any,
      })
      return
    }

    if (entry.type === 'wujie' || entry.type === 'iframe') {
      emitViewAction({
        viewId: 'wujie-plugin',
        action,
        target: defTarget as any,
        params: {
          title: m.name,
          pluginId: m.id,
          url: entry.url,
          type: entry.type,
          singleton: m.activate?.singleton ?? true,
          showHeader: m.showHeader ?? true,
          headerActions: m.headerActions,
        },
      })
      return
    }
  }

  function getPluginsForBar(barId: string): Array<{ pluginId: string; slot: PluginSlot }> {
    return pluginSlots.value.get(barId) || []
  }

  function getAllPlugins(): LoadedPlugin[] {
    return Array.from(plugins.values())
  }

  function getPluginById(id: string): LoadedPlugin | undefined {
    return plugins.get(id)
  }

  function initPlugins(manifests: PluginManifest[]) {
    manifests.forEach(registerPlugin)
  }

  /** 启动时拉取已安装插件并应用其 ui 贡献（views/commands/titleBar/iconBar）。
   *  Running → 应用贡献；非 Running → 记录视图产物 id 并置灰（插件恢复 Running 时
   *  stateChanged 会重新应用）。 */
  async function registerBackendPluginContributions() {
    // Mock 模式下 connect 阶段即 isReady（auth-ready watch 提前触发），而 hosted URL 拼装
    // 依赖 authorize 响应保存的 httpBaseUrl -- 等待 isAuthenticated（register 内在
    // httpBaseUrl 赋值之后才置 true）再取列表，保证注册时基址就绪；最多等 5s 后放弃等待继续
    if (!authState.isAuthenticated) {
      const deadline = Date.now() + 5000
      while (!authState.isAuthenticated && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50))
      }
    }
    let list: PluginInfo[]
    try {
      list = await pluginApi.listInstalled()
    } catch (err) {
      console.error('[Plugin] listInstalled failed:', err)
      return
    }
    for (const p of list) {
      if (!p.ui) continue
      if (p.state === 'Running') {
        applyUiContributions(p)
      } else {
        // 非 Running：记录视图产物 id（供恢复后清理/置灰），各注册表置灰
        if (p.ui.views?.length) {
          const rec = { component: [] as string[], wujie: [] as string[] }
          for (const v of p.ui.views) {
            if (!isValidUiView(p, v)) continue
            const fullId = `${p.id}/${v.id}`
            if (v.component) {
              rec.component.push(fullId)
            } else {
              rec.wujie.push(fullId)
            }
          }
          uiViewsByPlugin.set(p.id, rec)
          addDisabled(knownViewIds(p.id))
        }
        setContributionDisabled(p.id, true)
        setIconBarDisabled(p.id, true)
      }
    }
  }

  return {
    plugins,
    pluginSlots,
    pluginViewsDisabled,
    registerPlugin,
    unregisterPlugin,
    loadPlugin,
    activatePlugin,
    getPluginsForBar,
    getAllPlugins,
    getPluginById,
    initPlugins,
    registerBackendPluginContributions,
  }
}

/** 测试辅助：重置全部模块级状态（不解除 stateChanged 订阅） */
export function _resetForTest() {
  plugins.clear()
  pluginSlots.value = new Map()
  pluginViewsDisabled.value = new Set()
  uiViewsByPlugin.clear()
  uiSettingsByPlugin.clear()
}

// DEV 调试钩子（同 phase7 __mockConfigStore 先例）：
// Vite dev 下 e2e 的 page.evaluate 动态 import 可能命中与 app 不同源的模块实例
// （HMR t-query 使模块图分裂），挂 window 供 e2e 读取与 app 同源的注册表真实状态。
if (import.meta.env.DEV) {
  ;(window as any).__melonPluginManager = { usePluginManager, _resetForTest }
}
