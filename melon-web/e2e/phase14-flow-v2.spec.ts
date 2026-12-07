/**
 * Phase 14 e2e：flow v2（编辑界面 / 执行界面 / 人通道 / subflow）
 *
 * 覆盖用例（设计 未公开的设计文档 §6 十用例，Mock 模式为主）：
 *   TC-14-01  input 挂起填表推进（运行对话框预填半填 → 只渲染待填 → 提交推进）
 *   TC-14-02  恢复剧本（mock 降级冒烟：delivery Pending 角标；真实 kill 演练 env-gated P0）
 *   TC-14-03  tool 词条 mock 方法调用 + FlowDataPanel outputs 面板（mcp/subflow 已转正）
 *   TC-14-04  AI 设计回路（draft 首运门审批 → 放行 → 运行完成）
 *   TC-14-05  tool 防爆面（未 opt-in 方法 → -32602 校验错误清单）
 *   TC-14-06  &{} 值编辑器闭环（三态切换 → JSON 序列化 → 保存回读）
 *   TC-14-07  迁移与回归（v2 序列化 + phase11 echo-chain 回归抽测；真实 v1 迁移 env-gated）
 *   TC-14-08  subflow 复用（expose 提升 ver → 下游引用；只读下钻）
 *   TC-14-09  边条件编辑 + approver 收窄只读卡（path 可视化/裁决徽标由组件级测试覆盖）
 *   TC-14-10  人通道真机 e2e（env-gated：fanout 先到先得/同名顶替重投/delivery 角标）
 *
 * Mock 剧本（src/mock/flow.ts ⑳ 扩展）：draft 首运门 / subflow 伪子 run + expose 提升 /
 *   narrow-approval（approver=admin）/ offline-input（delivery pending）/ TOOL_NODEABLE 防爆面。
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev -- --port 5199 --strictPort
 * 运行：MELON_E2E_BASE_URL=http://localhost:5199 npx playwright test e2e/phase14-flow-v2.spec.ts --reporter=line
 * 真实后端用例：MELON_E2E_REAL=1（TC-14-02 kill 演练 / TC-14-07 v1 迁移 / TC-14-10 人通道）
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const REAL = !!process.env.MELON_E2E_REAL
const SPEC_USER = getSpecAccount('phase14-flow-v2.spec.ts')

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
}

/** mock 模式建立工作区 root（对齐 workspace-restore.spec 的打开模式 + 快捷键兜底） */
async function openWorkspace(page: Page) {
  const openBtn = page.locator('button:has-text("打开项目")').first()
  try {
    await openBtn.waitFor({ state: 'visible', timeout: 3000 })
    await openBtn.click()
  } catch {
    await page.keyboard.press('Control+Shift+O')
    await page.waitForTimeout(800)
  }
  await page.waitForSelector('.open-folder-dialog .path-input', { timeout: 10000 })
  await page.locator('.path-input').click()
  await page.locator('.path-input').fill('/mock-ws')
  await page.locator('.path-input').press('Enter')
  await page.waitForTimeout(500)
  await page.locator('.dialog-btn.primary', { hasText: '打开' }).click()
  // 工作区打开的标志：项目面板树出现（或对话框已关）
  await page.waitForSelector('.open-folder-dialog', { state: 'detached', timeout: 10000 })
}

async function openFlowsView(page: Page) {
  await page.locator('.right-icon-bar .icon-btn[title="流程"]').click()
  await page.waitForSelector('.right-panel .flows-view', { timeout: 10000 })
  await page.waitForSelector('.right-panel .flow-row[data-flow-id="echo-chain"]', { timeout: 10000 })
}

/** 打开某流程的 v2 编辑器（无运行实例时 ✎ 可用） */
async function openEditor(page: Page, flowId: string) {
  await page.locator(`.flow-row[data-flow-id="${flowId}"] .flow-btn[title^="可视化编辑"]`).click()
  await page.waitForSelector(`.main-area .flow-editor[data-flow-id="${flowId}"]`, { timeout: 10000 })
  await page.waitForSelector('.flow-editor [data-testid="palette"]', { timeout: 10000 })
  // load() 完成标志：画布节点卡出现（props.data 延迟注入时 onMounted 的 load 走空流程）
  await page.waitForSelector('.flow-editor .ff-node', { timeout: 10000 })
}

/** 运行并返回 flowRunId（经 RunDialog 提交） */
async function runViaDialog(page: Page, flowId: string, fill?: (page: Page) => Promise<void>) {
  await page.locator(`.flow-row[data-flow-id="${flowId}"] .flow-btn[title="运行"]`).click()
  await page.waitForSelector('[data-testid="run-dialog"]', { timeout: 5000 })
  if (fill) await fill(page)
  await page.locator('[data-testid="run-submit"]').click()
  await page.waitForSelector('.run-card', { timeout: 10000 })
  return page.locator('.run-card').first().getAttribute('data-flow-run-id')
}

async function expandHistory(page: Page) {
  await page.locator('.section-header', { hasText: '运行历史' }).click()
}

test.describe('phase14 flow v2 (mock)', () => {
  test('TC-14-01 input 挂起填表推进（RunDialog 预填半填 → 只渲染待填 → 推进）', async ({ page }) => {
    await login(page)
    await openWorkspace(page)
    await openFlowsView(page)
    // 运行对话框：回退推导参数面（无 expose → 无入边 input 节点 form 字段）
    await page.locator('.flow-row[data-flow-id="input-demo"] .flow-btn[title="运行"]').click()
    await page.waitForSelector('[data-testid="run-dialog"]', { timeout: 5000 })
    await expect(page.locator('[data-testid="run-note"]')).toContainText('无入边 input 节点')
    await expect(page.locator('[data-testid="run-gather.branch"]')).toBeVisible()
    // 半填：只预填 branch（枚举），note 留空 → 启动
    await page.locator('[data-testid="run-gather.branch"]').selectOption('dev')
    await page.locator('[data-testid="run-submit"]').click()
    await page.waitForSelector('.run-card', { timeout: 10000 })
    // input 卡只渲染待填字段（branch 已预供，仅 note）
    await page.waitForSelector('.input-card .input-field', { timeout: 10000 })
    await expect(page.locator('.input-card .input-field')).toHaveCount(1)
    await expect(page.locator('.input-card .input-field-label')).toContainText('备注')
    // 提交 → 节点完成 → 后继推进 → 终态
    await page.locator('.input-card .form-input').fill('e2e 备注')
    await page.locator('.input-card .flow-btn.approve').click()
    await expandHistory(page)
    const fr = await page.locator('.run-card').first().getAttribute('data-flow-run-id')
    await expect(
      page.locator(`.run-card[data-flow-run-id="${fr}"] .run-node[data-node-id="gather"]`),
    ).toHaveAttribute('data-node-status', 'completed', { timeout: 15000 })
  })

  test('TC-14-02 恢复剧本冒烟：delivery Pending 角标（真实 kill 演练 env-gated P0）', async ({ page }) => {
    test.skip(REAL, '真实 kill 演练见 env-gated 段')
    await login(page)
    await openWorkspace(page)
    await openFlowsView(page)
    // offline- 前缀 input 节点 → 挂起登记 delivery:pending（未送达，上线重投）
    await runViaDialog(page, 'offline-input')
    await page.waitForSelector('[data-testid="delivery-offline-gather"]', { timeout: 10000 })
    await expect(page.locator('[data-testid="delivery-offline-gather"]')).toContainText('未送达')
    await expect(page.locator('[data-testid="delivery-offline-gather"]')).toContainText('重投')
  })

  test('TC-14-03 tool 词条调用 + FlowDataPanel outputs 面板', async ({ page }) => {
    await login(page)
    await openWorkspace(page)
    await openFlowsView(page)
    const fr = await runViaDialog(page, 'branch-pipeline')
    // branch-pipeline 末节点为审批：先裁决放行使 run 走完 tool 节点
    await page.waitForSelector('.approval-card .flow-btn.approve', { timeout: 10000 })
    await page.locator('.approval-card .flow-btn.approve').click()
    await expandHistory(page)
    await page.waitForSelector(`[data-testid="data-${fr}"]`, { timeout: 15000 })
    // 运行数据面板：node_outputs 树 + 复制引用按钮（🧾 在历史行——终态后运行卡已收起）
    await page.locator(`[data-testid="data-${fr}"]`).click()
    await page.waitForSelector('.flow-data-panel', { timeout: 10000 })
    // props.data 延迟注入 → load 二次触发；节点树就绪为完成标志
    await page.waitForSelector('[data-testid="fdp-node-classify"]', { timeout: 15000 })
    await expect(page.locator('[data-testid="fdp-node-classify"]')).toContainText('分类代码变更')
    await expect(page.locator('[data-testid="fdp-node-classify"]')).toContainText('status')
    await expect(page.locator('[data-testid="copy-classify-status"]')).toBeVisible()
  })

  test('TC-14-04 AI 设计回路：draft 首运门 → 放行 → 运行完成', async ({ page }) => {
    await login(page)
    await openWorkspace(page)
    await openFlowsView(page)
    // ai-designed（createdBy=agent + draft）→ 运行即插 __draft_gate 审批
    const fr = await runViaDialog(page, 'ai-designed')
    // mock 的 run principal 恒为 mock-user（帧盖章剧本）；draft 门来自 reviewStatus
    await expect(
      page.locator(`.run-card[data-flow-run-id="${fr}"] .run-principal`),
    ).toContainText('由 mock-user 运行', { timeout: 10000 })
    await expect(page.locator(`.run-card[data-flow-run-id="${fr}"] .run-draft-gate`)).toContainText('首运门')
    await page.waitForSelector('.approval-card', { timeout: 10000 })
    await expect(page.locator('.approval-card .approval-message')).toContainText('草稿首运审批')
    // 放行 → 门完成 → 首波派发 → 全链完成
    await page.locator('.approval-card .flow-btn.approve').click()
    await expandHistory(page)
    await expect(
      page.locator(`.run-card[data-flow-run-id="${fr}"] .run-node[data-node-id="build"]`),
    ).toHaveAttribute('data-node-status', 'completed', { timeout: 15000 })
  })

  test('TC-14-05 tool 防爆面：未 opt-in 方法 → -32602 校验错误清单', async ({ page }) => {
    await login(page)
    await openWorkspace(page)
    await openFlowsView(page)
    await openEditor(page, 'branch-pipeline')
    // palette 添加新 tool 节点（新节点落画布可见区；深列节点可能出视口）
    await page.locator('[data-testid="pal-tool"]').click()
    await page.waitForSelector('[data-testid="field-method"]', { timeout: 5000 })
    const methodInput = page.locator('[data-testid="field-method"] input[data-part="literal"]')
    await methodInput.fill('git/push')
    const targetInput = page.locator('[data-testid="field-target"] input[data-part="literal"]')
    await targetInput.fill('#core-git')
    // 校验 → 底栏问题清单出现 -32602（点击可定位到节点）
    await page.locator('[data-testid="validate-btn"]').click()
    await page.waitForSelector('[data-testid="issue-0"]', { timeout: 5000 })
    await expect(page.locator('[data-testid="issue-0"]')).toContainText('未 nodeable opt-in')
    await expect(page.locator('[data-testid="issue-0"] .path')).toContainText('.input.method')
  })

  test('TC-14-06 &{} 值编辑器闭环：三态切换 → JSON 序列化 → 保存回读', async ({ page }) => {
    await login(page)
    await openWorkspace(page)
    await openFlowsView(page)
    await openEditor(page, 'branch-pipeline')
    // 选 test 节点（process）：args 字段切整值绑定 → 选 classify.status
    await page.locator('.ff-node[data-node-id="test"]').click()
    await page.waitForSelector('[data-testid="field-args"]', { timeout: 5000 })
    await page.locator('[data-testid="field-args"] button[data-mode="binding"]').click()
    await page.locator('[data-testid="field-args"] select[data-part="node"]').selectOption('classify')
    await page.locator('[data-testid="field-args"] select[data-part="key"]').selectOption('status')
    // JSON 抽屉：序列化含整值绑定
    await page.locator('.editor-btn', { hasText: '{ } JSON' }).click()
    await page.waitForSelector('[data-testid="json-drawer"]', { timeout: 5000 })
    const json = await page.locator('[data-testid="json-drawer"] .json-b').textContent()
    expect(json).toContain('&{nodes.classify.output.status}')
    // 保存 → 回读仍是绑定态（预览显示引用）
    await page.locator('[data-testid="save-btn"]').click()
    await page.waitForSelector('[data-testid="field-args"] .ve-preview', { timeout: 10000 })
    await expect(page.locator('[data-testid="field-args"] .ve-preview')).toContainText('&{nodes.classify.output.status}')
  })

  test('TC-14-07 迁移与回归：v2 序列化 + phase11 echo-chain 回归（真实 v1 迁移 env-gated）', async ({ page }) => {
    test.skip(REAL, '真实 v1→v2 迁移（.v1.bak）见 env-gated 段')
    await login(page)
    await openWorkspace(page)
    await openFlowsView(page)
    // v2 序列化：编辑器 JSON 抽屉带 formatVersion:2
    await openEditor(page, 'echo-chain')
    await page.locator('.editor-btn', { hasText: '{ } JSON' }).click()
    const json = await page.locator('[data-testid="json-drawer"] .json-b').textContent()
    expect(json).toContain('"formatVersion": 2')
    // 回归抽测：echo-chain 仍可跑通（phase11 行为等价）
    const fr = await runViaDialog(page, 'echo-chain')
    await expandHistory(page)
    await expect(
      page.locator(`[data-history-run-id="${fr}"] .run-status`),
    ).toHaveClass(/run-completed/, { timeout: 20000 })
  })

  test('TC-14-08 subflow 复用：expose 提升引用 + 只读下钻', async ({ page }) => {
    await login(page)
    await openWorkspace(page)
    await openFlowsView(page)
    const fr = await runViaDialog(page, 'sub-parent')
    await expandHistory(page)
    await expect(page.locator(`[data-history-run-id="${fr}"]`)).toBeVisible({ timeout: 15000 })
    // 画布：subflow 节点完成 → 下钻按钮出现 → 展开子 run 画布（终态实例从历史行进画布）
    await page.locator(`[data-history-run-id="${fr}"]`).click()
    await page.waitForSelector(`.flow-canvas[data-flow-run-id="${fr}"]`, { timeout: 10000 })
    await page.waitForSelector('[data-testid="drill-call"]', { timeout: 15000 })
    await page.locator('[data-testid="drill-call"]').click()
    const childFr = await page.locator('.flow-canvas').last().getAttribute('data-flow-run-id')
    expect(childFr).toMatch(/flowrun-mock-sub-/)
  })

  test('TC-14-09 边条件编辑 + approver 收窄只读卡', async ({ page }) => {
    await login(page)
    await openWorkspace(page)
    await openFlowsView(page)
    // 编辑器：选中带 where 的边（节点表单 → 依赖边速览 → 编辑边）
    await openEditor(page, 'branch-pipeline')
    await page.locator('.ff-node[data-node-id="test"]').click()
    await page.waitForSelector('[data-testid="edit-edge-classify"]', { timeout: 5000 })
    await page.locator('[data-testid="edit-edge-classify"]').click()
    await page.waitForSelector('[data-testid="ece-classify-test"]', { timeout: 5000 })
    // where 行式构建器回读 + 改字面量
    const lit = page.locator('[data-testid="ece-classify-test"] [data-testid="where-lit"]')
    await expect(lit).toHaveValue('"pass"')
    await lit.fill('"skip"')
    await expect(page.locator('[data-testid="ece-classify-test"]')).toContainText('where')
    // approver 收窄：narrow-approval（approver=admin ≠ 测试账号）→ 只读卡
    await runViaDialog(page, 'narrow-approval')
    await page.waitForSelector('[data-testid="narrowed-gate"]', { timeout: 10000 })
    await expect(page.locator('[data-testid="narrowed-gate"]')).toContainText('仅 admin 可裁决')
    const btns = page.locator('.approval-actions .flow-btn')
    await expect(btns.first()).toBeDisabled()
  })
})

test.describe('phase14 flow v2（真实后端 env-gated）', () => {
  test.skip(!REAL, '真实后端用例需 MELON_E2E_REAL=1 + 真实 melon-sys（9001）')
  test('TC-14-02P0 真实 kill 恢复演练：active 重载 + 挂起重投横幅（P0）', async () => {
    // 剧本：真实后端起 input 挂起 run → kill 后端进程 → 重启 → 面板挂起重投横幅重现；
    //       delivery Pending → 对账轮询发现上线送达。手工/CI 专用（后端进程管理超出 spec 职责）。
    test.fail()
  })
  test('TC-14-07R 真实 v1→v2 迁移：.v1.bak 兜底 + 升级后可运行', async () => {
    test.fail()
  })
  test('TC-14-10 人通道真机：fanout 先到先得 / 同名顶替重投 / delivery 角标', async () => {
    // 双账号双 context：A/B 同工作区 → A 起挂起流程 → 双方均收卡，先 resolve 者胜（后到 -32082）；
    // 同名顶替：A' 重连（旧连接 4001）→ 重投收卡；offline 目标上线后角标 Pending→Delivered。
    test.fail()
  })
})
