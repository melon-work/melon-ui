<template>
  <!-- 通用开关：状态（on=启用 / off=禁用）与动作（点击切换）合一——取代
       「禁用/恢复」文字按钮（动作标签曾被成片误读为禁用状态）。
       busy：切换请求在途（防抖，父层 toggingKey）；点击自带 .stop 不冒泡。 -->
  <button
    type="button"
    class="toggle-switch"
    role="switch"
    :aria-checked="modelValue ? 'true' : 'false'"
    :aria-label="ariaLabel"
    :class="{ on: modelValue, busy }"
    :disabled="busy"
    :title="title"
    @click.stop="$emit('update:modelValue', !modelValue)"
  >
    <span class="thumb" />
  </button>
</template>

<script setup lang="ts">
defineProps<{
  /** 开关状态：true = 启用，false = 禁用 */
  modelValue: boolean
  /** 切换请求在途（置灰不可再点） */
  busy?: boolean
  /** 悬浮提示（语义随调用方） */
  title?: string
  ariaLabel?: string
}>()

defineEmits<{ (e: 'update:modelValue', v: boolean): void }>()
</script>

<style scoped>
.toggle-switch {
  width: 28px;
  height: 14px;
  border-radius: 7px;
  border: 1px solid var(--border-color, #555);
  background: var(--bg-light, #3a3d3f);
  position: relative;
  cursor: pointer;
  padding: 0;
  flex: none;
  transition: background 0.15s, border-color 0.15s;
}

.toggle-switch .thumb {
  position: absolute;
  top: 1px;
  left: 1px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--text-secondary, #999);
  transition: left 0.15s, background 0.15s;
}

.toggle-switch.on {
  background: var(--accent-orange, #c97a2e);
  border-color: var(--accent-orange, #c97a2e);
}

.toggle-switch.on .thumb {
  left: 15px;
  background: #fff;
}

.toggle-switch:hover { border-color: var(--text-secondary, #888); }

.toggle-switch:disabled,
.toggle-switch.busy {
  opacity: 0.5;
  cursor: default;
}
</style>
