// useLspClient — 阶段5 多语言 LSP 前端编排核心（模块级单例，与 modelManager 同模式）。
// 阶段3设计：未公开的设计文档 §3+§4
// 阶段5设计：未公开的设计文档 §2（多语言路由改造）
//
// 职责：按语言按需 lsp/initialize（ensureLanguageInitialized）；shutdownLanguage/shutdownAll/
// reinitializeAll；订阅 modelManager 文档事件按 needsLsp + normalizeServerLanguage 路由
// didOpen/didChange/didSave/didClose；订阅 publishDiagnostics 按语言 owner 设置 Monaco markers +
// 广播 problems-update；订阅 lsp/statusChanged 按 languageId 路由 langStates 并广播
// lsp-status-update；每个语言 server 就绪后注册该语言的 Monaco Provider 委托 lspApi。
//
// ★ 陷阱2（pendingDocuments 重放）：LSP 未就绪期间缓存的文档变更，initialize 成功后按语言重放。
// ★ 陷阱3（URI 权威来源）：文档事件透传 modelManager 给的 uri（取自 model.uri.toString()），
//    绝不从 filePath 重算。
// ★ 多语言归一：javascript 归一到 typescript server（didOpen 仍发 'javascript'）；
//    toml/yaml/go/markdown 等 needsLsp=false，纯 Monaco 高亮不走 LSP。

import { ref, shallowRef, reactive } from 'vue'
import * as monaco from 'monaco-editor'
import {
  lspApi,
  onPublishDiagnostics,
  onLspStatusChanged,
  onProgress,
  onShowMessage,
  monacoToLspPosition,
  monacoToLspRange,
  lspToMonacoPosition,
  lspToMonacoRange,
  lspUriToFilePath,
  diagnosticToMarker,
  markerToDiagnostic,
  serverLanguages,
  needsLsp,
  normalizeServerLanguage,
  toDocumentSymbols,
  type Diagnostic,
  type DocumentSymbol,
  type LspStatus,
} from '@/api/lsp'
import { workspaceApi } from '@/api/workspace'
import { inferLanguageFromPath } from '@/utils/language'
import { useLanguageRegistry } from '@/composables/useLanguageRegistry'
import { modelManager } from '@/composables/useModelManager'
import { registerLspEditorOpener } from '@/composables/useLspEditorOpener'
import { emit, on, emitViewAction } from '@/composables/useEventBus'

/** 语言注册表（serverLabel 等注册表派生查询用） */
const { entries: languageRegistryEntries } = useLanguageRegistry()

// ── 模块级单例状态 ──

/** 单语言 server 状态（未公开的设计文档 §2.1） */
interface LangState {
  initialized: boolean
  status: LspStatus
  capabilities: Record<string, any> | null
  initPromise: Promise<void> | null // 去重并发 initialize
}

/** 多语言状态 map：每种 server 语言独立 initialized/status/capabilities */
const langStates = reactive<Record<string, LangState>>({})
for (const lang of serverLanguages()) {
  langStates[lang] = { initialized: false, status: 'idle', capabilities: null, initPromise: null }
}

/** uri → 诊断列表（聚合表，跨语言共享，供 ProblemsView 渲染） */
const diagnosticsByUri = shallowRef<Map<string, Diagnostic[]>>(new Map())

/**
 * ★ $/progress 推送的索引进度（仅 status==='indexing' 期间有效）。
 * 后端推送 $.progress 通知时更新；kind==='end' 或 status==='ready' 时清空。
 */
const indexingProgress = ref<{ percentage?: number; message?: string } | null>(null)

/** 活跃文件路径（StructureView / ProblemsView / Breadcrumbs 跟随，焦点 group） */
const activeFilePath = ref<string | null>(null)
/** 活跃文件 URI（取自 model.uri.toString()） */
const activeFileUri = ref<string | null>(null)
/** 焦点 editor group（未公开的设计文档 §5 分屏；useModelManager 多实例化后携带） */
const activeGroupId = ref<number>(0)

/**
 * ★ 陷阱2：pendingDocuments — LSP 未就绪期间缓存的文档变更（按 uri 存，含 language）。
 * 时序：首次打开某语言文件 → initialize() 耗时 spawn server → 期间继续打开/编辑该语言文件，
 * 此时 initialized=false。若直接 return，didOpen 永久丢失 → 补全/诊断失效。
 * 解法：未就绪时入队，该语言 initialize 成功后重放；didChange 持续更新队内最新内容。
 */
const pendingDocuments = new Map<
  string,
  { uri: string; language: string; version: number; content: string; opened: boolean }
>()

let unsubs: Array<() => void> = []

/**
 * 某语言 server 是否可用（未公开的设计文档 §2.5）。
 * 缺省取焦点 group 活跃文件语言（未公开的设计文档 §4 / 未公开的设计文档 §7.1 无参调用此形态）。
 */
function isReady(language?: string): boolean {
  const lang = language ?? (activeFilePath.value ? inferLanguageFromPath(activeFilePath.value) : '')
  const sl = normalizeServerLanguage(lang)
  if (!sl) return false
  const st = langStates[sl]
  return !!(st?.initialized && (st.status === 'ready' || st.status === 'indexing'))
}

/** server 显示名（language-registry：注册表 lsp.serverName 派生，配置加语言零代码） */
function serverLabel(lang: string): string {
  const entry = languageRegistryEntries.value[lang]
  return entry?.lsp?.serverName ?? lang
}

/** 诊断 markers owner 按语言区分（'rust-lsp' / 'typescript-lsp' / ...），避免清错其他语言 markers */
function markerOwner(serverLang: string): string {
  return `${serverLang}-lsp`
}

/** uri → languageId：优先 modelManager 反查（权威），否则按后缀推断 */
function languageOfUri(uri: string): string {
  const path = lspUriToFilePath(uri)
  return modelManager.modelPool.get(path)?.language ?? inferLanguageFromPath(path)
}

/** 按 URI 查找已打开的 Monaco Model */
function findModelByUri(uri: string): monaco.editor.ITextModel | null {
  const model = monaco.editor.getModel(monaco.Uri.parse(uri))
  return model ?? null
}

// ── 生命周期（多语言） ──

/**
 * 按需初始化某语言的 server（首次打开该语言文件时触发，未公开的设计文档 §2.2）。
 * - 非 LSP 语言（toml/yaml/go 等）直接返回
 * - initPromise 去重并发 initialize
 * - 成功后重放该语言的 pendingDocuments + 注册该语言 Monaco Provider
 */
async function ensureLanguageInitialized(language: string): Promise<void> {
  const serverLang = normalizeServerLanguage(language)
  if (!serverLang) return // 非 LSP 语言直接返回

  // language-registry：配置新增语言无预建状态，按需创建（与模块初始化同形）
  const st =
    langStates[serverLang] ??
    (langStates[serverLang] = {
      initialized: false,
      status: 'idle',
      capabilities: null,
      initPromise: null,
    })
  if (st.initialized || st.initPromise) {
    return st.initPromise ?? Promise.resolve() // 去重并发
  }

  // ★ initPromise 必须在首个 await 之前赋值，否则并发 document-opened 会双双通过
  // 去重检查（await getInfo 期间 initPromise 仍为 null）导致重复 initialize。
  st.initPromise = (async () => {
    let rootPath: string | undefined
    try {
      const info = await workspaceApi.getInfo()
      rootPath = info?.rootPath
    } catch {
      /* 未打开工作区 */
    }
    if (!rootPath) {
      st.initPromise = null // 未打开工作区：允许后续重试
      return
    }

    try {
      const result = await lspApi.initialize(rootPath, serverLang)
      st.capabilities = result.capabilities
      st.initialized = true
      // ★ 竞态修复（阶段3遗留）：仅在尚未由 statusChanged 推送更具体状态时才置为 indexing。
      // 后端幂等路径会在 initialize 响应前广播 statusChanged=ready，若此处无条件覆盖为 indexing，
      // 会导致已就绪状态被回退，前端永远卡在 indexing（TC-02-REAL 重试失败的根因）。
      if (st.status === 'idle' || st.status === 'not_installed' || st.status === 'crashed') {
        st.status = 'indexing' // rust 由 statusChanged 更新为 ready；其余 InitializeDone 已 ready
      }
      emit('lsp-status-update', {
        label: serverLabel(serverLang),
        active: true,
        status: st.status,
        languageId: serverLang,
      })

      // ★ 该语言 server 就绪后注册其 Monaco Provider（幂等，per-language）
      registerMonacoProviders(serverLang)

      // ★ 陷阱2：重放该语言的 pendingDocuments，把 initialize 期间打开/编辑的文档补发给 server
      for (const [, doc] of pendingDocuments) {
        if (normalizeServerLanguage(doc.language) !== serverLang) continue
        if (doc.opened) continue
        try {
          await lspApi.textDocumentDidOpen(doc.uri, doc.language, doc.version, doc.content)
          doc.opened = true
        } catch (e) {
          console.warn(`[LSP:${serverLang}] pending didOpen 重放失败:`, doc.uri, e)
        }
      }
    } catch (e: any) {
      // -32050：server 未安装；-32058：后端不支持该语言（静默降级为纯编辑，未公开的设计文档 §6.1）
      if (e?.code === -32058) {
        console.warn(`[LSP:${serverLang}] 后端不支持该语言，降级为纯编辑:`, e?.message)
        st.status = 'not_installed'
      } else {
        console.error(`[LSP:${serverLang}] initialize 失败:`, e)
        st.status = e?.code === -32050 ? 'not_installed' : 'crashed'
      }
      st.initPromise = null // 允许后续重试（如安装 server 后）
      emit('lsp-status-update', {
        label: serverLabel(serverLang),
        active: false,
        status: st.status,
        message: e?.message,
        languageId: serverLang,
      })
    }
  })()
  await st.initPromise
}

/** 关闭某语言 server（可选） */
async function shutdownLanguage(language: string): Promise<void> {
  const serverLang = normalizeServerLanguage(language)
  if (!serverLang) return
  const st = langStates[serverLang]
  if (!st?.initialized) return
  try {
    await lspApi.shutdown(serverLang)
  } catch {
    /* 忽略 */
  }
  st.initialized = false
  st.status = 'idle'
  st.capabilities = null
  st.initPromise = null
}

/** 关闭全部（工作区关闭/断连）。★ 无参 lspApi.shutdown() 一次关全部 server。 */
async function shutdownAll(): Promise<void> {
  try {
    await lspApi.shutdown()
  } catch {
    /* 忽略 */
  }
  // language-registry：语言集合运行时可变，遍历既有状态而非静态清单
  for (const lang of Object.keys(langStates)) {
    const st = langStates[lang]
    st.initialized = false
    st.status = 'idle'
    st.capabilities = null
    st.initPromise = null
  }
  diagnosticsByUri.value = new Map()
  pendingDocuments.clear()
  // 清空索引进度
  indexingProgress.value = null
  emit('lsp-progress-update', { percentage: undefined, message: undefined })
  emit('problems-update', { diagnosticsByUri: diagnosticsByUri.value })
  emit('lsp-status-update', { label: 'LSP', active: false, status: 'idle' })
}

/**
 * ★ M4：WebSocket 重连后恢复 LSP 状态（多语言版，未公开的设计文档 §2.2）。
 * 重连是新连接，后端 #core-lsp 可能已丢失会话上下文。重置所有已启动语言，
 * 把 modelManager 当前打开的 LSP 文档重新入 pendingDocuments 队列，
 * 再按当前打开文件的语言集合逐语言重新 initialize（由 ensure 重放文档）。
 */
async function reinitializeAll(): Promise<void> {
  for (const lang of Object.keys(langStates)) {
    const st = langStates[lang]
    st.initialized = false
    st.capabilities = null
    st.initPromise = null
  }
  // 把 modelManager 当前打开的 LSP 文档重新入队
  for (const entry of modelManager.modelPool.values()) {
    if (!needsLsp(entry.language)) continue
    const uri = entry.model.uri.toString()
    pendingDocuments.set(uri, {
      uri,
      language: entry.language,
      version: entry.version,
      content: entry.model.getValue(),
      opened: false,
    })
  }
  // 逐语言重新 initialize（按当前打开文件的语言集合）
  const langs = new Set<string>()
  for (const entry of modelManager.modelPool.values()) {
    const sl = normalizeServerLanguage(entry.language)
    if (sl) langs.add(sl)
  }
  await Promise.all([...langs].map((l) => ensureLanguageInitialized(l)))
}

/**
 * ★ 兼容包装（App.vue 阶段5适配任务前保持旧签名可用）：
 * 工作区打开后调用 —— 按当前已打开文档的语言集合按需 initialize。
 * 无打开文档时为 no-op（各语言 server 在首次打开该语言文件时由 document-opened 触发）。
 */
async function initialize(): Promise<void> {
  const langs = new Set<string>()
  for (const entry of modelManager.modelPool.values()) {
    const sl = normalizeServerLanguage(entry.language)
    if (sl) langs.add(sl)
  }
  await Promise.all([...langs].map((l) => ensureLanguageInitialized(l)))
}

/** 兼容包装：等同于 shutdownAll */
async function shutdown(): Promise<void> {
  return shutdownAll()
}

/** 兼容包装：等同于 reinitializeAll */
async function reinitialize(): Promise<void> {
  return reinitializeAll()
}

/**
 * 绑定文档同步事件 + LSP 通知订阅。
 * ★ 文档事件透传 modelManager 给的 uri（取自 model.uri.toString()），绝不从 filePath 重算（陷阱3）。
 * ★ 阶段5：按 needsLsp + normalizeServerLanguage 路由，不再硬编码 rust。
 */
function bindEvents() {
  // ── 文档同步 ──
  on('document-opened', async ({ uri, language, version, content }: any) => {
    if (!needsLsp(language)) return // ★ 仅过滤非 LSP 语言，不再硬编码 rust

    // ★ 按需初始化该语言 server（若尚未；initPromise 去重并发）
    await ensureLanguageInitialized(language)

    const serverLang = normalizeServerLanguage(language)!
    const st = langStates[serverLang]
    if (!st?.initialized) {
      // initialize 失败/未就绪：入队待重放
      pendingDocuments.set(uri, { uri, language, version, content, opened: false })
      return
    }
    try {
      await lspApi.textDocumentDidOpen(uri, language, version, content)
      pendingDocuments.set(uri, { uri, language, version, content, opened: true })
    } catch (e) {
      console.warn(`[LSP:${serverLang}] didOpen 失败:`, e)
    }
  })

  on('document-changed', async ({ uri, version, content }: any) => {
    // ★ 无论是否就绪，都更新 pending 队列内最新内容（就绪后重放或直接转发）
    const pending = pendingDocuments.get(uri)
    if (pending) {
      pending.version = version
      pending.content = content
    }
    const serverLang = normalizeServerLanguage(languageOfUri(uri))
    if (!serverLang) return
    if (!langStates[serverLang]?.initialized) return
    try {
      await lspApi.textDocumentDidChange(uri, version, content)
    } catch (e) {
      console.warn(`[LSP:${serverLang}] didChange 失败:`, e)
    }
  })

  on('document-saved', async ({ uri }: any) => {
    const serverLang = normalizeServerLanguage(languageOfUri(uri))
    if (!serverLang || !langStates[serverLang]?.initialized) return
    try {
      await lspApi.textDocumentDidSave(uri)
    } catch (e) {
      console.warn(`[LSP:${serverLang}] didSave 失败:`, e)
    }
  })

  on('document-closed', async ({ uri }: any) => {
    pendingDocuments.delete(uri) // 同时清队列
    const serverLang = normalizeServerLanguage(languageOfUri(uri))
    if (!serverLang || !langStates[serverLang]?.initialized) return
    try {
      await lspApi.textDocumentDidClose(uri)
    } catch (e) {
      console.warn(`[LSP:${serverLang}] didClose 失败:`, e)
    }
    // 清除该文件 markers（owner 按语言）
    const model = findModelByUri(uri)
    if (model) monaco.editor.setModelMarkers(model, markerOwner(serverLang), [])
  })

  // 活跃文件切换（StructureView / ProblemsView / Breadcrumbs 跟随；未公开的设计文档 §5 携带 groupId）
  on('active-file-changed', ({ filePath, uri, groupId }: any) => {
    activeFilePath.value = filePath
    activeFileUri.value = uri
    activeGroupId.value = groupId ?? 0
  })

  // ── 诊断（聚合表跨语言共享；markers owner 按文档语言区分） ──
  unsubs.push(
    onPublishDiagnostics(({ uri, diagnostics }) => {
      // 更新聚合表
      const map = new Map(diagnosticsByUri.value)
      if (diagnostics.length === 0) {
        map.delete(uri)
      } else {
        map.set(uri, diagnostics)
      }
      diagnosticsByUri.value = map

      // 更新 Monaco markers（仅当该 model 已打开）
      const model = findModelByUri(uri)
      if (model) {
        // ★ owner 按文档语言区分，避免清错其他语言 markers
        const lang = languageOfUri(uri)
        const owner = markerOwner(normalizeServerLanguage(lang) ?? lang)
        const markers = diagnostics.map((d) => diagnosticToMarker(d))
        monaco.editor.setModelMarkers(model, owner, markers)
      }

      // 广播给 ProblemsView
      emit('problems-update', { diagnosticsByUri: map })

      // 诊断非空时自动打开 Problems 面板（默认 bottomLeft=terminal，否则 ProblemsView 不渲染）
      if (diagnostics.length > 0) {
        emitViewAction({ viewId: 'problems', action: 'open' })
      }
    }),
  )

  // ── 状态（按 languageId 路由到对应 langStates） ──
  unsubs.push(
    onLspStatusChanged(({ status: s, message, languageId, serverName }) => {
      if (!languageId) return // 阶段5 后端恒带 languageId；缺省（如 shutdown 全部广播）忽略
      const st = langStates[languageId]
      if (!st) return
      st.status = s
      // ★ 状态切换为 ready/idle/crashed/not_installed 时清空索引进度
      // 仅 indexing 状态下展示进度，其它状态一律清空（避免上次索引的残留百分比）
      if (s !== 'indexing') {
        indexingProgress.value = null
        emit('lsp-progress-update', { percentage: undefined, message: undefined })
      }
      emit('lsp-status-update', {
        label: serverName ?? serverLabel(languageId),
        active: s === 'ready' || s === 'indexing',
        status: s,
        message,
        languageId,
      })
    }),
  )

  // ── 索引进度（$/progress，仅 status==='indexing' 期间有效） ──
  unsubs.push(
    onProgress(({ value }: { token: string | number; value: any }) => {
      // value: { kind: 'begin' | 'report' | 'end', percentage?, message?, title? }
      if (!value || typeof value !== 'object') return
      if (value.kind === 'end') {
        // 索引结束：清空进度
        indexingProgress.value = null
        emit('lsp-progress-update', { percentage: undefined, message: undefined })
        return
      }
      if (value.kind === 'report' || value.kind === 'begin') {
        const payload = {
          percentage: typeof value.percentage === 'number' ? value.percentage : undefined,
          message: typeof value.message === 'string' ? value.message : undefined,
        }
        indexingProgress.value = payload
        emit('lsp-progress-update', payload)
      }
    }),
  )

  // ── window/showMessage（server 弹窗消息，转 toast 展示） ──
  // type: 1=Error, 2=Warning, 3=Info, 4=Log；serverName 为后端注入的消息来源
  unsubs.push(
    onShowMessage(({ type, message, serverName }: { type: 1 | 2 | 3 | 4; message: string; serverName?: string }) => {
      emit('lsp-show-message', { type, message, serverName })
    }),
  )

  // ── 响应 LspStatus 的状态请求（焦点 group 活跃文件对应 server） ──
  on('lsp-status-request', () => {
    const lang = activeFilePath.value ? inferLanguageFromPath(activeFilePath.value) : ''
    const sl = normalizeServerLanguage(lang)
    const st = sl ? langStates[sl] : undefined
    emit('lsp-status-update', {
      label: sl ? serverLabel(sl) : 'LSP',
      active: !!st && (st.status === 'ready' || st.status === 'indexing'),
      status: st?.status ?? 'idle',
      languageId: sl ?? undefined,
    })
    // 同步当前索引进度（避免 LspStatus 重挂后丢失已有百分比）
    const p = indexingProgress.value
    emit('lsp-progress-update', p ?? { percentage: undefined, message: undefined })
  })

  // ── 响应 ProblemsView 挂载时的诊断请求 ──
  // ProblemsView 挂载（onMounted 订阅 problems-update）可能晚于首次 publishDiagnostics，
  // 导致首次诊断丢失。挂载时主动请求，补发当前 diagnosticsByUri。
  on('problems-request', () => {
    emit('problems-update', { diagnosticsByUri: diagnosticsByUri.value })
  })
}

// ── Monaco Provider 桥接（per-language 注册，未公开的设计文档 §2.5） ──

/** 已注册 Provider 的 server 语言集合（替代阶段3 单一 providersRegistered 标志） */
const registeredLangs = new Set<string>()

/**
 * 每个语言的 server 初始化成功后注册其 Monaco Provider（由 ensureLanguageInitialized 调用）。
 * typescript server 同时注册 typescript + javascript（didOpen 发 'javascript'，
 * 但 server 复用 typescript instance，hover 等特性请求由后端按 uri 路由）。
 */
function registerMonacoProviders(language: string) {
  const serverLang = normalizeServerLanguage(language)
  if (!serverLang || registeredLangs.has(serverLang)) return
  registeredLangs.add(serverLang)

  // 跨文件跳转接线（全局一次）：standalone Monaco 默认对"目标非当前 model"的
  // 跳转静默无操作，见 useLspEditorOpener 模块头注释
  registerLspEditorOpener()

  // Monaco languageId：rust/typescript/javascript/html/css/json/vue/python（与 Monaco 内置 id 一致）
  const monacoLangs = serverLang === 'typescript' ? ['typescript', 'javascript'] : [serverLang]

  // 注意：各语言的 LanguageConfiguration（注释/括号/自动闭合）与 Monarch 高亮已迁移至
  // src/config/default-tokenizers.ts（tokenizers/{lang} 配置化，由 monaco-setup 的
  // loadTokenizers 注册），本函数不再 setLanguageConfiguration。

  for (const lang of monacoLangs) {
    // Hover
    monaco.languages.registerHoverProvider(lang, {
      provideHover(model, position) {
        if (!isReady(serverLang)) return null
        return lspApi
          .hover(model.uri.toString(), monacoToLspPosition(position))
          .then((hover) => {
            if (!hover) return null
            return {
              range: hover.range ? lspToMonacoRange(hover.range) : model.getFullModelRange(),
              contents: normalizeHoverContents(hover.contents),
            } as monaco.languages.Hover
          })
          .catch((e: any) => {
            console.warn(`[LSP:${serverLang}] hover 失败:`, e)
            return null
          })
      },
    })

    // Completion（用 word range 保证补全正确替换当前单词；triggerCharacters 按 §2.5）
    // rust-analyzer 默认触发符含 . : '（:: 路径补全需 : 触发），ts/js 含 . / " '
    monaco.languages.registerCompletionItemProvider(lang, {
      triggerCharacters:
        lang === 'typescript' || lang === 'javascript' ? ['.', '/', '"', "'"]
        : lang === 'rust' ? ['.', ':', "'"]
        : ['.'],
      provideCompletionItems(model, position) {
        if (!isReady(serverLang)) return null
        const word = model.getWordUntilPosition(position)
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        }
        return lspApi
          .completion(model.uri.toString(), monacoToLspPosition(position))
          .then((items) => {
            if (!items) return null
            return {
              suggestions: items.map((it) => toMonacoCompletionItem(it, range)),
            } as monaco.languages.CompletionList
          })
          .catch(() => null)
      },
    })

    // Definition（Ctrl+Click 跳转）
    monaco.languages.registerDefinitionProvider(lang, {
      provideDefinition(model, position) {
        if (!isReady(serverLang)) return null
        return lspApi
          .definition(model.uri.toString(), monacoToLspPosition(position))
          .then((loc) => toMonacoDefinitions(loc))
          .catch(() => null)
      },
    })

    // References（Shift+F12）
    monaco.languages.registerReferenceProvider(lang, {
      provideReferences(model, position) {
        if (!isReady(serverLang)) return null
        return lspApi
          .references(model.uri.toString(), monacoToLspPosition(position))
          .then((locs) => locs.map(toMonacoLocation))
          .catch(() => [])
      },
    })

    // Rename（F2）
    monaco.languages.registerRenameProvider(lang, {
      provideRenameEdits(model, position, newName) {
        if (!isReady(serverLang)) return null
        return lspApi
          .rename(model.uri.toString(), monacoToLspPosition(position), newName)
          .then((edit) => toMonacoWorkspaceEdit(edit))
          .catch(() => null)
      },
    })

    // Document Symbol（Outline，供 StructureView / Breadcrumbs 复用 / Ctrl+Shift+O）
    monaco.languages.registerDocumentSymbolProvider(lang, {
      provideDocumentSymbols(model) {
        if (!isReady(serverLang)) return null
        return lspClient
          .documentSymbol(model.uri.toString())
          .then((symbols) => toMonacoDocumentSymbols(symbols))
          .catch(() => [])
      },
    })

    // Formatting（Shift+Alt+F）
    monaco.languages.registerDocumentFormattingEditProvider(lang, {
      provideDocumentFormattingEdits(model) {
        if (!isReady(serverLang)) return null
        const options = {
          tabSize: model.getOptions().tabSize,
          insertSpaces: model.getOptions().insertSpaces,
        }
        return lspApi
          .formatting(model.uri.toString(), options)
          .then((edits) =>
            edits.map((e) => ({
              range: lspToMonacoRange(e.range),
              text: e.newText,
            })),
          )
          .catch(() => [])
      },
    })

    // Signature Help（函数参数提示）
    monaco.languages.registerSignatureHelpProvider(lang, {
      signatureHelpTriggerCharacters: ['(', ','],
      provideSignatureHelp(model, position) {
        if (!isReady(serverLang)) return null
        return lspApi
          .signatureHelp(model.uri.toString(), monacoToLspPosition(position))
          .then(
            (help) =>
              (help ? { value: toMonacoSignatureHelp(help), dispose: () => {} } : null) as any,
          )
          .catch(() => null)
      },
    })

    // Code Action（快速修复 / 重构，Ctrl+. 或灯泡图标）
    monaco.languages.registerCodeActionProvider(lang, {
      provideCodeActions(model, range, context) {
        if (!isReady(serverLang)) return null
        // Monaco range（1-based）→ LSP range（0-based）
        // Monaco context（{markers, trigger}）→ LSP context（{diagnostics, only}）
        //   - markers（IMarkerData[]）→ diagnostics（Diagnostic[]，逆转换）
        //   - trigger 字段 LSP 不识别，丢弃
        //   - only 字段 Monaco 未提供，传 null（表示不限制 CodeAction 类型）
        const lspContext = {
          diagnostics: (context.markers ?? []).map((m) => markerToDiagnostic(m)),
          only: null as string[] | null,
        }
        return lspApi
          .codeAction(model.uri.toString(), monacoToLspRange(range), lspContext)
          .then(
            (actions): monaco.languages.CodeActionList => ({
              actions: (actions ?? []).map(toMonacoCodeAction),
              dispose: () => {},
            }),
          )
          .catch((e: any) => {
            console.warn(`[LSP:${serverLang}] codeAction 失败:`, e)
            return { actions: [], dispose: () => {} }
          })
      },
    })

    // Inlay Hint（类型提示 / 参数名提示，编辑器内嵌）
    monaco.languages.registerInlayHintsProvider(lang, {
      provideInlayHints(model, range) {
        if (!isReady(serverLang)) return null
        // Monaco range（1-based）→ LSP range（0-based）
        return lspApi
          .inlayHint(model.uri.toString(), monacoToLspRange(range))
          .then(
            (hints): monaco.languages.InlayHintList => ({
              hints: (hints ?? []).map(toMonacoInlayHint),
              dispose: () => {},
            }),
          )
          .catch((e: any) => {
            console.warn(`[LSP:${serverLang}] inlayHint 失败:`, e)
            return { hints: [], dispose: () => {} }
          })
      },
      // 解析 InlayHint 完整内容（延迟加载 tooltip 等）
      // Monaco 调用此方法以获取 hint 的完整数据；RA 通常 resolveProvider: true
      async resolveInlayHint(hint: monaco.languages.InlayHint, _token: monaco.CancellationToken) {
        if (!isReady(serverLang)) return hint
        try {
          const resolved = await lspApi.inlayHintResolve(hint)
          return resolved ? toMonacoInlayHint(resolved) : hint
        } catch (e) {
          console.warn(`[LSP:${serverLang}] inlayHintResolve 失败:`, e)
          return hint
        }
      },
    })
  }
}

// ── 转换辅助 ──

function normalizeHoverContents(contents: any): monaco.IMarkdownString[] {
  // LSP contents: MarkupString | MarkedString | MarkedString[]
  if (typeof contents === 'string') return [{ value: contents }]
  if (Array.isArray(contents)) {
    return contents.map((c) =>
      typeof c === 'string' ? { value: c } : { value: c.value, isTrusted: true },
    )
  }
  return [{ value: contents.value ?? '', isTrusted: true }]
}

function toMonacoCompletionItem(
  item: any,
  range: monaco.IRange,
): monaco.languages.CompletionItem {
  return {
    label: item.label,
    kind: item.kind ? mapCompletionKind(item.kind) : monaco.languages.CompletionItemKind.Text,
    detail: item.detail,
    documentation: item.documentation
      ? typeof item.documentation === 'string'
        ? item.documentation
        : { value: item.documentation.value, isTrusted: true }
      : undefined,
    insertText: item.insertText ?? item.label,
    insertTextRules:
      item.insertTextFormat === 2
        ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
        : 0,
    range, // 当前单词范围，保证补全正确替换/插入
  }
}

function mapCompletionKind(kind: number): monaco.languages.CompletionItemKind {
  // LSP CompletionItemKind 与 Monaco 数值定义基本一致，直接用
  return kind as monaco.languages.CompletionItemKind
}

function toMonacoDefinitions(loc: any): monaco.languages.Definition {
  if (!loc) return []
  if (Array.isArray(loc)) return loc.map(toMonacoLocation)
  return [toMonacoLocation(loc)]
}

function toMonacoLocation(loc: any): monaco.languages.Location {
  return {
    uri: monaco.Uri.parse(loc.uri),
    range: lspToMonacoRange(loc.range),
  }
}

function toMonacoWorkspaceEdit(edit: any): monaco.languages.WorkspaceEdit {
  const edits: monaco.languages.IWorkspaceTextEdit[] = []
  // 处理 LSP WorkspaceEdit 的两种形式：
  //   1. changes: { [uri]: TextEdit[] } — 旧格式，按文件分组的文本编辑
  //   2. documentChanges: TextDocumentEdit[] | CreateFile | RenameFile | DeleteFile — 新格式
  //      其中 TextDocumentEdit 形如 { textDocument: { uri, version }, edits: TextEdit[] }
  // 优先使用 documentChanges（更完整），fallback 到 changes
  if (edit?.documentChanges && Array.isArray(edit.documentChanges)) {
    for (const change of edit.documentChanges) {
      // 仅处理 TextDocumentEdit 类型（kind 字段空），跳过 CreateFile/RenameFile/DeleteFile（Monaco 不支持）
      if (change.kind) {
        // CreateFile / RenameFile / DeleteFile 类型：Monaco WorkspaceEdit 不直接支持
        // 可通过 command 方式处理，但当前 LSP Provider 链路不传递资源操作，跳过
        continue
      }
      if (!change.textDocument?.uri || !Array.isArray(change.edits)) continue
      const uri = change.textDocument.uri
      for (const te of change.edits) {
        edits.push({
          resource: monaco.Uri.parse(uri),
          textEdit: { range: lspToMonacoRange(te.range), text: te.newText },
          versionId: change.textDocument.version,
        })
      }
    }
  } else if (edit?.changes) {
    for (const [uri, textEdits] of Object.entries(edit.changes)) {
      for (const te of textEdits as any[]) {
        edits.push({
          resource: monaco.Uri.parse(uri),
          textEdit: { range: lspToMonacoRange(te.range), text: te.newText },
          versionId: undefined,
        })
      }
    }
  }
  return { edits }
}

/** 入参须已经 toDocumentSymbols 归一（range/selectionRange 必有） */
function toMonacoDocumentSymbols(symbols: DocumentSymbol[]): monaco.languages.DocumentSymbol[] {
  return symbols.map((s) => ({
    name: s.name,
    detail: s.detail ?? '',
    kind: s.kind as monaco.languages.SymbolKind,
    range: lspToMonacoRange(s.range),
    selectionRange: lspToMonacoRange(s.selectionRange),
    children: s.children ? toMonacoDocumentSymbols(s.children) : undefined,
    tags: [],
  }))
}

function toMonacoSignatureHelp(help: any): monaco.languages.SignatureHelp {
  return {
    signatures: (help.signatures ?? []).map((s: any) => ({
      label: s.label,
      documentation: s.documentation,
      parameters: (s.parameters ?? []).map((p: any) => ({
        label: p.label,
        documentation: p.documentation,
      })),
    })),
    activeSignature: help.activeSignature ?? 0,
    activeParameter: help.activeParameter ?? 0,
  }
}

/**
 * LSP CodeAction → Monaco CodeAction。
 * 字段对应关系：
 * - title / kind / isPreferred / disabled 直传
 * - edit 复用 toMonacoWorkspaceEdit（已处理 changes 形式）
 * - command：LSP { command, title, arguments } → Monaco { id, title, arguments }
 * - diagnostics：LSP Diagnostic → Monaco IMarkerData（复用 diagnosticToMarker）
 */
function toMonacoCodeAction(action: any): monaco.languages.CodeAction {
  return {
    title: action.title,
    kind: action.kind,
    isPreferred: action.isPreferred,
    disabled: action.disabled,
    edit: action.edit ? toMonacoWorkspaceEdit(action.edit) : undefined,
    command: action.command ? toMonacoCommand(action.command) : undefined,
    diagnostics: Array.isArray(action.diagnostics)
      ? action.diagnostics.map((d: any) => diagnosticToMarker(d))
      : undefined,
  }
}

/** LSP Command { command, title, arguments } → Monaco Command { id, title, arguments } */
function toMonacoCommand(cmd: any): monaco.languages.Command {
  return {
    id: cmd.command,
    title: cmd.title,
    arguments: cmd.arguments,
  }
}

/**
 * LSP InlayHint → Monaco InlayHint。
 * - position：LSP 0-based Position → Monaco 1-based IPosition
 * - kind：数值兼容（1=Type, 2=Parameter），LSP 与 Monaco 枚举值一致
 * - label：字符串直传；分段标签需转换各 part 的 tooltip / command / location
 * - tooltip：LSP MarkupContent { value, kind } → Monaco IMarkdownString { value, isTrusted }
 * - textEdits：LSP { range, newText } → Monaco { range, text }
 */
function toMonacoInlayHint(hint: any): monaco.languages.InlayHint {
  return {
    label:
      typeof hint.label === 'string'
        ? hint.label
        : Array.isArray(hint.label)
          ? hint.label.map(toMonacoInlayHintLabelPart)
          : hint.label,
    position: lspToMonacoPosition(hint.position),
    kind: hint.kind,
    paddingLeft: hint.paddingLeft,
    paddingRight: hint.paddingRight,
    tooltip: hint.tooltip != null ? toMonacoMarkdownOrString(hint.tooltip) : undefined,
    textEdits: Array.isArray(hint.textEdits)
      ? hint.textEdits.map((te: any) => ({
          range: lspToMonacoRange(te.range),
          text: te.newText,
        }))
      : undefined,
  }
}

/** LSP InlayHintLabelPart → Monaco InlayHintLabelPart（转换 command / location / tooltip） */
function toMonacoInlayHintLabelPart(part: any): monaco.languages.InlayHintLabelPart {
  return {
    label: part.label,
    tooltip: part.tooltip != null ? toMonacoMarkdownOrString(part.tooltip) : undefined,
    command: part.command ? toMonacoCommand(part.command) : undefined,
    location: part.location ? toMonacoLocation(part.location) : undefined,
  }
}

/**
 * LSP tooltip（string | MarkupContent { value, kind }）→ Monaco tooltip（string | IMarkdownString）。
 * MarkupContent 转 IMarkdownString，字符串原样返回。
 */
function toMonacoMarkdownOrString(tooltip: any): string | monaco.IMarkdownString {
  if (typeof tooltip === 'string') return tooltip
  // MarkupContent
  return { value: tooltip.value ?? '', isTrusted: true }
}

// ── 对外导出（单例） ──

export const lspClient = {
  // ── 生命周期（阶段5 多语言） ──
  ensureLanguageInitialized,
  shutdownLanguage,
  shutdownAll,
  reinitializeAll,
  /** 兼容包装：按当前打开文档的语言集合按需 initialize（App.vue 阶段5适配前保持旧签名） */
  initialize,
  /** 兼容包装：等同于 shutdownAll */
  shutdown,
  /** 兼容包装：等同于 reinitializeAll */
  reinitialize,
  bindEvents,

  /**
   * 某语言 server 是否可用；缺省取焦点 group 活跃文件语言。
   * 语义较阶段3 放宽：initialized 且 status 为 ready 或 indexing 即视为可用。
   */
  isReady,
  /** 某语言 server 状态；缺省取焦点活跃文件语言（无活跃文件/非 LSP 语言返回 'idle'） */
  getStatus: (language?: string): LspStatus => {
    const lang =
      language ?? (activeFilePath.value ? inferLanguageFromPath(activeFilePath.value) : '')
    const sl = normalizeServerLanguage(lang)
    return (sl && langStates[sl]?.status) || 'idle'
  },
  /** 某语言 server capabilities；缺省取焦点活跃文件语言 */
  getCapabilities: (language?: string) => {
    const lang =
      language ?? (activeFilePath.value ? inferLanguageFromPath(activeFilePath.value) : '')
    const sl = normalizeServerLanguage(lang)
    return sl ? (langStates[sl]?.capabilities ?? null) : null
  },
  /** 多语言状态 map（LspStatus 多语言聚合用，未公开的设计文档 §7.2） */
  getLangStates: () => langStates,
  getActiveFileUri: () => activeFileUri.value,
  getActiveFilePath: () => activeFilePath.value,
  getActiveGroupId: () => activeGroupId.value,
  getDiagnosticsByUri: () => diagnosticsByUri.value,

  // ── 特性请求（签名不变，后端按 uri 路由到对应语言 server） ──

  /** 悬停 */
  hover: (uri: string, position: monaco.Position) =>
    lspApi.hover(uri, monacoToLspPosition(position)),

  /** 补全 */
  completion: (uri: string, position: monaco.Position) =>
    lspApi.completion(uri, monacoToLspPosition(position)),

  /** 定义跳转 */
  definition: (uri: string, position: monaco.Position) =>
    lspApi.definition(uri, monacoToLspPosition(position)),

  /** 引用 */
  references: (uri: string, position: monaco.Position, includeDeclaration = true) =>
    lspApi.references(uri, monacoToLspPosition(position), includeDeclaration),

  /** 文档符号（StructureView / Breadcrumbs 用；扁平/嵌套两种响应形态已归一为嵌套 DocumentSymbol[]） */
  documentSymbol: (uri: string): Promise<DocumentSymbol[]> =>
    lspApi.documentSymbol(uri).then(toDocumentSymbols),

  /** 重命名 */
  rename: (uri: string, position: monaco.Position, newName: string) =>
    lspApi.rename(uri, monacoToLspPosition(position), newName),

  /** 格式化 */
  formatting: (uri: string, options: any) => lspApi.formatting(uri, options),
}
