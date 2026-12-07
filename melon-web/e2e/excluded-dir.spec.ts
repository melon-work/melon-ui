import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'
import * as fs from 'fs'
import * as path from 'path'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('excluded-dir.spec.ts')
// learn1 的 .gitignore 含 /target——新默认 useGitignore=false 下 L1 不参与
// （gitignore 是版本管理语义 ≠ 监听排除语义），target/ 默认完全不被排除
const TEST_PROJECT_PATH = 'F:\\learn\\rust\\learn1'
const SETTINGS_PATH = path.join(TEST_PROJECT_PATH, '.melon', 'settings.json')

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

function cleanupProbes() {
  for (const p of ['target', 'node_modules', 'normal-dir']) {
    const full = path.join(TEST_PROJECT_PATH, p)
    if (fs.existsSync(full)) fs.rmSync(full, { recursive: true, force: true })
  }
}

test.describe('默认行为（useGitignore=false：gitignore 不参与监听排除）', () => {
  test.beforeEach(async ({ page }) => {
    cleanupProbes()
    // 清空 L2 差量（避免上次运行残留 target/ 排除）
    fs.mkdirSync(path.dirname(SETTINGS_PATH), { recursive: true })
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify({ watch: { add: [], remove: [] } }))
    await login(page)
    await openProject(page, TEST_PROJECT_PATH)
  })

  test('target/（.gitignore 有 /target）变化全量实时推送', async ({ page }) => {
    // 外部新建 target/ → 树立刻出现（gitignore 内容默认不参与排除）
    fs.mkdirSync(path.join(TEST_PROJECT_PATH, 'target'))
    await expect(treeItem(page, 'target')).toBeVisible({ timeout: 6000 })

    // 展开后内部文件创建也实时推送（gitignore /target 不再吞掉事件）
    await treeItem(page, 'target').click()
    fs.writeFileSync(path.join(TEST_PROJECT_PATH, 'target', 'inner-live.txt'), 'x')
    await expect(treeItem(page, 'inner-live.txt')).toBeVisible({ timeout: 6000 })

    // 外部删除 target/ → 树立刻移除
    fs.rmSync(path.join(TEST_PROJECT_PATH, 'target'), { recursive: true, force: true })
    await expect(treeItem(page, 'target')).toHaveCount(0, { timeout: 6000 })
  })

  test('node_modules/（内置默认排除）条目增删同步、内部变化展开重读可见', async ({ page }) => {
    // 条目自身增删 → 树实时同步（plugin-fs 放行排除条目自身事件）
    fs.mkdirSync(path.join(TEST_PROJECT_PATH, 'node_modules'))
    await expect(treeItem(page, 'node_modules')).toBeVisible({ timeout: 6000 })

    // 首次展开 readDir 显示内部文件
    fs.writeFileSync(path.join(TEST_PROJECT_PATH, 'node_modules', 'pkg-marker.txt'), 'x')
    await treeItem(page, 'node_modules').click()
    await expect(treeItem(page, 'pkg-marker.txt')).toBeVisible({ timeout: 5000 })

    fs.rmSync(path.join(TEST_PROJECT_PATH, 'node_modules'), { recursive: true, force: true })
    await expect(treeItem(page, 'node_modules')).toHaveCount(0, { timeout: 6000 })
  })
})

test.describe('显式排除后（L2 差量 add target/）', () => {
  test.beforeEach(async ({ page }) => {
    cleanupProbes()
    // L2 显式排除 target/（用户主动声明的监听排除，非 gitignore 默认）
    fs.mkdirSync(path.dirname(SETTINGS_PATH), { recursive: true })
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify({ watch: { add: ['target/'] } }))
    await login(page)
    await openProject(page, TEST_PROJECT_PATH)
  })

  test.afterAll(async () => {
    // 恢复空差量（learn1 是真实项目，不残留测试配置）
    if (fs.existsSync(SETTINGS_PATH)) {
      fs.writeFileSync(SETTINGS_PATH, JSON.stringify({ watch: { add: [], remove: [] } }))
    }
  })

  test('排除目录条目自身增删仍同步', async ({ page }) => {
    fs.mkdirSync(path.join(TEST_PROJECT_PATH, 'target'))
    await expect(treeItem(page, 'target')).toBeVisible({ timeout: 6000 })

    fs.rmSync(path.join(TEST_PROJECT_PATH, 'target'), { recursive: true, force: true })
    await expect(treeItem(page, 'target')).toHaveCount(0, { timeout: 6000 })
  })

  test('排除目录内部变化不推送（性能保护）但展开重读可见', async ({ page }) => {
    // 建一个 target 并放入文件
    const targetPath = path.join(TEST_PROJECT_PATH, 'target')
    fs.mkdirSync(targetPath)
    await expect(treeItem(page, 'target')).toBeVisible({ timeout: 6000 })
    fs.writeFileSync(path.join(targetPath, 'inner.txt'), 'x')

    // 展开 target：readDir 应显示 inner.txt（首次展开本来就 readDir）
    await treeItem(page, 'target').click()
    await expect(treeItem(page, 'inner.txt')).toBeVisible({ timeout: 5000 })

    // 折叠 → 外部再建一个文件 → 展开（强制重读）→ 可见
    await treeItem(page, 'target').click() // 折叠
    await page.waitForTimeout(300)
    fs.writeFileSync(path.join(targetPath, 'inner2.txt'), 'y')
    await treeItem(page, 'target').click() // 展开 → 强制 readDir
    await expect(treeItem(page, 'inner2.txt')).toBeVisible({ timeout: 5000 })
  })
})
