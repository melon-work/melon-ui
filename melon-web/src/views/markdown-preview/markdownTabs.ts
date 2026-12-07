import { shallowReactive } from 'vue'
import type * as monaco from 'monaco-editor'

export type MarkdownMode = 'preview' | 'edit'

/** 编辑器挂载后待执行的行定位 */
export interface PendingReveal {
  line: number
  /** top=滚到视口顶部（模式切换保持阅读位置）；center=居中（搜索跳行、目录点击） */
  align: 'top' | 'center'
}

/**
 * 单个 md 标签页的会话状态。
 *
 * MainView 每个 viewId 只渲染一个组件实例，所有 md 标签页共用同一个 MarkdownPreview——
 * 模式、草稿、滚动位置不能放在实例自身的 ref 上（否则互相串，切走再切回即丢稿）。
 *
 * 状态对象挂在标签页数据对象上（字段 mdState）：modelManager 在重命名（tabId 随路径变化）、
 * 重新 open、回填 documentId 时都是 `{ ...data }` 浅拷贝，状态原样跟着走；标签页关闭后
 * 数据对象被丢弃，状态随之回收，重新打开自然是全新状态。
 *
 * 存草稿是为了切标签页不丢未保存修改；有未保存修改的标签页重新激活时不重读磁盘
 * （不覆盖草稿），干净的标签页才刷新跟随外部修改。
 *
 * shallowReactive：字段全是标量或整体替换的对象（editViewState / pendingReveal），
 * 不深代理 Monaco 的视图状态。
 */
export interface MarkdownTabState {
  tabId: string
  filePath: string
  mode: MarkdownMode
  /** 当前内容（含未保存修改） */
  draft: string
  /** 最近一次读取/落盘的内容；draft !== saved 即未保存 */
  saved: string
  error: string
  /** 内容是否成功读取过（首次读取完成前不执行依赖行号的跳转） */
  loaded: boolean
  /** 预览视口滚动位置 */
  previewScrollTop: number
  /** 离开编辑模式时的 Monaco 视图状态（光标/选区/滚动） */
  editViewState: monaco.editor.ICodeEditorViewState | null
  /** 离开编辑模式时视口顶部的（分数）源码行 */
  editTopLine: number | null
  /** 待编辑器就绪后执行的定位：预览→编辑的位置同步、搜索跳行 */
  pendingReveal: PendingReveal | null
  /** 已消费过的搜索跳行行号（同一行号再次激活不重复跳） */
  consumedLineNumber: number | null
  /** 最近一次内容搜索跳入请求的行号（标签页 params.lineNumber；内容就绪后执行一次） */
  requestedLine: number | null
  /** 最近一次读取的序号：只采纳本标签页最新一次读取的结果（防乱序回包覆盖） */
  readSeq: number
}

/** 标签页数据（modelManager 的 ViewData 在 md 标签页上的形态） */
export interface MarkdownTabData {
  tabId?: string
  filePath?: string
  [key: string]: any
}

/** 挂状态的字段名（ViewData 允许任意扩展字段；只在内存里，不会序列化到后端） */
const STATE_KEY = 'mdState'

export function createMarkdownTabState(tabId: string, filePath: string): MarkdownTabState {
  return shallowReactive<MarkdownTabState>({
    tabId,
    filePath,
    mode: 'preview',
    draft: '',
    saved: '',
    error: '',
    loaded: false,
    previewScrollTop: 0,
    editViewState: null,
    editTopLine: null,
    pendingReveal: null,
    consumedLineNumber: null,
    requestedLine: null,
    readSeq: 0,
  })
}

/** 取标签页数据对应的状态；首次见到该标签页时创建并挂到数据对象上 */
export function ensureTabState(data: MarkdownTabData): MarkdownTabState {
  let st = data[STATE_KEY] as MarkdownTabState | undefined
  if (!st) {
    st = createMarkdownTabState(data.tabId ?? '', data.filePath ?? '')
    data[STATE_KEY] = st
  }
  return st
}
