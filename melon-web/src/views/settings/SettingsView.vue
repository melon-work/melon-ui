<template>
  <div class="settings-view">
    <!-- 顶部:搜索框 + User/Workspace tab -->
    <div class="settings-view__top">
      <div class="settings-view__search">
        <input
          v-model="searchQuery"
          class="settings-view__search-input"
          placeholder="搜索设置..."
          autocomplete="off"
          spellcheck="false"
          @keydown="onSearchKeydown"
        />
        <!-- 搜索结果下拉 -->
        <div
          v-if="searchHits && searchHits.length > 0"
          class="settings-view__search-results"
        >
          <button
            v-for="(hit, idx) of searchHits"
            :key="idx"
            type="button"
            class="settings-view__search-hit"
            @mousedown.prevent="onSearchHitClick(hit)"
          >
            <span class="settings-view__search-hit-label">{{ hit.label }}</span>
            <span class="settings-view__search-hit-domain">{{ hit.domain }}</span>
          </button>
        </div>
        <div
          v-else-if="searchHits && searchHits.length === 0"
          class="settings-view__search-empty"
        >
          未匹配到设置
        </div>
      </div>
      <!-- page 型域：User/Workspace 禁用（非隐藏，防顶栏跳动）——数据面插件自管，无 scope 概念 -->
      <div class="settings-view__tabs">
        <button
          type="button"
          class="settings-view__tab"
          :class="{ 'settings-view__tab--active': scope === 'global' }"
          :disabled="isPageDomain"
          :title="isPageDomain ? '页面型配置由插件自管，无 User/Workspace 之分' : undefined"
          @click="switchScope('global')"
        >
          User
        </button>
        <button
          type="button"
          class="settings-view__tab"
          :class="{ 'settings-view__tab--active': scope === 'workspace' }"
          :disabled="!canWorkspace || isPageDomain"
          :title="
            isPageDomain
              ? '页面型配置由插件自管，无 User/Workspace 之分'
              : canWorkspace
                ? '编辑当前工作区覆盖'
                : '当前域不支持工作区覆盖或未打开工作区'
          "
          @click="switchScope('workspace')"
        >
          Workspace
        </button>
      </div>
    </div>

    <!-- 主体:左侧树 + 右侧表单 -->
    <div class="settings-view__body">
      <div class="settings-view__sidebar">
        <SettingsTree
          :selected="selectedDomain"
          :disabled-ids="disabledPageDomains"
          @select="onSelectDomain"
        />
      </div>
      <div
        ref="mainEl"
        class="settings-view__main"
        :class="{ 'settings-view__main--page': isPageDomain }"
      >
        <div v-if="currentReg" class="settings-view__form">
          <div class="settings-view__form-header">
            <span class="settings-view__form-title">{{ currentReg.label }}</span>
            <!-- 来源标识(未公开的设计文档 §3.3):所有插件域(声明式与 page 型)
                 显示提供方小字;内建域不显示 -->
            <span v-if="currentReg.pluginName" class="settings-view__form-source">
              由 {{ currentReg.pluginName }} 提供
            </span>
            <!-- scope 徽标:page 型域无 scope 概念,隐藏(顶部 User/Workspace 切换同步禁用) -->
            <span v-if="!isPageDomain" class="settings-view__form-scope">
              {{ scope === 'workspace' ? '工作区' : '全局' }}
            </span>
          </div>

          <!-- page 型域分支(首序派发):必须先于 keybindings/lsp 等按 id/category 判断的
               特例,否则 page 域自选 category='lsp' 时会被误挂 LanguageDomainActions -->
          <div v-if="isPageDomain" class="settings-view__page">
            <!-- ① 视图不可解析:viewRegistry 与 wujie 清单都查不到(如被引视图所属插件
                 启动时未运行而未注册);引用 settings 自身注册层已拦,此处双保险不渲染 -->
            <div v-if="!resolvedPageView" class="settings-view__page-placeholder">
              <div class="settings-view__page-placeholder-title">视图不可用</div>
              <div class="settings-view__page-placeholder-detail" :title="pageViewName ?? ''">
                {{ pageViewName }}(未注册或所属插件未运行)
              </div>
            </div>

            <!-- ② 插件未运行且未挂载过:整页占位 + 启动出口(启动成功经 stateChanged
                 重新应用贡献,占位自动消失) -->
            <div v-else-if="pageViewDisabled && !pageMounted" class="settings-view__page-placeholder">
              <div class="settings-view__page-placeholder-title">
                {{ currentReg.pluginName }} 未运行
              </div>
              <button
                type="button"
                class="settings-btn settings-btn--primary"
                @click="onStartPlugin"
              >
                启动插件
              </button>
            </div>

            <!-- ③ 等待挂载条件(冷启动恢复到 page 域时设置页尚未激活):不渲染内容,
                 防止 main 常驻视图后台静默加载 -->
            <div v-else-if="!pageMounted" class="settings-view__page-pending"></div>

            <!-- ④ 正常渲染:整体包 ViewErrorBoundary(:key 用域 id,防 A 域失败态带到
                 B 域);未运行置灰时实例保留,由下方覆盖层禁交互 -->
            <div v-else class="settings-view__page-content">
              <ViewErrorBoundary :key="selectedDomain" :label="currentReg.label">
                <component
                  :is="pageComponent"
                  v-if="pageComponent"
                  :params="pageViewParams"
                />
                <!-- wujie(hosted/url):pluginId 传视图全名(与面板一致);surface/domainId
                     透传与实例名参数化在批 3(WujiePluginView props 扩展)接入 -->
                <!-- wujie(hosted/url):pluginId 传视图全名(与面板一致,维持默认路由
                     一致);instanceName 域级唯一 + surface/domainId 透传(§3.3/§3.4),
                     alive=false 离开即销毁(§3.6,销毁动作在 WujiePluginView 卸载清理) -->
                <WujiePluginView
                  v-else
                  :plugin-id="pageViewName ?? ''"
                  :url="pageWujieUrl ?? ''"
                  :instance-name="settingsInstanceName"
                  :surface="'settings'"
                  :domain-id="selectedDomain"
                  :alive="false"
                />
              </ViewErrorBoundary>
            </div>

            <!-- 已挂载 + 插件会话内停止:保留实例(不卸载,防丢正在编辑的内容),
                 叠加覆盖层拦截交互 + 顶部横幅给启动出口 -->
            <div v-if="pageMounted && pageViewDisabled" class="settings-view__page-overlay">
              <div class="settings-view__page-banner">
                <span>{{ currentReg.pluginName }} 未运行,页面已暂停交互</span>
                <button
                  type="button"
                  class="settings-btn settings-btn--primary"
                  @click="onStartPlugin"
                >
                  启动插件
                </button>
              </div>
            </div>
          </div>

          <!-- keybindings/default 域特殊处理:渲染 KeybindingsPanel,不走 schema 通用控件 -->
          <KeybindingsPanel v-else-if="selectedDomain === 'keybindings/default'" />

          <!-- 通用 schema 字段动态渲染 -->
          <template v-else>
            <!-- 语言服务分组:新增语言/删除域动作(写 section 的普通动作,域渲染仍全走注册表)。
                 必须在 v-else 内:若与 KeybindingsPanel 的 v-if 平级再接 v-else,会把 v-else 的
                 配对从 KeybindingsPanel 改绑到本组件——语言域选中时字段列表被跳过(表单空白) -->
            <LanguageDomainActions
              v-if="currentReg?.category === 'lsp'"
              :domain-id="selectedDomain"
              @created="onLanguageDomainCreated"
              @deleted="onLanguageDomainDeleted"
            />

            <SettingField
              v-for="(field, key) in currentReg.schema"
              :key="key"
              :field-key="key"
              :schema="field"
              :model-value="getFieldValue(key)"
              :inherited="isInherited(key)"
              @update:model-value="onFieldChange(key, $event)"
            />
          </template>

          <!-- 操作按钮(keybindings 域自带操作按钮;page 域数据面插件自管,均不显示) -->
          <div
            v-if="selectedDomain !== 'keybindings/default' && !isPageDomain"
            class="settings-view__actions"
          >
            <button
              type="button"
              class="settings-btn settings-btn--primary"
              @click="onApply"
            >
              应用
            </button>
            <button
              v-if="scope === 'workspace'"
              type="button"
              class="settings-btn"
              @click="onReset"
            >
              恢复默认
            </button>
          </div>
        </div>
        <div v-else class="settings-view__empty">
          请在左侧选择配置域
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
// 设置页实例 uid 序号(模块级):<script setup> 体按组件实例执行,自增计数须落在
// 模块作用域——多份设置页实例(view:settings:right 另开)各自 setup 时取号互异。
let settingsUidSeq = 0
</script>

<script setup lang="ts">
/**
 * SettingsView —— 设置面板主视图(阶段 7 重写)
 *
 * 设计依据:未公开的设计文档 §5
 *          未公开的设计文档 §3.3(page 型域渲染)
 *
 * 职责:
 *  - 左侧 SettingsTree 分组树 + 右侧表单 + 顶部搜索框 + User/Workspace tab
 *  - 选中域时从 #core-config 加载 global/workspace 两层值,合并 DEFAULT 写入 editing
 *  - 字段变更:onFieldChange 更新 editing[key] + 对应 scope 的 values(不立即保存)
 *  - "应用"按钮:调 setDomain 保存到对应 scope(失败回滚 editing)
 *  - "恢复默认"按钮:Workspace tab 下调 resetDomain 删除工作区覆盖
 *  - keybindings/default 域特殊处理:渲染 KeybindingsPanel 而非通用 SettingField
 *  - 顶部搜索:useSettingsSearch 模糊匹配,命中点击跳转所属分组
 *  - page 型域(reg.view 存在):右栏首序派发嵌入被引视图(component/wujie),
 *    数据面插件自管——保存链路/config 重载/应用按钮/scope 切换全旁路
 *
 * 不做:
 *  - 字段级搜索命中高亮滚动(MVP 简化:仅切换 domain)
 *  - 搜索结果 ↑↓ 键盘导航(MVP 仅 Enter 选中第一个)
 *  - 单字段"移除覆盖"(仅整体 resetDomain)
 *
 * Vue 3 Composition API + <script setup lang="ts">,scoped CSS + CSS Custom Properties。
 */
import { computed, nextTick, onMounted, onUnmounted, provide, ref, watch, type Component } from 'vue'
import { settingsRegistry } from '@/composables/settings-registry'
import type { SettingFieldSchema } from '@/composables/settings-types'
import { useSettings } from '@/composables/useSettings'
import { useSettingsSearch, type SearchHit } from '@/composables/useSettingsSearch'
import { settingsApi } from '@/api/config'
import { rpcClient } from '@/api/client'
import { pluginApi } from '@/api/plugin'
import { pushNotification } from '@/composables/useNotifications'
import { usePluginManager } from '@/composables/usePluginManager'
import { modelManager } from '@/composables/useModelManager'
import { viewRegistry, viewRegistryVersion } from '@/views/ViewRegistry'
import ViewErrorBoundary from '@/components/ViewErrorBoundary.vue'
import WujiePluginView from '@/views/plugin/WujiePluginView.vue'
import SettingField from '@/components/settings/SettingField.vue'
import SettingsTree from '@/components/settings/SettingsTree.vue'
import KeybindingsPanel from '@/components/settings/KeybindingsPanel.vue'
import LanguageDomainActions from '@/components/settings/LanguageDomainActions.vue'

// 直达入口:emitViewAction({viewId:'settings', action:'open', params:{domain}}) 经
// App.vue handleMainTabAction → modelManager.openTab(params 展开) → MainView :data
// 到达本组件(链路已核,无需中间改动)
const props = defineProps<{
  /** MainView 透传的 tab data(params 展开形);domain = 直达目标域 id */
  data?: { domain?: string }
}>()

// 防自嵌套标记(未公开的设计文档 §3.3):注册层已拒绝 page 域引用 settings
// 视图自身,此处 provide 兜底标记「已在设置页内」;component 形态内部再嵌
// SettingsView 的 inject 拦截在二期,本期仅就位标记
provide('settings-page-embed', true)

const { getPluginById, pluginViewsDisabled } = usePluginManager()

// ── 状态 ──

const settings = useSettings()

/** 搜索框输入 */
const searchQuery = ref<string>('')
/** 搜索命中列表(null 表示无搜索,空数组表示无结果) */
const searchHits = useSettingsSearch(searchQuery)

/** localStorage key:上次选中的设置分组(跨会话恢复,提升发现性,减少重复导航) */
const LAST_DOMAIN_STORAGE_KEY = 'melon:settings:lastDomain'

/**
 * 从 localStorage 恢复上次选中分组,未注册时回退首项(防 fallback)。
 *
 * 设计依据:未公开的设计文档 §3.7 + 未公开的设计文档 §5.1(设置打开恢复上次分组)。
 */
function loadInitialDomain(): string {
  try {
    const stored = localStorage.getItem(LAST_DOMAIN_STORAGE_KEY)
    if (stored && settingsRegistry.getById(stored)) return stored
  } catch {
    // localStorage 不可用(隐私模式等)时静默回退
  }
  // 回退:注册表首项,无注册则 'editor'
  const all = settingsRegistry.getAll()
  return all.length > 0 ? all[0].id : 'editor'
}

/** 当前选中域 id(从 localStorage 恢复或回退首项) */
const selectedDomain = ref<string>(loadInitialDomain())
/**
 * localStorage 记录的原始域 id(lastDomain 补偿源):插件域异步注册晚于本视图初始化,
 * 恢复时大概率被回退首域且回写 localStorage——注册表版本变化且用户未手动选过域时
 * 据此补切回(见 registry watch);null = 无记录。
 */
const storedLastDomain = (() => {
  try {
    return localStorage.getItem(LAST_DOMAIN_STORAGE_KEY)
  } catch {
    return null
  }
})()
/** 用户已手动选域(树点击/搜索命中/直达入口)后置位——补偿恢复只在此之前生效 */
const userPicked = ref(false)
/** 当前 scope(User=global / Workspace=workspace) */
const scope = ref<'global' | 'workspace'>('global')

/** 当前编辑值(DEFAULT + global + workspace 合并,UI v-model 绑定源) */
const editing = ref<Record<string, unknown>>({})
/** 全局值(从 shared/{domain} 读取,不含 DEFAULT 不含 workspace) */
const globalValues = ref<Record<string, unknown>>({})
/** 工作区覆盖值(从 private/workspace/{key}/{domain} 读取,只含被覆盖字段) */
const workspaceValues = ref<Record<string, unknown>>({})
/** 上次加载完成时的表单基线快照(JSON 串,config/changed 自动刷新的干净判定) */
const baselineSnapshot = ref<string>('{}')

// ── 计算属性 ──

/** 当前选中域的注册项 */
const currentReg = computed(() => settingsRegistry.getById(selectedDomain.value))

/** 是否已打开工作区(Workspace tab 前置条件) */
const hasWorkspace = computed(() => !!settings.currentRootPath.value)

/** 当前域是否支持工作区覆盖(域 scope=workspace + 已打开工作区) */
const canWorkspace = computed<boolean>(() => {
  const reg = currentReg.value
  return !!reg && reg.scope === 'workspace' && hasWorkspace.value
})

// ── page 型域渲染(未公开的设计文档 §3.3「渲染」)──

/** 内建设置视图 id:page 域引用它 = 无限嵌套,注册层已拦,渲染期双保险 */
const SETTINGS_VIEW_ID = 'settings'

/** 当前域是否 page 型(注册时归一 schema:{} + scope:'global') */
const isPageDomain = computed(() => !!currentReg.value?.view)

/** 当前 page 域引用的视图全名(非 page 域为 null) */
const pageViewName = computed<string | null>(() => currentReg.value?.view ?? null)

/**
 * page 域视图渲染期解析(仿 ActivityIconBar 的 view: 引用解析):
 * 先查 viewRegistry(component 形态),再查 wujie 插件清单(hosted/url 形态,经
 * getPluginById 按视图全名命中);都查不到 → null(「视图不可用」占位)。
 * viewRegistry 是普通 Map,读 viewRegistryVersion 建立响应式依赖,
 * 使插件动态注册的被引视图即时可解析。
 */
const resolvedPageView = computed<
  | { kind: 'component'; component: Component }
  | { kind: 'wujie'; url: string }
  | null
>(() => {
  const viewName = pageViewName.value
  if (!viewName || viewName === SETTINGS_VIEW_ID) return null
  void viewRegistryVersion.value
  const def = viewRegistry.get(viewName)
  if (def) return { kind: 'component', component: def.component }
  const rec = getPluginById(viewName)
  if (rec && rec.manifest.entry.type === 'wujie' && rec.manifest.entry.url) {
    return { kind: 'wujie', url: rec.manifest.entry.url }
  }
  return null
})

/** page 域 component 形态解析结果(未命中为 null,模板分支用) */
const pageComponent = computed<Component | null>(() => {
  const v = resolvedPageView.value
  return v && v.kind === 'component' ? v.component : null
})

/** page 域 wujie 形态入口 URL(未命中为 null,模板分支用) */
const pageWujieUrl = computed<string | null>(() => {
  const v = resolvedPageView.value
  return v && v.kind === 'wujie' ? v.url : null
})

/**
 * page 域视图未运行置灰态:被引视图在其所属插件会话内停止(Stopped/Error)时,
 * usePluginManager 将视图全名加入 pluginViewsDisabled(声明式域不置灰——
 * 配置只是 JSON,不依赖插件进程存活)。
 */
const pageViewDisabled = computed(() => {
  const viewName = pageViewName.value
  return !!viewName && pluginViewsDisabled.value.has(viewName)
})

/**
 * 设置页(main 常驻视图,v-show 切换)是否首次激活过:冷启动恢复到 page 域时
 * 设置页可能尚未打开,不应后台静默加载页面内容。
 */
const onceActivated = ref(false)
watch(
  () => modelManager.activeViewId.value,
  (v) => {
    if (v === SETTINGS_VIEW_ID) onceActivated.value = true
  },
  { immediate: true },
)

/** settings 标签页是否仍在打开集合(tabDataMap 有 viewId='settings' 条目) */
const settingsTabOpen = computed(() => {
  for (const d of modelManager.tabDataMap.value.values()) {
    if (d.viewId === SETTINGS_VIEW_ID) return true
  }
  return false
})

/**
 * page 内容挂载条件:settings 首次激活过 + 标签页仍打开(+外层已保证当前选中该域)。
 * 满足即存续——切到其他主区 tab 仅 v-show 隐藏不卸载;关闭标签页/切域条件假即卸载。
 */
const pageMounted = computed(
  () => isPageDomain.value && onceActivated.value && settingsTabOpen.value,
)

/** component 形态视图 props(面板/对话框惯例:surface 标识宿主面板,domainId 供视图区分来源域) */
const pageViewParams = computed(() => ({ surface: 'settings', domainId: selectedDomain.value }))

/**
 * 本设置页实例唯一 uid(模块级自增取号):同一视图被多个 page 域引用、或设置页被
 * view:settings:right 另开一份时,各实例 uid 互异。
 */
const settingsUid = ++settingsUidSeq

/**
 * wujie 形态 page 域实例名(未公开的设计文档 §3.3「实例名」):
 * settings:<uid>:<domainId>——与面板 plugin-<视图全名> 错开,域级唯一保证
 * 同视图多域引用/多份设置页均不撞名;切域即换名,配合 alive=false 由
 * WujiePluginView 卸载清理显式销毁旧实例(§3.6)。
 */
const settingsInstanceName = computed(() => `settings:${settingsUid}:${selectedDomain.value}`)

/**
 * 树条目置灰集合:page 域被引视图处于未运行置灰态的域 id(SettingsTree 条目样式)。
 */
const disabledPageDomains = computed<Set<string>>(() => {
  const s = new Set<string>()
  for (const r of settingsRegistry.getAll()) {
    if (r.view && pluginViewsDisabled.value.has(r.view)) s.add(r.id)
  }
  return s
})

/**
 * 「启动插件」按钮:plugin/start 只影响本次运行(不改 enabled 配置);启动成功后
 * stateChanged → Running 会重新应用 UI 贡献并移出置灰集合,占位/横幅自动消失,
 * 无需本组件额外刷新。失败 toast 文案仿 usePlugins runOp 模式。
 */
async function onStartPlugin(): Promise<void> {
  const pluginId = currentReg.value?.pluginId
  if (!pluginId) return
  try {
    await pluginApi.start(pluginId)
  } catch (e) {
    pushNotification('error', `启动插件 ${pluginId} 失败: ${(e as Error).message}`, {
      source: 'settings',
    })
  }
}

// ── 工具函数 ──

/**
 * 从 schema 生成 DEFAULT 对象(递归 object 类型)。
 *
 * 本地实现:useSettings.ts 内部同名函数未导出,为避免修改已实现文件(约束 5),
 * 在本文件内自实现,逻辑与 useSettings.defaultsFromSchema 一致。
 * useEditorConfig.ts 也采用相同做法。
 */
function defaultsFromSchema(schema: Record<string, SettingFieldSchema>): Record<string, unknown> {
  const d: Record<string, unknown> = {}
  for (const [k, s] of Object.entries(schema)) {
    d[k] = s.type === 'object' && s.properties ? defaultsFromSchema(s.properties) : s.default
  }
  return d
}

/**
 * 读取字段当前显示值。
 *
 * 优先 editing[key](已编辑或合并后的值),fallback schema.default(避免 undefined 导致控件显示空)。
 */
function getFieldValue(key: string): unknown {
  if (key in editing.value) return editing.value[key]
  return currentReg.value?.schema[key]?.default
}

/**
 * 判断字段是否为"继承"状态(Workspace tab 下未覆盖字段)。
 *
 * - 非 workspace tab:始终 false
 * - workspace tab:key 不在 workspaceValues 中 -> 继承(显示徽章)
 */
function isInherited(key: string): boolean {
  if (scope.value !== 'workspace') return false
  return !(key in workspaceValues.value)
}

// ── 数据加载 ──

/**
 * 加载当前域的 global/workspace 两层值,合并 DEFAULT 写入 editing。
 *
 * - globalValues:从 settingsApi.get(domain, 'global', rootPath) 读取(shared scope)
 * - workspaceValues:仅当域 scope=workspace 且有 rootPath 时,从 settingsApi.get(workspace) 读取(private scope)
 * - editing:DEFAULT + globalValues + (workspace tab 下再加 workspaceValues)
 *
 * keybindings/default 域不加载(由 KeybindingsPanel 自管数据)。
 * page 型域(reg.view)不加载:数据面插件自管(页面内走自己的 config RPC),
 * 不产生落盘 section,config/get 全旁路。
 */
async function loadCurrentDomain(): Promise<void> {
  const reg = currentReg.value
  if (!reg) return
  if (reg.view) {
    editing.value = {}
    globalValues.value = {}
    workspaceValues.value = {}
    baselineSnapshot.value = '{}'
    return
  }
  if (selectedDomain.value === 'keybindings/default') {
    editing.value = {}
    globalValues.value = {}
    workspaceValues.value = {}
    return
  }

  const rootPath = settings.currentRootPath.value
  try {
    // 读 global section(shared)
    const gVal = await settingsApi.get(reg.id, 'global', rootPath ?? '')
    globalValues.value = (gVal as Record<string, unknown>) ?? {}
    // 读 workspace section(private),仅当域支持且当前有工作区
    if (reg.scope === 'workspace' && rootPath) {
      const wVal = await settingsApi.get(reg.id, 'workspace', rootPath)
      workspaceValues.value = (wVal as Record<string, unknown>) ?? {}
    } else {
      workspaceValues.value = {}
    }
  } catch (e) {
    console.warn('[SettingsView] load failed, fallback to defaults:', e)
    globalValues.value = {}
    workspaceValues.value = {}
  }

  // editing = DEFAULT + global (+ workspace 按 scope)
  const defaults = defaultsFromSchema(reg.schema)
  if (scope.value === 'workspace' && reg.scope === 'workspace' && rootPath) {
    editing.value = { ...defaults, ...globalValues.value, ...workspaceValues.value }
  } else {
    editing.value = { ...defaults, ...globalValues.value }
  }
  // 记录"刚加载"基线快照：config/changed 到达时若 editing 与基线一致(用户未编辑)
  // 才刷新表单,否则保留用户输入不覆盖
  baselineSnapshot.value = JSON.stringify(editing.value)
}

/**
 * 表单是否干净(编辑值与上次加载基线一致)。
 * config/changed 触发的自动刷新仅在干净时执行——用户改了字段但未点"应用"时,
 * 外部变更(其它面板/其它客户端改配置)不覆盖表单,避免静默丢编辑。
 */
function isFormClean(): boolean {
  return JSON.stringify(editing.value) === baselineSnapshot.value
}

// ── 事件处理 ──

/** 选中左侧树某域(用户手动选择,停用 lastDomain 补偿恢复) */
function onSelectDomain(domainId: string): void {
  userPicked.value = true
  selectedDomain.value = domainId
}

/**
 * 语言域新增完成：直接选中新域（createLanguageDomain resolve 时已同步完成
 * 注册表差量注册，currentReg/watch 立即可用）。
 */
function onLanguageDomainCreated(domainId: string): void {
  selectedDomain.value = domainId
}

/**
 * 语言域删除/重置完成：内置语言删除 = 回落内置默认（域仍注册，刷新表单）；
 * 自建语言删除 = 域已注销（currentReg 将变 undefined），跳回注册表首域。
 */
async function onLanguageDomainDeleted(domainId: string): Promise<void> {
  if (settingsRegistry.getById(domainId)) {
    await loadCurrentDomain()
  } else {
    const all = settingsRegistry.getAll()
    selectedDomain.value = all.length > 0 ? all[0].id : ''
  }
}

/** 切换 User/Workspace tab(page 型域数据面插件自管,无 scope 概念,禁切换) */
function switchScope(newScope: 'global' | 'workspace'): void {
  if (isPageDomain.value) return
  if (newScope === 'workspace' && !canWorkspace.value) return
  scope.value = newScope
}

/**
 * 字段变更:更新 editing + 对应 scope 的 values(不立即保存,等"应用"按钮)。
 *
 * - User tab:写入 globalValues[key]
 * - Workspace tab:写入 workspaceValues[key](自动标记为已覆盖,inherited 徽章消失)
 */
function onFieldChange(key: string, value: unknown): void {
  editing.value = { ...editing.value, [key]: value }
  if (scope.value === 'global') {
    globalValues.value = { ...globalValues.value, [key]: value }
  } else {
    workspaceValues.value = { ...workspaceValues.value, [key]: value }
  }
}

/**
 * "应用"按钮:调 setDomain 保存到对应 scope。
 *
 * - 失败回滚:catch 后重新 loadCurrentDomain,editing 回到保存前状态
 * - 成功:setDomain 内部已 loadDomain + triggerApply,editing 已是最新
 */
async function onApply(): Promise<void> {
  const reg = currentReg.value
  if (!reg) return
  // 记录旧 editing 副本用于回滚
  const oldEditing = { ...editing.value }
  try {
    if (scope.value === 'global') {
      await settings.setDomain(reg.id, globalValues.value, 'global')
    } else {
      await settings.setDomain(reg.id, workspaceValues.value, 'workspace')
    }
    // 保存成功:已保存值即新基线(config/changed 自广播到达时表单判干净,不误判为未保存编辑)
    baselineSnapshot.value = JSON.stringify(editing.value)
  } catch (e) {
    console.error('[SettingsView] apply failed, rolling back editing:', e)
    editing.value = oldEditing
    pushNotification('error', `保存失败：${(e as Error).message}`, { source: 'settings' })
  }
}

/**
 * "恢复默认"按钮:Workspace tab 下调 resetDomain 删除工作区覆盖。
 *
 * resetDomain 内部 loadDomain + triggerApply,故重载后 editing = DEFAULT + global。
 */
async function onReset(): Promise<void> {
  const reg = currentReg.value
  if (!reg) return
  try {
    await settings.resetDomain(reg.id)
    await loadCurrentDomain()
  } catch (e) {
    console.error('[SettingsView] reset failed:', e)
    pushNotification('error', `恢复默认失败：${(e as Error).message}`, { source: 'settings' })
  }
}

// ── 搜索 ──

/** 搜索框键盘:Enter 选中第一个,Esc 清空 */
function onSearchKeydown(e: KeyboardEvent): void {
  if (e.key === 'Enter') {
    e.preventDefault()
    const hits = searchHits.value
    if (hits && hits.length > 0) {
      onSearchHitClick(hits[0])
    }
  } else if (e.key === 'Escape') {
    e.preventDefault()
    searchQuery.value = ''
  }
}

/** 点击搜索命中:跳转所属分组,清空搜索(用户手动选择,停用 lastDomain 补偿恢复) */
function onSearchHitClick(hit: SearchHit): void {
  userPicked.value = true
  selectedDomain.value = hit.domain
  searchQuery.value = ''
}

// ── 生命周期 ──

/**
 * 持久化 selectedDomain 到 localStorage(跨会话恢复,TC-08-04 验证点)。
 * try-catch 防止隐私模式等 localStorage 不可用场景。
 */
watch(
  selectedDomain,
  (d) => {
    try {
      localStorage.setItem(LAST_DOMAIN_STORAGE_KEY, d)
    } catch {
      // 静默忽略
    }
  },
)

/**
 * 监听 selectedDomain / scope 变化 -> 重新加载。
 *
 * - selectedDomain 变化到 scope=global 域(appearance/keybindings/terminal/lsp):
 *   若当前 scope=workspace,强制切回 global(避免 workspace tab 编辑不支持的域)
 * - scope 变化:重新加载(显示对应 scope 的值)
 *
 * 强制切 scope 会再次触发 watch(scope) -> loadCurrentDomain,故切 scope 时 return 不重复加载。
 */
watch(
  [selectedDomain, scope],
  async ([newDomain, newScope]) => {
    const reg = settingsRegistry.getById(newDomain)
    if (reg && reg.scope !== 'workspace' && newScope === 'workspace') {
      scope.value = 'global' // 触发 watch(scope) 重载
      return
    }
    await loadCurrentDomain()
  },
)

/** 右栏滚动容器(切换域时复位 scrollTop) */
const mainEl = ref<HTMLElement | null>(null)

/**
 * 切换域时右栏滚动位置复位:声明式域表单较长时滚动残留会带进下一个域
 * (page 域容器停滚不受影响,但切换瞬间同样归零,统一处理最简)。
 */
watch(selectedDomain, () => {
  void nextTick(() => {
    if (mainEl.value) mainEl.value.scrollTop = 0
  })
})

/**
 * 注册表版本联动(lastDomain 补偿 + 域注销回退,未公开的设计文档 §3.3;
 * 同时修复声明式插件域的同一既有问题):getAll 读取注册表 version ref 建立
 * 响应式依赖,插件域异步注册/注销后触发。
 *  - 当前选中域被注销 → 回退第一个域(复用 onLanguageDomainDeleted 逻辑);
 *  - 用户未手动选过域 && localStorage 恢复的域此时新注册出现 → 补切回它。
 */
watch(
  () => settingsRegistry.getAll().map((r) => r.id).join('\n'),
  () => {
    if (!settingsRegistry.getById(selectedDomain.value)) {
      const all = settingsRegistry.getAll()
      selectedDomain.value = all.length > 0 ? all[0].id : ''
      return
    }
    if (
      !userPicked.value &&
      storedLastDomain &&
      storedLastDomain !== selectedDomain.value &&
      settingsRegistry.getById(storedLastDomain)
    ) {
      selectedDomain.value = storedLastDomain
    }
  },
)

/**
 * 直达入口:emitViewAction 打开 settings 视图携带的 { domain } 经 MainView 的
 * data prop 到达(链路:App.vue handleMainTabAction → modelManager.openTab →
 * getViewData);域存在时切换选中。程序化直达视同显式选择,停用 lastDomain 补偿
 * (否则补偿会把用户刚直达定位的域切走)。
 */
watch(
  () => props.data?.domain,
  (domain) => {
    if (!domain || domain === selectedDomain.value) return
    if (!settingsRegistry.getById(domain)) return
    userPicked.value = true
    selectedDomain.value = domain
  },
)

// config/changed 到达时,当前选中域的值被外部(视图菜单/命令面板/其它客户端)修改,
// 设置页表单若不刷新会继续显示过期快照——用户按过期显示"再设置一遍"即产生
// "无论怎么设置都不生效"的观感(实测:表单过期 + 整体覆盖语义会把旧值写回)。
// 仅在表单干净(无未保存编辑)时自动重载;用户有编辑时不覆盖。
let unsubConfigChanged: (() => void) | null = null

onMounted(() => {
  loadCurrentDomain()
  unsubConfigChanged = rpcClient.onNotification(
    'config/changed',
    (params: { section: string; scope: string }) => {
      const reg = currentReg.value
      // page 型域数据面插件自管、无落盘 section,config/changed 永不命中,显式旁路
      if (!reg || selectedDomain.value === 'keybindings/default' || reg.view) return
      // global section === reg.id;workspace section = workspace/{key}/{reg.id}
      const hit =
        params?.section === reg.id || (params?.section ?? '').endsWith('/' + reg.id)
      if (!hit || !isFormClean()) return
      loadCurrentDomain().catch((e) => console.warn('[SettingsView] config/changed reload failed:', e))
    },
  )
})

onUnmounted(() => {
  unsubConfigChanged?.()
  unsubConfigChanged = null
})
</script>

<style scoped>
.settings-view {
  display: flex;
  flex-direction: column;
  /* flex:1 撑满 MainView 主区域宽度：父容器是 display:flex，
     不加则宽度收缩为内容宽，滚动条跟着内容宽度跑而非贴右 */
  flex: 1;
  min-width: 0;
  height: 100%;
  background: var(--bg-darkest);
  color: var(--text-primary);
  overflow: hidden;
}

/* 顶部:搜索框 + tab */
.settings-view__top {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-darkest);
}

.settings-view__search {
  position: relative;
  flex: 1;
  min-width: 0;
}

.settings-view__search-input {
  width: 100%;
  box-sizing: border-box;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  padding: 5px 10px;
  font-size: 12px;
  color: var(--text-bright);
  outline: none;
  font-family: inherit;
}

.settings-view__search-input:focus {
  border-color: var(--accent-orange);
}

.settings-view__search-results {
  position: absolute;
  top: calc(100% + 2px);
  left: 0;
  right: 0;
  z-index: 10;
  max-height: 260px;
  overflow-y: auto;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
}

.settings-view__search-results::-webkit-scrollbar {
  width: 8px;
}
.settings-view__search-results::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}

.settings-view__search-hit {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 6px 10px;
  font-size: 12px;
  color: var(--text-primary);
  background: transparent;
  border: none;
  cursor: pointer;
  text-align: left;
  font-family: inherit;
}

.settings-view__search-hit:hover {
  background: var(--bg-hover);
}

.settings-view__search-hit-label {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.settings-view__search-hit-domain {
  font-size: 10px;
  color: var(--text-secondary);
  font-family: 'JetBrains Mono', monospace;
}

.settings-view__search-empty {
  position: absolute;
  top: calc(100% + 2px);
  left: 0;
  right: 0;
  z-index: 10;
  padding: 10px;
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  text-align: center;
}

/* User/Workspace tab */
.settings-view__tabs {
  display: flex;
  gap: 2px;
  background: var(--bg-dark);
  border-radius: 4px;
  padding: 2px;
}

.settings-view__tab {
  background: transparent;
  border: none;
  padding: 4px 12px;
  font-size: 11px;
  color: var(--text-secondary);
  cursor: pointer;
  border-radius: 3px;
  font-family: inherit;
}

.settings-view__tab:hover:not(:disabled) {
  color: var(--text-bright);
}

.settings-view__tab--active {
  background: var(--bg-active);
  color: var(--text-bright);
}

.settings-view__tab:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* 主体:左侧树 + 右侧表单 */
.settings-view__body {
  flex: 1;
  display: flex;
  min-height: 0;
}

.settings-view__sidebar {
  width: 180px;
  flex-shrink: 0;
  border-right: 1px solid var(--border-color);
  background: var(--bg-darkest);
  overflow-y: auto;
}

.settings-view__sidebar::-webkit-scrollbar {
  width: 8px;
}
.settings-view__sidebar::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}

.settings-view__main {
  flex: 1;
  overflow-y: auto;
  padding: 12px 16px;
  min-width: 0;
}

.settings-view__main::-webkit-scrollbar {
  width: 8px;
}
.settings-view__main::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.settings-view__main::-webkit-scrollbar-thumb:hover {
  background: #5a5d5f;
}

.settings-view__form {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.settings-view__form-header {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding-bottom: 8px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--border-color);
}

.settings-view__form-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-bright);
}

.settings-view__form-scope {
  font-size: 10px;
  color: var(--text-secondary);
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
}

/* 来源标识:插件域(声明式与 page 型)「由〈插件名〉提供」小字;内建域不渲染 */
.settings-view__form-source {
  font-size: 10px;
  color: var(--text-secondary);
}

/* ── page 型域布局:右栏去内边距、外层停滚,内容区 flex:1 全幅占满,
   滚动由嵌入视图自管(component 根 height:100% 内部滚动 / wujie 容器 overflow:auto)。
   面板视图塞进带 padding 的滚动表单列会高度塌陷/双滚动条,故整体改 flex 列布局 ── */
.settings-view__main--page {
  padding: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

/* page 模式下表单壳撑满右栏,标题行自带内边距(容器 padding 已去除) */
.settings-view__main--page .settings-view__form {
  flex: 1;
  min-height: 0;
}

.settings-view__main--page .settings-view__form-header {
  padding: 8px 16px;
  margin-bottom: 0;
  flex-shrink: 0;
}

.settings-view__page {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.settings-view__page-content {
  flex: 1;
  min-height: 0;
  display: flex;
}

/* 等待激活占位(冷启动恢复到 page 域但设置页未打开):空白即可,仅占位撑布局 */
.settings-view__page-pending {
  flex: 1;
  min-height: 0;
}

/* 视图不可用 / 插件未运行占位 */
.settings-view__page-placeholder {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--text-secondary);
  font-size: 12px;
  text-align: center;
  padding: 24px;
}

.settings-view__page-placeholder-title {
  color: var(--text-primary);
  font-weight: 600;
}

.settings-view__page-placeholder-detail {
  font-size: 11px;
  font-family: 'JetBrains Mono', monospace;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 已挂载实例保留 + 插件停止:覆盖层拦截交互(不卸载组件,防丢正在编辑的内容) */
.settings-view__page-overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
}

.settings-view__page-banner {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 8px 12px;
  font-size: 12px;
  color: var(--text-primary);
  background: var(--bg-dark);
  border-bottom: 1px solid var(--border-color);
}

/* 操作按钮 */
.settings-view__actions {
  display: flex;
  gap: 8px;
  padding-top: 12px;
  margin-top: 8px;
  border-top: 1px solid var(--border-color);
}

.settings-btn {
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  padding: 4px 14px;
  font-size: 12px;
  cursor: pointer;
  font-family: inherit;
}

.settings-btn:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.settings-btn--primary {
  background: var(--accent-orange);
  color: var(--text-white);
  border-color: var(--accent-orange);
}

.settings-btn--primary:hover {
  background: var(--accent-orange-hover);
  color: var(--text-white);
}

.settings-view__empty {
  padding: 32px;
  text-align: center;
  color: var(--text-secondary);
  font-size: 12px;
}
</style>
