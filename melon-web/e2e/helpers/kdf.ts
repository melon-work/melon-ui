/**
 * e2e 裸 RPC 认证的密码派生（阶段 13 新协议）。
 *
 * 与前端 src/api/passwordKdf.ts 的 KDF 常量同源锁定：PBKDF2-HMAC-SHA256、
 * iterations=210000、dkLen=32，salt 与派生值均为 hex 编码（未公开的设计文档 §6 约定）。
 * 后端 client/prepare 返回实例 salt 后，e2e 侧用本函数把明文密码派生成
 * secret 发 client/authorize；user/create 的 password 字段同样要求派生值
 * （先按目标用户名 prepare 取 salt）。
 */
import { pbkdf2Sync } from 'node:crypto'

/** PBKDF2-HMAC-SHA256(password, saltHex) → derived hex（与前端 passwordKdf.derive 等价） */
export function deriveHex(password: string, saltHex: string): string {
  return pbkdf2Sync(password, Buffer.from(saltHex, 'hex'), 210_000, 32, 'sha256').toString('hex')
}
