export type InvocationKind = 'tool' | 'skill' | 'agent'

export interface InvocationView {
  kind: InvocationKind
  label: 'Tool' | 'Skill' | 'Agent'
  icon: '⚙' | '✦' | '◆'
  name: string
  summary: string
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function describeInvocation(
  tool: string,
  args: Record<string, unknown>,
): InvocationView {
  if (tool === 'skill_use') {
    return { kind: 'skill', label: 'Skill', icon: '✦', name: text(args.name) || tool, summary: '' }
  }
  if (tool === 'task') {
    return {
      kind: 'agent', label: 'Agent', icon: '◆',
      name: text(args.type) || tool, summary: text(args.task),
    }
  }
  // 续作（task_resume，M3）：没有 type 参数——目标子会话由 args.sessionId 给出，名称固定「续作」
  if (tool === 'task_resume') {
    return {
      kind: 'agent', label: 'Agent', icon: '◆',
      name: '续作', summary: text(args.task),
    }
  }
  return { kind: 'tool', label: 'Tool', icon: '⚙', name: tool, summary: '' }
}
