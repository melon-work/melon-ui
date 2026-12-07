import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ProjectPanel from '../ProjectPanel.vue'

// Mock fsApi + uploadFile（分块上传封装，架构 08 批次 6）
const { uploadFileMock } = vi.hoisted(() => ({ uploadFileMock: vi.fn() }))
vi.mock('@/api/fs', () => ({
  fsApi: {
    readDir: vi.fn(),
    writeFile: vi.fn(),
    mkdir: vi.fn(),
    rm: vi.fn(),
    rename: vi.fn(),
    copy: vi.fn(),
    stat: vi.fn(),
  },
  uploadFile: uploadFileMock,
}))

// 通用确认弹窗（浏览器原生 confirm 已被替代）：直接控制 resolve 值
const { confirmDialogMock } = vi.hoisted(() => ({ confirmDialogMock: vi.fn() }))
vi.mock('@/composables/useConfirmDialog', () => ({
  confirmDialog: confirmDialogMock,
  promptDialog: vi.fn(),
}))

vi.mock('@/api/client', () => ({
  rpcClient: {
    onNotification: vi.fn(() => vi.fn()),
    call: vi.fn(),
  },
}))

vi.mock('@/composables/useModelManager', () => ({
  modelManager: { handleExternalChange: vi.fn() },
}))

vi.mock('@/composables/useEventBus', () => ({
  emitViewAction: vi.fn(),
  onPanelAction: vi.fn(() => vi.fn()),
}))

vi.mock('@/composables/usePanelState', () => ({
  savePanelState: vi.fn(),
  getPanelState: vi.fn(() => null),
}))

vi.mock('@/composables/useIntentRouting', () => ({
  resolveViewId: vi.fn(() => 'editor'),
}))

import { fsApi } from '@/api/fs'
const uploadFile = uploadFileMock

describe('ProjectPanel 上传文件', () => {
  const mockEntries = [
    { name: 'src', isDirectory: true, size: 0 },
    { name: 'Cargo.toml', isDirectory: false, size: 100 },
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fsApi.readDir).mockResolvedValue(mockEntries)
    vi.mocked(fsApi.stat).mockRejectedValue(new Error('not found'))
    vi.mocked(uploadFile).mockResolvedValue({ size: 10 })
  })

  function mountPanel() {
    return mount(ProjectPanel, {
      props: { params: { rootPath: '/project' } },
      attachTo: document.body,
    })
  }

  it('上传文本文件时以 Base64 写入正确路径并覆盖', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    const file = new File(['hello melon'], 'notes.txt', { type: 'text/plain' })
    ;(file as any).arrayBuffer = async () => new TextEncoder().encode('hello melon').buffer

    await (wrapper.vm as any).uploadFiles([file], '/project/src')

    expect(uploadFile).toHaveBeenCalledWith(
      '/project/src/notes.txt',
      expect.any(File),
      { overwrite: true },
    )
  })

  it('目标已存在时未确认则不写入', async () => {
    vi.mocked(fsApi.stat).mockResolvedValue({ isDirectory: false } as any)
    confirmDialogMock.mockResolvedValue(false)

    const wrapper = mountPanel()
    await flushPromises()

    const file = new File(['x'], 'a.txt')
    await (wrapper.vm as any).uploadFiles([file], '/project')

    expect(confirmDialogMock).toHaveBeenCalled()
    expect(uploadFile).not.toHaveBeenCalled()
  })

  it('目标已存在时确认覆盖则写入', async () => {
    vi.mocked(fsApi.stat).mockResolvedValue({ isDirectory: false } as any)
    confirmDialogMock.mockResolvedValue(true)

    const wrapper = mountPanel()
    await flushPromises()

    const file = new File(['x'], 'a.txt')
    ;(file as any).arrayBuffer = async () => new Uint8Array([120]).buffer
    await (wrapper.vm as any).uploadFiles([file], '/project')

    expect(uploadFile).toHaveBeenCalledWith('/project/a.txt', expect.any(File), { overwrite: true })
  })

  it('超过 11MB 的文件正常走分块上传（批次 6：前端无帧级截断，服务端 100MiB 兜底）', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    const big = new File(['x'], 'big.bin')
    Object.defineProperty(big, 'size', { value: 12 * 1024 * 1024 })
    ;(big as any).arrayBuffer = async () => new Uint8Array([120]).buffer

    await (wrapper.vm as any).uploadFiles([big], '/project')

    expect(uploadFile).toHaveBeenCalledWith('/project/big.bin', expect.any(File), { overwrite: true })
  })

  it('右键菜单含「上传文件…」项（phase15：静态声明于 context-menus.json）', async () => {
    mountPanel()
    await flushPromises()

    // 文件夹菜单（when resourceIsFolder）与空白菜单均声明 uploadFiles
    const menus = (await import('@/config/context-menus.json')).default as Record<
      string,
      { command: string; when?: string }[]
    >
    const itemMenu = menus['view/project-panel/item/context'] ?? []
    const blankMenu = menus['view/project-panel/context'] ?? []
    const uploadInItem = itemMenu.find((m) => m.command === 'uploadFiles')
    expect(uploadInItem).toBeTruthy()
    expect(uploadInItem!.when).toBe('resourceIsFolder') // 仅文件夹节点显示
    expect(blankMenu.some((m) => m.command === 'uploadFiles')).toBe(true)
  })
})
