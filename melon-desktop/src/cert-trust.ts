// wss/https 远程实例证书 TOFU 信任（desktop 侧，语义对齐 cloud-tunnel 未公开的设计文档 §11）
//
// 纯逻辑层：不依赖 electron——主进程 main.ts 负责 session.setCertificateVerifyProc
// 接线与确认弹窗，本模块只做指纹归一/信任库/决策矩阵/弹窗防重入，保证可单测
// （node --test dist/cert-trust.test.js）。
//
// 决策矩阵（与 tunnel TOFU 一致）：
//   1. 已信任(pin)指纹匹配                → trusted（放行）
//   2. Chromium 自身校验通过（正式 CA/系统链）→ ok（放行；stale pin 不挡升级，
//      将来远程实例换正式证书免弹窗）
//   3. 有 pin 但不匹配                    → changed（换证书或中间人，重新人工确认）
//   4. 无 pin                             → unknown（首次，人工确认）
// 明确拒绝过的 (host, 指纹) 本会话内静默拒——渲染层自动重连退避最长 30s 一轮，
// 不缓存会形成确认弹窗风暴。

import fs from 'node:fs'

export interface TrustedEntry {
  host: string
  fingerprint: string
}

export interface TrustStore {
  trusted: TrustedEntry[]
}

/** 指纹归一：去冒号/空白 + 小写（Chromium 的 fingerprint 为大写冒号分隔 hex） */
export function normalizeFingerprint(fp: string): string {
  return fp.replace(/[:\s]/g, '').toLowerCase()
}

/** 指纹展示形态：冒号分隔大写（与 `openssl x509 -fingerprint -sha256` 输出一致） */
export function formatFingerprint(fp: string): string {
  const norm = normalizeFingerprint(fp)
  return (norm.match(/../g) ?? []).join(':').toUpperCase()
}

/** 读取信任库；缺失/损坏/结构异常一律按空库处理（fail-safe：重新确认而非盲目信任） */
export function loadStore(file: string): TrustStore {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed != null && typeof parsed === 'object' && Array.isArray((parsed as TrustStore).trusted)) {
      const trusted = (parsed as TrustStore).trusted.filter(
        (e): e is TrustedEntry =>
          e != null && typeof e === 'object' &&
          typeof e.host === 'string' && typeof e.fingerprint === 'string'
      ).map((e) => ({ host: e.host, fingerprint: normalizeFingerprint(e.fingerprint) }))
      return { trusted }
    }
  } catch {
    // 缺失（首启）/ JSON 损坏：空库起步
  }
  return { trusted: [] }
}

export function saveStore(file: string, store: TrustStore): void {
  fs.writeFileSync(file, JSON.stringify(store, null, 2), 'utf8')
}

/** 信任/换信任：同 host 覆盖（一主机一 pin） */
export function upsertTrusted(store: TrustStore, host: string, fingerprint: string): TrustStore {
  return {
    trusted: [
      ...store.trusted.filter((e) => e.host !== host),
      { host, fingerprint: normalizeFingerprint(fingerprint) },
    ],
  }
}

export type CertDecision = 'ok' | 'trusted' | 'changed' | 'unknown'

export function decide(
  verificationResult: string,
  store: TrustStore,
  host: string,
  fingerprint: string
): CertDecision {
  const fp = normalizeFingerprint(fingerprint)
  const pinned = store.trusted.find((e) => e.host === host)
  if (pinned != null && pinned.fingerprint === fp) {
    return 'trusted'
  }
  if (verificationResult.trim().toUpperCase() === 'OK') {
    return 'ok'
  }
  return pinned != null ? 'changed' : 'unknown'
}

/** 弹窗防重入 + 会话级拒绝缓存（真实弹窗由 main.ts 注入） */
export class CertDialogGate {
  private readonly pending = new Map<string, Promise<boolean>>()
  private readonly rejected = new Set<string>()

  static key(host: string, fingerprint: string): string {
    return `${host}|${normalizeFingerprint(fingerprint)}`
  }

  /** 本会话已明确拒绝：后续自动重连的校验请求静默拒（防弹窗风暴） */
  isRejected(key: string): boolean {
    return this.rejected.has(key)
  }

  markRejected(key: string): void {
    this.rejected.add(key)
  }

  /** 同一 (host,指纹) 的并发确认合并为一次弹窗，所有等待者拿到同一结果 */
  run(key: string, confirm: () => Promise<boolean>): Promise<boolean> {
    const existing = this.pending.get(key)
    if (existing != null) return existing
    const p = confirm().finally(() => {
      this.pending.delete(key)
    })
    this.pending.set(key, p)
    return p
  }
}
