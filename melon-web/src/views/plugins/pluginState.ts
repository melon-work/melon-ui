// 插件状态徽标映射（PluginsView / PluginDetailView 共用）。
// state 为后端 PluginState Debug 串（Running/Stopped/Error...）、"Unloaded"，
// 或未装载伪状态："Conflict"（ID 冲突）/ "Unsatisfied"（发现期被拒，无法装载）。

/** Running 绿 / Stopped·Unloaded 灰 / Error 红 / Starting·Restarting 等过渡态 黄 */
export function stateClass(state: string): string {
  if (state === 'Running') return 'running'
  if (state.startsWith('Error')) return 'error'
  if (isNotLoaded(state)) return 'error'
  if (state === 'Stopped' || state === 'Unloaded') return 'stopped'
  return 'transitioning'
}

export function stateLabel(state: string): string {
  const map: Record<string, string> = {
    Running: '运行中',
    Stopped: '已停止',
    Starting: '启动中',
    Restarting: '重启中',
  }
  if (map[state]) return map[state]
  if (state === 'Conflict') return 'ID 冲突'
  if (state === 'Unsatisfied') return '无法装载'
  if (state.startsWith('Error')) return '错误'
  return state
}

/** 未装载伪状态（Conflict / Unsatisfied）：条目未经注册，没有生命周期操作面 */
export function isNotLoaded(state: string): boolean {
  return state === 'Conflict' || state === 'Unsatisfied'
}
