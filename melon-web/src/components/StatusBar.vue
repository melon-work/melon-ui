<template>
  <div class="statusbar" @contextmenu.prevent="onBarContextMenu">
    <div class="status-left">
      <span
        v-for="item in areaComponents.left"
        :key="item.key"
        class="statusbar-item"
        @contextmenu.prevent.stop="onItemContextMenu($event, item)"
      >
        <component :is="item.component" />
      </span>
    </div>
    <div class="status-right">
      <span
        v-for="item in areaComponents.right"
        :key="item.key"
        class="statusbar-item"
        @contextmenu.prevent.stop="onItemContextMenu($event, item)"
      >
        <component :is="item.component" />
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { mergedStatusBarLeft, mergedStatusBarRight } from '@/composables/useStatusBarRegistry'
import { viewRegistry } from '@/views/ViewRegistry'
import { openMenu } from '@/composables/useContextMenuService'
import type { MergedStatusBarItem } from '@/composables/useStatusBarRegistry'

// 数据源 = status-bar.json 静态声明 + 插件 ui.statusBar 贡献（registry 合并，静态在前）。
// 条目引用 viewId（内建 statusbar 组件或插件 component 形态视图），解析不到的条目过滤
const areaComponents = computed(() => {
  const resolve = (item: MergedStatusBarItem) => ({
    ...item,
    component: viewRegistry.get(item.viewId)?.component ?? null,
  })
  return {
    left: mergedStatusBarLeft.value.map(resolve).filter((i) => i.component !== null),
    right: mergedStatusBarRight.value.map(resolve).filter((i) => i.component !== null),
  }
})

/**
 * 项右键 → 统一菜单（phase15 15C）：v1 静态项为空（hide/settings 转 TODO），
 * 空菜单抑制生效；args 契约 { id }（status-bar.json 字段名即 id）。
 */
function onItemContextMenu(e: MouseEvent, item: MergedStatusBarItem & { id?: string }) {
  openMenu({
    x: e.clientX,
    y: e.clientY,
    locationId: 'statusbar/item/context',
    args: { targetId: item.id ?? item.key },
  })
}

/**
 * 状态栏空白右键 → 全段勾选菜单（provider 供给，按左右区两节展示），
 * ✓ = 显示中，点击切换写偏好（useStatusBarPrefs，即时生效 + 落盘）。
 * 段 span 的 contextmenu 已 .stop，不冒泡到容器。
 */
function onBarContextMenu(e: MouseEvent) {
  openMenu({
    x: e.clientX,
    y: e.clientY,
    locationId: 'statusbar/container/context',
  })
}
</script>

<style scoped>
.statusbar {
  height: 24px;
  background: var(--bg-darkest);
  border-top: 1px solid var(--border-color);
  display: flex;
  align-items: center;
  padding: 0 12px;
  font-size: 11px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.status-left { display: flex; gap: 16px; }
.status-right { margin-left: auto; display: flex; gap: 16px; }

/* phase15：右键接统一菜单的包裹 span，不改变条目布局 */
.statusbar-item { display: inline-flex; align-items: center; }
</style>
