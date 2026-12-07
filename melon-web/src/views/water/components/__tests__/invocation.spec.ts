import { describe, expect, it } from 'vitest'
import { describeInvocation } from '../invocation'

describe('describeInvocation', () => {
  it('普通工具与 task_output 都归为 Tool', () => {
    expect(describeInvocation('read', { path: 'a.ts' })).toEqual({
      kind: 'tool', label: 'Tool', icon: '⚙', name: 'read', summary: '',
    })
    expect(describeInvocation('task_output', { taskId: 't1' }).kind).toBe('tool')
  })

  it('skill_use 使用 args.name 作为技能名', () => {
    expect(describeInvocation('skill_use', { name: 'pdf' })).toEqual({
      kind: 'skill', label: 'Skill', icon: '✦', name: 'pdf', summary: '',
    })
  })

  it('task 使用 args.type 与 args.task 展示 Agent 和任务摘要', () => {
    expect(describeInvocation('task', { type: 'explore', task: '扫描会话模块' })).toEqual({
      kind: 'agent', label: 'Agent', icon: '◆', name: 'explore', summary: '扫描会话模块',
    })
  })

  it('缺省或非字符串参数回退到工具 ID，不抛异常', () => {
    expect(describeInvocation('skill_use', { name: 7 }).name).toBe('skill_use')
    expect(describeInvocation('task', { type: null, task: false })).toEqual({
      kind: 'agent', label: 'Agent', icon: '◆', name: 'task', summary: '',
    })
  })

  it('task_resume 归为 Agent：名称固定「续作」（目标子会话在 args.sessionId），摘要取任务', () => {
    expect(describeInvocation('task_resume', { sessionId: 'sub-1', task: '按审查意见返工' })).toEqual({
      kind: 'agent', label: 'Agent', icon: '◆', name: '续作', summary: '按审查意见返工',
    })
    expect(describeInvocation('task_resume', {}).name).toBe('续作')
  })
})
