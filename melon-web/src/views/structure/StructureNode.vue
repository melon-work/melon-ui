<template>
  <div>
    <div class="symbol-node" :style="{ paddingLeft: depth * 12 + 8 + 'px' }" @click="$emit('select', symbol)">
      <span class="symbol-icon">{{ iconForKind(symbol.kind) }}</span>
      <span class="symbol-name">{{ symbol.name }}</span>
      <span v-if="symbol.detail" class="symbol-detail">{{ symbol.detail }}</span>
    </div>
    <StructureNode
      v-for="(child, idx) in symbol.children || []"
      :key="idx"
      :symbol="child"
      :depth="depth + 1"
      @select="$emit('select', $event)"
    />
  </div>
</template>

<script setup lang="ts">
import type { DocumentSymbol } from '@/api/lsp'

defineProps<{ symbol: DocumentSymbol; depth: number }>()
defineEmits<{ select: [sym: DocumentSymbol] }>()

// LSP SymbolKind: 1 File,2 Module,3 Namespace,4 Package,5 Class,6 Method,7 Property,
// 8 Field,9 Constructor,10 Enum,11 Interface,12 Function,13 Variable,14 Constant,15 String,
// 16 Number,17 Boolean,18 Array,19 Object,20 Key,21 Null,22 EnumMember,23 Struct,24 Event,
// 25 Operator,26 TypeParameter
function iconForKind(kind: number): string {
  const map: Record<number, string> = {
    2: '📦',
    5: '🅒',
    6: 'ƒ',
    7: '🔑',
    8: '🔑',
    9: '🏗',
    10: 'E',
    11: 'I',
    12: 'ƒ',
    13: '𝑥',
    14: '🔒',
    23: 'S',
    26: 'T',
  }
  return map[kind] ?? '•'
}
</script>

<style scoped>
.symbol-node {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  cursor: pointer;
}
.symbol-node:hover {
  background: var(--bg-hover, #353639);
}
.symbol-icon {
  width: 14px;
  text-align: center;
  color: var(--accent-blue, #569cd6);
}
.symbol-name {
  color: var(--text-primary, #d4d4d4);
}
.symbol-detail {
  color: var(--text-secondary, #9a9a9a);
  font-size: 11px;
  margin-left: 4px;
}
</style>
