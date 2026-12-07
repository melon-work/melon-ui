<template>
  <span ref="rootRef" class="encoding-wrapper">
    <span class="status-item" :class="{ warning: hadReplacements }" :title="tooltip" @click.stop="toggleMenu">
      {{ label }}
    </span>

    <div v-if="menuOpen" class="encoding-menu" @click.stop>
      <div class="menu-section-title">使用编码重新打开</div>
      <button
        v-for="option in encodingOptions"
        :key="`reopen-${option.value}`"
        class="menu-item"
        type="button"
        @click="selectEncoding('reopen', option.value)"
      >
        {{ option.label }}
      </button>
      <div class="menu-separator"></div>
      <div class="menu-section-title">使用编码保存</div>
      <button
        v-for="option in encodingOptions"
        :key="`save-${option.value}`"
        class="menu-item"
        type="button"
        @click="selectEncoding('save', option.value)"
      >
        {{ option.label }}
      </button>
    </div>
  </span>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { emit, on } from '@/composables/useEventBus'

const encodingOptions = [
  { label: 'UTF-8', value: 'utf-8' },
  { label: 'GBK', value: 'gbk' },
  { label: 'GB18030', value: 'gb18030' },
  { label: 'Big5', value: 'big5' },
]

const label = ref('UTF-8')
const rawEncoding = ref('utf-8')
const hadReplacements = ref(false)
const menuOpen = ref(false)
const rootRef = ref<HTMLElement | null>(null)

const tooltip = computed(() => {
  const base = `当前编码: ${label.value}。点击选择重新打开或保存编码。`
  if (hadReplacements.value) {
    return `${base} 当前解码存在替换字符，建议尝试 GBK/GB18030 重新打开。`
  }
  return base
})

let unsub: (() => void) | null = null

function toggleMenu() {
  menuOpen.value = !menuOpen.value
}

function selectEncoding(action: 'reopen' | 'save', encoding: string) {
  menuOpen.value = false
  emit('file-encoding-action', { action, encoding })
}

function handleDocumentClick(event: MouseEvent) {
  const target = event.target as Node | null
  if (rootRef.value && target && rootRef.value.contains(target)) return
  menuOpen.value = false
}

onMounted(() => {
  unsub = on('file-encoding-update', (payload: { encoding?: string; rawEncoding?: string; hadReplacements?: boolean }) => {
    if (payload.encoding !== undefined) label.value = payload.encoding
    if (payload.rawEncoding !== undefined) rawEncoding.value = payload.rawEncoding
    if (payload.hadReplacements !== undefined) hadReplacements.value = payload.hadReplacements
  })
  document.addEventListener('click', handleDocumentClick)
})

onUnmounted(() => {
  if (unsub) unsub()
  document.removeEventListener('click', handleDocumentClick)
})
</script>

<style scoped>
.encoding-wrapper {
  position: relative;
  display: inline-flex;
}

.status-item {
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 3px;
}
.status-item:hover {
  background: var(--bg-light);
  color: var(--text-bright);
}
.status-item.warning {
  color: #f0b45d;
}

.encoding-menu {
  position: absolute;
  right: 0;
  bottom: 24px;
  min-width: 168px;
  padding: 6px 0;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
  z-index: 120;
}

.menu-section-title {
  padding: 4px 10px;
  color: var(--text-muted);
  font-size: 11px;
  white-space: nowrap;
}

.menu-item {
  display: block;
  width: 100%;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  text-align: left;
  padding: 5px 14px;
  font: inherit;
  cursor: pointer;
}

.menu-item:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.menu-separator {
  height: 1px;
  margin: 4px 0;
  background: var(--border-color);
}
</style>
