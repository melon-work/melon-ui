// ws 类型声明（@types/ws 安装失败时的 fallback）
declare module 'ws' {
  import { EventEmitter } from 'node:events'

  export class WebSocket extends EventEmitter {
    static readonly CONNECTING: number
    static readonly OPEN: number
    static readonly CLOSING: number
    static readonly CLOSED: number
    readonly readyState: number
    constructor(address: string, options?: any)
    send(data: Buffer | string, cb?: (err?: Error) => void): void
    send(data: Buffer | string, options: any, cb?: (err?: Error) => void): void
    close(): void
    on(event: 'message', listener: (data: Buffer, isBinary: boolean) => void): this
    on(event: 'close', listener: () => void): this
    on(event: 'error', listener: (err: Error) => void): this
    on(event: string, listener: (...args: any[]) => void): this
  }

  export class WebSocketServer extends EventEmitter {
    constructor(options?: { host?: string; port?: number; path?: string })
    readonly clients: Set<WebSocket>
    address(): { port: number; family: string; address: string }
    close(cb?: () => void): void
    on(event: 'connection', listener: (ws: WebSocket) => void): this
    on(event: 'error', listener: (err: Error) => void): this
    on(event: string, listener: (...args: any[]) => void): this
  }
}
