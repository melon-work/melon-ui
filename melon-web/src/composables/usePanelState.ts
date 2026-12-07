import { reactive } from 'vue'

export const panelStateStore = reactive<Record<string, any>>({})

export function savePanelState(key: string, state: any) {
  panelStateStore[key] = state
}

export function getPanelState(key: string): any {
  return panelStateStore[key]
}

export function clearPanelState(key: string) {
  delete panelStateStore[key]
}
