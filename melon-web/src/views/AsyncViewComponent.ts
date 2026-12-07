// 自愈异步视图组件：ViewRegistry 所有视图（views.json 静态 + ui.views 贡献）的
// 异步加载包装，行为对齐 defineAsyncComponent（成功缓存、并发去重、加载中渲染占位），
// 关键差异有三：**连接未就绪不发起加载**、**加载失败不缓存**、**失败后 cache-busting
// URL 兜底重载**。
//
// 背景（2026-10-21 事故）：部署形态下前端静态资源由后端进程托管（melon-http
// web_root，与 WS 同进程）。后端重启窗口内首次打开某面板 → 该面板 chunk 拉取失败；
// 失败被两层缓存变成永久性：
// 1. defineAsyncComponent 把 rejected 结果缓存在组件定义上；
// 2. 浏览器 module map 把拉取失败的模块 URL 负面缓存——此后任何 import()（同
//    URL）直接 reject 不再发请求，且无 JS API 可清除（整页刷新除外）。
//
// 自愈机制（分层，任何一层失效都有下一层兜住）：
// - 预防：authState.isReady=false（断连/后端重启窗口）时不发起 import，watchEffect
//   挂起等连接就绪——负面缓存根本没有机会产生（覆盖 onclose 立即可感知的断连；
//   半开连接有最长 ~18s 的 isReady 滞后窗口，落入下一层）；
// - 兜底：固定 specifier 首次失败后，改用 `chunkUrl?rs=N`（递增）重载——module
//   map 按 URL 缓存，换 query 即全新 entry 重新发请求，负面缓存被绕过；
// - 自愈：失败记录在 lastError（渲染期抛出 → ViewErrorBoundary 捕获）并清 pending，
//   新实例 setup（boundary epoch 重挂载 / 视图切换 / 重连边沿）或退避定时器
//   （5s/15s/30s 封顶 3 次）重新走兜底路径，无需刷新页面或人工介入。
// 依赖链 chunk（入口 chunk import 的其他 chunk）URL 不带 query：入口失败时依赖
// 根本未开始加载，负面缓存只会落在入口 URL 上，兜底只需 bust 入口；CSS 由 chunk
// 内部注入 link，不经 module map。
import { defineComponent, h, inject, shallowRef, watch, watchEffect, type Component, type InjectionKey, type ShallowRef } from 'vue'
import { authState } from '@/api/client'

export type AsyncViewLoader = () => Promise<{ default: Component } | Component>

/**
 * 视图恢复通知：ViewErrorBoundary provide，AsyncView 加载成功时 inject 调用。
 * 用于占位隔离期间（slot 隐藏未卸载）子树自愈后通知 boundary 复位——组件内部
 * 更新是独立 render effect，boundary 无法从外部感知（onUpdated 收不到）。
 */
export const VIEW_HEALTHY_PING: InjectionKey<() => void> = Symbol('view-healthy-ping')

/** 运行时动态 URL import（@vite-ignore：构建期不分析，保留原生 import） */
function dynamicImport(url: string): Promise<unknown> {
  return import(/* @vite-ignore */ url)
}

/**
 * 兜底重载 URL 提取（两路，任一命中即可）：
 * 1. 失败错误消息——Chromium/Firefox 的动态 import 失败信息内嵌完整模块 URL，
 *    不依赖任何产物形态，最可靠；
 * 2. loader 函数体的 import 说明符（glob loader 必含；vitest/SSR 转换的
 *    __vite_ssr_dynamic_import__ 一并兼容），相对说明符按本模块 URL 解析。
 * 均失败返回 undefined（兜底降级为 boundary 占位 + 手动重试）。
 */
function extractFallbackUrl(err: unknown, loader: AsyncViewLoader): string | undefined {
  const msg = err instanceof Error ? err.message : String(err)
  const fromMsg = /dynamically imported module:\s*(\S+)/.exec(msg)?.[1]
  if (fromMsg) return fromMsg
  const fromFn = /(?:\bimport\b|__vite_ssr_dynamic_import__)\(\s*(['"])([^'"]+)\1/.exec(loader.toString())?.[2]
  if (fromFn) {
    try {
      return new URL(fromFn, import.meta.url).href
    } catch {
      return undefined
    }
  }
  return undefined
}

function normalizeModule(m: unknown): Component {
  return (m && typeof m === 'object' && 'default' in (m as object)
    ? (m as { default: Component }).default
    : m) as Component
}

export function createAsyncViewComponent(
  loader: AsyncViewLoader,
  /** 兜底导入器（测试注入；生产用原生动态 import） */
  importer: (url: string) => Promise<unknown> = dynamicImport,
): Component {
  /** 已加载的组件：成功后模块级缓存（shallowRef 使所有实例的 render 建立响应依赖） */
  const resolvedComp: ShallowRef<Component | undefined> = shallowRef(undefined)
  /** 最近一次加载失败：渲染期抛给 boundary；新实例 setup 时清除（给予重载机会） */
  const lastError: ShallowRef<unknown> = shallowRef(null)
  /** 在途请求（并发去重）；失败即置空——失败不缓存，下次 setup 重新加载 */
  let pending: Promise<unknown> | null = null
  /** 兜底重载 URL（首次失败时从错误消息/loader 提取）：cache-busting 目标 */
  let fallbackUrl: string | undefined
  /** >0 表示固定 specifier 已失败过（含负面缓存），后续加载直走 cache-busting URL */
  let bustCount = 0
  /** 退避自动重试：在途定时器去重（boundary 重挂载等触发的失败不叠加），
   * 预算按实际触发次数计（3 次封顶，之后转 boundary 占位等手动/重连边沿） */
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let autoRetries = 0
  const RETRY_BACKOFF_MS = [5000, 15000, 30000]

  function scheduleRetry(): void {
    if (retryTimer !== undefined || autoRetries >= RETRY_BACKOFF_MS.length) return
    const delay = RETRY_BACKOFF_MS[autoRetries]
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      autoRetries++
      if (!resolvedComp.value && !pending) load()
    }, delay)
  }

  async function doLoad(): Promise<Component> {
    if (bustCount === 0) {
      try {
        return normalizeModule(await loader())
      } catch (err) {
        bustCount = 1 // 固定 specifier 已 reject（此后同 URL 必命中负面缓存）
        fallbackUrl = extractFallbackUrl(err, loader)
      }
    }
    if (!fallbackUrl) {
      // 提取不到兜底 URL（错误/loader 形态均异常）——抛首次错误走 boundary 占位
      throw new Error('async view load failed and no fallback url available')
    }
    const sep = fallbackUrl.includes('?') ? '&' : '?'
    const m = await importer(`${fallbackUrl}${sep}rs=${bustCount++}`)
    return normalizeModule(m)
  }

  function load(): void {
    if (resolvedComp.value || pending) return
    pending = doLoad()
      .then((comp) => {
        resolvedComp.value = comp
      })
      .catch((err: unknown) => {
        pending = null
        lastError.value = err
        // 网络恢复没有全局信号（isReady 可能一直是 true，如瞬断抖动），按退避
        // 自动重试（bust 递增换新 URL）；封顶后停转手动，防确定性错误自旋
        scheduleRetry()
      })
  }

  return defineComponent({
    name: 'AsyncView',
    setup() {
      lastError.value = null
      // boundary 的恢复通知（见 VIEW_HEALTHY_PING）：加载成功（含兜底重载自愈）
      // 时上报，占位隔离的 boundary 稳定期后自动复位显示
      const pingHealthy = inject(VIEW_HEALTHY_PING, () => {})
      watch(resolvedComp, (c) => {
        if (c) pingHealthy()
      })
      // 连接就绪前不发起模块加载（见头部注释：module map 负面缓存不可逆）。
      // watchEffect 组件作用域自动销毁；失败后 pending 清空，新实例 setup 时
      // 本 effect 立即重评并重新加载。
      watchEffect(() => {
        if (authState.isReady) load()
      })
      return () => {
        if (resolvedComp.value) return h(resolvedComp.value)
        if (lastError.value) throw lastError.value
        return null
      }
    },
  })
}
