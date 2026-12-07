<template>
  <div class="shortcuts-dialog">
    <div v-for="[category, items] of grouped" :key="category" class="shortcut-group">
      <div class="shortcut-group-title">{{ categoryLabel(category) }}</div>
      <div v-for="item of items" :key="`${item.source}:${item.label}`" class="shortcut-row">
        <span class="shortcut-label">
          {{ item.label }}
          <span v-if="item.source === 'view-context'" class="shortcut-badge">{{ item.viewId }}</span>
        </span>
        <span v-if="item.shortcut" class="key">{{ item.shortcut }}</span>
        <span v-else class="key key-empty">—</span>
      </div>
    </div>
    <div v-if="entries.length === 0" class="shortcut-empty">暂无快捷键</div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { listCommands } from '@/composables/useCommandRegistry'
import { listAllViewContextBindings } from '@/composables/useViewContextRegistry'
import { getMergedKeybindings } from '@/composables/useKeybindings'

interface ShortcutEntry {
  label: string
  shortcut: string
  description?: string
  source: 'global' | 'view-context'
  category: string
  viewId?: string
}

// 合并全局命令（含 commands.json 默认 + 用户覆盖）+ 视图上下文绑定
const entries = computed<ShortcutEntry[]>(() => {
  const merged = getMergedKeybindings()
  const globalEntries: ShortcutEntry[] = listCommands()
    .filter((cmd) => cmd.shortcut || merged[cmd.id])
    .map((cmd) => ({
      label: cmd.label,
      shortcut: merged[cmd.id] || cmd.shortcut || '',
      description: cmd.description,
      source: 'global' as const,
      category: cmd.category || 'other',
    }))
  const viewEntries: ShortcutEntry[] = listAllViewContextBindings()
    .filter((b) => b.shortcut)
    .map((b) => ({
      label: b.label || b.actionId,
      shortcut: b.shortcut,
      description: b.description,
      source: 'view-context' as const,
      category: b.viewId,
      viewId: b.viewId,
    }))
  return [...globalEntries, ...viewEntries]
})

// 按 category 分组（保留插入顺序）
const grouped = computed(() => {
  const groups: Map<string, ShortcutEntry[]> = new Map()
  for (const e of entries.value) {
    if (!groups.has(e.category)) groups.set(e.category, [])
    groups.get(e.category)!.push(e)
  }
  return groups
})

// category 中文映射（与 commands.json 的 category 字段对齐）
const CATEGORY_LABELS: Record<string, string> = {
  file: '文件',
  edit: '编辑',
  view: '视图',
  lsp: 'LSP',
  git: 'Git',
  other: '其他',
}

function categoryLabel(category: string): string {
  // 视图上下文条目 category=viewId，直接显示 viewId
  if (CATEGORY_LABELS[category]) return CATEGORY_LABELS[category]
  return category
}
</script>

<style scoped>
.shortcuts-dialog {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 4px;
}
.shortcut-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.shortcut-group-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-bright);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-bottom: 2px;
}
.shortcut-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--text-primary);
  padding: 3px 0;
}
.shortcut-label {
  display: flex;
  align-items: center;
  gap: 6px;
}
.shortcut-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--bg-dark);
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
}
.key {
  background: var(--bg-hover);
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 11px;
  color: var(--text-secondary);
  font-family: 'JetBrains Mono', monospace;
}
.key-empty {
  color: var(--text-secondary);
  opacity: 0.5;
}
.shortcut-empty {
  text-align: center;
  color: var(--text-secondary);
  font-size: 12px;
  padding: 16px;
}
</style>
