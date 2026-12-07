<template>
  <div
    class="bottom-panel"
    :class="{ collapsed: collapsed, dual: isDual, resizing: resizing, floating: floating }"
    :style="collapsed ? {} : { height: height + 'px' }"
  >
    <!-- 左侧面板 -->
    <div class="bottom-pane" :class="{ hidden: !hasLeft }" id="bottom-pane-left">
      <!-- keepAlive 视图（如终端）：KeepAlive 按视图 id 缓存实例，切走/收起面板
           仅失活不卸载，切回原样恢复（终端会话、滚动缓冲不丢）。
           直接子组件是 KeepAliveView（内容全来自 props），不能用宿主 slot 渲染。 -->
      <KeepAlive>
        <KeepAliveView
          v-if="leftViewDef && leftViewDef.keepAlive"
          :key="leftViewId!"
          :def="leftViewDef"
          :params="leftParams"
          position="bottomLeft"
          @close="emit('closeSide', 'left')"
        />
      </KeepAlive>
      <!-- 普通视图：v-if 卸载语义不变（onMounted 数据加载等生命周期不受缓存影响） -->
      <PanelContainer
        v-if="leftViewDef && !leftViewDef.keepAlive"
        :title="leftViewDef.title"
        :showHeader="leftViewDef.showHeader"
        :closable="leftViewDef.closable"
        :headerActions="leftViewDef.headerActions"
        position="bottomLeft"
        :viewId="leftViewId!"
        @close="emit('closeSide', 'left')"
      >
        <ViewErrorBoundary :key="leftViewId!" :label="leftViewDef.title">
          <component :is="leftViewDef.component" :params="leftParams" />
        </ViewErrorBoundary>
      </PanelContainer>
    </div>

    <!-- 分割线 -->
    <div class="bottom-pane-divider"></div>

    <!-- 右侧面板 -->
    <div class="bottom-pane" :class="{ hidden: !hasRight }" id="bottom-pane-right">
      <KeepAlive>
        <KeepAliveView
          v-if="rightViewDef && rightViewDef.keepAlive"
          :key="rightViewId!"
          :def="rightViewDef"
          :params="rightParams"
          position="bottomRight"
          @close="emit('closeSide', 'right')"
        />
      </KeepAlive>
      <PanelContainer
        v-if="rightViewDef && !rightViewDef.keepAlive"
        :title="rightViewDef.title"
        :showHeader="rightViewDef.showHeader"
        :closable="rightViewDef.closable"
        :headerActions="rightViewDef.headerActions"
        position="bottomRight"
        :viewId="rightViewId!"
        @close="emit('closeSide', 'right')"
      >
        <ViewErrorBoundary :key="rightViewId!" :label="rightViewDef.title">
          <component :is="rightViewDef.component" :params="rightParams" />
        </ViewErrorBoundary>
      </PanelContainer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { viewRegistry } from '@/views/ViewRegistry'
import PanelContainer from './PanelContainer.vue'
import KeepAliveView from './KeepAliveView.vue'
import ViewErrorBoundary from './ViewErrorBoundary.vue'

const props = defineProps<{
  leftViewId: string | null
  rightViewId: string | null
  leftParams?: Record<string, any>
  rightParams?: Record<string, any>
  height: number
  /** 悬浮显示模式：退出 flex 流，绝对定位覆盖在 MainArea 底部（容器须 position:relative） */
  floating?: boolean
  resizing?: boolean
}>()

const emit = defineEmits<{
  closeSide: [side: 'left' | 'right']
}>()

const hasLeft = computed(() => props.leftViewId !== null)
const hasRight = computed(() => props.rightViewId !== null)
const isDual = computed(() => hasLeft.value && hasRight.value)
const collapsed = computed(() => !hasLeft.value && !hasRight.value)

const leftViewDef = computed(() =>
  props.leftViewId ? viewRegistry.get(props.leftViewId) : null
)
const rightViewDef = computed(() =>
  props.rightViewId ? viewRegistry.get(props.rightViewId) : null
)
</script>

<style scoped>
.bottom-panel {
  background: var(--bg-medium);
  border-top: 1px solid var(--border-color);
  display: flex;
  flex-direction: row;
  flex-shrink: 0;
  transition: height 0.2s ease, border-top 0.2s ease;
  overflow: hidden;
}

.bottom-panel.resizing {
  transition: none !important;
}

.bottom-panel.collapsed {
  height: 0;
  border-top: none;
}

/* 悬浮模式：绝对定位贴底通栏，阴影向上投向主区域以区分层次 */
.bottom-panel.floating {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 30;
  box-shadow: 0 -4px 12px rgba(0, 0, 0, 0.35);
}

.bottom-pane {
  display: flex;
  flex-direction: column;
  flex: 1;
  overflow: hidden;
}

.bottom-pane.hidden { display: none; }

.bottom-pane-divider {
  display: none;
  width: 1px;
  background: var(--border-color);
  flex-shrink: 0;
}

.bottom-panel.dual .bottom-pane-divider { display: block; }
</style>
