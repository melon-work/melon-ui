// trace-parser —— trace-jump 核心（未公开的设计文档 §1）
//
// 单一解析器服务三个渲染点（终端 / 输出 / 测试失败详情）：
//   findTraceMatches  纯函数，文本 → TraceMatch[]（Mock 模式同样生效）
//   resolveTraceTarget  相对路径依序 join(root, path) + fs/stat 存在性校验
//   jumpToTrace  跳转唯一出口：统一走 open-file intent（ProblemsView 现行链路）
//
// 跳转链路：jumpToTrace → emitCmdAction('open-file') → useCommandRegistry.executeCommand
// → resolveIntent → view-action → useModelManager.openEditorTab → EditorView reveal。

import { fsApi } from '@/api/fs'
import { emitCmdAction } from '@/composables/useEventBus'

export interface TraceMatch {
  /** 原样捕获的路径文本（相对或绝对） */
  path: string
  line: number
  column?: number
  /** 在源文本中的字符区间 [start, end)（覆盖整个正则匹配，含锚文本） */
  start: number
  end: number
}

export interface ResolvedTrace {
  filePath: string
  lineNumber: number
  column: number
}

// 模式表（有序，先命中先赢）：按 1→4 顺序扫描，命中区间与已接受区间重叠时让位（区间去重）。
// 模式 1-3 有上下文锚（panicked at / --> / at），可信度高直接放行；
// 模式 4 为通用兜底，必须过扩展名白名单（example.com:80 的 com、localhost:5173 的
// 裸主机名、12:34:56 的纯数字都被拒掉）。
const PATTERNS: Array<{ re: RegExp; groups: [number, number, number?] }> = [
  // 1. Rust panic（含 new panic 格式行尾冒号容忍）
  { re: /panicked at (.+?):(\d+):(\d+)/g, groups: [1, 2, 3] },
  // 2. rustc/cargo 诊断箭头：  --> src/main.rs:2:5
  { re: /--> (.+?):(\d+):(\d+)/g, groups: [1, 2, 3] },
  // 3. JS/TS 栈：  at fn (file.ts:12:34)  /  at file.ts:12:34
  { re: /at (?:\S+ )?\(?([^():\s]+?):(\d+):(\d+)\)?/g, groups: [1, 2, 3] },
  // 4. 通用兜底： file.ext:line[:col]（扩展名白名单门控）
  { re: /((?:[A-Za-z]:)?[\w.\-\\/]*[\w.\-]+\.[A-Za-z]\w*):(\d+)(?::(\d+))?/g, groups: [1, 2, 3] },
]

const SOURCE_EXTENSIONS = new Set([
  'rs', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte',
  'py', 'c', 'h', 'cpp', 'hpp', 'cc', 'cxx', 'go', 'java', 'rb', 'php',
  'toml', 'json', 'yaml', 'yml', 'html', 'css', 'scss', 'md',
])

/** 区间 [aStart,aEnd) 与 [bStart,bEnd) 是否重叠 */
function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd
}

/** 提取路径扩展名（小写）；无扩展名返回 null */
function extensionOf(path: string): string | null {
  const dot = path.lastIndexOf('.')
  if (dot < 0 || dot === path.length - 1) return null
  return path.slice(dot + 1).toLowerCase()
}

/**
 * 解析文本中的 trace 位置引用。
 * 按 PATTERNS 顺序扫描（先命中先赢），后序模式命中区间与已接受区间重叠时让位，
 * 模式 4（兜底）额外要求扩展名在 SOURCE_EXTENSIONS 白名单内。
 * 结果按 start 升序返回。
 */
export function findTraceMatches(text: string): TraceMatch[] {
  const accepted: TraceMatch[] = []

  for (let p = 0; p < PATTERNS.length; p++) {
    const { re, groups } = PATTERNS[p]
    const isFallback = p === PATTERNS.length - 1
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        // 防空匹配死循环（理论上各模式均要求非空，保险处理）
        re.lastIndex++
        continue
      }
      const path = m[groups[0]]
      if (!path) continue
      // 兜底模式：扩展名白名单门控
      if (isFallback) {
        const ext = extensionOf(path)
        if (!ext || !SOURCE_EXTENSIONS.has(ext)) continue
      }
      const start = m.index
      const end = m.index + m[0].length
      // 区间去重：与已接受的（更可信模式的）命中重叠时让位
      if (accepted.some((t) => overlaps(start, end, t.start, t.end))) continue

      const column = groups[2] !== undefined && m[groups[2]] !== undefined
        ? Number(m[groups[2]])
        : undefined
      accepted.push({
        path,
        line: Number(m[groups[1]]),
        ...(column !== undefined ? { column } : {}),
        start,
        end,
      })
    }
  }

  return accepted.sort((a, b) => a.start - b.start)
}

// ── 路径解析（相对 → 绝对）──

export interface ResolveTraceOptions {
  /**
   * false 时跳过 fs/stat 存在性校验（终端 link provider 场景：激活是用户手势，
   * 直接拼路径跳转，文件不存在走 openEditorTab 的 readFile 既有错误提示，
   * 避免每行渲染都打 RPC）。默认 true（OutputView/TestView 的 stat 预校验）。
   */
  statCheck?: boolean
}

/** Windows 盘符（E:\ / E:/）或 POSIX 绝对路径（/ 开头） */
export function isAbsolutePath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('/')
}

/** 规范化分隔符：统一为 '/'（后端 PathBuf 与 mock 树均接受） */
export function normalizeSeparators(path: string): string {
  return path.replace(/\\/g, '/')
}

/** join(root, path)：root 去尾分隔符 + '/' + path 去头分隔符 */
export function joinPath(root: string, path: string): string {
  return `${root.replace(/[\\/]+$/, '')}/${path.replace(/^[\\/]+/, '')}`
}

/** stat 存在性判断：存在且非目录视为可跳转文件；stat 抛错（不存在/无权限）视为未命中 */
async function isExistingFile(path: string): Promise<boolean> {
  try {
    const s = await fsApi.stat(path)
    return !s.isDirectory
  } catch {
    return false
  }
}

/**
 * 把 TraceMatch 解析为可跳转目标：
 * - 绝对路径：规范化分隔符后（stat 校验存在才）返回；
 * - 相对路径：依序 join(root, path) + fs/stat 命中即返回；
 * - 全未命中返回 null（渲染层据此不生成链接或降级为纯文本）。
 */
export async function resolveTraceTarget(
  match: TraceMatch,
  candidateRoots: string[],
  options: ResolveTraceOptions = {},
): Promise<ResolvedTrace | null> {
  const statCheck = options.statCheck !== false
  const lineNumber = match.line
  const column = match.column ?? 1

  if (isAbsolutePath(match.path)) {
    const filePath = normalizeSeparators(match.path)
    if (!statCheck) return { filePath, lineNumber, column }
    return (await isExistingFile(filePath)) ? { filePath, lineNumber, column } : null
  }

  for (const root of candidateRoots) {
    if (!root) continue
    const filePath = joinPath(root, match.path)
    if (!statCheck) return { filePath, lineNumber, column }
    if (await isExistingFile(filePath)) return { filePath, lineNumber, column }
  }
  return null
}

// ── 跳转（唯一出口）──

/** 统一走 open-file intent（与 ProblemsView 现行跳转链路一致） */
export function jumpToTrace(t: ResolvedTrace): void {
  emitCmdAction({
    cmd: 'open-file',
    params: { filePath: t.filePath, lineNumber: t.lineNumber, column: t.column },
  })
}
