// useIntentRouting 插件贡献合并单测（插件贡献点 未公开的设计文档 §2.5）
// 覆盖：贡献路由生效（endsWith 匹配）/ "*.x" 归一化 / 内建优先冲突跳过 /
// 插件间先注册者优先 / Unloaded 移除回退 fallback / 运行时 resolver 仍最高优先

import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  resolveIntent,
  resolveViewId,
  registerIntentResolver,
  addIntentRouteContribution,
  removeIntentRouteContribution,
  _resetIntentRoutingForTest,
} from '../useIntentRouting'

describe('useIntentRouting 插件贡献', () => {
  beforeEach(() => {
    _resetIntentRoutingForTest()
  })

  it('内建 office 路由:pdf/word/excel/ppt 四类七扩展名 → office-preview', () => {
    expect(resolveViewId('docs/report.pdf')).toBe('office-preview')
    expect(resolveViewId('合同.DOCX')).toBe('office-preview') // 大小写不敏感
    expect(resolveViewId('data.xlsx')).toBe('office-preview')
    expect(resolveViewId('legacy.xls')).toBe('office-preview')
    expect(resolveViewId('slides.pptx')).toBe('office-preview')
    expect(resolveViewId('old/deck.ppt')).toBe('office-preview')
    // 未路由的扩展名仍回落编辑器
    expect(resolveViewId('main.rs')).toBe('editor')
  })

  it('插件 pattern 未命中内建时生效：.ipynb → 插件视图', () => {
    addIntentRouteContribution('#p-notebook', [
      { intent: 'open-file', routes: { '.ipynb': '#p-notebook/view' } },
    ])

    expect(resolveIntent('open-file', { filePath: 'a/b/c.ipynb' })!.viewId).toBe('#p-notebook/view')
    expect(resolveViewId('notes.ipynb')).toBe('#p-notebook/view')
  })

  it('大小写不敏感匹配（c.IPNB → .ipnb 命中）', () => {
    addIntentRouteContribution('#p1', [{ intent: 'open-file', routes: { '.ipnb': '#p1/nb' } }])
    expect(resolveViewId('doc.IPNB')).toBe('#p1/nb')
  })

  it('"*.x" 归一化为 ".x"（设计文档示例写法可用）', () => {
    addIntentRouteContribution('#p1', [{ intent: 'open-file', routes: { '*.ipynb': '#p1/nb' } }])
    expect(resolveViewId('doc.ipynb')).toBe('#p1/nb')
  })

  it('内建优先：pattern 与内建 routes 冲突 → warn 跳过，内建路由不受影响', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    addIntentRouteContribution('#p1', [{ intent: 'open-file', routes: { '.md': '#p1/hijack' } }])

    expect(resolveViewId('readme.md')).toBe('markdown-preview')
    expect(warnSpy).toHaveBeenCalled()
    warnSpy.mockRestore()
  })

  it('插件间冲突：先注册者优先，后来者 warn 跳过', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    addIntentRouteContribution('#p-first', [{ intent: 'open-file', routes: { '.log': '#p-first/log' } }])
    addIntentRouteContribution('#p-late', [{ intent: 'open-file', routes: { '.log': '#p-late/log' } }])

    expect(resolveViewId('app.log')).toBe('#p-first/log')
    expect(warnSpy).toHaveBeenCalled()
    warnSpy.mockRestore()
  })

  it('未知意图 → warn 跳过（不产生贡献）', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    addIntentRouteContribution('#p1', [{ intent: 'save-file', routes: { '.x': '#p1/v' } }])

    expect(warnSpy).toHaveBeenCalled()
    warnSpy.mockRestore()
  })

  it('removeIntentRouteContribution：路由移除，打开该类型文件回退 fallback（editor）', () => {
    addIntentRouteContribution('#p1', [{ intent: 'open-file', routes: { '.ipynb': '#p1/nb' } }])
    expect(resolveViewId('a.ipynb')).toBe('#p1/nb')

    removeIntentRouteContribution('#p1')
    expect(resolveViewId('a.ipynb')).toBe('editor')
  })

  it('运行时 resolver 仍为最高优先级（覆盖 JSON 配置与插件贡献）', () => {
    addIntentRouteContribution('#p1', [{ intent: 'open-file', routes: { '.ipynb': '#p1/nb' } }])
    const dispose = registerIntentResolver('open-file', () => ({ viewId: 'custom-view' }))

    expect(resolveViewId('a.ipynb')).toBe('custom-view')
    expect(resolveViewId('a.png')).toBe('custom-view')
    dispose()
    expect(resolveViewId('a.ipynb')).toBe('#p1/nb')
  })

  it('重复 add 同一插件为替换语义（Running 重放幂等，不产生插件间自我冲突）', () => {
    addIntentRouteContribution('#p1', [{ intent: 'open-file', routes: { '.log': '#p1/a' } }])
    addIntentRouteContribution('#p1', [{ intent: 'open-file', routes: { '.log': '#p1/b' } }])

    expect(resolveViewId('x.log')).toBe('#p1/b')
  })
})
