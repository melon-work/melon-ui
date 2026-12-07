<template>
  <div>
    <div
      class="tree-item"
      :class="{
        'tree-indent': level > 0,
        selected: isSelected,
      }"
      :style="indentStyle"
      :data-path="node.path"
      :title="node.path"
      @click="handleClick"
      @contextmenu.prevent="handleContextMenu"
    >
      <span
        class="tree-chevron"
        :class="{ expanded: node.expanded }"
        @click.stop="handleToggle"
      >
        <span v-if="node.type === 'folder'">{{ node.expanded ? '▼' : '▶' }}</span>
      </span>
      <span class="tree-icon" :class="iconClass">{{ iconText }}</span>
      <span
        class="tree-label"
        :class="{
          'git-added': gitStatus === 'added',
          'git-untracked': gitStatus === 'untracked',
          'git-conflicted': gitStatus === 'conflicted',
        }"
      >{{ node.name }}</span>
      <span v-if="node.loading" class="tree-loading">⟳</span>
      <span v-else-if="gitStatusDot" class="tree-git-dot" :style="{ background: gitStatusDot }" />
    </div>
    <div v-if="node.type === 'folder' && node.expanded">
      <div v-if="node.isEmpty" class="tree-empty">(空文件夹)</div>
      <TreeNode
        v-for="child in node.children"
        :key="child.path"
        :node="child"
        :level="level + 1"
        :selected-path="selectedPath"
        :git-status-map="gitStatusMap"
        @toggle="$emit('toggle', $event)"
        @select="$emit('select', $event)"
        @contextmenu="$emit('contextmenu', $event)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { GitStatusCode } from '@/types/git'

export interface TreeNodeData {
  name: string
  type: 'file' | 'folder'
  path: string
  language?: string
  expanded?: boolean
  children?: TreeNodeData[]
  loaded?: boolean
  loading?: boolean
  isEmpty?: boolean
}

const props = defineProps<{
  node: TreeNodeData
  level?: number
  selectedPath: string
  gitStatusMap?: Map<string, GitStatusCode>
}>()

const emit = defineEmits<{
  toggle: [path: string]
  select: [node: TreeNodeData]
  contextmenu: [payload: { node: TreeNodeData; event: MouseEvent }]
}>()

const level = computed(() => props.level ?? 0)
const isSelected = computed(() => props.selectedPath === props.node.path)

const indentStyle = computed(() => ({
  paddingLeft: `${8 + level.value * 16}px`
}))

const gitStatus = computed(() => {
  if (!props.gitStatusMap) return undefined
  return props.gitStatusMap.get(props.node.path)
})

const gitStatusDot = computed(() => {
  switch (gitStatus.value) {
    case 'modified': return '#e5a443'
    case 'added': return '#73c991'
    case 'deleted': return '#f14c4c'
    case 'untracked': return '#6c6c6c'
    case 'staged': return '#4a90d9'
    case 'staged-modified': return '#b07adb'
    case 'staged-renamed': return '#51a0b5'
    case 'renamed': return '#51a0b5'
    case 'conflicted': return '#f14c4c'
    default: return ''
  }
})

const iconMap: Record<string, { text: string; class: string }> = {
  rs: { text: 'R', class: 'tree-rs' },
  toml: { text: 'T', class: 'tree-toml' },
  md: { text: 'M', class: 'tree-md' },
  json: { text: '{}', class: 'tree-json' },
  js: { text: 'JS', class: 'tree-js' },
  ts: { text: 'TS', class: 'tree-ts' },
  html: { text: '</>', class: 'tree-html' },
  css: { text: '#', class: 'tree-css' },
  yaml: { text: 'Y', class: 'tree-yaml' },
  yml: { text: 'Y', class: 'tree-yaml' },
  png: { text: '🖼', class: 'tree-image' },
  jpg: { text: '🖼', class: 'tree-image' },
  jpeg: { text: '🖼', class: 'tree-image' },
  svg: { text: '🖼', class: 'tree-image' },
  gif: { text: '🖼', class: 'tree-image' },
}

const iconClass = computed(() => {
  if (props.node.type === 'folder') return 'tree-folder'
  const ext = props.node.name.split('.').pop()?.toLowerCase() || ''
  return iconMap[ext]?.class || ''
})

const iconText = computed(() => {
  if (props.node.type === 'folder') return '📁'
  const ext = props.node.name.split('.').pop()?.toLowerCase() || ''
  return iconMap[ext]?.text || '📄'
})

function handleClick() {
  if (props.node.type === 'folder') {
    emit('toggle', props.node.path)
  } else {
    emit('select', props.node)
  }
}

function handleToggle() {
  if (props.node.type === 'folder') {
    emit('toggle', props.node.path)
  }
}

function handleContextMenu(event: MouseEvent) {
  emit('contextmenu', { node: props.node, event })
}
</script>

<style scoped>
.tree-item {
  display: flex;
  align-items: center;
  padding: 3px 8px;
  cursor: pointer;
  gap: 4px;
  font-size: 12px;
  color: var(--text-primary);
  height: 22px;
}

.tree-item:hover {
  background: var(--bg-hover);
}

.tree-item.selected {
  background: var(--bg-active);
}

.tree-chevron {
  width: 14px;
  text-align: center;
  font-size: 10px;
  color: var(--text-secondary);
  cursor: pointer;
  display: inline-block;
}

.tree-icon {
  width: 16px;
  text-align: center;
  font-size: 11px;
}

.tree-folder {
  color: var(--accent-orange);
}

.tree-rs {
  color: #dea584;
  font-weight: bold;
}

.tree-toml {
  color: #9cdcfe;
  font-weight: bold;
}

.tree-md {
  color: #519aba;
  font-weight: bold;
}

.tree-json {
  color: #f1c40f;
  font-weight: bold;
}

.tree-js {
  color: #f1c40f;
  font-weight: bold;
}

.tree-ts {
  color: #519aba;
  font-weight: bold;
}

.tree-html {
  color: #e44d26;
  font-weight: bold;
}

.tree-css {
  color: #264de4;
  font-weight: bold;
}

.tree-yaml {
  color: #f71d8d;
  font-weight: bold;
}

.tree-image {
  font-size: 12px;
}

.tree-label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-label.git-added {
  color: #73c991;
}

.tree-label.git-untracked {
  color: #6c6c6c;
}

.tree-label.git-conflicted {
  color: #f14c4c;
  font-weight: 600;
}

.tree-loading {
  font-size: 10px;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.tree-git-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.tree-empty {
  padding: 2px 8px 2px 40px;
  font-size: 11px;
  color: var(--text-secondary);
  opacity: 0.6;
}
</style>
