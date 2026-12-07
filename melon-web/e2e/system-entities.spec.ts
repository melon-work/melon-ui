/**
 * 阶段 8c e2e：插件系统页（SystemEntitiesView，entity/list 全实体视图）
 *
 * 覆盖：
 *   - 左侧图标栏 🧰 入口打开系统页
 *   - 三分组渲染（核心组件 host 置顶 + 3 internal / 外部插件 2 / 客户端 1）
 *   - type 徽标（host/internal/plugin-stdio/client-ws）
 *   - 行点击 → main 区实体详情页（id/version/provides + 分组徽标）
 *   - stateChanged 联动（stop 外部插件 → 系统页状态更新）
 *   - 管理页与系统页分工（listInstalled 收窄后不含内部插件）
 *
 * Mock 基线（src/mock/entity.ts + src/mock/plugin.ts）：
 *   host 1 + internal 3（#core-config/#core-user/#core-info 信息面门面，权限体系 §5.2）
 *   + 外部 2（#plugin-ai-claude Running / #plugin-demo-stopped Stopped）+ client 1（mock-user，client-ws）
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/system-entities.spec.ts --reporter=line
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('system-entities.spec.ts')

async function login(page: Page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
  await Promise.race([
    page.waitForSelector('.tree-content .tree-item', { timeout: 15000 }),
    page.waitForSelector('.project-panel .open-btn', { timeout: 15000 }),
    page.waitForSelector('.welcome-page', { timeout: 15000 }),
  ])
  await page.waitForTimeout(500)
}

function group(page: Page, label: string): Locator0 {
  return page.locator('.group-header', { hasText: label })
}

type Locator0 = ReturnType<Page['locator']>

function row(page: Page, name: string): Locator0 {
  return page.locator('.entity-item', { hasText: name }).first()
}

async function openView(page: Page) {
  await page.locator('.left-icon-bar .icon-btn[title="插件系统"]').click()
  await expect(page.locator('.system-entities-view')).toBeVisible({ timeout: 5000 })
}

test.describe('插件系统页（Mock）', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await openView(page)
  })

  test('三分组渲染 + host 置顶', async ({ page }) => {
    await expect(group(page, '核心组件 (4)')).toBeVisible()
    await expect(group(page, '外部插件 (2)')).toBeVisible()
    await expect(group(page, '客户端 (1)')).toBeVisible()

    // host 置顶：核心组件组第一行是 Melon Host
    const first = page.locator('.group').first().locator('.entity-row .entity-name').first()
    await expect(first).toHaveText('Melon Host')

    // type 徽标
    await expect(row(page, 'Melon Host').locator('.type-badge')).toHaveText('host')
    await expect(row(page, 'Config 配置中心').locator('.type-badge')).toHaveText('internal')
    await expect(row(page, 'AI Claude').locator('.type-badge')).toHaveText('plugin-stdio')
    await expect(row(page, 'mock-user').locator('.type-badge')).toHaveText('client-ws')

    // 状态：host/internal Running；demo-stopped Stopped
    await expect(row(page, 'Melon Host').locator('.state-text')).toHaveText('Running')
    await expect(row(page, 'Demo Stopped').locator('.state-text')).toHaveText('Stopped')
  })

  test('行点击 → main 区实体详情页：id/version/provides + 分组徽标', async ({ page }) => {
    await row(page, 'Config 配置中心').click()
    const detail = page.locator('.main-area .system-entity-detail-view')
    await expect(detail).toBeVisible()
    await expect(detail).toContainText('#core-config')
    await expect(detail).toContainText('v0.1.0')
    await expect(detail.locator('.section-provides .method-name').first()).toHaveText('config/get')
    await expect(detail.locator('.group-badge')).toHaveText('核心组件')

    // 面板无展开态（详情已迁 main 区）；重开同一实体 → detailId 去重激活同一 tab
    expect(await row(page, 'Config 配置中心').locator('.entity-detail').count()).toBe(0)
    await row(page, 'Config 配置中心').click()
    await expect(page.locator('.main-area .system-entity-detail-view')).toHaveCount(1)
  })

  test('搜索过滤（按类型 host 命中 1 条）', async ({ page }) => {
    await page.locator('.system-entities-view .search-input').fill('client-ws')
    await expect(page.locator('.entity-item')).toHaveCount(1)
    await expect(row(page, 'mock-user')).toBeVisible()
  })

  test('stateChanged 联动：stop 外部插件 → 系统页状态更新', async ({ page }) => {
    // 经 DEV 钩子直调管理操作（与按钮同源 mock 管线）
    await page.evaluate(async () => {
      await window.__melonPluginApi.stop('#plugin-ai-claude')
    })
    await expect(row(page, 'AI Claude').locator('.state-text')).toHaveText('Stopped', {
      timeout: 5000,
    })

    // unload → 实体从系统页移除
    await page.evaluate(async () => {
      await window.__melonPluginApi.unload('#plugin-ai-claude')
    })
    await expect(row(page, 'AI Claude')).toHaveCount(0, { timeout: 5000 })
    await expect(group(page, '外部插件 (1)')).toBeVisible()
  })

  test('与插件管理页分工：管理页无内部插件', async ({ page }) => {
    await page.locator('.left-icon-bar .icon-btn[title="插件"]').click()
    await expect(page.locator('.plugins-view')).toBeVisible()
    // 管理页仅外部插件（8c 收窄）
    await expect(page.locator('.plugin-card')).toHaveCount(2)
    await expect(page.locator('.plugin-card', { hasText: '#core-config' })).toHaveCount(0)
  })
})
