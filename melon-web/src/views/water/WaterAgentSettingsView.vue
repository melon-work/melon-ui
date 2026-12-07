<template>
  <div class="water-agent-settings-view">
    <!-- 加载中 -->
    <div v-if="loading" class="loading-hint">加载 Agent 运行参数…</div>

    <!-- 错误态：读取失败（含重试） -->
    <div v-else-if="loadError" class="error-hint">
      <div class="error-text">运行参数加载失败：{{ loadError }}</div>
      <button class="retry-btn" @click="load">重试</button>
    </div>

    <!-- 表单（含空态：配置文件不存在 → get 返回 {} → 表单填后端缺省值） -->
    <template v-else>
      <div class="settings-body">
        <section class="settings-section">
          <div class="section-title">运行参数</div>
          <div class="param-row">
            <label>contextWindow</label>
            <input
              type="number"
              v-model.number="form.contextWindow"
              min="1"
              step="1000"
              class="param-input num"
              placeholder="默认 200000"
            />
            <span class="param-hint">模型上下文窗口（tokens，默认 200000）</span>
          </div>
          <div class="param-row">
            <label>preset</label>
            <input
              type="text"
              v-model="form.preset"
              class="param-input"
              placeholder="默认 code"
            />
            <span class="param-hint">context 装配预设（默认 code）</span>
          </div>
          <div class="param-row">
            <label>promptCache</label>
            <select v-model="form.promptCache" class="param-input select">
              <option value="auto">auto（顶层 cache_control，缺省）</option>
              <option value="explicit">explicit（按标记显式缓存）</option>
              <option value="off">off（关闭）</option>
            </select>
            <span class="param-hint">提示缓存模式（旧布尔值自动迁移）</span>
          </div>
          <div class="param-row">
            <label>subagentModel</label>
            <input
              type="text"
              v-model="form.subagentModel"
              class="param-input"
              placeholder="空 = 继承主会话模型"
            />
            <span class="param-hint">子代理模型槽（"provider/model" 形式）</span>
          </div>
          <div class="param-row">
            <label>defaultModel</label>
            <input
              type="text"
              v-model="form.defaultModel"
              class="param-input"
              placeholder="如 deepseek/deepseek-chat"
            />
            <span class="param-hint">兜底默认模型（与 LLM 配置页全局参数同落点）</span>
          </div>
          <div class="param-actions">
            <button class="save-btn" :disabled="saving" @click="save">
              {{ saving ? '保存中…' : '保存运行参数' }}
            </button>
          </div>
        </section>

        <section class="settings-section note-section">
          <div class="section-title">说明</div>
          <ul class="note-list">
            <li>保存后即时生效：下个会话 / 下次请求使用新值，无需重启。</li>
            <li>参数存于 #water-agent 的 data/water/agent-config.json；保存时按「读取最新 → 合并表单值 → 整文件写回」执行，不会丢失文件内其他字段。</li>
            <li>defaultModel 与「LLM 配置页 → 全局参数 → 默认模型」为双入口同落点，两处保存等价。</li>
          </ul>
        </section>
      </div>
    </template>
  </div>
</template>

<!-- Water Agent 运行参数页（main 区视图，#water-agent/agent-settings，singleton）：
     由 WaterAgentView 面板 headerActions ⚙（open-settings）经 emitViewAction 打开，
     无 params——onMounted 现读 water/config/get（#water-agent 每次现读文件）。
     五件全局参数：contextWindow / preset / promptCache / subagentModel / defaultModel。
     保存语义（关键）：water/config/set 是整文件覆写（tmp+rename），必须先重新 get
     最新配置 → 合并表单五件 → set 全量，否则丢文件里其他字段（与 useWaterLlm
     saveDefaultModel 同范式）。消费点全部每次现读文件 → 保存即时生效（下个请求/
     会话），无需重启。promptCache 旧布尔（true/false）读入时映射 auto/off。 -->
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { waterApi } from '@/api/water'
import { pushNotification } from '@/composables/useNotifications'

// ── 表单状态（后端缺省值兜底：contextWindow 200000 / preset code / promptCache auto） ──

const loading = ref(true)
const loadError = ref('')
const saving = ref(false)

const form = reactive({
  contextWindow: 200000,
  preset: 'code',
  promptCache: 'auto',
  subagentModel: '',
  defaultModel: '',
})

/** promptCache wire 兼容归一：枚举原样；旧布尔 true→auto / false→off；其他→auto（缺省） */
function normalizePromptCache(v: unknown): 'auto' | 'explicit' | 'off' {
  if (v === true) return 'auto'
  if (v === false) return 'off'
  if (v === 'auto' || v === 'explicit' || v === 'off') return v
  return 'auto'
}

/** get 结果 → 表单回填（缺省字段填后端默认值——空文件/字段缺失均可编辑保存） */
function fillForm(cfg: Record<string, any>): void {
  const cw = Number(cfg.contextWindow)
  form.contextWindow = Number.isFinite(cw) && cw > 0 ? cw : 200000
  form.preset = typeof cfg.preset === 'string' && cfg.preset ? cfg.preset : 'code'
  form.promptCache = normalizePromptCache(cfg.promptCache)
  form.subagentModel = typeof cfg.subagentModel === 'string' ? cfg.subagentModel : ''
  form.defaultModel = typeof cfg.defaultModel === 'string' ? cfg.defaultModel : ''
}

async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  try {
    const cfg = (await waterApi.configGet()) as Record<string, any>
    fillForm(cfg ?? {})
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    loadError.value = message
  } finally {
    loading.value = false
  }
}

/** 保存：重新 get 最新 → 合并表单五件 → set 全量（整文件覆写下不丢其他字段） */
async function save(): Promise<void> {
  if (saving.value) return
  if (!Number.isFinite(form.contextWindow) || form.contextWindow <= 0) {
    pushNotification('error', 'contextWindow 必须为正整数', { source: 'water' })
    return
  }
  saving.value = true
  try {
    const latest = (await waterApi.configGet()) as Record<string, any>
    await waterApi.configSet({
      ...(latest ?? {}),
      contextWindow: form.contextWindow,
      preset: form.preset.trim() || 'code',
      promptCache: form.promptCache,
      subagentModel: form.subagentModel.trim(),
      defaultModel: form.defaultModel.trim(),
    })
    pushNotification('success', '运行参数已保存（下个会话/请求生效，无需重启）', {
      source: 'water',
    })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `运行参数保存失败：${message}`, { source: 'water' })
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  void load()
})
</script>

<style scoped>
.water-agent-settings-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  overflow: hidden;
  font-size: 12px;
}

.loading-hint {
  padding: 24px;
  color: var(--text-secondary);
  text-align: center;
}

.error-hint {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  gap: 10px;
  color: var(--text-secondary);
  padding: 24px;
}

.error-text {
  color: #f14c4c;
  word-break: break-all;
}

.retry-btn {
  padding: 3px 14px;
  font-size: 12px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  background: var(--bg-darkest);
  color: var(--text-primary);
  cursor: pointer;
}

.retry-btn:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.settings-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 720px;
}

.settings-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.section-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-bright);
  border-bottom: 1px solid var(--border-color);
  padding-bottom: 4px;
}

.param-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.param-row label {
  width: 110px;
  font-family: var(--font-mono, 'Consolas', 'Courier New', monospace);
  font-size: 12px;
  color: var(--text-primary);
  flex-shrink: 0;
}

.param-input {
  flex: 1;
  min-width: 0;
  box-sizing: border-box;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  padding: 4px 8px;
  font-size: 12px;
  outline: none;
}

.param-input:focus { border-color: var(--accent-orange); }

.param-input.num { max-width: 140px; flex: none; }

.param-input.select { flex: none; width: 240px; }

.param-hint {
  flex: none;
  max-width: 280px;
  color: var(--text-secondary);
  font-size: 11px;
}

.param-actions {
  display: flex;
  justify-content: flex-end;
}

.save-btn {
  padding: 4px 14px;
  font-size: 12px;
  border-radius: 4px;
  border: 1px solid var(--accent-orange);
  background: var(--accent-orange);
  color: white;
  cursor: pointer;
}

.save-btn:hover:not(:disabled) { filter: brightness(1.1); }

.save-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.note-section .note-list {
  margin: 0;
  padding-left: 18px;
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1.8;
}
</style>
