// water 记忆面板 composable —— 模块级单例（与 useWaterLlm 同范式）
//
// 职责：
// - entries 列表刷新（memory/list，按当前工作区 rootPath——与 useWater.sessionList 同源）
// - 写入/编辑/删除：成功后 refresh 保持列表权威；覆写语义（updated=true）回传给
//   Dialog 层做"已覆写同标题记忆"提示
// - 错误不吞：全部 throw 给调用方（View/Dialog 层统一 pushNotification）
// - onMounted 惰性加载一次性守卫（多组件共享单例不重复拉取）

import { getCurrentInstance, onMounted, ref, watch } from 'vue'
import { waterApi, type MemoryEntry, type MemoryType } from '@/api/water'
import { useWater } from './useWater'

// ── 模块级单例状态 ──

const entries = ref<MemoryEntry[]>([])
const loading = ref(false)

/** 面板数据源根（工作会话模式）：跟随当前活跃会话的主目录（无目录会话=空串，
 *  仅用户级条目）；无活跃会话回落当前工作区 */
const { panelRoot } = useWater()

async function refresh(): Promise<void> {
  // 空根（无目录会话/未开工作区）照拉：后端 root="" 仅跳过 project 域，
  // 用户级（user/feedback/reference）条目任何形态下可见
  loading.value = true
  try {
    const r = await waterApi.memoryList(panelRoot.value)
    entries.value = r.entries ?? []
  } finally {
    loading.value = false
  }
}

/** 写入（新增或命中同 type+title 覆写）；返回 updated 供调用方提示覆写 */
async function save(p: { type: MemoryType; title: string; content: string }): Promise<boolean> {
  const r = await waterApi.memoryWrite({ rootPath: panelRoot.value, ...p })
  await refresh()
  return r.updated
}

/** 编辑：只改 title/content（type 不可改——改 type 走删除重写） */
async function update(id: string, p: { title?: string; content?: string }): Promise<void> {
  await waterApi.memoryUpdate({ rootPath: panelRoot.value, id, ...p })
  await refresh()
}

async function remove(id: string): Promise<void> {
  await waterApi.memoryDelete({ rootPath: panelRoot.value, id })
  await refresh()
}

// 活跃会话/工作区切换后自动重拉（记忆按项目目录隔离；清空时 refresh 内部短路保持空列表）
watch(panelRoot, () => {
  void refresh()
})

// ── 组合式入口 ──

// 惰性加载一次性守卫：首个消费组件挂载时自动 refresh
let lazyLoaded = false

export function useWaterMemory() {
  if (!lazyLoaded && getCurrentInstance()) {
    lazyLoaded = true
    onMounted(() => {
      void refresh()
    })
  }
  return {
    entries, loading, rootPath: panelRoot,
    refresh, save, update, remove,
  }
}
