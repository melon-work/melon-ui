import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { DocumentSymbol } from '@/api/lsp'

// Mock useLspClient：isReady 可切换、documentSymbol 固定返回、getStatus 默认 ready（空结果可信）
const mockIsReady = vi.fn((..._args: unknown[]) => false)
const mockDocumentSymbol = vi.fn((..._args: unknown[]) => Promise.resolve([] as DocumentSymbol[]))
const mockGetStatus = vi.fn(() => 'ready')
const mockGetActiveFilePath = vi.fn(() => null as string | null)
const mockGetActiveFileUri = vi.fn(() => null as string | null)
vi.mock('@/composables/useLspClient', () => ({
  lspClient: {
    isReady: (...args: unknown[]) => mockIsReady(...args),
    documentSymbol: (...args: unknown[]) => mockDocumentSymbol(...args),
    getStatus: () => mockGetStatus(),
    getActiveFilePath: () => mockGetActiveFilePath(),
    getActiveFileUri: () => mockGetActiveFileUri(),
  },
}))
// 事件总线用真实实现（模块级单例 Map，emit/on 天然可用）

import StructureView from '../StructureView.vue'
import { emit } from '@/composables/useEventBus'

const mainSym: DocumentSymbol = {
  name: 'main',
  kind: 12,
  detail: '',
  range: { start: { line: 5, character: 0 }, end: { line: 8, character: 1 } },
  selectionRange: { start: { line: 5, character: 3 }, end: { line: 5, character: 7 } },
  children: [],
}

const URI = 'file:///e:/proj/src/main.rs'

function openActiveFile() {
  emit('active-file-changed', { filePath: 'e:\\proj\\src\\main.rs', uri: URI, groupId: 0 })
}

beforeEach(() => {
  mockIsReady.mockImplementation(() => false)
  mockDocumentSymbol.mockReset()
  mockDocumentSymbol.mockResolvedValue([mainSym])
  mockGetStatus.mockReturnValue('ready')
  mockGetActiveFilePath.mockReturnValue(null)
  mockGetActiveFileUri.mockReturnValue(null)
})

describe('StructureView.vue - LSP 就绪后自动补拉', () => {
  it('先打开 Rust 文件再挂载面板：恢复当前文件并立即拉取符号', async () => {
    mockIsReady.mockImplementation(() => true)
    mockGetActiveFilePath.mockReturnValue('e:\\proj\\src\\main.rs')
    mockGetActiveFileUri.mockReturnValue(URI)

    const wrapper = mount(StructureView)
    try {
      await flushPromises()

      expect(mockDocumentSymbol).toHaveBeenCalledWith(URI)
      expect(wrapper.find('.structure-title').text()).toBe('main.rs')
      expect(wrapper.findAllComponents({ name: 'StructureNode' }).length).toBeGreaterThan(0)
    } finally {
      wrapper.unmount()
    }
  })

  it('首次打开时 LSP 未就绪：不发请求，显示"无符号"', async () => {
    const wrapper = mount(StructureView)
    openActiveFile()
    await flushPromises()

    expect(mockDocumentSymbol).not.toHaveBeenCalled()
    expect(wrapper.find('.structure-empty').text()).toBe('无符号')
    wrapper.unmount()
  })

  it('LSP 状态变为 indexing/ready 后自动补拉并渲染符号（缺陷固化）', async () => {
    const wrapper = mount(StructureView)
    openActiveFile()
    await flushPromises()
    expect(mockDocumentSymbol).not.toHaveBeenCalled()

    // 模拟 ensureLanguageInitialized 完成：rust-analyzer 已可用
    mockIsReady.mockImplementation(() => true)
    emit('lsp-status-update', { label: 'rust-analyzer', active: true, status: 'indexing', languageId: 'rust' })
    await flushPromises()

    expect(mockDocumentSymbol).toHaveBeenCalledWith(URI)
    expect(wrapper.findAllComponents({ name: 'StructureNode' }).length).toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('ready 阶段再次补拉（indexing 期返回空时兜底）', async () => {
    const wrapper = mount(StructureView)
    openActiveFile()
    await flushPromises()

    mockIsReady.mockImplementation(() => true)
    emit('lsp-status-update', { label: 'rust-analyzer', active: true, status: 'indexing', languageId: 'rust' })
    await flushPromises()
    expect(mockDocumentSymbol).toHaveBeenCalledTimes(1)

    emit('lsp-status-update', { label: 'rust-analyzer', active: true, status: 'ready', languageId: 'rust' })
    await flushPromises()
    expect(mockDocumentSymbol).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('非活跃状态（crashed/not_installed）不触发补拉', async () => {
    const wrapper = mount(StructureView)
    openActiveFile()
    await flushPromises()

    mockIsReady.mockImplementation(() => true)
    emit('lsp-status-update', { label: 'rust-analyzer', active: false, status: 'crashed', languageId: 'rust' })
    await flushPromises()

    expect(mockDocumentSymbol).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('indexing 重复广播只补拉一次（后端对 RA 每条 $/progress 都广播一次 indexing）', async () => {
    const wrapper = mount(StructureView)
    openActiveFile()
    await flushPromises()

    mockIsReady.mockImplementation(() => true)
    // 索引期每秒数十条 begin/report/end，逐条触发即 documentSymbol 请求风暴（面板频繁重拉闪烁）
    for (let i = 0; i < 50; i++) {
      emit('lsp-status-update', { label: 'rust-analyzer', active: true, status: 'indexing', languageId: 'rust' })
    }
    await flushPromises()
    expect(mockDocumentSymbol).toHaveBeenCalledTimes(1)

    // 状态真正变化（就绪）才再补拉一次
    emit('lsp-status-update', { label: 'rust-analyzer', active: true, status: 'ready', languageId: 'rust' })
    await flushPromises()
    expect(mockDocumentSymbol).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('按语言去重：另一语言 server 先就绪不占位，本语言随后就绪仍补拉', async () => {
    const wrapper = mount(StructureView)
    openActiveFile()
    await flushPromises()

    mockIsReady.mockImplementation(() => true)
    emit('lsp-status-update', { status: 'ready', languageId: 'typescript' })
    await flushPromises()
    emit('lsp-status-update', { status: 'ready', languageId: 'rust' })
    await flushPromises()

    expect(mockDocumentSymbol).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('首条 indexing 广播先于 LSP 可用：可用后的下一条 indexing 仍补拉（整个索引期不停在"无符号"）', async () => {
    const wrapper = mount(StructureView)
    openActiveFile()
    await flushPromises()

    // 后端先广播 indexing 再回 initialize 响应：此时前端 isReady=false，补拉被清空
    emit('lsp-status-update', { label: 'rust-analyzer', active: true, status: 'indexing', languageId: 'rust' })
    await flushPromises()
    expect(mockDocumentSymbol).not.toHaveBeenCalled()
    expect(wrapper.find('.structure-empty').text()).toBe('无符号')

    // server 变可用后的下一条 indexing：必须放行（去重键含可用性）
    mockIsReady.mockImplementation(() => true)
    emit('lsp-status-update', { label: 'rust-analyzer', active: true, status: 'indexing', languageId: 'rust' })
    await flushPromises()
    expect(mockDocumentSymbol).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll('.symbol-name').map((n) => n.text())).toEqual(['main'])

    // 可用之后的重复广播仍去重
    emit('lsp-status-update', { label: 'rust-analyzer', active: true, status: 'indexing', languageId: 'rust' })
    emit('lsp-status-update', { label: 'rust-analyzer', active: true, status: 'indexing', languageId: 'rust' })
    await flushPromises()
    expect(mockDocumentSymbol).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
})

describe('StructureView.vue - 过期响应丢弃', () => {
  const libSym: DocumentSymbol = {
    ...mainSym,
    name: 'lib_fn',
    range: { start: { line: 1, character: 0 }, end: { line: 4, character: 1 } },
    selectionRange: { start: { line: 1, character: 3 }, end: { line: 1, character: 9 } },
  }
  const LIB_URI = 'file:///e:/proj/src/lib.rs'

  function openLibFile() {
    emit('active-file-changed', { filePath: 'e:\\proj\\src\\lib.rs', uri: LIB_URI, groupId: 0 })
  }

  beforeEach(() => {
    mockIsReady.mockImplementation(() => true)
  })

  it('快速切换文件：先发后至的响应不覆盖当前文件的符号', async () => {
    let resolveStale!: (v: DocumentSymbol[]) => void
    mockDocumentSymbol.mockImplementationOnce(
      () => new Promise<DocumentSymbol[]>((resolve) => { resolveStale = resolve }), // main.rs：慢
    )
    mockDocumentSymbol.mockResolvedValueOnce([libSym]) // lib.rs：快

    const wrapper = mount(StructureView)
    try {
      openActiveFile()
      openLibFile()
      await flushPromises()
      expect(wrapper.findAll('.symbol-name').map((n) => n.text())).toEqual(['lib_fn'])

      resolveStale([mainSym]) // main.rs 的响应迟到
      await flushPromises()

      expect(wrapper.find('.structure-title').text()).toBe('lib.rs')
      expect(wrapper.findAll('.symbol-name').map((n) => n.text())).toEqual(['lib_fn'])
    } finally {
      wrapper.unmount()
    }
  })

  it('切到非 LSP 语言文件后，在途响应不把面板拖回旧符号或卡在加载中', async () => {
    let resolveStale!: (v: DocumentSymbol[]) => void
    mockDocumentSymbol.mockImplementationOnce(
      () => new Promise<DocumentSymbol[]>((resolve) => { resolveStale = resolve }),
    )

    const wrapper = mount(StructureView)
    try {
      openActiveFile()
      emit('active-file-changed', { filePath: 'e:\\proj\\Cargo.toml', uri: 'file:///e:/proj/Cargo.toml', groupId: 0 })
      await flushPromises()
      expect(wrapper.find('.structure-empty').text()).toBe('该语言无符号（无 LSP）')

      resolveStale([mainSym])
      await flushPromises()

      expect(wrapper.find('.structure-empty').text()).toBe('该语言无符号（无 LSP）')
    } finally {
      wrapper.unmount()
    }
  })
})

describe('StructureView.vue - 请求瞬态失败不闪空', () => {
  const LIB_URI = 'file:///e:/proj/src/lib.rs'

  beforeEach(() => {
    mockIsReady.mockImplementation(() => true)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('同文件请求失败（RA 索引中 content modified 等）：保留上次符号，不闪成"无符号"', async () => {
    const wrapper = mount(StructureView)
    try {
      openActiveFile()
      await flushPromises()
      expect(wrapper.findAll('.symbol-name').map((n) => n.text())).toEqual(['main'])

      mockDocumentSymbol.mockRejectedValueOnce(new Error('rust-analyzer 返回错误 -32801: content modified'))
      emit('lsp-status-update', { status: 'ready', languageId: 'rust' })
      await flushPromises()

      expect(wrapper.findAll('.symbol-name').map((n) => n.text())).toEqual(['main'])
    } finally {
      wrapper.unmount()
    }
  })

  it('切到新文件后请求失败：不残留旧文件的符号（重试耗尽后落到"无符号"）', async () => {
    vi.useFakeTimers()
    let wrapper: ReturnType<typeof mount> | undefined
    try {
      wrapper = mount(StructureView)
      openActiveFile()
      await vi.advanceTimersByTimeAsync(0)
      expect(wrapper.findAll('.symbol-name')).toHaveLength(1)

      mockDocumentSymbol.mockRejectedValue(new Error('文档未打开'))
      emit('active-file-changed', { filePath: 'e:\\proj\\src\\lib.rs', uri: LIB_URI, groupId: 0 })
      await vi.advanceTimersByTimeAsync(0)

      // 旧文件的符号即刻撤下；等待重试期间显示"加载中..."而非误导性的"无符号"
      expect(wrapper.find('.structure-title').text()).toBe('lib.rs')
      expect(wrapper.findAll('.symbol-name')).toHaveLength(0)
      expect(wrapper.find('.structure-empty').text()).toBe('加载中...')

      await vi.advanceTimersByTimeAsync(4300)
      expect(wrapper.find('.structure-empty').text()).toBe('无符号')
    } finally {
      // 断言失败也须卸载：事件总线是模块级单例，残留订阅会污染后续用例
      wrapper?.unmount()
      vi.useRealTimers()
    }
  })

  it('请求瞬态失败后有界退避重试：不依赖后续状态广播即可自愈', async () => {
    // 首次拉取撞上 didOpen 竞态（「文档未打开」），且此后同状态广播已被去重、不再触发补拉
    mockDocumentSymbol.mockRejectedValueOnce(new Error('文档未打开'))
    const wrapper = mount(StructureView)
    try {
      openActiveFile()
      await flushPromises()
      expect(mockDocumentSymbol).toHaveBeenCalledTimes(1)
      expect(wrapper.find('.structure-empty').text()).toBe('加载中...')

      await new Promise((r) => setTimeout(r, 400)) // 首次重试间隔 300ms
      await flushPromises()

      expect(mockDocumentSymbol).toHaveBeenCalledTimes(2)
      expect(wrapper.findAll('.symbol-name').map((n) => n.text())).toEqual(['main'])
    } finally {
      wrapper.unmount()
    }
  })

  it('连续失败达到重试上限后停止（确定性错误不无限重试）', async () => {
    vi.useFakeTimers()
    let wrapper: ReturnType<typeof mount> | undefined
    try {
      wrapper = mount(StructureView)
      mockDocumentSymbol.mockRejectedValue(new Error('确定性错误'))
      openActiveFile()
      await vi.advanceTimersByTimeAsync(0)
      expect(mockDocumentSymbol).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(300)
      expect(mockDocumentSymbol).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1000)
      expect(mockDocumentSymbol).toHaveBeenCalledTimes(3)
      await vi.advanceTimersByTimeAsync(3000)
      expect(mockDocumentSymbol).toHaveBeenCalledTimes(4)

      await vi.advanceTimersByTimeAsync(60000)
      expect(mockDocumentSymbol).toHaveBeenCalledTimes(4)
      expect(wrapper.find('.structure-empty').text()).toBe('无符号')
    } finally {
      wrapper?.unmount()
      vi.useRealTimers()
    }
  })
})

describe('StructureView.vue - 索引期空结果（rust-analyzer 阶段切换时回 null）', () => {
  const indexing = () => emit('lsp-status-update', { status: 'indexing', languageId: 'rust' })
  const ready = () => emit('lsp-status-update', { status: 'ready', languageId: 'rust' })

  let wrapper: ReturnType<typeof mount> | undefined
  const names = () => wrapper!.findAll('.symbol-name').map((n) => n.text())
  const emptyText = () => wrapper!.find('.structure-empty').text()

  beforeEach(() => {
    mockIsReady.mockImplementation(() => true)
    mockGetStatus.mockReturnValue('indexing')
    vi.useFakeTimers()
  })

  afterEach(() => {
    // 断言失败也须卸载：事件总线是模块级单例，残留订阅会污染后续用例
    wrapper?.unmount()
    wrapper = undefined
    vi.useRealTimers()
  })

  it('已有符号树时索引期回空：不采纳，保留符号树且不重试', async () => {
    wrapper = mount(StructureView)
    openActiveFile() // 首次返回非空 → 正常采纳
    await vi.advanceTimersByTimeAsync(0)
    expect(names()).toEqual(['main'])

    // 实测现场：索引 92%→23% 阶段切换窗口，documentSymbol 全部回 null
    mockDocumentSymbol.mockResolvedValue([])
    openActiveFile()
    await vi.advanceTimersByTimeAsync(0)
    expect(names()).toEqual(['main'])

    await vi.advanceTimersByTimeAsync(10000)
    expect(mockDocumentSymbol).toHaveBeenCalledTimes(2)
    expect(names()).toEqual(['main'])
  })

  it('server 就绪后的空结果才采纳（文件确实无符号），不重试', async () => {
    mockGetStatus.mockReturnValue('ready')
    mockDocumentSymbol.mockResolvedValue([])
    wrapper = mount(StructureView)
    openActiveFile()
    await vi.advanceTimersByTimeAsync(0)
    expect(emptyText()).toBe('无符号')

    await vi.advanceTimersByTimeAsync(10000)
    expect(mockDocumentSymbol).toHaveBeenCalledTimes(1)
  })

  it('符号树已在，ready 之后回空：采纳为"无符号"', async () => {
    wrapper = mount(StructureView)
    openActiveFile()
    await vi.advanceTimersByTimeAsync(0)
    expect(names()).toEqual(['main'])

    mockGetStatus.mockReturnValue('ready')
    mockDocumentSymbol.mockResolvedValue([])
    ready()
    await vi.advanceTimersByTimeAsync(0)
    expect(emptyText()).toBe('无符号')
  })

  it('尚无符号时：显示"加载中..."，同状态广播按 2s 节流补拉直到拿到符号，之后恢复严格去重', async () => {
    mockDocumentSymbol.mockResolvedValue([])
    wrapper = mount(StructureView)
    for (let i = 0; i < 5; i++) indexing() // 尚无活跃文件：只占位不补拉
    openActiveFile() // 首次拉取回空 → 不采纳
    await vi.advanceTimersByTimeAsync(0)
    expect(mockDocumentSymbol).toHaveBeenCalledTimes(1)
    expect(emptyText()).toBe('加载中...')

    indexing() // 面板仍空：放行
    await vi.advanceTimersByTimeAsync(0)
    expect(mockDocumentSymbol).toHaveBeenCalledTimes(2)
    for (let i = 0; i < 5; i++) indexing() // 2s 内：节流
    await vi.advanceTimersByTimeAsync(0)
    expect(mockDocumentSymbol).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(2100)
    indexing()
    await vi.advanceTimersByTimeAsync(0)
    expect(mockDocumentSymbol).toHaveBeenCalledTimes(3)
    expect(emptyText()).toBe('加载中...')

    mockDocumentSymbol.mockResolvedValue([mainSym])
    await vi.advanceTimersByTimeAsync(2100)
    indexing()
    await vi.advanceTimersByTimeAsync(0)
    expect(mockDocumentSymbol).toHaveBeenCalledTimes(4)
    expect(names()).toEqual(['main'])

    await vi.advanceTimersByTimeAsync(5000)
    for (let i = 0; i < 5; i++) indexing() // 有符号后恢复严格去重
    await vi.advanceTimersByTimeAsync(0)
    expect(mockDocumentSymbol).toHaveBeenCalledTimes(4)
  })
})
