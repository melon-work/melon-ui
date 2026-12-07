import type { Ref } from 'vue'
import type { ViewActionPayload } from '@/types/config'

type EventHandler = (...args: any[]) => void

const handlers: Map<string, EventHandler[]> = new Map()

export function emit(event: string, ...args: any[]): void {
  const list = handlers.get(event)
  if (list) {
    list.forEach(h => h(...args))
  }
}

export function on(event: string, handler: EventHandler): () => void {
  if (!handlers.has(event)) {
    handlers.set(event, [])
  }
  handlers.get(event)!.push(handler)
  return () => {
    const list = handlers.get(event)
    if (list) {
      const idx = list.indexOf(handler)
      if (idx >= 0) list.splice(idx, 1)
    }
  }
}

export function useMenuAction(action: Ref<string | null>) {
  return on('menu-action', (cmd: string) => {
    action.value = cmd
    setTimeout(() => { action.value = null }, 0)
  })
}

export function emitViewAction(payload: ViewActionPayload): void {
  emit('view-action', payload)
}

export function onViewAction(handler: (payload: ViewActionPayload) => void): () => void {
  return on('view-action', handler)
}

// Command actions
export interface CmdActionPayload {
  cmd: string
  params?: Record<string, any>
}

export function emitCmdAction(payload: CmdActionPayload): void {
  emit('cmd-action', payload)
}

export function onCmdAction(handler: (payload: CmdActionPayload) => void): () => void {
  return on('cmd-action', handler)
}

// Panel actions
export interface PanelActionPayload {
  panel: 'left' | 'right' | 'bottomLeft' | 'bottomRight' | 'main'
  viewId: string
  actionId: string
  tabId?: string
}

export function emitPanelAction(payload: PanelActionPayload): void {
  emit('panel-action', payload)
}

export function onPanelAction(handler: (payload: PanelActionPayload) => void): () => void {
  return on('panel-action', handler)
}

// Status bar state updates
export interface StatusUpdatePayload {
  id: string
  label?: string
  icon?: string
  tooltip?: string
  clickAction?: string
  hidden?: boolean
}

export function emitStatusUpdate(payload: StatusUpdatePayload): void {
  emit('status-update', payload)
}

export function onStatusUpdate(handler: (payload: StatusUpdatePayload) => void): () => void {
  return on('status-update', handler)
}

// LSP 相关事件名（含 progress / showMessage / status 等所有 LSP 相关广播）
export type LspEventName =
  | 'lsp-status-update'
  | 'lsp-status-request'
  | 'lsp-progress-update'
  | 'lsp-show-message'
  | 'problems-update'
  | 'problems-request'

/** $/progress 推送的索引进度（仅 status==='indexing' 期间有效） */
export interface LspProgressUpdatePayload {
  percentage?: number
  message?: string
}

/** window/showMessage 推送的通知（type: 1=Error, 2=Warning, 3=Info, 4=Log） */
export interface LspShowMessagePayload {
  type: 1 | 2 | 3 | 4
  message: string
}
