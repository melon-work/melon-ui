import { app, BrowserWindow, shell, Menu, ipcMain, session, dialog } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { startBridge, type BridgeHandle } from './bridge'
import { waitForPort, waitForBackendIdentity, WS_PORT } from './backend'
import { appendDesktopLog } from './desktop-log'
import {
  CertDialogGate,
  decide,
  formatFingerprint,
  loadStore,
  normalizeFingerprint,
  saveStore,
  upsertTrusted,
} from './cert-trust'

let mainWindow: BrowserWindow | null = null
let bridge: BridgeHandle | null = null

// 重定向 userData 到项目内目录，避免沙箱限制写入 AppData\Roaming
if (process.env.MELON_DEV) {
  const devData = path.resolve(__dirname, '../.electron-data')
  fs.mkdirSync(devData, { recursive: true })
  app.setPath('userData', devData)
} else {
  const portableData = path.join(process.resourcesPath!, 'melon-backend', 'userData')
  fs.mkdirSync(portableData, { recursive: true })
  app.setPath('userData', portableData)
}

// 移除应用菜单（File/Edit/View... 默认菜单栏）
Menu.setApplicationMenu(null)

// 窗口控制 IPC：preload 通过 ipcRenderer.invoke 调用
ipcMain.handle('window:minimize', () => mainWindow?.minimize())
ipcMain.handle('window:maximize', () => {
  if (!mainWindow) return
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize()
  } else {
    mainWindow.maximize()
  }
})
ipcMain.handle('window:close', () => mainWindow?.close())
ipcMain.handle('window:is-maximized', () => mainWindow?.isMaximized() ?? false)

// 渲染进程参数：preload 通过 process.argv 读取
let wsUrl = `ws://127.0.0.1:${WS_PORT}`
let skipAuth = false
// 后端 HTTP 静态托管基址（hosted 插件视图加载用；stdio 模式 authorize 不下发 services.http，主进程探测后注入）
let httpBase = ''

/** 创建主窗口 */
async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'Melon Work',
    backgroundColor: '#1e1f22',
    // dev 下取仓库 build/icon.ico；打包后由 electron-builder files 携带（见 electron-builder.yml），
    // exe 资源里的图标另由 afterpack.js 写入
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // 后台/最小化不禁用节流的话，渲染层 10s 心跳 tick 被 Chromium 冻结 → 任务
      // 静默期 30s 无入站即误判死重连（2026-11-18 桌面端实测断连事故）。桌面端
      // 后台跑任务是核心场景，心跳与重连调度必须常时运转
      backgroundThrottling: false,
      additionalArguments: [
        `--melon-ws-url=${wsUrl}`,
        `--melon-skip-auth=${skipAuth ? '1' : '0'}`,
        `--melon-http-base=${httpBase}`,
      ],
    },
  })

  mainWindow.on('maximize', () => mainWindow?.webContents.send('window:maximize-changed', true))
  mainWindow.on('unmaximize', () => mainWindow?.webContents.send('window:maximize-changed', false))

  // 渲染层 console 落盘（[WS]/[Boot] 连接与重连日志是断线事故的一手证据，此前
  // GUI 无控制台全丢）。全量保留（事件量级低：连接/重连/错误），按天后缀滚动
  const logsDir = process.env.MELON_DEV
    ? path.resolve(__dirname, '../../../melon-sys/logs')
    : path.join(process.resourcesPath!, 'melon-backend', 'logs')
  mainWindow.webContents.on(
    'console-message',
    (_e, level, message, _line, sourceId) => {
      const tag = typeof level === 'number' ? ['verbose', 'info', 'warning', 'error'][level] ?? level : level
      appendDesktopLog(`[renderer][${tag}] ${message} (${sourceId})`, logsDir)
    },
  )

  // 后端子进程退出 → 通知渲染层（backend.ts 侧同时落盘退出记录）。渲染层据此
  // 显式提示而非静默装死——2026-11-18 后端被外部 taskkill 强杀后桌面壳无任何
  // 表现，前端只在"正在重连"横幅里无限打转
  if (bridge?.backend) {
    bridge.backend.on('exit', code => {
      appendDesktopLog(`[main] backend exited (code=${code}), notifying renderer`, logsDir)
      try {
        mainWindow?.webContents.send('backend:exited', { code })
      } catch (err) {
        console.warn('[melon-desktop] send backend:exited failed:', err)
      }
    })
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  // 兜底拦截一切同窗导航（will-navigate）：
  // setWindowOpenHandler 只管 window.open / target=_blank 的新窗口请求；
  // <a href> 无 target 的默认**同窗导航**走 will-navigate——file:// 目标会把整个
  // BrowserWindow 导航走 → 界面全黑且无法恢复（用户实测：AI 会话 markdown 链接）。
  // 应用是 SPA，不存在合法的同窗导航场景，一律阻止；http(s) 外链由渲染层
  // window.open → setWindowOpenHandler → shell.openExternal 走系统浏览器。
  // 程序化 loadURL/loadFile 不触发 will-navigate（Electron 契约），初始加载不受影响。
  //
  // 例外：location.reload()（阶段 13 profile 切换的全量状态复位 reloadApp）也走
  // will-navigate 且目标 URL 与当前一致——被拦截后 reload 静默失效，切换实例
  // "无反应"（用户实测）。放行 URL 不变的导航（= reload），仅拦截真正的跳转。
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url === mainWindow?.webContents.getURL()) {
      return
    }
    console.warn('[melon-desktop] blocked same-window navigation to:', url)
    event.preventDefault()
  })

  if (process.env.MELON_DEV) {
    await mainWindow.loadURL('http://localhost:5173')
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    await mainWindow.loadFile(path.join(__dirname, '../frontend/index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

// ── wss/https 远程实例证书 TOFU（语义对齐 cloud-tunnel 未公开的设计文档 §11）──
// 渲染层 new WebSocket 拿不到证书错误细节（onerror 无详情），纯浏览器环境做不了
// TOFU 界面；Electron 主进程的 setCertificateVerifyProc 能拿到证书与校验结果，
// 在此做"首连/变更弹指纹确认"（系统信任链通过的不介入），信任指纹持久化
// userData/trusted-certs.json。决策矩阵与防重入逻辑见 cert-trust.ts。
// setPath 已在上文执行（模块顺序保证），此处 userData 即重定向后的目录
const certTrustFile = path.join(app.getPath('userData'), 'trusted-certs.json')
let certTrustStore = loadStore(certTrustFile)
const certGate = new CertDialogGate()

/** 证书确认弹窗（changed=指纹与上次信任的不一致，文案警示中间人可能） */
async function confirmCertDialog(host: string, fingerprint: string, changed: boolean): Promise<boolean> {
  if (mainWindow == null || mainWindow.isDestroyed()) {
    return false // 无窗口可交互：fail-safe 拒绝，不盲目信任
  }
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: changed ? '远程实例证书已变更' : '远程实例证书不受信任',
    message: changed
      ? `主机 ${host} 的证书与上次信任的不一致`
      : `主机 ${host} 使用了系统不信任的证书（自签 / IP 证书属预期）`,
    detail: [
      `目标主机：${host}`,
      '证书 SHA-256 指纹：',
      formatFingerprint(fingerprint),
      '',
      changed
        ? '若你确知服务器更换过证书（重新自签 / 换正式证书），核对新指纹后可继续；否则可能存在中间人，建议取消并排查。'
        : '仅当你能核对该指纹（如服务器上 openssl x509 -fingerprint -sha256 的输出）时才信任；信任一次后本机长期生效（同 SSH known_hosts），拒绝后本次会话内不再打扰。',
    ].join('\n'),
    buttons: ['信任并连接', '取消'],
    defaultId: 1, // 安全默认：回车 = 取消
    cancelId: 1,
    noLink: true,
  })
  return response === 0
}

/**
 * 证书确认过程事件 → 渲染层（preload cert.onEvent）。
 *
 * 确认弹窗由主进程模态阻塞，但渲染层的 WS 握手超时（5s）/ boot 兜底（10s）仍在
 * 独立计时——人工核对指纹几乎必然超时，连接先被判负销毁，用户点「信任」后
 * callback(0) 恢复的是一条无人消费的僵尸握手，页面停在「无法连接」，须重启应用
 * 才能连上（信任其实已持久化）。dialog 事件让渲染层把握手/兜底超时放宽到人工
 * 确认量级（信任放行的是同一条挂起握手，onopen 正常到达）；trusted 事件供已判负
 * 落 error 态的 boot 自动重跑（"唤醒挂起连接"语义对齐 cloud-tunnel 未公开的设计文档 §11）。
 */
function sendCertEvent(ev: { type: 'dialog' | 'trusted' | 'rejected'; host: string }): void {
  if (mainWindow == null || mainWindow.isDestroyed()) return
  try {
    mainWindow.webContents.send('cert:event', ev)
  } catch (err) {
    console.warn('[melon-desktop] send cert event failed:', err)
  }
}

/** 证书校验接线：0=信任 / -2=拒绝（语义见 electron.d.ts setCertificateVerifyProc） */
function setupCertificateTrust(): void {
  session.defaultSession.setCertificateVerifyProc((request, callback) => {
    const { hostname: host } = request
    const fingerprint = request.certificate.fingerprint
    const decision = decide(request.verificationResult, certTrustStore, host, fingerprint)
    if (decision === 'ok' || decision === 'trusted') {
      callback(0)
      return
    }
    const key = CertDialogGate.key(host, fingerprint)
    if (certGate.isRejected(key)) {
      // 本会话已明确拒绝：自动重连退避（最长 30s 一轮）不重弹，静默维持拒绝
      callback(-2)
      return
    }
    void certGate
      .run(key, async () => {
        sendCertEvent({ type: 'dialog', host })
        return confirmCertDialog(host, fingerprint, decision === 'changed')
      })
      .then((accepted) => {
        if (!accepted) {
          certGate.markRejected(key)
          sendCertEvent({ type: 'rejected', host })
          console.warn('[melon-desktop] remote certificate rejected by user:', host)
          callback(-2)
          return
        }
        certTrustStore = upsertTrusted(certTrustStore, host, fingerprint)
        try {
          saveStore(certTrustFile, certTrustStore)
        } catch (err) {
          console.error('[melon-desktop] save trust store failed:', err) // 持久化失败不阻断本次连接
        }
        sendCertEvent({ type: 'trusted', host })
        console.log('[melon-desktop] remote certificate trusted:', host, normalizeFingerprint(fingerprint))
        callback(0)
      })
      .catch((err) => {
        // 弹窗/持久化异常：fail-safe 拒绝，绝不因异常放行未确认证书
        console.error('[melon-desktop] certificate confirm failed:', err)
        callback(-2)
      })
  })
}

app.whenReady().then(async () => {
  // 证书 TOFU 须在 any 网络请求前就绪（首窗加载即可能命中远程资源）
  setupCertificateTrust()
  if (process.env.MELON_DEV) {
    console.log('[melon-desktop] dev mode: waiting for manual backend...')
    wsUrl = `ws://127.0.0.1:${WS_PORT}`
    skipAuth = false
    try {
      await waitForPort(WS_PORT, 30000)
    } catch (err) {
      console.error('[melon-desktop] backend not ready, open window anyway:', err)
    }
  } else {
    try {
      const userDir = path.join(app.getPath('userData'), 'melon')
      bridge = await startBridge({ userDir })
      wsUrl = `ws://127.0.0.1:${bridge.wsPort}`
      skipAuth = true
      console.log('[melon-desktop] bridge started on port', bridge.wsPort)
      // D1 身份鉴别探测：预选 HTTP 端口上轮询 /healthz，要求 pid === 后端子进程
      // pid（取代旧的 waitForPort(9100) 盲信探测——TCP 可连 ≠ 是我们的后端）。
      // 失败不阻塞开窗，只损失 hosted 视图加载，主日志留诊断（占用者 pid/版本）。
      try {
        if (bridge.backend.pid == null) throw new Error('backend child pid unavailable')
        const info = await waitForBackendIdentity(bridge.httpPort, bridge.backend.pid, 5000)
        httpBase = `http://127.0.0.1:${bridge.httpPort}`
        console.log('[melon-desktop] backend http ready:', httpBase, 'version:', info.version)
      } catch (err) {
        console.error('[melon-desktop] backend http identity check failed, hosted plugin views unavailable:', err)
      }
    } catch (err) {
      console.error('[melon-desktop] bridge startup failed:', err)
    }
  }
  await createWindow()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

app.on('window-all-closed', () => {
  bridge?.stop()
  app.quit()
})

app.on('before-quit', () => {
  bridge?.stop()
})
