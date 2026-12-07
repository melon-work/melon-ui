// ContextKeyService —— 全局瞬态上下文键值存储（phase15 15A）
//
// 设计依据：未公开的设计文档 §2
//          未公开的设计文档 §1.1
//
// 定位：记录「现在正在发生什么」（右键命中的是文件还是文件夹、当前几个 tab、
// 是否连接），供 when 表达式在消费瞬间（菜单打开时）对 snapshot() 求值。
//  - 模块级单例 composable（项目无 Pinia，与 ViewRegistry/CommandRegistry 同范式）；
//  - 内部 Vue reactive 存储：watch(() => getContext('x'), cb) 即监听、computed 即
//    常驻响应式重算（未公开的设计文档 D10：不引入 Pinia）；
//  - 会话内瞬态：不持久化、不同步后端、刷新即失；
//  - 求值输入永远是打开瞬间的 snapshot()，不做响应式联动（菜单打开即定格）。

import { reactive } from 'vue'

export type ContextKeyValue = boolean | string | number | null

/** 键名字符集（与 when 求值器 tokenizer 一致，未公开的设计文档 §2.2） */
const KEY_NAME_RE = /^[A-Za-z0-9_.\-]+$/

/**
 * 内建键首批清单（未公开的设计文档 §3，公共 API——新增键必须先改该文档）。
 * ContextMenuRegistry 在插件贡献应用期对 when 表达式做静态键名检查用
 * （v1 插件 when 仅可引用内建键，phase15 未公开的设计文档 D9）。
 */
export const BUILTIN_CONTEXT_KEYS: readonly string[] = [
  'tabCount',
  'activeTabDirty',
  'resourceIsFolder',
  'resourceIsRoot',
  'resourcePath',
  'isGitRepo',
  'connected',
  'isFullscreen',
  'showHiddenFiles',
]

// ── 模块级单例状态 ──

const store: Record<string, ContextKeyValue> = reactive({})

interface Subscription {
  prefix?: string
  cb: () => void
}
const subscriptions = new Set<Subscription>()

function notify(changedKeys: string[]): void {
  for (const sub of subscriptions) {
    const prefix = sub.prefix
    if (prefix && !changedKeys.some((k) => k.startsWith(prefix))) continue
    sub.cb()
  }
}

/** 写入键值；非法键名 warn 拒绝；同值 set 不通知（未公开的设计文档 §2.1 去重） */
export function setContext(key: string, value: ContextKeyValue): void {
  if (!KEY_NAME_RE.test(key)) {
    console.warn(`[ContextKeys] 非法键名 "${key}"（允许字符 [A-Za-z0-9_.-]），已拒绝`)
    return
  }
  if (store[key] === value) return
  store[key] = value
  notify([key])
}

/** 读取单个键（未设置为 undefined） */
export function getContext(key: string): ContextKeyValue | undefined {
  return store[key]
}

/**
 * 全量快照（求值器唯一输入）。返回浅拷贝——改返回值不污染 store。
 */
export function snapshot(): Readonly<Record<string, ContextKeyValue>> {
  return { ...store }
}

/**
 * 响应式全量视图（computed 消费用，如 TitleBar ✓ 实时渲染）。
 * 与 snapshot() 的差异：返回 store 本体（Vue reactive，computed 内展开可建立
 * 追踪、键变更自动重算）；mutation 只应经 setContext/resetPrefix。
 */
export function contextKeysState(): Record<string, ContextKeyValue> {
  return store
}

/**
 * 订阅键变更：任一键变更触发 cb；filter.prefix 存在时仅当变更键以该前缀
 * 开头才触发。返回退订函数。服务非组件场景（测试/命令式逻辑）；组件内
 * 直接 watch(getContext) 即可（reactive 内部实现）。
 */
export function subscribe(
  filter: { prefix?: string },
  cb: () => void,
): () => void {
  const sub: Subscription = { ...filter, cb }
  subscriptions.add(sub)
  return () => {
    subscriptions.delete(sub)
  }
}

/** 清理该前缀全部键并触发一次订阅通知（插件/视图卸载清理；无匹配键时不通知） */
export function resetPrefix(prefix: string): void {
  const removed = Object.keys(store).filter((k) => k.startsWith(prefix))
  if (removed.length === 0) return
  for (const k of removed) delete store[k]
  notify(removed)
}

// 组合式入口（与 useEventBus 等命名风格一致）
export function useContextKeys() {
  return { setContext, getContext, snapshot, subscribe, resetPrefix }
}

// 调试暴露（只读面，不含 set；对齐 window.__viewRegistry 惯例，ViewRegistry.ts:34）
declare global {
  interface Window {
    __contextKeys?: { get: typeof getContext; snapshot: typeof snapshot }
  }
}
if (typeof window !== 'undefined') {
  window.__contextKeys = { get: getContext, snapshot }
}

/** 测试辅助：重置全部模块级状态 */
export function _resetContextKeysForTest(): void {
  for (const k of Object.keys(store)) delete store[k]
  subscriptions.clear()
}
