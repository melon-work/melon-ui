// water agent 注册表面板 composable —— 模块级单例（与 useWaterLlm 同范式）
//
// 职责：
// - agent/list 拉取（#water-agent 贡献定义聚合；root 可选——工作会话模式下
//   附加项目域 .water/agents 条目，会话切换根时由调用方带根重拉）
// - 只读面板：agent/unregister 不存在，无任何写操作
// - 错误不吞：throw 给调用方（View 层统一 pushNotification）
// - onMounted 惰性加载一次性守卫（多组件共享单例不重复拉取）

import { getCurrentInstance, onMounted, ref } from 'vue'
import { waterApi, type AgentDefinition } from '@/api/water'

// ── 模块级单例状态 ──

const agents = ref<AgentDefinition[]>([])
const loading = ref(false)

/** 刷新；root 可选（项目域附加条目——按当前会话根拉取） */
async function refresh(root?: string): Promise<void> {
  loading.value = true
  try {
    const r = await waterApi.agentList(root)
    agents.value = r.agents ?? []
  } finally {
    loading.value = false
  }
}

// ── 组合式入口 ──

// 惰性加载一次性守卫：首个消费组件挂载时自动 refresh
let lazyLoaded = false

export function useWaterAgents() {
  if (!lazyLoaded && getCurrentInstance()) {
    lazyLoaded = true
    onMounted(() => {
      void refresh()
    })
  }
  return {
    agents, loading,
    refresh,
  }
}
