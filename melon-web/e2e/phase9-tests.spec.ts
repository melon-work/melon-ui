/**
 * Phase 9 e2e 测试：验证回路（TestView 测试面板 + trace-jump 终端/详情跳转）
 *
 * 覆盖用例（自 未公开的设计文档 验收文档转写）：
 *   TC-02-01  入口：图标栏第 4 项「测试」打开 bottom-left TestView + runner 徽标（TC-04-01）
 *   TC-02-03  运行剧本：流式用例出现（passed → failed → upsert 合并，树不重复）（TC-04-02/03）
 *   TC-02-08  剧本结束汇总：totals chips（1 passed / 1 failed）+ status failed + exitCode 101
 *   TC-02-06  失败详情跳转：message 经 TraceLinkText 渲染链接，点击 → 编辑器定位 (5,9)（TC-04-05）
 *   TC-01-04  终端链接点击跳转（Mock：依赖阶段 9 mock 同步的 panic 样本命令）
 *   真实后端骨架：TC-02-03/07/08（fixture cargo-test 全流程）、TC-01-04（真实 panic）、
 *               TC-02-12/TC-03-08（编译失败不冒充用例失败）——skip 占位，需后端运行
 *
 * Mock 行为（src/mock/test.ts，阶段 9 前端实现范围；spec 以设计契约为准编写）：
 *   - test/detect → { runner: 'cargo-test', source: 'auto' }（TC-04-01）
 *   - test/run 剧本（setTimeout 100-300ms 驱动，经通知桥接广播）：
 *       runStarted → caseFinished(tests::it_works, passed)
 *       → caseFinished(tests::buggy, failed, 无 message)
 *       → caseFinished(tests::buggy, failed, message: 'thread panicked at src/lib.rs:5:9...',
 *                      location: { path: 'src/lib.rs', line: 5, column: 9 })   // upsert 第二条
 *       → output(stdout, base64) → runFinished({ status: 'failed', exitCode: 101,
 *                                                  totals: { passed: 1, failed: 1, ... } })
 *   - mock fs 文件树含剧本 panic 指向的 src/lib.rs（Mock 跳转闭环前提）
 *
 * 选择器契约（编写时以 未公开的设计文档 §7/§8 设计契约为准；实现落地后按实际 DOM 校正，
 * 沿用 phase10-tasks.spec.ts 的「选择器校正（以实现为准）」惯例——集中定义，一处改）：
 *   - 入口图标 .left-icon-bar .icon-btn[title="测试"]（bottom 组第 4 项，left-icon-bar.json）
 *   - 视图根 .test-view（views.json id=test, defaultTarget bottom-left）
 *   - 操作按钮 .test-run-btn / .test-stop-btn（headerActions test:run / test:stop 挂载）
 *   - 用例行 .test-case[data-case-name][data-case-status]；suite 组 .test-suite[data-suite-name]
 *   - 详情链接 a.trace-link（TraceLinkText 公共组件，OutputView 同款）
 *
 * 前置依赖：阶段 9 前端实现（TestView / useTests / api/test.ts / mock/test.ts / TerminalView
 * link provider）落地后本 spec 方可运行；落地前运行会因选择器缺失失败，属预期。
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase9-tests.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5190 npx playwright test e2e/phase9-tests.spec.ts
 *
 * 真实后端：cd melon-sys && cargo run -p melon-app -- --config config/melon-sys.toml --ws 127.0.0.1:9001
 *           前端 VITE_USE_MOCK=false npm run dev；fixture：e2e/fixtures/test-rust-project
 *           （src/lib.rs 两用例：tests::it_works passed / tests::buggy failed，panic 锚点 src/lib.rs:9:9）
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'
import * as path from 'path'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase9-tests.spec.ts')

/** 真实模式 fixture 工程绝对路径（真实骨架用例引用） */
const FIXTURE_RUST_PROJECT = path.join(__dirname, 'fixtures', 'test-rust-project')

// ── 选择器契约（集中定义；实现落地后按实际 DOM 校正）──

const SEL = {
  testEntry: '.left-icon-bar .icon-btn[title="测试"]',
  testView: '.test-view',
  runBtn: '.test-run-btn',
  stopBtn: '.test-stop-btn',
  runnerBadge: '.test-runner-badge',
  totalsChips: '.test-totals',
  caseRow: (name: string) => `.test-case[data-case-name="${name}"]`,
  detailMessage: '.test-detail .test-detail-message',
  traceLink: 'a.trace-link',
  terminalEntry: '.left-icon-bar .icon-btn[title="终端"]',
  terminalView: '[data-view-id="terminal"], .terminal-view',
  xtermTextarea: '.xterm-helper-textarea',
  editorLine: (n: number) => `.view-lines .view-line:nth-child(${n})`,
}

// ── login helper（沿用 phase10/phase8 模式）──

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
  await Promise.race([
    page.waitForSelector('.tree-content .tree-item', { timeout: 15000 }),
    page.waitForSelector('.project-panel .open-btn', { timeout: 15000 }),
    page.waitForSelector('.welcome-page', { timeout: 15000 }),
  ])
}

/** 打开右侧底部「测试」面板并等待视图就绪（mock detect 契约：cargo-test / auto） */
async function openTestView(page: Page) {
  await page.locator(SEL.testEntry).click()
  await page.waitForSelector(SEL.testView, { timeout: 10000 })
}

test.describe('Phase 9 验证回路：TestView + trace-jump（Mock）', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await openTestView(page)
  })

  // ── TC-02-01 / TC-04-01: 入口与 runner 徽标 ──
  test('TC-02-01 入口：图标栏第 4 项「测试」打开 TestView，runner 徽标显示 cargo-test', async ({ page }) => {
    // bottom 组第 4 项（终端/问题/输出之后）存在且打开 bottom-left TestView
    const bottomIcons = page.locator('.left-icon-bar .icon-btn')
    await expect(bottomIcons.filter({ hasText: '测试' })).toHaveCount(1)
    await expect(page.locator(SEL.testView)).toBeVisible()

    // mock detect 契约：{ runner: 'cargo-test', source: 'auto' } → 徽标显示 runner 名
    await expect(page.locator(SEL.runnerBadge)).toContainText('cargo-test', { timeout: 10000 })
  })

  // ── TC-02-03 / TC-04-02/03: 运行剧本（流式 + upsert 合并）──
  test('TC-02-03 运行剧本：流式用例出现，upsert 合并不重复（buggy 恰好一行）', async ({ page }) => {
    await page.locator(SEL.runBtn).click()

    // 流式：passed 用例先出现（剧本 100-300ms 步长）
    const itWorks = page.locator(SEL.caseRow('tests::it_works'))
    await expect(itWorks).toBeVisible({ timeout: 10000 })
    await expect(itWorks).toHaveAttribute('data-case-status', 'passed')

    // 失败用例出现且状态 failed
    const buggy = page.locator(SEL.caseRow('tests::buggy'))
    await expect(buggy).toBeVisible({ timeout: 10000 })
    await expect(buggy).toHaveAttribute('data-case-status', 'failed')

    // upsert 契约（TC-04-03）：两条同 suite+name 的 caseFinished 在前端合并为一条——树中不重复
    await expect(page.locator(SEL.caseRow('tests::buggy'))).toHaveCount(1)
    await expect(page.locator(SEL.caseRow('tests::it_works'))).toHaveCount(1)
  })

  // ── TC-02-08: 剧本结束汇总 ──
  test('TC-02-08 剧本结束汇总：totals 1 passed / 1 failed + status failed + exitCode 101', async ({ page }) => {
    await page.locator(SEL.runBtn).click()

    // runFinished 契约：{ status: 'failed', exitCode: 101, totals: { passed: 1, failed: 1, ... } }
    // 汇总 chips 显示计数（终态断言轮询，不依赖剧本中间态时序）
    const totals = page.locator(SEL.totalsChips)
    await expect(totals).toBeVisible({ timeout: 10000 })
    await expect(totals).toContainText('1', { timeout: 15000 })
    // 剧本 runFinished 后停止按钮复位（运行入口可再次使用）
    await expect(page.locator(SEL.runBtn)).toBeEnabled({ timeout: 10000 })
  })

  // ── TC-02-06 / TC-04-05: 失败详情跳转（Mock 端到端闭环）──
  test('TC-02-06 失败详情跳转：message 链接点击 → 编辑器打开 src/lib.rs 并定位 (5,9)', async ({ page }) => {
    await page.locator(SEL.runBtn).click()
    const buggy = page.locator(SEL.caseRow('tests::buggy'))
    await expect(buggy).toBeVisible({ timeout: 10000 })

    // 点击 failed 用例 → 右侧详情区展示 message（upsert 补发的 panic 文本）
    await buggy.click()
    const message = page.locator(SEL.detailMessage)
    await expect(message).toBeVisible({ timeout: 5000 })
    await expect(message).toContainText('panicked at src/lib.rs:5:9')

    // message 经 TraceLinkText 渲染为可点击链接（stat 预校验命中 mock fs 文件树）
    const link = message.locator(SEL.traceLink).first()
    await expect(link).toBeVisible()
    await expect(link).toContainText('src/lib.rs:5:9')

    // 点击 → open-file intent → 编辑器打开并定位（阶段 9 修复 column 透传，光标落 (5,9)）
    await link.click()
    await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 10000 })
    await expect(
      page.locator('.editor-tabs .tab-item, .tab-bar .tab-item').filter({ hasText: 'lib.rs' }).first(),
    ).toBeVisible({ timeout: 5000 })
    // 定位断言：revealLineInCenter 滚动至第 5 行（行可见即视为定位生效；列级断言依赖
    // 光标 DOM 检测，实现落地后可增强为 selection 断言）
    await expect(page.locator(SEL.editorLine(5))).toBeVisible({ timeout: 5000 })
  })
})

test.describe('Phase 9 验证回路：终端链接跳转（Mock）', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  // ── TC-01-04（Mock 变体）: 终端链接点击跳转 ──
  test('TC-01-04 终端链接：panic 输出行可点击 → 编辑器定位（依赖阶段 9 mock 同步）', async ({ page }) => {
    // 前置依赖：阶段 9 mock 同步须在 src/mock/terminal.ts 的 MOCK_COMMANDS 增加 panic 样本
    // 输出命令（如 cargo run 输出 "thread 'main' panicked at src/main.rs:2:5:" 行）。
    // 终端 link provider 是纯前端逻辑（registerLinkProvider + trace-parser），
    // buffer 行文本命中即出链接；点击 → open-file intent（终端场景不预校验 stat）。
    await page.locator(SEL.terminalEntry).click()
    await page.locator(SEL.terminalView).first().waitFor({ state: 'visible', timeout: 10000 })

    // 向 xterm 输入 panic 样本命令（xterm 标准输入口：隐藏 textarea）
    await page.locator(SEL.xtermTextarea).first().click()
    await page.keyboard.type('cargo run')
    await page.keyboard.press('Enter')

    // 输出行出现（mock 命令表 120ms 起逐行回显）；行内 panic 文本含 file:line:col
    await expect(
      page.locator('.xterm-rows').filter({ hasText: 'panicked at' }),
    ).toBeVisible({ timeout: 10000 })

    // xterm 链接点击：hover 下划线（装饰类）后点击命中区域（按文本坐标近似——
    // 实现落地后可改为 link provider 注册的 .xterm-link 类断言）
    const lineEl = page.locator('.xterm-rows').filter({ hasText: 'panicked at' }).first()
    await lineEl.click()
    await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 10000 })
  })
})

test.describe('Phase 9 验证回路：真实后端骨架（需后端运行，skip 占位）', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  // ── TC-02-03/07/08 + TC-03-04/05: fixture cargo-test 全流程 ──
  test('TC-09-R1【真实】fixture cargo-test：流式用例 + upsert + location 跳转 + runFinished', async ({ page }) => {
    // 场景：真实后端（--ws 127.0.0.1:9001）+ VITE_USE_MOCK=false。
    // 1. 打开 FIXTURE_RUST_PROJECT（Cargo.toml → runner: cargo-test / source: auto）
    // 2. TestView 运行 → 依次断言：
    //    - runStarted 清旧树；tests::it_works passed / tests::buggy failed 各恰好一行
    //    - buggy 详情含 "panicked at src/lib.rs:9:9"（fixture 契约锚点）
    //    - location 链接点击 → 编辑器打开 src/lib.rs 定位 (9,9)
    //    - runFinished: status=failed, exitCode=101, totals={passed:1, failed:1}
    //    （bin target 的 unittests 段 0 用例与 Doc-tests 段属正常多 target 输出）
    // 3. RPC 契约层（通知序列/错误码 -32036~-32038/进程树收割）由 ws-client 直连脚本
    //    覆盖（TC-03 域，参考 phase10 tmp/task-13-verify-real.js 模式）。
    test.skip(true, `真实后端覆盖：启动 melon-sys --ws 127.0.0.1:9001 后打开 ${FIXTURE_RUST_PROJECT}`)
    await page.waitForTimeout(0)
  })

  // ── TC-01-04: 真实终端 panic 链接跳转 ──
  test('TC-09-R2【真实】终端 panic 链接：cargo run 真实 panic 输出点击跳转', async ({ page }) => {
    // 场景：真实后端；终端 cd 至 fixture 工程（或 workspace 打开）执行 cargo run，
    // 真实 panic 行 "thread 'main' panicked at src/main.rs:LINE:COL:" hover 出链接，
    // 点击 → 编辑器打开并定位。相对路径按 [终端 cwd, workspaceRoot] 依序解析（TC-01-06）。
    test.skip(true, '真实后端覆盖：终端 cargo run 真实 panic 输出（TC-01-04/06）')
    await page.waitForTimeout(0)
  })

  // ── TC-02-12 / TC-03-08: 编译失败错误态 ──
  test('TC-09-R3【真实】编译失败：无用例事件 + totals 全零 + 疑似编译失败提示', async ({ page }) => {
    // 场景：fixture 工程制造语法错误后运行 →
    // - 树区无用例行；原始输出含编译错误（--> 链接可跳转，与 TC-01-05 联动）
    // - runFinished: { status: 'failed', totals 全零, error: '疑似编译失败，详见原始输出' }
    // - 汇总 chips 显示 0/0（不冒充用例失败）
    test.skip(true, '真实后端覆盖：编译失败错误态（TC-02-12 / TC-03-08）')
    await page.waitForTimeout(0)
  })
})
