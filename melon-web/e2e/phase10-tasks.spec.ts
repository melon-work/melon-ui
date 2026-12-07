/**
 * Phase 10 e2e 测试：任务系统（TasksView 三区块 + DAG 编排 + 通用任务库）
 *
 * 覆盖用例（TC-10-01 ~ TC-10-06，参考 未公开的设计文档）：
 *   TC-10-01  通用任务 CRUD：新建（含校验失败内联报错不关窗）→ 编辑（id 只读）→ 删除确认
 *   TC-10-02  导入到项目：无重名直导；重名弹确认（取消不导入 / 覆盖后项目任务更新）
 *   TC-10-03  DAG 完成链：运行 test（clean→build→test）→ 编排卡片全节点 completed、dag completed
 *   TC-10-04  级联跳过：运行 fail-test → clean completed / fail-build failed / fail-test skipped、dag failed
 *   TC-10-05  fixture echo 链真实完成（真实后端，WS RPC 脚本覆盖，本文件 skip）
 *   TC-10-06  单任务（无依赖）回归（真实后端，WS RPC 脚本覆盖，本文件 skip）
 *
 * Mock 行为（src/mock/task.ts）：
 *   - 内置任务表含 clean→build→test 依赖链 + fail-build/fail-test 失败剧本链
 *     （taskId 以 'fail-' 前缀者运行失败 exitCode=1，触发后继级联 skipped）
 *   - task/run 一律创建 mock DagRun，节点推进步长 DAG_STEP_MS=120ms，经桥接广播
 *     task/onStatusChanged + task/onDagStatusChanged（终态断言用 toHaveAttribute 轮询，不依赖中间态时序）
 *   - 通用任务库 = mockConfigStore（shared scope，tasks/generic/ 前缀），初始为空
 *   - 每测试独立 page → mock 模块状态全新（mock-dag-N 计数器不跨用例）
 *
 * 选择器校正（以实现为准）：
 *   - 入口图标 .right-icon-bar .icon-btn[title="任务"]；视图根 .right-panel .tasks-view
 *   - 项目任务行 .task-row[data-task-id]；DAG 卡片 .dag-card[data-dag-id]；节点 .dag-node[data-node-id][data-node-status]
 *   - 弹窗统一 .dialog-box（Teleport to body），按 .dialog-title 文本区分（新建/编辑通用任务、导入任务、删除通用任务）
 *
 * 真实后端验证：TC-10-05/06 由 tmp/task-13-verify-real.js 经 WS RPC 覆盖
 *   （authorize → setWorkspaceRoot(fixture) → task/list → task/run → 收 task/onDagStatusChanged 终态）。
 *   选择 WS 脚本而非 playwright 真实模式：验证目标是后端编排契约（DAG 推进/级联/退出码），
 *   前端渲染链路已由 Mock 模式 4 场景覆盖；避免真实模式基建（账号/工作区选择）复杂度。
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase10-tasks.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5190 npx playwright test e2e/phase10-tasks.spec.ts
 */

import { test, expect, type Page, type Locator } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase10-tasks.spec.ts')

// ── login helper（沿用 phase7/phase8 模式，兼容 mock 自动开项目/欢迎页）──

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

/** 打开右侧「任务」面板并等待项目任务列表就绪（mock 内置 8 个种子任务） */
async function openTasksView(page: Page) {
  await page.locator('.right-icon-bar .icon-btn[title="任务"]').click()
  await page.waitForSelector('.right-panel .tasks-view', { timeout: 10000 })
  await page.waitForSelector('.right-panel .task-row[data-task-id="build"]', { timeout: 10000 })
}

/** 通用任务表单 dialog 定位（按标题区分新建/编辑） */
function formDialog(page: Page, title: string): Locator {
  return page.locator('.dialog-box').filter({ has: page.locator('.dialog-title', { hasText: title }) })
}

/** 表单字段填写：按 form-label 文本定位所在行，填第一个 .form-input（env 行为 textarea 同 class）。
 *  fill 后断言值已生效（fill 成功但 v-model 未落值的偶发竞态曾致 TC-10-02 空值保存失败，
 *  此处提前失败可诊断到具体字段） */
async function fillField(page: Page, dialog: Locator, label: string, value: string) {
  const row = dialog
    .locator('.form-row')
    .filter({ has: page.locator('.form-label', { hasText: label }) })
  const input = row.locator('.form-input').first()
  await input.fill(value)
  await expect(input).toHaveValue(value)
}

test.describe('Phase 10 任务系统', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await openTasksView(page)
  })

  // ── TC-10-01: 通用任务 CRUD ──
  test('TC-10-01 通用任务 CRUD：新建（校验内联报错）→ 编辑 → 删除', async ({ page }) => {
    const tasksPanel = page.locator('.right-panel .tasks-view')

    // 初始：通用任务库为空（mockConfigStore 无 tasks/generic/* section）
    await expect(tasksPanel.locator('.tasks-empty', { hasText: '通用任务库为空' })).toBeVisible()

    // 打开新建表单
    await tasksPanel.locator('.generic-new-btn').click()
    const newDialog = formDialog(page, '新建通用任务')
    await expect(newDialog).toBeVisible()

    // 校验失败路径：只填 id/名称、留空命令 → 内联报错，不关窗、不进库
    await fillField(page, newDialog, 'id', 'my-echo')
    await fillField(page, newDialog, '名称', '我的回声')
    await newDialog.locator('.dialog-btn.primary').click()
    await expect(newDialog.locator('.form-error')).toContainText('任务命令（command）不能为空')
    await expect(newDialog).toBeVisible() // 不关窗

    // 补全命令/参数 → 保存成功
    await fillField(page, newDialog, '命令', 'cmd')
    await fillField(page, newDialog, '参数', '/c, echo, hi')
    await newDialog.locator('.dialog-btn.primary').click()
    await expect(newDialog).toHaveCount(0)
    const row = tasksPanel.locator('[data-generic-id="my-echo"]')
    await expect(row).toBeVisible({ timeout: 10000 })
    await expect(row.locator('.task-label')).toHaveText('我的回声')

    // 编辑：id 只读；改名称 → 保存 → 行更新
    await row.locator('.generic-edit-btn').click()
    const editDialog = formDialog(page, '编辑通用任务')
    await expect(editDialog).toBeVisible()
    const idRow = editDialog.locator('.form-row').filter({ has: page.locator('.form-label', { hasText: 'id' }) })
    await expect(idRow.locator('.form-input')).toHaveAttribute('readonly', '')
    await expect(idRow.locator('.form-input')).toHaveValue('my-echo')
    await fillField(page, editDialog, '名称', '我的回声Pro')
    await editDialog.locator('.dialog-btn.primary').click()
    await expect(editDialog).toHaveCount(0)
    await expect(row.locator('.task-label')).toHaveText('我的回声Pro', { timeout: 10000 })

    // 删除：确认弹窗文案含「不影响已导入到项目的副本」→ 确认后行消失
    await row.locator('.generic-delete-btn').click()
    const delDialog = formDialog(page, '删除通用任务')
    await expect(delDialog).toBeVisible()
    await expect(delDialog.locator('.dialog-hint')).toContainText('不影响已导入到项目的副本')
    await delDialog.locator('.dialog-btn.primary', { hasText: '删除' }).click()
    await expect(tasksPanel.locator('[data-generic-id="my-echo"]')).toHaveCount(0, { timeout: 10000 })
  })

  // ── TC-10-02: 导入到项目（无重名直导 + 重名确认/取消/覆盖）──
  test('TC-10-02 导入：无重名直导；重名弹确认（取消不导入/覆盖更新项目任务）', async ({ page }) => {
    const tasksPanel = page.locator('.right-panel .tasks-view')

    // 造两个通用任务：hello-echo（项目无同名）+ build（项目已有同名 → 重名路径）
    for (const t of [
      { id: 'hello-echo', label: '你好回声' },
      { id: 'build', label: '通用版构建' },
    ]) {
      await tasksPanel.locator('.generic-new-btn').click()
      const d = formDialog(page, '新建通用任务')
      await fillField(page, d, 'id', t.id)
      await fillField(page, d, '名称', t.label)
      await fillField(page, d, '命令', 'cmd')
      await fillField(page, d, '参数', '/c, echo, hi')
      await d.locator('.dialog-btn.primary').click()
      await expect(tasksPanel.locator(`[data-generic-id="${t.id}"]`)).toBeVisible({ timeout: 10000 })
    }

    // ① 无重名直导：hello-echo 不弹确认，直接进项目任务
    await tasksPanel.locator('[data-generic-id="hello-echo"] .generic-import-btn').click()
    await expect(formDialog(page, '导入任务')).toHaveCount(0)
    await expect(tasksPanel.locator('.task-row[data-task-id="hello-echo"]')).toBeVisible({ timeout: 10000 })
    await expect(
      tasksPanel.locator('.task-row[data-task-id="hello-echo"] .task-label'),
    ).toHaveText('你好回声')

    // ② 重名取消：build 弹确认，取消后项目任务 label 不变（仍为「构建项目」）
    const projectBuildLabel = tasksPanel.locator('.task-row[data-task-id="build"] .task-label')
    await expect(projectBuildLabel).toHaveText('构建项目')
    await tasksPanel.locator('[data-generic-id="build"] .generic-import-btn').click()
    const importDialog = formDialog(page, '导入任务')
    await expect(importDialog).toBeVisible()
    await expect(importDialog.locator('.dialog-message')).toContainText('项目已存在同名任务「build」')
    await expect(importDialog.locator('.dialog-hint')).toContainText('导入将覆盖项目中的同名任务')
    await importDialog.locator('.dialog-btn', { hasText: '取消' }).click()
    await expect(importDialog).toHaveCount(0)
    await expect(projectBuildLabel).toHaveText('构建项目')

    // ③ 重名覆盖：再次导入 → 确认「覆盖」→ 项目任务 label 更新
    await tasksPanel.locator('[data-generic-id="build"] .generic-import-btn').click()
    await expect(importDialog).toBeVisible()
    await importDialog.locator('.dialog-btn.primary', { hasText: '覆盖' }).click()
    await expect(projectBuildLabel).toHaveText('通用版构建', { timeout: 10000 })
  })

  // ── TC-10-03: DAG 完成链（clean→build→test 全 completed）──
  test('TC-10-03 DAG 完成链：运行 test → 闭包三节点依次推进，编排 completed', async ({ page }) => {
    const tasksPanel = page.locator('.right-panel .tasks-view')

    // 依赖信息渲染：test 行显示 依赖: build
    await expect(tasksPanel.locator('.task-row[data-task-id="test"] .task-deps')).toHaveText('依赖: build')

    // 运行 test（dependsOn: build → clean，闭包 = clean→build→test）
    await tasksPanel.locator('.task-row[data-task-id="test"] .task-run-btn').click()
    await expect(page.locator('.notification-toast.toast-success').first()).toBeVisible({ timeout: 5000 })

    // 编排卡片出现（root: test）
    const dagCard = tasksPanel.locator('.dag-card').first()
    await expect(dagCard).toBeVisible({ timeout: 10000 })
    await expect(dagCard.locator('.dag-title')).toContainText('root: test')

    // 终态：三节点全部 completed，编排 completed（剧本 120ms/节点，轮询不等中间态）
    await expect(dagCard.locator('.dag-status-text')).toHaveText('completed', { timeout: 10000 })
    for (const nodeId of ['clean', 'build', 'test']) {
      await expect(dagCard.locator(`.dag-node[data-node-id="${nodeId}"]`)).toHaveAttribute(
        'data-node-status',
        'completed',
      )
    }
    // 节点图标终态校验（✔）
    await expect(dagCard.locator('.dag-node[data-node-id="test"] .node-icon')).toHaveText('✔')
    // 终态编排不显示「停止整个编排」
    await expect(dagCard.locator('.dag-stop-btn')).toHaveCount(0)
  })

  // ── TC-10-04: 级联跳过（fail-build 失败 → fail-test skipped，编排 failed）──
  test('TC-10-04 级联跳过：fail- 前缀节点失败 → 后继 skipped，编排 failed', async ({ page }) => {
    const tasksPanel = page.locator('.right-panel .tasks-view')

    // 运行 fail-test（dependsOn: fail-build → clean；fail- 前缀剧本确定性失败）
    await tasksPanel.locator('.task-row[data-task-id="fail-test"] .task-run-btn').click()
    await expect(page.locator('.notification-toast.toast-success').first()).toBeVisible({ timeout: 5000 })

    const dagCard = tasksPanel.locator('.dag-card').first()
    await expect(dagCard).toBeVisible({ timeout: 10000 })
    await expect(dagCard.locator('.dag-title')).toContainText('root: fail-test')

    // 终态：clean completed / fail-build failed / fail-test skipped；编排 failed
    await expect(dagCard.locator('.dag-status-text')).toHaveText('failed', { timeout: 10000 })
    await expect(dagCard.locator('.dag-node[data-node-id="clean"]')).toHaveAttribute(
      'data-node-status',
      'completed',
    )
    await expect(dagCard.locator('.dag-node[data-node-id="fail-build"]')).toHaveAttribute(
      'data-node-status',
      'failed',
    )
    await expect(dagCard.locator('.dag-node[data-node-id="fail-test"]')).toHaveAttribute(
      'data-node-status',
      'skipped',
    )
    // 失败/跳过图标（✖ / ⊘）
    await expect(dagCard.locator('.dag-node[data-node-id="fail-build"] .node-icon')).toHaveText('✖')
    await expect(dagCard.locator('.dag-node[data-node-id="fail-test"] .node-icon')).toHaveText('⊘')
  })

  // ── TC-10-05: fixture echo 链真实完成（真实后端，WS RPC 脚本覆盖）──
  test('TC-10-05 【真实】fixture echo 链真实完成（a→b→c）', async ({ page }) => {
    // 由 tmp/task-13-verify-real.js 场景 A 覆盖：setWorkspaceRoot(fixture) → task/list 三任务 →
    // task/run echo-c → runIds 仅含 echo-a → 收 onDagStatusChanged 直至 completed，
    // 三节点全 completed 且 task/onOutput 解码含 A-OK/B-OK/C-OK（证明真实进程执行）。
    test.skip(true, '真实后端覆盖：tmp/task-13-verify-real.js 场景 A（fixture echo 链）')
    await page.waitForTimeout(0)
  })

  // ── TC-10-06: 单任务（无依赖）回归（真实后端，WS RPC 脚本覆盖）──
  test('TC-10-06 【真实】单任务回归（无依赖=单节点 DAG）', async ({ page }) => {
    // 由 tmp/task-13-verify-real.js 场景 B 覆盖：task/run echo-a → runIds 含 echo-a →
    // onStatusChanged completed exitCode=0 + onDagStatusChanged 单节点 completed。
    // 验证「无依赖任务也走 DagRun 统一创建」（§5.1）不破坏阶段2 单任务契约。
    test.skip(true, '真实后端覆盖：tmp/task-13-verify-real.js 场景 B（单任务回归）')
    await page.waitForTimeout(0)
  })
})
