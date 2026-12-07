// MCP server 表单共享工具：WaterMcpView 新增表单 + WaterMcpDetailView 编辑表单
// 共用（字段/解析/校验单点维护，防两份表单语义漂移）。
// 形状对齐 wire 契约 McpServerInput（api/water.ts）与后端 ServerConfig。
import type { McpServerConfigEcho, McpServerInput } from '@/api/water'

/** 表单态（textarea 文本域；args/env/headers 均按行解析） */
export interface McpFormState {
  id: string
  command: string
  args: string
  env: string
  cwd: string
  url: string
  headers: string
}

export function emptyMcpForm(): McpFormState {
  return { id: '', command: '', args: '', env: '', cwd: '', url: '', headers: '' }
}

/** 参数/环境变量行文本 → 表单态（编辑表单回填用） */
export function mcpFormFromConfig(id: string, c?: McpServerConfigEcho | null): McpFormState {
  return {
    id,
    command: c?.command ?? '',
    args: (c?.args ?? []).join('\n'),
    env: Object.entries(c?.env ?? {}).map(([k, v]) => `${k}=${v}`).join('\n'),
    cwd: c?.cwd ?? '',
    url: c?.url ?? '',
    headers: '', // headers 明文不回显——编辑留空=不修改（后端 update 沿用已存）
  }
}

/** 按行解析（路径含空格无需引号——逐行即逐参数）；空白行剔除 */
export function parseLines(text: string): string[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean)
}

/** 环境变量按行解析 KEY=VALUE（取首个等号；值可含空格与等号） */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of parseLines(text)) {
    const eq = line.indexOf('=')
    if (eq > 0) out[line.slice(0, eq).trim()] = line.slice(eq + 1)
  }
  return out
}

/** http 请求头按行解析（KEY: VALUE，取首个冒号） */
export function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of parseLines(text)) {
    const colon = line.indexOf(':')
    if (colon > 0) out[line.slice(0, colon).trim()] = line.slice(colon + 1).trim()
  }
  return out
}

/** 传输字段校验（url 与 command 二选一）：返回错误文案，空串=通过 */
export function validateTransport(f: Pick<McpFormState, 'url' | 'command'>): string {
  if (!f.url && !f.command) return 'URL 与命令必填其一（http 远程 / stdio 本地）'
  if (f.url && f.command) return 'URL 与命令只能填其一'
  return ''
}

/** 表单 → RPC payload：http 分支带 headers；stdio 分支带 args/env/cwd（空 cwd 不出键） */
export function buildMcpPayload(f: McpFormState): McpServerInput {
  return f.url
    ? { id: f.id, url: f.url, headers: parseHeaders(f.headers) }
    : {
        id: f.id,
        command: f.command,
        args: parseLines(f.args),
        env: parseEnv(f.env),
        cwd: f.cwd || undefined,
      }
}
