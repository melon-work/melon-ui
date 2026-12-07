<template>
  <div class="provider-edit-dialog">
    <!-- 编辑态：凭证状态徽标（不回显明文——write-only 契约） -->
    <div v-if="isEdit" class="credential-state">
      <span class="cred-badge" :class="provider?.configured ? 'ok' : 'warn'">
        {{ provider?.configured ? '已配置密钥 ✓' : '未配置密钥 ⚠' }}
      </span>
    </div>

    <!-- 新建态：供应商预设（完全读 config 的 llm/presets，代码零硬编码；
         未配置预设时整行隐藏，配置页纯手填不受影响） -->
    <div v-if="!isEdit && providerPresets.length" class="form-row">
      <label>供应商预设</label>
      <div class="field">
        <select v-model="selectedPresetId" class="form-input" data-testid="preset-select">
          <option value="">手动配置</option>
          <option v-for="p in providerPresets" :key="p.id" :value="p.id">{{ p.label }}</option>
        </select>
        <a v-if="activePreset?.keyUrl" :href="activePreset.keyUrl" target="_blank" rel="noopener"
          class="key-url-link">前往 {{ activePreset.label }} 获取 API Key ↗</a>
        <div v-else class="field-hint">预设自动填充协议 / Base URL / 模型；实际模型以「获取模型列表」为准。</div>
      </div>
    </div>

    <div class="form-row">
      <label>实例 ID</label>
      <div class="field">
        <!-- 编辑态只读（定位键不可改）；新建态输入 ^[a-z0-9-]+$ -->
        <div v-if="isEdit" class="id-readonly">{{ id }}</div>
        <input v-else type="text" v-model="id" placeholder="如 deepseek / local-ollama" class="form-input" />
        <div v-if="fieldErrors.id" class="field-error">{{ fieldErrors.id }}</div>
      </div>
    </div>

    <div class="form-row">
      <label>协议</label>
      <div class="field">
        <select v-model="protocol" class="form-input" data-testid="protocol-select">
          <option value="anthropic">anthropic</option>
          <option value="openai">openai（兼容网关）</option>
          <option value="openai-responses">openai responses（新 API）</option>
        </select>
      </div>
    </div>

    <!-- 认证方式（仅 anthropic 族：各家兼容网关认证头行为不一——OpenCode 须
         x-api-key、火山须纯 Bearer；auto = 401 自适应逐级尝试，哪种通用哪种） -->
    <div v-if="protocol === 'anthropic'" class="form-row">
      <label>认证方式</label>
      <div class="field">
        <select v-model="authStyle" class="form-input" data-testid="auth-style-select">
          <option value="auto">自动（401 逐级尝试）</option>
          <option value="x-api-key">x-api-key（OpenCode）</option>
          <option value="bearer">Bearer（火山方舟）</option>
          <option value="dual">双发（默认兼容）</option>
        </select>
        <div class="field-hint">不确定就选自动；已知网关类型可锁定，首次请求即命中。</div>
      </div>
    </div>

    <div class="form-row">
      <label>Base URL</label>
      <div class="field">
        <input type="text" v-model="baseUrl" placeholder="https://api.example.com" class="form-input" />
        <div v-if="fieldErrors.baseUrl" class="field-error">{{ fieldErrors.baseUrl }}</div>
      </div>
    </div>

    <!-- API Key 紧随 Base URL（先于模型列表）：获取模型列表需密钥，自上而下填完即可拉取 -->
    <div class="form-row">
      <label>API Key</label>
      <div class="field">
        <!-- 明文查看仅作用于本地草稿（用户自己刚输入的），已存密钥仍不回读 -->
        <div class="key-input-wrap">
          <input :type="showApiKey ? 'text' : 'password'" v-model="apiKey" class="form-input key-input"
            autocomplete="new-password" :placeholder="isEdit ? '留空则不修改' : 'sk-...'" />
          <button type="button" class="key-visibility-btn"
            :title="showApiKey ? '隐藏明文' : '查看明文'" :aria-label="showApiKey ? '隐藏明文' : '查看明文'"
            @click="showApiKey = !showApiKey">
            <!-- 睁眼（明文态）/ 闭眼（密文态），feather 风格内联 SVG -->
            <svg v-if="showApiKey" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
              stroke-linecap="round" stroke-linejoin="round">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
            <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
              stroke-linecap="round" stroke-linejoin="round">
              <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
              <line x1="1" y1="1" x2="23" y2="23" />
            </svg>
          </button>
        </div>
        <div class="field-hint">输入中可点眼睛查看明文；密钥只写不读，保存后不再回读。</div>
      </div>
    </div>

    <div class="form-row">
      <label>模型列表</label>
      <div class="field">
        <!-- 工具栏：获取模型列表（草稿 protocol+baseUrl+apiKey 直达后端拉取，provider 未保存也可用） -->
        <div class="models-toolbar">
          <button type="button" class="fetch-btn" :disabled="fetchPending" @click="onFetchModels">
            {{ fetchPending ? '获取中…' : '获取模型列表' }}
          </button>
          <span v-if="fetchSummary" class="fetch-summary" :class="{ err: fetchError }">{{ fetchSummary }}</span>
        </div>
        <!-- 下拉选择器：选中即加入模型（完整名展示，option 原生不截断），
             已添加项带 ✓ 标记；可反复选择添加多个，配合过滤框缩小范围 -->
        <div v-if="fetchedModels.length" class="models-picker">
          <div class="models-picker-row">
            <input type="text" v-model="modelFilter" class="models-filter" placeholder="过滤模型…（回车精确匹配即添加）" @keydown="onFilterKeydown" />
            <select v-model="pickedModel" class="models-select" data-testid="model-pick-select">
              <option value="" disabled>选择模型添加…</option>
              <option v-for="m in filteredFetchedModels" :key="m" :value="m">
                {{ models.includes(m) ? `✓ ${m}（已添加）` : m }}
              </option>
            </select>
          </div>
          <div v-if="filteredFetchedModels.length === 0" class="models-empty">无匹配模型</div>
        </div>
        <!-- tag 输入器：回车/逗号添加、× 删除、去重（照 EditUserDialog scope-editor）；
             获取列表里没有的模型仍可手输 -->
        <div class="models-editor">
          <span v-for="(m, i) in models" :key="m" class="model-tag">
            <span class="model-tag-text">{{ m }}</span>
            <button type="button" class="model-tag-remove" :title="`移除 ${m}`" @click="removeModel(i)">×</button>
          </span>
          <input
            type="text"
            v-model="modelInput"
            placeholder="输入模型名后回车，如 deepseek-chat"
            class="models-input"
            @keydown="onModelKeydown"
          />
        </div>
        <div v-if="fieldErrors.models" class="field-error">{{ fieldErrors.models }}</div>
      </div>
    </div>

    <!-- 模型限额（可选）：每模型 contextWindow/maxOutputTokens；留空 = 默认
         （上下文窗口回落全局 200K，最大输出由协议适配器兜底）。
         agent 每 turn 经 llm/model/info 按会话模型取用（预算/请求一致） -->
    <div v-if="models.length" class="form-row">
      <label>模型限额</label>
      <div class="field">
        <div v-for="m in models" :key="m" class="limits-row" :data-testid="`limits-${m}`">
          <span class="limits-model" :title="m">{{ m }}</span>
          <input type="number" min="1" class="limits-input" placeholder="上下文窗口 tokens"
                 data-testid="limits-context-window" v-model.number="limitOf(m).contextWindow" />
          <input type="number" min="1" class="limits-input" placeholder="最大输出 tokens"
                 data-testid="limits-max-output" v-model.number="limitOf(m).maxOutputTokens" />
        </div>
        <div class="field-hint">可选。不确定就留空——上下文窗口用全局默认，最大输出交给协议适配器兜底。</div>
      </div>
    </div>

    <div class="form-row">
      <label>默认模型</label>
      <div class="field">
        <!-- 原生 select（与协议/认证方式一致；datalist 自动补全不显列表、跨浏览器交互不一） -->
        <select v-model="defaultModel" class="form-input" data-testid="default-model-select">
          <option value="">（未设置）</option>
          <option v-for="m in models" :key="m" :value="m">{{ m }}</option>
        </select>
        <div class="field-hint">从已添加模型中选择该供应商的默认模型；可不设置。</div>
      </div>
    </div>

    <!-- 提交失败错误条 -->
    <div v-if="submitError" class="submit-error">{{ submitError }}</div>

    <!-- 连通性测试结果（仅编辑态触发后展示） -->
    <div v-if="testResultText" class="test-result-text">{{ testResultText }}</div>

    <!-- footer 自渲染（裸壳 Dialog 规范） -->
    <div class="dialog-footer-bar">
      <button v-if="isEdit" class="dialog-btn" :disabled="testPending" :title="'测试已保存的配置（非表单草稿）'"
        @click="onTest">{{ testPending ? '测试中…' : '测试连接' }}</button>
      <span class="footer-spacer"></span>
      <button class="dialog-btn primary" :disabled="submitting" @click="handleSave">{{ submitting ? '保存中…' : '保存' }}</button>
      <button class="dialog-btn" @click="handleClose">取消</button>
    </div>
  </div>
</template>

<!-- Provider 编辑/新建裸壳 Dialog（EditUserDialog 范式）：
     params { provider? } —— provider 存在即编辑态（id 只读），缺省为新建态。
     新建态首行「供应商预设」（#core-config llm/presets 驱动，可随时更新）：选中填充
     协议/Base URL/模型/实例 ID 并给获取密钥外链，填完仍可手改；编辑态不显示。
     模型列表支持两种来源：「获取模型列表」按钮草稿态拉取后下拉选择添加（完整名展示，
     可过滤、可连续多选添加，参照 ZCode 添加供应商页），或 tag 输入器手输（列表外的模型）。
     模型列表下方可选「模型限额」（每模型 contextWindow/maxOutputTokens）：保存时清洗
     （仅正整数、仅列表内模型），空值不落 wire（后端 modelLimits 与 agent 全局配置逐级回落）。
     提交流程：provider add/update → apiKey 非空才 credentialSet（write-only）→ close；
     失败行内 submitError 不 close。
     API Key 输入框支持眼睛图标切换明文查看（仅本地草稿）；已存密钥绝不回读——
     编辑态只以 provider.configured 徽标提示状态。 -->
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { emitViewAction } from '@/composables/useEventBus'
import { useWaterLlm } from '@/composables/useWaterLlm'
import type { LlmProvider, ModelLimits, ProviderPreset } from '@/api/water'

const props = defineProps<{
  /** DialogManager 透传：{ provider }（列表行"编辑"emit open 时携带；新建态无 provider） */
  params?: { provider?: LlmProvider }
}>()

/** 编辑态实例（每次 open 重新 mount，params 即权威快照） */
const provider = computed(() => props.params?.provider)
const isEdit = computed(() => !!provider.value)

// ── 表单本地状态（自 params / provider 初始化） ──
// 编辑态 models 预填 listProviders wire 全量表（后端已带 models 字段）；
// 旧后端 wire 无该字段时回落 defaultModel 兜底（见下方 models 初始化注释）。

const id = ref(provider.value?.id ?? '')
// 编辑态保留已知协议值（含 openai-responses）；未知/缺省回落 openai
const KNOWN_PROTOCOLS = ['anthropic', 'openai', 'openai-responses']
const protocol = ref(
  provider.value && KNOWN_PROTOCOLS.includes(provider.value.protocol) ? provider.value.protocol : 'openai',
)
const baseUrl = ref(provider.value?.baseUrl ?? '')
// wire 已带全量 models（llm/listProviders）；旧后端无该字段回落 defaultModel 兜底
// ——预填即保存内容，缺口曾把多模型 provider 编辑保存截断成单模型
const models = ref<string[]>(
  provider.value?.models?.length ? [...provider.value.models]
    : provider.value?.defaultModel ? [provider.value.defaultModel] : [],
)
const modelInput = ref('')
const defaultModel = ref(provider.value?.defaultModel ?? '')
/** 每模型限额草稿（编辑态预填 provider.modelLimits）：v-model.number 清空输入得 ''，
 *  保存时经 buildModelLimits 清洗（正整数、仅列表内模型），空值不落 wire */
const modelLimits = reactive<Record<string, { contextWindow?: number | string; maxOutputTokens?: number | string }>>({})
if (provider.value?.modelLimits) {
  for (const [k, v] of Object.entries(provider.value.modelLimits)) modelLimits[k] = { ...v }
}
function limitOf(m: string): { contextWindow?: number | string; maxOutputTokens?: number | string } {
  if (!modelLimits[m]) modelLimits[m] = {}
  return modelLimits[m]
}
/** 认证方式（anthropic 族）：auto = 401 自适应降级；显式值锁定（首请求即命中） */
const authStyle = ref(provider.value?.authStyle ?? 'auto')
const apiKey = ref('')
/** 密钥草稿明文查看开关（眼睛图标）；不影响 write-only 契约——已存密钥仍不回读 */
const showApiKey = ref(false)

const fieldErrors = reactive<{ id: string; baseUrl: string; models: string }>({
  id: '', baseUrl: '', models: '',
})
const submitError = ref('')
const submitting = ref(false)
const testPending = ref(false)

const { addProvider, updateProvider, credentialSet, testCredential, testResults, fetchModels, fetchPresets } = useWaterLlm()

// ── 供应商预设（新建态选择器；config 驱动，拉取失败静默降级为纯手动） ──

const providerPresets = ref<ProviderPreset[]>([])
const selectedPresetId = ref('')

const activePreset = computed(() =>
  providerPresets.value.find((p) => p.id === selectedPresetId.value) ?? null)

watch(selectedPresetId, () => {
  const p = activePreset.value
  if (!p) return // 切回"手动配置"不清空已填内容
  protocol.value = p.protocol
  baseUrl.value = p.baseUrl
  // 预设模型兼容纯 id 串与携限额建议值的对象两种形态
  const presetIds = p.models.map((m) => (typeof m === 'string' ? m : m.id))
  models.value = presetIds
  defaultModel.value = presetIds[0] ?? ''
  authStyle.value = p.authStyle ?? 'auto'
  id.value = p.id
  for (const k of Object.keys(modelLimits)) delete modelLimits[k]
  // 对象形态携限额建议值（官方文档口径）→ 预填，用户可改
  for (const m of p.models) {
    if (typeof m !== 'string' && (m.contextWindow !== undefined || m.maxOutputTokens !== undefined)) {
      modelLimits[m.id] = {
        ...(m.contextWindow !== undefined && { contextWindow: m.contextWindow }),
        ...(m.maxOutputTokens !== undefined && { maxOutputTokens: m.maxOutputTokens }),
      }
    }
  }
  fieldErrors.baseUrl = ''
})

onMounted(async () => {
  try {
    providerPresets.value = await fetchPresets()
  } catch { /* 预设拉取失败：选择器仅剩"手动配置"，表单照常可用 */ }
})

// ── 获取模型列表（草稿态拉取；结果 Dialog 本地持有，不进单例状态） ──

const fetchedModels = ref<string[]>([])
const modelFilter = ref('')
/** 下拉当前选中（选中即添加后立即重置，便于连续添加多个） */
const pickedModel = ref('')
const fetchPending = ref(false)
const fetchSummary = ref('')
const fetchError = ref(false)

const filteredFetchedModels = computed(() => {
  const q = modelFilter.value.trim().toLowerCase()
  if (!q) return fetchedModels.value
  return fetchedModels.value.filter((m) => m.toLowerCase().includes(q))
})

watch(pickedModel, (m) => {
  if (!m) return
  if (!models.value.includes(m)) models.value.push(m)
  pickedModel.value = '' // 重置回占位项，可继续选择下一个
})

// 模型增删后清理悬空默认模型（select 选项仅来自列表内模型，不清理会保存出列表外值）
watch(models, (ms) => {
  if (defaultModel.value && !ms.includes(defaultModel.value)) defaultModel.value = ''
}, { deep: true })

/** 过滤框回车：输入精确命中获取列表中的模型即添加并清空（未命中保持纯过滤——
 *  防过滤词被误加为模型；真机 2026-09-14 踩坑：模型名敲进过滤框以为已添加） */
function onFilterKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Enter') return
  const q = modelFilter.value.trim()
  if (!q || !fetchedModels.value.includes(q)) return
  if (!models.value.includes(q)) models.value.push(q)
  modelFilter.value = ''
  e.preventDefault()
}

async function onFetchModels(): Promise<void> {
  if (fetchPending.value) return
  // baseUrl 先行校验（复用保存校验规则；协议为封闭集合无需校验）
  if (!/^https?:\/\//.test(baseUrl.value.trim())) {
    fieldErrors.baseUrl = '须以 http:// 或 https:// 开头'
    return
  }
  fieldErrors.baseUrl = ''
  fetchPending.value = true
  fetchSummary.value = ''
  fetchError.value = false
  try {
    const { models: ids, suggestions } = await fetchModels({
      protocol: protocol.value,
      baseUrl: baseUrl.value.trim(),
      authStyle: authStyle.value === 'auto' ? undefined : authStyle.value,
      // 草稿密钥优先；编辑态留空 → 后端按 providerId 回退已存凭证
      ...(apiKey.value.trim() ? { apiKey: apiKey.value.trim() } : {}),
      ...(provider.value ? { providerId: provider.value.id } : {}),
    })
    fetchedModels.value = ids
    modelFilter.value = ''
    // 限额建议值预填（OpenRouter 型接口携带 context_length 等）：只填空位，不覆盖已填
    let suggested = 0
    for (const s of suggestions) {
      if (!models.value.includes(s.id)) continue
      const cur = modelLimits[s.id] ?? {}
      const next = {
        ...(cur.contextWindow !== undefined && cur.contextWindow !== ''
          ? {} : s.contextWindow != null ? { contextWindow: s.contextWindow } : {}),
        ...(cur.maxOutputTokens !== undefined && cur.maxOutputTokens !== ''
          ? {} : s.maxOutputTokens != null ? { maxOutputTokens: s.maxOutputTokens } : {}),
      }
      if (Object.keys(next).length > 0) {
        modelLimits[s.id] = { ...cur, ...next }
        suggested += 1
      }
    }
    fetchSummary.value = `获取到 ${ids.length} 个模型，勾选即可添加` +
      (suggested > 0 ? `；已预填 ${suggested} 个模型的限额建议值（可修改）` : '')
  } catch (e) {
    fetchError.value = true
    fetchSummary.value = `获取失败：${e instanceof Error ? e.message : String(e)}`
  } finally {
    fetchPending.value = false
  }
}

// ── tag 输入器（照 EditUserDialog onScopeKeydown） ──

function onModelKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Enter' && e.key !== ',') return
  e.preventDefault()
  const parts = modelInput.value.split(',').map((s) => s.trim()).filter(Boolean)
  for (const p of parts) {
    if (!models.value.includes(p)) models.value.push(p)
  }
  modelInput.value = ''
}

function removeModel(index: number): void {
  models.value.splice(index, 1)
}

// ── 校验（与后端 validate_instance_id / ^https?:// 对齐） ──

/** 限额输入清洗：正整数（含 number 与 string 两种草稿形态），非法/空 → undefined */
function positiveInt(v: number | string | undefined): number | undefined {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined
}

/** 保存载荷：仅保留列表内模型 + 至少一项有效值的条目（与后端 normalize_limits 语义一致） */
function buildModelLimits(): Record<string, ModelLimits> {
  const out: Record<string, ModelLimits> = {}
  for (const m of models.value) {
    const l = modelLimits[m]
    if (!l) continue
    const contextWindow = positiveInt(l.contextWindow)
    const maxOutputTokens = positiveInt(l.maxOutputTokens)
    if (contextWindow !== undefined || maxOutputTokens !== undefined) {
      out[m] = {
        ...(contextWindow !== undefined && { contextWindow }),
        ...(maxOutputTokens !== undefined && { maxOutputTokens }),
      }
    }
  }
  return out
}

function validate(): boolean {
  fieldErrors.id = ''
  fieldErrors.baseUrl = ''
  fieldErrors.models = ''
  if (!isEdit.value) {
    if (!/^[a-z0-9-]+$/.test(id.value.trim())) {
      fieldErrors.id = '仅允许小写字母、数字与连字符'
    }
  }
  if (!/^https?:\/\//.test(baseUrl.value.trim())) {
    fieldErrors.baseUrl = '须以 http:// 或 https:// 开头'
  }
  if (models.value.length === 0) {
    fieldErrors.models = '至少添加一个模型'
  }
  return !fieldErrors.id && !fieldErrors.baseUrl && !fieldErrors.models
}

// ── 提交：provider 先行 → apiKey 非空才补写凭证 ──

async function handleSave(): Promise<void> {
  submitError.value = ''
  if (!validate()) return
  submitting.value = true
  try {
    const input = {
      id: id.value.trim(),
      protocol: protocol.value,
      baseUrl: baseUrl.value.trim(),
      models: [...models.value],
      defaultModel: defaultModel.value.trim() || null,
      authStyle: authStyle.value === 'auto' ? null : authStyle.value,
      modelLimits: buildModelLimits(),
    }
    // 编辑态经 update（后端按 id upsert）；新建态若 id 冲突由后端报错展示
    if (isEdit.value) {
      await updateProvider(input)
    } else {
      await addProvider(input)
    }
    // write-only 凭证：仅在用户填写时补写（留空 = 不修改）
    if (apiKey.value.trim()) {
      await credentialSet(input.id, apiKey.value.trim())
    }
    emitViewAction({ viewId: '#water-llm/provider-edit-dialog', action: 'close' })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    submitError.value = message
  } finally {
    submitting.value = false
  }
}

// ── 测试（仅编辑态：测已保存配置而非表单草稿） ──

const testResultText = ref('')

async function onTest(): Promise<void> {
  if (!provider.value || testPending.value) return
  testPending.value = true
  try {
    await testCredential(provider.value.id)
    const r = testResults.value[provider.value.id]
    testResultText.value = r
      ? ('error' in r ? `测试失败：${r.error}` : `延迟 ${r.latencyMs}ms · ${r.models} 个模型`)
      : '无测试结果'
  } finally {
    testPending.value = false
  }
}

function handleClose(): void {
  emitViewAction({ viewId: '#water-llm/provider-edit-dialog', action: 'close' })
}
</script>

<style scoped>
.provider-edit-dialog { padding: 4px; }

.credential-state { margin-bottom: 12px; }

.cred-badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
}

.cred-badge.ok {
  color: #4ec9b0;
  background: rgba(78, 201, 176, 0.1);
  border-color: rgba(78, 201, 176, 0.4);
}

.cred-badge.warn {
  color: #d7ba7d;
  background: rgba(215, 186, 125, 0.12);
  border-color: rgba(215, 186, 125, 0.4);
}

.form-row { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
.form-row label { width: 64px; font-size: 12px; color: var(--text-primary); flex-shrink: 0; line-height: 26px; }
.field { flex: 1; min-width: 0; }

.id-readonly {
  font-family: monospace;
  font-size: 12px;
  color: var(--text-bright);
  background: var(--bg-light);
  border-radius: 4px;
  padding: 5px 10px;
  line-height: 18px;
  word-break: break-all;
}

.form-input {
  width: 100%;
  box-sizing: border-box;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  padding: 5px 10px;
  font-size: 12px;
  outline: none;
}
.form-input:focus { border-color: var(--accent-orange); }

.field-hint { font-size: 11px; color: var(--text-secondary); margin-top: 3px; }

/* 供应商预设：获取密钥外链 */
.key-url-link {
  display: inline-block;
  font-size: 11px;
  color: var(--accent-orange);
  margin-top: 3px;
  text-decoration: none;
}
.key-url-link:hover { text-decoration: underline; }

/* API Key 明文查看（眼睛图标，仅本地草稿） */
.key-input-wrap { position: relative; }
.key-input { padding-right: 30px; }
.key-visibility-btn {
  position: absolute;
  right: 5px;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  align-items: center;
  background: transparent;
  border: none;
  padding: 3px;
  color: var(--text-secondary);
  cursor: pointer;
  outline: none;
  line-height: 0;
}
.key-visibility-btn:hover { color: var(--text-bright); }
.key-visibility-btn svg { width: 14px; height: 14px; }

/* 模型 tag 输入器（照 EditUserDialog scope-editor） */
.models-editor {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  padding: 4px 8px;
}
.models-editor:focus-within { border-color: var(--accent-orange); }
.models-input {
  flex: 1;
  min-width: 120px;
  background: transparent;
  border: none;
  color: var(--text-primary);
  font-size: 12px;
  padding: 2px 0;
  outline: none;
}
.model-tag {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  background: var(--bg-light);
  border: 1px solid var(--border-color);
  border-radius: 3px;
  padding: 1px 4px 1px 6px;
  font-size: 11px;
  font-family: monospace;
  color: var(--text-bright);
}
.model-tag-remove {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  padding: 0 2px;
  outline: none;
}
.model-tag-remove:hover { color: #f14c4c; }

/* 获取模型列表工具栏 + 勾选列表（ZCode 添加供应商范式） */
.models-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}
.fetch-btn {
  padding: 3px 12px;
  font-size: 11px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  background: var(--bg-dark);
  color: var(--text-primary);
  cursor: pointer;
  outline: none;
}
.fetch-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-bright);
}
.fetch-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.fetch-summary { font-size: 11px; color: var(--text-secondary); }
.fetch-summary.err { color: #f14c4c; }

.models-picker {
  margin-bottom: 6px;
}
.models-picker-row {
  display: flex;
  gap: 6px;
}
.models-filter {
  flex: 1;
  min-width: 0;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  padding: 4px 10px;
  font-size: 11px;
  outline: none;
}
.models-filter:focus { border-color: var(--accent-orange); }
.models-select {
  flex: 1.4;
  min-width: 0;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  padding: 4px 6px;
  font-size: 11px;
  font-family: monospace;
  outline: none;
}
.models-select:focus { border-color: var(--accent-orange); }
.models-empty { padding: 6px 10px; font-size: 11px; color: var(--text-secondary); }

/* 模型限额（每模型两个可选数字输入；模型名过长省略号，title 看全名） */
.limits-row { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
.limits-model {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  font-family: monospace;
  color: var(--text-bright);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.limits-input {
  width: 128px;
  flex-shrink: 0;
  box-sizing: border-box;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  padding: 3px 8px;
  font-size: 11px;
  outline: none;
}
.limits-input:focus { border-color: var(--accent-orange); }
.limits-input::placeholder { color: var(--text-secondary); }

.field-error { font-size: 11px; color: #f14c4c; margin-top: 3px; }

.submit-error {
  font-size: 11px;
  color: #f14c4c;
  background: rgba(241, 76, 76, 0.1);
  border: 1px solid rgba(241, 76, 76, 0.4);
  border-radius: 4px;
  padding: 5px 10px;
  margin-bottom: 10px;
}

.test-result-text {
  font-size: 11px;
  color: #4ec9b0;
  margin-bottom: 8px;
}

.dialog-footer-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid var(--border-color);
}

.footer-spacer { flex: 1; }

.dialog-btn {
  padding: 5px 16px;
  font-size: 12px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  background: var(--bg-dark);
  color: var(--text-primary);
  cursor: pointer;
  outline: none;
}
.dialog-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-bright);
}
.dialog-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.dialog-btn.primary {
  background: var(--accent-orange);
  border-color: var(--accent-orange);
  color: white;
}
</style>
