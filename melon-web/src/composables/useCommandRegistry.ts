// CommandRegistry —— 命令注册中心（配置驱动）
//
// 设计依据：未公开的设计文档 §4「命令系统：CommandRegistry + IntentRouter」
//
// 命令注册采用「JSON 配置 + 代码处理器分离」模式：
//  - commands.json 是命令唯一注册中心，定义命令元数据（id/label/handlerType/shortcut）
//  - 仅 action 类型命令需在代码中注册处理器（registerHandler）
//  - intent 类型命令委托 IntentRouter.resolve 解析路由（查 intent-routing.json）
//  - toggle 类型命令声明式翻转配置域 boolean 字段（零代码 handler）：
//    loadDomain 读合并值 → 翻转 → setDomain 写回（内含 schema 校验 + triggerApply
//    + config/changed 广播 → 配置上下文镜像刷新 → when/checked 消费方实时生效）
//
// 执行链路：emitCmdAction({cmd}) → commandRegistry.execute(cmd, params)
//   → 查 commands.json → handlerType=intent → IntentRouter.resolve → emitViewAction
//                       → handlerType=action → handlers.get(cmd)() 执行
//                       → handlerType=toggle → 声明字段翻转（无副作用偏好专用）
//   → 未找到命令 → 开发模式 console.warn，静默忽略

import commandsConfig from '@/config/commands.json'
import { emitViewAction } from '@/composables/useEventBus'
import { resolveIntent } from '@/composables/useIntentRouting'
import { getMergedKeybindings } from '@/composables/useKeybindings'
import { useSettings } from '@/composables/useSettings'
import { settingsRegistry } from '@/composables/settings-registry'
import { eventMatchesShortcut } from '@/utils/shortcut'

export type CommandHandlerType = 'action' | 'intent' | 'toggle'

export interface CommandDefinition {
  id: string
  label: string
  category?: string
  description?: string // phase6 新增：一句话简述命令用途（≤30字，供命令面板展示）
  handlerType: CommandHandlerType
  shortcut?: string
  icon?: string
  source?: string
  /** 勾选态 when 表达式（声明即 opt-in）：toggle 型命令在命令面板渲染 ✓。
   *  求值输入 = combinedSnapshot（瞬态上下文键 ∪ 配置上下文） */
  checked?: string
  /** handlerType=toggle 时的翻转目标（无副作用偏好翻转专用，与 action 的分界）：
   *  domain 须在 settingsRegistry 注册、field 须为该域 schema 内 boolean 字段
   *  （运行时防御：未知域/非布尔当前值均 console.error 后放弃，不落盘）。 */
  toggle?: { domain: string; field: string }
}

type ActionHandler = (params?: Record<string, any>) => void | Promise<void>

const commands: Map<string, CommandDefinition> = new Map()
const handlers: Map<string, ActionHandler> = new Map()

// 初始化：从 commands.json 加载全部命令定义
for (const raw of commandsConfig as unknown[]) {
  const cmd = raw as CommandDefinition
  if (cmd && cmd.id && cmd.handlerType) {
    commands.set(cmd.id, cmd)
  }
}

/**
 * 注册 action 类型命令的处理器（通常在 App.vue setup 中注册，闭包捕获 modelManager 等）
 * @returns 取消注册函数
 */
export function registerHandler(cmdId: string, handler: ActionHandler): () => void {
  handlers.set(cmdId, handler)
  return () => {
    // 仅当仍是同一个 handler 时移除，避免覆盖后被误删
    if (handlers.get(cmdId) === handler) {
      handlers.delete(cmdId)
    }
  }
}

/**
 * 动态注册命令定义（插件贡献点 v2：ContributionApplier 经 ui.commands 调用）。
 * - def.source 填 pluginId；id 须带插件命名空间（${pluginId}/${localId}），不会撞内建
 * - 重复 id 后注册覆盖；注册后即进入 matchShortcut / listCommands / 命令面板
 */
export function registerCommand(def: CommandDefinition, handler?: ActionHandler): void {
  commands.set(def.id, def)
  if (handler) {
    handlers.set(def.id, handler)
  }
}

/** 注销动态命令（插件 Unloaded 时对称移除）：定义与 handler 一并删除 */
export function unregisterCommand(cmdId: string): void {
  commands.delete(cmdId)
  handlers.delete(cmdId)
}

/** 查询命令定义 */
export function getCommand(cmdId: string): CommandDefinition | undefined {
  return commands.get(cmdId)
}

/** 列出全部命令定义（供 HelpShortcutsDialog 等展示） */
export function listCommands(): CommandDefinition[] {
  return Array.from(commands.values())
}

/**
 * 执行命令（配置驱动分发）。
 * - intent：委托 IntentRouter 解析 {viewId, params} → emitViewAction
 * - action：查已注册 handler 执行
 * - 未注册/无 handler：开发模式 console.warn，静默忽略
 */
export async function executeCommand(cmdId: string, params?: Record<string, any>): Promise<void> {
  const cmd = commands.get(cmdId)

  // intent 命令：必须先在 commands.json 声明 handlerType=intent，再走 IntentRouter 路由
  if (cmd?.handlerType === 'intent') {
    const route = resolveIntent(cmdId, params || {})
    if (route) {
      emitViewAction({
        viewId: route.viewId,
        action: 'open',
        params: route.params,
      })
    } else if (import.meta.env.DEV) {
      console.warn(`[CommandRegistry] intent "${cmdId}" has no route`)
    }
    return
  }

  // toggle 命令：声明式翻转配置域 boolean 字段（与 intent 同为框架统一执行，
  // 不查 handlers——声明即执行，无需任何 registerHandler）
  if (cmd?.handlerType === 'toggle') {
    const { domain, field } = cmd.toggle || {}
    const reg = domain ? settingsRegistry.getById(domain) : undefined
    if (!reg || !domain || !field) {
      console.error(`[CommandRegistry] toggle "${cmdId}" 缺 toggle 声明或域 "${domain}" 未注册`)
      return
    }
    try {
      const settings = useSettings()
      const merged = await settings.loadDomain(domain)
      const cur = merged[field]
      if (typeof cur !== 'boolean') {
        console.error(`[CommandRegistry] toggle "${cmdId}" 字段 "${domain}.${field}" 非布尔当前值（${typeof cur}），放弃翻转`)
        return
      }
      await settings.setDomain(domain, { ...merged, [field]: !cur }, reg.scope ?? 'workspace')
    } catch (e) {
      console.error(`[CommandRegistry] toggle "${cmdId}" failed:`, e)
    }
    return
  }

  // action 命令：以 handler 注册为准（兼容未在 commands.json 声明的动态命令）
  const handler = handlers.get(cmdId)
  if (!handler) {
    if (import.meta.env.DEV) {
      console.warn(`[CommandRegistry] action "${cmdId}" has no handler registered`)
    }
    return
  }

  try {
    await handler(params)
  } catch (e) {
    console.error(`[CommandRegistry] handler "${cmdId}" error:`, e)
  }
}

// ── 快捷键匹配 ──
//
// 设计依据：未公开的设计文档 §3.3
// 改造为：先查 useKeybindings 合并表（commands.json 默认 + 用户覆盖），再 fallback cmd.shortcut。
// 匹配语义统一走 utils/shortcut.ts 的 eventMatchesShortcut（与视图上下文快捷键一致）。

/**
 * 根据 KeyboardEvent 匹配命令定义。
 * 用于全局 keydown 监听器：查询 useKeybindings 合并表（commands.json 默认 + 用户覆盖），
 * 未在合并表中的命令 fallback 到 commands.json 的 shortcut 字段。
 * 设计依据：未公开的设计文档 §3.3 "keybindings 配置化"。
 */
export function matchShortcut(event: KeyboardEvent): CommandDefinition | null {
  const merged = getMergedKeybindings()
  for (const cmd of commands.values()) {
    const shortcut = merged[cmd.id] || cmd.shortcut
    if (!shortcut) continue
    if (eventMatchesShortcut(event, shortcut)) {
      return cmd
    }
  }
  return null
}

// 组合式入口（与 useEventBus 等 composables 命名风格一致）
export function useCommandRegistry() {
  return {
    registerHandler,
    registerCommand,
    unregisterCommand,
    execute: executeCommand,
    getCommand,
    listCommands,
    matchShortcut,
  }
}
