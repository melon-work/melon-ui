// D1 真机验证：waitForBackendIdentity 三例（desktop pid 身份鉴别探测）
// 1. 正例：预选端口上的 healthz pid === 指定 pid → 返回 HealthzInfo
// 2. 反例（被真实 HTTP 服务占用，pid 不匹配）→ 显式报错含占用者诊断
// 3. 反例（被"哑"占用：WS 端口对 HTTP GET 无响应）→ 超时报错
const { waitForBackendIdentity } = require('./dist/backend.js')

async function main() {
  // 正例：实例 A（http 9110，pid 26960）
  const t0 = Date.now()
  const info = await waitForBackendIdentity(9110, 26960, 5000)
  console.log(`[1] PASS pid 匹配: app=${info.app} version=${info.version} pid=${info.pid} (${Date.now() - t0}ms)`)

  // 反例：同端口、错误 pid（模拟端口被外部 HTTP 进程抢占）
  try {
    await waitForBackendIdentity(9110, 999999, 5000)
    console.log('[2] FAIL 应当报错')
    process.exit(1)
  } catch (e) {
    const msg = String(e.message || e)
    if (msg.includes('occupied by another process') && msg.includes('pid=26960')) {
      console.log(`[2] PASS pid 不匹配显式报错（诊断含占用者）: ${msg.slice(0, 90)}...`)
    } else {
      console.log(`[2] FAIL 报错形状不符: ${msg}`)
      process.exit(1)
    }
  }

  // 反例：哑占用——实例 B 的 WS 端口 1127（TCP 可连但对 HTTP GET 无响应）
  try {
    await waitForBackendIdentity(1127, 27872, 5000)
    console.log('[3] FAIL 应当超时')
    process.exit(1)
  } catch (e) {
    const msg = String(e.message || e)
    if (msg.includes('not ready') && msg.includes('5000ms')) {
      console.log(`[3] PASS 哑占用探测超时报错: ${msg.slice(0, 70)}...`)
    } else {
      console.log(`[3] FAIL 报错形状不符: ${msg}`)
      process.exit(1)
    }
  }
}

main().then(
  () => console.log('ALL PASS'),
  (e) => {
    console.error('UNEXPECTED FAIL:', e)
    process.exit(1)
  },
)
