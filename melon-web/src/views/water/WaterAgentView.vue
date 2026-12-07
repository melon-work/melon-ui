<template>
  <div class="water-agent-view">
    <!-- 加载中（首载无数据时整区提示） -->
    <div v-if="loading && agents.length === 0" class="loading-hint">加载 Agent 注册表…</div>

    <!-- 空态 -->
    <div v-else-if="agents.length === 0" class="empty-hint">
      <div class="empty-icon">🤖</div>
      <div class="empty-title">暂无 Agent 定义</div>
      <div class="empty-sub">contributes/agents 目录未发现贡献定义</div>
    </div>

    <!-- agent 卡片列表（点击行 → main 区打开详情页；清单+徽标留面板） -->
    <div v-else class="agent-list">
      <div
        v-for="a in agents"
        :key="a.id"
        class="agent-card"
        @click="openDetail(a)"
      >
        <div class="card-main">
          <span class="agent-name">{{ a.name }}</span>
          <span class="kind-badge">{{ a.kind }}</span>
          <span class="visibility-badge" :class="`vis-${a.visibility}`">{{ visibilityLabel(a.visibility) }}</span>
        </div>
        <div class="agent-id">{{ a.id }}</div>
        <div class="agent-desc">{{ a.description }}</div>
      </div>
    </div>
  </div>
</template>

<!-- Water Agent 注册表面板（#water-agent agent/list 面板，只读）：
     卡片清单（name + id 等宽小字 + description + kind/visibility 徽标）；
     点击卡片经 emitViewAction 在 main 区打开 Agent 详情页
     （#water-agent/agent-detail，params.agentId/detailId——五维度详情迁出面板）。
     只读面板：agent/unregister 不存在，无任何操作按钮与开关。
     headerActions：refresh → 刷新；open-settings(⚙) → main 区运行参数页。 -->
<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { useWaterAgents } from '@/composables/useWaterAgents'
import { onPanelAction, emitViewAction } from '@/composables/useEventBus'
import { type AgentDefinition } from '@/api/water'
import { pushNotification } from '@/composables/useNotifications'

const { agents, loading, refresh } = useWaterAgents()

// ── 行点击 → main 区详情页（detailId 参与 App.vue resolveTabId 去重：
//    重开同一 agent 激活已有 tab 而非新建） ──

function openDetail(a: AgentDefinition): void {
  emitViewAction({
    viewId: '#water-agent/agent-detail',
    action: 'open',
    params: { agentId: a.id, detailId: a.id, title: a.name },
  })
}

// ── ⚙ headerAction → main 区运行参数页（singleton，重开激活已有 tab） ──

function openSettings(): void {
  emitViewAction({ viewId: '#water-agent/agent-settings', action: 'open' })
}

// ── 展示辅助 ──

const visibilityLabels: Record<string, string> = {
  session: '主会话',
  spawned: '子代理',
  internal: '内部',
}

function visibilityLabel(v: string): string {
  return visibilityLabels[v] ?? v
}

// ── headerActions：refresh → 刷新（失败 toast） ──

async function refreshSafe(): Promise<void> {
  try {
    await refresh()
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `刷新 Agent 注册表失败：${message}`, { source: 'water' })
  }
}

let unsubPanel: (() => void) | null = null
onMounted(() => {
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId !== '#water-agent/agent-panel') return
    if (actionId === 'refresh') void refreshSafe()
    // ⚙ → main 区打开运行参数页（singleton，无 params——onMounted 现读配置）
    else if (actionId === 'open-settings') openSettings()
  })
})
onUnmounted(() => {
  unsubPanel?.()
})
</script>

<style scoped>
.water-agent-view {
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

/* ── agent 卡片列表 ── */

.agent-list {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}

.agent-card {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--border-color);
  cursor: pointer;
}

.agent-card:hover { background: var(--bg-hover); }

.card-main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.agent-name {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-bright);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kind-badge,
.visibility-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  flex-shrink: 0;
}

.visibility-badge.vis-session { color: #4ec9b0; background: rgba(78, 201, 176, 0.12); }
.visibility-badge.vis-spawned { color: #569cd6; background: rgba(86, 156, 214, 0.12); }
.visibility-badge.vis-internal { color: #d7ba7d; background: rgba(215, 186, 125, 0.12); }

/* 注册表键：等宽小字 */
.agent-id {
  font-family: var(--font-mono, 'Consolas', 'Courier New', monospace);
  font-size: 10px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* description 单行截断（全文在 main 区详情页） */
.agent-desc {
  font-size: 11px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
