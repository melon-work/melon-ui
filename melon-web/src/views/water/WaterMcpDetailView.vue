<template>
  <div class="water-mcp-detail-view">
    <!-- 加载中（首载无数据时整区提示） -->
    <div v-if="loading && !server" class="loading-hint">加载 MCP Server 详情…</div>

    <!-- 空态：serverId 无效 / 列表中不存在（面板外已删除） -->
    <div v-else-if="!server" class="detail-empty">
      <div class="empty-icon">🔌</div>
      <div class="empty-title">该 Server 已删除或不存在</div>
      <div class="empty-id">{{ serverId || '（未指定 serverId）' }}</div>
      <div class="empty-sub">请从「Water MCP」面板点击 Server 行打开详情</div>
    </div>

    <template v-else>
      <!-- 头部：id + 传输/状态徽标 + 快捷操作 -->
      <div class="detail-header">
        <span class="detail-icon">🔌</span>
        <div class="detail-title-block">
          <div class="detail-name-row">
            <span class="detail-name">{{ server.id }}</span>
            <span v-if="server.transport" class="transport-badge">{{ server.transport.toUpperCase() }}</span>
            <span class="state-badge" :class="server.state">{{ stateLabel(server.state) }}</span>
          </div>
          <div class="detail-sub">注入工具前缀 mcp_{{ server.id }}_*</div>
        </div>
        <div class="detail-actions">
          <button class="op-btn" :disabled="isPending('test')" @click="onTest">
            {{ pendingLabel('test', '测试连接') }}</button>
          <button class="op-btn" :disabled="isPending('restart')" @click="onRestart">
            {{ pendingLabel('restart', '重启') }}</button>
          <button class="op-btn" @click="openEdit">编辑</button>
          <button class="op-btn danger" @click="confirmDelete">删除</button>
        </div>
      </div>

      <!-- 正文（滚动区） -->
      <div class="detail-body">
        <!-- 运行态 -->
        <section class="detail-section">
          <div class="section-title">运行态</div>
          <div class="info-grid">
            <span class="info-label">状态</span>
            <span class="info-value">{{ stateLabel(server.state) }}</span>
            <span class="info-label">传输</span>
            <span class="info-value">{{ server.transport || '（未知）' }}</span>
            <span class="info-label">注入工具</span>
            <span class="info-value">{{ server.toolCount }} 个</span>
            <span class="info-label">pid</span>
            <span class="info-value">{{ server.pid ?? '—' }}</span>
            <template v-if="server.lastError">
              <span class="info-label">最近错误</span>
              <span class="info-value error-text">{{ server.lastError }}</span>
            </template>
          </div>
        </section>

        <!-- 配置（list 附 config 回显；headers 明文不回传） -->
        <section class="detail-section">
          <div class="section-title">配置</div>
          <div v-if="!server.config" class="section-empty">配置回显不可用（旧后端或配置文件缺失）</div>
          <div v-else class="info-grid">
            <span class="info-label">ID</span>
            <span class="info-value mono">{{ server.id }}</span>
            <template v-if="server.config.url">
              <span class="info-label">URL</span>
              <span class="info-value mono">{{ server.config.url }}</span>
            </template>
            <template v-if="server.config.command">
              <span class="info-label">命令</span>
              <span class="info-value mono">{{ server.config.command }}</span>
              <span class="info-label">参数</span>
              <span class="info-value mono">{{ server.config.args.length ? server.config.args.join(' ') : '（无）' }}</span>
              <span class="info-label">环境变量</span>
              <span class="info-value mono">{{ envText }}</span>
              <span class="info-label">工作目录</span>
              <span class="info-value mono">{{ server.config.cwd || '（缺省）' }}</span>
            </template>
            <span class="info-label">请求头</span>
            <span class="info-value">（不回显——编辑时留空=不修改）</span>
          </div>
        </section>

        <!-- 编辑表单（默认收起，「编辑」展开；headers 密级不回显，留空=沿用已存） -->
        <section v-if="editVisible" class="detail-section">
          <div class="section-title">编辑配置</div>
          <div class="form-row">
            <label>ID（不可改，编辑按 id 定位）</label>
            <input v-model.trim="form.id" class="form-input" disabled />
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
            <textarea v-model="form.headers" class="form-input area" rows="2" placeholder="留空=不修改已存请求头；每行 KEY: VALUE"></textarea>
          </div>
          <p v-if="editError" class="form-error">{{ editError }}</p>
          <p class="form-hint">
            保存即整条目替换并先杀后拉（重启生效）；headers 明文不回显，留空=沿用已存值；启动失败会保留配置并以错误提示标注。
          </p>
          <div class="form-actions">
            <button class="op-btn primary" :disabled="saving" @click="doSave">{{ saving ? '保存中…' : '保存' }}</button>
            <button class="op-btn" :disabled="saving" @click="editVisible = false">取消</button>
          </div>
        </section>
      </div>
    </template>

    <!-- 删除确认 -->
    <ModalDialog v-model:visible="deleteDialogVisible" title="删除 MCP Server" confirm-text="删除" @confirm="doDelete">
      <p>确定删除 Server "{{ server?.id }}"？</p>
      <p>将终止其子进程并反注册注入的工具。</p>
    </ModalDialog>
  </div>
</template>

<!-- Water MCP Server 详情页（main 区视图，#water-mcp/mcp-detail）：
     由 WaterMcpView 面板行点击 emitViewAction 打开（params.serverId/detailId）。
     数据源 = mcp/server/list 的 config 回显（headers 除外——明文不回传）；
     补齐面板缺失的编辑既有 server 缺口：内嵌编辑表单（mcpForm 共享解析/校验，
     保存走 mcp/server/update——headers 留空=后端沿用已存值）。
     快捷操作复用面板 RPC：测试连接（serverTest）/ 重启（serverRestart）/
     删除（确认弹窗 + serverRemove，删后本页转空态）。 -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { mcpApi, type McpServerStatus } from '@/api/water'
import { pushNotification } from '@/composables/useNotifications'
import ModalDialog from '@/components/ModalDialog.vue'
import {
  buildMcpPayload, emptyMcpForm, mcpFormFromConfig, validateTransport, type McpFormState,
} from '@/views/water/components/mcpForm'

// MainView 按 viewId 单挂载点 v-show 复用组件实例：切 tab 时 data 原地变化，
// 必须 computed 响应（WaterSkillDetailView 的 name 同范式），不得 setup 期快照。
const props = defineProps<{
  data?: { serverId?: string }
}>()

const serverId = computed(() => props.data?.serverId || '')
const server = ref<McpServerStatus | null>(null)
const loading = ref(false)

/** 拉列表按 id 查（失败不覆盖旧值——与 WaterMcpView refresh 同约定） */
async function refresh(): Promise<void> {
  loading.value = true
  try {
    const r = await mcpApi.serverList()
    server.value = r.servers?.find((s) => s.id === serverId.value) ?? null
  } catch (e) {
    pushNotification('error', `MCP 列表加载失败：${errText(e)}`, { source: 'water' })
  } finally {
    loading.value = false
  }
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function stateLabel(state: string): string {
  if (state === 'running') return '运行中'
  if (state === 'starting') return '启动中'
  return '已停止'
}

const envText = computed(() => {
  const env = server.value?.config?.env ?? {}
  const keys = Object.keys(env)
  return keys.length ? keys.map((k) => `${k}=${env[k]}`).join('\n') : '（无）'
})

// ── 快捷操作（复用面板 RPC：test / restart / remove） ──

const pending = ref<Record<string, boolean>>({})

function isPending(op: string): boolean {
  return !!pending.value[`${op}:${serverId.value}`]
}

function pendingLabel(op: string, base: string): string {
  return isPending(op) ? `${base}中…` : base
}

async function withPending(op: string, fn: () => Promise<void>): Promise<void> {
  const key = `${op}:${serverId.value}`
  pending.value = { ...pending.value, [key]: true }
  try {
    await fn()
  } finally {
    const next = { ...pending.value }
    delete next[key]
    pending.value = next
  }
}

async function onTest(): Promise<void> {
  await withPending('test', async () => {
    try {
      const r = await mcpApi.serverTest(serverId.value)
      pushNotification('success', `Server "${serverId.value}" 连接测试通过（${r.tools} 工具）`, { source: 'water' })
    } catch (e) {
      pushNotification('error', `测试失败：${errText(e)}`, { source: 'water' })
    }
    await refresh()
  })
}

async function onRestart(): Promise<void> {
  await withPending('restart', async () => {
    try {
      const r = await mcpApi.serverRestart(serverId.value)
      pushNotification('success', `Server "${serverId.value}" 已重启（${r.tools} 工具，registryVersion 已更新）`, { source: 'water' })
    } catch (e) {
      pushNotification('error', `重启失败：${errText(e)}`, { source: 'water' })
    }
    await refresh()
  })
}

// ── 删除（确认弹窗；删后 refresh 落空态） ──

const deleteDialogVisible = ref(false)

function confirmDelete(): void {
  deleteDialogVisible.value = true
}

async function doDelete(): Promise<void> {
  try {
    await mcpApi.serverRemove(serverId.value)
    pushNotification('success', `Server "${serverId.value}" 已删除`, { source: 'water' })
  } catch (e) {
    pushNotification('error', `删除失败：${errText(e)}`, { source: 'water' })
  }
  await refresh()
}

// ── 编辑（mcp/server/update：整条目替换 + 先杀后拉） ──

const editVisible = ref(false)
const editError = ref('')
const saving = ref(false)
const form = ref<McpFormState>(emptyMcpForm())

function openEdit(): void {
  form.value = mcpFormFromConfig(server.value?.id ?? '', server.value?.config)
  editError.value = ''
  editVisible.value = true
}

async function doSave(): Promise<void> {
  const f = form.value
  const transportError = validateTransport(f)
  if (transportError) {
    editError.value = transportError
    return
  }
  saving.value = true
  try {
    const r = await mcpApi.serverUpdate(buildMcpPayload(f))
    if (r.warning) {
      pushNotification('error', `Server "${f.id}" 配置已保存，但启动失败：${r.warning}`, { source: 'water' })
    } else {
      pushNotification('success', `Server "${f.id}" 已保存并注入 ${r.tools} 工具`, { source: 'water' })
    }
    editVisible.value = false
  } catch (e) {
    editError.value = errText(e)
    return
  } finally {
    saving.value = false
  }
  await refresh()
}

onMounted(() => {
  void refresh()
})

// 同一挂载实例切到另一 server tab：serverId 原地变化 → 重拉 + 收起编辑表单
watch(serverId, () => {
  editVisible.value = false
  void refresh()
})
</script>

<style scoped>
.water-mcp-detail-view {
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

.transport-badge,
.state-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
}

.state-badge.running { color: #4ec9b0; background: rgba(78, 201, 176, 0.12); }
.state-badge.starting { color: #d7ba7d; background: rgba(215, 186, 125, 0.12); }
.state-badge.down { color: #f14c4c; background: rgba(241, 76, 76, 0.12); }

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

.op-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.op-btn.danger { color: #f14c4c; }
.op-btn.primary { color: var(--text-bright); border-color: var(--accent-color, #569cd6); }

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

.info-value.error-text { color: #f14c4c; }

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
  background: var(--bg-darkest);
  color: var(--text-primary);
}
.form-input.area { resize: vertical; font-family: inherit; }
.form-input:disabled { opacity: 0.6; }
.form-error { color: #f44336; font-size: 11px; margin: 4px 0; }
.form-hint { color: var(--text-secondary); font-size: 11px; }
.form-actions { display: flex; gap: 6px; }
</style>
