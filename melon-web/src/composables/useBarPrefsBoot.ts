// useBarPrefsBoot —— 启动期 bar 偏好加载的时序归口（图标栏 / 状态栏 / 标题栏三段共用）
//
// 三段偏好不能在 App 根 onMounted 里直接加载：main.ts 同一 tick 先 runBoot()（内部
// new WebSocket，返回时仍是 CONNECTING）再 mount('#app')，而 rpcClient.call() 对非 OPEN
// 立即拒绝、不排队不重试。此前每次冷启动必失败（桌面端日志每次启动固定三条
// `config/get: WebSocket not connected`）：偏好回落声明默认，且下一次右键切换会把
// 「默认值 + 这一下」整段覆写回磁盘，冲掉已保存的配置。
//
// 时序：等连接就绪（isConnected && isReady，与 App.vue 就绪 watch 同判据；mock 模式
// connect() 同步置就绪）再加载。每个页面生命周期只成功加载一次，不随重连重拉——
// 三段 persist 的语义是「断连期间本地已生效，下次任一写操作补存全量」，重连即重拉
// 会把未落盘的本地切换冲掉。加载落空（就绪瞬间又断线）则下一次就绪重试，避免整会话
// 停在默认值上、随后的切换把旧配置覆盖掉。

import { watch, type WatchStopHandle } from 'vue'
import { authState } from '@/api/client'
import { loadActivityBarPrefs } from './useActivityBarPrefs'
import { loadStatusBarPrefs } from './useStatusBarPrefs'
import { loadTitleBarPrefs } from './useTitleBarPrefs'

/** 已成功加载：页面生命周期内不再重拉（profile 切换走 location.reload，模块状态随之复位） */
let loaded = false
let loading = false
let stopWatch: WatchStopHandle | null = null

/** 启动加载（App.vue onMounted 调用一次；重复调用无副作用）。失败内部容错为声明默认 */
export function loadBarPrefsOnReady(): void {
  if (loaded || stopWatch) return
  stopWatch = watch(
    () => authState.isConnected && authState.isReady,
    async (ready) => {
      if (!ready || loading) return
      loading = true
      try {
        await Promise.all([loadActivityBarPrefs(), loadStatusBarPrefs(), loadTitleBarPrefs()])
        // 三个 loader 内部吞错（回落声明默认）不暴露成败：以「结束时连接仍就绪」判定本次
        // 加载有效；期间断过线则视作落空，留给下一次就绪重试
        if (authState.isConnected && authState.isReady) {
          loaded = true
          stopWatch?.()
          stopWatch = null
        }
      } finally {
        loading = false
      }
    },
    { immediate: true },
  )
}

// ── 测试辅助 ──

/** 复位归口状态并停掉监听（单测隔离用；不发 RPC） */
export function _resetBarPrefsBootForTest(): void {
  stopWatch?.()
  stopWatch = null
  loaded = false
  loading = false
}
