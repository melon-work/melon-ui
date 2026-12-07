// water LLM 配置 composable —— 模块级单例（与 useUsers 同范式）
//
// 职责：
// - refresh 聚合三源：llm/listProviders（#water-llm）+ llm/config/get（#water-llm）
//   + water/config/get（#water-agent，defaultModel 等行为参数所在）
// - provider CRUD：成功后 refresh（configured 徽标联动）
// - credentialSet：write-only（密钥永不回读），成功后 refresh 刷 configured
// - saveDefaultModel：water/config/set 是整文件覆盖语义，必须读-改-写合并
//   （丢字段会清掉 subagentModel/contextWindow 等——单测覆盖）
// - 错误不吞：全部 throw 给调用方（View/Dialog 层统一 toast）
// - onMounted 惰性加载一次性守卫（多组件共享单例不重复拉取）

import { getCurrentInstance, onMounted, ref } from 'vue'
import {
  waterApi,
  type LlmProvider,
  type ProviderInput,
  type WaterLlmConfig,
  type CredentialTestResult,
  type ModelFetchInput,
  type ModelLimitSuggestion,
  type ModelOption,
  type ProviderPreset,
} from '@/api/water'

// ── 模块级单例状态 ──

const providers = ref<LlmProvider[]>([])
const loading = ref(false)
/** llm/listModels 静态登记表（会话模型下拉 / 全局参数 datalist 共享源）：
 *  随 refresh 一并拉取——provider 增删改后自动联动，视图不再各自挂载时一次性拉
 *  （旧实现两下拉各自 onMounted 拉一次，保存供应商后不重开面板永远陈旧） */
const modelOptions = ref<ModelOption[]>([])
/** llm 域配置（auxiliaryModel/timeouts，#water-llm） */
const llmConfig = ref<WaterLlmConfig>({})
/** agent 域配置（defaultModel/subagentModel/contextWindow 等，#water-agent 整文件） */
const agentConfig = ref<Record<string, any>>({})
/** 行内操作防重复提交：键 `${action}:${id}` */
const opPending = ref<Record<string, boolean>>({})
/** 连通性测试结果：成功 CredentialTestResult / 失败 { error } */
const testResults = ref<Record<string, CredentialTestResult | { error: string }>>({})

async function refresh(): Promise<void> {
  loading.value = true
  try {
    // 三源并行；agent 配置失败不阻断 provider 列表（全局参数区降级为只读空值）；
    // 模型表失败同样降级（下拉回退当前模型，不阻断配置页）
    const [providerList, cfg, agent, models] = await Promise.all([
      waterApi.listProviders(),
      waterApi.llmConfigGet(),
      waterApi.configGet().catch(() => null),
      waterApi.listModels().catch(() => null),
    ])
    providers.value = providerList
    llmConfig.value = cfg ?? {}
    agentConfig.value = (agent as Record<string, any>) ?? {}
    if (models) modelOptions.value = models
  } finally {
    loading.value = false
  }
}

async function addProvider(p: ProviderInput): Promise<void> {
  await waterApi.providerAdd(p)
  await refresh()
}

async function updateProvider(p: ProviderInput): Promise<void> {
  await waterApi.providerUpdate(p)
  await refresh()
}

async function removeProvider(id: string): Promise<void> {
  await waterApi.providerRemove(id)
  delete testResults.value[id]
  await refresh()
}

/** write-only 密钥写入；成功后 refresh 联动 configured 徽标 */
async function credentialSet(id: string, apiKey: string): Promise<void> {
  await waterApi.credentialSet(id, apiKey)
  await refresh()
}

/** 草稿态拉取模型列表（provider 未保存也可用）；结果不进单例状态，Dialog 本地持有。
 *  返回含限额建议值（OpenRouter 型接口携带；标准接口 suggestions 为空数组） */
async function fetchModels(p: ModelFetchInput): Promise<{ models: string[]; suggestions: ModelLimitSuggestion[] }> {
  const r = await waterApi.modelsFetch(p)
  return { models: r.models, suggestions: r.suggestions ?? [] }
}

/** 供应商预设目录（#core-config llm/presets 唯一来源，未配置则空）；Dialog 本地持有 */
async function fetchPresets(): Promise<ProviderPreset[]> {
  return waterApi.presetsList()
}

/** 连通性测试（opPending 防抖；结果/错误摘要就地写入 testResults） */
async function testCredential(id: string): Promise<void> {
  const key = `test:${id}`
  if (opPending.value[key]) return
  opPending.value[key] = true
  try {
    testResults.value[id] = await waterApi.credentialTest(id)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    testResults.value[id] = { error: message }
  } finally {
    opPending.value[key] = false
  }
}

async function saveLlmConfig(cfg: WaterLlmConfig): Promise<void> {
  await waterApi.llmConfigSet(cfg)
  await refresh()
}

/** defaultModel 在 agent 侧是整文件覆盖：读-改-写合并，不丢其他字段 */
async function saveDefaultModel(model: string): Promise<void> {
  const current = await waterApi.configGet()
  await waterApi.configSet({ ...(current as Record<string, any>), defaultModel: model })
  await refresh()
}

/**
 * 会话模型（"provider/model" 路由形式）的登记 contextWindow（modelLimits 配置值）。
 * 供预算条分母即时解析——不依赖 #water-context 的窗口缓存（纯内存，重启后该会话
 * 未跑 turn 时 status 回落 200k 骨架）；未配置/列表未加载返回 null，调用方回落后端值
 */
function contextWindowOf(model?: string | null): number | null {
  if (!model) return null
  const m = modelOptions.value.find((x) => `${x.provider}/${x.id}` === model)
  return m?.contextWindow && m.contextWindow > 0 ? m.contextWindow : null
}

// ── 组合式入口 ──

// 惰性加载一次性守卫：首个消费组件挂载时自动 refresh
let lazyLoaded = false

export function useWaterLlm() {
  if (!lazyLoaded && getCurrentInstance()) {
    lazyLoaded = true
    onMounted(() => {
      void refresh()
    })
  }
  return {
    providers, loading, llmConfig, agentConfig, opPending, testResults, modelOptions,
    refresh, addProvider, updateProvider, removeProvider,
    credentialSet, testCredential, saveLlmConfig, saveDefaultModel, fetchModels, fetchPresets,
    contextWindowOf,
  }
}

// DEV 调试钩子（同 __melonUsers 先例）
if (import.meta.env.DEV) {
  ;(window as any).__melonWaterLlm = { providers, llmConfig, refresh }
}
