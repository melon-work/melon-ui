// LSP 跨文件跳转接线 —— Monaco registerEditorOpener → open-file 命令。
//
// 背景：standalone Monaco 的默认 CodeEditorService（StandaloneCodeEditorService
// .openCodeEditor → findModel）只认"当前编辑器已挂载的那个 model"，目标为其他
// 文件（哪怕已在别的 tab 打开）时返回 null 静默无操作——官方 API 注释原话
// "If no handler is registered the default behavior is to do nothing for models
// other than the currently attached one"。因此 definition/references 等返回的
// 跨文件 Location（mod → 模块文件、use → 声明文件）到达 Monaco 后全部丢失，
// 表现为"点了没反应"。
//
// 本模块接管跳转：把目标 URI 转成绝对 filePath，复用 open-file intent 命令
// （与 ProblemsView 诊断跳转、Breadcrumbs 符号跳转同一条链路），由 tab 系统
// 打开/激活目标文件，EditorView 的 filePath/lineNumber/column watch 完成定位居中。

import * as monaco from 'monaco-editor'
import { emitCmdAction } from '@/composables/useEventBus'

/** Monaco 跳转回调的 selection/position（IRange 1-based 或 IPosition 1-based） */
type JumpSelection = Partial<monaco.IRange & monaco.IPosition>

/**
 * 跳转 URI → tab 系统的绝对 filePath。
 * 用 resource.path（已解码）而非 toString()：后者会把 Windows 盘符 ':' 重编码为
 * %3A（后端 #core-lsp 对 didOpen 有 normalize_uri 解码，但 definition 响应不经过
 * 它），'/E:/...' 剥掉盘符前斜杠即与文件树/tab 的 'E:/...' 形态一致。
 */
function uriToFilePath(resource: monaco.Uri): string {
  const path = resource.path ?? ''
  return path.replace(/^\/([A-Za-z]:)/, '$1')
}

/**
 * 单条跳转目标 → open-file 命令。
 * @returns 是否已处理（true = Monaco 无需再走默认行为）
 */
export function openLspTargetInEditor(resource: monaco.Uri, sel?: JumpSelection): boolean {
  if (resource.scheme !== 'file') return false // http/https 等交回默认行为（开新窗口）
  const filePath = uriToFilePath(resource)
  // IRange（startLineNumber/startColumn）与 IPosition（lineNumber/column）两种形态统一
  const line = sel?.startLineNumber ?? sel?.lineNumber
  const column = sel?.startColumn ?? sel?.column
  emitCmdAction({
    cmd: 'open-file',
    params: {
      filePath,
      ...(typeof line === 'number' && line > 0
        ? { lineNumber: line, column: typeof column === 'number' && column > 0 ? column : 1 }
        : {}),
    },
  })
  return true
}

let registered = false

/**
 * 注册全局 editor opener（幂等，首个 LSP 语言就绪时由 useLspClient 调用一次）。
 * 返回值恒 true 表示跳转已接管理——包括同文件跳转（open-file 对已打开 tab
 * 合并 lineNumber/column 参数触发 EditorView 重新定位）。
 */
export function registerLspEditorOpener(): void {
  if (registered) return
  registered = true
  monaco.editor.registerEditorOpener({
    openCodeEditor(_source, resource, selectionOrPosition) {
      try {
        return openLspTargetInEditor(resource, selectionOrPosition as JumpSelection | undefined)
      } catch (e) {
        console.warn('[LSP] 跳转打开失败:', e)
        return false
      }
    },
  })
}

/** 测试隔离用：重置幂等标志（不影响已注册的 opener） */
export function _resetForTest(): void {
  registered = false
}
