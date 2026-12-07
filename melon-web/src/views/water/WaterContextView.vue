<script setup lang="ts">
// ── Context 组装能力目录：共享 preset + 注册 Section（只读；会话用量归 WaterChatView）──
import { computed, onMounted, ref } from 'vue'
import {
  waterApi,
  type ContextCapabilities,
  type ContextPreset,
  type ContextSection,
} from '../../api/water'

const capabilities = ref<ContextCapabilities | null>(null)
const activeTab = ref<'presets' | 'sections'>('presets')
const query = ref('')
const loading = ref(false)
const error = ref('')

async function refresh() {
  loading.value = true
  error.value = ''
  try {
    // 先让后端重聚贡献表（拾取磁盘上新增/移除的声明），再读目录；重聚无权限或
    // 后端不支持时降级为只读目录（context/capabilities 自带冷启动懒兜底）
    try {
      await waterApi.contextRefreshRegistry()
    } catch {
      /* 降级：仅刷新目录视图 */
    }
    capabilities.value = await waterApi.contextCapabilities()
  } catch (e: any) {
    error.value = e?.message ?? '读取 Context 能力失败'
  } finally {
    loading.value = false
  }
}
onMounted(refresh)

const needle = computed(() => query.value.trim().toLowerCase())
const presets = computed(() => (capabilities.value?.presets ?? []).filter((p) =>
  !needle.value || `${p.name} ${p.description ?? ''} ${p.contributor}`.toLowerCase().includes(needle.value)))
const sections = computed(() => (capabilities.value?.sections ?? []).filter((s) =>
  !needle.value || `${s.id} ${sectionDescription(s)} ${s.plugin}`.toLowerCase().includes(needle.value)))

const INJECTION_LABELS: Record<string, string> = {
  system: '系统提示',
  messages_head: '消息头部',
  body: '消息体',
  messages_tail: '消息尾部',
}
const OVERFLOW_LABELS: Record<string, string> = {
  'truncate-tail': '截断尾部',
  degrade: '降级',
  drop: '丢弃',
  fail: '报错',
}
const SECTION_DESCRIPTIONS: Record<string, string> = {
  'agent:identity': 'Agent 身份、运行环境与基本行为约束。',
  'context:project-instructions': '项目指令文件（缺省 AGENTS.md；超限时保留头部并列出剩余章节目录）。',
  'skills:catalog': '当前会话可调用的技能目录。',
  'memory:index': '长期记忆索引及记忆使用说明。',
  'tools:world-state': '本轮文件写操作等动态世界状态。',
  'session:replay': '会话消息历史的原子回放块，由 Context 管道执行。',
}
function sectionDescription(s: ContextSection): string {
  return s.description?.trim() || SECTION_DESCRIPTIONS[s.id] || '由提供插件声明的上下文组装块。'
}
function injectionLabel(value: string): string { return INJECTION_LABELS[value] ?? value }
function overflowLabel(value: string): string { return OVERFLOW_LABELS[value] ?? value }
function cacheLabel(value: string): string { return value === 'stable' ? '稳定内容' : value === 'dynamic' ? '动态内容' : value }
function rendererLabel(s: ContextSection): string {
  if (s.renderer === 'rpc') return '提供者 RPC 渲染'
  if (s.renderer === 'self') return 'Context 管道自行处理'
  return s.renderer
}
function enabled(value: boolean): string { return value ? '启用' : '停用' }
/** 指令文件候选展示：缺省 AGENTS.md；空数组=不加载（跳过该段） */
function instructionFilesLabel(files: string[] | undefined): string {
  if (files === undefined) return 'AGENTS.md'
  return files.length ? files.join('、') : '不加载'
}
function formatValue(value: unknown): string {
  if (typeof value === 'string') return value
  return JSON.stringify(value) ?? String(value)
}
function shrinkLabel(preset: ContextPreset): string {
  const value = preset.assembly.gate.shrinkPerMille / 1000
  return `×${Number(value.toFixed(3))}`
}
</script>

<template>
  <div class="water-context context-catalog">
    <header class="cc-head">
      <div>
        <h2>Context 组装能力</h2>
        <p>共享装配预设与声明的组装块</p>
      </div>
      <button class="cc-refresh" type="button" title="刷新能力目录" :disabled="loading" @click="refresh">↻</button>
    </header>

    <div class="cc-meta" v-if="capabilities">
      <span>registryVersion</span><code>{{ capabilities.registryVersion }}</code>
    </div>

    <div class="cc-tabs" role="tablist">
      <button type="button" role="tab" :aria-selected="activeTab === 'presets'"
        :class="{ active: activeTab === 'presets' }" @click="activeTab = 'presets'">
        Presets <span>{{ capabilities?.presets.length ?? 0 }}</span>
      </button>
      <button type="button" role="tab" :aria-selected="activeTab === 'sections'"
        :class="{ active: activeTab === 'sections' }" @click="activeTab = 'sections'">
        组装块 <span>{{ capabilities?.sections.length ?? 0 }}</span>
      </button>
    </div>

    <input v-model="query" class="cc-search" type="search"
      :placeholder="activeTab === 'presets' ? '搜索 preset…' : '搜索组装块…'" aria-label="搜索 Context 能力" />

    <div v-if="loading" class="cc-state">读取能力目录…</div>
    <div v-else-if="error" class="cc-state cc-error">
      <span>{{ error }}</span><button type="button" @click="refresh">重试</button>
    </div>

    <div v-else-if="activeTab === 'presets'" class="cc-list">
      <article v-for="p in presets" :key="p.name" class="cap-card preset-card">
        <div class="cap-title">
          <code>{{ p.name }}</code><span class="cap-badge">v{{ p.version }}</span>
        </div>
        <p class="cap-description">{{ p.description || '未提供说明' }}</p>
        <div class="cap-provider">贡献者 <code>{{ p.contributor }}</code></div>

        <h3>装配配置</h3>
        <dl class="cap-grid">
          <div><dt>项目指令上限</dt><dd>{{ p.assembly.sections.agentsMdCap }} tokens</dd></div>
          <div class="wide"><dt>项目指令文件</dt><dd>{{ instructionFilesLabel(p.assembly.sections.instructionFiles) }}</dd></div>
          <div><dt>Skills 目录</dt><dd>{{ enabled(p.assembly.sections.skills) }}</dd></div>
          <div><dt>Memory 索引</dt><dd>{{ enabled(p.assembly.sections.memory) }}</dd></div>
          <div><dt>System 预算</dt><dd>{{ p.assembly.budget.system }} tokens</dd></div>
          <div><dt>History 最低预算</dt><dd>{{ p.assembly.budget.historyFloor }} tokens</dd></div>
          <div><dt>最近消息保留</dt><dd>1/{{ p.assembly.replay.keepLastDiv }}，至少 {{ p.assembly.replay.keepLastMin }} 条</dd></div>
          <div><dt>摘要压缩</dt><dd>{{ enabled(p.assembly.replay.summarizer) }}</dd></div>
          <div><dt>工具结果老化</dt><dd>{{ p.assembly.replay.agingK }} 轮 · ≥{{ p.assembly.replay.agingMinTokens }} tokens</dd></div>
          <div class="wide"><dt>老化工具</dt><dd>{{ p.assembly.replay.agingTools.join('、') || '未配置' }}</dd></div>
          <div class="wide"><dt>Usage 锚点门控</dt><dd>{{ p.assembly.gate.anchorThresholdPct }}% 触发 · 窗口 {{ shrinkLabel(p) }}</dd></div>
        </dl>

        <h3>可调参数 <span class="cap-count">{{ p.tunables.length }}</span></h3>
        <div v-if="p.tunables.length" class="tunable-list">
          <div v-for="t in p.tunables" :key="t.name" class="tunable-row">
            <code>{{ t.name }}</code>
            <span>{{ t.type }} · 默认 {{ formatValue(t.default) }}</span>
            <small>{{ t.appliesTo }}</small>
          </div>
        </div>
        <p v-else class="cap-note">没有声明可调参数。</p>
      </article>
      <div v-if="!presets.length" class="cc-state">{{ query ? '没有匹配的 preset' : '暂无已声明 preset' }}</div>
    </div>

    <div v-else class="cc-list">
      <article v-for="s in sections" :key="s.id" class="cap-card section-card">
        <div class="cap-title"><code>{{ s.id }}</code><span v-if="s.version" class="cap-badge">v{{ s.version }}</span></div>
        <p class="cap-description">{{ sectionDescription(s) }}</p>
        <div class="cap-badges">
          <span class="cap-badge">{{ injectionLabel(s.injection) }}</span>
          <span class="cap-badge">{{ cacheLabel(s.cacheHint) }}</span>
          <span class="cap-badge">order {{ s.order }}</span>
        </div>
        <dl class="cap-grid">
          <div class="wide"><dt>提供者</dt><dd><code>{{ s.plugin }}</code></dd></div>
          <div class="wide"><dt>渲染方式</dt><dd>{{ rendererLabel(s) }}</dd></div>
          <div><dt>默认上限</dt><dd>{{ s.defaultCap }} tokens</dd></div>
          <div><dt>超限处理</dt><dd>{{ overflowLabel(s.overflow) }}</dd></div>
          <div><dt>必需块</dt><dd>{{ s.required ? '是' : '否' }}</dd></div>
          <div><dt>持久块</dt><dd>{{ s.persistent ? '是' : '否' }}</dd></div>
          <div><dt>原子块</dt><dd>{{ s.atomic ? '是' : '否' }}</dd></div>
        </dl>
        <details v-if="s.paramsSchema" class="schema-block">
          <summary>参数 Schema</summary>
          <pre>{{ formatValue(s.paramsSchema) }}</pre>
        </details>
      </article>
      <div v-if="!sections.length" class="cc-state">{{ query ? '没有匹配的组装块' : '暂无已声明组装块' }}</div>
    </div>

    <footer class="cc-foot">这里展示声明的组装能力与静态配置；实际内容由会话、Agent 和本轮参数决定。</footer>
  </div>
</template>

<style scoped>
.context-catalog { height: 100%; box-sizing: border-box; overflow-y: auto; padding: 12px; color: var(--text-bright); font-size: 12px; }
.cc-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.cc-head h2 { margin: 0; font-size: 14px; font-weight: 600; }
.cc-head p { margin: 4px 0 0; color: var(--text-secondary); font-size: 11px; }
.cc-refresh { flex: none; border: 0; background: transparent; color: var(--text-secondary); cursor: pointer; font-size: 17px; padding: 0 4px; }
.cc-refresh:hover { color: var(--text-bright); }
.cc-meta { display: flex; gap: 6px; margin-top: 8px; color: var(--text-secondary); font-size: 10px; }
.cc-meta code { color: var(--accent-blue); }
.cc-tabs { display: flex; gap: 4px; margin-top: 12px; padding: 3px; background: var(--bg-dark); border-radius: 7px; }
.cc-tabs button { flex: 1; border: 0; border-radius: 5px; padding: 6px 4px; background: transparent; color: var(--text-secondary); cursor: pointer; }
.cc-tabs button.active { background: var(--bg-medium); color: var(--text-bright); }
.cc-tabs button span { opacity: .65; margin-left: 3px; }
.cc-search { width: 100%; box-sizing: border-box; margin: 10px 0; padding: 7px 9px; border: 1px solid var(--border-color); border-radius: 6px; outline: none; background: var(--bg-dark); color: var(--text-bright); font: inherit; }
.cc-search:focus { border-color: var(--accent-blue); }
.cc-list { display: flex; flex-direction: column; gap: 10px; }
.cap-card { border: 1px solid var(--border-color); border-radius: 8px; background: var(--bg-medium); padding: 10px; }
.cap-title { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.cap-title > code { color: var(--accent-blue); font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
.cap-description { margin: 7px 0; color: var(--text-bright); line-height: 1.5; }
.cap-provider { color: var(--text-secondary); font-size: 10px; overflow-wrap: anywhere; }
.cap-provider code { color: var(--text-secondary); }
.cap-card h3 { margin: 12px 0 7px; color: var(--text-secondary); font-size: 11px; font-weight: 600; }
.cap-count { opacity: .65; }
.cap-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 10px; margin: 0; }
.cap-grid > div { min-width: 0; }
.cap-grid .wide { grid-column: 1 / -1; }
.cap-grid dt { color: var(--text-secondary); font-size: 10px; }
.cap-grid dd { margin: 2px 0 0; overflow-wrap: anywhere; }
.cap-grid dd code { color: var(--text-secondary); }
.cap-badges { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 10px; }
.cap-badge { display: inline-flex; padding: 2px 6px; border-radius: 4px; background: var(--bg-dark); color: var(--text-secondary); font-size: 10px; }
.tunable-list { display: flex; flex-direction: column; gap: 5px; }
.tunable-row { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px; padding: 6px; border-radius: 5px; background: var(--bg-dark); }
.tunable-row code { color: var(--accent-blue); }
.tunable-row span, .tunable-row small { color: var(--text-secondary); overflow-wrap: anywhere; }
.tunable-row small { font-family: var(--font-mono, monospace); font-size: 10px; }
.cap-note { color: var(--text-secondary); font-size: 11px; }
.schema-block { margin-top: 10px; }
.schema-block summary { color: var(--text-secondary); cursor: pointer; }
.schema-block pre { max-height: 240px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text-secondary); font-size: 10px; }
.cc-state { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 24px 8px; color: var(--text-secondary); text-align: center; }
.cc-error { color: var(--accent-red); }
.cc-error button { border: 1px solid var(--border-color); border-radius: 5px; background: var(--bg-medium); color: var(--text-bright); cursor: pointer; padding: 4px 10px; }
.cc-foot { margin: 12px 2px 0; color: var(--text-secondary); font-size: 10px; line-height: 1.5; }
</style>
