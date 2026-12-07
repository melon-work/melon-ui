<template>
  <div class="water-tool-detail-view">
    <!-- 加载中（首载无数据时整区提示） -->
    <div v-if="loading && !tool" class="loading-hint">加载工具详情…</div>

    <!-- 空态：未指定条目 / 注册表中不存在（面板外已删除） -->
    <div v-else-if="!tool" class="detail-empty">
      <div class="empty-icon">🛠️</div>
      <div class="empty-title">该工具实现已删除或不存在</div>
      <div class="empty-id">{{ name || '（未指定）' }}{{ contributor ? `@${contributor}` : '' }}</div>
      <div class="empty-sub">请从「Water 工具」面板点击工具行打开详情</div>
    </div>

    <template v-else>
      <!-- 头部：risk 徽标 + name + 来源/替代/禁用徽标 + 快捷操作（仅 custom 组） -->
      <div class="detail-header">
        <span class="detail-icon">🛠️</span>
        <div class="detail-title-block">
          <div class="detail-name-row">
            <span class="risk-badge" :class="`risk-${tool.risk.level}`" :title="riskTitle(tool.risk.level)">{{ tool.risk.level }}</span>
            <span class="detail-name">{{ tool.name }}</span>
            <span class="source-badge">{{ tool.source }}</span>
            <span v-if="tool.shadowedBy" class="shadow-badge">被 {{ tool.shadowedBy }} 替代</span>
            <span v-if="tool.disabled" class="off-badge">已禁用</span>
          </div>
          <div class="detail-sub">实现条目 {{ tool.name }}@{{ tool.contributor }}</div>
        </div>
        <div class="detail-actions">
          <!-- custom 组行内操作（其余来源治理靠面板行内开关） -->
          <template v-if="tool.source === 'custom'">
            <button class="op-btn" @click="onEdit">编辑</button>
            <button class="op-btn danger" @click="confirmDelete">删除</button>
          </template>
        </div>
      </div>

      <!-- 正文（滚动区） -->
      <div class="detail-body">
        <!-- 元信息 -->
        <section class="detail-section">
          <div class="section-title">元信息</div>
          <div class="info-grid">
            <span class="info-label">名称</span>
            <span class="info-value mono">{{ tool.name }}</span>
            <span class="info-label">版本</span>
            <span class="info-value">{{ tool.version || '—' }}</span>
            <span class="info-label">来源</span>
            <span class="info-value">{{ tool.source }}</span>
            <span class="info-label">贡献者</span>
            <span class="info-value mono">{{ tool.contributor }}</span>
            <span class="info-label">通道</span>
            <span class="info-value">{{ tool.isStatic ? '静态（可按条目开关）' : '动态（随 register/unregister 生命周期）' }}</span>
            <span class="info-label">生效态</span>
            <span class="info-value">{{ tool.effective ? '生效（链首胜者）' : '未生效' }}</span>
            <span class="info-label">禁用态</span>
            <span class="info-value">{{ tool.disabled ? '已禁用（胜者被禁 → 链上下一个自动顶上）' : '启用' }}</span>
            <span class="info-label">风险级</span>
            <span class="info-value">{{ riskTitle(tool.risk.level) }}</span>
          </div>
          <!-- 非 custom 条目：治理入口提示（开关留在面板行内） -->
          <p v-if="tool.source !== 'custom'" class="section-hint">
            该来源条目治理（启用/禁用开关）在「Water 工具」面板行内操作；本页仅详情展示。
          </p>
        </section>

        <!-- description 全文 -->
        <section class="detail-section">
          <div class="section-title">描述</div>
          <p class="desc-text">{{ tool.description || '（无描述）' }}</p>
        </section>

        <!-- parametersSchema 格式化 JSON -->
        <section class="detail-section">
          <div class="section-title">parametersSchema</div>
          <pre class="schema-block">{{ formatSchema(tool.parametersSchema) }}</pre>
        </section>

        <!-- custom 条目：执行绑定（rpc 透传） -->
        <section v-if="tool.source === 'custom'" class="detail-section">
          <div class="section-title">执行绑定</div>
          <div class="exec-block">
            <span class="exec-target">{{ tool.execution?.target ?? '（未设置）' }}</span>
            <span class="exec-arrow">→</span>
            <span class="exec-method">{{ tool.execution?.method ?? '（未设置）' }}</span>
          </div>
          <p class="section-hint">调用时 args 平铺为该 RPC 方法的 params 透传执行。</p>
        </section>
      </div>
    </template>

    <!-- 删除确认（复用面板流程：本地数组去掉该条 → 整组重发） -->
    <ModalDialog v-model:visible="deleteDialogVisible" title="删除自定义工具" confirm-text="删除" @confirm="doDelete">
      <p>确定删除自定义工具 "{{ tool?.name }}"？</p>
      <p>删除后整组自定义工具重新注册生效，不可恢复。</p>
    </ModalDialog>
  </div>
</template>

<!-- Water 工具实现详情页（main 区视图，#water-tools/tool-detail）：
     由 WaterToolsView 面板行点击 emitViewAction 打开（params.name/contributor/detailId）。
     数据源 = useWaterTools 模块级单例 impls（tools/status 治理面全量；与面板共享缓存，
     面板先开直接命中，详情页先开触发惰性首拉）。只读展示为主：元信息（来源分组/
     贡献者/通道/生效/禁用/风险级）+ description 全文 + parametersSchema pretty JSON
     （面板无处展开看全，宽幅详情价值所在）。custom 条目给快捷操作：编辑开既有
     tool-edit-dialog、删除走确认弹窗 + saveCustom 整组重发（与面板同款逻辑）；
     非 custom 条目只读——治理开关留在面板行内。 -->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { useWaterTools } from '@/composables/useWaterTools'
import { emitViewAction } from '@/composables/useEventBus'
import { pushNotification } from '@/composables/useNotifications'
import ModalDialog from '@/components/ModalDialog.vue'

// MainView 按 viewId 单挂载点 v-show 复用组件实例：切 tab 时 data 原地变化，
// 必须 computed 响应（WaterSkillDetailView 的 name 同范式），不得 setup 期快照。
const props = defineProps<{
  data?: { name?: string; contributor?: string }
}>()

const name = computed(() => props.data?.name || '')
const contributor = computed(() => props.data?.contributor || '')

const { impls, loading, customTools, saveCustom } = useWaterTools()

/** 实现条目按 name@contributor 定位（唯一键，与面板行 :key 一致） */
const tool = computed(() =>
  impls.value.find((t) => t.name === name.value && t.contributor === contributor.value) ?? null)

// ── 展示辅助 ──

function riskTitle(level: string): string {
  if (level === 'a') return '风险 a 级（只读，免审批）'
  if (level === 'b') return '风险 b 级（写操作，会话级策略）'
  return '风险 c 级（每次调用审批）'
}

/** parametersSchema 缩进格式化（JSON pretty-print；解析失败原样输出） */
function formatSchema(schema: Record<string, any> | undefined): string {
  if (!schema) return '（无）'
  try {
    return JSON.stringify(schema, null, 2)
  } catch {
    return String(schema)
  }
}

// ── custom 快捷操作：编辑（开既有 Dialog 预填）/ 删除（确认 → 整组重发） ──

function onEdit(): void {
  if (!tool.value) return
  emitViewAction({
    viewId: '#water-tools/tool-edit-dialog',
    action: 'open',
    params: { tool: tool.value },
  })
}

const deleteDialogVisible = ref(false)

function confirmDelete(): void {
  deleteDialogVisible.value = true
}

async function doDelete(): Promise<void> {
  const target = tool.value
  if (!target) return
  try {
    await saveCustom(customTools.value.filter((t) => t.name !== target.name))
    pushNotification('success', `自定义工具 "${target.name}" 已删除`, { source: 'water' })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `删除失败：${message}`, { source: 'water' })
  }
}
</script>

<style scoped>
.water-tool-detail-view {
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
  font-family: var(--font-mono, 'Consolas', 'Courier New', monospace);
}

/* risk 徽标：a 绿 / b 黄 / c 红（与面板同款配色） */
.risk-badge {
  font-size: 10px;
  font-weight: 600;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  font-family: var(--font-mono, monospace);
}

.risk-badge.risk-a { color: #4ec9b0; background: rgba(78, 201, 176, 0.12); }
.risk-badge.risk-b { color: #d7ba7d; background: rgba(215, 186, 125, 0.12); }
.risk-badge.risk-c { color: #f14c4c; background: rgba(241, 76, 76, 0.12); }

.source-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  color: var(--text-secondary);
}

.shadow-badge {
  font-size: 10px;
  color: #d7ba7d;
  border: 1px solid rgba(215, 186, 125, 0.4);
  border-radius: 3px;
  padding: 0 5px;
}

.off-badge {
  font-size: 10px;
  color: #f14c4c;
  border: 1px solid rgba(241, 76, 76, 0.4);
  border-radius: 3px;
  padding: 0 5px;
}

.detail-sub {
  font-size: 11px;
  color: var(--text-secondary);
  font-family: var(--font-mono, 'Consolas', 'Courier New', monospace);
}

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

.op-btn.danger { color: #f14c4c; }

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

.section-hint {
  color: var(--text-secondary);
  font-size: 11px;
}

.info-grid {
  display: grid;
  grid-template-columns: 84px 1fr;
  gap: 6px 12px;
  align-items: baseline;
}

.info-label { color: var(--text-secondary); }

.info-value {
  color: var(--text-primary);
  word-break: break-all;
  white-space: pre-wrap;
}

.info-value.mono {
  font-family: var(--font-mono, 'Consolas', 'Courier New', monospace);
}

.desc-text {
  margin: 0;
  color: var(--text-primary);
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

/* schema pretty JSON 折叠块（等宽 + 横向滚动） */
.schema-block {
  margin: 0;
  padding: 10px 12px;
  font-size: 11px;
  line-height: 1.6;
  font-family: var(--font-mono, 'Consolas', 'Courier New', monospace);
  color: var(--text-primary);
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  overflow-x: auto;
  white-space: pre;
}

/* custom 条目执行绑定（rpc 透传） */
.exec-block {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 12px;
  font-family: var(--font-mono, 'Consolas', 'Courier New', monospace);
  word-break: break-all;
}

.exec-target { color: #569cd6; }
.exec-arrow { color: var(--text-secondary); }
.exec-method { color: #c586c0; }
</style>
