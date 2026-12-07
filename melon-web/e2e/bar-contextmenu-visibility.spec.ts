// 四 bar 右键交互 + icon 每侧显隐 e2e 回归线（PR #316/#317/#318）
//
// 场景主线：icon 右键隐藏 → 空白右键勾选恢复（用户偏好的写入与读回闭环），
// 附带状态栏段隐藏/恢复与标题栏右键配置菜单轻覆盖。
//
// 前置：dev server（**mock 模式**，仓库 .env 默认 VITE_USE_MOCK=false 连真后端——
// 本 spec 走 mock：无后端依赖，偏好落 mockConfigStore（DEV 调试钩子 window.__mockConfigStore，
// dev server 侧内存共享、跨 test 残留）。每 test 在 goto 后、登录前清两个 section，
// App.vue onMounted 的 loadActivityBarPrefs/loadStatusBarPrefs 读到空 → 干净起点，
// 也不污染真后端 config 数据。
// 跑法：VITE_USE_MOCK=true npm run dev -- --port 5174 后
//       PLAYWRIGHT_BASE_URL=http://localhost:5174 npx playwright test <本文件>
//
// 选择器约定沿用 iconbar-overflow.spec：.left-icon-bar / .icon-btn[title]、
// 菜单 [data-testid="context-menu"] + .ctx-item；勾选态 .ctx-item-check（✓/空）。

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('bar-contextmenu-visibility.spec.ts')

/** 清 bar 偏好 section（须在登录前调：App onMounted 只 load 一次） */
async function clearBarPrefs(page: Page) {
  await page.evaluate(() => {
    const store = (window as any).__mockConfigStore as Map<string, unknown> | undefined
    store?.delete('layout/activitybar')
    store?.delete('layout/statusbar')
    store?.delete('layout/titlebar')
  })
}

async function login(page: Page) {
  await ensureAccounts()
  await page.goto(BASE_URL)
  await clearBarPrefs(page)
  await page.waitForSelector('.login-form', { timeout: 10000 })
  await page.waitForSelector('.connection-status.status-warn, .connection-status.status-ok', { timeout: 15000 })
  await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
  await page.fill('input[type="password"]', TEST_PASSWORD)
  await page.click('.login-btn')
  await page.waitForSelector('.app', { timeout: 15000 })
}

/** 右键打开菜单并返回菜单 locator */
async function openMenu(page: Page, target: string, position?: { x: number; y: number }) {
  // force：右键开菜单只依赖 contextmenu 事件，跳过 actionability（状态栏段组件
  // 在 mock 下周期刷新致 unstable；坐标点击对 Teleport 菜单定位无影响）
  await page
    .locator(target)
    .first()
    .click({ button: 'right', force: true, ...(position ? { position } : {}) })
  const menu = page.locator('[data-testid="context-menu"]')
  await expect(menu).toBeVisible()
  return menu
}

test('icon 右键动作菜单：隐藏「项目」本侧消失、对侧不受影响', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await login(page)

  // 右键左栏「项目」icon → 三项宿主动作（label 带目标名）
  const menu = await openMenu(page, '.left-icon-bar .icon-btn[title="项目"]')
  expect(await menu.locator('.ctx-item').allTextContents()).toEqual([
    '隐藏「项目」',
    '移到右栏（显示）',
    '移到下方组',
  ])

  await menu.locator('.ctx-item', { hasText: '隐藏「项目」' }).click()
  await expect(menu).toHaveCount(0) // 点击后关闭

  // 本侧消失、对侧不受影响
  await expect(page.locator('.left-icon-bar .icon-btn[title="项目"]')).toHaveCount(0)
  await expect(page.locator('.left-icon-bar .icon-btn[title="搜索"]')).toBeVisible()
  await expect(page.locator('.right-icon-bar .icon-btn[title="结构"]')).toBeVisible()

  // 偏好已落 mock config（persist 是异步 RPC，expect.poll 等落盘完成）
  await expect
    .poll(async () =>
      (await page.evaluate(() => (window as any).__mockConfigStore?.get('layout/activitybar')))
        ?.value?.visibility?.projects,
    )
    .toEqual({ left: false })
})

test('回归线：右键隐藏 → 空白右键勾选恢复（全集列表含隐藏项与对侧项）', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await login(page)

  // 第一步：右键隐藏「项目」
  const itemMenu = await openMenu(page, '.left-icon-bar .icon-btn[title="项目"]')
  await itemMenu.locator('.ctx-item', { hasText: '隐藏「项目」' }).click()
  await expect(page.locator('.left-icon-bar .icon-btn[title="项目"]')).toHaveCount(0)

  // 第二步：右键左栏空白（上下区之间的分隔线，非 icon、无 .stop）→ 全集勾选菜单
  const barMenu = await openMenu(page, '.left-icon-bar .icon-bar-separator')
  // 隐藏项仍在列表（全集枚举）且未勾选；对侧声明项（结构）也在列表且未勾选
  const projectsRow = barMenu.locator('.ctx-item', { hasText: '项目' })
  await expect(projectsRow).toBeVisible()
  await expect(projectsRow.locator('.ctx-item-check')).toHaveText('')
  const structureRow = barMenu.locator('.ctx-item', { hasText: '结构' })
  await expect(structureRow.locator('.ctx-item-check')).toHaveText('')
  // 本侧默认显示项已勾选
  const searchRow = barMenu.locator('.ctx-item', { hasText: '搜索' })
  await expect(searchRow.locator('.ctx-item-check')).toHaveText('✓')

  // 第三步：勾选「项目」→ 恢复显示
  await projectsRow.click()
  await expect(barMenu).toHaveCount(0)
  await expect(page.locator('.left-icon-bar .icon-btn[title="项目"]')).toBeVisible()

  // 偏好读回：projects.left 被勾选动作写回 true（异步落盘，poll 等待）
  await expect
    .poll(async () =>
      (await page.evaluate(() => (window as any).__mockConfigStore?.get('layout/activitybar')))
        ?.value?.visibility?.projects,
    )
    .toEqual({ left: true })
})

test('状态栏段隐藏/恢复 + 标题栏右键配置菜单', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await login(page)

  // 状态栏仅在主界面渲染（欢迎页隐藏）——点开最近项目进入工作区（ai-assistant.spec 同款）
  await page.locator('.welcome-page .recent-item').first().click()
  await page.waitForSelector('.statusbar', { timeout: 10000 })

  // 段右键 → 隐藏「lsp-status」（mock 下左区首段有数据可点；git-branch 段
  // 欢迎页态内容为空被移出视口，选择器稳定性差）
  const segMenu = await openMenu(page, '.statusbar .status-left .statusbar-item >> nth=0')
  await expect(segMenu.locator('.ctx-item', { hasText: '隐藏「lsp-status」' })).toBeVisible()
  await segMenu.locator('.ctx-item', { hasText: '隐藏「lsp-status」' }).click()
  await expect(page.locator('.statusbar .status-left .statusbar-item')).toHaveCount(2)

  // 空白右键（左区与右区之间的空隙：根容器中心）→ 勾选恢复
  const barBox = await page.locator('.statusbar').boundingBox()
  expect(barBox).toBeTruthy()
  const barMenu = await openMenu(page, '.statusbar', { x: Math.round((barBox!.width) / 2), y: 12 })
  const lspRow = barMenu.locator('.ctx-item', { hasText: 'lsp-status' })
  await expect(lspRow.locator('.ctx-item-check')).toHaveText('')
  await lspRow.click()
  await expect(page.locator('.statusbar .status-left .statusbar-item')).toHaveCount(3)

  // 标题栏右键 → 统一配置菜单：工具栏三按钮（静态项，label 来自命令注册表）
  // + areas 条目勾选（provider，按左/中/右区三节，label 取视图 title）
  const titleMenu = await openMenu(page, '.titlebar')
  for (const label of ['标题栏「保存」按钮', '标题栏「命令面板」按钮', '标题栏「终端」按钮']) {
    const row = titleMenu.locator('.ctx-item', { hasText: label })
    await expect(row).toBeVisible()
    await expect(row.locator('.ctx-item-check')).toHaveText('✓') // 默认全开
  }
  const searchRow = titleMenu.locator('.ctx-item', { hasText: '搜索' })
  await expect(searchRow).toBeVisible()
  await expect(searchRow.locator('.ctx-item-check')).toHaveText('✓')

  // areas 勾选闭环：勾掉「搜索」→ 标题栏搜索框消失 → 重开菜单勾回 → 恢复
  await searchRow.click()
  await expect(titleMenu).toHaveCount(0)
  await expect(page.locator('.titlebar .search-box')).toHaveCount(0)
  const titleMenu2 = await openMenu(page, '.titlebar')
  const searchRow2 = titleMenu2.locator('.ctx-item', { hasText: '搜索' })
  await expect(searchRow2.locator('.ctx-item-check')).toHaveText('')
  await searchRow2.click()
  await expect(page.locator('.titlebar .search-box')).toBeVisible()
})
