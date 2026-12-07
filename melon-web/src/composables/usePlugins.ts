// 插件管理 composable —— 模块级单例（与 useSettings 同范式）
//
// 设计依据：未公开的设计文档 §3.1
//
// 职责：
// - 维护已安装插件列表（plugins）与加载/扫描状态
// - 封装 plugin/* RPC 操作（start/stop/restart/unload/scan），失败统一 error toast
// - 模块级订阅一次 plugin/stateChanged：Running/Stopped/Error 更新对应项 state；
//   Unloaded 移除该项；未在列表的 id 触发 refresh 收敛
// - scan 结果提示：loaded>0 → success toast；failed>0 → warning toast
//
// 注意：unload 的二次确认（ModalDialog，文案含"彻底卸载请删除插件目录"）由视图层负责，
// 本 composable 只执行纯操作，便于单测与复用。

import { ref } from 'vue'
import { pluginApi, type PluginInfo, type ScanResult } from '@/api/plugin'
import { rpcClient } from '@/api/client'
import { pushNotification } from './useNotifications'

// ── 模块级单例状态 ──

const plugins = ref<PluginInfo[]>([])
const loading = ref(false)
const scanning = ref(false)
const lastScan = ref<ScanResult | null>(null)
// 操作中的插件 id 集合（单行 loading 用）
const opPending = ref<Set<string>>(new Set())

// ── 内部工具 ──

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** 操作统一封装：opPending 标记 + 失败 error toast */
async function runOp(id: string, label: string, fn: () => Promise<unknown>): Promise<void> {
  const next = new Set(opPending.value)
  next.add(id)
  opPending.value = next
  try {
    await fn()
  } catch (err) {
    pushNotification('error', `${label}失败: ${errMsg(err)}`, { source: 'plugin-manager' })
  } finally {
    const done = new Set(opPending.value)
    done.delete(id)
    opPending.value = done
  }
}

// ── 公共 API ──

/** listInstalled → plugins */
async function refresh(): Promise<void> {
  loading.value = true
  try {
    plugins.value = await pluginApi.listInstalled()
  } catch (err) {
    pushNotification('error', `加载插件列表失败: ${errMsg(err)}`, { source: 'plugin-manager' })
  } finally {
    loading.value = false
  }
}

// start/stop/restart 仅发起 RPC，状态收敛等 plugin/stateChanged 通知
async function start(id: string): Promise<void> {
  await runOp(id, `启动插件 ${id}`, () => pluginApi.start(id))
}

async function stop(id: string): Promise<void> {
  await runOp(id, `停止插件 ${id}`, () => pluginApi.stop(id))
}

async function restart(id: string): Promise<void> {
  await runOp(id, `重启插件 ${id}`, () => pluginApi.restart(id))
}

/** 卸载成功后本地移除该项（stateChanged Unloaded 通知会兜底，双写幂等） */
async function unload(id: string): Promise<void> {
  await runOp(id, `卸载插件 ${id}`, async () => {
    await pluginApi.unload(id)
    plugins.value = plugins.value.filter((p) => p.id !== id)
  })
}

/** 启用/停用插件（持久化启用意图，成功后刷新列表以同步 enabled 与 state） */
async function setEnabled(id: string, enabled: boolean): Promise<void> {
  await runOp(id, `${enabled ? '启用' : '停用'}插件 ${id}`, async () => {
    await pluginApi.setEnabled(id, enabled)
    await refresh()
  })
}

/** 扫描插件目录：scanning 态 → lastScan → toast → refresh */
async function scan(): Promise<void> {
  scanning.value = true
  try {
    const result = await pluginApi.scan()
    lastScan.value = result
    if (result.loaded.length > 0) {
      pushNotification('success', `扫描完成：新加载 ${result.loaded.length} 个插件`, {
        source: 'plugin-manager',
      })
    }
    if (result.failed.length > 0) {
      pushNotification(
        'warning',
        `扫描完成：${result.failed.length} 个插件加载失败（${result.failed
          .map((f) => f.id)
          .join(', ')}）`,
        { source: 'plugin-manager' },
      )
    }
    await refresh()
  } catch (err) {
    pushNotification('error', `扫描插件目录失败: ${errMsg(err)}`, { source: 'plugin-manager' })
  } finally {
    scanning.value = false
  }
}

/** 关键字过滤：name/id/description/category，大小写不敏感；空关键字匹配全部 */
function matches(p: PluginInfo, keyword: string): boolean {
  const kw = keyword.trim().toLowerCase()
  if (!kw) return true
  return (
    p.name.toLowerCase().includes(kw) ||
    p.id.toLowerCase().includes(kw) ||
    (p.description ?? '').toLowerCase().includes(kw) ||
    (p.category ?? []).some((c) => c.toLowerCase().includes(kw))
  )
}

// ── 模块级订阅一次 plugin/stateChanged ──
//
// state 为 PluginState Debug 串（Running/Stopped/Error...）或 "Unloaded"。
// Unloaded → 移除该项；已知 id → 就地更新 state；未知 id → refresh 收敛。
rpcClient.onNotification('plugin/stateChanged', (params: any) => {
  const id = params?.id
  const state = params?.state
  if (typeof id !== 'string' || typeof state !== 'string') return
  if (state === 'Unloaded') {
    plugins.value = plugins.value.filter((p) => p.id !== id)
    return
  }
  const item = plugins.value.find((p) => p.id === id)
  if (item) {
    item.state = state
  } else {
    void refresh()
  }
})

// ── 组合式入口 ──

export function usePlugins() {
  return {
    plugins,
    loading,
    scanning,
    lastScan,
    opPending,
    refresh,
    start,
    stop,
    restart,
    unload,
    setEnabled,
    scan,
    matches,
  }
}

// 测试辅助：重置模块级状态（仅用于单元测试）
export function _resetForTest(): void {
  plugins.value = []
  loading.value = false
  scanning.value = false
  lastScan.value = null
  opPending.value = new Set()
}

// DEV 调试钩子（同 usePluginManager __melonPluginManager 先例）：
// 供 e2e 的 page.evaluate 以与 app 同源的实例执行操作/读状态。
if (import.meta.env.DEV) {
  ;(window as any).__melonPlugins = { usePlugins, _resetForTest }
}
