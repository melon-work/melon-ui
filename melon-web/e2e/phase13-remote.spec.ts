/**
 * Phase 13 e2e：远程后端访问前端改造（profile / 地址输入 / 记住我 / -32111）
 *
 * 覆盖用例（参考 未公开的设计文档 §10 新增剧本）：
 *   TC-P13-01  登录页地址输入：填服务器地址 + 用户名密码 → mock 链路登录成功进 IDE，
 *              且新地址归位为 remote profile（melon.profiles 新增 + melon.activeProfile 指向它）
 *   TC-P13-02  profile chips 切换：预置 本地 + 远程A 两个 profile → 点远程A chip →
 *              断言 reload 发生（window 标记消失法）+ melon.activeProfile 写入 + 地址预填
 *   TC-P13-03  记住我（默认勾选）→ 登录成功 → melon.tokens.{profileId} 落盘且含
 *              username/token；密码任何形态不落盘（扫描 localStorage 序列化结果）
 *   TC-P13-04  不勾记住我 → 登录成功 → localStorage 无任何 melon.tokens.* 键
 *   TC-P13-05  -32111 清 token 落登录页：预置 remote profile + 假 token，注入 mock
 *              authorize token 分支返回 -32111 → boot 静默登录失败 → 清 token 落登录页
 *              （地址预填该 profile url），随后密码登录仍可成功（secret 分支不受注入影响）
 *
 * Mock 失败注入手法说明（mock 层无内置失败注入机制）：
 *   src/mock/index.ts 的 mockCall 按 mockHandlers[method] 分发，handler 表是运行期
 *   可变对象。注入采用 page.route 拦截 dev server 对 /src/mock/index.ts 的模块响应、
 *   在模块体末尾追加一段补丁：mockHandlers['client/authorize'] 包一层——token 形态抛
 *   {code:-32111}，secret 形态透传原 handler。该手法走 Vite 正常 transform（import.meta.env
 *   注入完好），同 URL 无模块图污染，且跨 reload 持续生效（TC-05 的 boot 静默登录发生在
 *   页面加载最初 1s 内，addInitScript 动态 import / evaluate 后注入均赶不上或会污染模块图
 *   ——原生 import 不带 Vite import 分析标记，import.meta.env 为 undefined 会炸掉整条主链）。
 *
 * 运行环境：Mock 模式（默认），无需后端。
 * 启动：cd melon-ui/melon-web && VITE_USE_MOCK=true npm run dev
 * 运行：npx playwright test e2e/phase13-remote.spec.ts --reporter=line
 */

import { test, expect, type Page } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const BASE_URL = process.env.MELON_E2E_BASE_URL || 'http://localhost:5173'
const SPEC_USER = getSpecAccount('phase13-remote.spec.ts')

// ── localStorage 键（与 src/api/profiles.ts 常量保持一致）──
const PROFILES_KEY = 'melon.profiles'
const ACTIVE_KEY = 'melon.activeProfile'
const tokenKey = (profileId: string) => `melon.tokens.${profileId}`
const TOKEN_KEY_PREFIX = 'melon.tokens.'

// ── 预置 profile（固定 id，token 键名可预测）──
const LOCAL_ID = 'e2e-p13-local-0001'
const REMOTE_A_ID = 'e2e-p13-remote-a-001'
const REMOTE_B_ID = 'e2e-p13-remote-b-001'
const REMOTE_A_URL = 'ws://e2e-remote-a.test:9001'
const REMOTE_B_URL = 'ws://e2e-remote-b.test:9001'

interface E2EProfile {
  id: string
  name: string
  type: 'local' | 'remote'
  url?: string
}

// ── 选择器（LoginView 阶段 13 表单：地址输入在用户名之前，不可用裸 input[type=text]）──
const SEL = {
  form: '.login-form',
  mockHint: '.mock-hint',
  addr: 'input[placeholder="留空连接本机 / 同源实例"]',
  user: 'input[placeholder="请输入用户名"]',
  pass: 'input[type="password"]',
  remember: '.remember-row input[type="checkbox"]',
  loginBtn: '.login-btn',
}

/** 等待登录页就绪（splash MIN_SPLASH_MS 后渲染）并确认 Mock 模式生效 */
async function waitForLogin(page: Page) {
  await page.waitForSelector(SEL.form, { timeout: 15000 })
  await expect(page.locator(SEL.mockHint)).toBeVisible({ timeout: 5000 })
}

/** 密码登录（mock 链路：prepare 固定 salt → 前端 PBKDF2 派生 → authorize {secret}） */
async function loginByPassword(page: Page, opts: { addr?: string; remember?: boolean } = {}) {
  await waitForLogin(page)
  const addr = page.locator(SEL.addr)
  await expect(addr).toBeVisible()
  if (opts.addr !== undefined) {
    await addr.fill(opts.addr)
  }
  if (opts.remember === false) {
    const cb = page.locator(SEL.remember)
    await expect(cb).toBeChecked()
    await cb.uncheck()
    await expect(cb).not.toBeChecked()
  }
  await page.fill(SEL.user, SPEC_USER)
  await page.fill(SEL.pass, TEST_PASSWORD)
  await page.click(SEL.loginBtn)
  await page.waitForSelector('.app', { timeout: 15000 })
}

/** 读取 localStorage 中的 profile 列表 */
async function readProfiles(page: Page): Promise<E2EProfile[]> {
  const raw = await page.evaluate((key) => localStorage.getItem(key), PROFILES_KEY)
  return raw ? (JSON.parse(raw) as E2EProfile[]) : []
}

/** 读取 localStorage 中的落盘 token（无/损坏返回 null） */
async function readStoredToken(page: Page, profileId: string): Promise<{ username: string; token: string } | null> {
  const raw = await page.evaluate((key) => localStorage.getItem(key), tokenKey(profileId))
  return raw ? JSON.parse(raw) : null
}

/**
 * 预置 localStorage（profiles / activeProfile / 可选 token），导航前生效。
 * 一次性闸门：addInitScript 每次导航都会重跑（含 chip 切换触发的 reload），若不加
 * 闸门会在 reload 后把被测代码刚写入的 melon.activeProfile 覆盖回预置值——用
 * sessionStorage 标记保证仅首个文档写入（sessionStorage 跨 reload 保留、跨 context 隔离）。
 */
async function seedStorage(
  page: Page,
  init: { profiles: E2EProfile[]; activeId: string; tokenFor?: { profileId: string; username: string; token: string } },
) {
  await page.addInitScript((args: any) => {
    if (sessionStorage.getItem('__e2eP13Seeded')) return
    sessionStorage.setItem('__e2eP13Seeded', '1')
    localStorage.setItem('melon.profiles', JSON.stringify(args.profiles))
    localStorage.setItem('melon.activeProfile', args.activeId)
    if (args.tokenFor) {
      localStorage.setItem(
        `melon.tokens.${args.tokenFor.profileId}`,
        JSON.stringify({ username: args.tokenFor.username, token: args.tokenFor.token }),
      )
    }
  }, init as any)
}

/**
 * mock authorize 失败注入（TC-05 专用）：拦截 dev server 对 /src/mock/index.ts 的
 * 模块响应，模块体末尾追加补丁——token 形态抛 {code:-32111}，secret 形态透传原
 * handler。见文件头「Mock 失败注入手法说明」。
 */
async function injectAuthorizeTokenFailure(page: Page) {
  const PATCH = `
;// [e2e phase13-remote] 注入：authorize token 分支返回 -32111（仅本 spec 生效）
;(() => {
  if (typeof mockHandlers === 'undefined' || !mockHandlers['client/authorize']) return
  const orig = mockHandlers['client/authorize']
  mockHandlers['client/authorize'] = (params) => {
    if (params && typeof params.token === 'string' && params.token) {
      const err = new Error('e2e: token expired')
      err.code = -32111
      throw err
    }
    return orig(params)
  }
})()
`
  await page.route('**/src/mock/index.ts*', async (route) => {
    const resp = await route.fetch()
    const body = await resp.text()
    await route.fulfill({ response: resp, body: body + PATCH })
  })
}

// ════════════════════════════════════════════════════════════════════════════
// Phase 13：登录页地址输入 / profile chips / 记住我 / -32111 清 token
// ════════════════════════════════════════════════════════════════════════════

test.describe('Phase 13 远程访问（mock）', () => {
  test.beforeEach(async () => {
    await ensureAccounts()
  })

  // ── TC-P13-01: 登录页地址输入 → mock 链路登录成功 + remote profile 归位 ──
  test('TC-P13-01 登录页填服务器地址 → 登录成功进 IDE 且新地址归位为 active remote profile', async ({ page }) => {
    await page.goto(BASE_URL)
    await waitForLogin(page)

    // 首次使用自动播种：仅「本地」一个 chip
    const chips = page.locator('.profile-chips .profile-chip')
    await expect(chips).toHaveCount(1, { timeout: 5000 })
    await expect(chips.first()).toHaveText(/本地/)
    await expect(chips.first()).toHaveClass(/active/)

    // 填地址 + 用户名密码 → mock 链路登录（prepare 固定 salt → 前端派生 → authorize）
    await loginByPassword(page, { addr: REMOTE_A_URL })

    // 进 IDE 后断言归位：新地址 → 新建 remote profile + setActive（不 reload，只影响下次 boot）
    const profiles = await readProfiles(page)
    expect(profiles.length).toBe(2)
    const remote = profiles.find((p) => p.type === 'remote')
    expect(remote?.url).toBe(REMOTE_A_URL)
    expect(remote?.name).toBe('e2e-remote-a.test:9001') // nameFromUrl: ws://host:port → host:port
    const activeId = await page.evaluate((key) => localStorage.getItem(key), ACTIVE_KEY)
    expect(activeId).toBe(remote?.id)
  })

  // ── TC-P13-02: profile chips 切换 → reload 发生 + activeProfile 写入 ──
  test('TC-P13-02 点选另一个 profile chip → 页面 reload 且 activeProfile 写入 localStorage', async ({ page }) => {
    await seedStorage(page, {
      profiles: [
        { id: LOCAL_ID, name: '本地', type: 'local' },
        { id: REMOTE_A_ID, name: '远程A', type: 'remote', url: REMOTE_A_URL },
      ],
      activeId: LOCAL_ID,
    })
    await page.goto(BASE_URL)
    await waitForLogin(page)

    // 两个 chip，当前高亮「本地」
    const chips = page.locator('.profile-chips .profile-chip')
    await expect(chips).toHaveCount(2, { timeout: 5000 })
    const localChip = chips.filter({ hasText: '本地' })
    const remoteChip = chips.filter({ hasText: '远程A' })
    await expect(localChip).toHaveClass(/active/)
    await expect(remoteChip).not.toHaveClass(/active/)

    // reload 发生断言：window 标记消失法（reload 后新文档不含旧文档运行期属性）
    await page.evaluate(() => { (window as any).__e2eP13ReloadMarker = 'alive' })
    await remoteChip.click()
    await page.waitForFunction(
      () => (window as any).__e2eP13ReloadMarker === undefined,
      undefined,
      { timeout: 15000 },
    )

    // activeProfile 已写入；reload 后 boot 走 remote 分支（mock 连接成功、无 token）→ 落登录页且地址预填
    const activeId = await page.evaluate((key) => localStorage.getItem(key), ACTIVE_KEY)
    expect(activeId).toBe(REMOTE_A_ID)
    await waitForLogin(page)
    await expect(page.locator(SEL.addr)).toHaveValue(REMOTE_A_URL)
    await expect(chips.filter({ hasText: '远程A' })).toHaveClass(/active/)
  })

  // ── TC-P13-03: 记住我（默认勾选）→ token 落盘 ──
  test('TC-P13-03 勾选记住我登录 → melon.tokens.{profileId} 落盘（含 username/token，密码不落盘）', async ({ page }) => {
    await page.goto(BASE_URL)
    await loginByPassword(page) // 默认记住我勾选、地址留空（local 语义）

    // 地址留空 → token 归属播种的 local profile
    const profiles = await readProfiles(page)
    const local = profiles.find((p) => p.type === 'local')
    expect(local?.id).toBeTruthy()

    const stored = await readStoredToken(page, local!.id)
    expect(stored).not.toBeNull()
    expect(stored!.username).toBe(SPEC_USER)
    expect(stored!.token).toMatch(/^mock-token-/) // mock authorize 签发的假 token

    // 硬约束（未公开的设计文档 §6）：密码与其派生值永不落盘——扫描全部 melon.* 键序列化结果
    const serialized = await page.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith('melon.'))
        .map((k) => `${k}=${localStorage.getItem(k)}`)
        .join('\n'),
    )
    expect(serialized).not.toContain(TEST_PASSWORD)
  })

  // ── TC-P13-04: 不勾记住我 → token 键不存在 ──
  test('TC-P13-04 不勾记住我登录 → localStorage 无任何 melon.tokens.* 键', async ({ page }) => {
    await page.goto(BASE_URL)
    await loginByPassword(page, { remember: false })

    const tokenKeys = await page.evaluate(
      (prefix) => Object.keys(localStorage).filter((k) => k.startsWith(prefix)),
      TOKEN_KEY_PREFIX,
    )
    expect(tokenKeys).toEqual([])
  })

  // ── TC-P13-05: -32111 清 token 落登录页 ──
  test('TC-P13-05 预置 remote 假 token → authorize 返回 -32111 → 清 token 落登录页（地址预填），密码登录可恢复', async ({ page }) => {
    // 注入 mock authorize 失败：token 形态 → -32111；secret 形态透传原 handler
    // （route 拦截模块响应追加补丁，须在首次导航前注册；见文件头手法说明）
    await injectAuthorizeTokenFailure(page)
    await seedStorage(page, {
      profiles: [
        { id: LOCAL_ID, name: '本地', type: 'local' },
        { id: REMOTE_B_ID, name: '远程B', type: 'remote', url: REMOTE_B_URL },
      ],
      activeId: REMOTE_B_ID,
      tokenFor: { profileId: REMOTE_B_ID, username: SPEC_USER, token: 'e2e-expired-token' },
    })

    // boot remote 分支：有 token → loginWithToken → -32111 → 清 token → 落登录页（不进 IDE）
    await page.goto(BASE_URL)
    await waitForLogin(page)
    await expect(page.locator('.app')).toHaveCount(0)

    // token 已被清除；地址预填该 profile url（用户直接重输密码即可）
    expect(await readStoredToken(page, REMOTE_B_ID)).toBeNull()
    await expect(page.locator(SEL.addr)).toHaveValue(REMOTE_B_URL)

    // 恢复路径：secret 分支不受注入影响 → 密码登录成功，token 重新落盘且非旧失效值
    await page.fill(SEL.user, SPEC_USER)
    await page.fill(SEL.pass, TEST_PASSWORD)
    await page.click(SEL.loginBtn)
    await page.waitForSelector('.app', { timeout: 15000 })
    const restored = await readStoredToken(page, REMOTE_B_ID)
    expect(restored).not.toBeNull()
    expect(restored!.token).toMatch(/^mock-token-/)
    expect(restored!.token).not.toBe('e2e-expired-token')
  })
})
