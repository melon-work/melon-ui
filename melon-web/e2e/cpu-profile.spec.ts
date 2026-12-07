import { test } from '@playwright/test'
import * as path from 'path'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const SPEC_USER = getSpecAccount('cpu-profile.spec.ts')
const REAL = !!process.env.MELON_E2E_REAL_BACKEND
// 仓库外的大工程，默认 仓库根同级 ai-test/melon-sys，可用 MELON_E2E_BIG_PROJECT 覆盖
const BIG_PROJECT = process.env.MELON_E2E_BIG_PROJECT ?? path.resolve(__dirname, '../../../../ai-test/melon-sys')

test('cpu-profile: 打开 README 卡死定位', async ({ page, context }) => {
  test.skip(!REAL, '需 MELON_E2E_REAL_BACKEND=1')
  test.setTimeout(120000)

  await page.goto('http://localhost:5175')
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await ensureAccounts()
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app, .welcome-page', { timeout: 15000 })

  await page.evaluate(async (path: string) => {
    const mod = (await import('/src/composables/useEventBus.ts')) as any
    mod.emit('workspace:load', { rootPath: path, restore: false })
  }, BIG_PROJECT)
  await page.waitForTimeout(3000)

  const client = await context.newCDPSession(page)
  await client.send('Profiler.enable')
  await client.send('Profiler.start')

  await Promise.race([
    page.evaluate(async () => {
      const mod = (await import('/src/composables/useEventBus.ts')) as any
      mod.emitViewAction({ viewId: 'editor', action: 'open', params: { filePath: 'README.md' } })
    }),
    page.waitForTimeout(3000),
  ])
  await page.waitForTimeout(8000)

  const { profile } = await client.send('Profiler.stop')
  const nodes: any[] = (profile as any).nodes || []
  const top = nodes
    .filter((n) => n.callFrame?.functionName)
    .map((n) => ({
      fn: n.callFrame.functionName,
      url: (n.callFrame.url || '').split('/').slice(-2).join('/'),
      line: n.callFrame.lineNumber,
      hits: n.hitCount || 0,
    }))
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 20)
  console.log('[profile] top functions by hitCount:')
  for (const t of top) console.log(`  ${t.hits}\t${t.fn}\t${t.url}:${t.line}`)
  console.log('[profile] total nodes:', nodes.length)
})
