// #core-config Mock 处理器（阶段10 Task 9：从 mock/index.ts 抽取为独立模块）
//
// 与后端 #core-config 行为对齐：
// - config/get：未知 section 返回 null；从 mockConfigStore 读已知 section
// - config/set：整体覆盖语义；shared scope 广播 config/changed {section, scope}；private 静默
// - config/delete：删除 section；shared 广播；private 静默；不存在返回 -32001（对齐后端）
// - config/list：返回 mockConfigStore 中按 scope 过滤的 section 列表（裸 string[]）
//
// mockConfigStore 用 Map<string, {value, scope}>，shared/private 分离存储，
// 广播时按 scope 过滤（private 不广播）。

import * as lspMock from './lsp'
import { DEFAULT_LANGUAGES, type LanguageEntry } from '@/config/default-languages'

type MockConfigEntry = { value: any; scope: 'shared' | 'private' }
const mockConfigStore = new Map<string, MockConfigEntry>()

/** 开发环境暴露调试钩子（e2e 断言用，生产构建被 tree-shake） */
if (import.meta.env.DEV) {
  ;(window as any).__mockConfigStore = mockConfigStore
}

/** 校验 languages/{lang} 配置形状（与 useLanguageRegistry.parseEntry 同语义的轻量版） */
function parseMockLanguageEntry(languageId: string, raw: any): LanguageEntry | null {
  if (!raw || typeof raw !== 'object') return null
  if (!Array.isArray(raw.extensions) || raw.extensions.length === 0) return null
  const entry: LanguageEntry = { languageId, extensions: raw.extensions }
  if (Array.isArray(raw.aliases)) entry.aliases = raw.aliases
  if (raw.lsp && typeof raw.lsp === 'object' && typeof raw.lsp.serverName === 'string') {
    entry.lsp = raw.lsp
  }
  return entry
}

/** shared scope 变更后广播 config/changed（延迟 import 避免与 client.ts 循环依赖） */
function dispatchConfigChanged(section: string, scope: 'shared' | 'private'): void {
  if (scope !== 'shared') return // private 静默（对齐后端）
  import('./../api/client')
    .then(({ rpcClient }) => {
      rpcClient.dispatchNotification('config/changed', { section, scope })
    })
    .catch((e) => console.error('[Mock] config/changed 通知发送失败:', e))
}

export function configGetMock(params: any) {
  const section = params?.section
  if (typeof section !== 'string') return null
  const entry = mockConfigStore.get(section)
  // 后端语义：未知 section 返回 null
  return entry ? entry.value : null
}

/**
 * configSetMock —— 阶段7 改造（未公开的设计文档 §8）
 *
 * 去掉原 `if (params?.section === 'editor')` 特判，所有 shared section 一视同仁广播。
 * 广播 params = {section, scope}（对齐后端 lib.rs:267-273，非旧的 {section, value}）。
 * private scope 静默（对齐后端 lib.rs:377-380 `if scope == "shared"` 守卫）。
 */
export function configSetMock(params: any) {
  const section = params?.section
  const value = params?.value ?? null
  const scope: 'shared' | 'private' = params?.scope === 'private' ? 'private' : 'shared'
  if (typeof section !== 'string') return {}
  mockConfigStore.set(section, { value, scope })
  // language-registry：languages/{lang} 写入联动 Mock 语言表（与真实前端
  // 经 config/changed 前缀路由刷新注册表语义对齐；形状非法忽略）
  if (scope === 'shared' && section.startsWith('languages/')) {
    const lang = section.slice('languages/'.length)
    const entry = parseMockLanguageEntry(lang, value)
    if (entry) lspMock.registerMockLanguage(lang, entry)
  }
  // 阶段7：所有 shared scope 的 set 都广播（对齐 #core-config 后端行为）
  dispatchConfigChanged(section, scope)
  return {}
}

/**
 * configDeleteMock —— 阶段7 新建（未公开的设计文档 §8：当前 mock 无 delete handler）
 *
 * 行为对齐后端 lib.rs:459-462：
 * - shared scope 删除后广播 config/changed {section, scope}
 * - private scope 静默删除
 * - section 不存在返回 -32001 ERR_NOT_FOUND（使 resetDomain 的 get 预判逻辑在 Mock 下可测）
 */
export function configDeleteMock(params: any) {
  const section = params?.section
  const scope: 'shared' | 'private' = params?.scope === 'private' ? 'private' : 'shared'
  if (typeof section !== 'string') return {}
  if (!mockConfigStore.has(section)) {
    // 对齐后端：section 不存在返回 -32001 ERR_NOT_FOUND
    const err: any = new Error(`Section not found: ${section}`)
    err.code = -32001
    throw err
  }
  mockConfigStore.delete(section)
  // language-registry：languages/{lang} 删除联动（回落内置默认）
  if (scope === 'shared' && section.startsWith('languages/')) {
    const lang = section.slice('languages/'.length)
    const builtinDefault = lang in DEFAULT_LANGUAGES
    lspMock.registerMockLanguage(lang, builtinDefault ? DEFAULT_LANGUAGES[lang] : null)
  }
  dispatchConfigChanged(section, scope)
  return {}
}

/**
 * configListMock —— 阶段7 新建（未公开的设计文档 §8 可选，设置调试视图用）
 *
 * 返回按 scope 过滤的 section 列表（对齐后端 config/list 裸 string[] 语义）。
 */
export function configListMock(params: any) {
  const scope: 'shared' | 'private' | undefined = params?.scope
  const sections: string[] = []
  for (const [section, entry] of mockConfigStore.entries()) {
    if (scope === undefined || entry.scope === scope) sections.push(section)
  }
  return sections
}
