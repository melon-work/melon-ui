<template>
  <div class="flow-data-panel" :data-flow-run-id="flowRunId || ''">
    <div class="fdp-toolbar">
      <span class="fdp-title">运行数据</span>
      <span v-if="runIdShort" class="fdp-run">#{{ runIdShort }}</span>
      <div class="fdp-spacer" />
      <button class="fdp-btn" title="刷新（getRun）" @click="load">↻</button>
    </div>
    <div class="fdp-body">
      <div v-if="!flowRunId" class="fdp-empty">未指定运行实例（从流程面板或画布进入运行后可查看产出）</div>
      <div v-else-if="!entries.length" class="fdp-empty">{{ loading ? '加载中…' : '该实例无节点产出' }}</div>
      <details v-for="n in entries" :key="n.nodeId" class="fdp-node" open :data-testid="`fdp-node-${n.nodeId}`">
        <summary>
          <span class="fdp-node-label">{{ n.label }}</span>
          <span class="fdp-node-status" :class="`st-${n.status}`">{{ n.status }}</span>
        </summary>
        <div class="fdp-tree">
          <div v-for="leaf in n.leaves" :key="leaf.path" class="fdp-leaf">
            <div class="fdp-leaf-row">
              <span class="fdp-key">{{ leaf.path }}</span>
              <button
                class="fdp-btn" :data-testid="`copy-${n.nodeId}-${leaf.key}`"
                title="复制整值引用 &{nodes.<节点>.output.<key>}"
                @click="copyRef(n.nodeId, leaf.key)"
              >⇥</button>
            </div>
            <pre class="fdp-value">{{ leaf.text }}</pre>
          </div>
        </div>
      </details>
    </div>
  </div>
</template>

<script setup lang="ts">
// FlowDataPanel —— 运行数据面板（§3.3 新建）：当前 run 的 node_outputs 结构化树；
// 叶节点"复制引用路径"（整值 `&{nodes.<id>.output.<key>}`——编排器粘贴即用）。
// 数据源 flow/getRun（活实例优先）/历史条目；随 onFlowStatusChanged 增量刷新。
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { flowApi, onFlowStatusChanged } from '@/api/flow'
import type { FlowRunHistoryEntry } from '@/api/flow'

const props = defineProps<{ data?: { flowRunId?: string } }>()

const flowRunId = computed(() => props.data?.flowRunId || '')
const runIdShort = computed(() => flowRunId.value.replace(/^flowrun-/, '').slice(0, 8))
const loading = ref(false)
const entry = ref<FlowRunHistoryEntry | null>(null)

interface Leaf { key: string; path: string; text: string }
const entries = computed(() => {
  const run = entry.value
  if (!run) return [] as { nodeId: string; label: string; status: string; leaves: Leaf[] }[]
  return run.nodes.map((n) => {
    const outputs = (n.outputs ?? {}) as Record<string, unknown>
    const leaves: Leaf[] = Object.keys(outputs).length
      ? Object.entries(outputs).map(([k, v]) => ({
          key: k,
          path: k,
          text: typeof v === 'string' ? v : JSON.stringify(v, null, 2),
        }))
      : []
    return { nodeId: n.nodeId, label: n.label, status: n.status, leaves }
  })
})

async function load() {
  if (!flowRunId.value) {
    entry.value = null
    return
  }
  loading.value = true
  try {
    entry.value = await flowApi.getRun(flowRunId.value, '')
  } catch {
    entry.value = null // 实例不存在/历史已删
  } finally {
    loading.value = false
  }
}

function copyRef(nodeId: string, key: string) {
  void navigator.clipboard?.writeText(`&{nodes.${nodeId}.output.${key}}`)
}

let unsub: (() => void) | null = null
onMounted(() => {
  void load()
  // 增量刷新：实例状态变化即重拉（getRun 只读，轻量）
  unsub = onFlowStatusChanged((info) => {
    if (info.flowRunId === flowRunId.value) void load()
  })
})
onUnmounted(() => unsub?.())
watch(flowRunId, () => void load())
</script>

<style scoped>
.flow-data-panel {
  display: flex; flex-direction: column; height: 100%; overflow: hidden;
  background: var(--panel-bg, #1e1e1e); color: var(--panel-fg, #ccc); font-size: 12px;
}
.fdp-toolbar {
  display: flex; align-items: center; gap: 8px; padding: 6px 10px;
  border-bottom: 1px solid var(--border-color); flex-shrink: 0;
}
.fdp-title { font-weight: 600; }
.fdp-run { color: var(--text-secondary); font-size: 10px; font-family: var(--font-mono, monospace); }
.fdp-spacer { flex: 1; }
.fdp-btn {
  background: transparent; border: 1px solid var(--border-color); border-radius: 3px;
  color: inherit; cursor: pointer; font-size: 11px; padding: 1px 6px;
}
.fdp-btn:hover { background: var(--bg-hover, #2a2d30); }
.fdp-body { flex: 1; overflow-y: auto; padding: 6px 10px; }
.fdp-empty { color: var(--text-secondary); padding: 12px 0; }
.fdp-node { margin-bottom: 6px; }
.fdp-node summary {
  display: flex; gap: 8px; align-items: center; cursor: pointer;
  padding: 2px 0; list-style: none;
}
.fdp-node summary::-webkit-details-marker { display: none; }
.fdp-node-label { font-weight: 500; }
.fdp-node-status { font-size: 10px; }
.st-completed { color: var(--accent-green, #6dbf7e); }
.st-failed { color: var(--accent-red, #d73a49); }
.st-running { color: var(--accent-green, #6dbf7e); }
.st-interrupted { color: var(--accent-orange, #e0873a); }
.st-pending { color: var(--text-secondary); }
.st-skipped { color: var(--text-secondary); }
.fdp-leaf { margin: 2px 0 6px 10px; }
.fdp-leaf-row { display: flex; align-items: center; gap: 6px; }
.fdp-key {
  font-family: var(--font-mono, monospace); font-size: 11px;
  color: var(--accent-orange, #e0873a); word-break: break-all;
}
.fdp-value {
  margin: 2px 0 0; padding: 4px 6px; font-size: 10px; font-family: var(--font-mono, monospace);
  background: var(--bg-darkest, #141414); border: 1px solid var(--border-color);
  border-radius: 4px; max-height: 120px; overflow: auto; white-space: pre-wrap; word-break: break-all;
}
</style>
