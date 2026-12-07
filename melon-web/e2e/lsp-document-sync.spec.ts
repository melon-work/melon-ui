/**
 * LSP 文档同步 e2e 测试 — 未公开的设计文档 §8.1 验证方案
 *
 * 运行环境：Mock 模式（VITE_USE_MOCK=true），无需真实 rust-analyzer。
 * 启动方式：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 访问：http://localhost:5173，默认账号 admin / admin
 *
 * 覆盖用例：
 * - TC-02-01: 打开 .rs 文件 → 编辑器加载内容
 * - TC-02-02: 编辑 .rs 文件 → 等待诊断推送 → ProblemsView 出现诊断
 * - TC-02-03: 编辑器出现波泑线（monaco marker）
 * - TC-02-04: 关闭 .rs 标签 → 诊断清空
 * - TC-02-05: 多标签同文件 → 诊断正确显示（切换标签后诊断保持）
 *
 * Mock 行为（src/mock/lsp.ts scheduleMockDiagnostics）：
 *   - didOpen/didChange 后 300ms 推送诊断
 *   - 含 "let x =" 且不含 "_x" → warning "未使用的变量: `x`"
 *   - 行尾为 println!("hello") 且不以 ; 结尾 → error "expected `;`"
 *
 * ProblemsView 选择器（src/views/problems/ProblemsView.vue）：
 *   - .problems-view / .problems-content / .file-group / .diagnostic-item
 *   - .sev-error / .sev-warning 标记严重性
 *   - .problems-empty 空状态
 *
 * Monaco marker 选择器：
 *   - .squiggly-error / .squiggly-warning（波泑线）
 */

import { test, expect } from '@playwright/test'
import * as path from 'path'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('lsp-document-sync.spec.ts')
// e2e 夹具工程（由本规格文件位置推导）
const TEST_PROJECT_PATH = path.join(__dirname, 'fixtures', 'test-rust-project')

const REAL_BACKEND = !!process.env.MELON_E2E_REAL_BACKEND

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

function normalizePath(p: string): string {
  return (p || '').replace(/[\\/]+/g, '/').toLowerCase()
}

/**
 * 校验当前已打开的工作区是否就是目标项目。
 * 读取文件树根节点的 title 属性（TreeNode.vue 将 node.path 暴露为原生 tooltip），
 * 规范化（小写 + 统一正斜杠）后与目标路径比对。
 * 不再仅以 Cargo.toml 文件名为判据，避免历史残留工作区（同样含 Cargo.toml）被误判。
 */
async function isCurrentWorkspace(page, expectedPath: string): Promise<boolean> {
  const rootItem = page.locator('.tree-content .tree-item').first()
  if ((await rootItem.count()) === 0) return false
  const title = await rootItem.getAttribute('title')
  if (!title) return false
  const expected = normalizePath(expectedPath)
  const current = normalizePath(title)
  return current === expected || current.endsWith(expected) || expected.endsWith(current)
}

async function openProject(page, path: string) {
  // 启动默认收起面板：左面板收起时先点左侧图标栏 📁 展开（已展开则不动作，防误收起）
  if (await page.locator('.left-panel.collapsed').count()) {
    await page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' }).click()
  }
  const openBtn = page.locator('.project-panel .open-btn')

  if (await openBtn.count() === 0) {
    await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
    await page.waitForTimeout(500)

    // 校验当前工作区是否就是目标项目（按完整路径，而非 Cargo.toml 文件名）
    const isTarget = await isCurrentWorkspace(page, path)
    if (isTarget) {
      return
    }

    // 不是目标项目（可能是后端启动时从 workspace.state.json 恢复的历史工作区），强制关闭
    await page.keyboard.press('Control+Shift+w')
    await page.waitForTimeout(1000)

    const discardBtn = page.locator('.dialog-box .dialog-btn').filter({ hasText: /不保存/ })
    if (await discardBtn.count() > 0) {
      await discardBtn.click()
      await page.waitForTimeout(500)
    }
  }

  // close-project 后左面板随工作区收起：重新展开以回到打开项目空态
  if (await page.locator('.left-panel.collapsed').count()) {
    await page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' }).click()
  }
  await expect(openBtn).toBeVisible({ timeout: 10000 })
  await openBtn.click()

  const dialog = page.locator('.open-folder-dialog')
  await expect(dialog).toBeVisible({ timeout: 10000 })

  const pathInput = page.locator('.path-input')
  await pathInput.fill(path)
  await pathInput.press('Enter')

  await page.waitForSelector('.file-list .file-item', { timeout: 10000 })

  const confirmBtn = page.locator('.dialog-btn.primary').filter({ hasText: /打开/ })
  await expect(confirmBtn).toBeVisible()
  await confirmBtn.click()

  await expect(dialog).toHaveCount(0, { timeout: 10000 })
  await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
  await page.waitForTimeout(800)
}

function getTreeItemByLabel(page, label: string) {
  return page.locator(`.tree-content .tree-item:has(.tree-label:text-is("${label}"))`)
}

async function openFileInEditor(page, label: string) {
  const existingTab = page.locator('.tabs-bar .tab').filter({ hasText: new RegExp(label) })
  if (await existingTab.count() > 0) {
    await existingTab.click()
    await page.waitForTimeout(500)
    return
  }
  const item = getTreeItemByLabel(page, label)
  await item.dblclick()
  const tab = page.locator('.tabs-bar .tab').filter({ hasText: new RegExp(label) })
  await expect(tab).toBeVisible({ timeout: 3000 })
  await page.waitForTimeout(800)
}

function getLspStatus(page) {
  return page.locator('.status-item').filter({ hasText: /rust-analyzer/ }).first()
}

/** 展开 src 文件夹并打开 main.rs */
async function openMainRs(page) {
  const srcItem = getTreeItemByLabel(page, 'src')
  await srcItem.click()
  await page.waitForTimeout(800)
  await openFileInEditor(page, 'main.rs')
}

/**
 * 在编辑器末尾追加触发 Mock 诊断的内容。
 * - "let x = 5" 触发 warning（未使用的变量）
 * - 'println!("hello")' 不带分号触发 error（expected `;`）
 *
 * 注意：使用 keyboard.type 逐字符输入，Monaco autoClosing 会自动补全
 * 引号/括号，最终文本仍为 println!("hello")，满足 Mock 检测规则。
 */
async function appendDiagnosticTrigger(page) {
  const editor = page.locator('.monaco-editor')
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  // 触发 warning：含 "let x =" 且不含 "_x"
  await page.keyboard.type('    let x = 5')
  await page.keyboard.press('Enter')
  // 触发 error：行尾 println!("hello") 不带分号
  await page.keyboard.type('    println!("hello")')
  // 等待 Mock 推送诊断（didChange 防抖 300ms + Mock setTimeout 300ms + 渲染）
  await page.waitForTimeout(1500)
}

/** 处理关闭标签时可能弹出的未保存确认对话框 */
async function handleUnsavedDialog(page) {
  const discardBtn = page
    .locator('.dialog-box .dialog-btn, .dialog-overlay button, .dialog-btn')
    .filter({ hasText: /不保存/ })
  if (await discardBtn.count() > 0) {
    await discardBtn.first().click()
    await page.waitForTimeout(500)
  }
}

test.describe('12-lsp-document-sync: 文档同步（Mock 模式）', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.log(`[console ${msg.type()}] ${msg.text()}`)
      }
    })
    await login(page)
    await openProject(page, TEST_PROJECT_PATH)
    // 等待 LSP 就绪（真实后端索引慢，需长超时；Mock 1.5s）
    const lspReadyTimeout = REAL_BACKEND ? 180000 : 12000
    await expect(getLspStatus(page)).toContainText('就绪', { timeout: lspReadyTimeout })
  })

  test('TC-02-01: 打开 .rs 文件 → 编辑器加载内容', async ({ page }) => {
    await openMainRs(page)

    // 验证 Monaco Editor 可见
    const editor = page.locator('.monaco-editor')
    await expect(editor).toBeVisible()

    // 验证编辑器加载了 Rust 内容（main.rs 应包含 fn）
    const editorText = page.locator('.monaco-editor .view-lines')
    await expect(editorText).toContainText('fn', { timeout: 5000 })

    // 验证标签页显示 main.rs
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /main\.rs/ })
    await expect(tab).toBeVisible()

    console.log('✅ TC-02-01 PASSED: 打开 .rs 文件编辑器加载内容')
  })

  test('TC-02-02: 编辑 .rs 文件 → ProblemsView 出现诊断', async ({ page }) => {
    await openMainRs(page)
    await appendDiagnosticTrigger(page)

    // 验证 ProblemsView 出现诊断项
    const problems = page.locator('.problems-view')
    await expect(problems).toBeVisible({ timeout: 5000 })
    const diagItems = page.locator('.problems-view .diagnostic-item')
    await expect(diagItems.first()).toBeVisible({ timeout: 8000 })

    // 应同时包含 error 和 warning（Mock 预设）
    await expect(page.locator('.problems-view .diagnostic-item.sev-error')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('.problems-view .diagnostic-item.sev-warning')).toBeVisible({ timeout: 5000 })

    console.log('✅ TC-02-02 PASSED: 编辑后 ProblemsView 出现诊断')
  })

  test('TC-02-03: 编辑器出现波泑线（monaco marker）', async ({ page }) => {
    await openMainRs(page)
    await appendDiagnosticTrigger(page)

    // Monaco marker 渲染为 .squiggly-error / .squiggly-warning
    const squiggly = page.locator('.monaco-editor .squiggly-error, .monaco-editor .squiggly-warning')
    await expect(squiggly.first()).toBeVisible({ timeout: 8000 })

    console.log('✅ TC-02-03 PASSED: 编辑器出现波泑线')
  })

  test('TC-02-04: 关闭 .rs 标签 → 诊断清空', async ({ page }) => {
    await openMainRs(page)
    await appendDiagnosticTrigger(page)

    // 确认诊断已出现
    await expect(page.locator('.problems-view .diagnostic-item').first()).toBeVisible({ timeout: 8000 })

    // 关闭 main.rs 标签
    const tab = page.locator('.tabs-bar .tab').filter({ hasText: /main\.rs/ })
    const closeBtn = tab.locator('.tab-close')
    await closeBtn.click()
    // 处理未保存确认（选择不保存）
    await handleUnsavedDialog(page)
    // 等待 Mock didClose 清空诊断（didClose 立即 emit 空 diagnostics）
    await page.waitForTimeout(1500)

    // 诊断应清空（ProblemsView 无诊断项）
    const remainingDiags = page.locator('.problems-view .diagnostic-item')
    await expect(remainingDiags).toHaveCount(0, { timeout: 5000 })

    console.log('✅ TC-02-04 PASSED: 关闭标签后诊断清空')
  })

  test('TC-02-05: 多标签同文件 → 诊断正确显示（切换标签后诊断保持）', async ({ page }) => {
    await openMainRs(page)
    await appendDiagnosticTrigger(page)
    await expect(page.locator('.problems-view .diagnostic-item').first()).toBeVisible({ timeout: 8000 })

    // 打开另一个文件标签（Cargo.toml）
    const cargoTab = page.locator('.tabs-bar .tab').filter({ hasText: /Cargo\.toml/ })
    if (await cargoTab.count() === 0) {
      await openFileInEditor(page, 'Cargo.toml')
    } else {
      await cargoTab.click()
    }
    await page.waitForTimeout(800)

    // 切回 main.rs 标签
    const mainTab = page.locator('.tabs-bar .tab').filter({ hasText: /main\.rs/ })
    await mainTab.click()
    await page.waitForTimeout(800)

    // 诊断应仍然显示（诊断按 uri 绑定，不随标签切换消失）
    await expect(page.locator('.problems-view .diagnostic-item').first()).toBeVisible({ timeout: 5000 })

    console.log('✅ TC-02-05 PASSED: 切换标签后诊断保持')
  })

  // 真实后端用例
  test('TC-02-REAL: 真实后端编辑触发 RA 重新分析推送诊断', async ({ page }) => {
    test.skip(!REAL_BACKEND, '真实后端用例：需 MELON_E2E_REAL_BACKEND=1 + rust-analyzer + 后端运行')
    test.setTimeout(300000) // 真实后端索引慢，单测 5 分钟
    // 真实后端需先等待 RA 索引完成
    await expect(getLspStatus(page)).toContainText('就绪', { timeout: 200000 })
    await openMainRs(page)
    // 真实 RA：删除分号制造错误，等待数秒后诊断刷新
    const editor = page.locator('.monaco-editor')
    await editor.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('const X: i32 = true;')  // 类型不匹配（i32 vs bool）触发 RA 诊断；无括号/引号不会被 Monaco 自动补全
    await page.waitForTimeout(5000)
    await expect(page.locator('.problems-view .diagnostic-item').first()).toBeVisible({ timeout: 30000 })
    console.log('✅ TC-02-REAL PASSED: 真实后端编辑触发诊断')
  })
})
