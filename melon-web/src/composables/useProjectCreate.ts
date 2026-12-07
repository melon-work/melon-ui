// ── 新建项目编排（设计 §4.2）：NewProjectDialog 与后续命令入口共用的创建流程 ──
//
// 顺序（水密）：未保存确认前置 → 后端建目录（-32013 已存在 → 询问直接打开）→
// 切换工作区（confirmed，避免重复询问）→ AI 会话（newSession → openSessionTab →
// send kickoff；openSessionTab 必须在切换之后——切换把活动 tab 置为欢迎页）。
// AI 阶段失败不回滚项目（目录已建成并打开），错误消息记入 aiError 由调用方提示。

import { workspaceApi } from '@/api/workspace'
import { fsApi } from '@/api/fs'
import { useWater } from './useWater'
import { confirmWorkspaceSwitch, switchWorkspace } from './useWorkspaceSwitch'
import { confirmDialog } from './useConfirmDialog'

export interface CreateProjectOptions {
  parentDir: string
  name: string
  gitInit: boolean
  /** 项目模板 id（P1）：空白项目不传（undefined 字段序列化时被丢弃，等效不传字段） */
  templateId?: string
  /** AI 生成模式（P2 一期）：创建后自动开 water 会话并直发 kickoff */
  ai?: {
    description: string
    planFirst: boolean
    autoApprove: boolean
  }
}

export type CreateProjectResult =
  | { status: 'cancelled' }
  | { status: 'created'; rootPath: string; existing: boolean; aiSessionId?: string; aiError?: string }

/** localStorage 键：上次新建项目使用的位置（对话框默认值） */
export const LAST_LOCATION_KEY = 'melon.newProject.lastLocation'

/**
 * rootPath 拼接：沿用 parentDir 的分隔符风格（含 `\` 且无 `/` 用 `\`，否则 `/`），
 * 只去掉末尾的同种分隔符——与后端 join_root_path 逐条一致（根目录 `/` + a → `/a`）；
 * 对话框预览行与"已存在→直接打开"路径同用此函数，保证与后端实际路径一致。
 */
export function joinProjectPath(parentDir: string, name: string): string {
  const sep = parentDir.includes('\\') && !parentDir.includes('/') ? '\\' : '/'
  const base = parentDir.replace(sep === '\\' ? /\\+$/ : /\/+$/, '')
  return `${base}${sep}${name}`
}

/** 平台标识 → kickoff 展示名（无平台信息返回空串） */
function platformLabel(platform?: string): string {
  if (platform === 'windows') return 'Windows'
  if (platform === 'linux') return 'Linux'
  if (platform === 'macos') return 'macOS'
  return ''
}

/**
 * kickoff 首条消息（纯函数，设计 §4.2）：
 * 显式点名 project-scaffold 技能——plan/orchestrator 看不到技能清单，
 * skill_use 点名加载是它们得知技能的唯一途径。
 */
export function composeKickoff(
  o: { name: string; description: string; planFirst: boolean; gitInit: boolean },
  rootPath: string,
  platform?: string,
  existing = false,
): string {
  // 首句括号内：existing 只带平台；新建带平台 + Git 说明（无平台时保留 Git 说明）
  const label = platformLabel(platform)
  let detail = ''
  if (existing) {
    detail = label
  } else {
    const parts: string[] = []
    if (label) parts.push(label)
    if (o.gitInit) parts.push('已初始化 Git 仓库')
    detail = parts.join('，')
  }
  const paren = detail ? `（${detail}）` : ''
  const firstLine = existing
    ? `我已打开现有目录「${o.name}」，路径 ${rootPath}${paren}。`
    : `我刚创建了空项目「${o.name}」，路径 ${rootPath}${paren}。`
  const secondLine = `需求：${o.description}`
  const thirdLine =
    `请先用 skill_use 加载 project-scaffold 技能，然后${existing ? '查看目录现状并' : ''}` +
    (o.planFirst
      ? '给出脚手架方案：技术选型、目录结构、关键文件清单、构建验证方式。方案确认前不要动手。'
      : '按技能流程直接搭建，完成后验证能构建。')
  return `${firstLine}\n${secondLine}\n${thirdLine}`
}

/** 平台探测（失败就省略——kickoff 不因平台查询失败而中断） */
async function getPlatformSafe(): Promise<string | undefined> {
  try {
    return await fsApi.getPlatform()
  } catch {
    return undefined
  }
}

export async function createProject(opts: CreateProjectOptions): Promise<CreateProjectResult> {
  // 名称/位置先 trim（后端同样 trim 名称）：保证"已存在→直接打开"用的拼接路径
  // 与后端实际查重的路径一致——编排为多入口共用，不依赖调用方已 trim
  const o: CreateProjectOptions = { ...opts, parentDir: opts.parentDir.trim(), name: opts.name.trim() }
  const targetRoot = joinProjectPath(o.parentDir, o.name)
  // ① 未保存确认前置（用户取消时尚未建任何东西）
  if (!(await confirmWorkspaceSwitch(targetRoot))) {
    return { status: 'cancelled' }
  }

  // ② 后端建目录；-32013（已存在）→ 询问"直接打开"；其他错误向上抛由对话框展示
  let rootPath: string
  let existing = false
  try {
    const r = await workspaceApi.createProject({
      parentDir: o.parentDir,
      name: o.name,
      gitInit: o.gitInit,
      // 空白项目时为 undefined → JSON 序列化时字段被丢弃（不传 templateId）
      templateId: o.templateId,
    })
    rootPath = r.rootPath
  } catch (err: any) {
    if (err?.code !== -32013) throw err
    const openExisting = await confirmDialog({
      title: '目录已存在',
      message: `「${o.name}」已存在于 ${o.parentDir}，是否直接打开？`,
      confirmText: '直接打开',
    })
    if (!openExisting) return { status: 'cancelled' }
    rootPath = targetRoot
    existing = true
  }

  // ③ 切换工作区（①已确认，confirmed 跳过重复询问；返回 false=取消，项目保留在磁盘）
  if (!(await switchWorkspace(rootPath, { confirmed: true }))) {
    return { status: 'cancelled' }
  }

  // ④-⑥ AI 会话（失败不回滚项目，记 aiError）
  let aiSessionId: string | undefined
  let aiError: string | undefined
  if (o.ai) {
    try {
      const water = useWater()
      water.ensureSubscribed()
      const platform = await getPlatformSafe()
      aiSessionId = await water.newSession({
        rootPath,
        title: `新建项目：${o.name}`,
        agentTarget: o.ai.planFirst ? 'water-agent:plan' : 'water-agent:code',
        posture: o.ai.autoApprove ? 'editAll' : undefined,
      })
      // 必须在 ③ 之后：切换把活动 tab 置为欢迎页，先开 tab 会被切走
      water.openSessionTab(aiSessionId)
      await water.send(aiSessionId, composeKickoff(
        { name: o.name, description: o.ai.description, planFirst: o.ai.planFirst, gitInit: o.gitInit },
        rootPath,
        platform,
        existing,
      ))
    } catch (e: any) {
      aiError = e?.message || String(e)
    }
  }

  // 记住上次位置（localStorage 不可用时静默忽略，不影响创建结果）
  try {
    localStorage.setItem(LAST_LOCATION_KEY, o.parentDir)
  } catch { /* 忽略 */ }

  return { status: 'created', rootPath, existing, aiSessionId, aiError }
}
