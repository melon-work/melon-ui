<template>
  <div class="water-provider-detail-view">
    <!-- 加载中（首载无数据时整区提示） -->
    <div v-if="loading && !provider" class="loading-hint">加载 Provider 详情…</div>

    <!-- 空态：未指定条目 / 列表中不存在（面板外已删除） -->
    <div v-else-if="!provider" class="detail-empty">
      <div class="empty-icon">🧠</div>
      <div class="empty-title">该 Provider 已删除或不存在</div>
      <div class="empty-id">{{ providerId || '（未指定 providerId）' }}</div>
      <div class="empty-sub">请从「Water 模型」面板点击 Provider 行打开详情</div>
    </div>

    <template v-else>
      <!-- 头部：provider 名 + protocol/来源/凭证徽标 + 快捷操作（仅 custom 条目） -->
      <div class="detail-header">
        <span class="detail-icon">🧠</span>
        <div class="detail-title-block">
          <div class="detail-name-row">
            <span class="detail-name">{{ provider.displayName || provider.id }}</span>
            <span class="protocol-badge">{{ provider.protocol }}</span>
            <span class="origin-badge" :class="isPreset ? 'preset' : 'custom'">
              {{ isPreset ? '预设来源' : '自定义' }}</span>
            <span class="cred-badge" :class="provider.configured ? 'on' : 'off'"
              :title="provider.configured ? '已配置凭证' : '未配置凭证'">
              {{ provider.configured ? '凭证已配置' : '凭证未配置' }}</span>
          </div>
          <div class="detail-sub mono">{{ provider.id }}</div>
        </div>
        <div class="detail-actions">
          <!-- custom 条目：编辑开既有 Dialog、测试连接；preset 条目只读 -->
          <template v-if="!isPreset">
            <button class="op-btn" @click="onEdit">编辑</button>
            <button class="op-btn" :disabled="isTestPending" @click="onTest">
              {{ isTestPending ? '测试中…' : '测试连接' }}</button>
          </template>
        </div>
      </div>

      <!-- 正文（滚动区） -->
      <div class="detail-body">
        <!-- 元信息 -->
        <section class="detail-section">
          <div class="section-title">元信息</div>
          <div class="info-grid">
            <span class="info-label">实例 ID</span>
            <span class="info-value mono">{{ provider.id }}</span>
            <span class="info-label">协议</span>
            <span class="info-value">{{ provider.protocol }}</span>
            <span class="info-label">Base URL</span>
            <span class="info-value mono">{{ provider.baseUrl || '（未设置）' }}</span>
            <span class="info-label">认证方式</span>
            <span class="info-value">{{ authStyleText }}</span>
            <span class="info-label">默认模型</span>
            <span class="info-value mono">{{ provider.defaultModel || '（未设置）' }}</span>
            <span class="info-label">凭证</span>
            <span class="info-value">{{ provider.configured ? '已配置（密钥不回显）' : '未配置——测试与调用将失败' }}</span>
            <template v-if="isPreset">
              <span class="info-label">来源</span>
              <span class="info-value">预设目录条目（id 命中 llm/presets）——本页只读，preset 不可改</span>
            </template>
          </div>
          <p v-if="isPreset" class="section-hint">
            预设来源条目详情页只读；如需调整配置请回「Water 模型」面板操作。
          </p>
        </section>

        <!-- models 列表与 modelLimits 全表（本页核心价值：面板无处看全） -->
        <section class="detail-section">
          <div class="section-title">模型（{{ provider.models?.length ?? 0 }}）与限额</div>
          <div v-if="!provider.models?.length" class="section-empty">（未登记模型）</div>
          <table v-else class="models-table">
            <thead>
              <tr>
                <th>模型</th>
                <th>视觉输入</th>
                <th>contextWindow</th>
                <th>maxOutputTokens</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="m in provider.models" :key="m">
                <td class="mono">{{ m }}</td>
                <td>
                  <span class="vision-flag" :class="{ on: limitsOf(m)?.vision }">
                    {{ limitsOf(m)?.vision ? '✓ 支持' : '—' }}</span>
                </td>
                <td class="mono">{{ limitsOf(m)?.contextWindow ?? '—' }}</td>
                <td class="mono">{{ limitsOf(m)?.maxOutputTokens ?? '—' }}</td>
              </tr>
            </tbody>
          </table>
          <p class="section-hint">
            限额缺省时上下文窗口回落 agent 全局 contextWindow、maxTokens 由协议适配兜底；
            vision 位为图片输入声明（含图请求门控依据），未声明即不支持。
          </p>
        </section>

        <!-- 测试结果（custom 快捷操作就地反馈；与面板行内结果同源共享） -->
        <section v-if="testResultText" class="detail-section">
          <div class="section-title">最近测试</div>
          <p class="test-result" :class="{ error: isTestError }">{{ testResultText }}</p>
        </section>
      </div>
    </template>
  </div>
</template>

<!-- Water Provider 详情页（main 区视图，#water-llm/provider-detail）：
     由 WaterLlmSettingsView 面板行点击 emitViewAction 打开（params.providerId/detailId）。
     数据源 = useWaterLlm 模块级单例 providers（llm/listProviders wire 全量——
     models/modelLimits 随 wire 下发；与面板共享缓存，详情页先开触发惰性首拉）；
     来源徽标按 llm/presets 目录判定（fetchPresets 本地持有，拉取失败降级为
     全自定义口径）。本页核心价值：models 列表与 modelLimits 全表（逐模型
     vision/contextWindow/maxOutputTokens——现有面板无处看全）+ 凭证状态
     （configured 徽标，密钥 write-only 不回显）。只读展示为主：custom 条目给
     快捷操作——编辑开既有 provider-edit-dialog、测试连接复用 testCredential
     （结果写入单例 testResults 与面板共享）；preset 条目（id 命中预设目录）
     只读 + 提示不可改。 -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useWaterLlm } from '@/composables/useWaterLlm'
import { emitViewAction } from '@/composables/useEventBus'
import type { ModelLimits, ProviderPreset } from '@/api/water'

// MainView 按 viewId 单挂载点 v-show 复用组件实例：切 tab 时 data 原地变化，
// 必须 computed 响应（WaterMcpDetailView 的 serverId 同范式），不得 setup 期快照。
const props = defineProps<{
  data?: { providerId?: string }
}>()

const providerId = computed(() => props.data?.providerId || '')

const { providers, loading, testResults, testCredential, fetchPresets } = useWaterLlm()

const provider = computed(() => providers.value.find((p) => p.id === providerId.value) ?? null)

// ── 来源判定：id 命中 llm/presets 目录 → preset（只读）；否则 custom ──

const presets = ref<ProviderPreset[]>([])

onMounted(() => {
  // 拉取失败静默降级（空表=全部按自定义口径；ProviderEditDialog 同款容错）
  fetchPresets().then((list) => { presets.value = list }).catch(() => { /* 降级 */ })
})

const isPreset = computed(() => presets.value.some((p) => p.id === providerId.value))

// ── 展示辅助 ──

/** 认证方式（anthropic 族）：auto=401 自适应降级；显式值锁定；openai 族不适用 */
const authStyleText = computed(() => {
  const style = provider.value?.authStyle
  if (!style || style === 'auto') return 'auto（401 自适应降级）'
  return `${style}（锁定）`
})

/** 每模型限额（modelLimits 键 = 模型 id；无条目 → undefined 全列 —） */
function limitsOf(model: string): ModelLimits | undefined {
  return provider.value?.modelLimits?.[model]
}

// ── custom 快捷操作：编辑（开既有 Dialog 预填）/ 测试连接（复用单例 testCredential） ──

function onEdit(): void {
  if (!provider.value) return
  emitViewAction({
    viewId: '#water-llm/provider-edit-dialog',
    action: 'open',
    params: { provider: provider.value },
  })
}

// testCredential 的 pending 在单例 opPending（键 test:<id>），composable 未透出
// 便捷读取——本页持本地 flag 驱动按钮禁用（结果仍写单例 testResults，与面板共享）
const testPendingFlag = ref(false)

function onTest(): void {
  testPendingFlag.value = true
  testCredential(providerId.value).finally(() => {
    testPendingFlag.value = false
  })
}

const isTestPending = computed(() => testPendingFlag.value)

/** 测试结果文案（模板表达式不可用 as 断言，收敛到 script——与面板同款） */
const testResultText = computed(() => {
  const r = testResults.value[providerId.value]
  if (!r) return ''
  if ('error' in r) return `测试失败：${r.error}`
  return `延迟 ${r.latencyMs}ms · ${r.models} 个模型`
})

const isTestError = computed(() => {
  const r = testResults.value[providerId.value]
  return !!r && 'error' in r
})
</script>

<style scoped>
.water-provider-detail-view {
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

.detail-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  gap: 8px;
  color: var(--text-secondary);
}

.empty-icon { font-size: 32px; opacity: 0.5; }
.empty-title { font-size: 13px; font-weight: 500; color: var(--text-primary); }
.empty-id { font-family: var(--font-mono, 'Consolas', 'Courier New', monospace); font-size: 11px; }
.empty-sub { font-size: 11px; }

.detail-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border-color);
}

.detail-icon { font-size: 28px; }

.detail-title-block {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.detail-name-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.detail-name {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-bright);
}

.protocol-badge,
.origin-badge,
.cred-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
}

.protocol-badge { color: var(--text-secondary); background: var(--bg-light); }

.origin-badge.custom { color: #569cd6; background: rgba(86, 156, 214, 0.12); }
.origin-badge.preset { color: #c586c0; background: rgba(197, 134, 192, 0.12); }

.cred-badge.on { color: #4ec9b0; background: rgba(78, 201, 176, 0.12); }
.cred-badge.off { color: #f14c4c; background: rgba(241, 76, 76, 0.12); }

.detail-sub {
  font-size: 11px;
  color: var(--text-secondary);
}

.mono { font-family: var(--font-mono, 'Consolas', 'Courier New', monospace); }

.detail-actions {
  display: flex;
  gap: 6px;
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

.op-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.detail-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.detail-section {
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

.section-empty { color: var(--text-secondary); }

.section-hint {
  color: var(--text-secondary);
  font-size: 11px;
}

.info-grid {
  display: grid;
  grid-template-columns: 100px 1fr;
  gap: 6px 12px;
  align-items: baseline;
}

.info-label { color: var(--text-secondary); }

.info-value {
  color: var(--text-primary);
  word-break: break-all;
}

/* models × modelLimits 全表 */
.models-table {
  border-collapse: collapse;
  font-size: 11px;
  width: 100%;
}

.models-table th,
.models-table td {
  border: 1px solid var(--border-color);
  padding: 4px 8px;
  text-align: left;
}

.models-table th {
  color: var(--text-secondary);
  background: var(--bg-darkest);
  font-weight: 500;
}

.models-table td.mono { font-family: var(--font-mono, 'Consolas', 'Courier New', monospace); }

.vision-flag { color: var(--text-secondary); }
.vision-flag.on { color: #4ec9b0; }

.test-result {
  margin: 0;
  color: #4ec9b0;
}

.test-result.error { color: #f14c4c; }
</style>
