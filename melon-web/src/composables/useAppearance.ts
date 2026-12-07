/**
 * useAppearance composable —— 外观配置域（主题 / 字体族 / 字号 / 图标主题）
 *
 * 设计依据：未公开的设计文档 §6.1
 *
 * 职责：
 * 1. apply handler：配置变更后应用到 document root（theme class + font CSS 变量）
 * 2. 响应式状态 appearanceConfig：由 loadAppearance 写入，UI v-model 绑定源
 *
 * 域声明（schema）在 src/config/settings/appearance.json，由 builtin-settings
 * loader 统一注册（scope=global，主题全局一致不支持工作区覆盖）；
 * 本模块只保留行为（apply + load/save）。
 */

import { ref, type Ref } from 'vue'
import { useSettings } from './useSettings'

// ── 模块级响应式状态 ──

/** 外观配置响应式状态（由 loadAppearance / applyAppearance 写入，UI v-model 绑定源） */
const appearanceConfig: Ref<Record<string, unknown>> = ref<Record<string, unknown>>({})

// ── apply handler ──

/** theme 值 -> document root class 名映射 */
const THEME_CLASS_MAP: Record<string, string> = {
  dark: 'theme-dark',
  light: 'theme-light',
  'high-contrast': 'theme-high-contrast',
}

/**
 * 应用外观配置到 document root。
 *
 * - theme -> 切换 document root class（theme-dark / theme-light / theme-high-contrast）
 * - fontFamily -> CSS 自定义属性 --font-family
 * - fontSize -> CSS 自定义属性 --font-size-base
 * - iconTheme -> 图标集切换（MVP 仅 log，后续接图标系统）
 *
 * 同时更新 appearanceConfig 响应式状态，保证 saveAppearance 后 UI 绑定值与后端一致
 * （避免 appearanceConfig 残留旧值导致下次 save 反向覆盖）。
 *
 * 注册到 useSettings 的 apply 注册表，由 loadDomain/setDomain/ensureAllConfigsLoaded 触发。
 *
 * @param merged 合并后的完整外观配置（含 theme/fontFamily/fontSize/iconTheme）
 */
function applyAppearance(merged: Record<string, unknown>): void {
  // 同步响应式状态（saveAppearance 后立即刷新，避免 UI v-model 残留旧值）
  appearanceConfig.value = merged

  const root = document.documentElement

  // theme -> document root class
  const theme = (merged.theme as string) ?? 'dark'
  const themeClass = THEME_CLASS_MAP[theme] ?? THEME_CLASS_MAP.dark
  // 移除所有已知主题类，再添加当前主题类
  for (const cls of Object.values(THEME_CLASS_MAP)) {
    root.classList.remove(cls)
  }
  root.classList.add(themeClass)

  // fontFamily -> --font-family CSS 变量
  const fontFamily = (merged.fontFamily as string) ?? ''
  if (fontFamily) {
    root.style.setProperty('--font-family', fontFamily)
  }

  // fontSize -> --font-size-base CSS 变量
  const fontSize = (merged.fontSize as number) ?? 14
  root.style.setProperty('--font-size-base', `${fontSize}px`)

  // iconTheme -> 图标集切换（MVP 仅 log，后续接图标系统）
  const iconTheme = (merged.iconTheme as string) ?? 'default'
  if (iconTheme !== 'default') {
    console.info(`[appearance] iconTheme=${iconTheme}（图标集切换 MVP 待实现）`)
  }
}

// 模块初始化：注册 apply handler（与 useCommandRegistry 同范式，模块加载即注册）
useSettings().registerApply('appearance', applyAppearance)

// ── 对外 API ──

/**
 * 从 useSettings 加载 appearance 域合并后的值，写入 appearanceConfig 响应式状态。
 *
 * 三层合并由 useSettings.loadDomain 完成（DEFAULT < 全局 shared < 工作区 private）；
 * 因 appearance 域 scope=global，实际只有两层（DEFAULT < 全局）。
 */
async function loadAppearance(): Promise<void> {
  const merged = await useSettings().loadDomain('appearance')
  appearanceConfig.value = merged
}

/**
 * 保存外观配置到全局 scope（appearance 域 scope=global，固定写 shared）。
 *
 * setDomain 内部会触发 loadDomain + triggerApply，applyAppearance 会同步刷新
 * appearanceConfig，故调用方无需在 save 后再调 loadAppearance。
 *
 * @param patch 待合并到 appearanceConfig 的字段补丁
 */
async function saveAppearance(patch: Record<string, unknown>): Promise<void> {
  await useSettings().setDomain(
    'appearance',
    { ...appearanceConfig.value, ...patch },
    'global',
  )
}

/**
 * useAppearance composable 入口。
 *
 * 返回 { appearanceConfig, loadAppearance, saveAppearance }：
 * - appearanceConfig：响应式状态，UI v-model 绑定源
 * - loadAppearance：从 useSettings 加载合并值写入 appearanceConfig
 * - saveAppearance：保存补丁到全局 scope 并触发 apply
 */
export function useAppearance() {
  return { appearanceConfig, loadAppearance, saveAppearance }
}
