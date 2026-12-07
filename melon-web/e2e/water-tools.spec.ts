/**
 * Water 工具注册表面板 e2e（#water-tools tools-panel 全链路）
 *
 * Mock 模式场景：
 * 1. 左图标栏 🛠️（title="Water 工具"）→ water-tools-view left 面板打开
 * 2. mock 种子 14 实现条目分 7 组渲染：自定义 2 / 内置 7 / 插件 · plugin-fast 1
 *    / agent 注入 1 / skill 注入 1 / memory 注入 1 / MCP · mock-fetch 1；组标题带计数
 * 3. 替代链演示：#plugin-fast 的 grep 生效（插件组），builtin grep 被替代
 *    （置灰 + "被 plugin:plugin-fast 替代"角标，治理面可见）
 * 4. risk 徽标三色（a 绿 6 / b 黄 5 / c 红 3）；name 等宽 + description 单行截断 + source 小字
 * 5. 按实现条目开关：禁用胜者（插件 grep）→ builtin grep 复活（角标消失）；
 *    恢复 → 替代关系还原
 * 6. 展开 custom 条目：description 全文 + parametersSchema 缩进 JSON + 执行绑定
 *    （target/method）；展开内置条目有开关无编辑按钮（治理靠开关）
 * 7. 新增：＋ → tool-edit-dialog → 填 name/schema/target/method → 保存 → 新行出现
 * 8. 编辑：预填（custom_ 前缀 + 后缀/schema/绑定）→ 改描述保存 → 行更新
 * 9. 删除：ModalDialog 确认 → 行消失（整组重发）
 * 10. 校验路径：非法后缀（大写/连字符）→ 前端实时拦截红字；
 *     schema.type 非 object（合法 JSON）→ 后端 mock -32126 错误显示在 submitError
 *
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 *   （.env 默认 VITE_USE_MOCK=false；5173 被既有真实模式 dev server 占用时 vite 自动换端口，
 *    用 PLAYWRIGHT_BASE_URL=http://localhost:5174 指向 mock server）
 * 运行：npx playwright test e2e/water-tools.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('water-tools.spec.ts')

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

/** 激活左侧「Water 工具」面板（LeftIconBar 🛠️ title="Water 工具"）。
 *  图标栏容量不足时该图标被收进"更多视图"溢出菜单——两条路径都走（e2e 视口 720p
 *  下 main 现状即为溢出态） */
async function openToolsPanel(page: Page) {
  const btn = page.locator('.left-icon-bar .icon-btn[title="Water 工具"]')
  if (await btn.isVisible()) {
    await btn.click()
  } else {
    await page.locator('[data-testid="icon-bar-overflow-top"]').click()
    await page.locator('.ctx-item').filter({ hasText: 'Water 工具' }).click()
  }
  await page.waitForSelector('.water-tools-view', { timeout: 10000 })
  await page.waitForTimeout(300)
}

/** 定位分组（按组标题文案过滤） */
function group(page: Page, title: string) {
  return page.locator('.tool-group').filter({
    has: page.locator('.group-title', { hasText: title }),
  })
}

/** 展开行（若刷新后已保持展开态则不再点击——点击是 toggle，重复点会收起） */
async function expandRow(row: ReturnType<Page['locator']>) {
  if (await row.locator('.schema-block').isVisible()) return
  await row.click()
  await expect(row.locator('.schema-block')).toBeVisible()
}

test('工具面板全链路：分组/替代链/开关/风险徽标/展开 execution/新增/编辑/删除', async ({ page }) => {
  await login(page)
  await openToolsPanel(page)

  // ── 1. 分组：7 组 + 组标题计数（custom → builtin → plugin → agent → skill → memory → mcp） ──
  await expect(page.locator('.tool-group')).toHaveCount(7)
  await expect(page.locator('.group-title').filter({ hasText: '自定义' })).toBeVisible()
  await expect(page.locator('.group-title').filter({ hasText: '内置' })).toBeVisible()
  await expect(page.locator('.group-title').filter({ hasText: '插件 · plugin-fast' })).toBeVisible()
  await expect(page.locator('.group-title').filter({ hasText: 'agent 注入' })).toBeVisible()
  await expect(page.locator('.group-title').filter({ hasText: 'skill 注入' })).toBeVisible()
  await expect(page.locator('.group-title').filter({ hasText: 'memory 注入' })).toBeVisible()
  await expect(page.locator('.group-title').filter({ hasText: 'MCP · mock-fetch' })).toBeVisible()
  await expect(group(page, '自定义').locator('.group-count')).toHaveText('2')
  await expect(group(page, '内置').locator('.group-count')).toHaveText('7')
  await expect(group(page, '插件 · plugin-fast').locator('.group-count')).toHaveText('1')

  // 种子 14 实现条目（2 custom + 7 builtin〔含被替代 grep〕+ 插件 grep + task
  // + skill_use + memory_save + mcp_fetch）
  await expect(page.locator('.tool-row')).toHaveCount(14)

  // ── 2. 替代链：插件 grep 生效，builtin grep 置灰 + "被 plugin:plugin-fast 替代"角标 ──
  const pluginGrep = group(page, '插件 · plugin-fast').locator('.tool-row').filter({ hasText: 'grep' })
  const builtinGrep = group(page, '内置').locator('.tool-row').filter({ hasText: 'grep' })
  await expect(pluginGrep).not.toHaveClass(/shadowed/)
  await expect(pluginGrep.locator('.shadow-badge')).toHaveCount(0)
  await expect(builtinGrep).toHaveClass(/shadowed/)
  await expect(builtinGrep.locator('.shadow-badge')).toContainText('被 plugin:plugin-fast 替代')

  // ── 3. risk 徽标三色分布（a 绿 6 / b 黄 5 / c 红 3——含被替代行） ──
  await expect(page.locator('.risk-badge.risk-a')).toHaveCount(6)
  await expect(page.locator('.risk-badge.risk-b')).toHaveCount(5)
  await expect(page.locator('.risk-badge.risk-c')).toHaveCount(3)

  // ── 4. 开关复活：禁用插件 grep（胜者）→ builtin grep 自动顶上 → 恢复还原 ──
  await pluginGrep.locator('.switch-btn').click()
  await expect(pluginGrep.locator('.disabled-badge')).toContainText('已禁用')
  await expect(builtinGrep.locator('.shadow-badge')).toHaveCount(0, { timeout: 10000 })
  await expect(builtinGrep).not.toHaveClass(/shadowed/)
  await pluginGrep.locator('.switch-btn').click()
  await expect(pluginGrep.locator('.disabled-badge')).toHaveCount(0)
  await expect(builtinGrep.locator('.shadow-badge')).toContainText('被 plugin:plugin-fast 替代')

  // ── 5. 展开 custom 条目：schema JSON + 执行绑定（target/method）+ 行操作 ──
  const customRow = page.locator('.tool-row').filter({ hasText: 'custom_git_branch_create' })
  await expect(customRow).toBeVisible()
  await expandRow(customRow)
  await expect(customRow.locator('.schema-block')).toContainText('"type": "object"')
  await expect(customRow.locator('.exec-block')).toContainText('#core-git')
  await expect(customRow.locator('.exec-block')).toContainText('git/branch')
  await expect(customRow.locator('.op-btn', { hasText: '编辑' })).toBeVisible()
  await expect(customRow.locator('.op-btn', { hasText: '删除' })).toBeVisible()
  // custom 组头部"清空自定义"
  await expect(group(page, '自定义').locator('.group-op')).toContainText('清空自定义')

  // ── 6. 展开内置条目：schema 可见 + 行内开关（治理面），无编辑/删除按钮 ──
  const builtinRead = group(page, '内置').locator('.tool-row').filter({ hasText: 'read' })
  await expandRow(builtinRead)
  await expect(builtinRead.locator('.schema-block')).toBeVisible()
  await expect(builtinRead.locator('.switch-btn')).toBeVisible()
  await expect(builtinRead.locator('.op-btn')).toHaveCount(0)
  await expect(builtinRead.locator('.exec-block')).toHaveCount(0)
  // 动态注入条目（agent 组）无开关（生命周期归 register/unregister）
  const taskRow = group(page, 'agent 注入').locator('.tool-row')
  await expect(taskRow.locator('.switch-btn')).toHaveCount(0)

  // ── 7. 新增：headerActions ＋ → dialog 填表保存 → 新行出现（custom 组 2 → 3） ──
  await page.locator('.left-panel .panel-header button').filter({ hasText: '＋' }).click()
  await page.waitForSelector('.tool-edit-dialog', { timeout: 10000 })
  await page.locator('[data-testid="tool-name-input"]').fill('e2e_probe')
  await page.locator('[data-testid="tool-desc-input"]').fill('e2e 新增的自定义工具')
  await page.locator('[data-testid="tool-schema-input"]')
    .fill('{"type":"object","properties":{"pattern":{"type":"string"}},"required":["pattern"]}')
  await page.locator('[data-testid="tool-target-select"]').selectOption('#core-search')
  await page.locator('[data-testid="tool-method-input"]').fill('search/glob')
  await page.locator('.tool-edit-dialog .dialog-btn.primary').click()
  await page.waitForSelector('.tool-edit-dialog', { state: 'detached', timeout: 10000 })
  const newRow = page.locator('.tool-row').filter({ hasText: 'custom_e2e_probe' })
  await expect(newRow).toBeVisible()
  await expect(group(page, '自定义').locator('.group-count')).toHaveText('3')
  // 新行执行绑定速览（⇄ target）
  await expect(newRow.locator('.exec-hint')).toContainText('#core-search')

  // ── 8. 编辑：dialog 预填（custom_ 前缀后缀/schema/target/method）→ 改描述保存 ──
  await expandRow(newRow)
  await newRow.locator('.op-btn', { hasText: '编辑' }).click()
  await page.waitForSelector('.tool-edit-dialog', { timeout: 10000 })
  await expect(page.locator('[data-testid="tool-name-input"]')).toHaveValue('e2e_probe')
  await expect(page.locator('.name-prefix')).toHaveText('custom_')
  await expect(page.locator('[data-testid="tool-desc-input"]')).toHaveValue('e2e 新增的自定义工具')
  await expect(page.locator('[data-testid="tool-schema-input"]')).toHaveValue(/"pattern"/)
  await expect(page.locator('[data-testid="tool-target-select"]')).toHaveValue('#core-search')
  await expect(page.locator('[data-testid="tool-method-input"]')).toHaveValue('search/glob')
  await page.locator('[data-testid="tool-desc-input"]').fill('e2e 改后的描述')
  await page.locator('.tool-edit-dialog .dialog-btn.primary').click()
  await page.waitForSelector('.tool-edit-dialog', { state: 'detached', timeout: 10000 })
  await expect(newRow).toContainText('e2e 改后的描述')
  await expect(group(page, '自定义').locator('.group-count')).toHaveText('3')

  // ── 9. 删除：ModalDialog 确认（整组重发）→ 行消失（custom 组 3 → 2） ──
  await expandRow(newRow)
  await newRow.locator('.op-btn', { hasText: '删除' }).click()
  await page.waitForSelector('.dialog-overlay', { timeout: 5000 })
  await expect(page.locator('.dialog-overlay')).toContainText('不可恢复')
  await page.locator('.dialog-overlay .dialog-btn.primary').click()
  await expect(page.locator('.tool-row').filter({ hasText: 'custom_e2e_probe' }))
    .toHaveCount(0, { timeout: 10000 })
  await expect(group(page, '自定义').locator('.group-count')).toHaveText('2')
})

test('校验路径：前端拦截非法后缀 + 后端 -32126 schema 校验错误', async ({ page }) => {
  await login(page)
  await openToolsPanel(page)

  // ── 1. 前端实时拦截：后缀含大写/连字符 → 红字 + 保存不关弹窗 ──
  await page.locator('.left-panel .panel-header button').filter({ hasText: '＋' }).click()
  await page.waitForSelector('.tool-edit-dialog', { timeout: 10000 })
  await page.locator('[data-testid="tool-name-input"]').fill('Bad-Name!')
  await expect(page.locator('.tool-edit-dialog .field-error').first())
    .toContainText('仅允许小写字母')
  await page.locator('[data-testid="tool-desc-input"]').fill('校验路径用描述')
  await page.locator('[data-testid="tool-method-input"]').fill('fs/readFile')
  await page.locator('.tool-edit-dialog .dialog-btn.primary').click()
  // 拦截生效：弹窗仍在，未发出注册
  await expect(page.locator('.tool-edit-dialog')).toBeVisible()

  // ── 2. 后端 mock -32126：schema.type 非 object（合法 JSON，前端不拦）→ submitError ──
  await page.locator('[data-testid="tool-name-input"]').fill('e2e_bad_schema')
  await expect(page.locator('.tool-edit-dialog .field-error').first()).toBeHidden()
  await page.locator('[data-testid="tool-schema-input"]').fill('{"type":"string"}')
  await page.locator('.tool-edit-dialog .dialog-btn.primary').click()
  await expect(page.locator('[data-testid="tool-submit-error"]')).toContainText('object', { timeout: 10000 })
  // 错误态弹窗不关
  await expect(page.locator('.tool-edit-dialog')).toBeVisible()

  // 取消关闭（不留任何注册副作用）
  await page.locator('.tool-edit-dialog .dialog-btn', { hasText: '取消' }).click()
  await page.waitForSelector('.tool-edit-dialog', { state: 'detached', timeout: 10000 })
  await expect(group(page, '自定义').locator('.group-count')).toHaveText('2')
})
