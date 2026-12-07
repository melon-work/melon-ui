<template>
  <div class="wujie-plugin-container">
    <WujieVue
      v-if="url"
      ref="wujieRef"
      :name="wujieName"
      :url="url"
      :sync="true"
      :alive="alive"
      :props="wujieProps"
      :fetch="fetch"
      @message="onMessage"
    />
    <div v-else class="empty">未配置插件 URL</div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import WujieVue from 'wujie-vue3'
import { bus, destroyApp } from 'wujie'
import { rpcClient } from '@/api/client'
import { confirmDialog, promptDialog } from '@/composables/useConfirmDialog'
import { pushNotification, type NotificationLevel } from '@/composables/useNotifications'

const props = defineProps<{
  pluginId: string
  url?: string
  alive?: boolean
  /** 宿主面板标识（如 'settings'）：透传进 wujie props，hosted/url 页经 window.$wujie.props 可区分挂载上下文（未公开的设计文档 §3.4） */
  surface?: string
  /** 设置页域 id：与 surface 配套透传，页面可区分来自哪个域 */
  domainId?: string
  /** wujie 实例名：缺省 plugin-<pluginId>（面板语义不变）；设置页传 settings:<uid>:<domainId> 防撞名 */
  instanceName?: string
}>()

/** 实际 wujie 实例名（destroyApp / bus 清理均按此名） */
const wujieName = computed(() => props.instanceName || `plugin-${props.pluginId}`)

/**
 * WujieVue 组件实例 ref：仅用于卸载时取其 handleEmit 补 bus 退订。
 * wujie-vue3 是 options API 组件（methods 在实例代理上），ref 可直接读到 handleEmit。
 */
const wujieRef = ref<{ handleEmit?: (...args: unknown[]) => void } | null>(null)

/**
 * 桥上经 rpcClient.onNotification 注册的宿主侧订阅退订句柄：
 * onNotification 通道的 handler 在宿主侧按实例累积，而退订句柄只回传给了子应用
 * （宿主不持有）——子应用销毁后其注册的 handler 会滞留。此处按实例记录，
 * 非保活销毁路径统一退订（未公开的设计文档 §3.6「桥按实例记录订阅、销毁时统一退订」）。
 */
const bridgeUnsubscribers: Array<() => void> = []

// 传递给子应用的 props
const wujieProps = computed(() => ({
  // JSON-RPC 调用接口（target 透传帧头 Target，供子应用定向调用插件自身 RPC）
  // target 缺省回退插件自身 id（8c call 签名 target 首位必填，缺省帧会被 Router 丢弃）
  callRpc: (method: string, params?: any, target?: string) => rpcClient.call(target ?? props.pluginId, method, params),

  // 订阅通知（宿主侧记录退订句柄，实例销毁时统一退订，见 bridgeUnsubscribers）
  onNotification: (method: string, handler: (params: any) => void) => {
    const unsub = rpcClient.onNotification(method, handler)
    const off = () => {
      const idx = bridgeUnsubscribers.indexOf(off)
      if (idx >= 0) bridgeUnsubscribers.splice(idx, 1)
      unsub()
    }
    bridgeUnsubscribers.push(off)
    return off
  },

  // IDE 通用确认/输入弹窗（App.vue 单例 ConfirmDialogHost 渲染；子应用禁用浏览器原生 confirm/prompt）
  confirmDialog,
  promptDialog,

  // alert 类提示的替代：主应用 toast 通知（useNotifications），source 自动标记插件来源
  notify: (level: NotificationLevel, message: string, options?: { title?: string; autoDismissMs?: number }) =>
    pushNotification(level, message, { source: props.pluginId, ...options }),

  // 插件元数据
  pluginId: props.pluginId,

  // 宿主面板上下文（未公开的设计文档 §3.4）：面板挂载缺省不传，
  // 设置页传 surface='settings' + domainId，页面据此区分挂载上下文
  surface: props.surface,
  domainId: props.domainId,
}))

// 卸载清理（未公开的设计文档 §3.6）：
// wujie-vue3 1.0.29 的组件清理写在 Vue 2 beforeDestroy 钩子里，Vue 3 下从不执行——
// ① bus 转发器泄漏：mounted 里 bus.$onAll(handleEmit) 注册、卸载不移除，每次挂载
//    累积一个转发器。经模板 ref 取组件实例的 handleEmit（options API methods 挂在
//    实例代理上，可达性已在 __tests__/WujiePluginView.spec.ts 验证）手动补
//    bus.$offAll(handleEmit)。已卸载组件的 $emit 无监听者，此清理无行为影响；
//    若未来 wujie 上游修复（beforeDestroy→beforeUnmount，开放问题 #10），此处冗余但无害。
// ② 非保活实例显式销毁沙箱：wujie 设计上组件卸载不销毁子应用，不 destroyApp 则
//    沙箱 JS（定时器等）静默滞留。保活（alive=true，面板 singleton 默认）维持现状
//    不销毁——alive 实例卸载后仍在后台运行是其既有语义。
// ③ 桥订阅退订（onNotification 通道）：与 ② 同属销毁路径才执行——保活实例的
//    订阅在面板关闭后继续生效是既有行为，不在此处改变。
onBeforeUnmount(() => {
  const comp = wujieRef.value
  if (comp && typeof comp.handleEmit === 'function') {
    bus.$offAll(comp.handleEmit)
  }
  if (props.alive !== true) {
    for (const off of bridgeUnsubscribers.splice(0)) off()
    destroyApp(wujieName.value)
  }
})

// 可选：自定义 fetch 用于添加认证头
function fetch(url: string, options?: RequestInit) {
  return window.fetch(url, options)
}

// 接收子应用通过 $wujie.bus.$emit('message', data) 发送的消息
function onMessage(data: any) {
  if (data && data.jsonrpc) {
    // 子应用直接发送 JSON-RPC 消息
    rpcClient.call(props.pluginId, data.method, data.params).then(
      () => {
        // 如果需要返回结果给子应用，可通过 bus 回传
        // $wujie.bus.$emit(`response:${data.id}`, result)
      },
      (err) => {
        console.error('[Plugin] RPC call failed:', err)
      }
    )
  }
}
</script>

<style scoped>
.wujie-plugin-container {
  width: 100%;
  height: 100%;
  /* 子应用内容超高时容器滚动（wujie shadow 内容会撑高宿主，hidden 会截断且无滚动条） */
  overflow: auto;
}

.empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-secondary);
  font-size: 13px;
}
</style>
