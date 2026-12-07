// JSON-RPC 2.0 types

export interface JsonRpcRequest {
  jsonrpc: '2.0'
  id: number | string | null
  method: string
  params?: any
}

export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: number | string | null
  result?: any
}

export interface JsonRpcErrorResponse {
  jsonrpc: '2.0'
  id: number | string | null
  error: {
    code: number
    message: string
    data?: any
  }
}

export interface JsonRpcNotification {
  jsonrpc: '2.0'
  method: string
  params?: any
}

export type JsonRpcMessage = JsonRpcRequest | JsonRpcResponse | JsonRpcErrorResponse | JsonRpcNotification

export interface AuthState {
  isConnected: boolean
  isAuthenticated: boolean
  /**
   * 当前连接是否已授权可用（区别于 isAuthenticated 的「用户已登录」语义）。
   * - isAuthenticated：用户已登录，UI 据此显示主界面/登录页（重连后保留，避免闪烁）
   * - isReady：当前 WS 连接已完成 authorize 握手、可发 RPC（断连置 false，重连 re-authorize 成功后置 true）
   * App.vue 的 ready 监听用 isReady，避免重连后用「脏」的 isAuthenticated 误触发工作区重载。
   */
  isReady: boolean
  isConnecting: boolean
  lastError?: string
}
