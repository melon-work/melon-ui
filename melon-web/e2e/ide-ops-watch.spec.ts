import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'
import * as fs from 'fs'
import * as path from 'path'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('ide-ops-watch.spec.ts')
// 仓库根下的临时目录（由本规格文件位置推导：e2e/ -> melon-web -> melon-ui -> 仓库根）
const TEST_PROJECT_PATH = path.resolve(__dirname, '../../../tmp/watch-test2')

async function login(page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', { timeout: 15000 })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
}

async function openProject(page, projectPath: string) {
  // 启动默认收起面板：左面板收起时先点左侧图标栏 📁 展开（已展开则不动作，防误收起）
  if (await page.locator('.left-panel.collapsed').count()) {
    await page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' }).click()
  }
  const openBtn = page.locator('.project-panel .open-btn')
  await expect(openBtn).toBeVisible({ timeout: 10000 })
  await openBtn.click()
  const dialog = page.locator('.open-folder-dialog')
  await expect(dialog).toBeVisible({ timeout: 10000 })
  await page.locator('.path-input').fill(projectPath)
  await page.locator('.path-input').press('Enter')
  await page.waitForSelector('.file-list .file-item', { timeout: 10000 })
  await page.locator('.dialog-btn.primary').filter({ hasText: /打开/ }).click()
  await expect(dialog).toHaveCount(0, { timeout: 10000 })
  await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
  await page.waitForTimeout(1500) // 等深扫描 watcher rebuild 稳定
}

function treeItem(page, label: string) {
  return page.locator(`.project-panel .tree-content .tree-item:has(.tree-label:text-is("${label}"))`)
}

/** 在空白处（根目录）右键 → 菜单项 */
async function contextMenuOnBlank(page, menuLabel: string) {
  await page.locator('.project-panel .tree-content').click({ button: 'right' })
  const item = page.locator('.context-menu .menu-item').filter({ hasText: menuLabel })
  await item.first().click()
}

test.describe('IDE 右键操作的文件树同步', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => {
      const t = msg.text()
      if (msg.type() === 'error' || t.includes('[ProjectPanel]')) {
        console.log(`[console ${msg.type()}] ${t}`)
      }
    })
    // 清理残留
    for (const p of ['ide-dir', 'ide-file.txt']) {
      const full = path.join(TEST_PROJECT_PATH, p)
      if (fs.existsSync(full)) fs.rmSync(full, { recursive: true, force: true })
    }
    await login(page)
    await openProject(page, TEST_PROJECT_PATH)
  })

  test('IDE 新建文件夹 → 树立刻显示', async ({ page }) => {
    await contextMenuOnBlank(page, '新建文件夹')
    const input = page.locator('.input-dialog input')
    await expect(input).toBeVisible()
    await input.fill('ide-dir')
    await input.press('Enter')

    // 不重新展开，直接断言节点出现
    await expect(treeItem(page, 'ide-dir')).toBeVisible({ timeout: 5000 })
  })

  test('IDE 新建文件 → 树立刻显示', async ({ page }) => {
    await contextMenuOnBlank(page, '新建文件')
    const input = page.locator('.input-dialog input')
    await expect(input).toBeVisible()
    await input.fill('ide-file.txt')
    await input.press('Enter')

    await expect(treeItem(page, 'ide-file.txt')).toBeVisible({ timeout: 5000 })
  })

  test('IDE 删除文件夹 → 树立刻移除', async ({ page }) => {
    // 前置：先建好文件夹（直接磁盘创建并等树同步，或用 IDE 流程）
    fs.mkdirSync(path.join(TEST_PROJECT_PATH, 'ide-dir'), { recursive: true })
    // 外部创建会推 create 事件 → 树应出现
    await expect(treeItem(page, 'ide-dir')).toBeVisible({ timeout: 8000 })

    // 右键该文件夹 → 删除 → 确认
    await treeItem(page, 'ide-dir').click({ button: 'right' })
    await page.locator('.context-menu .menu-item').filter({ hasText: '删除' }).first().click()
    const confirm = page.locator('.dialog-overlay').filter({ hasText: /删除|确认/ }).locator('button').filter({ hasText: /确认|删除|确定/ }).first()
    await confirm.click()

    await expect(treeItem(page, 'ide-dir')).toHaveCount(0, { timeout: 5000 })
  })

  test('外部删除文件 → 树立刻移除', async ({ page }) => {
    fs.writeFileSync(path.join(TEST_PROJECT_PATH, 'ide-file.txt'), 'x')
    await expect(treeItem(page, 'ide-file.txt')).toBeVisible({ timeout: 8000 })
    fs.unlinkSync(path.join(TEST_PROJECT_PATH, 'ide-file.txt'))
    await expect(treeItem(page, 'ide-file.txt')).toHaveCount(0, { timeout: 5000 })
  })

  // ── 子目录场景（回归：上级目录展开状态下，子目录内容的增删同步）──

  test('子目录内：外部新建文件夹/文件 + 删除 → 已展开的上级树立刻同步', async ({ page }) => {
    const subPath = path.join(TEST_PROJECT_PATH, 'sub-dir')
    // 前置：磁盘上建子目录（含一个种子文件）——beforeEach 已 login+openProject
    fs.mkdirSync(subPath, { recursive: true })
    fs.writeFileSync(path.join(subPath, 'seed.txt'), 'seed')

    // 等子目录出现在树中（外部 create 事件 → 树同步），然后展开它
    await treeItem(page, 'sub-dir').click()
    await expect(treeItem(page, 'seed.txt')).toBeVisible({ timeout: 8000 })

    // 1. 外部在子目录里新建文件夹 → 树立刻显示
    fs.mkdirSync(path.join(subPath, 'nested-dir'))
    await expect(treeItem(page, 'nested-dir')).toBeVisible({ timeout: 6000 })

    // 2. 外部在子目录里新建文件 → 树立刻显示
    fs.writeFileSync(path.join(subPath, 'new-file.txt'), 'x')
    await expect(treeItem(page, 'new-file.txt')).toBeVisible({ timeout: 6000 })

    // 3. 外部删除子目录里的文件 → 树立刻移除
    fs.unlinkSync(path.join(subPath, 'new-file.txt'))
    await expect(treeItem(page, 'new-file.txt')).toHaveCount(0, { timeout: 6000 })

    // 4. 外部删除子目录里的文件夹 → 树立刻移除
    fs.rmSync(path.join(subPath, 'nested-dir'), { recursive: true, force: true })
    await expect(treeItem(page, 'nested-dir')).toHaveCount(0, { timeout: 6000 })
  })
})
