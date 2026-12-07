import { spawn, ChildProcess } from 'node:child_process'
import path from 'node:path'
import net from 'node:net'
import fs from 'node:fs'
import { appendDesktopLog, StderrTail } from './desktop-log'

/** 后端 WS 监听端口（仅 dev 模式用，开发者手动 cargo run --ws） */
export const WS_PORT = 9001

/** 解析后端 exe 路径：开发期用 cargo 产物，打包后用 resources 目录 */
function resolveBackendPath(): string {
  if (process.env.MELON_DEV) {
    return path.resolve(__dirname, '../../../melon-sys/target/debug/melon-app.exe')
  }
  return path.join(process.resourcesPath!, 'melon-backend', 'melon-app.exe')
}

/** 后端工作目录（含 config/ data/ plugins/） */
function resolveBackendCwd(): string {
  if (process.env.MELON_DEV) {
    return path.resolve(__dirname, '../../../melon-sys')
  }
  return path.join(process.resourcesPath!, 'melon-backend')
}

/** 确保后端运行时所需目录存在 */
function ensureRuntimeDirs(cwd: string): void {
  for (const dir of ['plugins', 'logs']) {
    fs.mkdirSync(path.join(cwd, dir), { recursive: true })
  }
}

/**
 * 启动 stdio 模式后端（生产模式）。
 * 后端以 stdio 为主通道（#client-stdio 直接注册，无鉴权，scope=["*"]，
 * 经 stdin/stdout 收发 LSP 帧），同时通过 CLI 参数在预选的空闲端口上额外开：
 *   - `--ws 127.0.0.1:<port>`：仅回环 WS 服务端——cloud-tunnel 插件的绑定连接
 *     需要直连本地服务端（stdio 桥随机端口且身份共享，不可作为连接目标；
 *     打包配置 websocket.enabled=false）。插件经宿主 system/services 查询取址。
 *   - `--http-addr 127.0.0.1:<port>`：melon-http 静态托管（hosted 插件视图 /
 *     /ws 反代），desktop 以预选端口构造 httpBase 注入渲染层。
 * 预选是唯一姿势：stdio 模式后端 stdout 被帧协议占用，事后解析实际端口不可行。
 * 返回 ChildProcess 与两个预选端口。
 */
export interface StartBackendOptions {
  /** 用户数据根目录（--user-dir，通常由 main.ts 传入 <userData>/melon） */
  userDir?: string
}

/** 构造后端 CLI 参数（纯函数，便于单测验证） */
export function buildBackendArgs(opts: {
  wsPort: number
  httpPort: number
  userDir?: string
}): string[] {
  const args = ['--ws', `127.0.0.1:${opts.wsPort}`, '--http-addr', `127.0.0.1:${opts.httpPort}`]
  if (opts.userDir && opts.userDir.trim().length > 0) {
    args.push('--user-dir', opts.userDir)
  }
  return args
}

/** 从 Electron userData 派生后端 --user-dir */
export function resolveUserDir(userDataDir: string): string {
  return path.join(userDataDir, 'melon')
}

export async function startStdioBackend(options: StartBackendOptions = {}): Promise<{
  proc: ChildProcess
  backendWsPort: number
  httpPort: number
}> {
  const exe = resolveBackendPath()
  const cwd = resolveBackendCwd()
  const wsPort = await findFreePort()
  const httpPort = await findFreePort()
  const args = buildBackendArgs({ wsPort, httpPort, userDir: options.userDir })
  console.log('[melon-desktop] starting backend (stdio):', exe, 'cwd:', cwd, 'args:', args.join(' '))

  ensureRuntimeDirs(cwd)

  const proc = spawn(
    exe,
    args,
    {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    },
  )

  // stderr 是后端日志，转发到主进程（不污染 stdio 帧通道）；同时留尾部环形缓冲
  // 供退出记录引用（Rust panic 消息走 stderr 且不进 tracing 文件日志）
  const stderrTail = new StderrTail()
  proc.stderr?.on('data', d => {
    stderrTail.push(d)
    process.stderr.write(`[backend] ${d}`)
  })
  proc.on('exit', (code, signal) => {
    console.log('[backend] exited with code', code)
    // 退出原因落盘（GUI 进程 stderr 无处附着，2026-11-18 外部强杀事故死因零证据）。
    // 正常退出（app 退出时 bridge.stop 的 taskkill）与异常退出（崩溃/被杀）在此都有据可查
    appendDesktopLog(
      `[backend] exited code=${code} signal=${signal ?? ''} pid=${proc.pid} exe=${exe}`,
      path.join(cwd, 'logs'),
    )
    if (stderrTail.text().trim()) {
      appendDesktopLog(`[backend] stderr tail:\n${stderrTail.text()}`, path.join(cwd, 'logs'))
    }
  })
  proc.on('error', err => {
    console.error('[backend] spawn error:', err)
    appendDesktopLog(`[backend] spawn error: ${err.message}`, path.join(cwd, 'logs'))
  })

  return { proc, backendWsPort: wsPort, httpPort }
}

/** 探测一个空闲端口（listen(0) 内核分配，'listening' 后读取，立即释放）。
 * 端口绑定是异步的——listen() 返回后立即同步调 address() 会得到 null
 * （bridge.ts 对 WebSocketServer 的注释同坑），必须等 'listening' 事件。
 * 存在理论上的 TOCTOU 窗口（释放到后端绑定之间可能被抢占），本机场景
 * 概率极低；真发生时被 waitForBackendIdentity 的 pid 鉴别显式捕获（见下）。 */
function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', err => reject(err))
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = addr && typeof addr === 'object' ? addr.port : null
      server.close()
      if (port == null) reject(new Error('findFreePort: failed to get port'))
      else resolve(port)
    })
  })
}

/** 单次 HTTP GET，解析 JSON 响应体（裸 socket 实现，不依赖 fetch） */
function httpGetJson(port: number, requestPath: string, timeoutMs: number): Promise<any> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1')
    const chunks: Buffer[] = []
    const timer = setTimeout(() => {
      sock.destroy()
      reject(new Error(`GET ${requestPath} timeout after ${timeoutMs}ms`))
    }, timeoutMs)
    sock.once('connect', () => {
      sock.write(`GET ${requestPath} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`)
    })
    sock.on('data', (d: Buffer) => chunks.push(d))
    sock.once('error', err => {
      clearTimeout(timer)
      reject(err)
    })
    sock.once('close', () => {
      clearTimeout(timer)
      const body = Buffer.concat(chunks).toString()
      const idx = body.indexOf('\r\n\r\n')
      if (idx === -1) {
        reject(new Error(`invalid response (no header/body split): ${body.slice(0, 120)}`))
        return
      }
      try {
        resolve(JSON.parse(body.slice(idx + 4)))
      } catch (e) {
        reject(e)
      }
    })
  })
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export interface HealthzInfo {
  app: string
  version: string
  pid: number
}

/**
 * D1 身份鉴别探测：轮询 `GET /healthz` 直到 **pid === 后端子进程 pid**（主判据，
 * 可确定性识别端口被外部进程占用——含同版本僵尸进程；version 仅次要比对）。
 * 取代旧的 waitForPort(9100) 盲信探测（TCP 可连 ≠ 是我们的后端）：
 *   - 探测超时（被"哑"占用 / 后端启动失败）→ 报错；
 *   - pid 不匹配（被真实 HTTP 服务抢占，TOCTOU）→ 立即报错，诊断含占用者。
 */
export async function waitForBackendIdentity(
  httpPort: number,
  expectedPid: number,
  timeoutMs = 5000,
): Promise<HealthzInfo> {
  const start = Date.now()
  // eslint-disable-next-line no-constant-condition
  while (true) {
    let info: any
    try {
      info = await httpGetJson(httpPort, '/healthz', 1000)
    } catch (err) {
      if (Date.now() - start > timeoutMs) {
        throw new Error(`backend healthz not ready on port ${httpPort} in ${timeoutMs}ms: ${err}`)
      }
      await sleep(200)
      continue
    }
    if (typeof info?.pid !== 'number') {
      if (Date.now() - start > timeoutMs) {
        throw new Error(`backend healthz on port ${httpPort} returned invalid payload: ${JSON.stringify(info)}`)
      }
      await sleep(200)
      continue
    }
    if (info.pid !== expectedPid) {
      // 端口被其他 HTTP 服务占用（预选 TOCTOU）：确定性失败，不再重试
      throw new Error(
        `port ${httpPort} occupied by another process (pid=${info.pid}, app=${info.app}, version=${info.version}), ` +
          `expected backend pid=${expectedPid}. hosted plugin views unavailable; please restart.`,
      )
    }
    if (typeof info.version === 'string' && !/^\d+\.\d+\.\d+/.test(info.version)) {
      console.warn('[melon-desktop] backend healthz version looks unusual:', info.version)
    }
    return info as HealthzInfo
  }
}

/** 轮询探测端口是否就绪（dev 模式用） */
export function waitForPort(port: number, timeoutMs: number): Promise<void> {
  const start = Date.now()
  return new Promise((resolve, reject) => {
    const tryConnect = () => {
      const sock = net.connect(port, '127.0.0.1')
      sock.once('connect', () => {
        sock.destroy()
        resolve()
      })
      sock.once('error', () => {
        sock.destroy()
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`backend port ${port} not ready in ${timeoutMs}ms`))
        } else {
          setTimeout(tryConnect, 200)
        }
      })
    }
    tryConnect()
  })
}

/** 停止指定后端进程（Windows 下 taskkill 整个进程树） */
export function stopBackendProcess(proc: ChildProcess | null): void {
  if (!proc || proc.killed) return
  const pid = proc.pid
  if (!pid) return

  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/f', '/t'], { windowsHide: true })
  } else {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // 进程可能已退出
    }
  }
}
