// MarketPanel 单测（阶段 12B + 12C）
// 覆盖：
// 1. 索引信息行：常显 updatedAt 与 indexUrl、刷新按钮存在
// 2. 插件卡片：名称、latestVersion / installableVersion、描述、已安装来源角标
// 3. 点击安装 → plan + install([{ id }]) + 阶段进度展示（downloading 百分比/字节 → done 清理）
// 4. 不兼容项：安装按钮禁用 + tooltip 原因
// 5. 加载失败：错误横幅 + 重试按钮，重试成功后渲染卡片
// 6. 12C：搜索与分类筛选、全部更新、遮蔽提示清理、套件卡片展开与搜索高亮、
//    计划确认弹窗（依赖带入 / 运行中重启 / 卸载依赖方）、进度取消、详情 Dialog（requires/provides/多版本）

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { MarketBundle, MarketDetail, MarketList, MarketListItem } from '@/api/market'

// vi.hoisted 确保 mock 变量在 vi.mock 工厂中可访问
const {
  listMock,
  infoMock,
  planMock,
  installMock,
  updateMock,
  uninstallMock,
  cancelInstallMock,
  getInstallStatusMock,
} = vi.hoisted(() => ({
  listMock: vi.fn(),
  infoMock: vi.fn(),
  planMock: vi.fn(),
  installMock: vi.fn(),
  updateMock: vi.fn(),
  uninstallMock: vi.fn(),
  cancelInstallMock: vi.fn(),
  getInstallStatusMock: vi.fn(),
}))

const { pushNotificationMock } = vi.hoisted(() => ({
  pushNotificationMock: vi.fn(() => 'notif-test'),
}))

const { listInstalledMock } = vi.hoisted(() => ({
  listInstalledMock: vi.fn(),
}))

// market/onProgress 的模块级订阅 handler 捕获（useMarket 模块加载时订阅一次）
const h = vi.hoisted(() => ({
  marketProgress: null as null | ((p: any) => void),
}))

vi.mock('@/api/market', () => ({
  marketApi: {
    list: listMock,
    info: infoMock,
    plan: planMock,
    install: installMock,
    update: updateMock,
    uninstall: uninstallMock,
    cancelInstall: cancelInstallMock,
    getInstallStatus: getInstallStatusMock,
  },
  onMarketProgress: (cb: (p: any) => void) => {
    h.marketProgress = cb
    return () => {}
  },
  describeMarketError: (err: unknown) => (err instanceof Error ? err.message : String(err)),
}))

vi.mock('@/api/plugin', () => ({
  pluginApi: {
    listInstalled: listInstalledMock,
    info: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    restart: vi.fn(),
    unload: vi.fn(),
    setEnabled: vi.fn(),
    scan: vi.fn(),
  },
}))

vi.mock('@/api/client', () => ({
  rpcClient: { onNotification: vi.fn(() => () => {}) },
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: pushNotificationMock,
}))

import { _resetForTest } from '@/composables/useMarket'
import MarketPanel from '../MarketPanel.vue'

function listItem(overrides: Partial<MarketListItem> = {}): MarketListItem {
  return {
    id: '#plugin-market-demo',
    name: 'Market Demo',
    category: ['demo'],
    description: '市场安装演示插件',
    latestVersion: '1.2.0',
    installableVersion: '1.2.0',
    installed: null,
    updateAvailable: false,
    compatible: true,
    incompatibilityReason: null,
    ...overrides,
  }
}

function fakeList(plugins: MarketListItem[] = [listItem()], overrides: Partial<MarketList> = {}): MarketList {
  return {
    schemaVersion: 1,
    indexName: 'melon-official-mock-index',
    updatedAt: '2026-12-01T08:00:00Z',
    indexUrl: 'http://127.0.0.1:8080/market/index.json',
    shadowed: [],
    plugins,
    bundles: [],
    ...overrides,
  }
}

const mountedWrappers: ReturnType<typeof mount>[] = []

/** 挂载并等 onMounted 的首拉（!hasLoaded() → refresh(true)）完成 */
async function mountPanel(): Promise<ReturnType<typeof mount>> {
  const wrapper = mount(MarketPanel)
  mountedWrappers.push(wrapper)
  await flushPromises()
  return wrapper
}

describe('MarketPanel', () => {
  beforeEach(() => {
    _resetForTest()
    listMock.mockReset()
    infoMock.mockReset()
    planMock.mockReset().mockImplementation(async (targets: { id: string; version?: string }[], mode: string) => ({
      items:
        mode === 'uninstall'
          ? []
          : targets.map((t) => ({
              id: t.id,
              version: t.version ?? '1.2.0',
              action: mode === 'update' ? 'update' : 'install',
              origin: 'target',
              running: false,
            })),
      missing: [],
      dependents: [],
    }))
    installMock.mockReset()
    updateMock.mockReset()
    uninstallMock.mockReset()
    cancelInstallMock.mockReset()
    getInstallStatusMock.mockReset()
    listInstalledMock.mockReset().mockResolvedValue([])
    pushNotificationMock.mockClear()
  })

  afterEach(() => {
    while (mountedWrappers.length > 0) {
      mountedWrappers.pop()!.unmount()
    }
  })

  it('索引信息行常显 updatedAt 与 indexUrl，带刷新按钮', async () => {
    listMock.mockResolvedValue(fakeList())
    const wrapper = await mountPanel()

    expect(wrapper.find('.index-updated').text()).toContain('2026-12-01T08:00:00Z')
    expect(wrapper.find('.index-url').text()).toContain('http://127.0.0.1:8080/market/index.json')
    expect(wrapper.find('[data-test="market-refresh"]').exists()).toBe(true)
    // 首次挂载走 refresh(true)
    expect(listMock).toHaveBeenCalledWith(true)
  })

  it('插件卡片渲染名称/版本/描述/来源角标', async () => {
    listMock.mockResolvedValue(
      fakeList([
        listItem(),
        listItem({
          id: '#plugin-ai-claude',
          name: 'AI Claude',
          description: 'Claude Code AI 助手',
          latestVersion: '0.3.0',
          installableVersion: '0.3.0',
          installed: { version: '0.2.0', source: 'bundled', managed: false },
          updateAvailable: true,
        }),
      ]),
    )
    const wrapper = await mountPanel()

    const cards = wrapper.findAll('.market-card')
    expect(cards).toHaveLength(2)

    // 未装可装卡片：名称 + 版本 + 描述 + 安装按钮
    expect(cards[0].find('.card-name').text()).toBe('Market Demo')
    expect(cards[0].find('.card-versions').text()).toContain('v1.2.0')
    expect(cards[0].text()).toContain('市场安装演示插件')
    const installBtn = cards[0].find('[data-test="market-install"]')
    expect(installBtn.exists()).toBe(true)
    expect(installBtn.attributes('disabled')).toBeUndefined()

    // 已装（bundled 基线）卡片：来源角标 + 已安装徽标 + 有可用更新，无安装按钮
    expect(cards[1].find('.source-badge').text()).toContain('随主程序分发')
    expect(cards[1].find('.source-badge').text()).toContain('v0.2.0')
    expect(cards[1].text()).toContain('有可用更新')
    expect(cards[1].find('.installed-badge').text()).toBe('已安装')
    expect(cards[1].find('[data-test="market-install"]').exists()).toBe(false)
  })

  it('点击安装调用 install([{ id }]) 并显示阶段进度；done 后进度清理并刷新列表', async () => {
    listMock.mockResolvedValue(fakeList())
    installMock.mockResolvedValue({ installId: 'inst-1' })
    const wrapper = await mountPanel()
    listMock.mockClear()

    // 点击安装
    await wrapper.find('[data-test="market-install"]').trigger('click')
    await flushPromises()

    expect(installMock).toHaveBeenCalledTimes(1)
    expect(installMock.mock.calls[0][0]).toEqual([{ id: '#plugin-market-demo' }])

    // 初始进度（composable 预置 downloading）：阶段文案出现
    expect(wrapper.find('.install-progress').exists()).toBe(true)
    expect(wrapper.find('.progress-phase').text()).toBe('下载中')

    // 推 downloading 进度：百分比 + 字节
    h.marketProgress!({
      installId: 'inst-1',
      id: '#plugin-market-demo',
      phase: 'downloading',
      downloaded: 1_048_576,
      total: 2_097_152,
    })
    await flushPromises()
    expect(wrapper.find('.progress-phase').text()).toBe('下载中')
    expect(wrapper.find('.progress-text').text()).toContain('50%')
    expect(wrapper.find('.progress-text').text()).toContain('1.0 MB / 2.0 MB')

    // 推 done：进度清理、刷新 market/list(false) 与 usePlugins、成功 toast
    listMock.mockClear()
    h.marketProgress!({ installId: 'inst-1', id: '#plugin-market-demo', phase: 'done', version: '1.2.0' })
    await flushPromises()

    expect(wrapper.find('.install-progress').exists()).toBe(false)
    expect(listMock).toHaveBeenCalledWith(false)
    expect(listInstalledMock).toHaveBeenCalledTimes(1)
    expect(pushNotificationMock).toHaveBeenCalledWith(
      'success',
      expect.stringContaining('1.2.0'),
      expect.anything(),
    )
  })

  it('非 downloading 阶段显示阶段文案（verifying）', async () => {
    listMock.mockResolvedValue(fakeList())
    installMock.mockResolvedValue({ installId: 'inst-2' })
    const wrapper = await mountPanel()


    await wrapper.find('[data-test="market-install"]').trigger('click')
    await flushPromises()

    h.marketProgress!({ installId: 'inst-2', id: '#plugin-market-demo', phase: 'verifying' })
    await flushPromises()

    expect(wrapper.find('.progress-phase').text()).toBe('校验中')
    // 非 downloading 不显示字节进度条
    expect(wrapper.find('.progress-text').exists()).toBe(false)
  })

  it('不兼容项：安装按钮禁用 + tooltip 为原因 + 卡片原因提示', async () => {
    const reason = 'requires >=999.0.0, host 0.1.0'
    listMock.mockResolvedValue(
      fakeList([
        listItem({
          id: '#plugin-market-incompat',
          name: 'Incompatible Demo',
          latestVersion: '9.9.9',
          installableVersion: null,
          compatible: false,
          incompatibilityReason: reason,
        }),
      ]),
    )
    const wrapper = await mountPanel()

    const card = wrapper.find('.market-card')
    expect(card.find('.card-incompat').text()).toContain(reason)
    const btn = card.find('[data-test="market-install"]')
    expect(btn.exists()).toBe(true)
    expect(btn.attributes('disabled')).toBeDefined()
    expect(btn.attributes('title')).toBe(reason)

    // 禁用按钮点击不触发安装
    await btn.trigger('click')
    await flushPromises()
    expect(installMock).not.toHaveBeenCalled()
  })

  it('加载失败显示错误横幅与重试按钮；重试成功后渲染卡片', async () => {
    listMock.mockRejectedValue(new Error('fetch failed'))
    const wrapper = await mountPanel()

    const banner = wrapper.find('.market-error')
    expect(banner.exists()).toBe(true)
    expect(banner.text()).toContain('fetch failed')
    expect(wrapper.find('[data-test="market-retry"]').exists()).toBe(true)
    expect(wrapper.find('.market-card').exists()).toBe(false)

    // 重试成功 → 卡片渲染
    listMock.mockResolvedValue(fakeList())
    listMock.mockClear()
    await wrapper.find('[data-test="market-retry"]').trigger('click')
    await flushPromises()

    expect(listMock).toHaveBeenCalledWith(true)
    expect(wrapper.findAll('.market-card')).toHaveLength(1)
    expect(wrapper.find('.market-error').exists()).toBe(false)
  })

  // ── 阶段 12C 完整 UI ──

  it('搜索框与分类 chips 过滤列表；命中套件成员自动展开并高亮', async () => {
    const m1 = listItem({ id: '#water-mcp', name: 'Water MCP', category: ['water'], description: 'MCP 桥接' })
    const m2 = listItem({ id: '#water-tools', name: 'Water Tools', category: ['water'], description: '工具集合' })
    const standalone = listItem({ id: '#plugin-ai-claude', name: 'AI Claude', category: ['ai'], description: 'AI 助手' })
    const bundle: MarketBundle = {
      id: 'water-suite',
      name: 'Water 套件',
      category: ['water'],
      description: '一键安装 Water',
      members: [m1, m2],
      memberCount: 2,
      installedCount: 1,
      updateAvailable: false,
    }
    listMock.mockResolvedValue(fakeList([m1, m2, standalone], { bundles: [bundle] }))
    const wrapper = await mountPanel()

    // 顶层 = 套件 + 独立插件（成员不在 .market-card 重复出现）
    expect(wrapper.findAll('[data-test="market-bundle-card"]')).toHaveLength(1)
    expect(wrapper.findAll('.market-card')).toHaveLength(1)
    expect(wrapper.find('[data-test="bundle-summary"]').text()).toContain('1 / 2')
    // 初始未展开
    expect(wrapper.find('[data-test="bundle-members"]').exists()).toBe(false)

    // 搜索命中套件成员 #water-tools → 自动展开并高亮该成员
    await wrapper.find('[data-test="market-search"]').setValue('Tools')
    expect(wrapper.find('[data-test="bundle-members"]').exists()).toBe(true)
    const rows = wrapper.findAll('[data-test="bundle-member-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[0].classes()).not.toContain('member-highlight')
    expect(rows[1].classes()).toContain('member-highlight')
    expect(wrapper.findAll('.market-card')).toHaveLength(0)

    // 清空搜索后按分类 chip 过滤
    await wrapper.find('[data-test="market-search"]').setValue('')
    const aiChip = wrapper.findAll('[data-test="market-category-chip"]').find((b) => b.text() === 'ai')!
    await aiChip.trigger('click')
    expect(wrapper.findAll('[data-test="market-bundle-card"]')).toHaveLength(0)
    expect(wrapper.findAll('.market-card')).toHaveLength(1)
  })

  it('全部更新按钮：存在可更新插件时显示，经计划确认后一次调用 update', async () => {
    listMock.mockResolvedValue(
      fakeList([
        listItem({
          id: '#plugin-a',
          name: 'Plugin A',
          latestVersion: '2.0.0',
          installableVersion: '2.0.0',
          installed: { version: '1.0.0', source: 'market', managed: true },
          updateAvailable: true,
        }),
        listItem({
          id: '#plugin-b',
          name: 'Plugin B',
          latestVersion: '1.5.0',
          installableVersion: '1.5.0',
          installed: { version: '1.0.0', source: 'bundled', managed: false },
          updateAvailable: true,
        }),
      ]),
    )
    planMock.mockResolvedValue({
      items: [
        { id: '#plugin-a', version: '2.0.0', action: 'update', origin: 'target', running: true },
        { id: '#plugin-b', version: '1.5.0', action: 'update', origin: 'target', running: false },
      ],
      missing: [],
      dependents: [],
    })
    updateMock.mockResolvedValue({ installId: 'upd-all-1' })

    const wrapper = await mountPanel()
    const updateAllBtn = wrapper.find('[data-test="market-update-all"]')
    expect(updateAllBtn.exists()).toBe(true)
    await updateAllBtn.trigger('click')
    await flushPromises()

    expect(planMock).toHaveBeenCalledWith([{ id: '#plugin-a' }, { id: '#plugin-b' }], 'update')
    expect(updateMock).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('运行中将重启')

    // 点击确认按钮 → 一次调用 update
    const confirmBtn = document.body.querySelector('.dialog-btn.primary') as HTMLButtonElement
    confirmBtn.click()
    await flushPromises()

    expect(updateMock).toHaveBeenCalledTimes(1)
    expect(updateMock).toHaveBeenCalledWith([{ id: '#plugin-a' }, { id: '#plugin-b' }])
  })

  it('遮蔽提示条：shadowed 非空时显示并可清理 stale 副本（uninstall(id, false)）', async () => {
    listMock.mockResolvedValue(
      fakeList([listItem()], {
        shadowed: [{ id: '#plugin-ai-claude', userVersion: '0.2.0', effectiveVersion: '0.5.0' }],
      }),
    )
    uninstallMock.mockResolvedValue(undefined)
    const wrapper = await mountPanel()

    const banner = wrapper.find('[data-test="market-shadowed-banner"]')
    expect(banner.exists()).toBe(true)
    expect(banner.text()).toContain('#plugin-ai-claude')
    expect(banner.text()).toContain('v0.2.0')
    expect(banner.text()).toContain('v0.5.0')

    await wrapper.find('[data-test="market-cleanup-shadowed"]').trigger('click')
    await flushPromises()

    expect(uninstallMock).toHaveBeenCalledWith([{ id: '#plugin-ai-claude' }], false)
  })

  it('计划确认弹窗：依赖带入时弹窗确认，取消不发送；确认后发送 install', async () => {
    listMock.mockResolvedValue(fakeList())
    planMock.mockResolvedValue({
      items: [
        { id: '#plugin-market-demo', version: '1.2.0', action: 'install', origin: 'target', running: false },
        { id: '#plugin-dep', version: '0.5.0', action: 'install', origin: 'dependency', running: false },
      ],
      missing: [],
      dependents: [],
    })
    installMock.mockResolvedValue({ installId: 'inst-dep' })
    const wrapper = await mountPanel()

    // 第一次点击 → 弹窗，点击取消不发送
    await wrapper.find('[data-test="market-install"]').trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('依赖带入')
    expect(installMock).not.toHaveBeenCalled()

    const cancelBtns = Array.from(document.body.querySelectorAll('.dialog-btn')) as HTMLButtonElement[]
    cancelBtns.find((b) => b.textContent?.trim() === '取消')!.click()
    await flushPromises()
    expect(installMock).not.toHaveBeenCalled()

    // 第二次点击 → 确认后发送
    await wrapper.find('[data-test="market-install"]').trigger('click')
    await flushPromises()
    ;(document.body.querySelector('.dialog-btn.primary') as HTMLButtonElement).click()
    await flushPromises()
    expect(installMock).toHaveBeenCalledWith([{ id: '#plugin-market-demo' }])
  })

  it('套件卸载全部：存在外部依赖方时展示 dependents，选择一并卸载后可确认', async () => {
    const m1 = listItem({
      id: '#water-tools',
      name: 'Water Tools',
      installed: { version: '0.1.0', source: 'market', managed: true },
    })
    const bundle: MarketBundle = {
      id: 'water-suite',
      name: 'Water 套件',
      category: ['water'],
      description: '套件',
      members: [m1],
      memberCount: 1,
      installedCount: 1,
      updateAvailable: false,
    }
    listMock.mockResolvedValue(fakeList([m1], { bundles: [bundle] }))
    planMock
      .mockResolvedValueOnce({
        items: [],
        missing: [],
        dependents: [{ id: '#water-extra', dependsOn: ['#water-tools'] }],
      })
      .mockResolvedValueOnce({
        items: [],
        missing: [],
        dependents: [],
      })
    uninstallMock.mockResolvedValue(undefined)

    const wrapper = await mountPanel()
    await wrapper.find('[data-test="bundle-uninstall-all"]').trigger('click')
    await flushPromises()

    expect(document.body.textContent).toContain('#water-extra')
    const confirmBtn = document.body.querySelector('.dialog-btn.primary') as HTMLButtonElement
    expect(confirmBtn.disabled).toBe(true)

    // 点「一并卸载这些依赖方」重新计划
    ;(document.body.querySelector('[data-test="plan-include-dependents"]') as HTMLButtonElement).click()
    await flushPromises()
    expect(planMock).toHaveBeenLastCalledWith(
      [{ id: '#water-tools' }, { id: '#water-extra' }],
      'uninstall',
    )
    expect(confirmBtn.disabled).toBe(false)

    // 勾选清配置并确认
    const checkbox = document.body.querySelector('[data-test="plan-purge-config"]') as HTMLInputElement
    checkbox.click()
    await flushPromises()
    confirmBtn.click()
    await flushPromises()

    expect(uninstallMock).toHaveBeenCalledWith(
      [{ id: '#water-tools' }, { id: '#water-extra' }],
      true,
    )
  })

  it('downloading 阶段展示取消按钮并调用 cancelInstall；非 downloading 隐藏取消按钮', async () => {
    listMock.mockResolvedValue(fakeList())
    installMock.mockResolvedValue({ installId: 'inst-cancel' })
    cancelInstallMock.mockResolvedValue(undefined)

    const wrapper = await mountPanel()
    await wrapper.find('[data-test="market-install"]').trigger('click')
    await flushPromises()

    const cancelBtn = wrapper.find('[data-test="market-cancel"]')
    expect(cancelBtn.exists()).toBe(true)
    await cancelBtn.trigger('click')
    await flushPromises()
    expect(cancelInstallMock).toHaveBeenCalledWith('inst-cancel')

    // 切到 verifying 后不再显示取消按钮
    h.marketProgress!({ installId: 'inst-cancel', id: '#plugin-market-demo', phase: 'verifying' })
    await flushPromises()
    expect(wrapper.find('[data-test="market-cancel"]').exists()).toBe(false)
  })

  it('详情 Dialog：展示 requires/provides/多版本列表并支持切换/回滚安装指定版本', async () => {
    listMock.mockResolvedValue(
      fakeList([
        listItem({
          id: '#plugin-ai-claude',
          name: 'AI Claude',
          latestVersion: '0.3.0',
          installableVersion: '0.3.0',
          installed: { version: '0.3.0', source: 'market', managed: true },
        }),
      ]),
    )
    const detail: MarketDetail = {
      id: '#plugin-ai-claude',
      name: 'AI Claude',
      category: ['ai'],
      description: 'AI 助手详情',
      latestVersion: '0.3.0',
      installableVersion: '0.3.0',
      installed: { version: '0.3.0', source: 'market', managed: true },
      updateAvailable: false,
      compatible: true,
      incompatibilityReason: null,
      versions: [
        {
          version: '0.3.0',
          engines: '>=0.1.0',
          requires: [{ target: '#core-config', methods: ['config/get'], description: '读配置' }],
          provides: {
            requests: [{ method: 'ai/newSession', description: '新建会话' }],
            notifications: [],
          },
          artifacts: [{ platform: 'win-x64', format: 'zip', size: 2_097_152, sha256: 'abcdef1234567890' }],
          compatible: true,
          incompatibilityReason: null,
        },
        {
          version: '0.2.0',
          engines: '>=0.1.0',
          changelog: '旧版本',
          artifacts: [{ platform: 'win-x64', format: 'zip', size: 1_048_576, sha256: '1234567890abcdef' }],
          compatible: true,
          incompatibilityReason: null,
        },
      ],
    }
    infoMock.mockResolvedValue(detail)
    planMock.mockResolvedValue({
      items: [{ id: '#plugin-ai-claude', version: '0.2.0', action: 'update', origin: 'target', running: true }],
      missing: [],
      dependents: [],
    })
    installMock.mockResolvedValue({ installId: 'inst-rollback' })

    const wrapper = await mountPanel()
    await wrapper.find('[data-test="market-detail"]').trigger('click')
    await flushPromises()

    expect(infoMock).toHaveBeenCalledWith('#plugin-ai-claude')
    expect(document.body.textContent).toContain('#core-config')
    expect(document.body.textContent).toContain('ai/newSession')
    expect(document.body.textContent).toContain('v0.3.0')
    expect(document.body.textContent).toContain('v0.2.0')

    // 点击旧版本「安装此版本」 → 触发 plan([{ id, version: '0.2.0' }], 'install')
    const installVerBtn = document.body.querySelector('[data-test="market-install-version"]') as HTMLButtonElement
    installVerBtn.click()
    await flushPromises()

    expect(planMock).toHaveBeenCalledWith([{ id: '#plugin-ai-claude', version: '0.2.0' }], 'install')
    // 确认计划弹窗后调用 install([{ id, version: '0.2.0' }])
    ;(document.body.querySelector('.dialog-btn.primary') as HTMLButtonElement).click()
    await flushPromises()
    expect(installMock).toHaveBeenCalledWith([{ id: '#plugin-ai-claude', version: '0.2.0' }])
  })
})
