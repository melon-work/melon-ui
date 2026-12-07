// 输出面板历史回放通道（D12-2 P1 欠账接线）
//
// 点击任务面板运行历史条目时，经 taskApi.getOutput 拉取 #core-task 内存
// 输出缓冲（256KB 截尾）组装成回放行，写入本模块级状态；OutputView 挂载时
// 订阅消费。请求可能先于 OutputView 挂载到达（输出面板刚被打开），故
// onOutputReplay 订阅时补偿消费积压请求。
import { reactive, watch } from 'vue'

export interface ReplayLine {
  text: string
  stream: 'stdout' | 'stderr' | 'info'
  taskId?: string
}

const state = reactive({
  /** 待回放行 + 递增序号（序号变化即触发消费） */
  lines: null as ReplayLine[] | null,
  version: 0,
})

/** 请求输出面板回放（TasksView 点击历史条目时调用；version++ 触发订阅方消费） */
export function requestOutputReplay(lines: ReplayLine[]): void {
  state.lines = lines
  state.version++
}

/**
 * 订阅输出回放（OutputView onMounted 调用，返回退订函数）。
 * 订阅时若有积压请求（OutputView 挂载晚于请求）立即补偿消费。
 */
export function onOutputReplay(handler: (lines: ReplayLine[]) => void): () => void {
  const stop = watch(
    () => state.version,
    () => {
      const lines = state.lines
      state.lines = null
      if (lines && lines.length > 0) handler(lines)
    },
  )
  const pending = state.lines
  if (pending) {
    state.lines = null
    if (pending.length > 0) handler(pending)
  }
  return stop
}
