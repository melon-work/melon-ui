<template>
  <ModalDialog
    v-for="dialog in dialogs"
    :key="dialog.id"
    :visible="true"
    :title="getTitle(dialog)"
    :width="getDialogOptions(dialog).width"
    :height="getDialogOptions(dialog).height"
    :footer="false"
    :close-on-overlay="getDialogOptions(dialog).closeOnOverlay"
    @cancel="onClose(dialog.id)"
  >
    <!-- .dialog-view-host：组件 scoped 样式经祖先选择器自声明 dialog 尺寸的锚点（未公开的设计文档 §3.6）；
         display:contents 零布局干扰 -->
    <div class="dialog-view-host">
      <component :is="getComponent(dialog)" v-if="getComponent(dialog)" :params="dialog.params" />
    </div>
  </ModalDialog>
</template>

<script setup lang="ts">
import ModalDialog from '@/components/ModalDialog.vue'
import { viewRegistry, type DialogOptions } from '@/views/ViewRegistry'
import type { DialogInstance } from '@/types/config'

// 未公开的设计文档 §3.4：view dialog 无框架 footer/confirm 协议，按钮由各组件自渲染、自行 emitViewAction close
defineProps<{
  dialogs: DialogInstance[]
}>()

const emit = defineEmits<{
  close: [id: string]
}>()

function getTitle(dialog: DialogInstance): string {
  return viewRegistry.get(dialog.viewId)?.title || dialog.viewId
}

function getComponent(dialog: DialogInstance) {
  return viewRegistry.get(dialog.viewId)?.component || null
}

function getDialogOptions(dialog: DialogInstance): DialogOptions {
  return viewRegistry.get(dialog.viewId)?.dialog ?? {}
}

function onClose(id: string) {
  emit('close', id)
}
</script>

<style scoped>
.dialog-view-host {
  display: contents;
}
</style>
