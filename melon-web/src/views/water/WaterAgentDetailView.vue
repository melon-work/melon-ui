<template>
  <div class="water-agent-detail-view">
    <!-- 加载中（首载无数据时整区提示） -->
    <div v-if="loading && agents.length === 0" class="loading-hint">加载 Agent 注册表…</div>

    <!-- 空态：agentId 无效 / 注册表中不存在（已注销） -->
    <div v-else-if="!agent" class="detail-empty">
      <div class="empty-icon">🤖</div>
      <div class="empty-title">该 Agent 已注销或不存在</div>
      <div class="empty-id">{{ agentId || '（未指定 agentId）' }}</div>
    </div>

    <template v-else>
      <!-- 头部：名称 + kind/visibility 徽标 + 注册表键 -->
      <div class="detail-header">
        <span class="detail-icon">🤖</span>
        <div class="detail-title-block">
          <div class="detail-name-row">
            <span class="detail-name">{{ agent.name }}</span>
            <span class="detail-version">v{{ agent.version }}</span>
            <span v-if="isDefault" class="default-badge" title="出厂缺省 agent">默认</span>
            <span class="kind-badge">{{ agent.kind }}</span>
            <span class="visibility-badge" :class="`vis-${agent.visibility}`">{{ visibilityLabel(agent.visibility) }}</span>
          </div>
          <div class="detail-id">{{ agent.id }}</div>
        </div>
      </div>

      <!-- 正文（滚动区）：description + 五维度分组 -->
      <div class="detail-body">
        <section class="detail-section">
          <div class="section-title">描述</div>
          <div class="detail-desc">{{ agent.description }}</div>
        </section>

        <section class="detail-section">
          <div class="section-title">persona</div>
          <div class="persona-text">{{ agent.persona || '（身份由 context 承担）' }}</div>
        </section>

        <section class="detail-section">
          <div class="section-title">context 装配</div>
          <div class="info-grid">
            <span class="info-label">preset</span>
            <span class="info-value">{{ agent.context.preset }}</span>
            <template v-if="contextParams.length > 0">
              <template v-for="p in contextParams" :key="p.key">
                <span class="info-label">{{ p.key }}</span>
                <span class="info-value">{{ p.value }}</span>
              </template>
            </template>
            <template v-else>
              <span class="info-label"></span>
              <span class="info-none">（无覆盖参数，preset 缺省装配）</span>
            </template>
          </div>
        </section>

        <section class="detail-section">
          <div class="section-title">tools</div>
          <div class="info-grid">
            <span class="info-label">allow</span>
            <span class="info-value">{{ agent.tools.allow.length > 0 ? agent.tools.allow.join('、') : '（空 = 全量可用）' }}</span>
            <span class="info-label">deny</span>
            <span class="info-value" :class="{ 'deny-list': agent.tools.deny.length > 0 }">
              {{ agent.tools.deny.length > 0 ? agent.tools.deny.join('、') : '（无）' }}
            </span>
          </div>
        </section>

        <section class="detail-section">
          <div class="section-title">loop</div>
          <div class="info-grid">
            <span class="info-label">mode</span>
            <span class="info-value">{{ agent.loop.mode }}</span>
            <span class="info-label">maxTurns</span>
            <span class="info-value">{{ agent.loop.maxTurns }}</span>
            <span class="info-label">oscillation</span>
            <span class="info-value">{{ agent.loop.oscillation }}</span>
            <span class="info-label">handoff</span>
            <span class="info-value">×{{ handoffText }}</span>
          </div>
        </section>

        <section class="detail-section">
          <div class="section-title">其他</div>
          <div class="info-grid">
            <span class="info-label">approval</span>
            <span class="info-value">{{ agent.approval }}</span>
            <span class="info-label">defaultModel</span>
            <span class="info-value">{{ agent.defaultModel || '（继承全局）' }}</span>
            <span class="info-label">spawn</span>
            <span class="info-value">{{ agent.spawn.length > 0 ? agent.spawn.join('、') : '（无）' }}</span>
            <span class="info-label">ledger</span>
            <span class="info-value">{{ agent.ledger }}</span>
            <span v-if="agent.origin" class="info-label">origin</span>
            <span v-if="agent.origin" class="info-value">{{ agent.origin }}</span>
            <span class="info-label">requiresWorkspace</span>
            <span class="info-value">{{ agent.requiresWorkspace === false ? '否（对话型）' : '是（项目型）' }}</span>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>

<!-- Water Agent 详情页（main 区视图，#water-agent/agent-detail）：
     由 WaterAgentView 面板行点击 emitViewAction 打开（params.agentId）；
     数据源 = useWaterAgents 模块级单例（与面板共享 agent/list 缓存，
     面板先开则直接命中；详情页先开则触发惰性首拉）。
     五维度详情（persona / context 装配 / tools / loop / 其他）自面板内展开
     模板迁移，适配 main 宽度排版（PluginDetailView 的头部+分区风格）。
     只读视图：agent/unregister 不存在，无任何操作按钮。 -->
<script setup lang="ts">
import { computed } from 'vue'
import { useWaterAgents } from '@/composables/useWaterAgents'
import { type AgentDefinition } from '@/api/water'

// MainView 按 viewId 单挂载点 v-show 复用组件实例：切 tab 时 data 原地变化，
// 必须 computed 响应（PluginDetailView 的 pluginId 同范式），不得 setup 期快照。
const props = defineProps<{
  data?: { agentId?: string }
}>()

const { agents, loading } = useWaterAgents()

const agentId = computed(() => props.data?.agentId || '')
const agent = computed(() => agents.value.find((a) => a.id === agentId.value))

/** isDefault 为 wire 可选字段（orchestrator 携带；类型面可选访问兼容旧后端缺省） */
const isDefault = computed(
  () => (agent.value as (AgentDefinition & { isDefault?: boolean }) | undefined)?.isDefault === true,
)

// ── 展示辅助（自 WaterAgentView 迁移） ──

const visibilityLabels: Record<string, string> = {
  session: '主会话',
  spawned: '子代理',
  internal: '内部',
}

function visibilityLabel(v: string): string {
  return visibilityLabels[v] ?? v
}

/** context.params 键值投影（可能缺省/为空；boolean → 开/关） */
const contextParams = computed<{ key: string; value: string }[]>(() => {
  const params = agent.value?.context?.params
  if (!params) return []
  return Object.entries(params).map(([key, v]) => {
    const value = typeof v === 'boolean' ? (v ? '开' : '关') : String(v)
    return { key, value }
  })
})

/** handoffPerMille（千分比）→ ×0.X 形式（800 → ×0.8） */
const handoffText = computed(() =>
  ((agent.value?.loop.handoffPerMille ?? 0) / 1000).toFixed(1),
)
</script>

<style scoped>
.water-agent-detail-view {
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

.empty-icon {
  font-size: 32px;
  opacity: 0.5;
}

.empty-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.empty-id {
  font-family: var(--font-mono, 'Consolas', 'Courier New', monospace);
  font-size: 11px;
}

.detail-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border-color);
}

.detail-icon {
  font-size: 32px;
}

.detail-title-block {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.detail-name-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.detail-name {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-bright);
}

.detail-version {
  font-size: 12px;
  color: var(--text-secondary);
}

.default-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  color: #4ec9b0;
  background: rgba(78, 201, 176, 0.12);
  border: 1px solid var(--border-color);
}

.kind-badge,
.visibility-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
}

.visibility-badge.vis-session { color: #4ec9b0; background: rgba(78, 201, 176, 0.12); }
.visibility-badge.vis-spawned { color: #569cd6; background: rgba(86, 156, 214, 0.12); }
.visibility-badge.vis-internal { color: #d7ba7d; background: rgba(215, 186, 125, 0.12); }

.detail-id {
  font-size: 11px;
  font-family: var(--font-mono, 'Consolas', 'Courier New', monospace);
  color: var(--text-secondary);
}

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

.detail-desc {
  color: var(--text-primary);
  line-height: 1.6;
}

.persona-text {
  color: var(--text-primary);
  white-space: pre-wrap;
  word-break: break-all;
  line-height: 1.6;
}

.info-grid {
  display: grid;
  grid-template-columns: 120px 1fr;
  gap: 6px 12px;
  align-items: baseline;
}

.info-label {
  color: var(--text-secondary);
}

.info-value {
  color: var(--text-primary);
  word-break: break-all;
}

.info-value.deny-list { color: #f14c4c; }

.info-none {
  color: var(--text-secondary);
}
</style>
