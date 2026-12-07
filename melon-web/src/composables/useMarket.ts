// 插件市场 composable —— 模块级单例（与 usePlugins 同范式）
//
// 设计依据：未公开的设计文档 §6、实施计划 12B/12C 切片
//
// 职责：
// - 维护市场列表（items/bundles）、索引元信息（indexMeta）、遮蔽清单（shadowed）
//   与加载/错误状态；refresh(force) 封装 market/list（force=true 走网络）
// - plan(targets, mode) 只读查询变更计划（依赖闭包 / missing / 卸载依赖方）
// - install(targets) / update(targets) / updateAll() 发起异步安装或更新：installId
//   返回后为每个 target 预置 downloading 进度
// - uninstall(targets, purgeConfig?) 卸载并同时刷新 market 与 usePlugins 两处列表
// - cancelInstall(installId) 取消 downloading 阶段的安装任务
// - 模块级订阅一次 market/onProgress：installs（键 = 插件 id，同一插件同时只有一个
//   安装，后端 -32078 保证）就地更新；done 时同时刷新 market/list 与 usePlugins
//   （12B-09：两处都要刷，不能只依赖 plugin/stateChanged 推断新版本元数据）并推
//   成功 toast；error/cancelled 清理该 installId 涉及的全部进度还原卡片并推错误 toast

import { ref, type Ref } from 'vue'
import {
  marketApi,
  onMarketProgress,
  type InstallProgress,
  type MarketBundle,
  type MarketListItem,
  type MarketPlan,
  type MarketTarget,
  type ShadowedInfo,
} from '@/api/market'
import { pushNotification } from './useNotifications'
import { usePlugins } from './usePlugins'

// ── 模块级单例状态 ──

export interface MarketIndexMeta {
  indexName: string
  updatedAt: string
  indexUrl: string
}

const items = ref<MarketListItem[]>([])
const bundles = ref<MarketBundle[]>([])
const indexMeta = ref<MarketIndexMeta>({ indexName: '', updatedAt: '', indexUrl: '' })
const shadowed = ref<ShadowedInfo[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
/** 安装进度（键 = 插件 id；整表替换保证 ref 触发） */
const installs: Ref<Map<string, InstallProgress>> = ref(new Map())

/** 是否已成功拉过一次列表（首次切入市场 Tab 用 force=true，之后切回用 false） */
let listLoadedOnce = false

// ── 内部工具 ──

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function setInstall(id: string, p: InstallProgress): void {
  const next = new Map(installs.value)
  next.set(id, p)
  installs.value = next
}

function deleteInstalls(ids: string[], installId?: string): void {
  const next = new Map(installs.value)
  for (const id of ids) next.delete(id)
  if (installId) {
    for (const [key, val] of next) {
      if (val.installId === installId) next.delete(key)
    }
  }
  installs.value = next
}

// ── 公共 API ──

/** market/list → items/bundles/indexMeta/shadowed；失败置 error（保留旧列表供展示） */
async function refresh(force = false): Promise<void> {
  loading.value = true
  error.value = null
  try {
    const list = await marketApi.list(force)
    if (!list) return
    items.value = list.plugins ?? []
    bundles.value = list.bundles ?? []
    shadowed.value = list.shadowed ?? []
    indexMeta.value = {
      indexName: list.indexName ?? '',
      updatedAt: list.updatedAt ?? '',
      indexUrl: list.indexUrl ?? '',
    }
    listLoadedOnce = true
  } catch (err) {
    error.value = errMsg(err)
    pushNotification('error', `加载市场索引失败: ${errMsg(err)}`, { source: 'market' })
  } finally {
    loading.value = false
  }
}

/** market/plan：只读查询变更计划（依赖闭包 / missing / 卸载依赖方） */
async function plan(
  targets: MarketTarget[],
  mode: 'install' | 'update' | 'uninstall',
): Promise<MarketPlan | null> {
  try {
    return await marketApi.plan(targets, mode)
  } catch (err) {
    pushNotification('error', `获取变更计划失败: ${errMsg(err)}`, { source: 'market' })
    return null
  }
}

/**
 * 发起异步安装：market/install 返回 installId 后为每个 target 预置 downloading
 * 进度（真实阶段推进由 market/onProgress 驱动）。前置校验失败（-3207x 同步错误）
 * 不建进度并推错误 toast。
 */
async function install(targets: MarketTarget[]): Promise<void> {
  if (targets.length === 0) return
  try {
    const { installId } = await marketApi.install(targets)
    for (const t of targets) {
      if (installs.value.has(t.id)) continue // 通知先到的极端时序：不回写旧阶段
      setInstall(t.id, { installId, id: t.id, phase: 'downloading' })
    }
  } catch (err) {
    pushNotification('error', `安装请求失败: ${errMsg(err)}`, { source: 'market' })
  }
}

/** 发起异步更新（批量事务）：market/update 返回 installId 后预置 downloading 进度 */
async function update(targets: MarketTarget[]): Promise<void> {
  if (targets.length === 0) return
  try {
    const { installId } = await marketApi.update(targets)
    for (const t of targets) {
      if (installs.value.has(t.id)) continue
      setInstall(t.id, { installId, id: t.id, phase: 'downloading' })
    }
  } catch (err) {
    pushNotification('error', `更新请求失败: ${errMsg(err)}`, { source: 'market' })
  }
}

/** 收集所有 updateAvailable 插件一次调用 update(targets) */
async function updateAll(): Promise<void> {
  const seen = new Set<string>()
  const targets: MarketTarget[] = []
  for (const item of items.value) {
    if (item.updateAvailable && !seen.has(item.id)) {
      seen.add(item.id)
      targets.push({ id: item.id })
    }
  }
  for (const bundle of bundles.value) {
    for (const member of bundle.members) {
      if (member.updateAvailable && !seen.has(member.id)) {
        seen.add(member.id)
        targets.push({ id: member.id })
      }
    }
  }
  if (targets.length === 0) return
  await update(targets)
}

/** 卸载市场/手动安装插件，成功后同时刷新市场与已安装列表 */
async function uninstall(targets: MarketTarget[], purgeConfig = false): Promise<boolean> {
  if (targets.length === 0) return false
  try {
    await marketApi.uninstall(targets, purgeConfig)
    pushNotification('success', `插件卸载完成：${targets.map((t) => t.id).join('、')}`, {
      source: 'market',
    })
    await Promise.all([refresh(false), usePlugins().refresh()])
    return true
  } catch (err) {
    pushNotification('error', `卸载失败: ${errMsg(err)}`, { source: 'market' })
    return false
  }
}

/** 取消 downloading 阶段的安装/更新任务 */
async function cancelInstall(installId: string): Promise<void> {
  try {
    await marketApi.cancelInstall(installId)
  } catch (err) {
    pushNotification('error', `取消安装失败: ${errMsg(err)}`, { source: 'market' })
  }
}

/** 是否已成功拉过一次列表（视图首次切入判断 force 用） */
function hasLoaded(): boolean {
  return listLoadedOnce
}

// 模块级订阅一次 market/onProgress
//
// installing 及之前的阶段就地更新 installs；终态（done/error/cancelled）清理进度：
// done → 同时 refresh(false) 与 usePlugins().refresh() + 成功 toast；
// error/cancelled → 卡片还原（删除进度项）+ 错误 toast（message 原文含 -3207x 具体原因）。
//
// 事件自带 id 时按 id 归并；整组级阶段（installing / done / error / cancelled）不带 id 时
// 按 installId 作用到该次安装已登记的全部条目。不能因为没有 id 就丢弃：2026-12-04 实测
// 后端的 installing / done 不带 id，页面因此永远停在「解压中」、列表不刷新。
onMarketProgress((p: InstallProgress) => {
  if (!p?.phase || typeof p.installId !== 'string') return

  const versionIds = (p.versions ?? []).map((v) => v.id)
  let ids: string[] =
    typeof p.id === 'string' && p.id
      ? [p.id]
      : [...installs.value.values()]
          .filter((x) => x.installId === p.installId)
          .map((x) => x.id)
          .filter((x): x is string => typeof x === 'string' && x.length > 0)
  if (ids.length === 0) ids = versionIds
  const label = ids.join('、') || p.installId

  if (p.phase === 'done') {
    // 批量 done 携带 versions[]（每个插件的新版本）；单个安装只带当前 id
    deleteInstalls(versionIds.length ? versionIds : ids, p.installId)
    const versionNote = versionIds.length
      ? p.versions!.map((v) => `${v.id} v${v.version}`).join('、')
      : p.version
      ? `v${p.version}`
      : ''
    pushNotification('success', `插件安装完成${versionNote ? `：${versionNote}` : `：${label}`}`, {
      source: 'market',
    })
    void refresh(false)
    void usePlugins().refresh()
    return
  }

  if (p.phase === 'error') {
    deleteInstalls(ids, p.installId)
    pushNotification('error', `插件 ${label} 安装失败: ${p.error?.message ?? '未知错误'}`, {
      source: 'market',
    })
    return
  }

  if (p.phase === 'cancelled') {
    deleteInstalls(ids, p.installId)
    pushNotification('error', `插件 ${label} 安装已取消`, { source: 'market' })
    return
  }

  for (const targetId of ids) setInstall(targetId, { ...p, id: targetId })
})

// ── 组合式入口 ──

export function useMarket() {
  return {
    items,
    bundles,
    indexMeta,
    shadowed,
    loading,
    error,
    installs,
    refresh,
    plan,
    install,
    update,
    updateAll,
    uninstall,
    cancelInstall,
    hasLoaded,
  }
}

/** 测试辅助：重置模块级状态（仅用于单元测试；模块级 market/onProgress 订阅保留） */
export function _resetForTest(): void {
  items.value = []
  bundles.value = []
  indexMeta.value = { indexName: '', updatedAt: '', indexUrl: '' }
  shadowed.value = []
  loading.value = false
  error.value = null
  installs.value = new Map()
  listLoadedOnce = false
}
