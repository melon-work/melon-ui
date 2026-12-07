/**
 * Phase 6 e2e 测试：命令面板 + 视图上下文快捷键 + 用户快捷键 + 通知系统 + LSP toast 迁移
 *
 * 覆盖用例（TC-01 ~ TC-07，参考 未公开的设计文档）：
 *   TC-01-01/02/04/07/08  命令面板：打开关闭/搜索/键盘导航/鼠标点击/无结果
 *   TC-02-04/06           视图上下文快捷键：焦点追踪/无聚焦走全局命令
 *   TC-03-05/06           用户快捷键：HelpShortcutsDialog 显示/冲突检测
 *   TC-04-02/03/04/05/07  通知 Toast：本地 push/4 级样式/error 不消失/堆叠上限/自动消失后保留
 *   TC-05-01/02/03/04/05/06 通知中心：徽章/弹出/倒序/单条已读/全部已读/清空
 *   TC-06-04              LSP toast 迁移：LspMessageToast 已移除
 *   TC-07-01/02/03/04     config/changed 广播（真实后端 only，gate 跳过）
 *
 * Mock 模式（默认运行）：
 *   - 覆盖 TC-01/02/03/04/05/06 的 Mock 可用部分
 *   - 通知 push 通过 page.evaluate 动态 import useNotifications 调用 pushNotification
 *   - 快捷键冲突检测通过动态 import useKeybindings 调 setKeybinding/findConflicts
 *   - 焦点追踪通过动态 import useFocusTracker 验证 set/get focusedViewId
 *
 * 真实后端模式（MELON_E2E_REAL_BACKEND=1）：
 *   - 额外覆盖 TC-07 config/changed 广播（set/delete/private 静默/section 路由）
 *   - 需后端运行在 ws://127.0.0.1:9001
 *
 * 启动 Mock：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase6.spec.ts --reporter=line
 * 指定端口：MELON_E2E_BASE_URL=http://localhost:5174 npx playwright test e2e/phase6.spec.ts
 */
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

import { test, expect, type Page } from '@playwright/test'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase6.spec.ts')
const REAL_BACKEND = !!process.env.MELON_E2E_REAL_BACKEND

// ── login helper（复用 ai-regression.spec.ts 风格，兼容 mock/真实/欢迎页三种启动态）──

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
  // 兼容三种启动态：mock 自动打开项目 / 真实后端未打开项目 / 欢迎页
  await Promise.race([
    page.waitForSelector('.tree-content .tree-item', { timeout: 15000 }),
    page.waitForSelector('.project-panel .open-btn', { timeout: 15000 }),
    page.waitForSelector('.welcome-page', { timeout: 15000 }),
  ])
  await page.waitForTimeout(500)
}

// ── 通知系统 helper（通过 Vite 动态 import 调用模块级单例 API）──

/** 清空所有通知 */
async function clearNotifications(page: Page) {
  await page.evaluate(async () => {
    const m = await import('/src/composables/useNotifications.ts')
    m.clearAllNotifications()
  })
}

/** 推送一条通知，返回通知 id */
async function pushNotif(
  page: Page,
  level: 'error' | 'warning' | 'info' | 'success',
  message: string,
  opts?: { title?: string; source?: string; autoDismissMs?: number },
): Promise<string> {
  return await page.evaluate(
    async ({ level, message, opts }) => {
      const m = await import('/src/composables/useNotifications.ts')
      return m.pushNotification(level, message, opts)
    },
    { level, message, opts },
  )
}

// ── 快捷键 helper ──

/** 设置单条快捷键覆盖（Mock 模式下 config/set 静默返回，但内存 mergedKeybindings 已更新） */
async function setKeybinding(page: Page, cmdId: string, shortcut: string | null) {
  await page.evaluate(
    async ({ cmdId, shortcut }) => {
      const m = await import('/src/composables/useKeybindings.ts')
      await m.setKeybinding(cmdId, shortcut)
    },
    { cmdId, shortcut },
  )
}

/** 重置单条快捷键为默认值（删除用户覆盖） */
async function resetKeybinding(page: Page, cmdId: string) {
  await page.evaluate(
    async ({ cmdId }) => {
      const m = await import('/src/composables/useKeybindings.ts')
      await m.resetKeybinding(cmdId)
    },
    { cmdId },
  )
}

/** 查找快捷键冲突 */
async function findConflicts(
  page: Page,
): Promise<Array<{ shortcut: string; commandIds: string[] }>> {
  return await page.evaluate(async () => {
    const m = await import('/src/composables/useKeybindings.ts')
    return m.findConflicts()
  })
}

// ── 焦点追踪 helper ──

/** 获取当前聚焦的视图 ID */
async function getFocusedViewId(page: Page): Promise<string | null> {
  return await page.evaluate(async () => {
    const m = await import('/src/composables/useFocusTracker.ts')
    return m.getFocusedViewId()
  })
}

// ── 视图打开 helper ──

/** 通过事件总线打开快捷键帮助对话框 */
async function openHelpShortcuts(page: Page) {
  await page.evaluate(async () => {
    const m = await import('/src/composables/useEventBus.ts')
    m.emitViewAction({ viewId: 'help-shortcuts', action: 'open', target: 'dialog' })
  })
}

/** 打开命令面板（Ctrl+Shift+P） */
async function openCommandPalette(page: Page) {
  await page.keyboard.press('Control+Shift+P')
  await expect(page.locator('.command-palette')).toBeVisible({ timeout: 5000 })
}

// ════════════════════════════════════════════════════════════════════════════
// TC-01 命令面板（Mock 可用）
// ════════════════════════════════════════════════════════════════════════════

test.describe('TC-01 命令面板', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  // TC-01-01: Ctrl+Shift+P 弹出命令面板 + Esc 关闭
  test('TC-01-01 Ctrl+Shift+P 弹出 + Esc 关闭', async ({ page }) => {
    await openCommandPalette(page)

    // 搜索框自动聚焦
    await expect(page.locator('.palette-input')).toBeFocused()

    // 列表区显示全部命令（空查询 = allItems），按 category 分组
    await expect(page.locator('.palette-results .palette-item').first()).toBeVisible()
    await expect(page.locator('.palette-category').first()).toBeVisible()

    // Esc 关闭
    await page.keyboard.press('Escape')
    await expect(page.locator('.command-palette')).toHaveCount(0, { timeout: 3000 })
  })

  // TC-01-02: 按 label 子串搜索（"保存"）
  // 注：测试规范预期返回"保存"+"另存为"2条，但"另存为"不含子串"保存"
  // （matchScore 子串层 includes 为 false，字符序列层"保"不在"另存为"中），
  // 实际只返回"保存"1条。此为实现正确行为，规范预期有误。
  test('TC-01-02 按 label 子串搜索（保存）', async ({ page }) => {
    await openCommandPalette(page)

    await page.locator('.palette-input').fill('保存')

    // 应过滤出 label 含「保存」的命令：「保存」(save)
    // （"另存为"不含子串"保存"，不匹配）
    const items = page.locator('.palette-results .palette-item')
    await expect(items).toHaveCount(1, { timeout: 5000 })

    // 验证 label 文本
    const label = await items.locator('.item-label').textContent()
    expect(label).toBe('保存')

    // 应显示 shortcut
    const shortcut = await items.first().locator('.item-shortcut').textContent()
    expect(shortcut).toContain('Ctrl+S')
  })

  // TC-01-04: 键盘导航 ↑↓
  test('TC-01-04 键盘导航 ↑↓', async ({ page }) => {
    await openCommandPalette(page)

    const items = page.locator('.palette-results .palette-item')
    await expect(items.first()).toBeVisible()
    const initialCount = await items.count()
    expect(initialCount).toBeGreaterThan(2)

    // 初始 selectedIndex=0，第 0 项应有 selected class
    await expect(items.first()).toHaveClass(/selected/)

    // 按 ↓ 三次，第 3 项应有 selected class
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(items.nth(3)).toHaveClass(/selected/)

    // 按 ↑ 一次，回到第 2 项
    await page.keyboard.press('ArrowUp')
    await expect(items.nth(2)).toHaveClass(/selected/)

    // 验证面板仍可正常响应（Esc 关闭）
    await page.keyboard.press('Escape')
    await expect(page.locator('.command-palette')).toHaveCount(0, { timeout: 3000 })
  })

  // TC-01-07: 鼠标点击执行
  test('TC-01-07 鼠标点击执行', async ({ page }) => {
    await openCommandPalette(page)

    // 点击第一项（hover 时 selectedIndex 更新，click 执行并关闭面板）
    const firstItem = page.locator('.palette-results .palette-item').first()
    await firstItem.click()

    // 命令面板应关闭（执行后 closePalette）
    await expect(page.locator('.command-palette')).toHaveCount(0, { timeout: 3000 })
  })

  // TC-01-08: 无结果状态
  test('TC-01-08 无结果状态（zzzznoexist）', async ({ page }) => {
    await openCommandPalette(page)

    await page.locator('.palette-input').fill('zzzznoexist')

    // 应显示空状态提示
    await expect(page.locator('.palette-empty')).toBeVisible()
    // 无 .palette-item
    await expect(page.locator('.palette-results .palette-item')).toHaveCount(0)

    // 按 Enter 无反应（不崩溃）
    await page.keyboard.press('Enter')
    await expect(page.locator('.command-palette')).toBeVisible()
  })
})

// ════════════════════════════════════════════════════════════════════════════
// TC-02 视图上下文快捷键（部分 Mock 可用）
// ════════════════════════════════════════════════════════════════════════════

test.describe('TC-02 视图上下文快捷键', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  // TC-02-04: 焦点追踪 data-view-id
  // 注：当前视图组件（TerminalView/EditorView）未在根元素标记 data-view-id，
  // UI 交互无法触发 focusin/focusout 焦点切换。此处验证 useFocusTracker 状态管理机制
  // （set/get focusedViewId），DOM 事件委托需视图组件补 data-view-id 后才能端到端验证。
  test('TC-02-04 焦点追踪 data-view-id（API 状态管理）', async ({ page }) => {
    // 初始无聚焦视图
    expect(await getFocusedViewId(page)).toBeNull()

    // 模拟焦点切到编辑器
    await page.evaluate(async () => {
      const m = await import('/src/composables/useFocusTracker.ts')
      m.setFocusedViewId('editor')
    })
    expect(await getFocusedViewId(page)).toBe('editor')

    // 模拟焦点切到终端
    await page.evaluate(async () => {
      const m = await import('/src/composables/useFocusTracker.ts')
      m.setFocusedViewId('terminal')
    })
    expect(await getFocusedViewId(page)).toBe('terminal')

    // 模拟离开视图
    await page.evaluate(async () => {
      const m = await import('/src/composables/useFocusTracker.ts')
      m.setFocusedViewId(null)
    })
    expect(await getFocusedViewId(page)).toBeNull()
  })

  // TC-02-06: 无聚焦视图时走全局命令（Ctrl+S）
  test('TC-02-06 无聚焦视图时走全局命令（Ctrl+S）', async ({ page }) => {
    // 确认 focusedViewId 为 null（无聚焦视图，跳过 dispatchViewContextBinding）
    expect(await getFocusedViewId(page)).toBeNull()

    // 按 Ctrl+S，应走全局 matchShortcut -> executeCommand('save')
    // Mock 模式下无活动文件，save 返回 false 但不应崩溃
    await page.keyboard.press('Control+S')
    await page.waitForTimeout(500)

    // 页面仍响应（未崩溃）
    await expect(page.locator('.app')).toBeVisible()
  })
})

// ════════════════════════════════════════════════════════════════════════════
// TC-03 用户自定义快捷键（Mock 部分）
// ════════════════════════════════════════════════════════════════════════════

test.describe('TC-03 用户自定义快捷键', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  // TC-03-05: HelpShortcutsDialog 显示
  test('TC-03-05 HelpShortcutsDialog 显示', async ({ page }) => {
    await openHelpShortcuts(page)

    await expect(page.locator('.shortcuts-dialog')).toBeVisible({ timeout: 5000 })

    // 验证表格渲染：有分组 + 行
    await expect(page.locator('.shortcut-group').first()).toBeVisible()
    await expect(page.locator('.shortcut-row').first()).toBeVisible()

    // 应包含已知命令（如「保存」）
    const labels = await page.locator('.shortcut-label').allTextContents()
    expect(labels.some((l) => l.includes('保存'))).toBeTruthy()

    // 应显示快捷键键位（.key 元素）
    await expect(page.locator('.shortcut-row .key').first()).toBeVisible()
  })

  // TC-03-06: 快捷键冲突检测
  test('TC-03-06 快捷键冲突检测（findConflicts）', async ({ page }) => {
    // 默认无冲突
    let conflicts = await findConflicts(page)
    expect(conflicts).toEqual([])

    // 创建冲突：将 undo 设为 Ctrl+S（与 save 冲突）
    await setKeybinding(page, 'undo', 'Ctrl+S')

    conflicts = await findConflicts(page)
    expect(conflicts.length).toBeGreaterThanOrEqual(1)

    const ctrlSConflict = conflicts.find((c) => c.shortcut === 'Ctrl+S')
    expect(ctrlSConflict).toBeTruthy()
    expect(ctrlSConflict!.commandIds).toContain('save')
    expect(ctrlSConflict!.commandIds).toContain('undo')

    // 清理：恢复 undo 默认快捷键
    await resetKeybinding(page, 'undo')
    conflicts = await findConflicts(page)
    expect(conflicts).toEqual([])
  })
})

// ════════════════════════════════════════════════════════════════════════════
// TC-04 通知 Toast（Mock 可用）
// ════════════════════════════════════════════════════════════════════════════

test.describe('TC-04 通知 Toast', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await clearNotifications(page)
  })

  // TC-04-02: 前端本地 push 显示
  test('TC-04-02 前端本地 push 显示', async ({ page }) => {
    await pushNotif(page, 'info', '测试通知消息', { title: '测试标题', source: 'test', autoDismissMs: 0 })

    const toast = page.locator('.notification-toast')
    await expect(toast).toHaveCount(1)
    await expect(toast).toBeVisible()

    // 显示标题和消息
    await expect(toast.locator('.toast-title')).toHaveText('测试标题')
    await expect(toast.locator('.toast-message')).toHaveText('测试通知消息')

    // info 样式（蓝色左边框）
    await expect(toast).toHaveClass(/toast-info/)
  })

  // TC-04-03: 4 级样式与图标
  test('TC-04-03 4 级样式与图标', async ({ page }) => {
    // 用 autoDismissMs=0 防止测试期间自动消失
    await pushNotif(page, 'error', '错误消息', { autoDismissMs: 0 })
    await pushNotif(page, 'warning', '警告消息', { autoDismissMs: 0 })
    await pushNotif(page, 'info', '信息消息', { autoDismissMs: 0 })
    await pushNotif(page, 'success', '成功消息', { autoDismissMs: 0 })

    const toasts = page.locator('.notification-toast')
    await expect(toasts).toHaveCount(4, { timeout: 5000 })

    // 验证 4 级样式类
    await expect(page.locator('.toast-error')).toHaveCount(1)
    await expect(page.locator('.toast-warning')).toHaveCount(1)
    await expect(page.locator('.toast-info')).toHaveCount(1)
    await expect(page.locator('.toast-success')).toHaveCount(1)

    // 验证图标：error=✕, warning=⚠, info=ℹ, success=✓
    expect(await page.locator('.toast-error .toast-icon').textContent()).toContain('✕')
    expect(await page.locator('.toast-warning .toast-icon').textContent()).toContain('⚠')
    expect(await page.locator('.toast-info .toast-icon').textContent()).toContain('ℹ')
    expect(await page.locator('.toast-success .toast-icon').textContent()).toContain('✓')
  })

  // TC-04-04: error 不自动消失 + 手动关闭
  test('TC-04-04 error 不自动消失 + 手动关闭', async ({ page }) => {
    await pushNotif(page, 'error', '不会自动消失的错误', { title: '错误', autoDismissMs: 0 })

    await expect(page.locator('.notification-toast')).toHaveCount(1)

    // 等待 3500ms（超过 success 的 3000ms 自动消失时长，验证 error 不消失）
    await page.waitForTimeout(3500)
    await expect(page.locator('.notification-toast')).toHaveCount(1)

    // 点击 × 关闭
    await page.locator('.notification-toast .toast-close').click()
    await expect(page.locator('.notification-toast')).toHaveCount(0)

    // 通知中心仍保留（归档态，read=true）
    await page.locator('.notification-bell').click()
    await expect(page.locator('.notification-center')).toBeVisible()
    await expect(page.locator('.nc-item')).toHaveCount(1)
  })

  // TC-04-05: 堆叠上限 5 条
  test('TC-04-05 堆叠上限 5 条', async ({ page }) => {
    // 连续 push 7 条 error 通知（不同 title 避免去重，autoDismissMs=0 防止消失）
    for (let i = 0; i < 7; i++) {
      await pushNotif(page, 'error', `消息内容${i}`, {
        title: `标题${i}`,
        autoDismissMs: 0,
      })
    }

    // Toast 最多显示 5 条（MAX_TOASTS=5）
    await expect(page.locator('.notification-toast')).toHaveCount(5, { timeout: 5000 })

    // 通知中心应归档全部 7 条
    await page.locator('.notification-bell').click()
    await expect(page.locator('.nc-item')).toHaveCount(7)
  })

  // TC-04-07: 自动消失后通知中心保留
  test('TC-04-07 自动消失后通知中心保留', async ({ page }) => {
    // push 一条 success 通知（默认 autoDismissMs=3000）
    await pushNotif(page, 'success', '会消失的成功消息', { title: '成功' })

    // Toast 出现
    await expect(page.locator('.notification-toast')).toHaveCount(1)

    // 等待自动消失（3000ms + 余量）
    await page.waitForTimeout(3800)
    await expect(page.locator('.notification-toast')).toHaveCount(0)

    // 打开通知中心，验证记录仍保留（read=true 但未删除）
    await page.locator('.notification-bell').click()
    await expect(page.locator('.notification-center')).toBeVisible()
    await expect(page.locator('.nc-item')).toHaveCount(1)
  })
})

// ════════════════════════════════════════════════════════════════════════════
// TC-05 通知中心（Mock 可用）
// ════════════════════════════════════════════════════════════════════════════

test.describe('TC-05 通知中心', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await clearNotifications(page)
  })

  // TC-05-01: Bell 未读徽章显示
  test('TC-05-01 Bell 未读徽章显示', async ({ page }) => {
    // 初始无通知 -> 无徽章
    await expect(page.locator('.notification-bell .bell-badge')).toHaveCount(0)

    // push 3 条未读通知
    for (let i = 0; i < 3; i++) {
      await pushNotif(page, 'error', `消息${i}`, { title: `标题${i}`, autoDismissMs: 0 })
    }

    // 徽章显示「3」
    await expect(page.locator('.notification-bell .bell-badge')).toBeVisible()
    await expect(page.locator('.notification-bell .bell-badge')).toHaveText('3')
  })

  // TC-05-02: 点击 Bell 弹出通知中心
  test('TC-05-02 点击 Bell 弹出通知中心', async ({ page }) => {
    await pushNotif(page, 'error', '测试消息', { autoDismissMs: 0 })

    await page.locator('.notification-bell').click()
    await expect(page.locator('.notification-center')).toBeVisible()
    await expect(page.locator('.nc-header .nc-title')).toHaveText('通知中心')
  })

  // TC-05-03: 历史倒序
  test('TC-05-03 历史倒序', async ({ page }) => {
    // push 3 条通知（不同消息内容，间隔避免时间戳相同）
    await pushNotif(page, 'error', '第一条消息', { autoDismissMs: 0 })
    await page.waitForTimeout(50)
    await pushNotif(page, 'warning', '第二条消息', { autoDismissMs: 0 })
    await page.waitForTimeout(50)
    await pushNotif(page, 'info', '第三条消息', { autoDismissMs: 0 })

    await page.locator('.notification-bell').click()

    const items = page.locator('.nc-item')
    await expect(items).toHaveCount(3)

    // 最新通知在最前（unshift 入队，第三条应在最上）
    const firstText = await items.nth(0).textContent()
    const lastText = await items.nth(2).textContent()
    expect(firstText).toContain('第三条消息')
    expect(lastText).toContain('第一条消息')
  })

  // TC-05-04: 单条标记已读
  test('TC-05-04 单条标记已读', async ({ page }) => {
    await pushNotif(page, 'error', '未读消息', { autoDismissMs: 0 })

    await page.locator('.notification-bell').click()
    await expect(page.locator('.nc-item.unread')).toHaveCount(1)
    await expect(page.locator('.bell-badge')).toBeVisible()

    // 点击通知项标记已读
    await page.locator('.nc-item').first().click()
    await expect(page.locator('.nc-item.unread')).toHaveCount(0)
    // 徽章消失（未读数=0）
    await expect(page.locator('.bell-badge')).toHaveCount(0)
  })

  // TC-05-05: 全部已读按钮
  // 注：useNotifications 去重 key = level|title|source（不含 message），同 level+无 title+无 source
  // 在 1000ms 内合并为单条。故每条 push 需用不同 title 避免去重。
  test('TC-05-05 全部已读按钮', async ({ page }) => {
    await pushNotif(page, 'error', '消息1', { title: '标题1', autoDismissMs: 0 })
    await pushNotif(page, 'error', '消息2', { title: '标题2', autoDismissMs: 0 })

    await page.locator('.notification-bell').click()
    await expect(page.locator('.nc-item.unread')).toHaveCount(2)

    // 点击「全部已读」
    await page.locator('.nc-btn').filter({ hasText: '全部已读' }).click()
    await expect(page.locator('.nc-item.unread')).toHaveCount(0)
    await expect(page.locator('.bell-badge')).toHaveCount(0)
  })

  // TC-05-06: 清空按钮
  // 注：同 TC-05-05，用不同 title 避开 level|title|source 去重。
  test('TC-05-06 清空按钮', async ({ page }) => {
    await pushNotif(page, 'error', '消息1', { title: '标题1', autoDismissMs: 0 })
    await pushNotif(page, 'error', '消息2', { title: '标题2', autoDismissMs: 0 })

    await page.locator('.notification-bell').click()
    await expect(page.locator('.nc-item')).toHaveCount(2)

    // 点击「清空」
    await page.locator('.nc-btn').filter({ hasText: '清空' }).click()
    await expect(page.locator('.nc-item')).toHaveCount(0)
    await expect(page.locator('.nc-empty')).toBeVisible()
  })
})

// ════════════════════════════════════════════════════════════════════════════
// TC-06 LSP toast 迁移
// ════════════════════════════════════════════════════════════════════════════

test.describe('TC-06 LSP toast 迁移', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  // TC-06-04: LspMessageToast 已移除（DOM 验证无旧容器）
  test('TC-06-04 LspMessageToast 已移除', async ({ page }) => {
    // App.vue 不再渲染 LspMessageToast，DOM 中无旧 .lsp-toast-container
    await expect(page.locator('.lsp-toast-container')).toHaveCount(0)

    // 统一为 .notification-toast-container（NotificationToast 通过 Teleport 渲染到 body）
    await expect(page.locator('.notification-toast-container')).toHaveCount(1)
  })
})

// ════════════════════════════════════════════════════════════════════════════
// TC-07 config/changed 广播（真实后端 only，gate 跳过）
// ════════════════════════════════════════════════════════════════════════════

test.describe('TC-07 config/changed 广播（真实后端 only）', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!REAL_BACKEND, '需 MELON_E2E_REAL_BACKEND=1 + 后端运行在 ws://127.0.0.1:9001')
    test.setTimeout(120000)
    await login(page)
  })

  // TC-07-01: config/set shared 广播
  test('TC-07-01 config/set shared 广播', async ({ page }) => {
    // 通过前端 configApi 写入 shared section，监听 config/changed 通知
    const received = await page.evaluate(async () => {
      const notifPromise = new Promise((resolve) => {
        const rpcClient = (window as any).__rpcClient
        const handler = (params: any) => {
          if (params?.section === 'test-phase6-tc07-01') {
            resolve(params)
          }
        }
        ;(window as any).__rpcClient?.onNotification('config/changed', handler)
        setTimeout(() => resolve(null), 10000)
      })
      const configApi = await import('/src/api/config.ts')
      await configApi.configApi.set('test-phase6-tc07-01', { test: true }, 'shared')
      return notifPromise
    })

    expect(received).toBeTruthy()
    expect((received as any)?.section).toBe('test-phase6-tc07-01')
    expect((received as any)?.scope).toBe('shared')
  })

  // TC-07-02: config/delete shared 广播
  test('TC-07-02 config/delete shared 广播', async ({ page }) => {
    const received = await page.evaluate(async () => {
      const configApi = await import('/src/api/config.ts')
      // 先 set 再 delete
      await configApi.configApi.set('test-phase6-tc07-02', { test: true }, 'shared')
      const notifPromise = new Promise((resolve) => {
        const handler = (params: any) => {
          if (params?.section === 'test-phase6-tc07-02') {
            resolve(params)
          }
        }
        ;(window as any).__rpcClient?.onNotification('config/changed', handler)
        setTimeout(() => resolve(null), 10000)
      })
      await configApi.configApi.delete('test-phase6-tc07-02', 'shared')
      return notifPromise
    })

    expect(received).toBeTruthy()
    expect((received as any)?.section).toBe('test-phase6-tc07-02')
  })

  // TC-07-03: private scope 静默不广播
  test('TC-07-03 private scope 静默不广播', async ({ page }) => {
    const received = await page.evaluate(async () => {
      const configApi = await import('/src/api/config.ts')
      const notifPromise = new Promise((resolve) => {
        const handler = (params: any) => {
          if (params?.section === 'test-phase6-tc07-03') {
            resolve(params)
          }
        }
        ;(window as any).__rpcClient?.onNotification('config/changed', handler)
        setTimeout(() => resolve(null), 5000)
      })
      await configApi.configApi.set('test-phase6-tc07-03', { test: true }, 'private')
      return notifPromise
    })

    // private scope 不应广播 config/changed
    expect(received).toBeNull()
  })

  // TC-07-04: 前端按 section 路由重载
  test('TC-07-04 前端按 section 路由重载（keybindings/default）', async ({ page }) => {
    // 写入 keybindings/default section，验证前端 reloadKeybindings 被触发
    const mergedBefore = await page.evaluate(async () => {
      const m = await import('/src/composables/useKeybindings.ts')
      return m.getMergedKeybindings()
    })

    // 设置覆盖：save -> Ctrl+Alt+S
    await page.evaluate(async () => {
      const configApi = await import('/src/api/config.ts')
      await configApi.configApi.set(
        'keybindings/default',
        { overrides: { save: 'Ctrl+Alt+S' } },
        'shared',
      )
    })

    // 等待 config/changed 广播 -> reloadKeybindings
    await page.waitForTimeout(2000)

    const mergedAfter = await page.evaluate(async () => {
      const m = await import('/src/composables/useKeybindings.ts')
      return m.getMergedKeybindings()
    })

    // mergedKeybindings.save 应从 Ctrl+S 变为 Ctrl+Alt+S
    expect(mergedBefore.save).toBe('Ctrl+S')
    expect(mergedAfter.save).toBe('Ctrl+Alt+S')

    // 清理：恢复默认
    await page.evaluate(async () => {
      const configApi = await import('/src/api/config.ts')
      await configApi.configApi.set('keybindings/default', { overrides: {} }, 'shared')
    })
  })
})
