import { rpcClient, authState } from './client'
import { fsApi } from './fs'
import { isMockEnabled } from '@/mock/index'

// Electron 桌面壳注入的 window.melon（生产模式存在，dev/web 模式不存在）
interface MelonDesktopBridge {
  isDesktop: boolean
  window: {
    minimize: () => Promise<void>
    maximize: () => Promise<void>
    close: () => Promise<void>
    isMaximized: () => Promise<boolean>
    onMaximizeChanged: (cb: (isMaximized: boolean) => void) => () => void
  }
}
function getDesktopBridge(): MelonDesktopBridge | null {
  if (typeof window === 'undefined') return null
  const m = (window as any).melon as MelonDesktopBridge | undefined
  return m && m.isDesktop ? m : null
}

export const api = {
  // 窗口控制：desktop 模式走 Electron IPC，web 模式走浏览器全屏 API
  minimize: async () => {
    const bridge = getDesktopBridge()
    if (bridge) {
      await bridge.window.minimize()
      return
    }
    if (document.fullscreenElement) {
      await document.exitFullscreen()
    }
  },
  maximize: async () => {
    const bridge = getDesktopBridge()
    if (bridge) {
      await bridge.window.maximize()
      return
    }
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen()
    }
  },
  close: () => {
    const bridge = getDesktopBridge()
    if (bridge) {
      // desktop 模式：直接关闭窗口，主进程退出会触发 bridge.stop()
      return bridge.window.close()
    }
    // web 模式：断开 WS，回到登录页
    rpcClient.disconnect()
    authState.isAuthenticated = false
    return Promise.resolve()
  },

  openFolderDialog: async (): Promise<string | null> => {
    if (isMockEnabled()) {
      return '.'
    }
    // 真实后端模式下，由 OpenFolderDialog 组件处理路径输入
    return null
  },

  readFile: fsApi.readFile,

  readDir: fsApi.readDir,
}

export { rpcClient, authState }
export { isMockEnabled } from '@/mock/index'
