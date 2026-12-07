<template>
  <div class="wt-diff-dialog">
    <div v-if="diffText" class="wt-diff-meta">
      worktree-{{ worktreeName }} 相对基线的改动（stat + diff，超 200KB 由后端截断）
    </div>
    <pre v-if="diffText" class="wt-diff-pre">{{ diffText }}</pre>
    <div v-else class="wt-diff-empty">该 worktree 分支暂无相对基线的改动。</div>
  </div>
</template>

<script setup lang="ts">
// worktree 会话改动查看对话框（ai/worktreeDiff 结果展示）
//
// 数据源：useAi.worktreeDiffBySession（会话列表右键"查看改动"拉取后存入并打开本
// 对话框）；params.claudeSessionId 经 DialogManager :params 传入。

import { computed } from 'vue'
import { useAi } from '@/composables/useAi'

const props = defineProps<{
  params?: { claudeSessionId?: string }
}>()

const { worktreeDiffBySession, sessions } = useAi()

const diffText = computed(
  () => (props.params?.claudeSessionId && worktreeDiffBySession.value[props.params.claudeSessionId]) || '',
)

/** worktree 名：从会话列表按 id 查（徽标同源） */
const worktreeName = computed(
  () => sessions.value.find((s) => s.claudeSessionId === props.params?.claudeSessionId)?.worktree || '',
)
</script>

<style scoped>
.wt-diff-dialog {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-darkest);
  user-select: text;
  -webkit-user-select: text;
}
.wt-diff-meta {
  padding: 6px 12px;
  font-size: 11px;
  color: var(--text-secondary);
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
}
.wt-diff-pre {
  flex: 1;
  overflow: auto;
  margin: 0;
  padding: 8px 12px;
  font-family: Consolas, monospace;
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-primary);
  white-space: pre;
}
.wt-diff-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  font-size: 12px;
}
</style>
