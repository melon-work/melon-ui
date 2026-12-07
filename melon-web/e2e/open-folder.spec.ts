import { test, expect } from '@playwright/test'
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const SPEC_USER = getSpecAccount('open-folder.spec.ts')
test.describe('OpenFolderDialog with real backend', () => {
  test.beforeEach(async ({ page }) => {
    await ensureAccounts()
    // 捕获控制台日志
    page.on('console', (msg) => {
      console.log(`[Browser ${msg.type()}] ${msg.text()}`)
    })

    // 访问页面并登录
    await page.goto('http://localhost:5173/')

    // 等待登录页面加载
    await page.waitForSelector('.login-form', { timeout: 10000 })

    // 填写用户名密码（阶段 13 登录表单：地址输入在用户名之前，不可再用 inputs[0]/inputs[1] 索引）
    await page.fill('input[placeholder="请输入用户名"]', SPEC_USER)
    await page.fill('input[type="password"]', TEST_PASSWORD)

    // 点击登录
    await page.click('.login-btn')

    // 等待登录成功（页面切换到主界面）
    await page.waitForSelector('.center-column', { timeout: 15000 })
  })

  test('breadcrumb shows platform-specific root', async ({ page }) => {
    // 点击项目面板中的"打开项目"按钮打开对话框
    await page.click('button:has-text("打开项目")')

    // 等待对话框出现
    await page.waitForSelector('.open-folder-dialog', { timeout: 10000 })

    // 检查面包屑
    const segments = await page.locator('.breadcrumb-segment').allTextContents()
    console.log('Breadcrumb segments:', segments)

    expect(segments.length).toBeGreaterThan(0)
    const firstSegment = segments[0]

    // Windows 绝对路径下显示 💻，Linux 绝对路径下显示 /，相对路径显示 🏠
    expect(['💻', '/', '🏠']).toContain(firstSegment)
  })

  test('Windows shows drive list at root', async ({ page }) => {
    // 打开对话框
    await page.click('button:has-text("打开项目")')
    await page.waitForSelector('.open-folder-dialog', { timeout: 10000 })

    const segments = await page.locator('.breadcrumb-segment').allTextContents()
    console.log('Initial breadcrumb:', segments)

    // 如果不是 Windows 绝对路径则跳过
    if (segments[0] !== '💻') {
      test.skip()
      return
    }

    // 点击根面包屑进入磁盘列表
    await page.click('.breadcrumb-segment:first-child')
    await page.waitForTimeout(800)

    const fileNames = await page.locator('.file-name').allTextContents()
    console.log('File names at root:', fileNames)

    // 应该包含至少一个盘符如 C:
    const hasDrive = fileNames.some((name: string) => /^[A-Z]:$/.test(name))
    expect(hasDrive).toBe(true)
  })

  test('navigates into drive and shows path breadcrumb', async ({ page }) => {
    // 打开对话框
    await page.click('button:has-text("打开项目")')
    await page.waitForSelector('.open-folder-dialog', { timeout: 10000 })

    const segments = await page.locator('.breadcrumb-segment').allTextContents()
    console.log('Initial breadcrumb:', segments)

    // 只在 Windows 绝对路径下测试
    if (segments[0] !== '💻') {
      test.skip()
      return
    }

    // 点击根进入磁盘列表
    await page.click('.breadcrumb-segment:first-child')
    await page.waitForTimeout(800)

    // 双击第一个磁盘（如 C:）
    const firstFileItem = page.locator('.file-item').first()
    await firstFileItem.dblclick()
    await page.waitForTimeout(800)

    // 面包屑应该变为 💻 > C:
    const newSegments = await page.locator('.breadcrumb-segment').allTextContents()
    console.log('After drive navigate:', newSegments)

    expect(newSegments[0]).toBe('💻')
    expect(newSegments[1]).toMatch(/^[A-Z]:$/)

    // 上级目录按钮应该是禁用的（已在盘符根）
    const upBtn = page.locator('.tool-btn[title="上级目录"]')
    await expect(upBtn).toBeDisabled()
  })
})
