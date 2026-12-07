<template>
  <div class="filter-input">
    <span class="filter-icon">🔍</span>
    <input
      ref="inputRef"
      type="text"
      :value="modelValue"
      :placeholder="placeholder"
      @input="onInput"
      @keydown="onKeydown"
    />
    <span
      v-if="modelValue"
      class="clear-btn"
      @click="onClear"
    >✕</span>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'

interface Props {
  modelValue: string
  placeholder?: string
}

withDefaults(defineProps<Props>(), {
  placeholder: '输入以过滤文件...'
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  clear: []
}>()

const inputRef = ref<HTMLInputElement | null>(null)

function onInput(e: Event) {
  emit('update:modelValue', (e.target as HTMLInputElement).value)
}

function onClear() {
  emit('update:modelValue', '')
  emit('clear')
  inputRef.value?.focus()
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    onClear()
    inputRef.value?.blur()
  }
}

function focus() {
  inputRef.value?.focus()
}

defineExpose({ focus })
</script>

<style scoped>
.filter-input {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border-color, #2a2a2a);
}

.filter-input input {
  flex: 1;
  background: transparent;
  border: none;
  outline: none;
  color: var(--text-primary);
  font-size: 12px;
  padding: 0;
}

.filter-input input::placeholder {
  color: var(--text-secondary);
}

.filter-icon {
  font-size: 11px;
  opacity: 0.5;
}

.clear-btn {
  font-size: 11px;
  opacity: 0.5;
  cursor: pointer;
  padding: 2px;
}

.clear-btn:hover {
  opacity: 1;
}
</style>
