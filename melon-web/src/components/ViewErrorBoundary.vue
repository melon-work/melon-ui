<template>
  <!-- 单根外壳：宿主会在本组件上挂运行时指令（MainView 的 v-show 视图切换），
       多根（fragment）组件上这类指令静默失效——所有常驻视图同显、互相挤压。
       外壳同时承载填充语义（flex 宿主 flex:1 / block 宿主 height:100%）。 -->
  <div class="view-boundary">
    <div v-if="failed" class="view-error-boundary">
      <div class="veb-icon">⚠</div>
      <div class="veb-message">{{ label || '面板' }}渲染异常</div>
      <div class="veb-detail" :title="errMsg">{{ errMsg }}</div>
      <button class="veb-retry" @click="retry">重新加载</button>
    </div>
    <div v-show="!failed" :key="epoch" class="view-boundary-content">
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
// 视图级错误边界：隔离单个面板/主区视图的渲染异常。
// 背景：某视图渲染抛错会中断 App 的 patch 并留下损坏的 vnode 子树，
// 此后 App 每次重渲染都在同一位置失败——表现为全部面板操作"卡死"
// （实测：流程面板 state.flows 被污染 → FlowCanvas 渲染抛错 → 全局冻结）。
// 策略：onErrorCaptured 捕获后代错误 → 先自动重挂载一次（瞬时错误自愈）
// → 再失败则占位隔离（确定性错误不自旋、不扩散）。
// 三条自愈通道（瞬态错误不应停留在占位等人工）：
// a. 重连完成（isReady false→true）自动重挂载——后端重启窗口的 chunk 首载
//    失败等（配合 AsyncViewComponent 的连接感知加载）；
// b. 占位隔离期间 slot 隐藏不卸载：子树自愈重试（如 AsyncView 的退避
//    cache-busting 重载）成功后经 VIEW_HEALTHY_PING 上报，稳定 2s 无新错误
//    自动复位显示（组件内部更新是独立 render effect，onUpdated 感知不到，
//    故走 provide/inject 直报）；
// c. 手动「重新加载」。
import { onErrorCaptured, onBeforeUnmount, provide, ref, watch } from 'vue'
import { authState } from '@/api/client'
import { VIEW_HEALTHY_PING } from '@/views/AsyncViewComponent'

defineProps<{ label?: string }>()

const failed = ref(false)
const errMsg = ref('')
/** 重挂载纪元：自增迫使 slot 子树整体销毁重建 */
const epoch = ref(0)
/** 已自动重试过一次：再次失败转占位（防确定性错误无限自旋） */
let autoRetried = false
/** 捕获过错误（含已粘性）：连接恢复时才有自动重挂载的必要 */
let everFailed = false
/** 子树健康稳定复位计时器（2s 无新错误才复位，防异步错误 mount→throw 自旋） */
let healthyTimer: ReturnType<typeof setTimeout> | undefined
const HEALTHY_SETTLE_MS = 2000

function cancelHealthyTimer(): void {
  if (healthyTimer !== undefined) {
    clearTimeout(healthyTimer)
    healthyTimer = undefined
  }
}

onErrorCaptured((err) => {
  console.error('[ViewErrorBoundary] captured view error:', err)
  everFailed = true
  cancelHealthyTimer()
  if (!autoRetried) {
    autoRetried = true
    epoch.value++
  } else {
    errMsg.value = err instanceof Error ? err.message : String(err)
    failed.value = true
  }
  return false // 阻止错误继续向 App 传播
})

// 自愈通道 b：占位隔离期间 slot 仅隐藏（v-show）不卸载——子树内的自愈机制
// （AsyncView 退避重载等）成功时上报本回调；稳定 HEALTHY_SETTLE_MS 无新错误
// 即复位。防自旋：每次新错误（onErrorCaptured）都会取消待复位计时。
function onHealthyPing(): void {
  if (!failed.value) return
  cancelHealthyTimer()
  healthyTimer = setTimeout(() => {
    healthyTimer = undefined
    autoRetried = false
    failed.value = false
  }, HEALTHY_SETTLE_MS)
}

provide(VIEW_HEALTHY_PING, onHealthyPing)

// 自愈通道 a：连接恢复（isReady false→true）自动重置——后端重启期间静态资源
// 与 WS 同进程中断，面板 chunk 首载失败进占位；重连完成后重挂载，配合自愈
// 异步组件（AsyncViewComponent）重新加载即恢复。everFailed=false 的健康面板不动。
watch(
  () => authState.isReady,
  (ready, was) => {
    if (ready && !was && everFailed) retry()
  },
)

function retry() {
  cancelHealthyTimer()
  autoRetried = false
  failed.value = false
  epoch.value++
}

onBeforeUnmount(cancelHealthyTimer)
</script>

<style scoped>
/* 根外壳：填满宿主（flex 宿主 flex:1 / block 宿主 height:100%），语义与内容壳一致 */
.view-boundary {
  flex: 1;
  display: flex;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
}

/* 内容壳：填满宿主（面板 body 高度 100%；主区 flex 行内占满宽度） */
.view-boundary-content {
  flex: 1;
  display: flex;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
}
/* slot 视图根元素强制占满主轴：本壳是 flex row 容器，子项默认按内容宽度收缩；
   面板视图根元素普遍只声明 height:100%（引入本组件前宿主是 block 的 .panel-body，
   宽度自动填满），不补此规则会导致面板内容右侧留白、无法填满面板 */
.view-boundary-content > :deep(*) {
  flex: 1;
  min-width: 0;
}

.view-error-boundary {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 100%;
  padding: 16px;
  color: var(--text-secondary, #808080);
  font-size: 12px;
  text-align: center;
}

.veb-icon {
  font-size: 22px;
  color: var(--accent-orange, #c97a2e);
}

.veb-message {
  color: var(--text-primary, #bbbbbb);
  font-weight: 600;
}

.veb-detail {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  opacity: 0.8;
}

.veb-retry {
  padding: 3px 14px;
  font-size: 12px;
  border: 1px solid var(--border-color, #4e5254);
  border-radius: 4px;
  background: var(--bg-medium, #313336);
  color: var(--text-primary, #bbbbbb);
  cursor: pointer;
}

.veb-retry:hover {
  border-color: var(--accent-orange, #c97a2e);
  color: var(--accent-orange, #c97a2e);
}
</style>
