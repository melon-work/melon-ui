// 审批即授权 pattern 前端预览（镜像后端 handlers.rs derive_rule_pattern）：
// best-effort——argsSummary 是 args 的 JSON 摘要（>500 字符会截断，解析失败
// 回退工具级文案；权威推导在后端 evaluate 创建期，此处仅用于审批卡确认预览）

export function previewRulePattern(tool: string, argsSummary: string): string {
  let args: any = null
  try {
    args = JSON.parse(argsSummary)
  } catch {
    /* 截断/非 JSON——回退工具级 */
  }
  if (tool === 'bash') {
    const first = String(args?.command ?? '').split(/\s+/).filter(Boolean)[0] ?? ''
    return first ? `${first} *` : '（工具级——该工具所有调用）'
  }
  const path = String(args?.path ?? '')
  if (path) return path
  return '（工具级——该工具所有调用）'
}
