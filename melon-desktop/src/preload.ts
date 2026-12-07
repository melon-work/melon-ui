import { contextBridge, ipcRenderer } from 'electron'

/**
 * 通过 contextBridge 向渲染进程暴露最小化 API。
 *
 * 主进程通过 webPreferences.additionalArguments 传参，
 * preload 从 process.argv 解析出来（Electron 会把这些参数追加到渲染进程 argv）。
 */

function readArg(name: string): string | null {
  const prefix = `--melon-${name}=`
  const found = process.argv.find((a) => a.startsWith(prefix))
  return found ? found.slice(prefix.length) : null
}

const wsUrl = readArg('ws-url') || 'ws://127.0.0.1:9001'
const skipAuth = readArg('skip-auth') === '1'
// 后端 HTTP 托管基址（生产模式主进程探测后注入；空串 = 后端 HTTP 不可用）
const httpBase = readArg('http-base') || ''

contextBridge.exposeInMainWorld('melon', {
  // 后端 WebSocket 地址：生产模式连 stdio 桥接的随机端口，dev 模式连 9001
  wsUrl,
  // 标识当前运行在桌面壳内
  isDesktop: true,
  // 生产模式（stdio 桥接）：后端无鉴权，前端跳过 client/authorize
  skipAuth,
  // 后端 HTTP 静态托管基址：skipAuth 不走 authorize（services.http 唯一下发通道），
  // hosted 插件视图 URL 拼装依赖此值
  httpBase,

  // 窗口控制：通过 IPC 转发到主进程操作原生 BrowserWindow
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
    // 监听主进程推送的 maximize/unmaximize 状态变化
    onMaximizeChanged: (callback: (isMaximized: boolean) => void) => {
      const handler = (_e: unknown, isMaximized: boolean) => callback(isMaximized)
      ipcRenderer.on('window:maximize-changed', handler)
      // 返回取消订阅函数
      return () => ipcRenderer.removeListener('window:maximize-changed', handler)
    },
  },

  // 远程实例证书确认事件（wss TOFU，main.ts setCertificateVerifyProc 侧弹窗的生命周期）：
  // dialog=确认弹窗已弹出（渲染层据此放宽握手超时）、trusted=用户已信任（唤醒重连）、
  // rejected=用户拒绝（连接自然失败）。浏览器形态无此 API，渲染层按存在性探测。
  cert: {
    onEvent: (callback: (ev: { type: 'dialog' | 'trusted' | 'rejected'; host: string }) => void) => {
      const handler = (_e: unknown, ev: { type: 'dialog' | 'trusted' | 'rejected'; host: string }) => callback(ev)
      ipcRenderer.on('cert:event', handler)
      return () => ipcRenderer.removeListener('cert:event', handler)
    },
  },

  // 后端子进程退出事件（main.ts 桥接 backend.on('exit') 转发）：后端死亡后桥 WS
  // 仍在但无应答，前端会无限"正在重连"——渲染层据此显式提示后端已退出而非静默
  // 装死（2026-11-18 外部 taskkill 强杀事故的教训）。
  backend: {
    onExited: (callback: (info: { code: number | null }) => void) => {
      const handler = (_e: unknown, info: { code: number | null }) => callback(info)
      ipcRenderer.on('backend:exited', handler)
      return () => ipcRenderer.removeListener('backend:exited', handler)
    },
  },
})
