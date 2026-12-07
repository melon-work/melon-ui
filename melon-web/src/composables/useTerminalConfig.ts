/**
 * useTerminalConfig composable —— 终端配置域
 *
 * 设计依据：未公开的设计文档 §6.5
 *
 * 职责：
 * 1. apply handler：xterm.js options 热更新（MVP 仅 log 提示重启终端生效，热更新留后续）
 * 2. 响应式状态 terminalConfig：由 loadTerminalConfig 写入，UI v-model 绑定源
 *
 * 域声明（schema）在 src/config/settings/terminal.json，由 builtin-settings loader
 * 统一注册（scope=global）；本模块只保留行为（apply + load/save）。
 */

import { ref, type Ref } from 'vue'
import { useSettings } from './useSettings'

// ── 模块级响应式状态 ──

/** 终端配置响应式状态（由 loadTerminalConfig / applyTerminalConfig 写入，UI v-model 绑定源） */
const terminalConfig: Ref<Record<string, unknown>> = ref<Record<string, unknown>>({})

// ── apply handler ──

/**
 * 应用终端配置。
 *
 * - fontSize / scrollback / cursorBlink -> xterm.js options 热更新
 * - defaultShell -> 新终端会话生效（已开会话不变）
 *
 * 注意：apply 需要访问现有终端实例。终端实例在 useTerminal.ts / TerminalView.vue 中，
 * MVP 阶段仅同步响应式状态 + log 提示"重启终端生效"，xterm.js options 热更新留后续。
 *
 * 同步更新 terminalConfig 响应式状态，保证 saveTerminalConfig 后 UI 绑定值与后端一致。
 *
 * @param merged 合并后的完整终端配置（含 defaultShell/fontSize/scrollback/cursorBlink）
 */
function applyTerminalConfig(merged: Record<string, unknown>): void {
  // 同步响应式状态（saveTerminalConfig 后立即刷新，避免 UI v-model 残留旧值）
  terminalConfig.value = merged

  // MVP：仅 log 提示
  // 后续：遍历已创建的 xterm.js Terminal 实例，调 term.options.updateOptions({
  //   fontSize: merged.fontSize, scrollback: merged.scrollback, cursorBlink: merged.cursorBlink,
  // })
  const fontSize = merged.fontSize
  const scrollback = merged.scrollback
  const cursorBlink = merged.cursorBlink
  const defaultShell = merged.defaultShell
  console.info(
    `[terminal-config] apply: fontSize=${fontSize}, scrollback=${scrollback}, cursorBlink=${cursorBlink}, defaultShell=${defaultShell ?? '(系统默认)'}（xterm 热更新 MVP 待实现，重启终端生效）`,
  )
}

// 模块初始化：注册 apply handler
useSettings().registerApply('terminal', applyTerminalConfig)

// ── 对外 API ──

/**
 * 从 useSettings 加载 terminal 域合并后的值，写入 terminalConfig 响应式状态。
 *
 * 三层合并由 useSettings.loadDomain 完成；terminal 域 scope=global，实际只有两层（DEFAULT < 全局）。
 */
async function loadTerminalConfig(): Promise<void> {
  const merged = await useSettings().loadDomain('terminal')
  terminalConfig.value = merged
}

/**
 * 保存终端配置到全局 scope（terminal 域 scope=global，固定写 shared）。
 *
 * setDomain 内部会触发 loadDomain + triggerApply，applyTerminalConfig 会同步刷新
 * terminalConfig，故调用方无需在 save 后再调 loadTerminalConfig。
 *
 * @param patch 待合并到 terminalConfig 的字段补丁
 */
async function saveTerminalConfig(patch: Record<string, unknown>): Promise<void> {
  await useSettings().setDomain(
    'terminal',
    { ...terminalConfig.value, ...patch },
    'global',
  )
}

/**
 * useTerminalConfig composable 入口。
 *
 * 返回 { terminalConfig, loadTerminalConfig, saveTerminalConfig }：
 * - terminalConfig：响应式状态，UI v-model 绑定源
 * - loadTerminalConfig：从 useSettings 加载合并值写入 terminalConfig
 * - saveTerminalConfig：保存补丁到全局 scope 并触发 apply
 */
export function useTerminalConfig() {
  return { terminalConfig, loadTerminalConfig, saveTerminalConfig }
}
