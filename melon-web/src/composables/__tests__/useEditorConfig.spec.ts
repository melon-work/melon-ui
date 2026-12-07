import { describe, it, expect, vi, beforeEach } from 'vitest'

// vi.hoisted 确保 mock 变量在 vi.mock 工厂中可访问（避免 hoisting 问题）
const { configGetMock, configSetMock, configDeleteMock, onNotificationMock } = vi.hoisted(() => ({
  configGetMock: vi.fn(),
  configSetMock: vi.fn(),
  configDeleteMock: vi.fn(),
  onNotificationMock: vi.fn(() => () => {}),
}))

// mock configApi（避免真实 RPC 调用）。
// 阶段7 新架构：saveConfig 经 useSettings.setDomain「set 后 loadDomain 重读」，
// 独立 get/set mock 无法让 loadDomain 读到刚写入的值，故用内存 store 模拟真实后端「set 后 get 读回」。
vi.mock('@/api/config', () => ({
  configApi: {
    get: configGetMock,
    set: configSetMock,
    delete: configDeleteMock,
  },
  workspaceKey: () => 'mock-wskey',
}))

// mock rpcClient（useSettings 分发中心 initConfigChangedDispatch 订阅 config/changed 用；
// 避免拉起真实 client.ts -> mock/index 依赖链。useEditorConfig 自身不再订阅 onNotification）
vi.mock('@/api/client', () => ({
  rpcClient: {
    onNotification: onNotificationMock,
  },
}))

import '../builtin-settings' // 域声明注册（src/config/settings/editor.json；二期迁移）
import { useEditorConfig, DEFAULT_CONFIG, _resetForTest } from '../useEditorConfig'
import { useSettings } from '../useSettings'
import { on } from '@/composables/useEventBus'

// 内存 store：模拟真实后端 config/set 后 config/get 可读回（支撑 setDomain 的重读语义）
let store: Record<string, unknown>
function useMemoryStore() {
  store = {}
  configGetMock.mockImplementation((section: string) =>
    Promise.resolve(section in store ? store[section] : null),
  )
  configSetMock.mockImplementation((section: string, value: unknown) => {
    store[section] = value
    return Promise.resolve(undefined)
  })
}

describe('useEditorConfig', () => {
  beforeEach(() => {
    _resetForTest()
    configGetMock.mockReset()
    configSetMock.mockReset()
    configDeleteMock.mockReset()
    onNotificationMock.mockClear()
    // 三层合并只走 global 层（currentRootPath=null 时不走 workspace/private 分支）
    useSettings().currentRootPath.value = null
  })

  describe('loadConfig', () => {
    it('从 #core-config 加载并经三层合并/apply 写回响应式状态', async () => {
      configGetMock.mockResolvedValue({ fontSize: 18, minimap: { enabled: false } })

      const { editorConfig, loaded, loadConfig } = useEditorConfig()
      await loadConfig()

      expect(configGetMock).toHaveBeenCalledWith('editor', 'shared')
      expect(editorConfig.value.fontSize).toBe(18)
      expect(editorConfig.value.minimap.enabled).toBe(false)
      // 未提供的字段回退默认值
      expect(editorConfig.value.tabSize).toBe(DEFAULT_CONFIG.tabSize)
      expect(editorConfig.value.lineNumbers).toBe('on')
      expect(editorConfig.value.wordWrap).toBe('off')
      expect(loaded.value).toBe(true)
    })

    it('section 不存在（null）时保持默认值', async () => {
      configGetMock.mockResolvedValue(null)

      const { editorConfig, loaded, loadConfig } = useEditorConfig()
      await loadConfig()

      expect(editorConfig.value).toEqual(DEFAULT_CONFIG)
      expect(loaded.value).toBe(true)
    })

    it('RPC 失败时保持默认值且 loaded 仍置位', async () => {
      configGetMock.mockRejectedValue(new Error('RPC failed'))

      const { editorConfig, loaded, loadConfig } = useEditorConfig()
      await loadConfig()

      expect(editorConfig.value).toEqual(DEFAULT_CONFIG)
      expect(loaded.value).toBe(true)
    })
  })

  describe('saveConfig', () => {
    it('合并 patch 并经 setDomain（schema 校验 + 整体覆盖）写回 #core-config', async () => {
      useMemoryStore()
      const { editorConfig, saveConfig } = useEditorConfig()
      await saveConfig({ fontSize: 16, tabSize: 2 })

      expect(editorConfig.value.fontSize).toBe(16)
      expect(editorConfig.value.tabSize).toBe(2)
      expect(configSetMock).toHaveBeenCalledWith(
        'editor',
        expect.objectContaining({ fontSize: 16, tabSize: 2, lineNumbers: 'on' }),
        'shared',
      )
    })

    it('保存成功后经 apply handler emit editor-config-changed', async () => {
      useMemoryStore()
      const received: any[] = []
      const unsub = on('editor-config-changed', (cfg: any) => received.push(cfg))

      const { saveConfig } = useEditorConfig()
      await saveConfig({ fontSize: 20 })

      expect(received.length).toBeGreaterThanOrEqual(1)
      expect(received[received.length - 1]).toMatchObject({ fontSize: 20 })
      unsub()
    })

    it('写回失败时不 emit，但本地状态已更新', async () => {
      configGetMock.mockResolvedValue(null)
      configSetMock.mockRejectedValue(new Error('RPC failed'))
      const received: any[] = []
      const unsub = on('editor-config-changed', (cfg: any) => received.push(cfg))

      const { editorConfig, saveConfig } = useEditorConfig()
      await saveConfig({ fontSize: 22 })

      expect(editorConfig.value.fontSize).toBe(22)
      expect(received).toHaveLength(0)
      unsub()
    })
  })

  describe('applyToEditors', () => {
    it('对所有 editor 应用映射后的 updateOptions', async () => {
      useMemoryStore()
      const updateOptions = vi.fn()
      const editors = [{ updateOptions }, { updateOptions }]

      const { editorConfig, saveConfig, applyToEditors } = useEditorConfig()
      await saveConfig({ fontSize: 15, lineNumbers: 'relative', minimap: { enabled: false } })
      applyToEditors(() => editors as any)

      expect(updateOptions).toHaveBeenCalledTimes(2)
      expect(updateOptions).toHaveBeenCalledWith(
        expect.objectContaining({
          fontSize: 15,
          tabSize: editorConfig.value.tabSize,
          insertSpaces: true,
          lineNumbers: 'relative',
          minimap: { enabled: false },
          wordWrap: 'off',
          renderWhitespace: 'selection',
          // 新 schema default：scrollBeyondLastLine = true（原测试误为 false）
          scrollBeyondLastLine: true,
        }),
      )
    })

    it('单个 editor updateOptions 抛错（已 dispose）不影响其余 editor', () => {
      const bad = { updateOptions: vi.fn(() => { throw new Error('disposed') }) }
      const good = { updateOptions: vi.fn() }

      const { applyToEditors } = useEditorConfig()
      applyToEditors(() => [bad, good] as any)

      expect(bad.updateOptions).toHaveBeenCalledTimes(1)
      expect(good.updateOptions).toHaveBeenCalledTimes(1)
    })
  })

  // 阶段7：useEditorConfig 不再自行订阅 config/changed（改由 useSettings 分发中心统一订阅路由），
  // 改为通过 registerApply 注册 apply handler，由分发中心/ensure/setDomain 的 triggerApply 驱动。
  describe('apply handler（接入 useSettings 分发中心）', () => {
    it('triggerApply 后更新 editorConfig 并 emit editor-config-changed', () => {
      const received: any[] = []
      const unsub = on('editor-config-changed', (cfg: any) => received.push(cfg))

      const { editorConfig } = useEditorConfig()
      // 模拟分发中心对 config/changed(section=editor) 的响应终点
      useSettings().triggerApply('editor', { fontSize: 30 })

      expect(editorConfig.value.fontSize).toBe(30)
      expect(received[received.length - 1]).toMatchObject({ fontSize: 30 })
      unsub()
    })
  })
})
