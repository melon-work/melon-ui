// cert-trust 纯逻辑单测：node --test（tsc 编译后跑 dist/cert-trust.test.js）

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  CertDialogGate,
  decide,
  formatFingerprint,
  loadStore,
  normalizeFingerprint,
  saveStore,
  upsertTrusted,
  type TrustStore,
} from './cert-trust'

const FP = '6F3A9B'.padEnd(64, '0') // 大写冒号输入形态测试用
const FP2 = 'aa' + '11'.repeat(31)

test('指纹归一：去冒号/空白 + 小写（Chromium 大写冒号形态 → 存储形态）', () => {
  const chromiumStyle = FP.match(/../g)!.join(':')
  assert.equal(normalizeFingerprint(chromiumStyle), FP.toLowerCase())
  assert.equal(normalizeFingerprint(`  ${FP.toLowerCase()} \n`), FP.toLowerCase())
})

test('指纹展示：openssl x509 -fingerprint -sha256 同款冒号大写形态', () => {
  assert.equal(
    formatFingerprint(FP.toLowerCase()),
    FP.match(/../g)!.join(':')
  )
  assert.equal(formatFingerprint(FP2), FP2.match(/../g)!.join(':').toUpperCase())
})

test('决策矩阵：ok / unknown / trusted / changed', () => {
  const store: TrustStore = { trusted: [{ host: '82.157.163.96', fingerprint: FP.toLowerCase() }] }
  // 系统校验通过 + 无 pin → ok（不弹窗）
  assert.equal(decide('OK', { trusted: [] }, 'a.example', FP), 'ok')
  assert.equal(decide('ok', { trusted: [] }, 'a.example', FP), 'ok', '大小写不敏感')
  // 校验失败 + 无 pin → unknown（首连确认）
  assert.equal(decide('CERT_AUTHORITY_INVALID', { trusted: [] }, '82.157.163.96', FP), 'unknown')
  // pin 匹配（即使 Chromium 拒绝自签）→ trusted
  assert.equal(decide('CERT_AUTHORITY_INVALID', store, '82.157.163.96', FP), 'trusted')
  assert.equal(decide('CERT_AUTHORITY_INVALID', store, '82.157.163.96', FP.toUpperCase()), 'trusted', '指纹大小写不敏感')
  // pin 不匹配 → changed（换证书/中间人，须重新确认）
  assert.equal(decide('CERT_AUTHORITY_INVALID', store, '82.157.163.96', FP2), 'changed')
  // stale pin + 系统/正式 CA 校验通过 → ok（升级正式证书免弹窗，对齐 tunnel 语义）
  assert.equal(decide('OK', store, '82.157.163.96', FP2), 'ok')
  // host 隔离：别的 host 的 pin 不生效
  assert.equal(decide('CERT_AUTHORITY_INVALID', store, 'other.example', FP), 'unknown')
})

test('upsertTrusted：同 host 覆盖（一主机一 pin）', () => {
  let store = upsertTrusted({ trusted: [] }, 'h1', FP)
  store = upsertTrusted(store, 'h2', FP2)
  assert.equal(store.trusted.length, 2)
  store = upsertTrusted(store, 'h1', FP2)
  assert.equal(store.trusted.length, 2)
  assert.deepEqual(
    store.trusted.find((e) => e.host === 'h1'),
    { host: 'h1', fingerprint: FP2 }
  )
})

test('信任库持久化往返 + 损坏文件 fail-safe 空库', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'melon-cert-trust-'))
  const file = path.join(dir, 'trusted-certs.json')
  try {
    // 缺失 → 空库
    assert.deepEqual(loadStore(file), { trusted: [] })
    // 往返
    const store = upsertTrusted(upsertTrusted({ trusted: [] }, 'h1', FP.toUpperCase()), 'h2', FP2)
    saveStore(file, store)
    assert.deepEqual(loadStore(file), store)
    // 损坏 JSON → 空库（重新确认而非崩溃/盲目信任）
    fs.writeFileSync(file, '{broken', 'utf8')
    assert.deepEqual(loadStore(file), { trusted: [] })
    // 结构异常（trusted 非数组/条目缺字段）→ 空库/过滤
    fs.writeFileSync(file, '{"trusted": "nope"}', 'utf8')
    assert.deepEqual(loadStore(file), { trusted: [] })
    fs.writeFileSync(file, JSON.stringify({ trusted: [{ host: 'h1' }, 'junk', { host: 'h2', fingerprint: FP }] }), 'utf8')
    assert.deepEqual(loadStore(file), { trusted: [{ host: 'h2', fingerprint: FP.toLowerCase() }] })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('CertDialogGate：并发合并为一次确认 + 会话级拒绝缓存', async () => {
  const gate = new CertDialogGate()
  let confirmCalls = 0
  const confirm = async () => {
    confirmCalls++
    await new Promise((r) => setTimeout(r, 20))
    return true
  }
  const key = CertDialogGate.key('82.157.163.96', FP)
  // 三路并发校验（自动重连窗口期）→ 只弹一次
  const results = await Promise.all([gate.run(key, confirm), gate.run(key, confirm), gate.run(key, confirm)])
  assert.deepEqual(results, [true, true, true])
  assert.equal(confirmCalls, 1)
  // 结束后 pending 清空：可再次发起（如用户主动重试）
  assert.equal(await gate.run(key, confirm), true)
  assert.equal(confirmCalls, 2)
  // 拒绝缓存：标记后 isRejected 生效
  gate.markRejected(key)
  assert.ok(gate.isRejected(key))
  assert.ok(!gate.isRejected(CertDialogGate.key('82.157.163.96', FP2)))
  assert.ok(!gate.isRejected(CertDialogGate.key('other', FP)))
})
