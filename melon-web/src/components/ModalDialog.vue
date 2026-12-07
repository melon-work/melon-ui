<template>
  <Teleport to="body">
    <Transition name="dialog">
      <div v-if="visible" class="dialog-overlay" :style="{ zIndex: layer }" @click.self="onOverlayClick">
        <div ref="dialogBox" class="dialog-box" tabindex="-1" :style="boxStyle">
          <div class="dialog-header">
            <span class="dialog-title">{{ title }}</span>
            <div class="dialog-close" @click="onCancel">&#10005;</div>
          </div>
          <div class="dialog-body">
            <slot />
          </div>
          <div v-if="footer !== false" class="dialog-footer">
            <slot name="footer">
              <button class="dialog-btn primary" :disabled="confirmDisabled" @click="onConfirm">{{ confirmText }}</button>
              <button class="dialog-btn" @click="onCancel">取消</button>
            </slot>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script lang="ts">
// 模块级可见栈：对话框叠加时 Esc 只关顶层（设计 §1 缺陷 2）。
// ★ 必须放在普通 <script>（模块作用域）：script setup 的顶层代码随每次 setup()
//   执行、每实例一份，栈就无法跨实例判定顶层。每个实例入栈自己的唯一 key
//   （stackKey 在 setup 内创建），keydown 仅当本实例位于栈顶时响应——
//   否则一次 Esc 会关掉所有叠加层。ConfirmDialogHost 始终挂载但靠 visible
//   开关显示，经本组件同一机制参与栈管理。
const visibleDialogStack: symbol[] = []

// 叠放层级序号：每次入栈取递增序号作 z-index（基准 2000），后显示者恒在最上层，
// 视觉层级与 Esc 栈顶判定一致；栈清空时归零（不无限增长，始终低于通知弹层 2999）。
// 不能沿用固定 z-index：Teleport 按挂载先后决定 body 内锚点位置，ConfirmDialogHost
// 启动即挂载、锚点靠前，同 z-index 下会被后挂载的 DialogManager 对话框压在下面——
// 确认框叠在新建项目/打开文件夹对话框上时按钮点不到（2026-11-03 e2e 实证）。
const dialogLayer = { base: 2000, seq: 0 }
</script>

<script setup lang="ts">
import { computed, watch, onUnmounted, onMounted, ref } from 'vue'

const props = withDefaults(
  defineProps<{
    visible: boolean
    title: string
    closeOnOverlay?: boolean
    confirmDisabled?: boolean
    confirmText?: string
    width?: string
    height?: string
    footer?: boolean
  }>(),
  {
    // Vue 布尔 prop 缺省会被转型为 false，必须显式给默认 true（footer 默认渲染）
    footer: true,
  },
)

const dialogBox = ref<HTMLDivElement | null>(null)

const boxStyle = computed(() => {
  const style: Record<string, string> = {}
  if (props.width) style.width = props.width
  if (props.height) style.height = props.height
  return style
})

const emit = defineEmits<{
  (e: 'update:visible', v: boolean): void
  (e: 'confirm'): void
  (e: 'cancel'): void
}>()

// ── 可见栈参与（栈本体在上方模块作用域 <script> 中定义）──
const stackKey = Symbol('modal-dialog')
// 本实例当前叠放层级（入栈时赋值）
const layer = ref(dialogLayer.base)

function pushToStack() {
  if (!visibleDialogStack.includes(stackKey)) {
    visibleDialogStack.push(stackKey)
    layer.value = dialogLayer.base + ++dialogLayer.seq
  }
}

function removeFromStack() {
  const idx = visibleDialogStack.indexOf(stackKey)
  if (idx >= 0) visibleDialogStack.splice(idx, 1)
  if (visibleDialogStack.length === 0) dialogLayer.seq = 0
}

function isStackTop(): boolean {
  return visibleDialogStack[visibleDialogStack.length - 1] === stackKey
}

function onOverlayClick() {
  if (props.closeOnOverlay !== false) {
    emit('cancel')
    emit('update:visible', false)
  }
}

function onConfirm() {
  emit('confirm')
  emit('update:visible', false)
}

function onCancel() {
  emit('cancel')
  emit('update:visible', false)
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    // 非栈顶（上层还有对话框）时不响应——Esc 留给顶层
    if (!isStackTop()) return
    onCancel()
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      pushToStack()
      window.addEventListener('keydown', handleKeydown)
    } else {
      removeFromStack()
      window.removeEventListener('keydown', handleKeydown)
    }
  },
  { immediate: true },
)

onMounted(() => {
  if (props.visible) {
    pushToStack()
    window.addEventListener('keydown', handleKeydown)
    dialogBox.value?.focus()
  }
})

onUnmounted(() => {
  removeFromStack()
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<style scoped>
.dialog-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 2000;
}

.dialog-box {
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  /* 未公开的设计文档 §3.4：不预设宽度，仅约束屏幕上限；具体宽高由 view 组件或 views.json dialog 声明决定 */
  max-width: 92vw;
  max-height: 88vh;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
  display: flex;
  flex-direction: column;
}

.dialog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-color);
}

.dialog-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-bright);
}

.dialog-close {
  width: 22px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  cursor: pointer;
  color: var(--text-secondary);
  font-size: 14px;
  line-height: 1;
}

.dialog-close:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.dialog-body {
  padding: 14px;
  font-size: 12px;
  color: var(--text-primary);
  line-height: 1.6;
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid var(--border-color);
}

.dialog-btn {
  padding: 5px 16px;
  font-size: 12px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  background: var(--bg-dark);
  color: var(--text-primary);
  cursor: pointer;
  outline: none;
}

.dialog-btn:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.dialog-btn.primary {
  background: var(--accent-orange);
  border-color: var(--accent-orange);
  color: white;
}

.dialog-btn.primary:hover {
  opacity: 0.9;
}

.dialog-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.dialog-btn.primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.dialog-enter-active,
.dialog-leave-active {
  transition: opacity 0.15s ease;
}

.dialog-enter-from,
.dialog-leave-to {
  opacity: 0;
}

.dialog-enter-active .dialog-box,
.dialog-leave-active .dialog-box {
  transition: transform 0.15s ease, opacity 0.15s ease;
}

.dialog-enter-from .dialog-box,
.dialog-leave-to .dialog-box {
  transform: scale(0.96);
  opacity: 0;
}
</style>
