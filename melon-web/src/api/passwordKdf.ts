// 客户端密码派生（未公开的设计文档 §2 / 未公开的设计文档 §6）：后端运行时零明文密码。
// 本文件是派生常量的唯一前端定义点——iterations / dkLen / hash 与
// melon-sys/test-tools/kdf-vector.json 同源锁定（TS / Rust / Python 三端 golden vector
// 一致，改任何值必须重新生成向量文件，否则全员登不上）。

import { rpcClient, authState } from './client'

export const KDF = {
  iterations: 210_000,
  dkLen: 32,
  hash: 'SHA-256',
} as const

/** hex 字符串 → bytes（salt 与派生值统一 hex 编码，未公开的设计文档 §6 约定） */
function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error(`无效的 salt hex 编码: "${hex.slice(0, 16)}"`)
  }
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * PBKDF2-HMAC-SHA256(password, saltHex) → derived hex（64 字符）。
 * Web Crypto 原生实现（浏览器 / Electron renderer 均可用），零依赖；
 * 210k 迭代实测约 100-300ms，登录/改密各执行一次。
 */
export async function derive(password: string, saltHex: string): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: KDF.hash, salt: hexToBytes(saltHex), iterations: KDF.iterations },
    keyMaterial,
    KDF.dkLen * 8,
  )
  return bytesToHex(new Uint8Array(bits))
}

/**
 * prepare + 派生一步完成：取实例 salt 再派生。
 * salt 命中缓存（rpcClient 内 username → salt）时免一次 prepare 往返（改密两步提交
 * 同 username 复用）。未命中时分连接态两路：
 * - 未认证（登录中）：client/prepare 握手帧（连接层拦截、不经 Router），Target 填
 *   '#host' 仅为满足必填签名；
 * - 已认证：#core-user user/prepare 普通 RPC——重置他人密码/新建用户的目标 salt 不在
 *   登录缓存里，认证后仍发 client/prepare 会命中 #host 的 Method not found。
 * mock 模式下两路均路由 mockCall（mock 返回固定 salt，派生照常执行——保持真实路径
 * 行为，§9）。
 */
export async function prepareAndDerive(username: string, password: string): Promise<string> {
  const cached = rpcClient.getCachedSalt(username)
  if (cached) {
    return derive(password, cached)
  }
  const res: any = authState.isAuthenticated
    ? await rpcClient.call('#core-user', 'user/prepare', { username })
    : await rpcClient.call('#host', 'client/prepare', { username })
  const salt = res?.salt
  if (typeof salt !== 'string' || salt.length === 0) {
    throw new Error('prepare 未返回有效 salt')
  }
  rpcClient.cacheSalt(username, salt)
  return derive(password, salt)
}
