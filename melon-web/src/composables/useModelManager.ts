import { ref, computed, shallowRef, nextTick, watch } from 'vue'
import * as monaco from 'monaco-editor'
import { fsApi, textPreviewRejectReason, downloadFile, saveFile } from '@/api/fs'
import { workspaceApi } from '@/api/workspace'
import { emit, on } from '@/composables/useEventBus'
import { setContext } from '@/composables/useContextKeys'
import { inferLanguageFromPath } from '@/utils/language'
import {
  groups as editorGroups,
  activeGroupId as activeEditorGroupId,
  switchModelInGroup,
  resetGroups,
} from '@/composables/useEditorGroups'

export interface ViewData {
  tabId: string
  viewId: string
  /**
   * 占位标记：openTab 先同步写入最小条目（不变量：activeTabId 有值 ⇒ tabDataMap
   * 必有条目），editor tab 需等 readFile/documentOpened 完成后才覆写完整字段。
   * 窗口期内消费方拿到 loading=true 的最小数据（params 透传），字段以最终覆写为准。
   */
  loading?: boolean
  [key: string]: any
}

export type UnsavedChoice = 'save' | 'dontSave' | 'cancel'
export type ExternalChangeChoice = 'reload' | 'keep'

export const unsavedDialogState = ref<{
  visible: boolean
  filePath: string
  fileName: string
  resolve: ((choice: UnsavedChoice) => void) | null
}>({
  visible: false,
  filePath: '',
  fileName: '',
  resolve: null,
})

export const externalChangeDialogState = ref<{
  visible: boolean
  filePath: string
  fileName: string
  resolve: ((choice: ExternalChangeChoice) => void) | null
}>({
  visible: false,
  filePath: '',
  fileName: '',
  resolve: null,
})

interface ModelEntry {
  model: monaco.editor.ITextModel
  version: number
  documentId: string
  language: string
  filePath: string
  savedContent: string
  encoding: string
  hadReplacements?: boolean
  /** 上次落盘形态带 BOM（保存时据此决定是否前置 \uFEFF，见 {@link bomForEncoding}） */
  hadBom?: boolean
  /** 打开/上次保存时的 modified（saveFile expect 防覆盖外部修改） */
  modified?: number
  /** 打开/上次保存时的落盘字节数（expect.size 用字节口径——JS 字符数≠字节数） */
  diskSize?: number
  // 标记当前文件正在由 IDE 自身保存（保存进行中或刚完成）。
  // OS 文件监听器无法区分"IDE 保存"与"外部修改"，会为自身保存的写盘也发送 modify 事件。
  // 此标志用于在 handleExternalChange 中抑制自身保存的回声事件，避免误弹"外部修改"对话框。
  selfSaving?: boolean
}

/**
 * BOM 跟随目标编码（而非独立携带）——换目标编码时按编码能力重新决策，
 * 不盲目沿用原文件的 hadBom（否则 GBK+BOM 病态组合会因 U+FEFF 在 GBK
 * 不可表示被后端 -32022 拒存）：
 * - utf-8：沿用 hadBom（保留文件的 BOM 偏好；\uFEFF 落盘即 EF BB BF）
 * - utf-16le/be：强制前置（无 BOM 的 UTF-16 消费方无法判字节序）
 * - 其他（gbk/gb18030/big5/…）：不前置——无 BOM 惯例；gbk 下 U+FEFF
 *   不可表示（-32022），gb18030 四字节区虽可编码但落盘是普通字符非 BOM 标记
 */
function bomForEncoding(encoding: string | undefined, hadBom?: boolean): boolean {
  const enc = (encoding || 'utf-8').toLowerCase().replace('_', '-')
  if (enc === 'utf-16le' || enc === 'utf-16be') return true
  if (enc === 'utf-8' || enc === 'utf8') return hadBom === true
  return false
}

function debounce<T extends (...args: any[]) => void>(fn: T, delay: number): (...args: Parameters<T>) => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  return (...args: Parameters<T>) => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => fn(...args), delay)
  }
}

function filePathToUri(filePath: string): monaco.Uri {
  // Windows 路径 /E:/project/file.rs → E:/project/file.rs
  const cleanPath = filePath.replace(/^\//, '')
  return monaco.Uri.file(cleanPath)
}

function formatEncodingLabel(encoding: string): string {
  const map: Record<string, string> = {
    'utf-8': 'UTF-8',
    gbk: 'GBK',
    gb18030: 'GB18030',
    big5: 'Big5',
  }
  return map[encoding.toLowerCase()] || encoding.toUpperCase()
}

// ── 模块级状态栏广播（供 useEditorGroups 在焦点 group 切换活跃文件时复用）──

function emitEncodingUpdate(entry: Pick<ModelEntry, 'encoding' | 'hadReplacements'> | null) {
  emit('file-encoding-update', {
    encoding: entry ? formatEncodingLabel(entry.encoding) : 'UTF-8',
    rawEncoding: entry?.encoding || 'utf-8',
    hadReplacements: entry?.hadReplacements || false,
  })
}

/** 广播活跃文件的语言模式与文件编码（原 switchModel 内联逻辑，阶段5 提取供分屏复用） */
export function emitActiveFileStatus(
  entry: Pick<ModelEntry, 'language' | 'encoding' | 'hadReplacements'>,
): void {
  emit('language-mode-update', { language: entry.language })
  emitEncodingUpdate(entry)
}

export function useModelManager() {
  // ── Tab 数据映射 ──
  const tabDataMap = shallowRef(new Map<string, ViewData>())

  // ── 当前激活状态 ──
  const activeTabId = ref<string | null>(null)
  const activeViewId = computed(() => {
    if (!activeTabId.value) return null
    return tabDataMap.value.get(activeTabId.value)?.viewId || null
  })

  // 上下文键 activeTabDirty 持续接线（phase15 15A）：权威数据源是 tabDataMap
  // （MainTab.modified 非实时源，未公开的设计文档 §3）；watch 同时覆盖 setTabModified
  // 变更与激活 tab 切换两条路径（tabDataMap 为 shallowRef，每次变更整表替换触发）。
  watch(
    () => tabDataMap.value.get(activeTabId.value ?? '')?.modified === true,
    (dirty) => setContext('activeTabDirty', dirty),
    { immediate: true },
  )

  // ── Editor 专属：Monaco Model 池（跨 group 共享，同文件两 group 复用同一 model）──
  const modelPool = new Map<string, ModelEntry>()
  // 阶段5：editorInstance 单例已移除，editor 实例由 useEditorGroups 按 group 管理
  let isSwitchingModel = false

  on('file-encoding-action', async (payload: { action?: string; encoding?: string }) => {
    if (!payload.encoding) return
    if (payload.action === 'reopen') {
      await reopenActiveWithEncoding(payload.encoding)
      return
    }
    if (payload.action === 'save') {
      await saveActiveWithEncoding(payload.encoding)
    }
  })

  function syncTabEncoding(filePath: string, entry: ModelEntry) {
    let changed = false
    const newMap = new Map(tabDataMap.value)
    for (const [tabId, data] of newMap.entries()) {
      if (data.filePath === filePath) {
        newMap.set(tabId, {
          ...data,
          encoding: entry.encoding,
          hadReplacements: entry.hadReplacements,
        })
        changed = true
      }
    }
    if (changed) tabDataMap.value = newMap
  }

  function getViewData(viewId: string): ViewData | null {
    if (activeTabId.value) {
      const data = tabDataMap.value.get(activeTabId.value)
      if (data?.viewId === viewId) return data
    }
    for (const [_, data] of [...tabDataMap.value.entries()].reverse()) {
      if (data.viewId === viewId) return data
    }
    return null
  }

  function registerTab(tabId: string, viewId: string, params: Record<string, any> = {}): void {
    if (tabDataMap.value.has(tabId)) return
    upsertTabData({ tabId, viewId, ...params })
  }

  /** 写入/覆写单条 tab 数据（shallowRef 整表替换以触发响应式） */
  function upsertTabData(data: ViewData): void {
    const newMap = new Map(tabDataMap.value)
    newMap.set(data.tabId, data)
    tabDataMap.value = newMap
  }

  /** 删除单条 tab 数据（不存在时 no-op，不触发无谓的整表替换） */
  function deleteTabData(tabId: string): void {
    if (!tabDataMap.value.has(tabId)) return
    const newMap = new Map(tabDataMap.value)
    newMap.delete(tabId)
    tabDataMap.value = newMap
  }

  async function openTab(tabId: string, viewId: string, params: Record<string, any>): Promise<void> {
    // ★ 不变量修复：activeTabId 置位的同时同步写入占位条目——保证
    //   "activeTabId 有值 ⇒ tabDataMap.get(activeTabId) 必有条目"在 editor tab
    //   readFile/documentOpened 的网络窗口内也成立（此前窗口期查询得 null：
    //   activeViewId 闪空、saveActive 静默 no-op、面板定位误判非文件 tab）。
    //   占位 = 已有条目合并 params + loading 标记；加载完成后覆写完整字段。
    upsertTabData({ ...(tabDataMap.value.get(tabId) || {}), tabId, viewId, ...params, loading: true })
    // ★ 修复：先设 activeTabId，使 MainView 的 activeViewId 立即更新到 editor（v-show 显示 editor view，
    // 容器有尺寸），再 openEditorTab（其内部 switchModel setModel 时容器已可见）。
    // 否则 openEditorTab 的 switchModel 在 activeTabId 设值前执行，editor view v-show:hidden（0x0 容器），
    // Monaco setModel 在 display:none 容器渲染死循环卡死主线程。
    activeTabId.value = tabId
    try {
      if (viewId === 'editor') {
        await openEditorTab(tabId, params)
      } else {
        // 占位条目已含 params 透传；文件类预览 tab 补登记后端文档并回填 documentId
        // ★ 文件类预览 tab（md/html 等）也向后端登记文档，使 per-workspace state
        //   持久化包含它们；否则切换工作区再回来时 getOpenDocuments 不返回这些
        //   文件，恢复循环不会为其建 tab（后端 handle_document_opened 幂等，
        //   恢复路径再次调用安全）。非文件视图（无 filePath）不登记。
        if (params.filePath) {
          try {
            const { documentId } = await workspaceApi.documentOpened(
              params.filePath,
              params.language || inferLanguageFromPath(params.filePath),
            )
            // 回填前确认 tab 未在 documentOpened 等待期间被关闭
            const data = tabDataMap.value.get(tabId)
            if (data) upsertTabData({ ...data, documentId, loading: false })
          } catch (err) {
            console.error('[ModelManager] documentOpened failed for preview tab:', err)
            // 登记失败不阻塞 tab 打开（预览视图内容加载不依赖后端文档状态）
            const data = tabDataMap.value.get(tabId)
            if (data) upsertTabData({ ...data, loading: false })
          }
        } else {
          const data = tabDataMap.value.get(tabId)
          if (data) upsertTabData({ ...data, loading: false })
        }
      }
    } catch (err) {
      // 失败回滚：删除占位条目并回退激活态（与 App.vue handleMainTabAction 失败时
      // tabs.splice + activeTabId=null 对称；占位登记引入前条目从未写入无需清理，
      // 引入后不清就会留僵尸条目）。回滚后向上抛，由 App 侧移除 mainTab。
      deleteTabData(tabId)
      if (activeTabId.value === tabId) activeTabId.value = null
      throw err
    }
  }

  function activateTab(tabId: string): void {
    activeTabId.value = tabId
    const data = tabDataMap.value.get(tabId)
    if (!data) return

    if (data.viewId === 'editor' && data.filePath) {
      switchModel(data.filePath)
    }
  }

  async function closeTab(tabId: string): Promise<boolean> {
    const data = tabDataMap.value.get(tabId)
    if (!data) return true

    if (data.viewId === 'editor' && data.filePath) {
      const canClose = await closeEditorTab(data.filePath)
      if (!canClose) return false
    } else if (data.modified) {
      // 关闭非 editor 的未保存 tab：先激活以确保视图组件拿到正确的 props
      if (activeTabId.value !== tabId) {
        activeTabId.value = tabId
      }

      const fileName = data.title || data.filePath?.split(/[\\/]/).pop() || '未命名'
      const choice = await new Promise<UnsavedChoice>((resolve) => {
        unsavedDialogState.value = {
          visible: true,
          filePath: data.filePath || '',
          fileName,
          resolve,
        }
      })
      unsavedDialogState.value.visible = false
      unsavedDialogState.value.resolve = null

      if (choice === 'cancel') {
        return false
      }
      if (choice === 'save') {
        emit('panel-action', { panel: 'main', viewId: data.viewId, actionId: 'save', tabId: data.tabId })
      }
      // 'dontSave' → 直接关闭
    }

    // ★ 文件类预览 tab（md/html 等）对称关闭后端登记的文档
    //   （openTab 非 editor 分支登记的 documentId；后端持久化时移除该文档）
    if (data.viewId !== 'editor' && data.documentId) {
      try {
        await workspaceApi.documentClosed(data.documentId)
      } catch (err) {
        console.error('[ModelManager] documentClosed failed for preview tab:', err)
        // 后端关闭失败仍继续清理前端资源，避免 tab 无法关闭
      }
    }

    deleteTabData(tabId)
    return true
  }

  async function closeAllTabs(): Promise<boolean> {
    const tabIds = [...tabDataMap.value.keys()]
    for (const tabId of tabIds) {
      const canClose = await closeTab(tabId)
      if (!canClose) return false
    }
    return true
  }

  function reset(): void {
    // 释放所有 Monaco model
    for (const entry of modelPool.values()) {
      entry.model.dispose()
    }
    modelPool.clear()

    // 重置所有 editor group（置空 model、收起到单 group；editor 实例由 useEditorGroups 管理）
    resetGroups()

    // 清空 tab 数据
    tabDataMap.value = new Map()
    activeTabId.value = null
  }

  /**
   * 工作区切换收尾（选择性重置——会话/工具 tab 保留）：
   * 对项目绑定 tab（文件 editor/预览、flow）逐个**前端移除**——
   * - editor：释放 Monaco model（不保存、不弹确认——未保存确认由调用方
   *   App.vue 汇总弹一次）；
   * - 不发 documentClosed：后端 per-workspace 状态保留该项目的打开文档
   *   清单，切回该项目时 tab 照常恢复（与 reset() 整表清空同语义）；
   * - 分屏重置（editor tab 恒在关闭集内）。
   * 保留集（water-chat/ai-assistant/settings 等无 filePath 非 flow 的 tab）
   * 的 tabDataMap 条目原样保留——MainView 的 activeViewId 推导依赖它。
   */
  function resetForWorkspaceSwitch(closeIds: string[]): void {
    for (const tabId of closeIds) {
      const data = tabDataMap.value.get(tabId)
      if (data?.viewId === 'editor' && data.filePath) {
        const entry = modelPool.get(data.filePath)
        if (entry) {
          entry.model.dispose()
          modelPool.delete(data.filePath)
        }
      }
      tabDataMap.value.delete(tabId)
    }
    resetGroups()
    if (activeTabId.value && !tabDataMap.value.has(activeTabId.value)) {
      activeTabId.value = null
    }
  }

  async function saveActive(): Promise<boolean> {
    const data = activeTabId.value ? tabDataMap.value.get(activeTabId.value) : null
    if (!data) {
      // Ctrl+S 在无激活 tab 时按下：合法场景（欢迎页/空工作区），仅 debug 日志
      console.debug('[ModelManager] saveActive: no active tab data, activeTabId =', activeTabId.value)
      return false
    }

    if (data.viewId === 'editor' && data.filePath) {
      return saveEditorFile(data.filePath)
    }

    // 非 editor 的可编辑视图通过 panel-action 自行保存
    emit('panel-action', { panel: 'main', viewId: data.viewId, actionId: 'save', tabId: data.tabId })
    return true
  }

  // ── Editor 专属方法 ──

  /** setModel 切换保护开关（供 useEditorGroups.switchModelInGroup 在 setModel 期间抑制内容变更回调） */
  function setModelSwitching(v: boolean): void {
    isSwitchingModel = v
  }

  /** 查询当前是否处于 setModel 切换中（供 useEditorGroups 的 cursor handler 抑制光标回调） */
  function isModelSwitching(): boolean {
    return isSwitchingModel
  }

  async function openEditorTab(tabId: string, params: Record<string, any>) {
    const { filePath, language } = params
    let entry = modelPool.get(filePath)
    // 本次调用新建的 model（池命中复用时为 false）：加载窗口内 tab 被关闭的
    // 取消路径据此决定是否释放（复用的 model 可能仍被其他场景引用，不能动）
    let createdHere = false
    if (!entry) {
      // 预览预检（PR #332 模式 + 未公开的设计文档 §14.3 20MiB 打开模式阈值）：
      // ≤20MiB 进编辑器；>20MiB 无缝重定向到只读查看器（§14.4——不读取
      // 完整文件、不创建 Monaco model、不启动 LSP）；二进制扩展名在读取前
      // 拦截。stat 失败不拦（后端 readChunk/includeStat 兜底双保险）。
      let previewReject: string | null = null
      let fileSize: number | undefined
      try {
        const st: any = await fsApi.stat(filePath)
        fileSize = st?.size
        previewReject = textPreviewRejectReason(filePath, fileSize)
      } catch {
        /* stat 不可用不阻断（后端兜底双保险） */
      }
      if (previewReject) {
        // P1-5：仅"超尺寸"重定向到只读查看器——二进制扩展名的拒绝保留错误
        // （重定向 25MiB 的 .zip 进查看器只会渲染乱码）
        const isSizeReject =
          typeof fileSize === 'number' && fileSize > 20 * 1024 * 1024 && !previewReject.includes('二进制文件')
        if (isSizeReject) {
          // P1-6：取消护栏——await stat 窗口期内 tab 可能已被关闭（与下方主路径同款）
          if (!tabDataMap.value.has(tabId)) return
          upsertTabData({ tabId, viewId: 'text-readonly', ...params, loading: false })
          activeTabId.value = tabId
          return
        }
        throw new Error(previewReject)
      }

      // 分块读取 + 编码识别（未公开的设计文档 §14.3：downloadFile 首块 includeStat
      // 返回 encoding/bom/encodingSource；后续块 expect 防版本漂移）
      const dl = await downloadFile(filePath)
      const detectedEncoding = dl.encoding || 'utf-8'
      const hadBom = dl.bom === true

      // 解码安全（未公开的设计文档 §7.3/§14.3）：fatal 试解失败 → 二进制拒开；
      // 宽松解码产生 U+FFFD → 编码检测错误，禁直接保存（防替换符写回毁原文件）
      let content: string
      let hadReplacements = false
      try {
        content = new TextDecoder(detectedEncoding, { fatal: true }).decode(dl.bytes)
      } catch {
        try {
          content = new TextDecoder(detectedEncoding).decode(dl.bytes)
          hadReplacements = content.includes('\uFFFD')
        } catch {
          throw new Error(`检测到二进制内容,已阻止以文本方式打开: ${filePath}`)
        }
        if (content.slice(0, 8192).includes('\0')) {
          throw new Error(`检测到二进制内容,已阻止以文本方式打开: ${filePath}`)
        }
      }
      // NUL 防御（保留既有：fatal 成功但内容含 NUL）
      if (!hadReplacements && content.slice(0, 8192).includes('\0')) {
        throw new Error(`检测到二进制内容,已阻止以文本方式打开: ${filePath}`)
      }

      const uri = filePathToUri(filePath)
      let model = monaco.editor.getModel(uri)
      if (model) {
        model.setValue(content)
      } else {
        model = monaco.editor.createModel(content, language || inferLanguageFromPath(filePath), uri)
      }
      const resolvedLanguage = language || inferLanguageFromPath(filePath)
      const { documentId } = await workspaceApi.documentOpened(filePath, resolvedLanguage, content)
      entry = {
        model,
        version: 0,
        documentId,
        language: resolvedLanguage,
        filePath,
        savedContent: content,
        encoding: detectedEncoding,
        hadReplacements,
        hadBom,
        modified: dl.modified,
        diskSize: dl.size,
      }
      modelPool.set(filePath, entry)
      createdHere = true
      // ★ LSP 文档同步：广播 document-opened，uri 取自 model.uri.toString()（权威 URI，陷阱3）
      emit('document-opened', {
        filePath,
        uri: entry.model.uri.toString(),
        language: entry.language,
        version: entry.version,
        content: entry.model.getValue(),
      })
    }
    // ★ 取消护栏：readFile/documentOpened 等待期间 tab 可能已被关闭——
    //   closeTab 对池内尚无 entry 的 editor tab 直接放行（closeEditorTab 池未命中
    //   return true）并删除占位条目，此后完成的开辟若照写 tabDataMap 会留下
    //   tab 条上已不存在的僵尸条目（model 与后端文档随之泄漏）。条目已不在则
    //   放弃写入；本次新建的 model 从未被挂到任何 group（switchModelInGroup 对
    //   池外路径 no-op），可安全 dispose 并补 documentClosed 与 LSP 广播对称。
    if (!tabDataMap.value.has(tabId)) {
      if (createdHere) {
        emit('document-closed', { filePath, uri: entry.model.uri.toString() })
        entry.model.dispose()
        modelPool.delete(filePath)
        try {
          await workspaceApi.documentClosed(entry.documentId)
        } catch (err) {
          console.error('[ModelManager] documentClosed failed on cancelled open:', err)
        }
      }
      return
    }
    upsertTabData({
      tabId,
      viewId: 'editor',
      filePath,
      language: entry.language,
      documentId: entry.documentId,
      encoding: entry.encoding,
      hadReplacements: entry.hadReplacements,
      loading: false,
      // 透传可选跳转位置（搜索结果/诊断/trace 跳转点击打开时携带；LSP 0基→Monaco 1基在调用点转换）
      ...(params.lineNumber ? { lineNumber: params.lineNumber } : {}),
      ...(params.column ? { column: params.column } : {}),
    })
    // ★ 修复：switchModel 延迟到 nextTick（等 Vue flush 完成 DOM 更新：
    //   activeViewId 经 tabDataMap 更新到 editor、MainView v-show 显示 editor view）。
    //   容器 0x0 卡死由 EditorPane.vue 的 ResizeObserver 在源头解决
    //   （保证 monaco editor 不在 0x0 容器上创建，setModel 不会触发渲染死循环）。
    nextTick(() => switchModel(filePath))
  }

  /**
   * 切换 model（缺省在焦点 group）。
   * 委托 useEditorGroups.switchModelInGroup：setModel、状态栏语言/编码广播、
   * active-file-changed（带 groupId）均在其内完成（§5.2 评审修正：此处不再重复 emit）。
   */
  function switchModel(filePath: string, groupId?: number) {
    switchModelInGroup(groupId ?? activeEditorGroupId.value, filePath, modelPool)
  }

  async function saveEditorFile(filePath: string): Promise<boolean> {
    const entry = modelPool.get(filePath)
    if (!entry) {
      // modelPool 无 entry：通常意味着 openEditorTab 失败或 model 已被 dispose。
      // 历史问题：此分支静默返回 false，用户按 Ctrl+S 看似成功但实际未保存。
      console.warn('[ModelManager] saveEditorFile: no model entry for', filePath)
      return false
    }

    const content = entry.model.getValue()
    if (content === entry.savedContent) return false

    // P1-3（§14.3 解码安全）：fatal 失败或宽松解码产生 U+FFFD 的文件禁止直接
    // 保存——替换符写回会不可逆损坏原文件；提示用户以指定编码重开
    if (entry.hadReplacements) {
      throw new Error('编码检测存在替换符（U+FFFD），直接保存将不可逆损坏原文件——请以指定编码重新打开后再编辑保存')
    }

    // 标记自身保存进行中：OS 文件监听器会为本次写盘发送 modify 事件，
    // handleExternalChange 据此跳过误弹"外部修改"对话框。
    entry.selfSaving = true
    try {
      // writeChunk 保存（未公开的设计文档 §8.7/§14.5）：TextEncoder 产出 UTF-8 +
      // 声明目标 encoding（后端转码非 UTF-8）；BOM 前置按目标编码决策
      // （bomForEncoding——非 utf-8/utf-16 系不前置，防 GBK -32022）；
      // expect.size 用落盘字节口径（P0-2：JS 字符数≠字节数——中文/BOM/GBK 均会失配）
      const withBom = bomForEncoding(entry.encoding, entry.hadBom)
      const contentToEncode = withBom ? '\uFEFF' + content : content
      const saveResult = await saveFile(filePath, contentToEncode, {
        encoding: entry.encoding || 'utf-8',
        overwrite: true,
        expect: entry.modified != null && entry.diskSize != null
          ? { size: entry.diskSize, modified: entry.modified }
          : undefined,
      })
      entry.savedContent = content
      entry.modified = saveResult.modified
      entry.diskSize = saveResult.size
      entry.hadBom = withBom // 归一（消除编码切换遗留的病态 hadBom）
      entry.version++
      await workspaceApi.documentSaved(entry.documentId)
      // ★ LSP：广播 document-saved
      emit('document-saved', { filePath, uri: entry.model.uri.toString() })

      // 保存期间用户可能继续输入：re-check model 当前内容。
      // 若 model 已变化（用户在 await writeFile 期间输入），磁盘内容（=content）
      // 与 model 当前值不一致，tab 仍应标记为已修改。
      const currentContent = entry.model.getValue()
      updateTabModified(filePath, currentContent !== content)
      return true
    } finally {
      // 保留标志一段窗口期以捕获延迟到达的 watcher 回声事件。
      // watcher 事件通常 <100ms 到达，500ms 是安全余量。
      // 代价：此窗口内的真实外部修改会被跳过，但下次保存/打开会捕获。
      setTimeout(() => { entry.selfSaving = false }, 500)
    }
  }

  async function closeEditorTab(filePath: string): Promise<boolean> {
    const entry = modelPool.get(filePath)
    if (!entry) return true

    if (entry.model.getValue() !== entry.savedContent) {
      const fileName = filePath.split(/[\\/]/).pop() || filePath
      const choice = await new Promise<UnsavedChoice>((resolve) => {
        unsavedDialogState.value = {
          visible: true,
          filePath,
          fileName,
          resolve,
        }
      })
      unsavedDialogState.value.visible = false
      unsavedDialogState.value.resolve = null

      if (choice === 'cancel') {
        return false
      }
      if (choice === 'save') {
        await saveEditorFile(filePath)
      }
      // 'dontSave' → close without saving
    }

    try {
      await workspaceApi.documentClosed(entry.documentId)
    } catch (err) {
      console.error('[ModelManager] documentClosed failed:', err)
      // 后端关闭文档失败时仍继续清理前端资源，避免 tab 无法关闭
    }

    // ★ LSP：广播 document-closed（uri 在 dispose 前捕获）
    emit('document-closed', { filePath, uri: entry.model.uri.toString() })

    // ★ 标签页全局共享（§5.1/§5.2 评审修正）：关闭 tab 时若它是某 group 的活跃文件，
    //   先把该 group 切换到剩余 tab（无剩余则 setModel(null)），再 dispose model。
    //   否则 Monaco 模型服务会因"模型仍在使用"而保留 URI，导致后续重新打开同文件时报错。
    for (const g of editorGroups.value) {
      if (g.activeFilePath !== filePath) continue
      const next = nextOpenEditorFile(filePath)
      if (next) {
        switchModelInGroup(g.id, next, modelPool)
      } else {
        g.activeFilePath = null
        g.editor?.setModel(null)
      }
    }
    // 此时所有 group 均已不再引用此 model，可安全 dispose
    entry.model.dispose()
    modelPool.delete(filePath)
    return true
  }

  /** 全局 tab 列表中除 excludePath 外的下一个已打开 editor 文件（取最近打开的） */
  function nextOpenEditorFile(excludePath: string): string | null {
    for (const [_, data] of [...tabDataMap.value.entries()].reverse()) {
      if (
        data.viewId === 'editor' &&
        data.filePath &&
        data.filePath !== excludePath &&
        modelPool.has(data.filePath)
      ) {
        return data.filePath
      }
    }
    return null
  }

  const debouncedDocumentChanged = debounce(
    (filePath: string, uri: string, documentId: string, version: number, content: string) => {
      workspaceApi.documentChanged(documentId, version)
      // ★ LSP：广播 document-changed（Full 全文），uri 取自 model.uri.toString()
      emit('document-changed', { filePath, uri, version, content })
    },
    300,
  )

  function onEditorContentChanged(filePath: string) {
    if (isSwitchingModel) return

    const entry = modelPool.get(filePath)
    if (!entry) return

    const isDirty = entry.model.getValue() !== entry.savedContent
    updateTabModified(filePath, isDirty)

    entry.version++
    debouncedDocumentChanged(
      filePath,
      entry.model.uri.toString(),
      entry.documentId,
      entry.version,
      entry.model.getValue(),
    )
  }

  async function handleExternalChange(filePath: string) {
    // TODO(debug): 临时诊断日志，定位 modify→编辑器重载断点后删除
    console.log('[ModelManager][debug] handleExternalChange:', filePath, 'poolKeys:', JSON.stringify(Array.from(modelPool.keys())))
    const entry = modelPool.get(filePath)
    console.log('[ModelManager][debug] entry hit:', !!entry, 'selfSaving:', entry?.selfSaving)
    if (!entry) return

    // 跳过 IDE 自身保存触发的 modify 回声事件。
    // OS 文件监听器无法区分自身写盘与外部修改；saveEditorFile 在写盘期间设置
    // selfSaving 标志，此处据此跳过，避免用户保存后误弹"已被外部修改"对话框。
    // 典型竞态：用户在 await writeFile 期间继续输入，savedContent 为旧值，
    // 此时 watcher 回声到达会使 model.getValue() !== savedContent 为真，误触发弹框。
    if (entry.selfSaving) {
      return
    }

    if (entry.model.getValue() !== entry.savedContent) {
      const fileName = filePath.split(/[\\/]/).pop() || filePath
      const choice = await new Promise<ExternalChangeChoice>((resolve) => {
        externalChangeDialogState.value = {
          visible: true,
          filePath,
          fileName,
          resolve,
        }
      })
      externalChangeDialogState.value.visible = false
      externalChangeDialogState.value.resolve = null

      if (choice === 'reload') {
        reloadModel(entry)
      }
      // 'keep' → 保持当前内容不变
    } else {
      reloadModel(entry)
    }
  }

  async function reloadModel(entry: ModelEntry, encoding = entry.encoding): Promise<boolean> {
    try {
      // 显式编码重开（未公开的设计文档 §7.3 explicit 档）：readChunk 携 encoding 参数
      // 覆盖自动检测；分块读取不受旧 readFile 12MiB ceiling 约束
      const dl = await downloadFile(entry.filePath, { encoding })
      let content: string
      let hadReplacements = false
      try {
        content = new TextDecoder(encoding, { fatal: true }).decode(dl.bytes)
      } catch {
        content = new TextDecoder(encoding).decode(dl.bytes)
        hadReplacements = content.includes('\uFFFD')
      }
      isSwitchingModel = true
      entry.model.setValue(content)
      entry.savedContent = content
      entry.encoding = encoding
      entry.hadReplacements = hadReplacements
      entry.hadBom = dl.bom === true
      entry.modified = dl.modified
      entry.diskSize = dl.size
      isSwitchingModel = false
      syncTabEncoding(entry.filePath, entry)
      emitEncodingUpdate(entry)
      updateTabModified(entry.filePath, false)
      return true
    } catch (e) {
      isSwitchingModel = false
      console.error('[ModelManager] Failed to reload model:', e)
      return false
    }
  }

  async function reopenActiveWithEncoding(encoding: string): Promise<boolean> {
    const data = activeTabId.value ? tabDataMap.value.get(activeTabId.value) : null
    if (!data || data.viewId !== 'editor' || !data.filePath) return false

    const entry = modelPool.get(data.filePath)
    if (!entry) return false

    if (entry.model.getValue() !== entry.savedContent) {
      const fileName = data.filePath.split(/[\\/]/).pop() || data.filePath
      const choice = await new Promise<UnsavedChoice>((resolve) => {
        unsavedDialogState.value = {
          visible: true,
          filePath: data.filePath,
          fileName,
          resolve,
        }
      })
      unsavedDialogState.value.visible = false
      unsavedDialogState.value.resolve = null

      if (choice === 'cancel') return false
      if (choice === 'save') {
        const saved = await saveEditorFile(data.filePath)
        if (!saved && entry.model.getValue() !== entry.savedContent) return false
      }
    }

    return reloadModel(entry, encoding)
  }

  async function saveActiveWithEncoding(encoding: string): Promise<boolean> {
    const data = activeTabId.value ? tabDataMap.value.get(activeTabId.value) : null
    if (!data || data.viewId !== 'editor' || !data.filePath) return false

    const entry = modelPool.get(data.filePath)
    if (!entry) return false

    if (entry.hadReplacements) {
      // P1-3：显式编码重存是修复 hadReplacements 的正途，允许（指定编码将替换
      // 符按目标编码重新编码——用户意图明确时不再拦）
    }

    const prevEncoding = entry.encoding
    entry.encoding = encoding
    syncTabEncoding(data.filePath, entry)
    emitEncodingUpdate(entry)

    const content = entry.model.getValue()
    entry.selfSaving = true
    try {
      // BOM 按目标编码决策（gbk 不前置防 -32022；utf-16 强制；utf-8 沿用偏好）
      const withBom = bomForEncoding(entry.encoding, entry.hadBom)
      const contentToEncode = withBom ? '\uFEFF' + content : content
      const saveResult = await saveFile(data.filePath, contentToEncode, {
        encoding: entry.encoding || 'utf-8',
        overwrite: true,
        expect: entry.modified != null && entry.diskSize != null
          ? { size: entry.diskSize, modified: entry.modified }
          : undefined,
      })
      entry.savedContent = content
      entry.modified = saveResult.modified
      entry.diskSize = saveResult.size
      entry.hadBom = withBom // 归一（下次普通保存沿用同规则，不再复现病态组合）
      entry.version++
    } catch (err) {
      entry.encoding = prevEncoding
      throw err
    } finally {
      setTimeout(() => { entry.selfSaving = false }, 500)
    }
    await workspaceApi.documentSaved(entry.documentId)
    // ★ LSP：广播 document-saved
    emit('document-saved', { filePath: data.filePath, uri: entry.model.uri.toString() })
    updateTabModified(data.filePath, false)
    return true
  }

  function setTabModified(tabId: string, modified: boolean): void {
    const data = tabDataMap.value.get(tabId)
    if (data && data.modified !== modified) {
      data.modified = modified
      tabDataMap.value = new Map(tabDataMap.value)
    }
  }

  function updateTabModified(filePath: string, modified: boolean) {
    for (const [tabId, data] of tabDataMap.value.entries()) {
      if (data.filePath === filePath) {
        setTabModified(tabId, modified)
        break
      }
    }
  }

  function triggerEditorAction(actionId: string): void {
    // 在焦点 group 的 editor 上触发（无焦点 editor 时回落第一个 group）
    const focused = editorGroups.value.find(g => g.id === activeEditorGroupId.value)
    const editor = focused?.editor ?? editorGroups.value[0]?.editor
    editor?.trigger('keyboard', actionId, null)
  }

  async function handleFileRenamed(oldPath: string, newPath: string): Promise<void> {
    // 更新 modelPool：移动模型键
    const entry = modelPool.get(oldPath)
    if (entry) {
      // Monaco 不支持直接修改 model URI，需要重新创建
      const content = entry.model.getValue()
      const newUri = filePathToUri(newPath)

      // 释放旧 model
      entry.model.dispose()

      // 创建新 model 用新 URI
      let model = monaco.editor.getModel(newUri)
      if (model) {
        model.setValue(content)
      } else {
        model = monaco.editor.createModel(content, entry.language, newUri)
      }

      // 更新 entry 中的 model 引用
      entry.model = model
      entry.filePath = newPath

      // 删除旧键，插入新键
      modelPool.delete(oldPath)
      modelPool.set(newPath, entry)

      // 通知后端文档路径变更
      try {
        await workspaceApi.documentRenamed(entry.documentId, newPath)
      } catch (err) {
        console.error('[ModelManager] documentRenamed failed:', err)
      }
    }

    // 更新 tabDataMap：更新所有相关 tab
    const newTabMap = new Map(tabDataMap.value)
    let changed = false
    let needActivateNewTab: string | null = null

    for (const [oldTabId, data] of newTabMap.entries()) {
      if (data.filePath === oldPath) {
        // 更新 data 中的 filePath
        const newData = {
          ...data,
          filePath: newPath,
          // 如果标题基于文件名，不要更新 title，让上层更新
        }
        // 删除旧条目
        newTabMap.delete(oldTabId)
        // 生成新 tabId：保留各自 viewId（editor / markdown-preview / html-preview / image-preview ...）
        const newTabId = `${data.viewId}:${newPath}`
        newData.tabId = newTabId
        newTabMap.set(newTabId, newData)
        changed = true
        // 如果当前是激活标签，记录需要激活新 tabId
        if (activeTabId.value === oldTabId) {
          activeTabId.value = newTabId
          needActivateNewTab = newTabId
        }
      }
    }

    if (changed) {
      tabDataMap.value = newTabMap
    }

    // 分屏：同步各 group 的活跃文件引用（model 共享，路径变更需跟随）
    const renamedEntry = modelPool.get(newPath)
    for (const g of editorGroups.value) {
      if (g.activeFilePath !== oldPath) continue
      if (renamedEntry) {
        switchModelInGroup(g.id, newPath, modelPool)
      } else {
        g.activeFilePath = newPath
      }
    }

    // 如果是当前激活标签，激活新 tabId 切换模型
    if (needActivateNewTab) {
      activateTab(needActivateNewTab)
    }
  }

  return {
    // 通用
    tabDataMap,
    activeTabId,
    activeViewId,
    getViewData,
    registerTab,
    openTab,
    activateTab,
    closeTab,
    closeAllTabs,
    saveActive,
    saveEditorFile,
    reset,
    resetForWorkspaceSwitch,
    // Editor 专属
    switchModel,
    setModelSwitching,
    isModelSwitching,
    onEditorContentChanged,
    handleExternalChange,
    handleFileRenamed,
    triggerEditorAction,
    setTabModified,
    modelPool,
    reopenActiveWithEncoding,
    saveActiveWithEncoding,
  }
}

// 单例导出，全局共享
export const modelManager = useModelManager()
