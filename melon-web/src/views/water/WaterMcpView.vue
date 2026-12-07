<template>
  <div class="water-mcp-view">
    <!-- 加载中 -->
    <div v-if="loading && servers.length === 0" class="loading-hint">加载 MCP Server 列表中…</div>

    <!-- 空态 -->
    <div v-else-if="servers.length === 0" class="empty-hint">
      <div class="empty-icon">🔌</div>
      <div class="empty-title">暂无 MCP Server</div>
      <div class="empty-sub">点右上 ＋ 添加 Server（stdio 本地命令，或 http 远程 endpoint）</div>
      <div class="empty-note">注入工具（mcp_&lt;server&gt;_&lt;tool&gt;）默认 A 级，每次调用经审批</div>
    </div>

    <!-- Server 列表 -->
    <div v-else class="server-list">
      <div v-for="s in servers" :key="s.id" class="server-row" title="点击查看详情" @click="openDetail(s)">
        <div class="row-main">
          <span class="state-dot" :class="s.state" :title="stateTitle(s.state)"></span>
          <span class="server-id">{{ s.id }}</span>
          <span v-if="s.transport === 'http'" class="transport-tag">HTTP</span>
          <span class="tool-count" :title="`pid ${s.pid ?? '-'}`">{{ s.toolCount }} 工具</span>
        </div>
        <div class="row-command" :title="s.lastError ?? ''">{{ commandText(s) }}</div>
        <div v-if="s.lastError" class="row-error">{{ s.lastError }}</div>
        <div class="row-actions">
          <!-- click.stop 防误触行点击（行点击开详情，操作留面板） -->
          <button v-if="s.state !== 'running'" class="op-btn" :disabled="isPending(s.id, 'start')"
            @click.stop="onStart(s)">{{ pendingLabel(s.id, 'start', '启动') }}</button>
          <button v-else class="op-btn" :disabled="isPending(s.id, 'restart')"
            @click.stop="onRestart(s)">{{ pendingLabel(s.id, 'restart', '重启') }}</button>
          <button class="op-btn danger" @click.stop="confirmDelete(s)">删除</button>
        </div>
      </div>
    </div>

    <!-- 安全说明脚注 -->
    <div class="footnote">
      注入工具一律 A 级（须审批）；server 崩溃仅影响其工具（failed 回执），不影响其他插件。
    </div>

    <!-- 新增 Server -->
    <ModalDialog v-model:visible="addDialogVisible" title="添加 MCP Server" confirm-text="添加" @confirm="doAdd">
      <div class="form-row">
        <label>ID</label>
        <input v-model.trim="form.id" class="form-input" placeholder="如 github（工具名前缀 mcp_github_）" />
      </div>
      <div class="form-row">
        <label>命令（stdio）</label>
        <input v-model.trim="form.command" class="form-input" placeholder="如 npx / python / uvx（与 URL 二选一）" />
      </div>
      <div class="form-row">
        <label>参数</label>
        <textarea v-model="form.args" class="form-input area" rows="3" placeholder="每行一个参数（路径含空格也不需引号）"></textarea>
      </div>
      <div class="form-row">
        <label>环境变量</label>
        <textarea v-model="form.env" class="form-input area" rows="2" placeholder="可选，每行 KEY=VALUE"></textarea>
      </div>
      <div class="form-row">
        <label>工作目录</label>
        <input v-model.trim="form.cwd" class="form-input" placeholder="可选" />
      </div>
      <div class="form-row">
        <label>URL（http）</label>
        <input v-model.trim="form.url" class="form-input" placeholder="https://…/mcp（streamable HTTP 远程，与命令二选一）" />
      </div>
      <div class="form-row">
        <label>请求头（http）</label>
        <textarea v-model="form.headers" class="form-input area" rows="2" placeholder="可选，每行 KEY: VALUE（如 Authorization: Bearer &lt;key&gt;）"></textarea>
      </div>
      <p v-if="addError" class="form-error">{{ addError }}</p>
      <p class="form-hint">stdio（命令）与 http（URL）二选一；添加即拉起并注入工具，启动失败会保留配置并在列表标注。</p>
    </ModalDialog>

    <!-- 删除确认 -->
    <ModalDialog v-model:visible="deleteDialogVisible" title="删除 MCP Server" confirm-text="删除" @confirm="doDelete">
      <p>确定删除 Server "{{ deleteTarget?.id }}"？</p>
      <p>将终止其子进程并反注册注入的工具。</p>
    </ModalDialog>
  </div>
</template>

<!-- MCP Server 管理面板（SP5 后端 mcp/server/* 的前端面）：
     清单留面板（状态/工具数/pid + 启动/重启/删除 + 新增表单）；
     点击 Server 行经 emitViewAction 在 main 区打开详情页
     （#water-mcp/mcp-detail，params.serverId/detailId——配置回显/编辑迁出面板）。
     直调 mcpApi（单视图无共享态，不设 composable）；错误经 pushNotification。 -->
<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { mcpApi, type McpServerStatus } from '@/api/water'
import { onPanelAction, emitViewAction } from '@/composables/useEventBus'
import { pushNotification } from '@/composables/useNotifications'
import ModalDialog from '@/components/ModalDialog.vue'
import {
  buildMcpPayload, emptyMcpForm, validateTransport, type McpFormState,
} from '@/views/water/components/mcpForm'

const servers = ref<McpServerStatus[]>([])
const loading = ref(false)
const pending = ref<Record<string, boolean>>({})

async function refresh(): Promise<void> {
  loading.value = true
  try {
    const r = await mcpApi.serverList()
    servers.value = r.servers ?? []
  } catch (e) {
    pushNotification('error', `MCP 列表加载失败：${errText(e)}`, { source: 'water' })
  } finally {
    loading.value = false
  }
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function stateTitle(state: string): string {
  if (state === 'running') return '运行中'
  if (state === 'starting') return '启动中'
  return '已停止'
}

function commandText(s: McpServerStatus): string {
  // 面板清单不展示命令/URL（长度）——摘要即可，配置回显/编辑在 main 区详情页
  if (s.state !== 'running') return s.lastError ? '启动失败' : '已停止'
  const left = s.transport === 'http' ? 'HTTP 远程' : `pid ${s.pid ?? '-'}`
  return `${left} · ${s.toolCount} 个注入工具`
}

// ── 行点击 → main 区详情页（detailId=serverId 参与 App.vue resolveTabId 去重：
//    重开同一 server 激活已有 tab 而非新建） ──

function openDetail(s: McpServerStatus): void {
  emitViewAction({
    viewId: '#water-mcp/mcp-detail',
    action: 'open',
    params: { serverId: s.id, detailId: s.id, title: s.id },
  })
}

function isPending(id: string, op: string): boolean {
  return !!pending.value[`${op}:${id}`]
}

function pendingLabel(id: string, op: string, base: string): string {
  return isPending(id, op) ? `${base}中…` : base
}

async function withPending(op: string, id: string, fn: () => Promise<void>): Promise<void> {
  const key = `${op}:${id}`
  pending.value = { ...pending.value, [key]: true }
  try {
    await fn()
  } finally {
    const next = { ...pending.value }
    delete next[key]
    pending.value = next
  }
}

async function onStart(s: McpServerStatus): Promise<void> {
  await withPending('start', s.id, async () => {
    try {
      const r = await mcpApi.serverTest(s.id)
      pushNotification('success', `Server "${s.id}" 已启动（${r.tools} 工具）`, { source: 'water' })
    } catch (e) {
      pushNotification('error', `启动失败：${errText(e)}`, { source: 'water' })
    }
    await refresh()
  })
}

async function onRestart(s: McpServerStatus): Promise<void> {
  await withPending('restart', s.id, async () => {
    try {
      const r = await mcpApi.serverRestart(s.id)
      pushNotification('success', `Server "${s.id}" 已重启（${r.tools} 工具，registryVersion 已更新）`, { source: 'water' })
    } catch (e) {
      pushNotification('error', `重启失败：${errText(e)}`, { source: 'water' })
    }
    await refresh()
  })
}

// ── 删除 ──

const deleteDialogVisible = ref(false)
const deleteTarget = ref<McpServerStatus | null>(null)

function confirmDelete(s: McpServerStatus): void {
  deleteTarget.value = s
  deleteDialogVisible.value = true
}

async function doDelete(): Promise<void> {
  const target = deleteTarget.value
  deleteTarget.value = null
  if (!target) return
  try {
    await mcpApi.serverRemove(target.id)
    pushNotification('success', `Server "${target.id}" 已删除`, { source: 'water' })
  } catch (e) {
    pushNotification('error', `删除失败：${errText(e)}`, { source: 'water' })
  }
  await refresh()
}

// ── 新增（字段/解析/校验与详情页编辑表单共享：components/mcpForm） ──

const addDialogVisible = ref(false)
const addError = ref('')
const form = ref<McpFormState>(emptyMcpForm())

function openAdd(): void {
  form.value = emptyMcpForm()
  addError.value = ''
  addDialogVisible.value = true
}

async function doAdd(): Promise<void> {
  const f = form.value
  if (!f.id) {
    addError.value = 'ID 必填'
    return
  }
  if (!/^[a-z0-9-]+$/.test(f.id)) {
    addError.value = 'ID 仅允许小写字母/数字/连字符（用于工具名前缀）'
    return
  }
  if (servers.value.some((s) => s.id === f.id)) {
    addError.value = `ID "${f.id}" 已存在（编辑既有 Server 请从详情页）`
    return
  }
  const transportError = validateTransport(f)
  if (transportError) {
    addError.value = transportError
    return
  }
  try {
    const r = await mcpApi.serverAdd(buildMcpPayload(f))
    if (r.warning) {
      pushNotification('error', `Server "${f.id}" 配置已保存，但启动失败：${r.warning}`, { source: 'water' })
    } else {
      pushNotification('success', `Server "${f.id}" 已添加并注入 ${r.tools} 工具`, { source: 'water' })
    }
    addDialogVisible.value = false
  } catch (e) {
    addError.value = errText(e)
    return
  }
  await refresh()
}

// ── headerActions：new / refresh ──

let unsubPanel: (() => void) | null = null
onMounted(() => {
  void refresh()
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    // 批 0 迁移后视图经 manifest 贡献注册，id = ${pluginId}/${localId} 全名
    if (viewId !== '#water-mcp/mcp-settings') return
    if (actionId === 'new') {
      openAdd()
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
.water-mcp-view {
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
.empty-note { font-size: 11px; opacity: 0.75; }

.server-list {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}

.server-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-light, #eee);
  cursor: pointer; /* 行点击开详情 */
}
.server-row:hover { background: var(--bg-hover, rgba(0,0,0,0.03)); }

.row-main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.state-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
  background: #999;
}
.state-dot.running { background: #4caf50; }
.state-dot.down { background: #f44336; }
.state-dot.starting { background: #ff9800; }

.server-id { font-weight: 500; color: var(--text-primary); }
.transport-tag {
  font-size: 10px;
  padding: 0 4px;
  border: 1px solid var(--border-light, #ddd);
  border-radius: 3px;
  color: var(--text-secondary);
  flex: none;
}
.tool-count { color: var(--text-secondary); }

.row-command {
  flex: 1;
  min-width: 120px;
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.row-error {
  width: 100%;
  color: #f44336;
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.row-actions { display: flex; gap: 4px; }

.op-btn {
  padding: 2px 8px;
  font-size: 11px;
  border: 1px solid var(--border-light, #ddd);
  border-radius: 3px;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
}
.op-btn:hover:not(:disabled) { background: var(--bg-hover, rgba(0,0,0,0.06)); }
.op-btn:disabled { opacity: 0.5; cursor: default; }
.op-btn.danger { color: #f44336; }

.footnote {
  padding: 6px 10px;
  color: var(--text-secondary);
  font-size: 11px;
  border-top: 1px solid var(--border-light, #eee);
}

.form-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
}
.form-row label { font-size: 11px; color: var(--text-secondary); }
.form-input {
  padding: 4px 8px;
  font-size: 12px;
  border: 1px solid var(--border-light, #ddd);
  border-radius: 3px;
}
.form-input.area { resize: vertical; font-family: inherit; }
.form-error { color: #f44336; font-size: 11px; margin: 4px 0; }
.form-hint { color: var(--text-secondary); font-size: 11px; }
</style>
