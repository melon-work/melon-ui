// #core-market Mock 处理器（阶段 12B/12C）
//
// 设计依据：未公开的设计文档 §7、未公开的设计文档 §4
//
// 剧本索引：
// - 独立插件：可更新的已装插件（#plugin-ai-claude 0.2.0 → 0.3.0，含 requires/provides/多版本）/
//   未装可装插件（#plugin-market-demo）/ 安装失败剧本（#plugin-market-fail，downloading 后
//   转 error -32074）/ 不兼容插件（#plugin-market-incompat，engines 门禁）
// - 套件示例（water-suite，IMP-20）：3 个成员（#water-mcp 已装 0.1.0、#water-tools 已装 0.1.0
//   可更新至 0.2.0、#water-assistant-demo 未装且依赖 #water-tools）
//
// market/list 每次按 mock/plugin.ts 的已装仓库现算 installed/updateAvailable 及套件汇总字段；
// market/install 与 market/update 异步剧本化推进 downloading → verifying → extracting →
// installing → done（done 前调 upsertMockPlugin 联动已安装状态并广播 plugin/stateChanged）；
// market/cancelInstall 在 downloading 阶段触发 cancelled；market/uninstall 联动 removeMockPlugin。
//
// 类型注：本文件对 '@/api/market' 与 '@/api/plugin' 只做 type-only import（编译期擦除），
// 不与 api/client → mock/index → mock/market 的依赖链形成运行时环。

import type {
  InstallProgress,
  MarketBundle,
  MarketList,
  MarketListItem,
  MarketPhase,
  MarketPlan,
  MarketPlanDependent,
  ShadowedInfo,
} from '@/api/market'
import type { MethodDecl, NotificationDecl, PluginInfo, RequiresDecl } from '@/api/plugin'
import { getMockPlugins, removeMockPlugin, upsertMockPlugin } from './plugin'

// ── Mock 索引仓库 ──

/** mock 宿主版本（engines 门禁预判基准；melon-app 当前 0.1.0） */
const MOCK_HOST_VERSION = '0.1.0'

interface MockArtifactDef {
  platform: string
  format: string
  url: string
  mirrors: string[]
  sha256: string
  size: number
}

interface MockVersionDef {
  version: string
  publishedAt?: string
  engines?: string
  changelog?: string
  requires?: RequiresDecl[]
  provides?: { requests: MethodDecl[]; notifications: NotificationDecl[] }
  dependencies?: { id: string; version?: string }[]
  /** 本机可装（作者按 MOCK_HOST_VERSION 预判；真实后端由 engines+平台工件现算） */
  compatible: boolean
  incompatibilityReason?: string
  artifacts: MockArtifactDef[]
}

interface MockEntryDef {
  id: string
  name: string
  category: string[]
  description: string
  description_i18n?: Record<string, string>
  author?: { name: string }
  keywords?: string[]
  /** 版本降序（与真实索引一致，latestVersion = versions[0]） */
  versions: MockVersionDef[]
}

interface MockBundleDef {
  id: string
  name: string
  category: string[]
  description: string
  members: string[]
}

const WIN_ARTIFACT = (name: string, version: string, size = 12_345_678): MockArtifactDef => ({
  platform: 'win-x64',
  format: 'zip',
  url: `http://127.0.0.1:8080/market/dist/${name}-${version}-win-x64.zip`,
  mirrors: [],
  sha256: '7403f1c2b96a5d0e8f7a3b2c1d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60',
  size,
})

const MOCK_ENTRIES: MockEntryDef[] = [
  {
    id: '#plugin-ai-claude',
    name: 'AI Claude',
    category: ['ai'],
    description: 'Claude Code AI 助手（市场索引 0.3.0，本机基线 0.2.0 → 可更新剧本）',
    author: { name: 'melon' },
    keywords: ['claude', 'assistant', 'ai'],
    versions: [
      {
        version: '0.3.0',
        publishedAt: '2026-11-28T10:00:00Z',
        engines: '>=0.1.0',
        changelog: '支持会话导出；修复 stdio 僵尸进程。',
        requires: [{ target: '#core-config', methods: ['config/get', 'config/set'], description: '读写助手配置' }],
        provides: {
          requests: [
            { method: 'ai/listSessions', description: '列出会话' },
            { method: 'ai/newSession', description: '新建会话' },
            { method: 'ai/sendMessage', description: '发送消息' },
          ],
          notifications: [],
        },
        compatible: true,
        artifacts: [WIN_ARTIFACT('ai-claude', '0.3.0', 15_728_640)],
      },
      {
        version: '0.2.0',
        publishedAt: '2026-11-01T10:00:00Z',
        engines: '>=0.1.0',
        changelog: '基线版本。',
        requires: [{ target: '#core-config', methods: ['config/get'], description: '读取助手配置' }],
        provides: {
          requests: [{ method: 'ai/listSessions', description: '列出会话' }],
          notifications: [],
        },
        compatible: true,
        artifacts: [WIN_ARTIFACT('ai-claude', '0.2.0', 14_680_064)],
      },
    ],
  },
  {
    id: '#plugin-market-demo',
    name: 'Market Demo',
    category: ['demo'],
    description: '市场安装演示插件（未安装；安装后经 upsertMockPlugin 联动已安装清单）',
    // zh-CN i18n 描述（搜索命中用例数据源：MarketPanel entryMatchesKeyword 搜索 i18n 值）
    description_i18n: {
      'zh-CN': '市场安装演示：一键装好最小插件，验证安装剧本与已安装清单联动',
    },
    author: { name: 'melon' },
    versions: [
      {
        version: '1.2.0',
        publishedAt: '2026-11-20T10:00:00Z',
        engines: '*',
        changelog: '首个市场版本。',
        requires: [{ target: '#core-fs', methods: ['fs/readFile'], description: '读取工作区文件' }],
        provides: {
          requests: [{ method: 'demo/ping', description: '连通性探测' }],
          notifications: [],
        },
        compatible: true,
        artifacts: [WIN_ARTIFACT('market-demo', '1.2.0', 2_097_152)],
      },
      {
        version: '1.0.0',
        publishedAt: '2026-10-15T10:00:00Z',
        engines: '*',
        changelog: '初始测试版本（可用于回滚演示）。',
        compatible: true,
        artifacts: [WIN_ARTIFACT('market-demo', '1.0.0', 1_572_864)],
      },
    ],
  },
  {
    id: '#plugin-market-fail',
    name: 'Market Fail Demo',
    category: ['demo'],
    description: '安装失败剧本（downloading 后转 error -32074，供错误 Toast/卡片还原验证）',
    versions: [
      {
        version: '0.9.0',
        publishedAt: '2026-11-15T10:00:00Z',
        engines: '*',
        compatible: true,
        // 剧本约定的假 sha256：安装到 downloading 后按 -32074 ChecksumMismatch 失败
        artifacts: [{ ...WIN_ARTIFACT('market-fail', '0.9.0', 1_048_576), sha256: 'deadbeef' }],
      },
    ],
  },
  {
    id: '#plugin-market-incompat',
    name: 'Incompatible Demo',
    category: ['demo'],
    description: 'engines 门禁演示（requires >=999.0.0，本机不可装 → 按钮禁用 + 原因提示）',
    versions: [
      {
        version: '9.9.9',
        publishedAt: '2026-11-25T10:00:00Z',
        engines: '>=999.0.0',
        compatible: false,
        incompatibilityReason: `requires >=999.0.0, host ${MOCK_HOST_VERSION}`,
        artifacts: [WIN_ARTIFACT('incompat', '9.9.9', 1_048_576)],
      },
    ],
  },
  // ── 套件成员（water-suite）──
  {
    id: '#water-mcp',
    name: 'Water MCP',
    category: ['water'],
    description: 'MCP server subprocess lifecycle + third-party tool injection',
    versions: [
      {
        version: '0.1.0',
        publishedAt: '2026-10-10T10:00:00Z',
        engines: '>=0.1.0',
        compatible: true,
        artifacts: [WIN_ARTIFACT('water-mcp', '0.1.0', 8_388_608)],
      },
    ],
  },
  {
    id: '#water-tools',
    name: 'Water Tools',
    category: ['water'],
    description: 'Water 工具注册表与执行桥接（本机 0.1.0，市场 0.2.0 → 套件可更新示例）',
    versions: [
      {
        version: '0.2.0',
        publishedAt: '2026-11-29T10:00:00Z',
        engines: '>=0.1.0',
        changelog: '新增并发安全检查。',
        compatible: true,
        artifacts: [WIN_ARTIFACT('water-tools', '0.2.0', 6_291_456)],
      },
      {
        version: '0.1.0',
        publishedAt: '2026-10-10T10:00:00Z',
        engines: '>=0.1.0',
        compatible: true,
        artifacts: [WIN_ARTIFACT('water-tools', '0.1.0', 5_242_880)],
      },
    ],
  },
  {
    id: '#water-assistant-demo',
    name: 'Water Assistant Pack',
    category: ['water'],
    description: 'Water 套件扩展成员（未安装，依赖 #water-tools）',
    versions: [
      {
        version: '0.1.0',
        publishedAt: '2026-11-22T10:00:00Z',
        engines: '>=0.1.0',
        dependencies: [{ id: '#water-tools' }],
        requires: [{ target: '#water-tools', description: '调用注册工具' }],
        compatible: true,
        artifacts: [WIN_ARTIFACT('water-assistant-demo', '0.1.0', 3_145_728)],
      },
    ],
  },
]

const MOCK_BUNDLES: MockBundleDef[] = [
  {
    id: 'water-suite',
    name: 'Water 助手套件',
    category: ['water'],
    description: '一键安装与管理 Water MCP、工具与助手扩展套件',
    members: ['#water-mcp', '#water-tools', '#water-assistant-demo'],
  },
]

function entryOf(id: string): MockEntryDef | undefined {
  return MOCK_ENTRIES.find((e) => e.id === id)
}

// ── 合成 market/list / market/info ──

/** 分段数值比较（mock 简化；真实链路 semver 判定只在后端，前端不引库） */
function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((s) => parseInt(s, 10) || 0)
  const pb = b.split('.').map((s) => parseInt(s, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

/** 条目 + 本机已装状态 → MarketListItem（installed 语义对齐 未公开的设计文档 §4.2） */
function synthItem(entry: MockEntryDef): MarketListItem {
  const installedPlugin: PluginInfo | undefined = getMockPlugins()[entry.id]
  const latest = entry.versions[0]
  const installable = entry.versions.find((v) => v.compatible) // 降序首个可装 = 最高可装
  const installed = installedPlugin
    ? {
        version: installedPlugin.version,
        // 已装无 installSource 投影时按 bundled 归类（基线/开发目录，非 user_dir）
        source: installedPlugin.installSource ?? 'bundled',
        managed: !!installedPlugin.managed,
      }
    : null
  return {
    id: entry.id,
    name: entry.name,
    category: [...entry.category],
    description: entry.description,
    description_i18n: entry.description_i18n ? { ...entry.description_i18n } : undefined,
    author: entry.author ? { ...entry.author } : undefined,
    keywords: entry.keywords ? [...entry.keywords] : undefined,
    latestVersion: latest.version,
    installableVersion: installable?.version ?? null,
    installed,
    updateAvailable: !!(
      installed &&
      installable &&
      compareVersions(installable.version, installed.version) > 0
    ),
    compatible: !!installable,
    incompatibilityReason: installable ? null : (latest.incompatibilityReason ?? '本平台无可用工件'),
  }
}

function synthBundle(def: MockBundleDef): MarketBundle {
  const members: MarketListItem[] = []
  let installedCount = 0
  let updateAvailable = false
  for (const mid of def.members) {
    const entry = entryOf(mid)
    if (!entry) continue
    const item = synthItem(entry)
    if (item.installed) installedCount += 1
    if (item.updateAvailable) updateAvailable = true
    members.push(item)
  }
  return {
    id: def.id,
    name: def.name,
    category: [...def.category],
    description: def.description,
    members,
    memberCount: members.length,
    installedCount,
    updateAvailable,
  }
}

// ── 遮蔽剧本（可注入；缺省空数组）──
//
// 未公开的设计文档 §8 第 7 条「剧本注入 shadowed」：e2e 经 setMockShadowed 构造
// 「用户副本已过时」场景；uninstallMock 成功卸载的目标若在剧本里则同步移除
// （MarketPanel 遮蔽提示条「清理用户副本」→ uninstall([{ id }], false)，提示条随刷新消失）。
let mockShadowed: ShadowedInfo[] = []

/** 注入 market/list 的 shadowed 剧本值（深拷贝存入；传 [] 还原缺省基线） */
export function setMockShadowed(list: ShadowedInfo[]): void {
  mockShadowed = JSON.parse(JSON.stringify(list))
}

export function listMock(_params?: any): MarketList {
  return {
    schemaVersion: 1,
    indexName: 'melon-official-mock-index',
    updatedAt: '2026-12-01T08:00:00Z',
    indexUrl: 'http://127.0.0.1:8080/market/index.json',
    shadowed: JSON.parse(JSON.stringify(mockShadowed)),
    plugins: MOCK_ENTRIES.map((e) => JSON.parse(JSON.stringify(synthItem(e)))),
    bundles: MOCK_BUNDLES.map((b) => JSON.parse(JSON.stringify(synthBundle(b)))),
  }
}

export function infoMock(params: any) {
  const entry = entryOf(params?.id)
  if (!entry) {
    return { error: { code: -32072, message: `PluginNotFound: 市场索引中没有插件 ${params?.id}` } }
  }
  return {
    ...JSON.parse(JSON.stringify(synthItem(entry))),
    versions: JSON.parse(JSON.stringify(entry.versions)),
  }
}

// ── market/plan（只读，无副作用）──

function computeDependents(targetIds: Set<string>, installedMap: Record<string, PluginInfo>): MarketPlanDependent[] {
  const dependents: MarketPlanDependent[] = []
  for (const [id, plugin] of Object.entries(installedMap)) {
    if (targetIds.has(id)) continue
    const entry = entryOf(id)
    const ver = entry?.versions.find((v) => v.version === plugin.version) ?? entry?.versions[0]
    const deps = new Set<string>()
    for (const d of ver?.dependencies ?? []) {
      if (targetIds.has(d.id)) deps.add(d.id)
    }
    if (deps.size > 0) {
      dependents.push({ id, dependsOn: [...deps] })
    }
  }
  return dependents
}

export function planMock(params: any): MarketPlan | { error: { code: number; message: string } } {
  const targets: { id: string; version?: string }[] = Array.isArray(params?.targets) ? params.targets : []
  const mode: 'install' | 'update' | 'uninstall' = params?.mode ?? 'install'
  if (targets.length === 0) {
    return { error: { code: -32602, message: 'targets 不能为空' } }
  }

  const installedMap = getMockPlugins()
  const items: MarketPlan['items'] = []
  const missing: MarketPlan['missing'] = []

  if (mode === 'uninstall') {
    const targetSet = new Set(targets.map((t) => t.id))
    return {
      items: [],
      missing: [],
      dependents: computeDependents(targetSet, installedMap),
    }
  }

  const plannedIds = new Set<string>()
  const queue: { id: string; version?: string; origin: 'target' | 'dependency'; requiredBy?: string }[] =
    targets.map((t) => ({ id: t.id, version: t.version, origin: 'target' }))

  while (queue.length > 0) {
    const cur = queue.shift()!
    if (cur.origin === 'dependency' && cur.id.startsWith('#core-')) continue
    if (cur.origin === 'dependency' && installedMap[cur.id]) continue
    if (plannedIds.has(cur.id)) continue

    const entry = entryOf(cur.id)
    if (!entry) {
      missing.push({ id: cur.id, requiredBy: cur.requiredBy ? [cur.requiredBy] : [] })
      continue
    }
    const item = synthItem(entry)
    const chosenVersion = cur.version ?? item.installableVersion
    const verDef = chosenVersion ? entry.versions.find((v) => v.version === chosenVersion) : undefined
    if (!verDef || !verDef.compatible) {
      missing.push({ id: cur.id, requiredBy: cur.requiredBy ? [cur.requiredBy] : [] })
      continue
    }
    const p = installedMap[cur.id]
    const action: 'install' | 'update' | 'none' = !p
      ? 'install'
      : p.version === verDef.version
        ? 'none'
        : 'update'
    plannedIds.add(cur.id)
    items.push({
      id: cur.id,
      version: verDef.version,
      action,
      origin: cur.origin,
      running: p?.state === 'Running',
      size: verDef.artifacts[0]?.size,
    })
    for (const dep of verDef.dependencies ?? []) {
      queue.push({ id: dep.id, version: dep.version, origin: 'dependency', requiredBy: cur.id })
    }
  }

  return { items, missing, dependents: [] }
}

// ── market/install / market/update / market/cancelInstall / market/uninstall ──

type ProgressCallback = (p: InstallProgress) => void
const progressCallbacks = new Set<ProgressCallback>()

/** 订阅 Mock 安装进度（mock/index.ts 桥接到 market/onProgress 通知） */
export function subscribeMockMarketProgress(cb: ProgressCallback): () => void {
  progressCallbacks.add(cb)
  return () => progressCallbacks.delete(cb)
}

function emitProgress(p: InstallProgress): void {
  for (const cb of progressCallbacks) cb(JSON.parse(JSON.stringify(p)))
}

interface MockInstallHandle {
  installId: string
  /** 本事务涉及的目标 id（同 id 重复安装 -32078 的判据） */
  targets: Set<string>
  timers: ReturnType<typeof setTimeout>[]
  cancelled: boolean
  /** getInstallStatus 快照（终态保留；后端 LRU 32 条，mock 不设上限） */
  last: InstallProgress | null
}

let installCounter = 0
/** 进行中（installId → handle） */
const activeInstalls = new Map<string, MockInstallHandle>()
/** 最近完成（getInstallStatus 查询源） */
const recentInstalls = new Map<string, MockInstallHandle>()

/** 剧本步长（ms）：downloading×3 → verifying → extracting → installing →（upsert）→ done */
const STEP_MS = 200

/** err 形状 helper（mockCall 约定：reject 而非 resolve error 对象） */
function err(code: number, message: string, data?: any) {
  return { error: data !== undefined ? { code, message, data } : { code, message } }
}

function scheduleInstallTask(resolved: { id: string; version: string; entry: MockEntryDef }[]): {
  installId: string
} {
  const installId = `mock-install-${++installCounter}`
  const handle: MockInstallHandle = {
    installId,
    targets: new Set(resolved.map((r) => r.id)),
    timers: [],
    cancelled: false,
    last: null,
  }
  activeInstalls.set(installId, handle)

  let delay = 0
  let aborted = false
  const push = (fn: () => void): void => {
    handle.timers.push(setTimeout(fn, delay))
    delay += STEP_MS
  }
  const emitFor = (
    r: { id: string },
    phase: MarketPhase,
    extra?: Partial<InstallProgress>,
  ): void => {
    if (aborted || handle.cancelled) return
    const p: InstallProgress = {
      installId,
      id: r.id,
      phase,
      position: 1,
      count: resolved.length,
      ...extra,
    }
    handle.last = p
    emitProgress(p)
  }

  for (let i = 0; i < resolved.length; i++) {
    const r = resolved[i]
    const position = i + 1
    const artifact = r.entry.versions.find((v) => v.version === r.version)?.artifacts[0]
    const total = artifact?.size ?? 1_048_576
    const base = { position, count: resolved.length }

    const ratios = [0.25, 0.6, 1]
    for (let k = 0; k < ratios.length; k++) {
      const ratio = ratios[k]
      push(() => {
        if (aborted || handle.cancelled) return
        emitFor(r, 'downloading', { ...base, downloaded: Math.round(total * ratio), total })
        // 失败剧本：首个 downloading 拍后按 -32074 ChecksumMismatch 终止（整组不落位）
        if (r.id.endsWith('-fail')) {
          aborted = true
          const p: InstallProgress = {
            installId,
            id: r.id,
            phase: 'error',
            error: { code: -32074, message: 'ChecksumMismatch: 工件 sha256 校验失败（fail 剧本）' },
          }
          handle.last = p
          finishHandle(handle)
          emitProgress(p)
        }
      })
      if (r.id.endsWith('-fail')) break
    }
    if (r.id.endsWith('-fail')) break

    push(() => emitFor(r, 'verifying', base))
    push(() => emitFor(r, 'extracting', base))
    push(() => emitFor(r, 'installing', base))
  }

  if (!resolved.some((r) => r.id.endsWith('-fail'))) {
    push(() => {
      if (aborted || handle.cancelled) return
      const current = getMockPlugins()
      for (const r of resolved) {
        const existing: PluginInfo | undefined = current[r.id]
        const verDef = r.entry.versions.find((v) => v.version === r.version)
        const baseInfo: PluginInfo = existing
          ? { ...JSON.parse(JSON.stringify(existing)), version: r.version, state: 'Running' }
          : {
              id: r.id,
              state: 'Running',
              name: r.entry.name,
              version: r.version,
              description: r.entry.description,
              type: 'plugin-stdio',
              enabled: true,
              category: [...r.entry.category],
              attributes: {},
              provides: verDef?.provides ?? { requests: [], notifications: [] },
              requires: verDef?.requires ?? [],
            }
        upsertMockPlugin({ ...baseInfo, installSource: 'market', managed: true })
      }
    })
    push(() => {
      if (aborted || handle.cancelled) return
      const p: InstallProgress = {
        installId,
        id: resolved[resolved.length - 1].id,
        phase: 'done',
        versions: resolved.map((r) => ({ id: r.id, version: r.version })),
      }
      handle.last = p
      finishHandle(handle)
      emitProgress(p)
    })
  }

  return { installId }
}

export function installMock(params: any) {
  const targets: { id: string; version?: string }[] = Array.isArray(params?.targets) ? params.targets : []
  if (targets.length === 0) return err(-32602, 'targets 不能为空')

  const resolved: { id: string; version: string; entry: MockEntryDef }[] = []
  for (const t of targets) {
    const entry = entryOf(t.id)
    if (!entry) return err(-32072, `市场索引中没有插件: ${t.id}`)
    for (const h of activeInstalls.values()) {
      if (h.targets.has(t.id)) return err(-32078, `InstallBusy: ${t.id} 有安装任务进行中`)
    }
    const item = synthItem(entry)
    if (!item.compatible) {
      return err(
        -32073,
        `IncompatibleHost: ${item.incompatibilityReason}（可配 [plugin.override.<${t.id}>].ignore_engines = true 越过）`,
      )
    }
    const version = t.version ?? item.installableVersion ?? item.latestVersion
    if (!entry.versions.some((v) => v.version === version)) {
      return err(-32072, `市场索引中没有 ${t.id} 的版本 ${version}`)
    }
    resolved.push({ id: t.id, version, entry })
  }

  return scheduleInstallTask(resolved)
}

export function updateMock(params: any) {
  const targets: { id: string; version?: string }[] = Array.isArray(params?.targets) ? params.targets : []
  if (targets.length === 0) return err(-32602, 'targets 不能为空')

  const installedMap = getMockPlugins()
  const resolved: { id: string; version: string; entry: MockEntryDef }[] = []
  for (const t of targets) {
    const entry = entryOf(t.id)
    if (!entry) return err(-32072, `市场索引中没有插件: ${t.id}`)
    for (const h of activeInstalls.values()) {
      if (h.targets.has(t.id)) return err(-32078, `InstallBusy: ${t.id} 有安装任务进行中`)
    }
    const installed = installedMap[t.id]
    if (!installed) return err(-32602, `插件尚未安装，无法更新: ${t.id}`)
    const item = synthItem(entry)
    if (!item.compatible) {
      return err(-32073, `IncompatibleHost: ${item.incompatibilityReason}`)
    }
    const version = t.version ?? item.installableVersion ?? item.latestVersion
    if (compareVersions(version, installed.version) <= 0) {
      return err(-32602, `插件 ${t.id} 已是最新或没有更高的可装版本`)
    }
    resolved.push({ id: t.id, version, entry })
  }

  return scheduleInstallTask(resolved)
}

/** market/uninstall 调用记录（append-only；e2e/单测断言 targets 与 purgeConfig 传递） */
export interface MockUninstallCall {
  targets: { id: string }[]
  purgeConfig: boolean
}

const uninstallCalls: MockUninstallCall[] = []

/** 读取 market/uninstall 调用记录（深拷贝；api 层序列化 `purgeConfig: purgeConfig === true`，缺省 false） */
export function getMockUninstallCalls(): MockUninstallCall[] {
  return JSON.parse(JSON.stringify(uninstallCalls))
}

export function uninstallMock(params: any) {
  const targets: { id: string }[] = Array.isArray(params?.targets) ? params.targets : []
  if (targets.length === 0) return err(-32602, 'targets 不能为空')
  // 记录调用参数（含 purgeConfig 传递；空 targets 的无效调用不记）
  uninstallCalls.push({
    targets: targets.map((t) => ({ id: t.id })),
    purgeConfig: params?.purgeConfig === true,
  })

  const installedMap = getMockPlugins()
  const targetSet = new Set(targets.map((t) => t.id))

  for (const t of targets) {
    for (const h of activeInstalls.values()) {
      if (h.targets.has(t.id)) return err(-32078, `InstallBusy: ${t.id} 有安装任务进行中`)
    }
    const p = installedMap[t.id]
    if (p && p.installSource !== 'market' && p.installSource !== 'manual') {
      return err(-32076, `PackageInvalid: 随主程序分发的插件不可经市场删除: ${t.id}`)
    }
  }

  const dependents = computeDependents(targetSet, installedMap)
  if (dependents.length > 0) {
    return err(-32077, 'DependenciesMissing: 存在依赖方插件', { dependents })
  }

  for (const t of targets) {
    removeMockPlugin(t.id)
  }
  // 清理用户副本联动：卸载成功的目标若在遮蔽剧本里则移除，下次 market/list 提示条消失
  mockShadowed = mockShadowed.filter((s) => !targetSet.has(s.id))
  return {}
}

export function cancelInstallMock(params: any) {
  const installId = params?.installId
  const handle = activeInstalls.get(installId)
  if (!handle) return {}
  // 仅 downloading 阶段（或首拍尚未发出）可取消；后续阶段幂等忽略
  if (handle.last && handle.last.phase !== 'downloading') {
    return {}
  }
  handle.cancelled = true
  const id = handle.last?.id ?? [...handle.targets][0] ?? ''
  const p: InstallProgress = { installId, id, phase: 'cancelled' }
  handle.last = p
  finishHandle(handle)
  emitProgress(p)
  return {}
}

/** 剧本终态收尾：移出进行中表、清剩余定时器、转入最近完成表（getInstallStatus 可查） */
function finishHandle(handle: MockInstallHandle): void {
  activeInstalls.delete(handle.installId)
  for (const t of handle.timers) clearTimeout(t)
  handle.timers = []
  recentInstalls.set(handle.installId, handle)
}

export function getInstallStatusMock(params: any): InstallProgress | null {
  const installId = params?.installId
  const active = activeInstalls.get(installId)
  if (active) return active.last ? JSON.parse(JSON.stringify(active.last)) : null
  const recent = recentInstalls.get(installId)
  return recent?.last ? JSON.parse(JSON.stringify(recent.last)) : null
}
