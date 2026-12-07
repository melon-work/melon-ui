// SettingsView page 型域渲染单测（未公开的设计文档 §3.3「渲染」批）
//
// 覆盖：右栏首序派发（component 形态挂载 + 错误边界包裹）、旁路清单（不触发
// config/get、隐藏应用按钮、禁用 User/Workspace）、来源标识（声明式与 page 型插件域）、
// 视图不可解析占位、lastDomain 补偿（后注册域被恢复选中）、域注销回退首域。
//
// 注意：jsdom 下对 v-show 元素断言 isVisible 恒 false（记忆坑），一律用 class/存在性断言。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'

// ── 可控假状态（vi.hoisted：vi.mock 工厂引用，测试内直接改值驱动响应）──
const h = vi.hoisted(() => ({
  /** rpcClient.onNotification 捕获的 handler 注册表（按 method 分发） */
  notifHandlers: new Map<string, (params: any) => void>(),
  /** 假激活视图（'settings' = 设置页当前激活，page 内容满足挂载条件） */
  activeViewId: { value: 'settings' as string | null },
  /** 假打开 tab 集合（含 settings 条目 = 设置标签页打开中） */
  tabDataMap: { value: new Map<string, { tabId: string; viewId: string }>() },
  /** 假置灰视图集合（元素为视图全名，对应 usePluginManager.pluginViewsDisabled） */
  disabledViews: { value: new Set<string>() },
  /** 假 wujie 插件清单（视图全名 -> LoadedPlugin 形状，对应 getPluginById） */
  pluginManifests: new Map<string, any>(),
}))

vi.mock('@/api/client', () => ({
  rpcClient: {
    onNotification: vi.fn((method: string, handler: (p: any) => void) => {
      h.notifHandlers.set(method, handler)
      return () => h.notifHandlers.delete(method)
    }),
  },
}))

vi.mock('@/api/config', () => ({
  settingsApi: {
    get: vi.fn(async () => ({})),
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
    setDomain: vi.fn(async () => {}),
    resetDomain: vi.fn(async () => {}),
  }),
}))

vi.mock('@/composables/useSettingsSearch', () => ({
  useSettingsSearch: () => ({ value: null }),
}))

// page 型域渲染批新增依赖：mock 掉重依赖（monaco / 插件注册表链），假状态可控
vi.mock('@/composables/useModelManager', () => ({
  modelManager: {
    activeViewId: h.activeViewId,
    tabDataMap: h.tabDataMap,
  },
}))

vi.mock('@/composables/usePluginManager', () => ({
  usePluginManager: () => ({
    getPluginById: (id: string) => h.pluginManifests.get(id),
    pluginViewsDisabled: h.disabledViews,
  }),
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: vi.fn(),
}))

vi.mock('@/components/settings/SettingsTree.vue', () => ({ default: { name: 'SettingsTree', props: ['selected', 'disabledIds'], emits: ['select'], template: '<div class="tree-stub" />' } }))
vi.mock('@/components/settings/SettingField.vue', () => ({ default: { name: 'SettingField', props: ['fieldKey', 'schema', 'modelValue', 'inherited'], emits: ['update:modelValue'], template: '<div class="field-stub" />' } }))
vi.mock('@/components/settings/KeybindingsPanel.vue', () => ({ default: { name: 'KeybindingsPanel', template: '<div />' } }))
vi.mock('@/views/plugin/WujiePluginView.vue', () => ({ default: { name: 'WujiePluginView', props: ['pluginId', 'url', 'alive', 'instanceName', 'surface', 'domainId'], template: '<div class="wujie-stub" />' } }))
vi.mock('@/components/ViewErrorBoundary.vue', () => ({ default: { name: 'ViewErrorBoundary', props: ['label'], template: '<div class="boundary-stub"><slot /></div>' } }))

// 真实 settingsRegistry + ViewRegistry（page 域注册与视图解析走真实链路；
// viewRegistry 为普通 Map，测试直接 set/delete 并递增 viewRegistryVersion）
import '@/composables/builtin-settings'
import { settingsRegistry } from '@/composables/settings-registry'
import { viewRegistry, viewRegistryVersion } from '@/views/ViewRegistry'
import { settingsApi } from '@/api/config'
import SettingsView from '../SettingsView.vue'

/** 等微任务排空（watch/加载链） */
const flush = () => new Promise((r) => setTimeout(r, 0))

const LAST_DOMAIN_KEY = 'melon:settings:lastDomain'

/** page 型插件域（view 引用 component 形态视图 test-plugin/page-view） */
const PAGE_DOMAIN = {
  id: '#test-plugin/page-1',
  label: '测试页面域',
  category: 'Test Plugin',
  schema: {},
  scope: 'global' as const,
  view: 'test-plugin/page-view',
  pluginId: '#test-plugin',
  pluginName: 'Test Plugin',
}

/** 声明式插件域（来源标识对照用例） */
const DECL_DOMAIN = {
  id: '#test-plugin/fields',
  label: '测试字段域',
  category: 'Test Plugin',
  schema: { opt: { type: 'boolean' as const, default: false } },
  scope: 'global' as const,
  pluginId: '#test-plugin',
  pluginName: 'Test Plugin',
}

/** page 域被引 component 视图（渲染 params 以便断言 surface/domainId 注入） */
const PageViewStub = {
  name: 'PageViewStub',
  props: ['params'],
  template: '<div class="page-view-stub">{{ params?.surface }}|{{ params?.domainId }}</div>',
}

/** 向真实 viewRegistry 注入被引视图（绕过 glob 路径解析，仅测试用） */
function seedPageView() {
  viewRegistry.set('test-plugin/page-view', {
    id: 'test-plugin/page-view',
    component: PageViewStub as any,
    title: '页面视图',
    singleton: false,
    closable: true,
  })
  viewRegistryVersion.value++
}

describe('SettingsView：page 型域渲染（未公开的设计文档 §3.3）', () => {
  beforeEach(() => {
    h.notifHandlers.clear()
    h.activeViewId.value = 'settings'
    h.tabDataMap.value = new Map([['settings', { tabId: 'settings', viewId: 'settings' }]])
    h.disabledViews.value = new Set()
    h.pluginManifests.clear()
    localStorage.clear()
    vi.mocked(settingsApi.get).mockClear()
    seedPageView()
  })

  afterEach(() => {
    // 真实注册表单例：清理本 describe 注册的插件域与注入视图
    settingsRegistry.unregister(PAGE_DOMAIN.id)
    settingsRegistry.unregister(DECL_DOMAIN.id)
    viewRegistry.delete('test-plugin/page-view')
    viewRegistryVersion.value++
  })

  it('page 域选中：右栏渲染 component 视图（params 注入 surface/domainId），「应用」隐藏、User/Workspace 禁用、scope 徽标隐藏', async () => {
    settingsRegistry.register(PAGE_DOMAIN)
    localStorage.setItem(LAST_DOMAIN_KEY, PAGE_DOMAIN.id)
    const wrapper = mount(SettingsView)
    await flush()

    // component 形态视图挂载（错误边界 stub 包裹在内外层均可，断言视图本身渲染）
    const stub = wrapper.find('.page-view-stub')
    expect(stub.exists()).toBe(true)
    expect(stub.text()).toBe('settings|#test-plugin/page-1')
    // 错误隔离：page 分支整体包 ViewErrorBoundary（:key 用域 id）
    expect(wrapper.find('.settings-view__page-content .boundary-stub').exists()).toBe(true)

    // 旁路清单：无「应用/恢复默认」按钮、scope 徽标隐藏
    expect(wrapper.text()).not.toContain('应用')
    expect(wrapper.find('.settings-view__actions').exists()).toBe(false)
    expect(wrapper.find('.settings-view__form-scope').exists()).toBe(false)

    // User/Workspace 禁用（非隐藏，防顶栏跳动）
    const tabs = wrapper.findAll('.settings-view__tab')
    expect(tabs.length).toBe(2)
    expect(tabs[0].attributes('disabled')).toBeDefined()
    expect(tabs[1].attributes('disabled')).toBeDefined()
  })

  it('来源标识：声明式与 page 型插件域标题行均显示「由〈插件名〉提供」，内建域不显示', async () => {
    // 声明式插件域
    settingsRegistry.register(DECL_DOMAIN)
    localStorage.setItem(LAST_DOMAIN_KEY, DECL_DOMAIN.id)
    const w1 = mount(SettingsView)
    await flush()
    expect(w1.find('.settings-view__form-source').text()).toBe('由 Test Plugin 提供')
    w1.unmount()

    // page 型插件域
    settingsRegistry.register(PAGE_DOMAIN)
    localStorage.setItem(LAST_DOMAIN_KEY, PAGE_DOMAIN.id)
    const w2 = mount(SettingsView)
    await flush()
    expect(w2.find('.settings-view__form-source').text()).toBe('由 Test Plugin 提供')
    w2.unmount()

    // 内建域不显示
    localStorage.setItem(LAST_DOMAIN_KEY, 'layout')
    const w3 = mount(SettingsView)
    await flush()
    expect(w3.find('.settings-view__form-source').exists()).toBe(false)
  })

  it('视图不可解析：右栏「视图不可用」占位并提示 view 全名', async () => {
    settingsRegistry.register({ ...PAGE_DOMAIN, view: 'no-such-view/x' })
    localStorage.setItem(LAST_DOMAIN_KEY, PAGE_DOMAIN.id)
    const wrapper = mount(SettingsView)
    await flush()

    expect(wrapper.find('.settings-view__page-placeholder-title').text()).toBe('视图不可用')
    expect(wrapper.text()).toContain('no-such-view/x')
    expect(wrapper.find('.page-view-stub').exists()).toBe(false)
  })

  it('wujie 形态挂载：WujiePluginView 收到 instanceName/surface/domainId props（未公开的设计文档 §3.3/§3.4）', async () => {
    // page 域引用 hosted 视图（视图全名命中假 wujie 插件清单 → resolvedPageView kind=wujie）
    const WUJIE_URL = 'http://127.0.0.1:9100/plugins/cloud-tunnel/index.html'
    h.pluginManifests.set('cloud-tunnel/settings', {
      manifest: { entry: { type: 'wujie', url: WUJIE_URL } },
    })
    settingsRegistry.register({ ...PAGE_DOMAIN, view: 'cloud-tunnel/settings' })
    localStorage.setItem(LAST_DOMAIN_KEY, PAGE_DOMAIN.id)
    const wrapper = mount(SettingsView)
    await flush()

    const wujie = wrapper.findComponent({ name: 'WujiePluginView' })
    expect(wujie.exists()).toBe(true)
    // pluginId 传视图全名（与面板一致）；alive=false 离开即销毁（§3.6）
    expect(wujie.props('pluginId')).toBe('cloud-tunnel/settings')
    expect(wujie.props('url')).toBe(WUJIE_URL)
    expect(wujie.props('alive')).toBe(false)
    // surface/domainId 透传（hosted 页经 window.$wujie.props 区分设置页上下文）
    expect(wujie.props('surface')).toBe('settings')
    expect(wujie.props('domainId')).toBe(PAGE_DOMAIN.id)
    // 实例名 settings:<uid>:<domainId>：与面板 plugin-<视图全名> 错开、域级唯一
    expect(wujie.props('instanceName')).toMatch(new RegExp(`^settings:\\d+:${PAGE_DOMAIN.id.replace(/[/\\]/g, '\\$&')}$`))
  })

  it('旁路 loadCurrentDomain：page 域选中与 config/changed 广播均不触发 config/get', async () => {
    settingsRegistry.register(PAGE_DOMAIN)
    localStorage.setItem(LAST_DOMAIN_KEY, PAGE_DOMAIN.id)
    mount(SettingsView)
    await flush()

    expect(vi.mocked(settingsApi.get)).not.toHaveBeenCalled()

    // 同域 section 的 config/changed 广播也旁路（page 域无落盘 section）
    h.notifHandlers.get('config/changed')?.({ section: PAGE_DOMAIN.id, scope: 'shared' })
    await flush()
    expect(vi.mocked(settingsApi.get)).not.toHaveBeenCalled()
  })

  it('lastDomain 补偿：localStorage 恢复的域后注册出现且用户未手动选过 → 切回该域', async () => {
    // 挂载时域尚未注册（模拟插件域异步注册晚于 SettingsView 初始化）→ 回退首域
    localStorage.setItem(LAST_DOMAIN_KEY, PAGE_DOMAIN.id)
    const wrapper = mount(SettingsView)
    await flush()
    const vm = wrapper.vm as unknown as { selectedDomain: string }
    expect(vm.selectedDomain).not.toBe(PAGE_DOMAIN.id)
    expect(wrapper.find('.page-view-stub').exists()).toBe(false)

    // 插件转入 Running，域注册到达 → 注册表版本变化 → 补切回 localStorage 记录的域
    settingsRegistry.register(PAGE_DOMAIN)
    await flush()
    expect(vm.selectedDomain).toBe(PAGE_DOMAIN.id)
    expect(wrapper.find('.page-view-stub').exists()).toBe(true)
  })

  it('当前选中域被注销：回退注册表首域（不锁死设置页）', async () => {
    settingsRegistry.register(PAGE_DOMAIN)
    localStorage.setItem(LAST_DOMAIN_KEY, PAGE_DOMAIN.id)
    const wrapper = mount(SettingsView)
    await flush()
    expect(wrapper.find('.page-view-stub').exists()).toBe(true)

    settingsRegistry.unregister(PAGE_DOMAIN.id)
    await flush()

    const vm = wrapper.vm as unknown as { selectedDomain: string }
    const first = settingsRegistry.getAll()[0].id
    expect(vm.selectedDomain).toBe(first)
    // 右栏回落为声明式域表单，不再渲染 page 分支
    expect(wrapper.find('.page-view-stub').exists()).toBe(false)
    expect(wrapper.find('.settings-view__page').exists()).toBe(false)
  })
})
