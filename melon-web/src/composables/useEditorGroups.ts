// useEditorGroups —— 分屏编辑器（editor group）状态管理
//
// 设计依据：未公开的设计文档 §5.1、未公开的设计文档 §4.9
//
// 核心模型：
//  - EditorGroup { id, activeFilePath, element, editor }（**无 tabIds**：
//    标签页全局共享，EditorGroup 只跟踪"该 group 当前显示哪个文件"）
//  - modelPool 保持共享（useModelManager）：同一文件在两个 group 复用同一
//    ITextModel，两个 editor 各 setModel 同一 model，编辑双向同步
//  - MVP 上限 MAX_GROUPS = 2（左右分屏）
//
// 与 useModelManager 的关系：两者相互 import（环形依赖），但所有相互引用
// 均发生在函数体内（运行期），模块初始化期互不访问对方导出，ESM live binding
// 保证安全。
//
// 未公开的设计文档 §4.2 配置变更热应用：apply 内聚到 useEditorConfig（registerApply），
// 本模块只注册 editors getter，不再监听 eventBus 调 applyToEditors。

import { ref, markRaw } from 'vue'
import * as monaco from 'monaco-editor'
import { modelManager, emitActiveFileStatus } from '@/composables/useModelManager'
import { getEditorOptions } from '@/utils/monaco-setup'
import { emit } from '@/composables/useEventBus'
import { registerEditorsGetter, type EditorConfig } from '@/composables/useEditorConfig'
import { registerHandler } from '@/composables/useCommandRegistry'

export interface EditorGroup {
  id: number
  activeFilePath: string | null
  element: HTMLElement | null
  editor: monaco.editor.IStandaloneCodeEditor | null
}

/** MVP 上限：左右两栏（未公开的设计文档 §1 范围边界） */
export const MAX_GROUPS = 2

/** modelPool 条目的结构子集（useModelManager 的 ModelEntry 未导出，结构化兼容） */
interface PoolEntry {
  model: monaco.editor.ITextModel
  language: string
  encoding: string
  hadReplacements?: boolean
}

type ModelPool = Map<string, PoolEntry>

// ── 模块级单例状态 ──
export const groups = ref<EditorGroup[]>([
  { id: 0, activeFilePath: null, element: null, editor: null },
])
export const activeGroupId = ref(0)
/** 各 group 宽度比例（与 groups 等长；单 group 时 [1]） */
export const splitRatios = ref<number[]>([1])

/** 光标位置广播：保留旧 payload { line, column }（1 基，CursorPosition.vue），
 *  追加 position（0 基 LSP 风格，未公开的设计文档 §4）与 groupId（§5.1） */
function emitCursorPosition(lineNumber: number, column: number, groupId: number): void {
  emit('cursor-position-update', {
    line: lineNumber,
    column,
    position: { line: lineNumber - 1, character: column - 1 },
    groupId,
  })
}

/** 设置 group 的 DOM 元素并创建 editor（EditorPane mount 时调用，幂等） */
export function setGroupElement(
  groupId: number,
  el: HTMLElement,
  options?: Partial<EditorConfig>,
): void {
  const g = groups.value.find(g => g.id === groupId)
  if (!g) return
  // ★ 登出重登修复：app（v-else）卸载时 EditorPane 的 DOM 脱离文档，但 group 单例状态
  //   仍持有旧 editor（resetGroups 不销毁 group 0）。若此处直接复用旧 editor，它渲染进
  //   已 detached 的旧 DOM，后续 switchModel 的 model 挂在不可见实例上——可见编辑区空白
  //   （model 有内容、getEditors() 能查到，但 view-lines 无渲染；md/图片等自包含视图不受影响）。
  //   检测旧容器已脱离文档则销毁重建；工作区切换等 pane 未卸载的场景 isConnected 为 true，不受影响。
  if (g.editor && g.element && !g.element.isConnected) {
    try {
      g.editor.dispose()
    } catch {
      // dispose 异常不阻塞重建
    }
    g.editor = null
    g.element = null
  }
  g.element = el
  if (g.editor) return

  const editor = monaco.editor.create(el, getEditorOptions(options))
  // ★ 卡死根因修复：Monaco editor 实例是极复杂对象（含 DOM 引用、内部状态、事件系统）。
  //   groups 是 ref<EditorGroup[]>（深度 reactive），g.editor 不 markRaw 会被 Vue 的
  //   reactive proxy 包装。Monaco 内部访问自身属性会触发 Vue 依赖追踪，可能形成死循环卡死主线程。
  //   markRaw 标记对象不被 reactive 包装，是处理此类复杂对象的标准方案。
  g.editor = markRaw(editor)
  // create 后立即 setModel(null) 清除默认空 model，避免默认 model 内部状态影响后续 setModel(real)
  editor.setModel(null)

  editor.onDidChangeModelContent(() => {
    if (g.activeFilePath) {
      modelManager.onEditorContentChanged(g.activeFilePath)
    }
  })
  editor.onDidChangeCursorPosition((e) => {
    if (modelManager.isModelSwitching()) return
    if (groupId === activeGroupId.value) {
      emitCursorPosition(e.position.lineNumber, e.position.column, groupId)
    }
  })
  const pos = editor.getPosition?.()
  if (pos && groupId === activeGroupId.value) {
    emitCursorPosition(pos.lineNumber, pos.column, groupId)
  }

  // Ctrl+S 保存（焦点 group 活跃文件；修复1：中 severity 必修）
  // async 回调必须捕获异常，否则 saveEditorFile 抛错会被 Monaco 静默吞掉
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, async () => {
    try {
      if (g.activeFilePath) {
        const saved = await modelManager.saveEditorFile(g.activeFilePath)
        if (!saved) {
          // saveEditorFile 返回 false 的合法场景：内容未变、modelPool 无 entry。仅 debug 级日志
          console.debug('[EditorGroup] Ctrl+S: saveEditorFile returned false (content unchanged or no model entry)')
        }
      } else {
        // 当前 group 无活跃文件时的合法场景（空 group）。仅 debug 级日志
        console.debug('[EditorGroup] Ctrl+S: no active file in current group')
      }
    } catch (err) {
      console.error('[EditorGroup] Ctrl+S save failed:', err)
    }
  })

  // Ctrl+Shift+Enter: Complete Current Statement（IDEA 风格，原 EditorView 行为保留）
  // 语义：1) 若 suggest widget 可见，先接受建议；2) 行末补 ; 或 {} ；3) 在下方插入新行并定位光标
  editor.addCommand(
    monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.Enter,
    () => {
      const model = editor.getModel()
      if (!model) return
      const position = editor.getPosition()
      if (!position) return

      // 1. 若 suggest widget 可见，先接受当前建议
      editor.trigger('keyboard', 'acceptSelectedSuggestion', null)

      const currentPosition = editor.getPosition() ?? position
      const lineContent = model.getLineContent(currentPosition.lineNumber)
      const trimmed = lineContent.trimEnd()
      const column = model.getLineMaxColumn(currentPosition.lineNumber)

      // 2. 行末补分号或花括号（Rust 语句以 ; 结尾，块语句以 {} 包裹）
      if (!/[;{]\s*$/.test(trimmed)) {
        const isBlockStart = /^\s*(pub\s+)?(async\s+)?(fn|if|for|while|loop|struct|enum|impl|trait|match|mod|unsafe)\b/.test(trimmed)
        const insertText = isBlockStart ? ' {' : ';'
        editor.executeEdits('complete-statement', [
          {
            range: new monaco.Range(currentPosition.lineNumber, column, currentPosition.lineNumber, column),
            text: insertText,
          },
        ])
      }

      // 3. 在下方插入新行并定位光标
      editor.trigger('keyboard', 'editor.action.insertLineAfter', null)
    },
  )
}

/** 拆分编辑器：当前焦点 group 的活跃文件拆到新 group（右侧） */
export function splitEditor(): void {
  if (groups.value.length >= MAX_GROUPS) return
  const focus = groups.value.find(g => g.id === activeGroupId.value)
  if (!focus?.activeFilePath) return
  const newId = Math.max(...groups.value.map(g => g.id)) + 1
  groups.value.push({ id: newId, activeFilePath: focus.activeFilePath, element: null, editor: null })
  splitRatios.value = groups.value.map(() => 1 / groups.value.length)
  activeGroupId.value = newId
  // 新 group 的 editor 在 EditorPane mount 时由 setGroupElement 创建并 setModel。
  // 焦点已变更（groupId 变化），广播 active-file-changed 供 Breadcrumbs/LSP 跟随。
  const entry = modelManager.modelPool.get(focus.activeFilePath)
  emit('active-file-changed', {
    filePath: focus.activeFilePath,
    uri: entry?.model.uri.toString(),
    groupId: newId,
  })
}

/** 关闭 group（缺省关闭焦点 group）；焦点落在被关 group 时回落到相邻 group */
export function closeGroup(groupId?: number): void {
  const gid = groupId ?? activeGroupId.value
  if (groups.value.length <= 1) return
  const idx = groups.value.findIndex(g => g.id === gid)
  if (idx < 0) return
  const g = groups.value[idx]
  g.editor?.dispose()
  g.editor = null
  g.element = null
  groups.value.splice(idx, 1)
  splitRatios.value = groups.value.map(() => 1 / groups.value.length)
  if (activeGroupId.value === gid) {
    // 焦点回落到相邻 group（优先前一个），经 focusGroup 广播 active-file-changed
    focusGroup(groups.value[Math.max(0, idx - 1)].id)
  }
}

/** 切换 group 焦点（点击 pane / 命令触发），广播 active-file-changed 带 groupId */
export function focusGroup(groupId: number): void {
  const g = groups.value.find(g => g.id === groupId)
  if (!g) return
  activeGroupId.value = groupId
  g.editor?.focus?.()
  if (g.activeFilePath) {
    const entry = modelManager.modelPool.get(g.activeFilePath)
    if (entry) emitActiveFileStatus(entry)
    emit('active-file-changed', {
      filePath: g.activeFilePath,
      uri: entry?.model.uri.toString(),
      groupId,
    })
  }
}

function stepGroup(delta: number): void {
  if (groups.value.length < 2) return
  const idx = groups.value.findIndex(g => g.id === activeGroupId.value)
  if (idx < 0) return
  const next = groups.value[(idx + delta + groups.value.length) % groups.value.length]
  focusGroup(next.id)
}

export function focusNextGroup(): void {
  stepGroup(1)
}

export function focusPrevGroup(): void {
  stepGroup(-1)
}

/**
 * group 内切换 model。
 *
 * - editor 未创建时仅记录 activeFilePath（EditorPane mount 后再次调用本函数完成 setModel）
 * - 仅当 groupId 为焦点 group 时广播 active-file-changed（§5.2 评审修正：
 *   useModelManager.switchModel 委托本函数，不再重复 emit）
 * - pool 缺省取 modelManager 单例共享池；useModelManager 传入自身 pool（测试隔离）
 */
export function switchModelInGroup(
  groupId: number,
  filePath: string,
  pool: ModelPool = modelManager.modelPool,
): void {
  const g = groups.value.find(g => g.id === groupId)
  if (!g) return
  const entry = pool.get(filePath)
  if (!entry) return
  g.activeFilePath = filePath
  if (g.editor && g.editor.getModel?.() !== entry.model) {
    modelManager.setModelSwitching(true)
    try {
      g.editor.setModel(entry.model)
    } finally {
      modelManager.setModelSwitching(false)
    }
  }
  if (groupId === activeGroupId.value) {
    emitActiveFileStatus(entry)
    emit('active-file-changed', { filePath, uri: entry.model.uri.toString(), groupId })
  }
}

/** 重置所有 group（工作区关闭时由 modelManager.reset 调用）：收起到单 group、置空 model */
export function resetGroups(): void {
  for (const g of groups.value) {
    g.activeFilePath = null
    g.editor?.setModel(null)
  }
  for (let i = groups.value.length - 1; i > 0; i--) {
    groups.value[i].editor?.dispose()
    groups.value.splice(i, 1)
  }
  activeGroupId.value = 0
  splitRatios.value = [1]
}

// ── 未公开的设计文档 §4.2 配置变更热应用：注册 editors getter 到 useEditorConfig（apply 内聚）──
//
// 替代原 on('editor-config-changed', () => applyToEditors(...)) 外部接线（已移除）。
// useEditorConfig 的 apply handler（registerApply('editor', ...)）在 triggerApply 时
// 通过此 getter 访问所有 group 的 editor，直接调 applyToEditors，不依赖 eventBus 外部监听。
// editor-config-changed eventBus 仍由 apply handler 内部 emit（行为等价，避免回归）。
registerEditorsGetter(() =>
  groups.value
    .map(g => g.editor)
    .filter((e): e is monaco.editor.IStandaloneCodeEditor => !!e),
)

// ── 分屏命令接线（commands.json 中 handlerType=action；此处注册处理器）──
// 注：App.vue 的全局 keydown 经 matchShortcut → executeCommand 分发到这些 handler。
registerHandler('split-editor', () => splitEditor())
registerHandler('close-group', () => closeGroup(activeGroupId.value))
registerHandler('focus-next-group', () => focusNextGroup())
registerHandler('focus-prev-group', () => focusPrevGroup())

export function useEditorGroups() {
  return {
    groups,
    activeGroupId,
    splitRatios,
    setGroupElement,
    splitEditor,
    closeGroup,
    focusGroup,
    focusNextGroup,
    focusPrevGroup,
    switchModelInGroup,
    resetGroups,
  }
}

// ── 测试辅助（仅用于单元测试）：重置模块级单例状态 ──
export function _resetEditorGroupsForTest(): void {
  groups.value = [{ id: 0, activeFilePath: null, element: null, editor: null }]
  activeGroupId.value = 0
  splitRatios.value = [1]
}
