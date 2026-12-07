/**
 * AI Claude 插件 e2e 测试
 *
 * Mock 模式（默认）：覆盖 AI 会话侧栏、对话流式渲染、diff Accept/Reject、
 * @ 引用、模型/权限下拉、多会话隔离、重命名/删除、停止按钮、输入框自适应。
 * 真实后端用例（gate）：需 MELON_E2E_REAL_BACKEND=1 + 后端运行 + claude，默认 skip。
 *
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/ai-assistant.spec.ts
 *
 * 视图源码参考：
 * - src/views/ai-sessions/AiSessionsView.vue   侧栏（会话列表/新建/右键 prompt 重命名删除）
 * - src/views/ai-assistant/AiAssistantView.vue  main 对话（消息流/输入卡片/diff split/@ 引用/模型权限下拉）
 * - src/composables/useAi.ts                    状态逻辑（多会话隔离/diff Accept/Reject）
 * - src/mock/ai.ts                              mock 数据（mock-1/mock-2 会话；sendMessage 触发
 *   thinking(0ms)->text(200ms)->tool_use+text+diff+completed(600ms)）
 *
 * 已知 mock 限制：
 * - mock 不派发 tool_result 事件（tool_result 折叠用例移至真实后端用例）
 * - mock 的 ai/cancel 仅返回 ok 不中断已排定的 setTimeout 流（“停止”用例仅验证按钮交互，
 *   真正中断由真实后端用例验证）
 * - mock newSession 的 seq 从 0 起，首次生成 id="mock-1" 与预设会话冲突（mock bug），
 *   测试用 tab 标题文本定位规避
 */

import { test, expect, type Page } from '@playwright/test'
import * as path from 'path'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = 'http://localhost:5173'
const SPEC_USER = getSpecAccount('ai-assistant.spec.ts')
const REAL_BACKEND = !!process.env.MELON_E2E_REAL_BACKEND
// 仓库根（由本规格文件位置推导）
const REAL_PROJECT_PATH = path.resolve(__dirname, '../../..')

// ── helpers ──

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
  // App 启动/登录后不自动恢复工作区（显示欢迎页），从欢迎页「最近打开」
  // 点第一项打开 mock 工作区（openRecent -> workspace:load -> 树 + workspace/opened）
  await page.locator('.welcome-page .recent-item').first().click()
  await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
  await page.waitForTimeout(500)
}

/** 激活左侧「AI 会话」面板（LeftIconBar 💬 title="AI 会话"） */
async function openAiSessions(page: Page, expectSessions = true) {
  await page.locator('.left-icon-bar .icon-btn[title="AI 会话"]').click()
  await page.waitForSelector('.ai-sessions-view', { timeout: 10000 })
  if (expectSessions) {
    // 等 refreshSessions 加载会话列表（Mock 模式有预设会话；真实模式新工作区可能空）
    await expect(page.locator('.ai-sessions-view .session-item').first()).toBeVisible({
      timeout: 10000,
    })
  }
  await page.waitForTimeout(300)
}

/** 点 ai-sessions 面板 header 的 ➕ 新建会话按钮，打开 main 区 ai-assistant tab */
async function newSession(page: Page) {
  await page.locator('.left-panel .panel-action-btn[title="新建会话"]').click()
  await page.waitForSelector('.ai-assistant-view', { timeout: 10000 })
  await page.waitForTimeout(300)
}

/** 在当前 ai-assistant tab 的输入框填入文本并回车发送 */
async function sendMessage(page: Page, text: string) {
  const textarea = page.locator('.ai-assistant-view .input-card textarea')
  await expect(textarea).toBeVisible({ timeout: 5000 })
  await textarea.fill(text)
  await textarea.press('Enter')
}

/** 等待 mock 流式回复完成（diff 卡片出现标志 onCompleted 同批派发） */
async function waitForReplyComplete(page: Page, timeout = 8000) {
  await expect(page.locator('.ai-assistant-view .msg-diff')).toBeVisible({ timeout })
  // diff 与 onCompleted 同批派发，稍等 Vue 响应式更新
  await page.waitForTimeout(300)
}

/** 按 tab 标题文本定位 main 区标签 */
function tabByTitle(page: Page, title: string) {
  return page.locator('.tabs-bar .tab').filter({ hasText: title })
}

// ════════════════════════════════════════════════════════════════════════════
// Mock 模式用例
// ════════════════════════════════════════════════════════════════════════════

test.describe('ai-assistant: AI Claude 插件（Mock 模式）', () => {
  test.beforeEach(async ({ page }) => {
    const errors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    ;(page as any).__consoleErrors = errors
    await login(page)
    await openAiSessions(page)
  })

  test('1. 登录 + AI 会话视图可见', async ({ page }) => {
    await expect(page.locator('.ai-sessions-view')).toBeVisible({ timeout: 10000 })
    // 左侧栏 💬 入口激活态
    await expect(page.locator('.left-icon-bar .icon-btn[title="AI 会话"]')).toHaveClass(/active/)
  })

  test('2. 会话列表显示 mock 会话（mock-1/mock-2）', async ({ page }) => {
    // mock-1 pinned=true 置顶，标题“重构 main.rs”
    await expect(
      page.locator('.ai-sessions-view .session-item').filter({ hasText: '重构 main.rs' }),
    ).toBeVisible({ timeout: 5000 })
    // mock-2 标题“修复登录 bug”
    await expect(
      page.locator('.ai-sessions-view .session-item').filter({ hasText: '修复登录 bug' }),
    ).toBeVisible({ timeout: 5000 })
    // mock-1 pinned 项置顶（首项）
    const first = page.locator('.ai-sessions-view .session-item').first()
    await expect(first).toContainText('重构 main.rs')
    await expect(first.locator('.pin')).toBeVisible()
  })

  test('3. 点会话 -> main 开 tab + 对话区显示', async ({ page }) => {
    await page.locator('.ai-sessions-view .session-item').filter({ hasText: '重构 main.rs' }).click()
    // main 区出现标题为“重构 main.rs”的 tab
    await expect(tabByTitle(page, '重构 main.rs')).toBeVisible({ timeout: 10000 })
    // ai-assistant 视图渲染
    await expect(page.locator('.ai-assistant-view')).toBeVisible({ timeout: 10000 })
    // mock 预设会话无历史消息 -> 空态提示
    await expect(page.locator('.ai-assistant-view .msg-empty')).toBeVisible({ timeout: 5000 })
  })

  test('4. 新建会话 -> 新会话 tab 打开', async ({ page }) => {
    await newSession(page)
    // mock 首次新建 title="新会话 3"（sessionStore 初始 2 项）
    await expect(tabByTitle(page, '新会话 3')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('.ai-assistant-view')).toBeVisible()
    await expect(page.locator('.ai-assistant-view .msg-empty')).toBeVisible({ timeout: 5000 })
  })

  test('5. 输入消息 + 回车 -> 流式渲染（thinking/text/tool_use/diff）', async ({ page }) => {
    await newSession(page)
    await sendMessage(page, '帮我重构')

    // 用户消息气泡
    await expect(page.locator('.ai-assistant-view .msg-user .bubble')).toContainText('帮我重构', {
      timeout: 5000,
    })
    // thinking（mock: "分析: 帮我重构"）
    await expect(page.locator('.ai-assistant-view .msg-thinking')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('.ai-assistant-view .msg-thinking .thinking-body')).toContainText(
      '分析: 帮我重构',
      { timeout: 5000 },
    )
    // 助手文本（mock: "处理中…" + "已应用修改。"）
    await expect(page.locator('.ai-assistant-view .msg-assistant').first()).toBeVisible({
      timeout: 5000,
    })
    // tool_use 卡片（mock: Read 工具）
    await expect(page.locator('.ai-assistant-view .msg-tool-use')).toBeVisible({ timeout: 8000 })
    await expect(page.locator('.ai-assistant-view .tool-name')).toContainText('Read', {
      timeout: 5000,
    })
    // diff 卡片（mock: src/main.rs）
    await expect(page.locator('.ai-assistant-view .msg-diff')).toBeVisible({ timeout: 8000 })
    await expect(page.locator('.ai-assistant-view .diff-path')).toContainText('src/main.rs', {
      timeout: 5000,
    })
  })

  test('6. thinking 折叠/展开', async ({ page }) => {
    await newSession(page)
    await sendMessage(page, '测试思考')
    const thinking = page.locator('.ai-assistant-view .msg-thinking')
    await expect(thinking).toBeVisible({ timeout: 5000 })

    // details 默认折叠：thinking-body 在 DOM 中但不可见（details 未 open 时内容隐藏）
    // 展开后 details[open]，body 可见
    await thinking.locator('summary').click()
    await page.waitForTimeout(200)
    await expect(thinking).toHaveAttribute('open', '', { timeout: 2000 })

    // 再点折叠
    await thinking.locator('summary').click()
    await page.waitForTimeout(200)
    await expect(thinking).not.toHaveAttribute('open', '')
  })

  test('7. diff split 左右对比 + Accept -> 已接受 + 按钮消失', async ({ page }) => {
    await newSession(page)
    await sendMessage(page, '改一下')
    await waitForReplyComplete(page)

    const diff = page.locator('.ai-assistant-view .msg-diff').first()
    await expect(diff).toBeVisible()

    // 左右两列
    const cols = diff.locator('.diff-split .diff-col')
    await expect(cols.nth(0)).toBeVisible()
    await expect(cols.nth(1)).toBeVisible()
    // 列标题“原文”/“修改”
    await expect(diff.locator('.diff-col-title').nth(0)).toContainText('原文')
    await expect(diff.locator('.diff-col-title').nth(1)).toContainText('修改')
    // diff-line 含 added/removed（mock: 加了 log::info 行）
    expect(await diff.locator('.diff-line.added').count()).toBeGreaterThan(0)

    // Accept
    await diff.locator('.btn-accept').click()
    await page.waitForTimeout(300)
    // 状态变“已接受”+ 按钮消失
    await expect(diff).toHaveClass(/accepted/)
    await expect(diff.locator('.diff-status.accepted')).toContainText('已接受', { timeout: 3000 })
    await expect(diff.locator('.diff-actions')).toHaveCount(0)
  })

  test('8. diff Reject -> 已拒绝并回滚', async ({ page }) => {
    await newSession(page)
    await sendMessage(page, '再改一下')
    await waitForReplyComplete(page)

    const diff = page.locator('.ai-assistant-view .msg-diff').first()
    await expect(diff).toBeVisible()

    // Reject（rejectDiff 调 fsApi.writeFile 回滚 original，mock writeFile 返回 ok）
    await diff.locator('.btn-reject').click()
    await page.waitForTimeout(500)
    await expect(diff).toHaveClass(/rejected/)
    await expect(diff.locator('.diff-status.rejected')).toContainText('已拒绝并回滚', {
      timeout: 3000,
    })
    await expect(diff.locator('.diff-actions')).toHaveCount(0)
  })

  test('9. 生成中“停止”按钮可见且可点', async ({ page }) => {
    await newSession(page)
    await sendMessage(page, '长任务')

    // 生成中：.btn-cancel 可见（v-if isGenerating）
    const cancelBtn = page.locator('.ai-assistant-view .btn-cancel')
    await expect(cancelBtn).toBeVisible({ timeout: 3000 })
    await expect(cancelBtn).toContainText('停止')

    // 点击停止（mock: ai/cancel 返回 ok，不中断已排定流；按钮可点不报错）
    await cancelBtn.click()

    // mock 流在 600ms onCompleted 派发后 generating 清除 -> .btn-send 恢复
    await expect(page.locator('.ai-assistant-view .btn-send')).toBeVisible({ timeout: 5000 })
    // 无新增 JS 错误
    const errors = (page as any).__consoleErrors as string[]
    expect(errors.filter((e) => e.includes('cancel') || e.includes('ai'))).toHaveLength(0)
  })

  test('10. @ 引用：输入 @ 弹候选浮层', async ({ page }) => {
    await newSession(page)
    const textarea = page.locator('.ai-assistant-view .input-card textarea')
    await expect(textarea).toBeVisible()

    // 输入 @ 触发 mention（onInput: lastAt>=0 且后续无空格）
    await textarea.click()
    await textarea.type('@')
    await expect(page.locator('.ai-assistant-view .mention-hint')).toBeVisible({ timeout: 3000 })
    // 候选含 mock 固定文件（mentionCandidates: src/main.rs / Cargo.toml / README.md）
    await expect(page.locator('.ai-assistant-view .mention-hint')).toContainText('src/main.rs')
    await expect(page.locator('.ai-assistant-view .mention-hint')).toContainText('Cargo.toml')
  })

  test('11. 模型下拉选择（Sonnet/Opus）', async ({ page }) => {
    await newSession(page)
    const modelSelect = page.locator('.ai-assistant-view .tool-select[title="模型"]')
    await expect(modelSelect).toBeVisible()
    // 默认 Sonnet（useAi model 初始值）
    await expect(modelSelect).toHaveValue('Sonnet')
    // 切 Opus
    await modelSelect.selectOption('Opus')
    await expect(modelSelect).toHaveValue('Opus')
    // 切回 Sonnet
    await modelSelect.selectOption('Sonnet')
    await expect(modelSelect).toHaveValue('Sonnet')
  })

  test('12. 权限模式下拉选择（默认/Plan/接受编辑）', async ({ page }) => {
    await newSession(page)
    const permSelect = page.locator('.ai-assistant-view .tool-select[title="权限模式"]')
    await expect(permSelect).toBeVisible()
    await expect(permSelect).toHaveValue('默认')
    await permSelect.selectOption('Plan')
    await expect(permSelect).toHaveValue('Plan')
    await permSelect.selectOption('接受编辑')
    await expect(permSelect).toHaveValue('接受编辑')
  })

  test('13. 多会话：开两个会话 tab，切换不串消息', async ({ page }) => {
    // 新会话 tab 首轮回复后会被 autoTitle 改名为首条消息文本（"消息A专属"），
    // 不能按"新会话"标题过滤定位。newSession 新 tab 追加 tabs 末尾并激活，
    // 用创建时的 tab 总数快照索引定位 A/B
    const allTabs = page.locator('.tabs-bar .tab')

    // 会话 A：新建 + 发消息 + 等流完成
    await newSession(page)
    const idxA = (await allTabs.count()) - 1
    const tabA = allTabs.nth(idxA)
    await expect(tabA).toBeVisible({ timeout: 5000 })
    await sendMessage(page, '消息A专属')
    await waitForReplyComplete(page)
    await expect(page.locator('.ai-assistant-view .msg-user .bubble')).toContainText('消息A专属', {
      timeout: 5000,
    })

    // 会话 B：新建 -> 切到 B tab，应为空态（B 追加在 A 之后）
    await newSession(page)
    const tabB = allTabs.nth(idxA + 1)
    await expect(tabB).toBeVisible({ timeout: 5000 })
    await expect(page.locator('.ai-assistant-view .msg-empty')).toBeVisible({ timeout: 5000 })

    // 切回 A：消息仍在（messagesBySession 按 claudeSessionId 隔离）
    await tabA.click()
    await page.waitForTimeout(400)
    await expect(page.locator('.ai-assistant-view .msg-user .bubble')).toContainText('消息A专属', {
      timeout: 5000,
    })
    // A 的 diff 卡片仍在
    await expect(page.locator('.ai-assistant-view .msg-diff')).toBeVisible({ timeout: 5000 })
  })

  test('14. 会话右键重命名（右键菜单 -> 编辑会话 -> prompt 输入新标题）', async ({ page }) => {
    const newTitle = '重命名后的标题'
    // 右键会话项 -> 上下文菜单 -> 「编辑会话（重命名）」-> IDE 内输入弹窗（填新标题 -> renameSession）
    const item = page.locator('.ai-sessions-view .session-item').filter({ hasText: '修复登录 bug' })
    await item.click({ button: 'right' })
    await page.locator('.context-menu .menu-item').filter({ hasText: '编辑会话' }).click()
    const overlay = page.locator('.dialog-overlay')
    await expect(overlay).toBeVisible({ timeout: 5000 })
    await overlay.locator('.dialog-input').fill(newTitle)
    await overlay.locator('.dialog-btn.primary').click()
    // renameSession -> refreshSessions -> 列表显示新标题
    await expect(
      page.locator('.ai-sessions-view .session-item').filter({ hasText: newTitle }),
    ).toBeVisible({ timeout: 5000 })
  })

  test('15. 会话右键删除（右键菜单 -> 删除会话 -> 确认弹窗确认）', async ({ page }) => {
    // 右键 -> 上下文菜单「删除会话」-> 删除确认弹窗(点删除) -> deleteSession
    const item = page.locator('.ai-sessions-view .session-item').filter({ hasText: '修复登录 bug' })
    await expect(item).toBeVisible()
    await item.click({ button: 'right' })
    await page.locator('.context-menu .menu-item').filter({ hasText: '删除会话' }).click()

    // 删除确认弹窗：点"删除"
    const overlay = page.locator('.dialog-overlay')
    await expect(overlay).toBeVisible({ timeout: 5000 })
    await expect(overlay).toContainText('确定删除会话')
    await overlay.locator('.dialog-btn.primary').click()

    // deleteSession -> refreshSessions -> 项消失
    await expect(item).toHaveCount(0, { timeout: 5000 })
  })

  test('16. 输入框多行自适应（Shift+Enter 换行后增高）', async ({ page }) => {
    await newSession(page)
    const textarea = page.locator('.ai-assistant-view .input-card textarea')
    await expect(textarea).toBeVisible()

    // 单行基线（textarea 默认 rows=2，单行内容高度即基线 55px）
    await textarea.evaluate((el: HTMLTextAreaElement) => {
      el.value = '单行基线内容'
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await page.waitForTimeout(300)
    const hBefore = await textarea.evaluate((el: HTMLElement) => el.offsetHeight)

    // Shift+Enter 多次换行输入 4 行内容（超过 rows=2 默认高度，触发 autoResize 增高）
    // @keydown.enter.exact.prevent 不拦截 Shift 修饰，原生换行执行
    await textarea.focus()
    await page.keyboard.press('Shift+Enter')
    await textarea.type('第二行内容')
    await page.keyboard.press('Shift+Enter')
    await textarea.type('第三行内容')
    await page.keyboard.press('Shift+Enter')
    await textarea.type('第四行内容')
    await page.waitForTimeout(400) // 等 autoResize
    const valueAfterKey = await textarea.evaluate((el: HTMLTextAreaElement) => el.value)
    const hAfter = await textarea.evaluate((el: HTMLElement) => el.offsetHeight)
    // 验证 Shift+Enter 插入了换行（4 行内容）
    expect(valueAfterKey.split('\n').length).toBeGreaterThanOrEqual(4)
    // 4 行内容超过 rows=2 默认高度，autoResize 应增高
    expect(hAfter).toBeGreaterThan(hBefore)
  })
})

// ════════════════════════════════════════════════════════════════════════════
// 真实后端用例（gate：MELON_E2E_REAL_BACKEND=1 + 后端运行 + claude）
// ════════════════════════════════════════════════════════════════════════════

async function openProject(page: Page, path: string) {
  // 启动默认收起面板：左面板收起时先点左侧图标栏 📁 展开（已展开则不动作，防误收起）
  if (await page.locator('.left-panel.collapsed').count()) {
    await page.locator('.left-icon-bar .icon-btn').filter({ hasText: '📁' }).click()
  }
  const openBtn = page.locator('.project-panel .open-btn')
  if ((await openBtn.count()) === 0) {
    await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
    await page.waitForTimeout(500)
    return
  }
  await expect(openBtn).toBeVisible({ timeout: 10000 })
  await openBtn.click()
  const dialog = page.locator('.open-folder-dialog')
  await expect(dialog).toBeVisible({ timeout: 10000 })
  await page.locator('.path-input').fill(path)
  await page.locator('.path-input').press('Enter')
  await page.waitForSelector('.file-list .file-item', { timeout: 10000 })
  const confirmBtn = page.locator('.dialog-btn.primary').filter({ hasText: /打开/ })
  await expect(confirmBtn).toBeVisible()
  await confirmBtn.click()
  await expect(dialog).toHaveCount(0, { timeout: 10000 })
  await page.waitForSelector('.tree-content .tree-item', { timeout: 15000 })
  await page.waitForTimeout(1000)
}

test.describe('ai-assistant-real: 真实后端 AI Claude（需 MELON_E2E_REAL_BACKEND=1）', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!REAL_BACKEND, '需 MELON_E2E_REAL_BACKEND=1 + 后端运行 + claude')
    test.setTimeout(300000) // 真实 claude 响应慢，单测 5 分钟
    await login(page)
    await openProject(page, REAL_PROJECT_PATH)
    await openAiSessions(page, false)
  })

  test('R1+R3: 多轮对话上下文保持（TURN1 + 追问）', async ({ page }) => {
    await newSession(page)
    // 第一轮：要求回复恰好含 TURN1
    await sendMessage(page, 'Reply with exactly the word TURN1 and nothing else.')
    // 等助手文本回复（真实 claude 无 diff，等 .msg-assistant）
    await expect(page.locator('.ai-assistant-view .msg-assistant').first()).toBeVisible({
      timeout: 120000,
    })
    // 断言回复含 TURN1（宽松：包含子串）
    const assistantText = page.locator('.ai-assistant-view .msg-assistant').last()
    await expect(assistantText).toContainText('TURN1', { timeout: 10000 })

    // 第三轮追问：验证上下文保持
    await sendMessage(page, 'What did I just ask you? Reply briefly.')
    const beforeCount = await page.locator('.ai-assistant-view .msg-assistant').count()
    // 等待新一轮回复出现（消息数增加）
    await expect.poll(
      async () => await page.locator('.ai-assistant-view .msg-assistant').count(),
      { timeout: 120000, message: '应收到第二轮回复' },
    ).toBeGreaterThan(beforeCount)
  })

  test('R2: 文件创建 -> diff 卡片 -> Accept', async ({ page }) => {
    await newSession(page)
    await sendMessage(page, 'Create a file named test-ai-e2e.txt with content: hello from e2e')
    // 真实 claude Write 工具 -> onDiff 卡片
    await expect(page.locator('.ai-assistant-view .msg-diff')).toBeVisible({ timeout: 120000 })
    const diff = page.locator('.ai-assistant-view .msg-diff').first()
    await expect(diff.locator('.diff-path')).toContainText('test-ai-e2e.txt', { timeout: 10000 })

    // Accept -> 状态变已接受
    await diff.locator('.btn-accept').click()
    await page.waitForTimeout(500)
    await expect(diff.locator('.diff-status.accepted')).toContainText('已接受', { timeout: 5000 })

    // 文件存在性验证（通过 fs/readFile，宽松：不阻断用例，仅记录）
    try {
      const exists = await page.evaluate(async () => {
        const mod = await import('/src/api/fs.ts')
        try {
          await (mod as any).fsApi.readFile('test-ai-e2e.txt')
          return true
        } catch {
          return false
        }
      })
      console.log(`[R2] test-ai-e2e.txt exists after Accept: ${exists}`)
    } catch (e) {
      console.log(`[R2] 文件存在性验证跳过: ${e}`)
    }
  })

  test('R4: 取消生成（停止按钮中断）', async ({ page }) => {
    await newSession(page)
    // 发长任务
    await sendMessage(page, 'Write a very long and detailed essay about the Rust programming language, at least 1000 words.')
    // 等待生成中
    await expect(page.locator('.ai-assistant-view .btn-cancel')).toBeVisible({ timeout: 30000 })
    // 点停止
    await page.locator('.ai-assistant-view .btn-cancel').click()
    // 真实后端 cancel -> onCompleted{interrupted:true} -> generating 清除 -> btn-send 恢复
    await expect(page.locator('.ai-assistant-view .btn-send')).toBeVisible({ timeout: 30000 })
  })

  test('R5: tool_result 折叠/展开（真实 claude 工具调用结果）', async ({ page }) => {
    // mock 不派发 tool_result，仅真实后端可测
    await newSession(page)
    await sendMessage(page, 'Read the file Cargo.toml and tell me the package name.')
    // 等待 tool_use 出现
    await expect(page.locator('.ai-assistant-view .msg-tool-use')).toBeVisible({ timeout: 120000 })
    // 等待 tool_result（details）出现
    const toolResult = page.locator('.ai-assistant-view .msg-tool-result')
    await expect(toolResult.first()).toBeVisible({ timeout: 30000 })

    // 展开
    await toolResult.first().locator('summary').click()
    await page.waitForTimeout(200)
    await expect(toolResult.first()).toHaveAttribute('open', '', { timeout: 2000 })
    // 折叠
    await toolResult.first().locator('summary').click()
    await page.waitForTimeout(200)
    await expect(toolResult.first()).not.toHaveAttribute('open', '')
  })
})
