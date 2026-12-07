<template>
  <ModalDialog
    v-model:visible="state.visible"
    :title="state.title"
    :confirm-text="state.confirmText"
    @confirm="onConfirm"
    @cancel="onCancel"
  >
    <p class="dialog-message">{{ state.message }}</p>
    <p v-if="state.hint" class="dialog-hint">{{ state.hint }}</p>
    <input
      v-if="state.input"
      ref="inputRef"
      v-model="state.inputValue"
      class="dialog-input"
      :placeholder="state.placeholder"
      @keydown.enter.prevent="onConfirm"
    />
  </ModalDialog>
</template>

<script setup lang="ts">
// 通用确认/输入弹窗宿主：App.vue 挂载一次，状态与 resolve 逻辑在 useConfirmDialog（模块级单例）
import { nextTick, ref, watch } from 'vue'
import ModalDialog from '@/components/ModalDialog.vue'
import { useConfirmDialog } from '@/composables/useConfirmDialog'

const { state, onConfirm, onCancel } = useConfirmDialog()
const inputRef = ref<HTMLInputElement | null>(null)

// 输入模式打开时聚焦输入框
watch(
  () => state.visible,
  (visible) => {
    if (visible && state.input) nextTick(() => inputRef.value?.focus())
  },
)
</script>

<style scoped>
.dialog-message {
  margin: 0;
  word-break: break-all;
}

.dialog-hint {
  margin: 6px 0 0;
  color: var(--text-secondary);
  font-size: 11px;
}

.dialog-input {
  margin-top: 10px;
  width: 100%;
  box-sizing: border-box;
  padding: 6px 8px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: var(--bg-dark);
  color: var(--text-primary);
  font-size: 12px;
  outline: none;
}

.dialog-input:focus {
  border-color: var(--accent-orange);
}
</style>
