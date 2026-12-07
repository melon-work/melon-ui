// SettingsView 表单 config/changed 自动刷新单测
// 回归背景：外部（视图菜单/命令面板/其它客户端）修改 layout 域后面板即时生效，
// 但设置页表单是打开时的快照且不刷新——表单继续显示旧值，用户按旧值"再设置一遍"
// 甚至点"应用"把过期值整体覆盖写回，形成"无论怎么设置都不生效"的观感。
// 修复：订阅 config/changed，当前域 section 命中且表单干净（无未保存编辑）时重载；
// 用户有编辑时不覆盖（防静默丢输入）。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'

/** rpcClient.onNotification 捕获的 handler 注册表（按 method 分发） */
const notifHandlers = new Map<string, (params: any) => void>()

vi.mock('@/api/client', () => ({
  rpcClient: {
    onNotification: vi.fn((method: string, handler: (p: any) => void) => {
      notifHandlers.set(method, handler)
      return () => notifHandlers.delete(method)
    }),
  },
}))

/** 模拟后端 section 存储：domain id -> 值（settingsApi.get 读，setDomain 写） */
const backendSections: Record<string, Record<string, unknown>> = {
  layout: { panelLeftDisplayMode: 'embedded', panelRightDisplayMode: 'embedded', panelBottomDisplayMode: 'embedded' },
}

vi.mock('@/api/config', () => ({
  settingsApi: {
    get: vi.fn(async (domain: string) => ({ ...(backendSections[domain] ?? {}) })),
  },
}))

vi.mock('@/composables/useSettings', () => ({
  // registerPrefixRoute：useLanguageRegistry 模块加载期调用（SettingsView 经
  // LanguageDomainActions → useLanguageSettingsDomains 传递引入）
  registerPrefixRoute: vi.fn(),
  useSettings: () => ({
    currentRootPath: { value: null },
    // registerApply：useLanguageSettingsDomains import 期 watch immediate 注册语言域时调用
    registerApply: vi.fn(),
    setDomain: vi.fn(async (domain: string, value: Record<string, unknown>) => {
      backendSections[domain] = { ...value }
    }),
    resetDomain: vi.fn(async () => {}),
  }),
}))

vi.mock('@/composables/useSettingsSearch', () => ({
  useSettingsSearch: () => ({ value: null }),
}))

// SettingsView page 型域渲染批新增依赖:mock 掉重依赖(monaco / 插件注册表链)。
// 本 spec 只测声明式域表单刷新,不涉 page 域,假状态静态即可(无需响应式)。
vi.mock('@/composables/useModelManager', () => ({
  modelManager: {
    activeViewId: { value: null },
    tabDataMap: { value: new Map() },
  },
}))

vi.mock('@/composables/usePluginManager', () => ({
  usePluginManager: () => ({
    getPluginById: () => undefined,
    pluginViewsDisabled: { value: new Set() },
  }),
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: vi.fn(),
}))

vi.mock('@/components/settings/SettingsTree.vue', () => ({ default: { name: 'SettingsTree', props: ['selected'], emits: ['select'], template: '<div class="tree-stub" />' } }))
vi.mock('@/components/settings/SettingField.vue', () => ({ default: { name: 'SettingField', props: ['fieldKey', 'schema', 'modelValue', 'inherited'], emits: ['update:modelValue'], template: '<div class="field-stub" />' } }))
vi.mock('@/components/settings/KeybindingsPanel.vue', () => ({ default: { name: 'KeybindingsPanel', template: '<div />' } }))

// 域注册表：真实 builtin-settings 加载（layout 域 schema 来自 src/config/settings/layout.json）
import '@/composables/builtin-settings'
import { settingsRegistry } from '@/composables/settings-registry'
import SettingsView from '../SettingsView.vue'

/** 触发一次 config/changed 广播（模拟 #core-config） */
function emitConfigChanged(section: string) {
  notifHandlers.get('config/changed')?.({ section, scope: 'shared' })
}

/** 等微任务排空（loadCurrentDomain 的 await settingsApi.get 链） */
const flush = () => new Promise((r) => setTimeout(r, 0))

/** 挂载并选中 layout 域 */
async function mountOnLayout() {
  localStorage.setItem('melon:settings:lastDomain', 'layout')
  const wrapper = mount(SettingsView)
  await flush()
  expect(wrapper.text()).not.toContain('请在左侧选择配置域') // layout 域表单已渲染
  return wrapper
}

/** 挂载并选中任意已注册域（语言域回归用例使用） */
async function mountOnDomain(domain: string) {
  localStorage.setItem('melon:settings:lastDomain', domain)
  const wrapper = mount(SettingsView)
  await flush()
  return wrapper
}

describe('SettingsView：config/changed 表单刷新（防过期快照）', () => {
  beforeEach(() => {
    notifHandlers.clear()
    backendSections.layout = { panelLeftDisplayMode: 'embedded', panelRightDisplayMode: 'embedded', panelBottomDisplayMode: 'embedded' }
    localStorage.clear()
    expect(settingsRegistry.getById('layout')).toBeDefined()
  })

  it('当前域 section 变化 + 表单干净：表单值刷新为后端新值', async () => {
    const wrapper = await mountOnLayout()
    const form = wrapper.vm as unknown as { editing: Record<string, unknown> }
    expect(form.editing.panelBottomDisplayMode).toBe('embedded')

    // 外部（视图菜单 toggle）把 bottom 切成 floating 落盘，广播到达
    backendSections.layout.panelBottomDisplayMode = 'floating'
    emitConfigChanged('layout')
    await flush()

    expect(form.editing.panelBottomDisplayMode).toBe('floating')
  })

  it('表单有未保存编辑：外部同域变更不覆盖用户输入', async () => {
    const wrapper = await mountOnLayout()
    const form = wrapper.vm as unknown as {
      editing: Record<string, unknown>
      onFieldChange: (key: string, value: unknown) => void
    }
    // 用户在表单里改了字段（未点应用）
    form.onFieldChange('panelBottomDisplayMode', 'floating')
    expect(form.editing.panelBottomDisplayMode).toBe('floating')

    // 外部把 left 切成 floating 并广播——表单保留用户编辑,不整表重载
    backendSections.layout.panelLeftDisplayMode = 'floating'
    emitConfigChanged('layout')
    await flush()

    expect(form.editing.panelBottomDisplayMode).toBe('floating') // 用户编辑保留
    expect(form.editing.panelLeftDisplayMode).toBe('embedded') // 未重载（重载会变 floating）
  })

  it('非当前域 section 变化：不触发重载', async () => {
    const wrapper = await mountOnLayout()
    const form = wrapper.vm as unknown as { editing: Record<string, unknown> }

    backendSections.layout.panelBottomDisplayMode = 'floating'
    emitConfigChanged('editor') // 其它域的广播
    await flush()

    expect(form.editing.panelBottomDisplayMode).toBe('embedded') // 未受影响
  })

  it('卸载后退订：config/changed 不再触发（无泄漏回调）', async () => {
    const wrapper = await mountOnLayout()
    wrapper.unmount()
    expect(notifHandlers.has('config/changed')).toBe(false)
  })

  it('语言域选中：动作条与 schema 字段同时渲染（v-else 配对回归——表单空白缺陷）', async () => {
    // 回归背景：LanguageDomainActions 一度插在 KeybindingsPanel 的 v-if 与通用字段
    // v-else 之间，v-else 改与动作条 v-if 配对——语言域选中时字段列表被跳过，
    // 表单只剩两个按钮（树里有语言、右侧无任何设置项）。
    // 本模块图内 useLanguageSettingsDomains 经 SettingsView 传递加载，watch immediate
    // 已注册内置 languages/rust 域（DEFAULT_LANGUAGES 同步兜底，无 RPC 依赖）。
    expect(settingsRegistry.getById('languages/rust')).toBeDefined()
    const wrapper = await mountOnDomain('languages/rust')
    expect(wrapper.text()).not.toContain('请在左侧选择配置域')
    // 动作条（新增语言/删除）在字段上方渲染
    expect(wrapper.find('.lang-actions').exists()).toBe(true)
    expect(wrapper.text()).toContain('新增语言')
    // schema 字段仍渲染（SettingField 为 stub，按顶层三字段计数断言）
    expect(wrapper.findAll('.field-stub').length).toBeGreaterThanOrEqual(3)
  })
})
