// water 工具注册表面板 composable —— 模块级单例（与 useWaterAgents 同范式）
//
// 职责：
// - tools/status 治理面全量拉取（实现条目含被替代/被禁——贡献化第二批；
//   面板不再直用 tools/list 有效面投影）
// - custom 组维护：后端只提供整组 upsert（tools/register）与整组清空（tools/unregister），
//   新增/编辑/删除单条 = 本地改数组后整组重发（saveCustom 语义）
// - 按实现条目开关（tools/setDisabled；胜者被禁链上下一个顶上）
// - 错误不吞：throw 给调用方（View/Dialog 层统一 pushNotification）
// - onMounted 惰性加载一次性守卫（多组件共享单例不重复拉取）

import { computed, getCurrentInstance, onMounted, ref } from 'vue'
import { waterApi, type ToolDescriptor, type ToolImplInfo } from '@/api/water'

// ── 模块级单例状态 ──

const impls = ref<ToolImplInfo[]>([])
const loading = ref(false)

async function refresh(): Promise<void> {
  loading.value = true
  try {
    const r = await waterApi.toolsStatus()
    impls.value = r.impls ?? []
  } finally {
    loading.value = false
  }
}

/** custom 组条目（动态通道 source == 'custom'；面板侧唯一可 CRUD 来源） */
const customTools = computed(() =>
  impls.value.filter((t) => !t.isStatic && t.source === 'custom'),
)

/** 按实现条目开关（仅静态通道条目；胜者被禁 → 链上下一个自动顶上） */
async function setDisabled(name: string, contributor: string, disabled: boolean): Promise<void> {
  await waterApi.toolsSetDisabled({ name, contributor, disabled })
  await refresh()
}

/**
 * 自定义工具整组注册（upsert 语义）：新增/编辑/删除单条后，本地维护
 * customTools 数组并整组重发（后端 -32126 校验：custom_ 前缀 / execution
 * 必填 / target 白名单 / risk 一律 c 级 / parametersSchema.type == 'object'）。
 */
async function saveCustom(list: ToolDescriptor[]): Promise<void> {
  // 删到最后一条时整组为空——后端 register 拒空列表，改走 unregister（语义等价）
  if (list.length === 0) {
    await clearCustom()
    return
  }
  await waterApi.toolsRegisterCustom(list)
  await refresh()
}

/** 清空整组自定义工具（tools/unregister {source:'custom'}） */
async function clearCustom(): Promise<void> {
  await waterApi.toolsUnregisterCustom()
  await refresh()
}

// ── 组合式入口 ──

// 惰性加载一次性守卫：首个消费组件挂载时自动 refresh
let lazyLoaded = false

export function useWaterTools() {
  if (!lazyLoaded && getCurrentInstance()) {
    lazyLoaded = true
    onMounted(() => {
      void refresh()
    })
  }
  return {
    impls, loading,
    customTools,
    refresh, saveCustom, clearCustom, setDisabled,
  }
}
