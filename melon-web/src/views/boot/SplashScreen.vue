<template>
  <div class="splash-page">
    <div class="splash-content">
      <img class="splash-logo" :src="watermelonLogo" alt="Melon" />
      <div class="splash-title">Melon Work</div>
      <div class="splash-subtitle">{{ isDesktopMode() ? '桌面版' : '基于 AI Harness 的插件化 Web IDE' }}</div>

      <template v-if="bootState.phase === 'error'">
        <div class="splash-error">{{ bootState.error }}</div>
        <div class="splash-actions">
          <button class="splash-retry" @click="retry">重试</button>
          <button class="splash-secondary" @click="backToLogin">返回登录</button>
          <button v-if="isDesktopMode()" class="splash-secondary" @click="closeApp">关闭</button>
        </div>
      </template>
      <template v-else>
        <div class="splash-spinner"></div>
        <div class="splash-status">{{ bootState.status }}</div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { bootState, isDesktopMode, runBoot } from '@/composables/useBoot'
import { api, rpcClient } from '@/api'
import watermelonLogo from '@/assets/watermelon-mascot-128.png'

function retry() {
  runBoot().catch((e) => console.error('[Splash] retry failed:', e))
}

/**
 * 错误态退出 splash 落登录页：boot 失败必未认证，置 ready 后 App.vue 直接挂载
 * LoginView（可改地址 / 切换 profile 重新连接）。须先 disconnect——remote 连接
 * 失败后 client 可能仍在退避自动重连，半开连接与定时器会和登录页的手动
 * connect 竞争（connect 同 url 时撞 "Already connecting"）。
 */
function backToLogin() {
  rpcClient.disconnect()
  bootState.phase = 'ready'
}

/** 关闭应用：desktop 走 Electron 关窗（window-all-closed 即整体退出）；仅桌面显示 */
function closeApp() {
  api.close()
}
</script>

<style scoped>
.splash-page {
  height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-darkest, #1e1f22);
}

.splash-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.splash-logo {
  width: 64px;
  height: 64px;
  margin-bottom: 4px;
}

.splash-title {
  font-size: 22px;
  font-weight: 600;
  color: var(--text-white, #dfdfdf);
}

.splash-subtitle {
  font-size: 13px;
  color: var(--text-secondary, #808080);
}

.splash-spinner {
  width: 22px;
  height: 22px;
  margin-top: 18px;
  border: 2px solid var(--border-color, #4e5254);
  border-top-color: var(--accent-orange, #c97a2e);
  border-radius: 50%;
  animation: splash-spin 0.9s linear infinite;
}

.splash-status {
  font-size: 12px;
  color: var(--text-secondary, #808080);
}

.splash-error {
  margin-top: 18px;
  max-width: 420px;
  font-size: 12px;
  color: var(--accent-red, #bc3f3c);
  text-align: center;
  line-height: 1.6;
}

.splash-actions {
  display: flex;
  gap: 10px;
  margin-top: 6px;
}

.splash-retry {
  height: 30px;
  padding: 0 24px;
  background: var(--accent-orange, #c97a2e);
  border: none;
  border-radius: 4px;
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s;
}

.splash-retry:hover {
  background: var(--accent-orange-hover, #e08a3a);
}

.splash-secondary {
  height: 30px;
  padding: 0 20px;
  background: transparent;
  border: 1px solid var(--border-color, #4e5254);
  border-radius: 4px;
  color: var(--text-secondary, #808080);
  font-size: 13px;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}

.splash-secondary:hover {
  border-color: var(--text-secondary, #808080);
  color: var(--text-white, #dfdfdf);
}

@keyframes splash-spin {
  to { transform: rotate(360deg); }
}
</style>
