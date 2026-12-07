<template>
  <div class="setting-field" :class="{ 'setting-field--object': schema.type === 'object' }">
    <!-- type=array:tag 列表编辑器(chips + 输入框回车/按钮添加、每项可删除) -->
    <div v-if="schema.type === 'array'" class="setting-field__array">
      <div class="setting-field__array-header">
        <label class="setting-field__label" :title="schema.description">
          {{ fieldKey }}
        </label>
        <span v-if="inherited" class="setting-field__badge" title="此字段未在工作区覆盖,继承全局值">
          继承
        </span>
      </div>
      <div class="setting-field__chips">
        <span v-for="(item, idx) in arrayValue" :key="idx" class="setting-field__chip">
          {{ item }}
          <button
            type="button"
            class="setting-field__chip-remove"
            :disabled="inherited"
            :title="`删除 ${item}`"
            @click="removeArrayItem(idx)"
          >×</button>
        </span>
        <span v-if="arrayValue.length === 0" class="setting-field__chips-empty">(空)</span>
      </div>
      <div class="setting-field__array-input">
        <input
          type="text"
          class="setting-field__input setting-field__input--array"
          v-model="arrayInput"
          :placeholder="schema.placeholder ?? '输入后回车添加'"
          :disabled="inherited"
          @keydown.enter.prevent="addArrayItem"
        />
        <button
          type="button"
          class="setting-field__array-add"
          :disabled="inherited || !arrayInput.trim()"
          @click="addArrayItem"
        >
          添加
        </button>
      </div>
    </div>

    <!-- 顶栏:字段名 + 控件 + 继承徽章 -->
    <div v-else-if="schema.type !== 'object'" class="setting-field__row">
      <label class="setting-field__label" :title="schema.description">
        {{ fieldKey }}
      </label>
      <div class="setting-field__control">
        <!-- type=number -->
        <input
          v-if="schema.type === 'number'"
          type="number"
          class="setting-field__input setting-field__input--number"
          :value="numericValue"
          :min="schema.min"
          :max="schema.max"
          :step="schema.step ?? 1"
          :disabled="inherited"
          @input="onNumberInput"
        />
        <!-- type=boolean:开关样式 -->
        <button
          v-else-if="schema.type === 'boolean'"
          type="button"
          class="setting-field__toggle"
          :class="{ 'setting-field__toggle--on': !!modelValue }"
          :disabled="inherited"
          :aria-pressed="!!modelValue"
          @click="emit('update:modelValue', !modelValue)"
        >
          <span class="setting-field__toggle-thumb"></span>
        </button>
        <!-- type=enum -->
        <select
          v-else-if="schema.type === 'enum'"
          class="setting-field__select"
          :value="modelValue"
          :disabled="inherited"
          @change="onEnumChange"
        >
          <option v-for="v in schema.enum ?? []" :key="String(v)" :value="v">
            {{ schema.enumLabels?.[String(v)] ?? v }}
          </option>
        </select>
        <!-- type=string -->
        <input
          v-else-if="schema.type === 'string'"
          type="text"
          class="setting-field__input setting-field__input--string"
          :value="modelValue"
          :placeholder="schema.placeholder"
          :disabled="inherited"
          @input="onStringInput"
        />
        <span v-if="inherited" class="setting-field__badge" title="此字段未在工作区覆盖,继承全局值">
          继承
        </span>
      </div>
    </div>

    <!-- object 类型:递归渲染 properties(嵌套字段列表) -->
    <div v-else class="setting-field__object">
      <div class="setting-field__object-header">
        <span class="setting-field__object-label">{{ fieldKey }}</span>
        <span v-if="inherited" class="setting-field__badge">继承</span>
      </div>
      <div v-if="schema.properties" class="setting-field__object-body">
        <SettingField
          v-for="(childSchema, childKey) in schema.properties"
          :key="childKey"
          :field-key="childKey"
          :schema="childSchema"
          :model-value="getChildValue(childKey)"
          :inherited="inherited"
          @update:model-value="onChildUpdate(childKey, $event)"
        />
      </div>
      <div v-else class="setting-field__object-empty">
        (无嵌套字段)
      </div>
    </div>

    <!-- 描述:字段下方小字 -->
    <p v-if="schema.description && schema.type !== 'object'" class="setting-field__desc">
      {{ schema.description }}
    </p>
  </div>
</template>

<script setup lang="ts">
/**
 * SettingField —— schema 驱动的单个设置字段控件
 *
 * 设计依据:未公开的设计文档 §5.2
 *
 * 职责:
 *  - 按 schema.type 动态渲染对应控件(number/boolean/enum/string/object/array)
 *  - array 类型渲染 tag 列表编辑器(chips + 输入框回车/按钮添加、每项可删除)
 *  - 显示 description(字段下方小字,同时为搜索匹配字段)
 *  - inherited 时显示"继承"徽章(workspace tab 下未覆盖字段)
 *  - object 类型递归渲染 properties(一级嵌套,通过 SettingField 自引用)
 *
 * 不做:
 *  - schema 校验(由 useSettings.setDomain 经 validateSection 统一处理)
 *  - 错误提示(校验失败由 SettingsView 捕获并提示)
 *
 * Vue 3 Composition API + <script setup lang="ts">,scoped CSS + CSS Custom Properties。
 */
import { computed, ref } from 'vue'
import type { SettingFieldSchema } from '@/composables/settings-types'

const props = defineProps<{
  /** 字段名(schema 中的 key) */
  fieldKey: string
  /** 字段 schema */
  schema: SettingFieldSchema
  /** 当前字段值 */
  modelValue: unknown
  /** 是否继承自全局(workspace tab 下未覆盖时为 true,控件 disabled) */
  inherited?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [unknown]
}>()

/** number 控件绑定值:空值兜底为 0,避免 input.value 为空时 NaN(computed 保证响应式) */
const numericValue = computed<number>(() => {
  const v = props.modelValue
  return typeof v === 'number' && !Number.isNaN(v) ? v : 0
})

/** number input 事件:转 number 后 emit */
function onNumberInput(event: Event): void {
  const target = event.target as HTMLInputElement
  const raw = target.value
  if (raw === '') {
    emit('update:modelValue', 0)
    return
  }
  const num = Number(raw)
  if (!Number.isNaN(num)) {
    emit('update:modelValue', num)
  }
}

/** enum select 事件:emit 选中值(原样 string/number) */
function onEnumChange(event: Event): void {
  const target = event.target as HTMLSelectElement
  const raw = target.value
  // enum 值可能是 number 或 string;schema.enum 含原始值,匹配后 emit 原始值
  const enumVals = props.schema.enum ?? []
  const matched = enumVals.find((v) => String(v) === raw)
  emit('update:modelValue', matched ?? raw)
}

/** string input 事件:emit 字符串值 */
function onStringInput(event: Event): void {
  const target = event.target as HTMLInputElement
  emit('update:modelValue', target.value)
}

// ── array 类型:tag 列表编辑器 ──

/** array 控件输入框当前值 */
const arrayInput = ref('')

/** array 控件绑定值:非数组兜底为 [](computed 保证响应式) */
const arrayValue = computed<string[]>(() => {
  const v = props.modelValue
  return Array.isArray(v) ? (v as string[]) : []
})

/** array 添加项(回车/按钮):trim 非空且未重复时 append 并 emit,成功后清空输入框 */
function addArrayItem(): void {
  const raw = arrayInput.value.trim()
  if (!raw) return
  if (!arrayValue.value.includes(raw)) {
    emit('update:modelValue', [...arrayValue.value, raw])
  }
  arrayInput.value = ''
}

/** array 删除项:按下标过滤后 emit 新列表 */
function removeArrayItem(idx: number): void {
  const next = arrayValue.value.filter((_, i) => i !== idx)
  emit('update:modelValue', next)
}

/** object 类型:读取子字段的值 */
function getChildValue(childKey: string): unknown {
  const obj = props.modelValue
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    return (obj as Record<string, unknown>)[childKey]
  }
  return undefined
}

/** object 类型:子字段更新时合并回父对象并 emit */
function onChildUpdate(childKey: string, childValue: unknown): void {
  const obj =
    props.modelValue && typeof props.modelValue === 'object' && !Array.isArray(props.modelValue)
      ? { ...(props.modelValue as Record<string, unknown>) }
      : {}
  obj[childKey] = childValue
  emit('update:modelValue', obj)
}
</script>

<style scoped>
.setting-field {
  display: flex;
  flex-direction: column;
  padding: 6px 0;
  border-bottom: 1px solid var(--border-color);
}

.setting-field:last-child {
  border-bottom: none;
}

/* 顶栏:label 左 / 控件 + 徽章 右 */
.setting-field__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 24px;
}

.setting-field__label {
  font-size: 12px;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: default;
}

.setting-field__control {
  display: flex;
  align-items: center;
  gap: 6px;
}

/* 通用 input / select 样式,与原 SettingsView 一致 */
.setting-field__input,
.setting-field__select {
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  padding: 3px 8px;
  font-size: 12px;
  outline: none;
  font-family: inherit;
}

.setting-field__input:focus,
.setting-field__select:focus {
  border-color: var(--accent-orange);
}

.setting-field__input--number {
  width: 70px;
  text-align: center;
}

.setting-field__input--string {
  width: 220px;
  text-align: left;
}

/* array 类型:tag 列表编辑器(chips) */
.setting-field__array {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.setting-field__array-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 24px;
}

.setting-field__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.setting-field__chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  padding: 2px 4px 2px 8px;
  border-radius: 3px;
  background: var(--bg-dark);
  color: var(--text-primary);
  border: 1px solid var(--border-color);
  font-family: 'JetBrains Mono', monospace;
  max-width: 100%;
}

.setting-field__chip-remove {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1;
  padding: 0 3px;
  cursor: pointer;
  border-radius: 2px;
}

.setting-field__chip-remove:hover:not(:disabled) {
  color: var(--text-bright);
  background: var(--bg-hover);
}

.setting-field__chip-remove:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.setting-field__chips-empty {
  font-size: 11px;
  color: var(--text-secondary);
  font-style: italic;
}

.setting-field__array-input {
  display: flex;
  align-items: center;
  gap: 6px;
}

.setting-field__input--array {
  flex: 1;
  min-width: 0;
  text-align: left;
}

.setting-field__array-add {
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  padding: 3px 12px;
  font-size: 12px;
  cursor: pointer;
  font-family: inherit;
}

.setting-field__array-add:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.setting-field__array-add:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.setting-field__input:disabled,
.setting-field__select:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* toggle 开关样式(boolean) */
.setting-field__toggle {
  position: relative;
  width: 32px;
  height: 16px;
  border-radius: 8px;
  background: var(--bg-light);
  border: 1px solid var(--border-color);
  cursor: pointer;
  padding: 0;
  transition: background-color 0.15s ease;
}

.setting-field__toggle--on {
  background: var(--accent-orange);
  border-color: var(--accent-orange);
}

.setting-field__toggle:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.setting-field__toggle-thumb {
  position: absolute;
  top: 1px;
  left: 1px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--text-white);
  transition: transform 0.15s ease;
}

.setting-field__toggle--on .setting-field__toggle-thumb {
  transform: translateX(16px);
}

/* 继承徽章 */
.setting-field__badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--bg-dark);
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
  white-space: nowrap;
}

/* 字段描述 */
.setting-field__desc {
  margin: 4px 0 0 0;
  font-size: 11px;
  color: var(--text-secondary);
  line-height: 1.4;
}

/* object 类型:嵌套容器 */
.setting-field--object {
  padding: 8px 0;
}

.setting-field__object {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.setting-field__object-header {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-bright);
}

.setting-field__object-body {
  margin-left: 12px;
  border-left: 2px solid var(--border-color);
  padding-left: 10px;
  margin-top: 4px;
}

.setting-field__object-empty {
  font-size: 11px;
  color: var(--text-secondary);
  font-style: italic;
  margin-left: 12px;
}
</style>
