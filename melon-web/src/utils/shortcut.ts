// 快捷键解析与匹配公共工具
//
// 设计依据：未公开的设计文档 §2.3
//
// 从 useCommandRegistry.ts 的 parseShortcut 逻辑提取为公共工具，
// 供 useCommandRegistry（全局快捷键）、useViewContextRegistry（视图上下文快捷键）、
// CommandPalette（命令面板触发视图上下文绑定）共用，保证匹配语义一致。

export interface ParsedShortcut {
  ctrl: boolean
  shift: boolean
  alt: boolean
  meta: boolean
  key: string // 小写
}

/**
 * 解析快捷键字符串为结构化按键描述。
 *
 * 格式：`Ctrl+Shift+Alt+Key`，如 "Ctrl+Shift+P"、"Ctrl+C"、"Alt+Enter"、"F12"。
 * 容错：忽略空格；token 大小写不敏感；ctrl/shift/alt/meta 顺序任意；
 * 最后一个非修饰键 token 视为主键。
 *
 * 返回 null 表示无法解析（空串或无主键）。
 */
export function parseShortcut(shortcut: string): ParsedShortcut | null {
  if (!shortcut) return null
  const parts = shortcut.split('+').map((p) => p.trim()).filter(Boolean)
  if (parts.length === 0) return null
  const result: ParsedShortcut = { ctrl: false, shift: false, alt: false, meta: false, key: '' }
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i].toLowerCase()
    if (p === 'ctrl' || p === 'control') result.ctrl = true
    else if (p === 'shift') result.shift = true
    else if (p === 'alt') result.alt = true
    else if (p === 'meta' || p === 'cmd' || p === 'win') result.meta = true
    else result.key = p // 第一个非修饰 token 即主键（兼容多 token 但通常只有一个主键）
  }
  if (!result.key) return null
  return result
}

/**
 * 判断 KeyboardEvent 是否匹配快捷键字符串。
 *
 * 修饰键精确匹配（按下状态全等）；主键大小写不敏感。
 */
export function eventMatchesShortcut(event: KeyboardEvent, shortcut: string): boolean {
  const parsed = parseShortcut(shortcut)
  if (!parsed) return false
  return (
    event.ctrlKey === parsed.ctrl &&
    event.shiftKey === parsed.shift &&
    event.altKey === parsed.alt &&
    event.metaKey === parsed.meta &&
    event.key.toLowerCase() === parsed.key
  )
}
