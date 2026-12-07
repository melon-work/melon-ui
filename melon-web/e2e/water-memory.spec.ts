/**
 * Water 记忆面板 e2e（#water-memory memory-panel 全链路）
 *
 * Mock 模式场景：
 * 1. 左图标栏 📒（title="Water 记忆"）→ water-memory-view left 面板打开
 * 2. mock 种子条目渲染（mock/water.ts 四类各一条；'melon 前端端口约定' 被更新过 → "更新于"）
 * 3. type 过滤 tabs：切"用户偏好"只剩 user 条目，切回"全部"恢复
 * 4. 新建：＋ → memory-edit-dialog → 填类型/标题/内容 → 保存 → 新行出现
 * 5. 展开：点击行展开全文 + 编辑/删除操作；编辑预填（标题只读性不适用，type 只读）
 * 6. 删除：ModalDialog 确认（.dialog-overlay .dialog-btn.primary）→ 行消失
 *
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 *   （.env 默认 VITE_USE_MOCK=false；5173 被既有真实模式 dev server 占用时 vite 自动换端口，
 *    用 PLAYWRIGHT_BASE_URL=http://localhost:5174 指向 mock server）
 * 运行：npx playwright test e2e/water-memory.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('water-memory.spec.ts')

async function login(page: Page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', {
    timeout: 15000,
  })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
  await page.locator('.welcome-page .recent-item').first().click()
  await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
  await page.waitForTimeout(500)
}

/** 激活左侧「Water 记忆」面板（LeftIconBar 📒 title="Water 记忆"） */
async function openMemoryPanel(page: Page) {
  await page.locator('.left-icon-bar .icon-btn[title="Water 记忆"]').click()
  await page.waitForSelector('.water-memory-view', { timeout: 10000 })
  await page.waitForTimeout(300)
}

/** 展开行（若刷新后已保持展开态则不再点击——点击是 toggle，重复点会收起） */
async function expandRow(row: ReturnType<Page['locator']>) {
  if (await row.locator('.op-btn', { hasText: '删除' }).isVisible()) return
  await row.click()
  await expect(row.locator('.op-btn', { hasText: '删除' })).toBeVisible()
}

test('记忆面板全链路：列表/过滤/新增/展开/编辑/删除', async ({ page }) => {
  await login(page)
  await openMemoryPanel(page)

  // ── 1. mock 种子条目渲染（四类各一条） ──
  await expect(page.locator('.memory-row').filter({ hasText: '回复用中文' })).toBeVisible()
  await expect(page.locator('.memory-row').filter({ hasText: '不要主动重构无关代码' })).toBeVisible()
  await expect(page.locator('.memory-row').filter({ hasText: 'melon 前端端口约定' })).toBeVisible()
  await expect(page.locator('.memory-row').filter({ hasText: '协议分帧规范位置' })).toBeVisible()
  // 被更新过的条目（updatedAt > createdAt）显示"更新于"
  await expect(page.locator('.memory-row').filter({ hasText: 'melon 前端端口约定' }).locator('.memory-time'))
    .toContainText('更新于')

  // ── 2. type 过滤：切"用户偏好"只剩 user 条目 ──
  await page.locator('.filter-tab[data-type="user"]').click()
  await expect(page.locator('.memory-row')).toHaveCount(1)
  await expect(page.locator('.memory-row').filter({ hasText: '回复用中文' })).toBeVisible()
  // 切回"全部"恢复
  await page.locator('.filter-tab[data-type=""]').click()
  await expect(page.locator('.memory-row')).toHaveCount(4)

  // ── 3. 新增：headerActions ＋ → dialog 填表保存 ──
  await page.locator('.left-panel .panel-header button').filter({ hasText: '＋' }).click()
  await page.waitForSelector('.memory-edit-dialog', { timeout: 10000 })
  await page.locator('.memory-edit-dialog select').selectOption('project')
  await page.locator('.memory-edit-dialog input[placeholder^="如同类标题"]').fill('e2e-测试记忆')
  await page.locator('.memory-edit-dialog textarea').fill('e2e 新增的记忆内容')
  await page.locator('.memory-edit-dialog .dialog-btn.primary').click()
  await page.waitForSelector('.memory-edit-dialog', { state: 'detached', timeout: 10000 })
  const row = page.locator('.memory-row').filter({ hasText: 'e2e-测试记忆' })
  await expect(row).toBeVisible()

  // ── 4. 展开：点击行显示全文 + 编辑/删除 ──
  await expandRow(row)
  await expect(row.locator('.memory-content')).toContainText('e2e 新增的记忆内容')
  await expect(row.locator('.op-btn', { hasText: '编辑' })).toBeVisible()
  await expect(row.locator('.op-btn', { hasText: '删除' })).toBeVisible()

  // ── 5. 编辑：dialog 预填 + type 只读徽标，改标题保存 ──
  await row.locator('.op-btn', { hasText: '编辑' }).click()
  await page.waitForSelector('.memory-edit-dialog', { timeout: 10000 })
  await expect(page.locator('.memory-edit-dialog input[placeholder^="如同类标题"]')).toHaveValue('e2e-测试记忆')
  await expect(page.locator('.memory-edit-dialog .type-readonly')).toContainText('项目')
  await expect(page.locator('.memory-edit-dialog select')).toHaveCount(0)
  await page.locator('.memory-edit-dialog input[placeholder^="如同类标题"]').fill('e2e-测试记忆-改')
  await page.locator('.memory-edit-dialog .dialog-btn.primary').click()
  await page.waitForSelector('.memory-edit-dialog', { state: 'detached', timeout: 10000 })
  // 更新后行仍在（标题已变），编辑过的条目显示"更新于"
  const editedRow = page.locator('.memory-row').filter({ hasText: 'e2e-测试记忆-改' })
  await expect(editedRow).toBeVisible()
  await expect(editedRow.locator('.memory-time')).toContainText('更新于')

  // ── 6. 删除：ModalDialog 确认 → 行消失 ──
  await expandRow(editedRow)
  await editedRow.locator('.op-btn', { hasText: '删除' }).click()
  await page.waitForSelector('.dialog-overlay', { timeout: 5000 })
  await expect(page.locator('.dialog-overlay')).toContainText('删除后不可恢复')
  await page.locator('.dialog-overlay .dialog-btn.primary').click()
  await expect(page.locator('.memory-row').filter({ hasText: 'e2e-测试记忆' })).toHaveCount(0, { timeout: 10000 })
})
