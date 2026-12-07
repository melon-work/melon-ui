<template>
  <div class="settings-tree">
    <div v-for="[category, items] of groupedByCategory" :key="category" class="settings-tree__group">
      <div class="settings-tree__group-title">{{ categoryLabel(category) }}</div>
      <button
        v-for="item of items"
        :key="item.id"
        type="button"
        class="settings-tree__item"
        :class="{
          'settings-tree__item--active': item.id === selected,
          'settings-tree__item--disabled': disabledIds?.has(item.id),
        }"
        :title="itemTitle(item)"
        @click="onSelect(item.id)"
      >
        <span v-if="item.icon" class="settings-tree__item-icon">{{ item.icon }}</span>
        <span class="settings-tree__item-label">{{ item.label }}</span>
      </button>
    </div>
    <div v-if="groupedByCategory.size === 0" class="settings-tree__empty">
      暂无配置域
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * SettingsTree —— 设置左侧分组树
 *
 * 设计依据:未公开的设计文档 §5.1
 *
 * 职责:
 *  - 从 settingsRegistry.getByCategory() 读取分组,按 category 分组渲染
 *  - 每个域显示 label + icon(如有)
 *  - 点击切换右侧表单(emit select)
 *  - 选中项高亮(由父组件控制 selected prop)
 *
 * 不做:
 *  - 域内字段的树形展开(MVP 域级即可,字段在右侧表单展示)
 *  - 搜索(由 SettingsView 顶部搜索框统一处理)
 *
 * Vue 3 Composition API + <script setup lang="ts">,scoped CSS + CSS Custom Properties。
 */
import { computed } from 'vue'
import { settingsRegistry } from '@/composables/settings-registry'
import type { SettingsRegistration } from '@/composables/settings-types'

const props = defineProps<{
  /** 当前选中域 id(用于高亮) */
  selected?: string
  /**
   * 置灰域 id 集合(page 型域被引视图处于插件未运行置灰态,未公开的设计文档
   * §3.5):条目渲染置灰样式但仍可点击(右栏显示未运行占位 + 启动出口)。
   */
  disabledIds?: Set<string>
  /**
   * 可选:外部传入的域列表;缺省时从 settingsRegistry.getByCategory() 读取。
   * 设计文档原描述为 props.domains,但注册表已模块级单例,直接读更简洁;
   * 保留此 prop 用于测试或自定义过滤场景(向后兼容)。
   */
  domains?: SettingsRegistration[]
}>()

const emit = defineEmits<{
  /** 选中某域时触发,参数为域 id(同时是 section 名) */
  select: [string]
}>()

/** 按 category 分组:优先用 props.domains,否则从注册表读 */
const groupedByCategory = computed<Map<string, SettingsRegistration[]>>(() => {
  if (props.domains) {
    const map = new Map<string, SettingsRegistration[]>()
    for (const r of props.domains) {
      if (!map.has(r.category)) map.set(r.category, [])
      map.get(r.category)!.push(r)
    }
    return map
  }
  return settingsRegistry.getByCategory()
})

/** category 中文标签映射(与 commands.json 的 category 字段对齐) */
const CATEGORY_LABELS: Record<string, string> = {
  appearance: '外观',
  editor: '编辑器',
  files: '文件',
  keybindings: '快捷键',
  layout: '布局',
  lsp: '语言服务',
  terminal: '终端',
}

function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? category
}

/**
 * 条目悬浮提示:插件域显示来源标识「由〈插件名〉提供」(与右栏标题行小字同文案,
 * 未公开的设计文档 §3.3);内建域保持显示 label。
 */
function itemTitle(item: SettingsRegistration): string {
  return item.pluginId ? `由 ${item.pluginName || item.pluginId} 提供` : item.label
}

function onSelect(domainId: string): void {
  emit('select', domainId)
}
</script>

<style scoped>
.settings-tree {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 4px;
  height: 100%;
  overflow-y: auto;
}

/* 滚动条与全站一致 */
.settings-tree::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
.settings-tree::-webkit-scrollbar-track {
  background: transparent;
}
.settings-tree::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.settings-tree::-webkit-scrollbar-thumb:hover {
  background: #5a5d5f;
}

.settings-tree__group {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.settings-tree__group-title {
  padding: 6px 10px 2px;
  font-size: 10px;
  font-weight: 600;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.settings-tree__item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  font-size: 12px;
  color: var(--text-primary);
  background: transparent;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  text-align: left;
  width: 100%;
  font-family: inherit;
}

.settings-tree__item:hover {
  background: var(--bg-hover);
}

.settings-tree__item--active {
  background: var(--bg-active);
  color: var(--text-bright);
}

/* page 型域置灰:被引视图所属插件未运行(Stopped/Error),右栏显示占位 + 启动出口 */
.settings-tree__item--disabled {
  opacity: 0.4;
}

.settings-tree__item-icon {
  font-size: 12px;
  line-height: 1;
}

.settings-tree__item-label {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.settings-tree__empty {
  padding: 16px;
  text-align: center;
  color: var(--text-secondary);
  font-size: 12px;
}
</style>
