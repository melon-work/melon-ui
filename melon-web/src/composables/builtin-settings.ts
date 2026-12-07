/**
 * builtin-settings —— 内建设置域 JSON 声明统一加载
 *
 * 设计依据：未公开的设计文档 §4
 *
 * src/config/settings/*.json 一域一文件，结构与插件 ui.settings 贡献
 * （SettingsDomainDecl）同构加 scope——内建与插件声明格式完全统一
 * （views.json ↔ ui.views、commands.json ↔ ui.commands 的既定模式补齐）。
 *
 * JSON 只承载 schema 声明；apply 行为留在各域 TS 模块（registerApply + load/save
 * 便利函数），由域 id 关联。本模块被 import 即完成全部注册（须早于
 * ensureAllConfigsLoaded，App.vue 顶层 import）。
 */

import { settingsRegistry } from './settings-registry'
import type { SettingsRegistration } from './settings-types'

const modules = import.meta.glob('../config/settings/*.json', { eager: true }) as Record<
  string,
  { default: unknown }
>

for (const [path, mod] of Object.entries(modules)) {
  const decl = mod.default as SettingsRegistration
  if (!decl?.id || !decl?.label || !decl?.schema) {
    console.warn(`[builtin-settings] 内建设置域声明非法（缺 id/label/schema），已跳过: ${path}`)
    continue
  }
  settingsRegistry.register(decl)
}
