<template>
  <div class="water-tools-view">
    <!-- 加载中（首载无数据时整区提示） -->
    <div v-if="loading && impls.length === 0" class="loading-hint">加载工具注册表中…</div>

    <!-- 空态 -->
    <div v-else-if="impls.length === 0" class="empty-hint">
      <div class="empty-icon">🛠️</div>
      <div class="empty-title">暂无工具</div>
      <div class="empty-sub">注册表为空；点右上 ＋ 新增自定义工具</div>
    </div>

    <!-- 分组列表（自定义 → 内置 → 插件贡献 → 注入来源按 source 聚合） -->
    <div v-else class="tool-groups">
      <div v-for="g in groups" :key="g.key" class="tool-group">
        <div class="group-header">
          <span class="group-title">{{ g.label }}</span>
          <span class="group-count">{{ g.tools.length }}</span>
          <!-- custom 组专属：清空自定义（整组 unregister） -->
          <button
            v-if="g.key === 'custom' && g.tools.length > 0"
            class="group-op danger"
            @click="confirmClear"
          >清空自定义</button>
        </div>

        <div
          v-for="t in g.tools"
          :key="`${g.key}/${t.name}/${t.contributor}`"
          class="tool-row"
          :class="{
            custom: t.source === 'custom',
            shadowed: !!t.shadowedBy,
            off: t.disabled,
          }"
          title="点击查看详情"
          @click="openDetail(t)"
        >
          <div class="row-main">
            <span class="risk-badge" :class="`risk-${t.risk.level}`" :title="riskTitle(t.risk.level)">{{ t.risk.level }}</span>
            <span class="tool-name">{{ t.name }}</span>
            <span v-if="t.source === 'custom' && t.execution" class="exec-hint" :title="`绑定 ${t.execution.target} → ${t.execution.method}`">⇄ {{ t.execution.target }}</span>
            <span v-if="t.shadowedBy" class="shadow-badge">被 {{ t.shadowedBy }} 替代</span>
            <span class="tool-source" :title="t.isStatic ? `贡献者 ${t.contributor}` : undefined">{{ t.source }}</span>
            <!-- custom 组行内操作（click.stop 防误触行点击——行点击开详情，操作留面板） -->
            <div v-if="t.source === 'custom'" class="row-actions" @click.stop>
              <button class="op-btn" @click="onEdit(t)">编辑</button>
              <button class="op-btn danger" @click="confirmDelete(t)">删除</button>
            </div>
            <ToggleSwitch
              v-if="t.isStatic"
              class="row-switch"
              :model-value="!t.disabled"
              :busy="togglingKey === `${t.name}@${t.contributor}`"
              :aria-label="`${t.disabled ? '恢复' : '禁用'}工具 ${t.name}`"
              :title="t.disabled
                ? '恢复该实现（若其位于链首则重新生效）'
                : '禁用该实现（胜者被禁 → 链上下一个自动顶上；全部禁用 = 工具消失）'"
              @update:model-value="toggleDisabled(t)"
            />
          </div>
          <!-- description 单行截断（全文/schema/绑定见详情页） -->
          <div class="tool-desc">{{ t.description }}</div>
        </div>
      </div>
    </div>

    <!-- 删除确认 -->
    <ModalDialog
      v-model:visible="deleteDialogVisible"
      title="删除自定义工具"
      confirm-text="删除"
      @confirm="doDelete"
    >
      <p>确定删除自定义工具 "{{ deleteTarget?.name }}"？</p>
      <p>删除后整组自定义工具重新注册生效，不可恢复。</p>
    </ModalDialog>

    <!-- 清空确认 -->
    <ModalDialog
      v-model:visible="clearDialogVisible"
      title="清空自定义工具"
      confirm-text="清空"
      @confirm="doClear"
    >
      <p>确定清空全部 {{ customTools.length }} 个自定义工具？</p>
      <p>清空即整组注销（tools/unregister），不可恢复。</p>
    </ModalDialog>
  </div>
</template>

<!-- Water 工具注册表面板（#water-tools tools/status 治理面，贡献化第二批）：
     分组显示（自定义 custom / 内置 builtin / 插件贡献 plugin:<短名> / 注入来源
     agent/skill/memory/mcp:<id>；组标题带计数）。清单+治理留面板、详情进 main
     （water-detail-p2）：工具行 = risk 徽标（a 绿/b 黄/c 红）+ name（等宽）+
     替代角标（被 <胜者 source> 替代——同名多实现链，registry 先注册者胜、
     builtin 链底）+ source 小字（静态条目悬浮贡献者）+ 行内开关（静态通道条目；
     胜者被禁 → 链上下一个自动顶上）+ description 单行截断；点击行经
     emitViewAction 在 main 区打开详情页（#water-tools/tool-detail，
     params.name/contributor/detailId——schema 全文/执行绑定/元信息宽幅展示）。
     custom 组行内编辑/删除（click.stop）+ 组头"清空自定义"。
     headerActions：new → 打开编辑 Dialog（新建态）；refresh → 刷新。 -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useWaterTools } from '@/composables/useWaterTools'
import { onPanelAction, emitViewAction } from '@/composables/useEventBus'
import { type ToolDescriptor, type ToolImplInfo } from '@/api/water'
import ToggleSwitch from '@/components/ToggleSwitch.vue'
import { pushNotification } from '@/composables/useNotifications'
import ModalDialog from '@/components/ModalDialog.vue'

const { impls, loading, customTools, refresh, saveCustom, clearCustom, setDisabled } = useWaterTools()

// ── 分组：custom → builtin → plugin:* → agent → skill → memory → mcp:* ──

interface ToolGroup {
  key: string
  label: string
  tools: ToolImplInfo[]
}

const GROUP_ORDER: Record<string, number> = { custom: 0, builtin: 1, agent: 3, skill: 4, memory: 5 }
const GROUP_LABELS: Record<string, string> = {
  custom: '自定义',
  builtin: '内置',
  agent: 'agent 注入',
  skill: 'skill 注入',
  memory: 'memory 注入',
}

function groupOrder(key: string): number {
  if (key.startsWith('plugin:')) return 2
  if (key.startsWith('mcp:')) return 6
  return GROUP_ORDER[key] ?? 7
}

function groupLabel(key: string): string {
  if (key.startsWith('plugin:')) return `插件 · ${key.slice(7)}`
  if (key.startsWith('mcp:')) return `MCP · ${key.slice(4)}`
  return GROUP_LABELS[key] ?? key
}

const groups = computed<ToolGroup[]>(() => {
  const map = new Map<string, ToolImplInfo[]>()
  for (const t of impls.value) {
    const list = map.get(t.source) ?? []
    list.push(t)
    map.set(t.source, list)
  }
  return [...map.entries()]
    .sort((a, b) => groupOrder(a[0]) - groupOrder(b[0]))
    .map(([key, list]) => ({ key, label: groupLabel(key), tools: list }))
})

// ── risk 徽标（a 绿 / b 黄 / c 红；c 级=每次调用审批） ──

function riskTitle(level: string): string {
  if (level === 'a') return '风险 a 级（只读，免审批）'
  if (level === 'b') return '风险 b 级（写操作，会话级策略）'
  return '风险 c 级（每次调用审批）'
}

// ── 行点击 → main 区详情页（detailId=name@contributor 与行 :key 同源，
//    同一实现条目重复点击去重为同一 tab） ──

function openDetail(t: ToolImplInfo): void {
  emitViewAction({
    viewId: '#water-tools/tool-detail',
    action: 'open',
    params: { name: t.name, contributor: t.contributor, detailId: `${t.name}@${t.contributor}`, title: t.name },
  })
}

// ── 按实现条目开关（静态通道；胜者被禁链上下一个顶上） ──

const togglingKey = ref<string | null>(null)

async function toggleDisabled(t: ToolImplInfo): Promise<void> {
  if (togglingKey.value) return
  togglingKey.value = `${t.name}@${t.contributor}`
  try {
    await setDisabled(t.name, t.contributor, !t.disabled)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `工具开关更新失败：${message}`, { source: 'water' })
  } finally {
    togglingKey.value = null
  }
}

// ── 编辑：打开 Dialog 预填（params.tool） ──

function onEdit(t: ToolDescriptor): void {
  emitViewAction({
    viewId: '#water-tools/tool-edit-dialog',
    action: 'open',
    params: { tool: t },
  })
}

// ── 删除流程：确认 → 本地数组去掉该条 → 整组重发（upsert） ──

const deleteDialogVisible = ref(false)
const deleteTarget = ref<ToolDescriptor | null>(null)

function confirmDelete(t: ToolDescriptor): void {
  deleteTarget.value = t
  deleteDialogVisible.value = true
}

async function doDelete(): Promise<void> {
  const target = deleteTarget.value
  deleteTarget.value = null
  if (!target) return
  try {
    await saveCustom(customTools.value.filter((t) => t.name !== target.name))
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `删除失败：${message}`, { source: 'water' })
  }
}

// ── 清空自定义：确认 → 整组 unregister ──

const clearDialogVisible = ref(false)

function confirmClear(): void {
  clearDialogVisible.value = true
}

async function doClear(): Promise<void> {
  try {
    await clearCustom()
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `清空失败：${message}`, { source: 'water' })
  }
}

// ── headerActions：new → 打开编辑 Dialog（新建态无 params）；refresh → 刷新 ──

async function refreshSafe(): Promise<void> {
  try {
    await refresh()
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `刷新工具注册表失败：${message}`, { source: 'water' })
  }
}

let unsubPanel: (() => void) | null = null
onMounted(() => {
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId !== '#water-tools/tools-panel') return
    if (actionId === 'new') {
      emitViewAction({ viewId: '#water-tools/tool-edit-dialog', action: 'open' })
    } else if (actionId === 'refresh') {
      void refreshSafe()
    }
  })
})
onUnmounted(() => {
  unsubPanel?.()
})
</script>

<style scoped>
.water-tools-view {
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

/* ── 分组列表 ── */

.tool-groups {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}

.group-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px 3px;
  position: sticky;
  top: 0;
  background: var(--bg-dark);
  border-bottom: 1px solid var(--border-color);
}

.group-title {
  font-size: 11px;
  font-weight: 500;
  color: var(--text-primary);
}

.group-count {
  font-size: 10px;
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 0 6px;
}

.group-op {
  margin-left: auto;
  padding: 1px 8px;
  font-size: 10px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  background: var(--bg-darkest);
  color: var(--text-secondary);
  cursor: pointer;
}

.group-op:hover { color: #f14c4c; border-color: #f14c4c; }

/* ── 工具行 ── */

.tool-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
  cursor: pointer;
}

.tool-row:hover { background: var(--bg-hover); }

/* 被替代/被禁实现：名字与描述弱化（治理面可见性保留） */
.tool-row.shadowed .tool-name,
.tool-row.shadowed .tool-desc { color: var(--text-secondary); opacity: 0.6; }
.tool-row.off .tool-name,
.tool-row.off .tool-desc { opacity: 0.45; }

.row-main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

/* risk 徽标：a 绿 / b 黄 / c 红 */
.risk-badge {
  font-size: 10px;
  font-weight: 600;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  flex-shrink: 0;
  font-family: var(--font-mono, monospace);
}

.risk-badge.risk-a { color: #4ec9b0; background: rgba(78, 201, 176, 0.12); }
.risk-badge.risk-b { color: #d7ba7d; background: rgba(215, 186, 125, 0.12); }
.risk-badge.risk-c { color: #f14c4c; background: rgba(241, 76, 76, 0.12); }

.tool-name {
  font-size: 12px;
  font-family: var(--font-mono, monospace);
  color: var(--text-bright);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex-shrink: 1;
  min-width: 0;
}

/* custom 条目收起态的绑定速览（target 短提示） */
.exec-hint {
  font-size: 10px;
  color: #569cd6;
  flex-shrink: 0;
}

.tool-source {
  font-size: 10px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

/* 行内开关推到行尾（状态/操作列统一右对齐，与贡献点/技能面板一致） */
.row-switch { margin-left: auto; }

/* 被替代角标（胜者 source 标签）与已禁用角标 */
.shadow-badge {
  font-size: 10px;
  color: #d7ba7d;
  border: 1px solid rgba(215, 186, 125, 0.4);
  border-radius: 3px;
  padding: 0 5px;
  flex-shrink: 0;
}

/* description 单行截断（全文与 schema 见详情页） */
.tool-desc {
  font-size: 11px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding-left: 2px;
}

/* custom 组行内操作（行点击开详情——.stop 防误触；无开关条目推到行尾） */
.row-actions {
  display: flex;
  gap: 4px;
  margin-left: auto;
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
</style>
