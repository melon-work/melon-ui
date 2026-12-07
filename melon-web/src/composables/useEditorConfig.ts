import { ref } from 'vue'
import type * as monaco from 'monaco-editor'
import { configApi } from '@/api/config'
import { emit } from '@/composables/useEventBus'
import editorDecl from '@/config/settings/editor.json'
import type { SettingFieldSchema } from './settings-types'
import { useSettings } from './useSettings'

/**
 * 编辑器配置（#core-config 的 `editor` 段，shared/private scope）。
 *
 * 阶段7 改造（未公开的设计文档 §4.2 + §6.2）：迁移到统一四步骨架，接入 useSettings 分发中心。
 * - editor 域 schema 注册到 settingsRegistry（模块加载时即注册）
 * - DEFAULT_CONFIG 从 schema 派生（单一数据源，消除与 getEditorOptions 的分歧）
 * - 补 ensureBuiltinEditorConfig（与 ensureBuiltinKeybindings/Snippets/Tokenizers 范式对齐）
 * - apply 内聚：registerApply('editor', handler) 由 useSettings.triggerApply 驱动
 * - 删自有 onNotification('config/changed')，改由分发中心统一驱动
 * - 保留 editor-config-changed eventBus 作为 apply 内部实现（行为等价，避免回归）
 *
 * 注意：本 interface 是全项目唯一来源（阶段5 未公开的设计文档 §6.1）。
 */
export interface EditorConfig {
  fontSize: number
  tabSize: number
  insertSpaces: boolean
  lineNumbers: 'on' | 'off' | 'relative' | 'interval'
  minimap: { enabled: boolean }
  wordWrap: 'off' | 'on' | 'wordWrapColumn' | 'bounded'
  renderWhitespace: 'none' | 'boundary' | 'selection' | 'trailing' | 'all'
  scrollBeyondLastLine: boolean
}

// ── editor 域 schema（未公开的设计文档 §6.2）──
// 声明在 src/config/settings/editor.json，由 builtin-settings loader 统一注册；
// 本模块引用同一份 JSON 派生 DEFAULT_CONFIG（单一数据源）

const editorSchema = editorDecl.schema as Record<string, SettingFieldSchema>

/**
 * 从 schema 生成 DEFAULT 对象（递归 object 类型）。
 *
 * 本地实现：useSettings.ts 内部同名函数未导出，为避免修改他人产出（约束 7），
 * 在本文件内自实现简化版，逻辑与 useSettings.defaultsFromSchema 一致。
 */
function defaultsFromSchema(schema: Record<string, SettingFieldSchema>): Record<string, unknown> {
  const d: Record<string, unknown> = {}
  for (const [k, s] of Object.entries(schema)) {
    d[k] = s.type === 'object' && s.properties ? defaultsFromSchema(s.properties) : s.default
  }
  return d
}

/**
 * 默认值（从 schema 派生，单一数据源）。
 *
 * 消除原 DEFAULT_CONFIG 与 getEditorOptions 的分歧：
 * - minimap.enabled = true（修正 getEditorOptions 的 false）
 * - renderWhitespace = 'selection'（修正 getEditorOptions 的 'none'）
 * - scrollBeyondLastLine = true（schema.default）
 */
export const DEFAULT_CONFIG: EditorConfig = defaultsFromSchema(editorSchema) as unknown as EditorConfig

// ── 模块级单例状态 ──
const editorConfig = ref<EditorConfig>({
  ...DEFAULT_CONFIG,
  minimap: { ...DEFAULT_CONFIG.minimap },
})
const loaded = ref(false)

/**
 * editors getter（由 useEditorGroups 注册，使 apply 内聚可访问所有 group 的 editor）。
 *
 * apply 内聚：apply handler 通过此 getter 访问 editors，无需 useEditorGroups
 * 监听 eventBus 调 applyToEditors（原 useEditorGroups.ts:274-281 外部接线移除）。
 */
let editorsGetter: (() => monaco.editor.IStandaloneCodeEditor[]) | null = null

/**
 * 注册 editors getter（由 useEditorGroups 模块初始化时调用）。
 *
 * 替代原 useEditorGroups 中的 `on('editor-config-changed', () => applyToEditors(...))`
 * 外部接线，实现 apply 内聚：apply handler 直接调用 applyToEditors，不依赖 eventBus 外部监听。
 */
export function registerEditorsGetter(
  getter: () => monaco.editor.IStandaloneCodeEditor[],
): void {
  editorsGetter = getter
}

/**
 * 从 #core-config 加载 editor 段（经 useSettings 三层合并）并触发 apply。
 *
 * 阶段7 改造：改为调用 useSettings().loadDomain('editor') + triggerApply，
 * 由 apply handler 写入 editorConfig.value + emit eventBus + applyToEditors。
 * loadDomain 只读不写，triggerApply 幂等。
 */
async function loadConfig(): Promise<void> {
  try {
    const settings = useSettings()
    const merged = await settings.loadDomain('editor')
    settings.triggerApply('editor', merged)
  } catch (e) {
    console.warn('[editorConfig] 加载失败，用默认值:', e)
  }
  loaded.value = true
}

/**
 * 保存配置到 #core-config（经 useSettings.setDomain，schema 校验 + 整体覆盖 + apply）。
 *
 * 兼容旧 API（SettingsView.vue 当前调用）：
 * - 接受 Partial<EditorConfig>（与本地状态合并后整体写入）
 * - scope 缺省 'global'（shared）
 *
 * setDomain 内部触发 apply（triggerApply），无需手动 emit eventBus。
 * setDomain 流程：schema 校验 → configApi.set → loadDomain（重读后端新值）→ triggerApply。
 *
 * @param patch 整段配置或部分字段（与本地状态合并后整体写入）
 * @param scope 'global' 写 shared + {domain}；'workspace' 写 private + workspace/{workspaceKey}/{domain}
 */
async function saveConfig(
  patch: Partial<EditorConfig>,
  scope: 'global' | 'workspace' = 'global',
): Promise<void> {
  const next = { ...editorConfig.value, ...patch }
  editorConfig.value = next
  try {
    await useSettings().setDomain('editor', next as Record<string, unknown>, scope)
  } catch (e) {
    console.error('[editorConfig] 保存失败:', e)
  }
}

/** 应用当前配置到指定 editor 集合（每个 editor.updateOptions） */
function applyToEditors(getEditors: () => monaco.editor.IStandaloneCodeEditor[]): void {
  const opts = {
    fontSize: editorConfig.value.fontSize,
    tabSize: editorConfig.value.tabSize,
    insertSpaces: editorConfig.value.insertSpaces,
    lineNumbers: editorConfig.value.lineNumbers as never,
    minimap: { enabled: editorConfig.value.minimap.enabled },
    wordWrap: editorConfig.value.wordWrap as never,
    renderWhitespace: editorConfig.value.renderWhitespace as never,
    scrollBeyondLastLine: editorConfig.value.scrollBeyondLastLine,
  }
  for (const ed of getEditors()) {
    try {
      ed.updateOptions(opts)
    } catch {
      // editor 可能已 dispose
    }
  }
}

// ── 注册 apply handler 到 useSettings（apply 内聚，未公开的设计文档 §4.2）──
//
// 由 useSettings.triggerApply('editor', merged) 驱动，在以下场景触发：
// - loadConfig：loadDomain 后 triggerApply
// - saveConfig：setDomain 内部 loadDomain + triggerApply
// - 分发中心：config/changed 广播到达时 loadDomain + triggerApply
// - ensureAllConfigsLoaded：ensure + loadDomain + triggerApply
//
// apply handler 职责：
// 1. 写入 editorConfig.value（响应式状态，UI v-model 绑定源）
// 2. emit 'editor-config-changed' eventBus（保留为 apply 内部实现，行为等价避免回归）
// 3. applyToEditors（若 editorsGetter 已注册，直接应用到所有 group 的 editor）
useSettings().registerApply('editor', (merged: Record<string, unknown>) => {
  const m = merged as Partial<EditorConfig>
  editorConfig.value = {
    ...DEFAULT_CONFIG,
    ...m,
    minimap: { enabled: DEFAULT_CONFIG.minimap.enabled, ...(m.minimap ?? {}) },
  }
  emit('editor-config-changed', editorConfig.value)
  if (editorsGetter) {
    applyToEditors(editorsGetter)
  }
})

export function useEditorConfig() {
  return { editorConfig, loaded, loadConfig, saveConfig, applyToEditors }
}

/**
 * 预置 editor 段默认值（若 #core-config 未预置则写入 DEFAULT）。
 *
 * 与 ensureBuiltinKeybindings / ensureBuiltinSnippets / ensureBuiltinTokenizers 范式对齐，
 * 消除"editor 不向后端写默认值"的不对称（原 useEditorConfig.ts:42-54 只内存合并）。
 * 由 useSettings.ensureAllConfigsLoaded 聚合调用（也可独立调用）。
 */
export async function ensureBuiltinEditorConfig(): Promise<void> {
  try {
    const existing = await configApi.get('editor', 'shared')
    if (existing === null) {
      await configApi.set('editor', DEFAULT_CONFIG, 'shared')
    }
  } catch (err) {
    console.warn('[useEditorConfig] ensureBuiltinEditorConfig failed:', err)
  }
}

// ── 测试辅助（仅用于单元测试）──
export function _resetForTest(): void {
  editorConfig.value = { ...DEFAULT_CONFIG, minimap: { ...DEFAULT_CONFIG.minimap } }
  loaded.value = false
}
