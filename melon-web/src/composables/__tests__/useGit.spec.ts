// useGit 单测（模块级单例；用例按序构建状态，覆盖 fix/git-workspace-switch-stale-status）
// 覆盖：
// 1. initialize(A) → applyStatus 应用 A 的分支/更改数
// 2. initialize(B)（切换工作区）→ 先 gitApi.shutdown(A) 再 initialize(B)，状态更新为 B
//    ——修复前：initialized 守卫不分 root 直接 return，状态停留在 A
// 3. 同 root 变体（盘符大小写/反斜杠差异）重复 initialize → 幂等跳过（不重调后端）
// 4. git/statusChanged 通知过滤：切到 B 后，旧 root A 的通知被丢弃、B 的通知被应用
//    ——修复前 currentRoot 停留在 A，新工作区通知反被当作外来通知丢弃
// 5. shutdown() → 状态复位为空（isRepo=false, changesCount=0）
// 6. initialize 失败 → initialized 保持 false，可重试

import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  shutdown: vi.fn(),
  status: vi.fn(),
}))

/** onGitStatusChanged 捕获的处理器（用例内直接调用模拟后端通知） */
let statusHandler: ((params: any) => void) | null = null

vi.mock('@/api/git', () => ({
  gitApi: {
    initialize: mocks.initialize,
    shutdown: mocks.shutdown,
    status: mocks.status,
    stage: vi.fn(),
    unstage: vi.fn(),
    discard: vi.fn(),
    commit: vi.fn(),
    diffFile: vi.fn(),
    branch: vi.fn(),
  },
  onGitStatusChanged: (handler: (params: any) => void) => {
    statusHandler = handler
    return () => {
      statusHandler = null
    }
  },
}))

vi.mock('@/api/error-handler', () => ({
  handleRpcError: vi.fn(),
}))

import { useGit } from '../useGit'

const statusOf = (rootPath: string, branch: string, changesCount: number, modified: string[] = []) => ({
  isRepo: true,
  rootPath,
  branch,
  ahead: 0,
  behind: 0,
  changesCount,
  statusMap: Object.fromEntries(modified.map((p) => [p, 'modified'])),
})

describe('useGit 工作区切换状态刷新', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('initialize(A) → 应用 A 的分支与更改数', async () => {
    mocks.initialize.mockResolvedValue(statusOf('E:\\work\\proj-a', 'main', 3, ['a1.rs']))

    await useGit().initialize('E:\\work\\proj-a')

    expect(mocks.initialize).toHaveBeenCalledWith('E:\\work\\proj-a')
    const git = useGit()
    expect(git.initialized.value).toBe(true)
    expect(git.branch.value).toBe('main')
    expect(git.changesCount.value).toBe(3)
  })

  it('切换到 B：先 shutdown(A) 再 initialize(B)，状态更新为 B（修复点）', async () => {
    mocks.shutdown.mockResolvedValue(undefined)
    mocks.initialize.mockResolvedValue(statusOf('E:\\work\\proj-b', 'dev', 7, ['b1.rs', 'b2.rs']))

    await useGit().initialize('E:\\work\\proj-b')

    // 旧 root 的 per-root watcher 被关闭，新 root 被初始化
    expect(mocks.shutdown).toHaveBeenCalledWith('E:\\work\\proj-a')
    expect(mocks.initialize).toHaveBeenCalledWith('E:\\work\\proj-b')
    const git = useGit()
    expect(git.branch.value).toBe('dev')
    expect(git.changesCount.value).toBe(7)
    expect(git.worktreeChanges.value.map((c) => c.path)).toEqual(['b1.rs', 'b2.rs'])
  })

  it('同 root 变体重复 initialize → 幂等跳过（不重调后端）', async () => {
    const before = mocks.initialize.mock.calls.length

    await useGit().initialize('e:/WORK/proj-b')

    expect(mocks.initialize.mock.calls.length).toBe(before)
    expect(mocks.shutdown).not.toHaveBeenCalled()
    expect(useGit().changesCount.value).toBe(7)
  })

  it('通知过滤：切到 B 后丢弃 A 的通知、应用 B 的通知', () => {
    expect(statusHandler).toBeTruthy()

    // 旧工作区 A 的迟到通知 → 丢弃
    statusHandler!(statusOf('E:\\work\\proj-a', 'main', 99))
    expect(useGit().changesCount.value).toBe(7)

    // 新工作区 B 的通知 → 应用
    statusHandler!(statusOf('E:\\work\\proj-b', 'dev', 9))
    expect(useGit().changesCount.value).toBe(9)
  })

  it('shutdown() → 状态复位', async () => {
    mocks.shutdown.mockResolvedValue(undefined)

    await useGit().shutdown()

    const git = useGit()
    expect(mocks.shutdown).toHaveBeenCalledWith('E:\\work\\proj-b')
    expect(git.initialized.value).toBe(false)
    expect(git.isRepo.value).toBe(false)
    expect(git.changesCount.value).toBe(0)
  })

  it('initialize 失败 → initialized 保持 false 可重试', async () => {
    mocks.initialize.mockRejectedValue(new Error('rpc down'))

    await useGit().initialize('E:\\work\\proj-c')

    expect(useGit().initialized.value).toBe(false)

    // 重试成功
    mocks.initialize.mockResolvedValue(statusOf('E:\\work\\proj-c', 'main', 1))
    await useGit().initialize('E:\\work\\proj-c')
    expect(useGit().initialized.value).toBe(true)
    expect(useGit().changesCount.value).toBe(1)
  })
})
