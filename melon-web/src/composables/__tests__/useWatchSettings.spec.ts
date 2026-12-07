import { describe, it, expect, vi, beforeEach } from 'vitest'

// vi.hoisted 确保 mock 变量在 vi.mock 工厂中可访问（避免 hoisting 问题）
const { configGetMock, configSetMock, rpcCallMock, onNotificationMock } = vi.hoisted(() => ({
  configGetMock: vi.fn(),
  configSetMock: vi.fn(),
  rpcCallMock: vi.fn(),
  onNotificationMock: vi.fn(() => vi.fn()),
}))

// mock configApi（useWatchSettings 直接读写 + useSettings.loadDomain 内部使用）
vi.mock('@/api/config', () => ({
  configApi: {
    get: configGetMock,
    set: configSetMock,
  },
  // useSettings 导入了 workspaceKey（workspace scope 域拼 section 用），补桩防 ESM 缺名
  workspaceKey: () => 'deadbeef',
}))

// mock rpcClient（apply handler 调 workspace/refreshWatchers）
vi.mock('@/api/client', () => ({
  rpcClient: {
    call: rpcCallMock,
    onNotification: onNotificationMock,
  },
}))

import '../builtin-settings' // 域声明注册（src/config/settings/watch.json；二期迁移）
import { useWatchSettings } from '../useWatchSettings'
import { settingsRegistry } from '../settings-registry'
import { useSettings } from '../useSettings'

const { watchSettings, loadWatchSettings, saveWatchSettings } = useWatchSettings()

describe('useWatchSettings', () => {
  beforeEach(() => {
    configGetMock.mockReset()
    configSetMock.mockReset()
    rpcCallMock.mockReset()
    rpcCallMock.mockResolvedValue({})
  })

  describe('域注册（import 即注册）', () => {
    it('注册 core.watch 域：label/category/scope 正确', () => {
      const reg = settingsRegistry.getById('core.watch')
      expect(reg).toBeDefined()
      expect(reg!.label).toBe('文件监听')
      expect(reg!.category).toBe('files')
      expect(reg!.scope).toBe('global')
    })

    it('schema 四字段：add/remove 差量数组 + useGitignore 开关 + builtin 内置集', () => {
      const reg = settingsRegistry.getById('core.watch')!
      expect(Object.keys(reg.schema).sort()).toEqual(['add', 'builtin', 'remove', 'useGitignore'])
      expect(reg.schema.add.type).toBe('array')
      expect(reg.schema.add.default).toEqual([])
      expect(reg.schema.remove.type).toBe('array')
      expect(reg.schema.remove.default).toEqual([])
      expect(reg.schema.useGitignore.type).toBe('boolean')
      expect(reg.schema.useGitignore.default).toBe(false)
      expect(reg.schema.builtin.type).toBe('array')
      expect(reg.schema.builtin.default).toEqual(['.git/', '.melon/', 'node_modules/'])
    })

    it('add 字段 description 说明 gitignore 语法', () => {
      const reg = settingsRegistry.getById('core.watch')!
      expect(reg.schema.add.description).toContain('gitignore')
      expect(reg.schema.remove.description).toContain('取消排除')
    })
  })

  describe('apply 生效链路（L3 变更保存后自动 refreshWatchers）', () => {
    it('triggerApply(core.watch) 调 workspace/refreshWatchers（rootPath 省略 = 当前工作区）', () => {
      useSettings().triggerApply('core.watch', { add: [], remove: [] })
      expect(rpcCallMock).toHaveBeenCalledWith(
        '#core-workspace',
        'workspace/refreshWatchers',
        {},
      )
    })

    it('setDomain 保存 core.watch 后触发 apply → refreshWatchers（设置面板链路）', async () => {
      configGetMock.mockResolvedValue({ add: ['*.log'], remove: ['dist/'] })
      await useSettings().setDomain('core.watch', { add: ['*.log'], remove: ['dist/'] }, 'global')
      // 写入 Shared section core.watch（setDomain 经 validateSection 补全 schema 全字段默认值）
      expect(configSetMock).toHaveBeenCalledWith(
        'core.watch',
        {
          useGitignore: false,
          builtin: ['.git/', '.melon/', 'node_modules/'],
          add: ['*.log'],
          remove: ['dist/'],
        },
        'shared',
      )
      // apply handler 自动触发 watcher 重建
      expect(rpcCallMock).toHaveBeenCalledWith(
        '#core-workspace',
        'workspace/refreshWatchers',
        {},
      )
    })

    it('refreshWatchers 失败（如未打开工作区）不抛错、不打断设置保存', async () => {
      rpcCallMock.mockRejectedValueOnce(new Error('Missing rootPath'))
      expect(() =>
        useSettings().triggerApply('core.watch', { add: [], remove: [] }),
      ).not.toThrow()
      // 微任务冲刷后无未处理拒绝
      await Promise.resolve()
      expect(rpcCallMock).toHaveBeenCalled()
    })
  })

  describe('loadWatchSettings', () => {
    it('section 不存在（null）→ 全默认 {add:[], remove:[]}', async () => {
      configGetMock.mockResolvedValue(null)
      const result = await loadWatchSettings()
      expect(configGetMock).toHaveBeenCalledWith('core.watch', 'shared')
      expect(result).toEqual({ add: [], remove: [] })
      expect(watchSettings.value).toEqual({ add: [], remove: [] })
    })

    it('读取 Shared section core.watch 的差量值（策略字段未配置归一为 null）', async () => {
      configGetMock.mockResolvedValue({ add: ['*.log', 'vendor/'], remove: ['dist/'] })
      const result = await loadWatchSettings()
      expect(result).toEqual({ add: ['*.log', 'vendor/'], remove: ['dist/'], useGitignore: null, builtin: null })
    })

    it('非字符串元素被过滤（防御性归一化）', async () => {
      configGetMock.mockResolvedValue({ add: ['*.log', 42, null], remove: 'not-array' })
      const result = await loadWatchSettings()
      expect(result).toEqual({ add: ['*.log'], remove: [], useGitignore: null, builtin: null })
    })

    it('section 值非对象时回退全默认', async () => {
      configGetMock.mockResolvedValue('garbage')
      const result = await loadWatchSettings()
      expect(result).toEqual({ add: [], remove: [] })
    })
  })

  describe('saveWatchSettings', () => {
    it('整体覆盖写入 Shared section core.watch 并触发 refreshWatchers', async () => {
      await saveWatchSettings({ add: ['*.tmp'], remove: ['build/'] })
      expect(configSetMock).toHaveBeenCalledWith(
        'core.watch',
        { add: ['*.tmp'], remove: ['build/'] },
        'shared',
      )
      expect(rpcCallMock).toHaveBeenCalledWith(
        '#core-workspace',
        'workspace/refreshWatchers',
        {},
      )
      // 本地响应式状态同步（normalize 补全策略字段 null = 未配置语义）
      expect(watchSettings.value).toEqual({ add: ['*.tmp'], remove: ['build/'], useGitignore: null, builtin: null })
    })

    it('保存后 refreshWatchers 失败不抛错（通知仅 warn）', async () => {
      rpcCallMock.mockRejectedValueOnce(new Error('no workspace'))
      await expect(
        saveWatchSettings({ add: [], remove: [] }),
      ).resolves.toBeUndefined()
      expect(configSetMock).toHaveBeenCalled()
    })
  })
})
