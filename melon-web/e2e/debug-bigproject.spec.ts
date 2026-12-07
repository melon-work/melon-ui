import { test } from '@playwright/test'
import * as path from 'path'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const SPEC_USER = getSpecAccount('debug-bigproject.spec.ts')
const REAL = !!process.env.MELON_E2E_REAL_BACKEND
// 仓库外的大工程，默认 仓库根同级 ai-test/melon-sys，可用 MELON_E2E_BIG_PROJECT 覆盖
const BIG_PROJECT = process.env.MELON_E2E_BIG_PROJECT ?? path.resolve(__dirname, '../../../../ai-test/melon-sys')

test('height-chain: editor view display/height/activeViewId', async ({ page }) => {
  test.skip(!REAL, '需 MELON_E2E_REAL_BACKEND=1')
  test.setTimeout(90000)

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

  await page.evaluate(async () => {
    const mod = (await import('/src/composables/useEventBus.ts')) as any
    mod.emitViewAction({ viewId: 'editor', action: 'open', params: { filePath: 'README.md' } })
  })

  // 等 .editor-view attached（EditorView 挂载），立即打印 display/height（在 setModel 前）
  let mounted = false
  try {
    await page.waitForSelector('.editor-view', { state: 'attached', timeout: 8000 })
    mounted = true
  } catch (e) {
    console.log('[height-chain] .editor-view NOT attached')
  }

  const info = await Promise.race([
    page.evaluate(async () => {
      const fmt = (el: HTMLElement | null) => {
        if (!el) return 'NOT_FOUND'
        const r = el.getBoundingClientRect()
        const cs = getComputedStyle(el)
        return `${r.width.toFixed(0)}x${r.height.toFixed(0)} display=${cs.display} visibility=${cs.visibility} height=${cs.height}`
      }
      const out: Record<string, any> = {}
      out['.main-area'] = fmt(document.querySelector('.main-area') as HTMLElement | null)
      out['.tab-content'] = fmt(document.querySelector('.tab-content') as HTMLElement | null)
      out['.main-view'] = fmt(document.querySelector('.main-view') as HTMLElement | null)
      out['.editor-view'] = fmt(document.querySelector('.editor-view') as HTMLElement | null)
      out['.editor-groups'] = fmt(document.querySelector('.editor-groups') as HTMLElement | null)
      try {
        const mod = (await import('/src/composables/useModelManager.ts')) as any
        out['activeViewId'] = mod.modelManager?.activeViewId?.value
        out['activeTabId'] = mod.modelManager?.activeTabId?.value
      } catch (e) { out['activeViewId'] = 'ERR' }
      return out
    }),
    page.waitForTimeout(3000).then(() => ({ error: 'TIMEOUT' })),
  ])

  console.log('[height-chain] mounted:', mounted)
  console.log('[height-chain]', JSON.stringify(info, null, 2))
})
