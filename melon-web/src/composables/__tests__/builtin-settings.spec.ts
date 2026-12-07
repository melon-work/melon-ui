// builtin-settings loader 单测：src/config/settings/*.json 声明统一注册进 settingsRegistry
// （内建域与插件 ui.settings 声明格式统一；一期 layout/appearance，二期补 editor/terminal/watch；
//  lsp 占位域已退役——语言设置域改由 useLanguageSettingsDomains 按语言注册表动态注册）
import { describe, it, expect } from 'vitest'
import '../builtin-settings'
import { settingsRegistry } from '../settings-registry'

// 注册发生在模块 import 期（与生产同路径），本文件模块图内持久；
// vitest 文件级隔离保证不污染其他 spec 的 settingsRegistry

describe('builtin-settings（内建设置域 JSON 声明加载）', () => {
  it('layout 域：scope=global，3 个面板显示模式枚举字段，缺省 embedded', () => {
    const reg = settingsRegistry.getById('layout')
    expect(reg).toBeDefined()
    expect(reg!.label).toBe('布局')
    expect(reg!.scope).toBe('global')
    for (const f of ['panelLeftDisplayMode', 'panelRightDisplayMode', 'panelBottomDisplayMode']) {
      const field = reg!.schema[f] as { type: string; default: string; enum: string[] }
      expect(field.type).toBe('enum')
      expect(field.default).toBe('embedded')
      expect(field.enum).toEqual(['embedded', 'floating'])
    }
  })

  it('appearance 域：schema 与迁移前 TS 声明一致（theme 枚举 + fontSize 限界）', () => {
    const reg = settingsRegistry.getById('appearance')
    expect(reg).toBeDefined()
    expect(reg!.label).toBe('外观')
    expect(reg!.scope).toBe('global')
    expect((reg!.schema.theme as any).default).toBe('dark')
    expect((reg!.schema.theme as any).enum).toEqual(['dark', 'light', 'high-contrast'])
    expect((reg!.schema.fontSize as any).min).toBe(10)
    expect((reg!.schema.fontSize as any).max).toBe(24)
    expect((reg!.schema.fontFamily as any).default).toBe('Consolas, "Courier New", monospace')
  })

  it('editor 域（二期迁移）：scope=workspace，嵌套 object 字段与枚举字段迁移无损', () => {
    const reg = settingsRegistry.getById('editor')
    expect(reg).toBeDefined()
    expect(reg!.label).toBe('编辑器')
    expect(reg!.scope).toBe('workspace') // 允许 per-workspace
    const minimap = reg!.schema.minimap as any
    expect(minimap.type).toBe('object')
    expect(minimap.default).toEqual({ enabled: true })
    expect(minimap.properties.enabled.default).toBe(true)
    expect((reg!.schema.fontSize as any).default).toBe(14)
    expect((reg!.schema.lineNumbers as any).enum).toEqual(['off', 'on', 'relative', 'interval'])
    expect((reg!.schema.renderWhitespace as any).default).toBe('selection')
    expect((reg!.schema.scrollBeyondLastLine as any).default).toBe(true)
  })

  it('terminal 域（二期迁移）：字段面与限界一致', () => {
    const reg = settingsRegistry.getById('terminal')
    expect(reg).toBeDefined()
    expect(reg!.scope).toBe('global')
    expect((reg!.schema.fontSize as any).default).toBe(14)
    expect((reg!.schema.scrollback as any).step).toBe(100)
    expect((reg!.schema.cursorBlink as any).default).toBe(true)
    expect((reg!.schema.defaultShell as any).default).toBe('')
  })

  it('lsp 占位域已退役：不再有静态 lsp 域（语言域由 useLanguageSettingsDomains 动态注册）', () => {
    expect(settingsRegistry.getById('lsp')).toBeUndefined()
    expect(settingsRegistry.getById('languages/rust')).toBeUndefined() // 动态域不在本模块图内注册
  })

  it('core.watch 域（二期迁移）：id 含点号的 section 名 + order + array 字段', () => {
    const reg = settingsRegistry.getById('core.watch')
    expect(reg).toBeDefined()
    expect(reg!.label).toBe('文件监听')
    expect(reg!.category).toBe('files')
    expect(reg!.order).toBe(100)
    expect((reg!.schema.useGitignore as any).default).toBe(false)
    expect((reg!.schema.builtin as any).default).toEqual(['.git/', '.melon/', 'node_modules/'])
    expect((reg!.schema.add as any).type).toBe('array')
  })
})
