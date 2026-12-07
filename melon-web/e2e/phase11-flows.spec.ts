/**
 * Phase 11 e2e 测试：流程系统（FlowView 列表态 + FlowCanvas 监控画布）
 *
 * 覆盖用例（11A/11B 子集，参考 未公开的设计文档 §5）：
 *   TC-11-01  流程列表：右栏 🔀 入口 → 内置示例流程可见（echo-chain / fail-chain）
 *   TC-11-02  完成链运行：run echo-chain → 运行卡片节点推进 → 终态 completed + 历史入列
 *   TC-11-03  失败链级联：run fail-chain → fail-a failed / fail-b skipped → flow failed
 *   TC-11-04  画布监控态：点击运行卡片 → main 区 FlowCanvas 节点着色 + 条件边标签；
 *             终态后节点 completed 着色（dagre 只读布局）
 *   TC-11-05  历史与删除：历史行进画布（只读）；删除历史行后列表减一
 *
 * Mock 行为（src/mock/flow.ts）：
 *   - 内置 echo-chain（a→b→c process 链）与 fail-chain（fail-a→fail-b 失败级联）
 *   - flow/run 后 setTimeout 剧本链推进，经桥接广播 flow/onFlowStatusChanged（全量快照）
 *   - 节点 id 'fail-' 前缀者 failed（对齐 mock/task.ts 失败剧本约定）
 *
 * 选择器（以实现为准）：
 *   - 入口 .right-icon-bar .icon-btn[title="流程"]；视图根 .right-panel .flows-view
 *   - 流程行 .flow-row[data-flow-id]；运行卡 .run-card[data-flow-run-id]；节点 .run-node[data-node-status]
 *   - 历史行 [data-history-run-id]；画布 .flow-canvas[data-flow-run-id] 内 .node-card[data-node-status]
 *
 * 审批/暂停恢复/ai-task 剧本为 11C/11D 交付项；真实后端 echo 链由 tmp/flow-11a-verify.js
 * 经 WS RPC 覆盖（双客户端双 root 22 项），本文件 Mock 模式专注前端渲染链路。
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase11-flows.spec.ts --reporter=line
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase11-flows.spec.ts')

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

/** 打开右侧「流程」面板并等待示例流程就绪 */
async function openFlowsView(page: Page) {
  await page.locator('.right-icon-bar .icon-btn[title="流程"]').click()
  await page.waitForSelector('.right-panel .flows-view', { timeout: 10000 })
  await page.waitForSelector('.right-panel .flow-row[data-flow-id="echo-chain"]', { timeout: 10000 })
}

/** 等待指定运行实例的 FlowRun 终态（历史区入列为完成信号） */
async function waitForTerminal(page: Page, flowRunId: string, status: string) {
  await expect(
    page.locator(`[data-history-run-id="${flowRunId}"] .run-status`),
  ).toHaveAttribute('class', new RegExp(`run-${status}`), { timeout: 20000 })
}

test.describe('phase11 flows (mock)', () => {
  test('TC-11-01 流程列表示例可见', async ({ page }) => {
    await login(page)
    await openFlowsView(page)
    await expect(page.locator('.flow-row[data-flow-id="echo-chain"]')).toBeVisible()
    await expect(page.locator('.flow-row[data-flow-id="fail-chain"]')).toBeVisible()
    await expect(page.locator('.flow-row[data-flow-id="echo-chain"] .flow-nodes')).toHaveText(
      '3 节点',
    )
  })

  test('TC-11-02 完成链运行至 completed 并入历史', async ({ page }) => {
    await login(page)
    await openFlowsView(page)
    await page.locator('.flow-row[data-flow-id="echo-chain"] .flow-btn[title="运行"]').click()

    const card = page.locator('.run-card[data-flow-id], .run-card').first()
    await page.waitForSelector('.run-card', { timeout: 10000 })
    const flowRunId = await page.locator('.run-card').first().getAttribute('data-flow-run-id')
    expect(flowRunId).toBeTruthy()

    // 历史区先展开（v-if 渲染），终态后 useFlows 自动 refreshRuns 入列
    await page.locator('.section-header', { hasText: '运行历史' }).click()

    // 节点推进可见（全量快照 upsert；终态断言用属性轮询，不依赖中间态时序）
    await expect(page.locator(`.run-card[data-flow-run-id="${flowRunId}"] .run-node[data-node-id="a"]`))
      .toHaveAttribute('data-node-status', 'completed', { timeout: 15000 })
    await waitForTerminal(page, flowRunId!, 'completed')
    await expect(page.locator(`[data-history-run-id="${flowRunId}"]`)).toBeVisible()
    expect(card).toBeTruthy()
  })

  test('TC-11-03 失败链级联 skipped', async ({ page }) => {
    await login(page)
    await openFlowsView(page)
    await page.locator('.flow-row[data-flow-id="fail-chain"] .flow-btn[title="运行"]').click()
    const flowRunId = await page.locator('.run-card').first().getAttribute('data-flow-run-id')
    await page.locator('.section-header', { hasText: '运行历史' }).click()

    await expect(
      page.locator(`.run-card[data-flow-run-id="${flowRunId}"] .run-node[data-node-id="fail-a"]`),
    ).toHaveAttribute('data-node-status', 'failed', { timeout: 15000 })
    await expect(
      page.locator(`.run-card[data-flow-run-id="${flowRunId}"] .run-node[data-node-id="fail-b"]`),
    ).toHaveAttribute('data-node-status', 'skipped', { timeout: 5000 })
    await waitForTerminal(page, flowRunId!, 'failed')
  })

  test('TC-11-04 画布监控态：节点着色 + 条件边', async ({ page }) => {
    await login(page)
    await openFlowsView(page)
    // 先打开画布（定义态）再运行：验证 run 状态实时映射进画布
    await page.locator('.flow-row[data-flow-id="echo-chain"] .flow-btn[title="打开画布"]').click()
    await page.waitForSelector('.main-area .flow-canvas[data-flow-id="echo-chain"]', {
      timeout: 10000,
    })
    await expect(page.locator('.flow-canvas .node-card[data-node-id="a"]')).toBeVisible()
    await expect(page.locator('.flow-canvas svg.edge-layer path.edge-path')).toHaveCount(2)

    // 运行后从运行卡片进画布（实例态）
    await page.locator('.flow-row[data-flow-id="echo-chain"] .flow-btn[title="运行"]').click()
    const flowRunId = await page.locator('.run-card').first().getAttribute('data-flow-run-id')
    await page.locator(`.run-card[data-flow-run-id="${flowRunId}"]`).click()
    await page.waitForSelector(`.flow-canvas[data-flow-run-id="${flowRunId}"]`, { timeout: 10000 })

    await expect(
      page.locator(`.flow-canvas[data-flow-run-id="${flowRunId}"] .node-card[data-node-id="c"]`),
    ).toHaveAttribute('data-node-status', 'completed', { timeout: 15000 })

    // 条件边：cond-chain 的 failure 边虚线 + when 标签（定义态画布）
    await page.locator('.flow-row[data-flow-id="cond-chain"] .flow-btn[title="打开画布"]').click()
    await page.waitForSelector('.flow-canvas[data-flow-id="cond-chain"]', { timeout: 10000 })
    await expect(page.locator('.flow-canvas path.edge-conditional')).toHaveCount(1)
    await expect(page.locator('.flow-canvas .edge-label')).toHaveText('failure')
  })

  test('TC-11-06 ai-task verdict summary 展示', async ({ page }) => {
    await login(page)
    await openFlowsView(page)
    await page.waitForSelector('.flow-row[data-flow-id="ai-review"]', { timeout: 10000 })

    // 画布（定义态）→ 运行 → 实例态：review 终态后卡片带 verdict summary
    await page.locator('.flow-row[data-flow-id="ai-review"] .flow-btn[title="打开画布"]').click()
    await page.waitForSelector('.flow-canvas[data-flow-id="ai-review"]', { timeout: 10000 })
    await page.locator('.flow-row[data-flow-id="ai-review"] .flow-btn[title="运行"]').click()
    const flowRunId = await page.locator('.run-card').first().getAttribute('data-flow-run-id')
    await page.locator(`.run-card[data-flow-run-id="${flowRunId}"]`).click()
    await page.waitForSelector(`.flow-canvas[data-flow-run-id="${flowRunId}"]`, { timeout: 10000 })

    const review = page.locator(
      `.flow-canvas[data-flow-run-id="${flowRunId}"] .node-card[data-node-id="review"]`,
    )
    await expect(review).toHaveAttribute('data-node-status', 'completed', { timeout: 15000 })
    await expect(review.locator('.node-summary')).toHaveText(/评审通过/)

    // fix 后继被派发并完成（verdict completed 驱动 success 边）
    const fix = page.locator(
      `.flow-canvas[data-flow-run-id="${flowRunId}"] .node-card[data-node-id="fix"]`,
    )
    await expect(fix).toHaveAttribute('data-node-status', 'completed', { timeout: 15000 })
  })

  test('TC-11-07 审批通过链路（横幅裁决 + 下游派发）', async ({ page }) => {
    await login(page)
    await openFlowsView(page)
    await page.waitForSelector('.flow-row[data-flow-id="deploy-gate"]', { timeout: 10000 })
    await page.locator('.section-header', { hasText: '运行历史' }).click()

    await page.locator('.flow-row[data-flow-id="deploy-gate"] .flow-btn[title="运行"]').click()
    const flowRunId = await page.locator('.run-card').first().getAttribute('data-flow-run-id')

    // build 完成 → gate 挂起：审批横幅出现（两入口之一；NotificationToast 之外）
    const banner = page.locator('.approval-banner .approval-card', {
      hasText: '允许发布到生产环境吗？',
    })
    await expect(banner).toBeVisible({ timeout: 15000 })

    // 通过 → gate completed + deploy（success 边）完成；rollback（failure 边）skipped
    await banner.locator('.flow-btn.approve').click()
    await expect(
      page.locator(`.run-card[data-flow-run-id="${flowRunId}"] .run-node[data-node-id="gate"]`),
    ).toHaveAttribute('data-node-status', 'completed', { timeout: 15000 })
    await expect(
      page.locator(`.run-card[data-flow-run-id="${flowRunId}"] .run-node[data-node-id="deploy"]`),
    ).toHaveAttribute('data-node-status', 'completed', { timeout: 15000 })
    await expect(
      page.locator(`.run-card[data-flow-run-id="${flowRunId}"] .run-node[data-node-id="rollback"]`),
    ).toHaveAttribute('data-node-status', 'skipped', { timeout: 10000 })
    // 横幅随状态回写消失
    await expect(page.locator('.approval-banner .approval-card')).toHaveCount(0, { timeout: 10000 })
    // 终态规则（§6：含 failed/skipped → failed）：rollback 分支（failure 边）在通过路径被
    // skipped，FlowRun 按契约判 failed——部署链本身全 completed，语义见 未公开的设计文档 D5
    await waitForTerminal(page, flowRunId!, 'failed')
  })

  test('TC-11-08 审批拒绝 → failure 边回滚', async ({ page }) => {
    await login(page)
    await openFlowsView(page)
    await page.locator('.section-header', { hasText: '运行历史' }).click()
    await page.locator('.flow-row[data-flow-id="deploy-gate"] .flow-btn[title="运行"]').click()

    const banner = page.locator('.approval-banner .approval-card', {
      hasText: '允许发布到生产环境吗？',
    })
    await expect(banner).toBeVisible({ timeout: 15000 })
    // 拒绝（comment 经 IDE 内 prompt 弹窗输入）
    await banner.locator('.flow-btn.reject').click()
    const overlay = page.locator('.dialog-overlay')
    await expect(overlay).toBeVisible({ timeout: 5000 })
    await overlay.locator('.dialog-input').fill('风险太高')
    await overlay.locator('.dialog-btn.primary').click()

    const flowRunId = await page.locator('.run-card').first().getAttribute('data-flow-run-id')
    await expect(
      page.locator(`.run-card[data-flow-run-id="${flowRunId}"] .run-node[data-node-id="gate"]`),
    ).toHaveAttribute('data-node-status', 'failed', { timeout: 15000 })
    await expect(
      page.locator(`.run-card[data-flow-run-id="${flowRunId}"] .run-node[data-node-id="rollback"]`),
    ).toHaveAttribute('data-node-status', 'completed', { timeout: 15000 },)
    await expect(
      page.locator(`.run-card[data-flow-run-id="${flowRunId}"] .run-node[data-node-id="deploy"]`),
    ).toHaveAttribute('data-node-status', 'skipped', { timeout: 10000 })
    await waitForTerminal(page, flowRunId!, 'failed')
  })

  test('TC-11-09 可视化编辑→保存→运行闭环（11E）', async ({ page }) => {
    await login(page)
    await openFlowsView(page)

    // 1. 打开编辑器（fail-chain 2 节点定义态）
    await page.locator('.flow-row[data-flow-id="fail-chain"] .flow-btn[title="可视化编辑（11E）"]').click()
    const editor = page.locator('.main-area .flow-editor[data-flow-id="fail-chain"]')
    await expect(editor).toBeVisible({ timeout: 10000 })
    // 定义态节点与边（fail-a → fail-b）
    await expect(editor.locator('.vue-flow__node')).toHaveCount(2)
    await expect(editor.locator('.vue-flow__edge')).toHaveCount(1)

    // 2. 添加 approval 节点 + 表单填写（签名驱动渲染：message 字段）
    await editor.locator('button', { hasText: '+ approval' }).click()
    const form = editor.locator('.side-panel')
    await expect(form).toBeVisible()
    await form.locator('.form-textarea').fill('确认继续失败链吗？')

    // 3. 保存（校验前置：approval 无依赖即首波节点，合法）→ 回读
    await editor.locator('button', { hasText: '保存' }).click()
    await expect(editor.locator('[data-testid="editor-error"]')).toHaveCount(0, { timeout: 10000 })
    // mock import 后 onFlowsChanged → 列表刷新；定义可回读（重新打开编辑器验证落库）
    await editor.locator('button', { hasText: '保存' }).click().catch(() => {})

    // 4. 重开编辑器验证持久（3 节点 + 1 条边）
    await page.locator('.flow-row[data-flow-id="fail-chain"] .flow-btn[title="可视化编辑（11E）"]').click()
    const editor2 = page.locator('.flow-editor[data-flow-id="fail-chain"]').last()
    await expect(editor2.locator('.vue-flow__node')).toHaveCount(3, { timeout: 10000 })
    await expect(editor2.locator('.vue-flow__edge')).toHaveCount(1)

    // 5. 关闭重开的 tab（单实例断言归一），清空 label → 必填校验内联报错不发保存
    await page.locator('.tab.active .tab-close').click()
    await page.waitForTimeout(300)
    await editor.locator('.title-input').fill('')
    await editor.locator('button', { hasText: '💾 保存' }).click()
    await expect(editor.locator('[data-testid="editor-error"]')).toBeVisible({ timeout: 10000 })
    await expect(editor.locator('[data-testid="editor-error"]')).toContainText('label')
  })

  test('TC-11-05 历史进画布与删除', async ({ page }) => {
    await login(page)
    await openFlowsView(page)
    await page.locator('.flow-row[data-flow-id="echo-chain"] .flow-btn[title="运行"]').click()
    const flowRunId = await page.locator('.run-card').first().getAttribute('data-flow-run-id')
    await page.locator('.section-header', { hasText: '运行历史' }).click()
    await waitForTerminal(page, flowRunId!, 'completed')

    // 历史行 → 画布（历史态只读）
    await page.locator(`[data-history-run-id="${flowRunId}"]`).click()
    await page.waitForSelector(`.flow-canvas[data-flow-run-id="${flowRunId}"]`, { timeout: 10000 })

    // 删除历史（IDE 内确认弹窗接受）
    await page.locator(`[data-history-run-id="${flowRunId}"] .flow-btn.danger`).click()
    const overlay = page.locator('.dialog-overlay')
    await expect(overlay).toBeVisible({ timeout: 5000 })
    await overlay.locator('.dialog-btn.primary').click()
    await expect(page.locator(`[data-history-run-id="${flowRunId}"]`)).toHaveCount(0, {
      timeout: 10000,
    })
  })
})
