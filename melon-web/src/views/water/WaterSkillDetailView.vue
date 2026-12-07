<template>
  <div class="water-skill-detail-view">
    <!-- 空态：未指定技能名（tab 恢复等场景） -->
    <div v-if="!skillName" class="detail-empty">
      <div class="empty-icon">⚡</div>
      <div class="empty-title">未指定技能</div>
      <div class="empty-sub">请从「Water 技能」面板点击技能行打开详情</div>
    </div>

    <template v-else>
      <!-- 头部：技能名 + 来源/遮蔽/禁用徽标 -->
      <div class="detail-header">
        <span class="detail-icon">⚡</span>
        <div class="detail-title-block">
          <div class="detail-name-row">
            <span class="detail-name">{{ skillName }}</span>
            <span v-if="loadSource" class="source-badge" :class="`src-${loadSource}`">{{ sourceLabel(loadSource) }}</span>
            <span v-if="metaEntry?.shadowedBy" class="shadow-badge">被 {{ sourceLabel(metaEntry.shadowedBy) }} 遮蔽</span>
            <span v-if="isDisabled" class="off-badge">已禁用</span>
          </div>
          <div v-if="metaEntry?.contributor" class="detail-contributor">贡献者 {{ metaEntry.contributor }}</div>
        </div>
        <div class="detail-actions">
          <button class="op-btn" :disabled="loadingContent" @click="loadContent">重新加载</button>
        </div>
      </div>

      <!-- 正文（滚动区） -->
      <div class="detail-body">
        <!-- 元信息（status 单例数据源；面板未开过时首挂载自动拉取） -->
        <section class="detail-section">
          <div class="section-title">元信息</div>
          <div v-if="!metaEntry && !status" class="section-empty">目录加载中…</div>
          <div v-else-if="!metaEntry" class="section-empty">该技能不在当前目录（可能已删除或来源不可达）</div>
          <div v-else class="info-grid">
            <span class="info-label">描述</span>
            <span class="info-value">{{ metaEntry.description }}</span>
            <span class="info-label">目录来源</span>
            <span class="info-value">{{ sourceLabel(metaEntry.source) }}</span>
            <span class="info-label">禁用态</span>
            <span class="info-value">{{ isDisabled ? '已禁用（按名，同名所有来源一并生效）' : '启用' }}</span>
            <template v-if="loadSource && loadSource !== metaEntry.source">
              <span class="info-label">加载命中</span>
              <span class="info-value">{{ sourceLabel(loadSource) }}（同名高优先来源胜出）</span>
            </template>
          </div>
        </section>

        <!-- 全文内容（skills/load 前端首消费） -->
        <section class="detail-section section-content">
          <div class="section-title">正文</div>
          <div v-if="loadingContent" class="section-empty">加载技能全文…</div>
          <!-- 禁用技能 load → -32153：全文不可达（恢复后可加载） -->
          <div v-else-if="disabledRejected" class="load-error">
            该技能已禁用（按名，同名所有来源一并生效），skills/load 拒绝读取全文。可在「Water 技能」面板恢复后重试。
          </div>
          <div v-else-if="loadError" class="load-error">加载失败：{{ loadError }}</div>
          <pre v-else-if="content" class="skill-content">{{ content }}</pre>
          <div v-else class="section-empty">（技能正文为空）</div>
        </section>
      </div>
    </template>
  </div>
</template>

<!-- Water 技能详情页（main 区视图，#water-skills/skill-detail）：
     由 WaterSkillsView 面板行点击 emitViewAction 打开（params.name）；
     onMounted（及 name 原地切换时）调 skills/load 拉取全文——
     后端 skills/load 的前端首个消费方（此前仅 agent 侧消费）。
     元信息（描述/来源/禁用态）取 useWaterSkills status 单例（与面板共享缓存）；
     全文以 pre 原样展示（skill 正文为 markdown 源文本，保真优先）。
     错误路径：禁用 → -32153（专用提示）；不存在/其他 → 错误文案 + 手动重载。 -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { waterApi, type SkillSource } from '@/api/water'
import { useWaterSkills } from '@/composables/useWaterSkills'

// MainView 按 viewId 单挂载点 v-show 复用组件实例：切 tab 时 data 原地变化，
// 必须 computed 响应（PluginDetailView 的 pluginId 同范式），不得 setup 期快照。
const props = defineProps<{
  data?: { name?: string }
}>()

const { status, rootPath } = useWaterSkills()

const skillName = computed(() => props.data?.name || '')

// 目录元信息：同名多来源条目时取生效者（shadowedBy 为空；load 按优先链命中的即它）
const metaEntry = computed(() => {
  const entries = (status.value?.skills ?? []).filter((s) => s.name === skillName.value)
  return entries.find((s) => !s.shadowedBy) ?? entries[0]
})

const isDisabled = computed(() => metaEntry.value?.disabled === true)

// ── skills/load 全文拉取（name 变化自动重载；错误不吞，分码展示） ──

const loadingContent = ref(false)
const content = ref('')
const loadSource = ref<SkillSource | null>(null)
const loadError = ref('')
const disabledRejected = ref(false)

/** 目录根（rootPath，与面板同源：活跃会话主目录回落当前工作区） */
async function loadContent(): Promise<void> {
  if (!skillName.value) return
  loadingContent.value = true
  loadError.value = ''
  disabledRejected.value = false
  try {
    const r = await waterApi.skillsLoad({ rootPath: rootPath.value || undefined, name: skillName.value })
    content.value = r.content
    loadSource.value = r.source
  } catch (e) {
    content.value = ''
    loadSource.value = null
    const code = (e as { code?: number }).code
    if (code === -32153) {
      disabledRejected.value = true
    } else {
      loadError.value = e instanceof Error ? e.message : String(e)
    }
  } finally {
    loadingContent.value = false
  }
}

onMounted(() => {
  void loadContent()
})

// 同一挂载实例切到另一技能 tab：name 原地变化 → 重拉全文、清旧错误态
watch(skillName, () => {
  void loadContent()
})

// ── 展示辅助 ──

const sourceLabels: Record<SkillSource, string> = {
  project: '项目',
  user: '用户',
  contributed: '贡献',
}

function sourceLabel(kind: SkillSource): string {
  return sourceLabels[kind] ?? kind
}
</script>

<style scoped>
.water-skill-detail-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  overflow: hidden;
  font-size: 12px;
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

.empty-sub {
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
  font-size: 28px;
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

.source-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
}

.source-badge.src-project { color: #569cd6; background: rgba(86, 156, 214, 0.12); }
.source-badge.src-user { color: #4ec9b0; background: rgba(78, 201, 176, 0.12); }
.source-badge.src-contributed { color: #c586c0; background: rgba(197, 134, 192, 0.12); }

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

.detail-contributor {
  font-size: 11px;
  color: var(--text-secondary);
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

.op-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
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

.section-empty {
  color: var(--text-secondary);
}

.info-grid {
  display: grid;
  grid-template-columns: 84px 1fr;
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

.load-error {
  color: #d7ba7d;
  line-height: 1.6;
}

/* 全文 pre 原样展示：等宽 + 保留空白，markdown 源文本保真 */
.skill-content {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: var(--bg-darkest);
  font-family: var(--font-mono, 'Consolas', 'Courier New', monospace);
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-primary);
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
