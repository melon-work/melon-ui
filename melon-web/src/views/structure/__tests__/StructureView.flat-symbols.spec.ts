// StructureView × 真实 rust-analyzer 扁平符号响应（集成）。
// 不 mock useLspClient，只桩 RPC：锁定「server 返回扁平 SymbolInformation（无 selectionRange）时
// 点符号抛 reading 'start' → 错误边界重挂载/渲染异常且不跳转」的回归——
// 扁平样例取自真实 rust-analyzer 1.95 响应（客户端未声明 hierarchicalDocumentSymbolSupport 时）。
// 事件总单例场景下 Vue 会把未捕获的组件错误重新抛出，点一下即红。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const callMock = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', () => ({
  rpcClient: { call: callMock, onNotification: vi.fn() },
}))

import StructureView from '../StructureView.vue'
import { lspClient } from '@/composables/useLspClient'
import { emit, onCmdAction } from '@/composables/useEventBus'

const URI = 'file:///e:/proj/src/main.rs'
const FILE_PATH = 'e:\\proj\\src\\main.rs'

// 真实 rust-analyzer 扁平响应原样（learn1/src/main.rs）
const raFlat = [
  {
    name: 'main',
    kind: 12,
    tags: [],
    deprecated: false,
    location: {
      uri: URI,
      range: { start: { line: 7, character: 0 }, end: { line: 26, character: 1 } },
    },
  },
  {
    name: 'open_serial',
    kind: 12,
    tags: [],
    deprecated: false,
    location: {
      uri: URI,
      range: { start: { line: 28, character: 0 }, end: { line: 69, character: 1 } },
    },
  },
]

beforeEach(() => {
  callMock.mockReset()
  callMock.mockImplementation(async (_t: string, method: string) =>
    method === 'lsp/documentSymbol' ? raFlat : {},
  )
  vi.spyOn(lspClient, 'isReady').mockReturnValue(true)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('StructureView.vue - 扁平符号响应', () => {
  it('渲染符号树；点击符号发出 open-file 跳转到符号起始行，不抛错', async () => {
    const commands: Array<{ cmd: string; params?: Record<string, any> }> = []
    const off = onCmdAction((p) => commands.push(p))
    const wrapper = mount(StructureView)
    try {
      emit('active-file-changed', { filePath: FILE_PATH, uri: URI, groupId: 0 })
      await flushPromises()

      expect(callMock).toHaveBeenCalledWith('#core-lsp', 'lsp/documentSymbol', { uri: URI })
      expect(wrapper.findAll('.symbol-name').map((n) => n.text())).toEqual(['main', 'open_serial'])

      // 扁平项无 selectionRange：跳转退回符号范围起点（LSP 0 基 → Monaco 1 基）
      await wrapper.findAll('.symbol-node')[1].trigger('click')

      expect(commands).toEqual([
        { cmd: 'open-file', params: { filePath: FILE_PATH, lineNumber: 29, column: 1 } },
      ])
      // 点击后面板子树仍在（未被错误边界重挂载/占位）
      expect(wrapper.findAll('.symbol-name').map((n) => n.text())).toEqual(['main', 'open_serial'])
    } finally {
      wrapper.unmount()
      off()
    }
  })
})
