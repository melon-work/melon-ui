// 插件市场 API（阶段 12B）
//
// 设计依据：未公开的设计文档 §5、未公开的设计文档 §4、
// 实施计划 IMP-07/IMP-09（异步 installId）。
//
// 全部 RPC 经 rpcClient.call('#core-market', method, params)。
//
// 错误码约定（未公开的设计文档 §5 / plugin-market error.rs）：-32070～-32079 是
// per-plugin 命名空间，与 ai-claude 已实占的 -3207x 段重叠（实施计划 §1 第 7 条），
// 前端按调用边界区分——本文件自带码表（describeMarketError），不登记进全局
// error-handler.ts，避免同一码号在两个 target 语义下互相覆盖。

import { rpcClient } from './client'
import type { MethodDecl, NotificationDecl, RequiresDecl } from './plugin'

const MARKET = '#core-market'

// ── 类型（与 未公开的设计文档 §2/§4 契约镜像，camelCase 由后端 serde rename 保证）──

/** 版本工件（一个版本可带多平台工件 + 镜像地址；market/info 省略 url/mirrors） */
export interface MarketArtifact {
  /** 平台键：win-x64 / linux-x64 / any（any 为通用工件，精确匹配优先） */
  platform: string
  /** 工件格式，A 期只有 zip（安装器按声明分派，不看扩展名） */
  format: string
  /** 下载地址（market/list 下发前已按 indexUrl 解析成绝对地址；market/info 可省略） */
  url?: string
  /** 备用地址：主地址失败按序回退 */
  mirrors?: string[]
  sha256: string
  /** 字节数（下载进度与资源上限共用） */
  size: number
}

/** 索引里的一个版本条目（versions[] 按版本降序） */
export interface MarketVersion {
  version: string
  publishedAt?: string
  /** engines.melon 原串（如 ">=0.10 <0.12"），展示用；兼容判定以后端输出为准 */
  engines?: string
  changelog?: string
  /** 能力声明（安装前最小权限审查展示），与 api/plugin.ts 同一类型（IMP-07） */
  requires?: RequiresDecl[]
  provides?: { requests: MethodDecl[]; notifications: NotificationDecl[] }
  /** 镜像包内 manifest 的依赖（pack-plugin.ps1 抄录；可带 semver 范围） */
  dependencies?: { id: string; version?: string }[]
  artifacts: MarketArtifact[]
  /** 逐版本判定：本机可装（engines 满足或有本平台受支持工件） */
  compatible: boolean
  incompatibilityReason: string | null
}

/** 插件级展示字段（索引条目透传） */
export interface MarketEntry {
  id: string
  name: string
  category: string[]
  description: string
  description_i18n?: Record<string, string>
  author?: { name: string }
  keywords?: string[]
  icon?: string
}

/** 本机安装状态合成（market/list 与 plugin/listInstalled + user_dir 扫描合成） */
export interface MarketInstalledInfo {
  version: string
  source: 'market' | 'manual' | 'bundled' | 'shadowed-stale'
  /** 有无 .market.json（溯源标记；能否删除看 source 不看本字段，IMP-06） */
  managed: boolean
}

/** market/list plugins[] 单项：展示字段 + 本机安装合成 */
export interface MarketListItem extends MarketEntry {
  /** 索引里的最高版本 */
  latestVersion: string
  /** 本机可装的最高版本（engines 满足且有本平台工件）；null = 不可装 */
  installableVersion: string | null
  installed: MarketInstalledInfo | null
  /** installed 存在且 installableVersion > installed.version（semver 判定只在后端，前端不引库） */
  updateAvailable: boolean
  /** = installableVersion 非空：语义是「可在本机安装」 */
  compatible: boolean
  incompatibilityReason: string | null
}

/** market/info：列表单项 + 全版本列表（详情/回滚用，12C 消费） */
export interface MarketDetail extends MarketListItem {
  versions: MarketVersion[]
}

/** 安装/更新/卸载目标（可指定版本；缺省 = 本机可装的最高版本） */
export interface MarketTarget {
  id: string
  version?: string
}

/** 套件（IMP-20）：只是索引里的分组，不是插件；状态由成员现算 */
export interface MarketBundle extends MarketEntry {
  /** 成员的版本与安装合成字段同 plugins[] 单项（成员收纳在套件卡片里，前端按此判断收纳） */
  members: MarketListItem[]
  memberCount: number
  installedCount: number
  updateAvailable: boolean
}

/** market/plan 单项：依赖闭包里每个插件的动作 */
export interface MarketPlanItem {
  id: string
  version: string
  action: 'install' | 'update' | 'none'
  /** 用户点的还是依赖带入的（计划确认弹窗区分展示） */
  origin: 'target' | 'dependency'
  /** 现在是否在运行（更新会重启，进行中的任务会中断） */
  running: boolean
  /** 工件大小（字节） */
  size?: number
}

/** 索引里找不到的依赖（-32077 的结构化载荷；后端 plan.rs 为 string[]，兼容对象形态） */
export interface MarketPlanMissing {
  id: string
  requiredBy: Array<string | { id: string; version?: string }>
}

/** 卸载模式的组外依赖方（-32077 data.dependents） */
export interface MarketPlanDependent {
  id: string
  dependsOn: string[]
}

/** market/plan 返回（只读：不下载、不落盘、不占安装锁） */
export interface MarketPlan {
  items: MarketPlanItem[]
  missing: MarketPlanMissing[]
  /** 仅 mode=uninstall：这组之外依赖它们的插件 */
  dependents?: MarketPlanDependent[]
}

/** 用户副本被基线追平（stale）：市场 Tab 提示可清理（12C 消费） */
export interface ShadowedInfo {
  id: string
  userDir?: string
  userVersion: string
  effectiveFrom?: string
  effectiveVersion: string
}

/** market/list 返回 */
export interface MarketList {
  schemaVersion: number
  indexName: string
  updatedAt: string
  /** 实际使用的索引地址，也是相对地址的解析基准（索引信息行常显） */
  indexUrl: string
  shadowed: ShadowedInfo[]
  plugins: MarketListItem[]
  bundles: MarketBundle[]
}

/** 安装状态机阶段（IMP-09：plugin/scan 归入 installing，不另增 loading） */
export type MarketPhase =
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'installing'
  | 'done'
  | 'error'
  | 'cancelled'

/** market/onProgress 通知体 / market/getInstallStatus 快照 */
export interface InstallProgress {
  installId: string
  /** 当前正在处理的插件 id（批量时一次 installId 涉及多个 id） */
  id: string
  phase: MarketPhase
  /** 批量时：第几个、共几个 */
  position?: number
  count?: number
  /** 仅 downloading 有意义（字节） */
  downloaded?: number
  total?: number
  /** done 时携带（单个安装） */
  version?: string
  /** 批量 done 时每个插件的新版本 */
  versions?: { id: string; version: string }[]
  /** error 时携带（-3207x 段，message 为用户级中文文案） */
  error?: { code: number; message: string }
}

// ── #core-market 错误码表（per-plugin 命名空间，仅本文件的调用边界按此解释）──

export const MARKET_ERROR_MESSAGES: Record<number, string> = {
  [-32070]: '市场未启用（未配置 user_dir）',
  [-32071]: '索引拉取失败',
  [-32072]: '市场索引中没有该插件（或该版本）',
  [-32073]: '与当前宿主版本不兼容',
  [-32074]: '工件校验失败（sha256 不符）',
  [-32075]: '工件下载失败',
  [-32076]: '安装包校验失败',
  [-32077]: '依赖缺失',
  [-32078]: '目标插件有安装任务进行中',
  [-32079]: '安装执行失败',
}

/**
 * 把 #core-market 的错误转成用户级文案：-3207x 段查本文件码表（固定语义，
 * 后端 message 可能是英文技术串），其余透传 message 原文。
 */
export function describeMarketError(err: unknown): string {
  const e = err as { code?: number; message?: string } | undefined
  const code = e?.code
  if (typeof code === 'number' && MARKET_ERROR_MESSAGES[code]) {
    return MARKET_ERROR_MESSAGES[code]
  }
  return e?.message || String(err)
}

// ── RPC 封装 ──

async function call<T>(method: string, params: any = {}): Promise<T> {
  return (await rpcClient.call(MARKET, method, params)) as T
}

export const marketApi = {
  /** market/list：refresh=true 走网络（ETag 协商），false 优先缓存 */
  list: (refresh?: boolean): Promise<MarketList> => call<MarketList>('market/list', { refresh: !!refresh }),
  /** market/info：插件详情 + 全版本列表（逐版本 compatible/incompatibilityReason） */
  info: (id: string): Promise<MarketDetail> => call<MarketDetail>('market/info', { id }),
  /** market/plan：只读计划（依赖闭包/missing/卸载依赖方），安装前确认弹窗的数据源 */
  plan: (targets: MarketTarget[], mode: 'install' | 'update' | 'uninstall'): Promise<MarketPlan> =>
    call<MarketPlan>('market/plan', { targets, mode }),
  /** market/install：异步安装（targets 批量事务），返回 installId，进度经 onMarketProgress 交付 */
  install: (targets: MarketTarget[]): Promise<{ installId: string }> =>
    call<{ installId: string }>('market/install', { targets }),
  /** market/update：异步更新（语义同 install，要求已安装且更高；无更高可装版本 -32602） */
  update: (targets: MarketTarget[]): Promise<{ installId: string }> =>
    call<{ installId: string }>('market/update', { targets }),
  /** market/uninstall：卸载（targets 批量事务），purgeConfig=true 同时清 #core-config private 数据 */
  uninstall: (targets: MarketTarget[], purgeConfig?: boolean): Promise<void> =>
    call<void>('market/uninstall', { targets, purgeConfig: purgeConfig === true }),
  /** market/cancelInstall：仅 downloading 阶段可取消；后续阶段幂等返回成功 */
  cancelInstall: (installId: string): Promise<void> => call<void>('market/cancelInstall', { installId }),
  /** market/getInstallStatus：安装任务状态快照（保留最近 32 条，后端重启后为 null） */
  getInstallStatus: (installId: string): Promise<InstallProgress | null> =>
    call<InstallProgress | null>('market/getInstallStatus', { installId }),
}

/** 订阅 market/onProgress 安装进度广播（rpcClient 通知订阅封装），返回退订函数 */
export function onMarketProgress(cb: (p: InstallProgress) => void): () => void {
  return rpcClient.onNotification('market/onProgress', (params: any) => cb(params as InstallProgress))
}
