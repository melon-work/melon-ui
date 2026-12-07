import { describe, it, expect } from 'vitest'
import { normalizeViewDecl, registerView, unregisterView, viewRegistry } from '@/views/ViewRegistry'

// 漂移哨兵（与 melon-protocol entity.rs 的 ui_view_decl_full_fields_survive_roundtrip 配对）：
// views.json 静态加载与插件 ui.views 动态注册共用 normalizeViewDecl 这唯一解析点，
// ViewDefinition 展示字段面必须在此完整归一。ViewDefinition 新增字段时：
// 1) 类型层——normalizeViewDecl 返回 Omit<ViewDefinition,'id'|'component'>，漏字段编译不过；
// 2) 值层——本文件"键面哨兵"用例的期望键列表必须同步扩一行，形成人工确认点。

const fullDecl = {
  title: '哨兵视图',
  icon: '🧪',
  singleton: true,
  closable: false,
  defaultTarget: 'dialog',
  showHeader: false,
  headerActions: [{ id: 'refresh', icon: '↻', event: 'x/refresh' }],
  editable: true,
  dialog: { width: '480px', height: '60vh', closeOnOverlay: false },
  panelSize: { width: 360, height: 280 },
  contextMenu: 'custom',
  keepAlive: true,
}

describe('normalizeViewDecl（共享归一化：views.json 与插件贡献唯一解析点）', () => {
  it('全字段原样透传', () => {
    const n = normalizeViewDecl(fullDecl)
    expect(n.title).toBe('哨兵视图')
    expect(n.icon).toBe('🧪')
    expect(n.singleton).toBe(true)
    expect(n.closable).toBe(false)
    expect(n.defaultTarget).toBe('dialog')
    expect(n.showHeader).toBe(false)
    expect(n.headerActions).toEqual([{ id: 'refresh', icon: '↻', event: 'x/refresh' }])
    expect(n.editable).toBe(true)
    expect(n.dialog).toEqual({ width: '480px', height: '60vh', closeOnOverlay: false })
    expect(n.panelSize).toEqual({ width: 360, height: 280 })
    expect(n.contextMenu).toBe('custom')
    expect(n.keepAlive).toBe(true)
  })

  it('缺省值填充：singleton false / closable true / showHeader true / editable false / keepAlive false', () => {
    const n = normalizeViewDecl({ title: '裸声明' })
    expect(n.singleton).toBe(false)
    expect(n.closable).toBe(true)
    expect(n.showHeader).toBe(true)
    expect(n.editable).toBe(false)
    expect(n.keepAlive).toBe(false)
    expect(n.dialog).toBeUndefined()
    expect(n.panelSize).toBeUndefined()
    expect(n.contextMenu).toBeUndefined()
    expect(n.headerActions).toBeUndefined()
    expect(n.icon).toBeUndefined()
  })

  it('键面哨兵：归一化输出覆盖 ViewDefinition 除 id/component 外的全部键', () => {
    const n = normalizeViewDecl(fullDecl) as Record<string, unknown>
    expect(Object.keys(n).sort()).toEqual([
      'closable',
      'contextMenu',
      'defaultTarget',
      'dialog',
      'editable',
      'headerActions',
      'icon',
      'keepAlive',
      'panelSize',
      'showHeader',
      'singleton',
      'title',
    ])
  })

  it('registerView 动态注册走同一归一化（缺省值与 views.json 一致，不再自设）', () => {
    const ok = registerView('sentinel/dyn', { component: 'welcome/WelcomePage.vue', title: '动态视图' })
    expect(ok).toBe(true)
    const def = viewRegistry.get('sentinel/dyn')!
    expect(def.singleton).toBe(false)
    expect(def.showHeader).toBe(true)
    expect(def.closable).toBe(true)
    expect(def.editable).toBe(false)
    unregisterView('sentinel/dyn')
    expect(viewRegistry.has('sentinel/dyn')).toBe(false)
  })

  it('真实 views.json 加载：表单类弹窗 closeOnOverlay=false 已落注册表', () => {
    expect(viewRegistry.get('create-user-dialog')?.dialog?.closeOnOverlay).toBe(false)
    // 新建项目对话框声明了固定宽度（NewProjectDialog 重写后表单加宽，设计 §3.5）
    expect(viewRegistry.get('new-project')?.dialog).toEqual({ width: '560px', closeOnOverlay: false })
    // 未声明的浏览类弹窗保持缺省（undefined = 点击遮罩关闭，现状行为）
    expect(viewRegistry.get('about')?.dialog?.closeOnOverlay).toBeUndefined()
    // 终端声明了 keepAlive（底部面板 KeepAlive 缓存实例，切走不销毁会话）
    expect(viewRegistry.get('terminal')?.keepAlive).toBe(true)
    // 其余底部视图未声明，保持 v-if 卸载语义
    expect(viewRegistry.get('problems')?.keepAlive).toBe(false)
  })
})
