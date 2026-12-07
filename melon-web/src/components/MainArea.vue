<template>
  <div class="main-area">
    <div class="tabs-bar">
      <div class="tabs-scroll">
        <div
          v-for="tab in tabs"
          :key="tab.id"
          class="tab"
          :class="{ active: activeTabId === tab.id, unsaved: isUnsaved(tab) }"
          @click="emit('activateTab', tab.id)"
          @contextmenu.prevent="onTabContextMenu($event, tab)"
        >
          <span class="tab-icon" :class="getTabIconClass(tab)">{{ getTabIcon(tab) }}</span>
          <span class="tab-title">{{ tab.title }}</span>
          <span class="tab-close" @click.stop="emit('closeTab', tab.id)">&times;</span>
        </div>
      </div>
      <div
        class="tabs-dropdown-btn"
        :class="{ active: dropdownVisible }"
        title="选择标签"
        @click="dropdownVisible = !dropdownVisible"
      >
        &#9660;
      </div>
      <div v-if="dropdownVisible" class="tabs-dropdown-menu">
        <div
          v-for="tab in tabs"
          :key="tab.id"
          class="dropdown-item"
          :class="{ active: activeTabId === tab.id }"
          @click="selectTab(tab.id)"
        >
          <span class="dropdown-icon">{{ getTabIcon(tab) }}</span>
          <span class="dropdown-title">{{ tab.title }}</span>
        </div>
      </div>
    </div>
    <Breadcrumbs v-if="activeViewId === 'editor'" />
    <div class="tab-content">
      <MainView />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import MainView from './MainView.vue'
import Breadcrumbs from './editor/Breadcrumbs.vue'
import { viewRegistry } from '@/views/ViewRegistry'
import { modelManager } from '@/composables/useModelManager'
import { openMenu } from '@/composables/useContextMenuService'
import type { MainTab } from '@/types/config'

const props = defineProps<{
  tabs: MainTab[]
  activeTabId: string | null
}>()

const emit = defineEmits<{
  activateTab: [tabId: string]
  closeTab: [tabId: string]
}>()

const dropdownVisible = ref(false)

const activeViewId = computed(() => {
  if (!props.activeTabId) return null
  const activeTab = props.tabs.find(t => t.id === props.activeTabId)
  return activeTab?.viewId ?? null
})

const unsavedTabIds = computed(() => {
  const set = new Set<string>()
  for (const [id, data] of modelManager.tabDataMap.value.entries()) {
    if (data.modified) set.add(id)
  }
  return set
})

function isUnsaved(tab: MainTab): boolean {
  return unsavedTabIds.value.has(tab.id)
}

function selectTab(tabId: string) {
  dropdownVisible.value = false
  emit('activateTab', tabId)
}

/**
 * tab 右键 → 统一菜单（phase15 15C）：editor/tab/context，args 契约
 * { tabId, viewId, params }；无瞬时键（tabCount 为持续键，App.vue 维护）
 */
function onTabContextMenu(e: MouseEvent, tab: MainTab) {
  openMenu({
    x: e.clientX,
    y: e.clientY,
    locationId: 'editor/tab/context',
    args: { tabId: tab.id, viewId: tab.viewId, params: tab.params },
  })
}

function getTabIcon(tab: MainTab): string {
  const viewDef = viewRegistry.get(tab.viewId)
  if (tab.viewId === 'editor') {
    const lang = tab.params?.language || ''
    const title = tab.params?.title || tab.title || ''
    const ext = title.split('.').pop()
    if (lang === 'rust' || ext === 'rs') return 'R'
    if (lang === 'toml' || ext === 'toml') return 'T'
    if (lang === 'markdown' || ext === 'md') return 'M'
    return '📄'
  }
  return viewDef?.icon || '📄'
}

function getTabIconClass(tab: MainTab): string {
  if (tab.viewId !== 'editor') return ''
  const lang = tab.params?.language || ''
  const title = tab.params?.title || tab.title || ''
  const ext = title.split('.').pop()
  if (lang === 'rust' || ext === 'rs') return 'icon-rs'
  if (lang === 'toml' || ext === 'toml') return 'icon-toml'
  if (lang === 'markdown' || ext === 'md') return 'icon-md'
  return ''
}
</script>

<style scoped>
.main-area {
  flex: 1;
  display: flex;
  flex-direction: column;
  background: var(--bg-dark);
  min-width: 0;
  overflow: hidden;
}

.tabs-bar {
  height: 28px;
  display: flex;
  background: var(--bg-darkest);
  flex-shrink: 0;
  position: relative;
}

.tabs-scroll {
  display: flex;
  flex: 1;
  overflow: hidden;
  scrollbar-width: none;
  border-bottom: 1px solid var(--border-color);
}

.tabs-scroll::-webkit-scrollbar {
  display: none;
}

.tab {
  display: flex;
  align-items: center;
  padding: 0 10px;
  gap: 6px;
  background: var(--bg-darkest);
  border-right: 1px solid var(--border-color);
  cursor: pointer;
  min-width: 100px;
  max-width: 200px;
  white-space: nowrap;
  font-size: 12px;
  color: var(--text-secondary);
  position: relative;
  flex-shrink: 0;
}

.tab.active {
  background: var(--bg-medium);
  color: var(--text-primary);
}

.tab.active::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 2px;
  background: var(--accent-orange);
}

.tab:hover:not(.active) { background: var(--bg-hover); }

.tab-icon { font-size: 11px; font-weight: bold; }

.tab-icon.icon-rs { color: var(--accent-orange); }
.tab-icon.icon-toml { color: var(--accent-green); }
.tab-icon.icon-md { color: var(--accent-blue); }

.tab-title {
  overflow: hidden;
  text-overflow: ellipsis;
}

.tab-close {
  margin-left: auto;
  opacity: 0.5;
  font-size: 14px;
  width: 16px;
  height: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 3px;
  flex-shrink: 0;
}

.tab-close:hover { opacity: 1; background: var(--bg-lighter); color: var(--text-white); }

.tab.unsaved::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent-blue);
  position: absolute;
  right: 6px;
  top: 6px;
  pointer-events: none;
  z-index: 0;
}

.tab-close {
  position: relative;
  z-index: 1;
}

.tabs-dropdown-btn {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  color: var(--text-secondary);
  font-size: 10px;
  border-left: 1px solid var(--border-color);
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
  background: var(--bg-darkest);
}

.tabs-dropdown-btn:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.tabs-dropdown-btn.active {
  background: var(--bg-medium);
  color: var(--text-primary);
}

.tabs-dropdown-menu {
  position: absolute;
  top: 28px;
  right: 0;
  min-width: 180px;
  max-width: 260px;
  max-height: 320px;
  overflow-y: auto;
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  border-top: none;
  border-radius: 0 0 6px 6px;
  padding: 4px 0;
  display: flex;
  flex-direction: column;
  box-shadow: 0 4px 12px rgba(0,0,0,0.5);
  z-index: 100;
}

.dropdown-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  cursor: pointer;
  font-size: 12px;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dropdown-item:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.dropdown-item.active {
  background: var(--bg-medium);
}

.dropdown-icon {
  font-size: 11px;
  flex-shrink: 0;
}

.dropdown-title {
  overflow: hidden;
  text-overflow: ellipsis;
}

.tab-content {
  flex: 1;
  display: flex;
  overflow: hidden;
}

.empty {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  color: var(--text-secondary);
  font-size: 13px;
}
</style>
