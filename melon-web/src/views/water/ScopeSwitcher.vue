<template>
  <!-- Water 会话范围切换器（titleBar.areas.right 自治组件）：本项目 / 全部。
       状态单源 = useWater().sessionScope（模块级 ref + localStorage 持久化），
       与 water-sessions 面板头部的同款按钮引用同一 ref——任一处切换自动同步 -->
  <div class="scope-switcher" title="Water 会话列表范围：本项目 / 全部项目（按目录分组）">
    <button
      class="scope-btn"
      :class="{ active: scope === 'project' }"
      type="button"
      title="本项目：仅显示当前工作区的会话"
      @click="onScope('project')"
    >项目</button>
    <button
      class="scope-btn"
      :class="{ active: scope === 'all' }"
      type="button"
      title="全部会话：显示所有项目的会话（按目录分组）"
      @click="onScope('all')"
    >全部</button>
  </div>
</template>

<script setup lang="ts">
// 经 #water-session manifest ui.views（component 形态，前端代持）注册为
// `#water-session/scope-switcher`，ui.titleBar.areas.right 引用渲染。
// 显隐/停用语义天然：插件 Unloaded 时视图与 areas 条目对称注销，组件随之消失。

import { computed, watch } from 'vue'
import { useWater } from '@/composables/useWater'
import { setContext } from '@/composables/useContextKeys'

const water = useWater()
water.ensureSubscribed()

const scope = computed(() => water.sessionScope.value)

async function onScope(next: 'project' | 'all') {
  if (water.sessionScope.value === next) return
  water.setSessionScope(next)
  try {
    await water.refreshSessions()
    // 范围换则审批面也换（全部模式跨项目补拉——useWater.refreshPendingApprovals）
    void water.refreshPendingApprovals()
  } catch (e) {
    console.error('[ScopeSwitcher] refreshSessions failed:', e)
  }
}

// 上下文键上行与 WaterSessionsView 的 watch 幂等重复（面板未挂载时由此处维持
// waterSessionScope 键，供 headerActions checked 等消费方在面板打开前即正确）
watch(scope, (v) => setContext('waterSessionScope', v), { immediate: true })
</script>

<style scoped>
.scope-switcher {
  display: flex;
  align-items: center;
  height: 22px;
  margin-right: 6px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  overflow: hidden;
  /* 标题栏继承 drag 区域，切换器需交互 */
  -webkit-app-region: no-drag;
}

.scope-btn {
  height: 100%;
  padding: 0 8px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}

.scope-btn:hover { background: var(--bg-hover); color: var(--text-bright); }

.scope-btn.active {
  background: var(--bg-hover);
  color: var(--text-bright);
  font-weight: 600;
}
</style>
