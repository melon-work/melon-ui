/**
 * 稳定设备标识（cookie 载体）：
 * - authorize 时随 attributes.deviceId 上报，服务端作同设备会话顶替键
 *   （每设备恒一条，反复密码登录不再累积 session）
 * - 载体选 cookie 而非 localStorage：cookie 按 domain 匹配不区分端口——
 *   dev(5173) 与后端托管(19100) 共享同一 deviceId，同一浏览器不被记成两台
 *   （localStorage 按 origin 三元组分裂）。deviceId 是非敏感随机标识，
 *   随请求传播无隐私实质（first-party，GitHub _device_id 同款）
 * - 不加 Secure（保持 http 本机形态可用；被篡改后果仅记账偏差）
 * - 1 年过期自续；清 cookie = 新设备（顶替不到旧条目，走上限兜底）
 */

const COOKIE_NAME = 'melon.deviceId'
const MAX_AGE_SECONDS = 365 * 24 * 60 * 60

function readCookie(name: string): string | null {
  for (const part of document.cookie.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    if (part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim()
      return value || null
    }
  }
  return null
}

/** 读取（不存在则生成）本设备稳定标识；每次调用自续有效期 */
export function getDeviceId(): string {
  let id = readCookie(COOKIE_NAME)
  if (!id) {
    id = crypto.randomUUID()
  }
  // 无条件覆写：自续过期时间（写入即续期）
  document.cookie = `${COOKIE_NAME}=${id}; Max-Age=${MAX_AGE_SECONDS}; Path=/; SameSite=Lax`
  return id
}
