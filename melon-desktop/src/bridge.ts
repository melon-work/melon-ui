/**
 * stdio <-> WebSocket 桥接模块
 *
 * stdio 后端无鉴权（#client-stdio 直接注册），但前端只能用 WebSocket 通信。
 * 本模块在主进程起一个本地 WS server，把 WS 消息原样写入后端 stdin，
 * 后端 stdout 的字节原样广播给 WS 客户端，实现"前端 WS -> 桥接 -> 后端 stdio"。
 *
 * 帧格式：stdio 与 WS 共用 melon_protocol::Codec（LSP 风格帧），字节布局完全一致，
 * 桥接层不需要做格式转换，只做字节透传。
 */
import { WebSocketServer, WebSocket } from 'ws'
import type { ChildProcess } from 'node:child_process'
import { startStdioBackend, stopBackendProcess, type StartBackendOptions } from './backend'

export interface BridgeHandle {
  /** 桥接 WS server 监听端口（随机分配） */
  wsPort: number
  /** 后端子进程 */
  backend: ChildProcess
  /** 后端自身的 WS 服务端端口（--ws CLI 指定，供 cloud-tunnel 绑定直连） */
  backendWsPort: number
  /** 后端 melon-http 静态托管端口（--http-addr CLI 指定，hosted 插件视图基址） */
  httpPort: number
  /** 停止桥接与后端 */
  stop: () => void
}

/**
 * 启动 stdio 后端 + 本地 WS 桥接 server。
 * 返回桥接端口，前端连 `ws://127.0.0.1:{wsPort}` 即可。
 *
 * 注意：WebSocketServer 的端口绑定是异步的，必须等待 'listening' 事件
 * 触发后 address() 才返回有效值，否则返回 null。
 */
export async function startBridge(options: StartBackendOptions = {}): Promise<BridgeHandle> {
  // 1. 启动 stdio 后端（附带 --ws / --http-addr 动态预选端口与 --user-dir；
  //    cloud-tunnel 经宿主 system/services 查询取址，无 env 注入）
  const { proc: backend, backendWsPort, httpPort } = await startStdioBackend(options)

  // 2. 起随机端口 WS server（127.0.0.1，无防火墙提示），桥接 stdin/stdout
  return new Promise((resolve, reject) => {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })

    wss.once('listening', () => {
      const addr = wss.address()
      if (!addr || typeof addr === 'string') {
        reject(new Error(`bridge wss.address() invalid: ${addr}`))
        return
      }
      const wsPort = addr.port

      // 3. 后端 stdout -> 所有 WS 客户端（原样透传字节）
      //    前端 JsonRpcClient 已实现 LSP 帧解析（buffer + Content-Length），
      //    即使 stdout chunk 跨帧边界也能正确重组。
      backend.stdout?.on('data', (chunk: Buffer) => {
        for (const client of wss.clients) {
          if (client.readyState === WebSocket.OPEN) {
            client.send(chunk)
          }
        }
      })

      // 4. WS -> 后端 stdin（原样写入）
      //    前端每个 WS Binary message 是一个完整 LSP 帧，
      //    直接写入 stdin，后端 FramedRead<Codec> 能正确解析。
      wss.on('connection', (ws: WebSocket) => {
        ws.on('message', (data: Buffer) => {
          try {
            backend.stdin?.write(data)
          } catch (e) {
            console.error('[bridge] stdin.write error:', e)
          }
        })
      })

      resolve({
        wsPort,
        backend,
        backendWsPort,
        httpPort,
        stop: () => {
          wss.close()
          stopBackendProcess(backend)
        },
      })
    })

    wss.once('error', (err: Error) => {
      reject(err)
    })
  })
}
