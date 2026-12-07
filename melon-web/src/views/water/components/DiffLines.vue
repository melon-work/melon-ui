<script setup lang="ts">
import { computed } from 'vue'
import { computeDiffLines } from './diffLines'
const props = defineProps<{ before: string; after: string; filePath: string; newFile?: boolean }>()
const emit = defineEmits<{ 'open-editor': [path: string] }>()
const rows = computed(() => computeDiffLines(props.before, props.after))
</script>

<template>
  <div class="diff-lines">
    <div class="dl-head">
      <span class="dl-path">{{ filePath }}{{ newFile ? '（新文件）' : '' }}</span>
      <span class="spacer" />
      <button class="dl-open" @click="emit('open-editor', filePath)">在编辑器打开</button>
    </div>
    <table class="dl-table">
      <tr v-for="(r, i) in rows" :key="i" :class="`dl-${r.type}`">
        <td class="ln">{{ r.type === 'fold' ? '' : (r.lnNew ?? r.lnOld ?? '') }}</td>
        <td class="txt">{{ r.text }}</td>
      </tr>
    </table>
  </div>
</template>

<style scoped>
.diff-lines { border-top: 1px solid var(--border-soft, #3a3d3f); }
.dl-head { display: flex; align-items: center; gap: 8px; padding: 5px 12px;
  background: var(--bg-medium); border-bottom: 1px solid var(--border-soft, #3a3d3f);
  font-family: var(--font-mono, monospace); font-size: 11.5px; color: var(--text-bright); }
.dl-head .spacer { flex: 1; }
.dl-open { font-size: 11px; color: var(--accent-blue); padding: 1px 7px; border-radius: 4px; }
.dl-open:hover { background: var(--bg-lighter); }
.dl-table { width: 100%; border-collapse: collapse; font-family: var(--font-mono, monospace);
  font-size: 11.5px; line-height: 1.5; }
.dl-table td { padding: 1px 10px; white-space: pre-wrap; word-break: break-all; vertical-align: top; }
.ln { width: 36px; text-align: right; color: var(--text-secondary); background: var(--bg-darkest);
  user-select: none; font-size: 10.5px; padding-right: 8px; }
.dl-add td { background: rgba(89, 168, 105, .13); }
.dl-add .ln { background: rgba(89, 168, 105, .24); }
.dl-del td { background: rgba(199, 84, 80, .13); }
.dl-del .ln { background: rgba(199, 84, 80, .24); }
.dl-fold td { color: var(--text-secondary); font-size: 10.5px; text-align: center;
  background: var(--bg-darkest); font-style: italic; padding: 3px; }
</style>
