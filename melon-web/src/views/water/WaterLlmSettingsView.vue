<template>
  <div class="water-llm-settings-view">
    <!-- 加载中（照 UserManagementView：首载无数据时整区提示） -->
    <div v-if="loading && providers.length === 0" class="loading-hint">加载 Provider 列表中…</div>

    <!-- 空态 -->
    <div v-else-if="providers.length === 0" class="empty-hint">
      <div class="empty-icon">🧠</div>
      <div class="empty-title">暂无 Provider</div>
      <div class="empty-sub">点右上 ＋ 添加 Provider（10-20 个服务商均可配置）</div>
    </div>

    <!-- Provider 列表 -->
    <div v-else class="provider-list">
      <div v-for="p in providers" :key="p.id" class="provider-row" title="点击查看详情" @click="openDetail(p)">
        <div class="row-main">
          <span class="configured-dot" :class="p.configured ? 'on' : 'off'"
            :title="p.configured ? '已配置凭证' : '未配置凭证'"></span>
          <span class="provider-id">{{ p.id }}</span>
          <span class="protocol-tag">{{ p.protocol }}</span>
          <span v-if="p.defaultModel" class="default-model">{{ p.defaultModel }}</span>
        </div>
        <div class="row-actions" @click.stop>
          <button class="op-btn" @click="onEdit(p)">编辑</button>
          <button class="op-btn" :disabled="isTestPending(p.id)" @click="onTest(p)">测试</button>
          <button class="op-btn danger" @click="confirmDelete(p)">删除</button>
        </div>
        <!-- 测试结果就地展示 -->
        <div v-if="testResults[p.id]" class="test-result" :class="{ error: isTestError(p.id) }">
          {{ testResultText(p.id) }}
        </div>
      </div>
    </div>

    <!-- 全局参数区 -->
    <div class="global-section">
      <div class="section-title">全局参数</div>
      <div class="param-row">
        <label>默认模型</label>
        <input type="text" v-model="defaultModel" list="water-model-options" class="param-input" placeholder="如 deepseek/deepseek-chat" />
        <datalist id="water-model-options">
          <option v-for="m in modelOptions" :key="m" :value="m" />
        </datalist>
      </div>
      <div class="param-row">
        <label>辅助模型</label>
        <input type="text" v-model="auxiliaryModel" list="water-model-options" class="param-input" placeholder="压缩/起标题用（可选）" />
      </div>
      <div class="param-row">
        <label>超时</label>
        <span class="timeout-inputs">
          首字节 <input type="number" v-model.number="firstByteMs" min="1000" step="1000" class="param-input num" /> ms
          · 空闲 <input type="number" v-model.number="idleMs" min="1000" step="1000" class="param-input num" /> ms
        </span>
      </div>
      <div class="param-actions">
        <button class="save-btn" :disabled="saving" @click="saveGlobals">{{ saving ? '保存中…' : '保存全局参数' }}</button>
      </div>
    </div>

    <!-- 删除确认（连带清凭证提示） -->
    <ModalDialog
      v-model:visible="deleteDialogVisible"
      title="删除 Provider"
      confirm-text="删除"
      @confirm="doDelete"
    >
      <p>确定删除 Provider "{{ deleteTarget?.id }}"？</p>
      <p>将同时清除该实例的凭证，不可恢复。</p>
    </ModalDialog>
  </div>
</template>

<!-- Water LLM 配置面板（P3 配置页）：
     Provider 列表 + 行操作（仿 UserManagementView）+ 全局参数区。
     清单+操作留面板、详情进 main（water-detail-p2）：点击行经 emitViewAction
     在 main 区打开详情页（#water-llm/provider-detail，params.providerId/detailId
     ——models/modelLimits 全表与凭证状态宽幅展示）；行内编辑/测试/删除按钮
     （click.stop）保留。configured 徽标来自 llm/listProviders（前端不触碰密钥明文）；
     默认模型存 #water-agent（water/config，整文件覆盖），其余存 #water-llm（llm/config）——
     双 target 独立保存（allSettled 分域提示，互不回滚）。 -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useWaterLlm } from '@/composables/useWaterLlm'
import { onPanelAction, emitViewAction } from '@/composables/useEventBus'
import { type LlmProvider } from '@/api/water'
import { pushNotification } from '@/composables/useNotifications'
import ModalDialog from '@/components/ModalDialog.vue'

const {
  providers, loading, llmConfig, agentConfig, opPending, testResults,
  modelOptions: sharedModelOptions,
  refresh, removeProvider, testCredential, saveLlmConfig, saveDefaultModel,
} = useWaterLlm()

// ── 行操作 ──

/** 行点击 → main 区详情页（detailId=providerId；models/modelLimits 全表与
 *  凭证状态宽幅展示——本面板无处看全）；行内编辑/测试/删除按钮 .stop 留面板 */
function openDetail(p: LlmProvider): void {
  emitViewAction({
    viewId: '#water-llm/provider-detail',
    action: 'open',
    params: { providerId: p.id, detailId: p.id, title: p.displayName || p.id },
  })
}

function onEdit(p: LlmProvider): void {
  emitViewAction({
    // 批2 迁移后视图经 manifest 贡献注册，id = ${pluginId}/${localId} 全名
    viewId: '#water-llm/provider-edit-dialog',
    action: 'open',
    params: { provider: p },
  })
}

function onTest(p: LlmProvider): void {
  void testCredential(p.id)
}

/** 测试结果行内文案（模板表达式不可用 as 断言，收敛到 script） */
function testResultText(id: string): string {
  const r = testResults.value[id]
  if (!r) return ''
  if ('error' in r) return `测试失败：${r.error}`
  return `延迟 ${r.latencyMs}ms · ${r.models} 个模型`
}

function isTestError(id: string): boolean {
  const r = testResults.value[id]
  return !!r && 'error' in r
}

function isTestPending(id: string): boolean {
  return !!opPending.value[`test:${id}`]
}

// ── 删除流程：内嵌 ModalDialog 确认（remove 后端连带清孤儿凭证） ──

const deleteDialogVisible = ref(false)
const deleteTarget = ref<LlmProvider | null>(null)

function confirmDelete(p: LlmProvider): void {
  deleteTarget.value = p
  deleteDialogVisible.value = true
}

async function doDelete(): Promise<void> {
  const target = deleteTarget.value
  deleteTarget.value = null
  if (!target) return
  try {
    await removeProvider(target.id)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `删除失败：${message}`, { source: 'water' })
  }
}

// ── 全局参数区：本地编辑态 + 双域保存 ──
// llmConfig 刷新后回填（watch 而非一次性初始化：refresh 会重新拉取权威值）

const defaultModel = ref('')
const auxiliaryModel = ref('')
const firstByteMs = ref(60000)
const idleMs = ref(120000)
const saving = ref(false)
// datalist 选项 = 共享 modelOptions（provider 增删改后随 refresh 联动，无需重开面板）
const modelOptions = computed(() => sharedModelOptions.value.map((m) => `${m.provider}/${m.id}`))

watch(llmConfig, (cfg) => {
  auxiliaryModel.value = cfg.auxiliaryModel ?? ''
  firstByteMs.value = cfg.timeouts?.firstByteMs ?? 60000
  idleMs.value = cfg.timeouts?.idleMs ?? 120000
}, { immediate: true })

watch(agentConfig, (cfg) => {
  defaultModel.value = typeof cfg.defaultModel === 'string' ? cfg.defaultModel : ''
}, { immediate: true })

/** 双域保存：llm 参数（#water-llm）与默认模型（#water-agent）独立失败不互相回滚 */
async function saveGlobals(): Promise<void> {
  saving.value = true
  try {
    const results = await Promise.allSettled([
      saveLlmConfig({
        auxiliaryModel: auxiliaryModel.value.trim() || null,
        timeouts: { firstByteMs: firstByteMs.value, idleMs: idleMs.value },
      }),
      saveDefaultModel(defaultModel.value.trim()),
    ])
    const failed = results.filter((r) => r.status === 'rejected')
    if (failed.length === 0) {
      pushNotification('success', '全局参数已保存', { source: 'water' })
    } else {
      // 分域提示：未失败的一侧已生效，失败侧提示刷新重试
      const which = results[0].status === 'rejected' ? '模型参数（llm/config）' : '默认模型（water/config）'
      const reason = (failed[0] as PromiseRejectedResult).reason
      const message = reason instanceof Error ? reason.message : String(reason)
      pushNotification('error', `${which}保存失败：${message}，另一侧已生效，可刷新后重试`, { source: 'water' })
    }
  } finally {
    saving.value = false
  }
}

// ── headerActions：new → 打开编辑 Dialog（新建态无 params）；refresh → 刷新 ──

let unsubPanel: (() => void) | null = null
onMounted(() => {
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId !== '#water-llm/llm-settings') return
    if (actionId === 'new') {
      emitViewAction({ viewId: '#water-llm/provider-edit-dialog', action: 'open' })
    } else if (actionId === 'refresh') {
      void refresh()
    }
  })
})
onUnmounted(() => {
  unsubPanel?.()
})
</script>

<style scoped>
.water-llm-settings-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  font-size: 12px;
}

.loading-hint {
  padding: 16px 10px;
  color: var(--text-secondary);
  text-align: center;
}

.empty-hint {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  gap: 6px;
  color: var(--text-secondary);
  padding: 16px 10px;
  text-align: center;
}

.empty-icon { font-size: 32px; opacity: 0.5; }
.empty-title { font-size: 13px; font-weight: 500; color: var(--text-primary); }
.empty-sub { font-size: 11px; }

.provider-list {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}

.provider-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
  flex-wrap: wrap;
  cursor: pointer;
}

.provider-row:hover { background: var(--bg-hover); }

.row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.configured-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.configured-dot.on { background: #4ec9b0; }
.configured-dot.off { background: var(--bg-lighter, #4a4d4f); }

.provider-id {
  font-family: monospace;
  font-size: 12px;
  color: var(--text-bright);
  word-break: break-all;
}

.protocol-tag {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  background: var(--bg-light);
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
}

.default-model {
  font-size: 11px;
  color: var(--text-secondary);
  word-break: break-all;
}

.row-actions {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
}

.op-btn {
  padding: 2px 8px;
  font-size: 11px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  background: var(--bg-darkest);
  color: var(--text-primary);
  cursor: pointer;
}

.op-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.op-btn.danger:hover:not(:disabled) {
  border-color: #f14c4c;
  color: #f14c4c;
}

.op-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.test-result {
  flex-basis: 100%;
  font-size: 11px;
  color: #4ec9b0;
  padding: 2px 4px;
}

.test-result.error { color: #f14c4c; }

/* ── 全局参数区 ── */

.global-section {
  border-top: 1px solid var(--border-color);
  padding: 8px 10px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.section-title {
  font-size: 11px;
  font-weight: 500;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.param-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.param-row label {
  width: 56px;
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

.param-input.num { width: 70px; flex: none; }

.timeout-inputs {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--text-secondary);
  font-size: 11px;
  flex: 1;
  flex-wrap: wrap;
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
</style>
