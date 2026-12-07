<script setup lang="ts">
// ── 冻结块流式 markdown：冻结区模块级缓存 HTML（含路径链接化），活跃区流式纯文本 ──
// 渲染管线（parse→sanitize→链接化→缓存）与缓存约束见 pathLinkify.ts 文件头
import { computed } from 'vue'
import { renderMarkdownBlock } from './pathLinkify'
import { splitBlocks } from './splitBlocks'

const props = defineProps<{ text: string; streaming: boolean }>()

const parts = computed(() => splitBlocks(props.text, props.streaming))
const frozenHtml = computed(() => parts.value.frozen.map(renderMarkdownBlock))
</script>

<template>
  <div class="frozen-md">
    <div v-for="(html, i) in frozenHtml" :key="i" class="md-block" v-html="html" />
    <div v-if="parts.active" class="md-active">
      <pre class="active-text">{{ parts.active }}<span v-if="streaming" class="cursor">▋</span></pre>
    </div>
  </div>
</template>

<style scoped>
.frozen-md { font-size: 13px; line-height: 1.6; }
.md-block :deep(pre) { background: var(--bg-dark); border: 1px solid var(--border-color); padding: 8px 10px; border-radius: 4px; overflow-x: auto; margin: 0 0 6px 0; }
.md-block :deep(code) { font-family: Consolas, monospace; font-size: 11px; background: var(--bg-dark); padding: 1px 4px; border-radius: 3px; color: var(--text-primary); }
.md-block :deep(pre code) { background: transparent; padding: 0; border-radius: 0; line-height: 1.5; }
.md-block :deep(p) { margin: 4px 0; }
/* 路径链接（pathLinkify 生成）：轻量样式——误链的视觉噪音低成本；点击行为在
   WaterChatView 容器委托（openPathLink），此处只管呈现 */
.md-block :deep(a.md-path-link) { color: var(--accent-blue); text-decoration: underline dotted; text-underline-offset: 3px; cursor: pointer; }
.md-block :deep(a.md-path-link:hover) { background: color-mix(in srgb, var(--accent-blue) 14%, transparent); border-radius: 2px; }
.md-block :deep(a.md-path-link:focus-visible) { outline: 1px solid var(--accent-blue); border-radius: 2px; }
.md-active .active-text { white-space: pre-wrap; word-break: break-word; margin: 0; font-family: inherit; }
.cursor { animation: blink 1s step-end infinite; }
@keyframes blink { 50% { opacity: 0; } }
</style>
