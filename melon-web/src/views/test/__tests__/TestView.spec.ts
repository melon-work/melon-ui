// TestView 单测（阶段9 未公开的设计文档 §7）
// 覆盖：
// 1. 空态：未检测到 runner（Cargo.toml / vitest / .melon/test.json）
// 2. 运行中：indeterminate 进度条 + 汇总 chips 实时累计；vitest 无用例粒度树区空态提示
// 3. 结果态：套件树分组（组头计数 n✓ n✗）、用例行状态图标（●/✖/○）+ 名称 + 耗时
// 4. 失败详情：点击 failed 用例 → 测试名/状态/耗时 + message 经 TraceLinkText 渲染，
//    stat 命中后 panic 位置升级为可点击跳转链接（trace-jump 端到端）
// 5. 重跑失败：cargo-test → 失败用例名；vitest → 失败文件去重；raw → 不支持（警告）
// 6. 原始输出：rawLines 平铺 + stderr 红染
// 7. 面板动作四件套经 panel-action 路由（run/rerun-failed/stop/clear）
// 8. 折叠默认策略：runFinished 后全绿套件折叠、含失败套件保持展开

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'

const mocks = vi.hoisted(() => ({
  state: undefined as any,
  detect: vi.fn(),
  runTests: vi.fn(),
  cancelTests: vi.fn(),
  clearTests: vi.fn(),
  refreshRunning: vi.fn(),
  stat: vi.fn(),
  pushNotification: vi.fn(),
  getInfo: vi.fn(),
}))

vi.mock('@/composables/useTests', () => ({
  useTests: () => ({
    state: mocks.state,
    detect: mocks.detect,
    runTests: mocks.runTests,
    cancelTests: mocks.cancelTests,
    clearTests: mocks.clearTests,
    refreshRunning: mocks.refreshRunning,
    onWorkspaceOpened: vi.fn(),
    subscribe: () => () => {},
  }),
  testCaseKey: (suite: string, name: string) => `${suite}::${name}`,
}))

// TraceLinkText → trace-parser → fsApi.stat：单测只关心 stat 行为（trace-parser.spec 同款）
vi.mock('@/api/fs', () => ({
  fsApi: { stat: mocks.stat },
}))

vi.mock('@/composables/useNotifications', () => ({
  pushNotification: mocks.pushNotification,
}))

vi.mock('@/api/workspace', () => ({
  workspaceApi: { getInfo: mocks.getInfo },
}))

import TestView from '../TestView.vue'
import { clearTraceLinkCache } from '@/components/test/TraceLinkText.vue'
import { emitPanelAction } from '@/composables/useEventBus'

const ROOT = '/mock/project'

function makeRunState(overrides: Record<string, any> = {}) {
  return reactive({
    runId: 'run-1',
    rootPath: ROOT,
    runner: 'cargo-test',
    status: 'failed',
    totals: { passed: 1, failed: 1, ignored: 1, skipped: 0 },
    exitCode: 101,
    durationMs: 4231,
    error: null,
    cases: new Map(),
    rawLines: [] as Array<{ id: number; text: string; stream: string }>,
    detected: { runner: 'cargo-test', source: 'auto' },
    ...overrides,
  })
}

function caseState(overrides: Record<string, any> = {}) {
  return {
    suite: 'unittests src/lib.rs',
    name: 'tests::it_works',
    status: 'passed',
    durationMs: 3,
    message: null,
    location: null,
    ...overrides,
  }
}

/** 挂载前设置当前工作区唯一运行状态 */
function setRun(runState: any): void {
  mocks.state.runs.set(ROOT, runState)
}

beforeEach(() => {
  vi.clearAllMocks()
  clearTraceLinkCache()
  mocks.state = reactive({
    runs: new Map(),
    currentRootPath: ROOT,
    error: '',
  })
  // stat 命中（mock fs 已知文件语义）：存在且非目录
  mocks.stat.mockResolvedValue({ isDirectory: false })
  mocks.getInfo.mockResolvedValue({ rootPath: ROOT, name: 'mock', isOpen: true })
  mocks.runTests.mockResolvedValue(undefined)
  mocks.cancelTests.mockResolvedValue(undefined)
})

/** 已挂载 wrapper 登记（断言失败的测试不会执行到尾部 unmount → afterEach 兜底卸载，
 *  防 panel-action 事件处理器泄漏到后续测试造成级联误报） */
const mountedWrappers: Array<{ unmount: () => void }> = []

function mountView() {
  const w = mount(TestView)
  mountedWrappers.push(w)
  return w
}

afterEach(() => {
  while (mountedWrappers.length) {
    const w = mountedWrappers.pop()!
    try {
      w.unmount()
    } catch {
      // 已卸载（测试内已显式 unmount）
    }
  }
})

describe('TestView - 空态', () => {
  it('未检测到 runner → 空态提示（含三种配置来源）', () => {
    setRun(makeRunState({ detected: { runner: null, source: 'auto' }, runId: '' }))
    const wrapper = mountView()
    const empty = wrapper.find('.test-empty')
    expect(empty.exists()).toBe(true)
    expect(empty.text()).toContain('未检测到测试运行器')
    expect(empty.text()).toContain('Cargo.toml / vitest / .melon/test.json')
    // 主布局不渲染（无 runner 无处运行）
    expect(wrapper.find('.test-main').exists()).toBe(false)
    wrapper.unmount()
  })

  it('未打开工作区 → 提示', () => {
    mocks.state.currentRootPath = ''
    const wrapper = mountView()
    expect(wrapper.find('.test-empty').text()).toContain('未打开工作区')
    wrapper.unmount()
  })

  it('detect 失败 → 检测失败文案', () => {
    mocks.state.error = 'WebSocket not connected'
    const wrapper = mountView()
    expect(wrapper.find('.test-empty').text()).toContain('测试运行器检测失败')
    expect(wrapper.find('.test-empty').text()).toContain('WebSocket not connected')
    wrapper.unmount()
  })
})

describe('TestView - 运行中', () => {
  it('进度条 + 汇总 chips + 运行中标记', () => {
    const s = makeRunState({
      status: 'running',
      runId: 'run-9',
      exitCode: null,
      durationMs: null,
      totals: { passed: 12, failed: 2, ignored: 1, skipped: 0 },
    })
    s.cases.set('unittests src/lib.rs::tests::a', caseState({ name: 'tests::a' }))
    setRun(s)
    const wrapper = mountView()
    expect(wrapper.find('.test-progress').exists()).toBe(true)
    const toolbar = wrapper.find('.test-toolbar')
    expect(toolbar.text()).toContain('✓ 12')
    expect(toolbar.text()).toContain('✗ 2')
    expect(toolbar.text()).toContain('○ 1')
    expect(toolbar.text()).toContain('运行中')
    wrapper.unmount()
  })

  it('vitest 无用例粒度：树区空态提示（可看原始输出）', () => {
    setRun(makeRunState({ status: 'running', runner: 'vitest', runId: 'run-v', cases: new Map() }))
    const wrapper = mountView()
    expect(wrapper.find('.test-progress').exists()).toBe(true)
    expect(wrapper.find('.tree-empty').text()).toContain('运行中')
    expect(wrapper.find('.tree-empty').text()).toContain('原始输出')
    wrapper.unmount()
  })
})

describe('TestView - 结果态', () => {
  it('套件树：分组 + 组头计数 + 状态图标（● passed / ✖ failed / ○ ignored）+ 耗时', () => {
    const s = makeRunState()
    s.cases.set('unittests src/lib.rs::tests::it_works', caseState({}))
    s.cases.set(
      'unittests src/lib.rs::tests::buggy',
      caseState({ name: 'tests::buggy', status: 'failed', durationMs: 4 }),
    )
    s.cases.set(
      'tests/it.rs::tests::extra',
      caseState({ suite: 'tests/it.rs', name: 'tests::extra', status: 'ignored', durationMs: 5 }),
    )
    setRun(s)
    const wrapper = mountView()

    // 组头：suite 名 + 计数
    const headers = wrapper.findAll('.suite-header')
    expect(headers).toHaveLength(2)
    expect(headers[0].text()).toContain('unittests src/lib.rs')
    expect(headers[0].text()).toContain('1✓')
    expect(headers[0].text()).toContain('1✗')
    expect(headers[1].text()).toContain('tests/it.rs')

    // 用例行：图标 + 名称 + 耗时
    const rows = wrapper.findAll('.case-row')
    expect(rows).toHaveLength(3)
    expect(rows[0].find('.case-icon').text()).toBe('●')
    expect(rows[1].find('.case-icon').text()).toBe('✖')
    expect(rows[2].find('.case-icon').text()).toBe('○')
    expect(rows[0].text()).toContain('tests::it_works')
    expect(rows[1].text()).toContain('4ms')

    // 终态摘要（耗时 + 退出码）
    const toolbar = wrapper.find('.test-toolbar')
    expect(toolbar.text()).toContain('失败')
    expect(toolbar.text()).toContain('4231ms')
    expect(toolbar.text()).toContain('退出码 101')
    wrapper.unmount()
  })

  it('失败详情：点击 failed → 测试名/状态/耗时 + panic 位置渲染为可点击跳转链接', async () => {
    const s = makeRunState()
    s.cases.set(
      'unittests src/lib.rs::tests::buggy',
      caseState({
        name: 'tests::buggy',
        status: 'failed',
        durationMs: 4,
        message:
          'thread panicked at src/lib.rs:5:9:\nassertion `left == right` failed\n  left: 2\n right: 3',
        location: { path: 'src/lib.rs', line: 5, column: 9 },
      }),
    )
    setRun(s)
    const wrapper = mountView()
    await wrapper.find('.case-row').trigger('click')
    await nextTick()

    const detail = wrapper.find('.detail-pane')
    expect(detail.text()).toContain('tests::buggy')
    expect(detail.text()).toContain('失败')
    expect(detail.text()).toContain('（4ms）')
    expect(detail.text()).toContain('unittests src/lib.rs')
    expect(detail.find('.detail-location').text()).toContain('src/lib.rs:5')

    // TraceLinkText 段渲染：stat 命中（候选根 /mock/project）→ panic 位置升级为链接
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
    const link = wrapper.find('.detail-message .trace-link')
    expect(link.exists()).toBe(true)
    expect(link.text()).toContain('src/lib.rs:5:9')
    // 跳转目标：相对路径依序 join 候选根
    expect(mocks.stat).toHaveBeenCalledWith('/mock/project/src/lib.rs')
    wrapper.unmount()
  })

  it('折叠默认策略：runFinished 后全绿套件折叠、含失败套件保持展开', async () => {
    const s = makeRunState({ status: 'running', runId: 'run-7', totals: { passed: 1, failed: 1, ignored: 0, skipped: 0 } })
    s.cases.set('green::g1', caseState({ suite: 'green', name: 'g1', status: 'passed' }))
    s.cases.set('red::r1', caseState({ suite: 'red', name: 'r1', status: 'failed' }))
    setRun(s)
    const wrapper = mountView()

    // 运行中：套件展开显示流式（v-show 未隐藏）
    let groups = wrapper.findAll('.suite-group')
    expect(groups[0].find('.suite-cases').attributes('style') ?? '').not.toContain('display: none')
    expect(groups[1].find('.suite-cases').attributes('style') ?? '').not.toContain('display: none')

    // runFinished：全绿折叠、含失败保持展开
    s.status = 'failed'
    await nextTick()
    await nextTick()
    groups = wrapper.findAll('.suite-group')
    expect(groups[0].find('.suite-cases').attributes('style') ?? '').toContain('display: none') // green 折叠
    expect(groups[1].find('.suite-cases').attributes('style') ?? '').not.toContain('display: none') // red 保持展开
    wrapper.unmount()
  })
})

describe('TestView - 原始输出', () => {
  it('rawLines 平铺 + stderr 红染', () => {
    const s = makeRunState()
    s.rawLines.push({ id: 1, text: 'running 2 tests', stream: 'stdout' })
    s.rawLines.push({ id: 2, text: 'error: could not compile', stream: 'stderr' })
    setRun(s)
    const wrapper = mountView()
    const lines = wrapper.findAll('.raw-line')
    expect(lines).toHaveLength(2)
    expect(lines[0].classes()).toContain('raw-stdout')
    expect(lines[1].classes()).toContain('raw-stderr')
    expect(lines[1].text()).toContain('error: could not compile')
    wrapper.unmount()
  })

  it('原始输出可折叠（点击头部收起）', async () => {
    const s = makeRunState()
    s.rawLines.push({ id: 1, text: 'hello', stream: 'stdout' })
    setRun(s)
    const wrapper = mountView()
    expect(wrapper.find('.raw-content').attributes('style') ?? '').not.toContain('display: none')
    await wrapper.find('.raw-header').trigger('click')
    await nextTick()
    expect(wrapper.find('.raw-content').attributes('style') ?? '').toContain('display: none')
    wrapper.unmount()
  })
})

describe('TestView - 面板动作（headerActions 经 panel-action 路由）', () => {
  it('run → runTests(rootPath)', async () => {
    setRun(makeRunState({ runId: '' }))
    const wrapper = mountView()
    emitPanelAction({ panel: 'bottomLeft', viewId: 'test', actionId: 'run' })
    await nextTick()
    expect(mocks.runTests).toHaveBeenCalledTimes(1)
    expect(mocks.runTests).toHaveBeenCalledWith(ROOT)
    wrapper.unmount()
  })

  it('未检测到 runner 时 run → 警告且不发 RPC', async () => {
    setRun(makeRunState({ detected: { runner: null, source: 'auto' }, runId: '' }))
    const wrapper = mountView()
    emitPanelAction({ panel: 'bottomLeft', viewId: 'test', actionId: 'run' })
    await nextTick()
    expect(mocks.runTests).not.toHaveBeenCalled()
    expect(mocks.pushNotification.mock.calls[0][0]).toBe('warning')
    wrapper.unmount()
  })

  it('rerun-failed（cargo-test）→ runTests(rootPath, [失败用例名])', async () => {
    const s = makeRunState({ status: 'failed', runId: 'run-1' })
    s.cases.set('unittests src/lib.rs::tests::it_works', caseState({}))
    s.cases.set(
      'unittests src/lib.rs::tests::buggy',
      caseState({ name: 'tests::buggy', status: 'failed' }),
    )
    setRun(s)
    const wrapper = mountView()
    emitPanelAction({ panel: 'bottomLeft', viewId: 'test', actionId: 'rerun-failed' })
    await nextTick()
    expect(mocks.runTests).toHaveBeenCalledTimes(1)
    expect(mocks.runTests).toHaveBeenCalledWith(ROOT, ['tests::buggy'])
    wrapper.unmount()
  })

  it('rerun-failed（vitest）→ runTests(rootPath, [失败文件去重])', async () => {
    const s = makeRunState({ status: 'failed', runner: 'vitest' })
    s.cases.set('src/a.spec.ts::a1', caseState({ suite: 'src/a.spec.ts', name: 'a1', status: 'failed' }))
    s.cases.set('src/a.spec.ts::a2', caseState({ suite: 'src/a.spec.ts', name: 'a2', status: 'failed' }))
    s.cases.set('src/b.spec.ts::b1', caseState({ suite: 'src/b.spec.ts', name: 'b1', status: 'failed' }))
    setRun(s)
    const wrapper = mountView()
    emitPanelAction({ panel: 'bottomLeft', viewId: 'test', actionId: 'rerun-failed' })
    await nextTick()
    expect(mocks.runTests).toHaveBeenCalledTimes(1)
    expect(mocks.runTests).toHaveBeenCalledWith(ROOT, ['src/a.spec.ts', 'src/b.spec.ts'])
    wrapper.unmount()
  })

  it('rerun-failed（raw）→ 该运行器不支持（警告，不发 RPC）', async () => {
    const s = makeRunState({ status: 'failed', runner: 'raw', detected: { runner: 'raw', source: 'manifest' } })
    s.cases.set('raw::r1', caseState({ suite: 'raw', name: 'r1', status: 'failed' }))
    setRun(s)
    const wrapper = mountView()
    emitPanelAction({ panel: 'bottomLeft', viewId: 'test', actionId: 'rerun-failed' })
    await nextTick()
    expect(mocks.runTests).not.toHaveBeenCalled()
    expect(mocks.pushNotification.mock.calls[0][0]).toBe('warning')
    expect(mocks.pushNotification.mock.calls[0][1]).toContain('该运行器不支持')
    wrapper.unmount()
  })

  it('stop（运行中）→ cancelTests(runId)', async () => {
    setRun(makeRunState({ status: 'running', runId: 'run-1' }))
    const wrapper = mountView()
    emitPanelAction({ panel: 'bottomLeft', viewId: 'test', actionId: 'stop' })
    await nextTick()
    expect(mocks.cancelTests).toHaveBeenCalledTimes(1)
    expect(mocks.cancelTests).toHaveBeenCalledWith('run-1')
    wrapper.unmount()
  })

  it('stop（非运行中）→ 提示且不调 cancel', async () => {
    setRun(makeRunState({ status: 'completed', runId: 'run-1' }))
    const wrapper = mountView()
    emitPanelAction({ panel: 'bottomLeft', viewId: 'test', actionId: 'stop' })
    await nextTick()
    expect(mocks.cancelTests).not.toHaveBeenCalled()
    expect(mocks.pushNotification.mock.calls[0][0]).toBe('info')
    wrapper.unmount()
  })

  it('clear → clearTests(rootPath)', async () => {
    setRun(makeRunState())
    const wrapper = mountView()
    emitPanelAction({ panel: 'bottomLeft', viewId: 'test', actionId: 'clear' })
    await nextTick()
    expect(mocks.clearTests).toHaveBeenCalledTimes(1)
    expect(mocks.clearTests).toHaveBeenCalledWith(ROOT)
    wrapper.unmount()
  })

  it('panel-action 仅响应 viewId=test', async () => {
    setRun(makeRunState({ runId: '' }))
    const wrapper = mountView()
    emitPanelAction({ panel: 'bottomLeft', viewId: 'output', actionId: 'run' })
    await nextTick()
    expect(mocks.runTests).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
