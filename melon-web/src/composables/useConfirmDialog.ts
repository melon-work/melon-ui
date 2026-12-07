// 通用命令式确认/输入弹窗服务（替代浏览器原生 window.confirm / window.prompt）
//
// 设计：
// - 模块级单例状态 + ConfirmDialogHost（App.vue 挂载一次）渲染 ModalDialog（Teleport to body）
// - promise 化：await confirmDialog({...}) -> boolean；await promptDialog({...}) -> string | null
//   （调用点从同步 if (confirm(..)) 改为 await，上传循环逐文件确认等场景天然适配）
// - 已有弹窗未决时新请求顶掉旧的（旧请求按取消 resolve，不悬挂）
// - alert 类错误提示不用此服务：统一走 pushNotification toast（useNotifications）

import { reactive } from 'vue'

export interface ConfirmDialogOptions {
  title: string
  message: string
  /** 次要说明（灰色小字），如"此操作不可恢复" */
  hint?: string
  confirmText?: string
}

export interface PromptDialogOptions extends ConfirmDialogOptions {
  placeholder?: string
  defaultValue?: string
}

interface DialogState {
  visible: boolean
  input: boolean
  title: string
  message: string
  hint: string
  confirmText: string
  inputValue: string
  placeholder: string
}

const state = reactive<DialogState>({
  visible: false,
  input: false,
  title: '',
  message: '',
  hint: '',
  confirmText: '确定',
  inputValue: '',
  placeholder: '',
})

let resolver: ((value: boolean | string | null) => void) | null = null

function open(
  opts: ConfirmDialogOptions,
  input: PromptDialogOptions | null,
): Promise<boolean | string | null> {
  // 旧弹窗未决：按取消 resolve，避免悬挂（并发场景后到优先）
  if (resolver) resolver(input ? null : false)
  Object.assign(state, {
    visible: true,
    input: !!input,
    title: opts.title,
    message: opts.message,
    hint: opts.hint || '',
    confirmText: opts.confirmText || '确定',
    inputValue: input?.defaultValue ?? '',
    placeholder: input?.placeholder || '',
  })
  return new Promise((resolve) => {
    resolver = resolve
  })
}

/** 确认弹窗：确认 -> true；取消（含 Esc / 点遮罩 / X）-> false */
export function confirmDialog(opts: ConfirmDialogOptions): Promise<boolean> {
  return open(opts, null) as Promise<boolean>
}

/** 输入弹窗：确认 -> 输入值；取消 -> null */
export function promptDialog(opts: PromptDialogOptions): Promise<string | null> {
  return open(opts, opts) as Promise<string | null>
}

/** ConfirmDialogHost 专用：弹窗状态 + 确认/取消回调 */
export function useConfirmDialog() {
  return {
    state,
    onConfirm() {
      state.visible = false
      resolver?.(state.input ? state.inputValue : true)
      resolver = null
    },
    onCancel() {
      state.visible = false
      resolver?.(state.input ? null : false)
      resolver = null
    },
  }
}
