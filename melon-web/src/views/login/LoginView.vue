<template>
  <div class="login-page">
    <div class="login-card">
      <div class="login-header">
        <div class="login-brand">
          <img class="login-logo" :src="watermelonLogo" alt="Melon" />
          <h1 class="login-title">Melon Work</h1>
        </div>
        <p class="login-subtitle">基于 AI Harness 的插件化 Web IDE</p>
      </div>

      <div class="login-form">
        <!-- profile 快速选择 chips（§6）：当前高亮；点选 = setActive + reload（D2 全量复位） -->
        <div v-if="profiles.length > 0" class="profile-chips">
          <button
            v-for="p in profiles"
            :key="p.id"
            type="button"
            class="profile-chip"
            :class="{ active: p.id === activeProfileId }"
            :title="p.type === 'remote' ? p.url : '本机实例'"
            :disabled="isSubmitting"
            @click="selectProfile(p)"
          >
            {{ p.name }}
          </button>
        </div>

        <!-- 服务器地址（§6）：预填 activeProfile.url（remote）；留空 = 同源/local 语义 -->
        <div class="form-group">
          <label>服务器地址</label>
          <input
            v-model="serverUrl"
            type="text"
            placeholder="留空连接本机 / 同源实例"
            :disabled="isSubmitting"
            @keydown.enter="handleLogin"
          />
        </div>

        <div class="form-group">
          <label>用户名</label>
          <input
            ref="userInput"
            v-model="username"
            type="text"
            placeholder="请输入用户名"
            :disabled="isSubmitting"
            @keydown.enter="handleLogin"
          />
        </div>

        <div class="form-group">
          <label>密码</label>
          <input
            v-model="password"
            type="password"
            placeholder="请输入密码"
            :disabled="isSubmitting"
            @keydown.enter="handleLogin"
          />
        </div>

        <!-- 记住我（§6）：默认开；控制 token 落 localStorage（不影响内存 savedAuth） -->
        <label class="remember-row">
          <input v-model="rememberMe" type="checkbox" :disabled="isSubmitting" />
          <span>记住我（下次自动登录）</span>
        </label>

        <div v-if="errorMsg" class="login-error">{{ errorMsg }}</div>

        <button
          class="login-btn"
          :class="{ loading: isSubmitting }"
          :disabled="isSubmitting || !canSubmit"
          @click="handleLogin"
        >
          <span v-if="isSubmitting">连接中...</span>
          <span v-else>登 录</span>
        </button>
      </div>

      <div class="login-footer">
        <div class="connection-status" :class="statusClass">
          <span class="status-dot"></span>
          {{ statusText }}
        </div>
        <div v-if="isMockEnabled()" class="mock-hint">当前为 Mock 模式（无需后端）</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import watermelonLogo from '@/assets/watermelon-mascot-64.png'
import { rpcClient, authState, isMockEnabled } from '@/api/index'
import {
  listProfiles,
  getActiveId,
  setActive,
  saveProfile,
  setToken,
  clearToken,
  type Profile,
} from '@/api/profiles'
import { reloadApp } from '@/composables/useBoot'

const serverUrl = ref('')
const username = ref('')
const password = ref('')
const rememberMe = ref(true)
const errorMsg = ref('')
const isSubmitting = ref(false)
const userInput = ref<HTMLInputElement | null>(null)

// ── profile 快速选择（§6）──
const profiles = ref<Profile[]>([])
const activeProfileId = ref<string | null>(null)

function loadProfiles(): void {
  profiles.value = listProfiles()
  activeProfileId.value = getActiveId()
}

/** 点选 chip = setActive + reload（立即执行；boot 按新 activeProfile 重走三分支） */
function selectProfile(p: Profile): void {
  if (p.id === activeProfileId.value || isSubmitting.value) return
  setActive(p.id)
  reloadApp()
}

const canSubmit = computed(() => username.value.trim().length > 0 && password.value.trim().length > 0)

const statusText = computed(() => {
  if (authState.isConnecting) return '正在连接服务器...'
  if (authState.isAuthenticated) return '已认证'
  if (authState.isConnected) return '已连接，等待认证'
  // 未连接时展示断开原因（被顶替 4001 / token 过期 -32111 / 重连失败放弃）
  return authState.lastError || '未连接'
})

const statusClass = computed(() => {
  if (authState.isAuthenticated) return 'status-ok'
  if (authState.isConnecting) return 'status-loading'
  if (authState.isConnected) return 'status-warn'
  return 'status-off'
})

/** 地址 → 展示名（ws://host:port → host:port；解析失败原样返回） */
function nameFromUrl(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/**
 * 登录成功后归位 active profile（§6）：不 reload——已连在目标实例上，
 * activeProfile 落盘只影响下次 boot。返回 token 应归属的 profile id。
 */
function settleProfileAfterLogin(url: string): string | null {
  const active = profiles.value.find((p) => p.id === activeProfileId.value) ?? null
  if (!url) {
    // 留空 = local 语义：active 非 local 时切回 local profile
    if (active?.type === 'local') return active.id
    const local = listProfiles().find((p) => p.type === 'local')
    if (local) {
      setActive(local.id)
      loadProfiles()
      return local.id
    }
    return active?.id ?? null
  }
  // 地址与当前 remote 目标一致：归属不变
  if (active?.type === 'remote' && active.url === url) return active.id
  // 新地址：复用同 url 的既有 remote profile，否则以 host:port 命名新建
  let target = listProfiles().find((p) => p.type === 'remote' && p.url === url)
  if (!target) {
    saveProfile({ id: '', name: nameFromUrl(url), type: 'remote', url })
    target = listProfiles().find((p) => p.type === 'remote' && p.url === url)
  }
  if (target) {
    setActive(target.id)
    loadProfiles()
    return target.id
  }
  return null
}

async function handleLogin() {
  if (!canSubmit.value || isSubmitting.value) return

  errorMsg.value = ''
  isSubmitting.value = true

  try {
    const url = serverUrl.value.trim()
    // 地址连接时序（§4/§6）：地址非空 → connect(url)（内部目标不同时 disconnect → setUrl →
    // connect；登录页天然未认证，§4 守卫放行）；为空 = 同源/local 语义（沿用现状连接兜底）
    try {
      if (url) {
        await rpcClient.connect(url)
      } else if (!authState.isConnected && !isMockEnabled()) {
        await rpcClient.connect()
      }
    } catch (connErr: any) {
      // 连接失败与鉴权失败区分：地址不可达提示检查地址/网络
      errorMsg.value = `无法连接服务器：${connErr?.message || connErr}（请检查地址与网络）`
      return
    }

    // loginWithPassword 内部：client/prepare → PBKDF2 派生 → authorize {secret}（明文不出本调用栈）
    const result = await rpcClient.loginWithPassword(username.value.trim(), password.value.trim())

    // 成功：token 归属 active profile；「记住我」勾选才落盘（密码任何形态永不落盘）
    const targetId = settleProfileAfterLogin(url)
    if (targetId) {
      if (rememberMe.value && typeof result?.token === 'string' && result.token) {
        setToken(targetId, { username: username.value.trim(), token: result.token })
      } else {
        // 未勾选：清掉可能残留的旧 token（用户明确要求本机免登录失效）
        clearToken(targetId)
      }
    }
    // 进 IDE 流程沿用现状：authState.isAuthenticated=true 由 App.vue 消费切换视图
  } catch (err: any) {
    // -32003: 真实后端派生值校验失败 / -32044: mock 旧行为兼容
    if (err?.code === -32003 || err?.code === -32044) {
      errorMsg.value = '用户名或密码错误'
    } else if (err?.code === -32111) {
      errorMsg.value = '登录已过期，请重新输入密码'
    } else {
      errorMsg.value = err?.message || '登录失败'
    }
  } finally {
    isSubmitting.value = false
  }
}

onMounted(() => {
  loadProfiles()
  // 地址预填：remote profile 的 url（token 失效落登录页时用户直接重输密码即可）
  const active = profiles.value.find((p) => p.id === activeProfileId.value)
  serverUrl.value = active?.type === 'remote' ? active.url || '' : ''
  userInput.value?.focus()
})
</script>

<style scoped>
.login-page {
  height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-darkest, #1e1f22);
}

.login-card {
  width: 360px;
  background: var(--bg-dark, #2b2d30);
  border: 1px solid var(--border-color, #4e5254);
  border-radius: 8px;
  padding: 32px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
}

.login-header {
  text-align: center;
  margin-bottom: 28px;
}

.login-brand {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  margin-bottom: 6px;
}

.login-logo {
  width: 26px;
  height: 26px;
}

.login-title {
  font-size: 22px;
  font-weight: 600;
  color: var(--text-white, #dfdfdf);
  margin: 0;
}

.login-subtitle {
  font-size: 13px;
  color: var(--text-secondary, #808080);
  margin: 0;
}

.login-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* profile 快速选择 chips（§6）：一行，当前高亮 */
.profile-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.profile-chip {
  padding: 3px 10px;
  font-size: 11px;
  border-radius: 10px;
  border: 1px solid var(--border-color, #4e5254);
  background: var(--bg-medium, #313336);
  color: var(--text-secondary, #808080);
  cursor: pointer;
  transition: all 0.15s;
}

.profile-chip:hover:not(:disabled) {
  color: var(--text-primary, #bbbbbb);
  border-color: var(--accent-orange, #c97a2e);
}

.profile-chip.active {
  color: var(--accent-orange, #c97a2e);
  border-color: var(--accent-orange, #c97a2e);
  background: rgba(201, 122, 46, 0.12);
}

.profile-chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.form-group label {
  font-size: 12px;
  color: var(--text-secondary, #808080);
  font-weight: 500;
}

.form-group input {
  height: 36px;
  padding: 0 10px;
  background: var(--bg-medium, #313336);
  border: 1px solid var(--border-color, #4e5254);
  border-radius: 4px;
  color: var(--text-primary, #bbbbbb);
  font-size: 13px;
  outline: none;
  transition: border-color 0.15s;
}

.form-group input:focus {
  border-color: var(--accent-orange, #c97a2e);
}

.form-group input::placeholder {
  color: var(--text-secondary, #808080);
}

.form-group input:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* 记住我（§6）：默认勾选 */
.remember-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary, #808080);
  cursor: pointer;
  user-select: none;
}

.remember-row input[type='checkbox'] {
  accent-color: var(--accent-orange, #c97a2e);
}

.login-error {
  font-size: 12px;
  color: var(--accent-red, #bc3f3c);
  text-align: center;
  min-height: 18px;
}

.login-btn {
  height: 38px;
  background: var(--accent-orange, #c97a2e);
  border: none;
  border-radius: 4px;
  color: #fff;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s;
  margin-top: 4px;
}

.login-btn:hover:not(:disabled) {
  background: var(--accent-orange-hover, #e08a3a);
}

.login-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.login-btn.loading {
  background: var(--bg-lighter, #4e5254);
}

.login-footer {
  margin-top: 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.connection-status {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary, #808080);
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-secondary, #808080);
  transition: background 0.3s;
}

.status-ok .status-dot { background: var(--accent-green, #499c54); }
.status-ok { color: var(--accent-green, #499c54); }

.status-loading .status-dot { background: var(--accent-orange, #c97a2e); animation: pulse 1s infinite; }
.status-loading { color: var(--accent-orange, #c97a2e); }

.status-warn .status-dot { background: var(--accent-blue, #3592c4); }
.status-warn { color: var(--accent-blue, #3592c4); }

.status-off .status-dot { background: var(--accent-red, #bc3f3c); }
.status-off { color: var(--accent-red, #bc3f3c); }

.mock-hint {
  font-size: 11px;
  color: var(--accent-green, #499c54);
  background: rgba(73, 156, 84, 0.1);
  padding: 2px 8px;
  border-radius: 3px;
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}
</style>
