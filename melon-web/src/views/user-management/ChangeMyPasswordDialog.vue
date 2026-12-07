<template>
  <div class="change-my-password-dialog">
    <div class="form-row">
      <label>旧密码</label>
      <div class="field">
        <input type="password" v-model="oldPassword" placeholder="当前登录密码" class="form-input" />
        <div v-if="fieldErrors.oldPassword" class="field-error">{{ fieldErrors.oldPassword }}</div>
      </div>
    </div>
    <div class="form-row">
      <label>新密码</label>
      <div class="field">
        <input type="password" v-model="newPassword" placeholder="新密码" class="form-input" />
        <div v-if="fieldErrors.newPassword" class="field-error">{{ fieldErrors.newPassword }}</div>
      </div>
    </div>
    <div class="form-row">
      <label>确认新密码</label>
      <div class="field">
        <input type="password" v-model="confirmPassword" placeholder="再次输入新密码" class="form-input" />
        <div v-if="fieldErrors.confirmPassword" class="field-error">{{ fieldErrors.confirmPassword }}</div>
      </div>
    </div>

    <!-- 提交失败错误条（旧密码错误 / describeUserError 映射后的中文文案） -->
    <div v-if="submitError" class="submit-error">{{ submitError }}</div>

    <!-- footer 自渲染（裸壳 Dialog 规范：DialogManager 已 :footer="false"） -->
    <div class="dialog-footer-bar">
      <button class="dialog-btn primary" @click="handleChange">修改</button>
      <button class="dialog-btn" @click="handleClose">取消</button>
    </div>
  </div>
</template>

<!-- 个人改密裸壳 Dialog（用户管理 v2 Task 6，设计依据 未公开的设计文档 §5.4）：
     TitleBar 用户下拉入口。D10 两步提交（未公开的设计文档 §6 参数语义对齐派生值）：
     ① prepareAndDerive(target, 旧密码) → userApi.authenticate(target, 派生值)——
        业务失败不抛 error 返回 {valid}，valid:false → 行内"旧密码错误"，不进入 ②；
     ② prepareAndDerive(target, 新密码) → changeMyPassword(派生值)（自服务：
        对象=调用方不带 username，权限体系 §5.3；username 不变 salt 复用缓存，
        两次派生只发生一次 prepare 往返）。
     成功 → close + 清本机凭据（落盘 token + savedAuth）落登录页 + toast
     "所有已登录会话（含本机记住我）将失效，需重新输入密码"（updatePassword 不签发新 token）。 -->
<script setup lang="ts">
import { reactive, ref } from 'vue'
import { emitViewAction } from '@/composables/useEventBus'
import { useUsers } from '@/composables/useUsers'
import { userApi, describeUserError } from '@/api/user'
import { rpcClient } from '@/api/client'
import { prepareAndDerive } from '@/api/passwordKdf'
import { getActiveId, clearToken } from '@/api/profiles'
import { pushNotification } from '@/composables/useNotifications'

const oldPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')

const fieldErrors = reactive<{ oldPassword: string; newPassword: string; confirmPassword: string }>({
  oldPassword: '',
  newPassword: '',
  confirmPassword: '',
})
const submitError = ref('')

const { changeMyPassword } = useUsers()

/** 前置校验：不过只写行内错误、不发 RPC */
function validate(): boolean {
  fieldErrors.oldPassword = ''
  fieldErrors.newPassword = ''
  fieldErrors.confirmPassword = ''
  if (!oldPassword.value) fieldErrors.oldPassword = '旧密码不能为空'
  if (!newPassword.value) fieldErrors.newPassword = '新密码不能为空'
  if (newPassword.value !== confirmPassword.value) fieldErrors.confirmPassword = '两次输入的密码不一致'
  return !fieldErrors.oldPassword && !fieldErrors.newPassword && !fieldErrors.confirmPassword
}

async function handleChange(): Promise<void> {
  submitError.value = ''
  if (!validate()) return
  const username = rpcClient.target
  try {
    // 第一步：旧密码验证（D10；参数为派生值——后端比对 argon2(派生值)，
    // username 不变时 salt 复用 client 内缓存，免重复 prepare 往返）
    const oldDerived = await prepareAndDerive(username, oldPassword.value)
    const { valid } = await userApi.authenticate(username, oldDerived)
    if (!valid) {
      submitError.value = '旧密码错误'
      return
    }
    // 第二步：改密（新密码同样传派生值；user/updatePassword 自服务——对象=调用方，
    // 不带 username；不签发新 token）
    const newDerived = await prepareAndDerive(username, newPassword.value)
    await changeMyPassword(newDerived)
    // 改密成功 = 该用户全部会话（含本机记住我）失效：清本机凭据落登录页重输新密码
    const activeId = getActiveId()
    if (activeId) clearToken(activeId)
    emitViewAction({ viewId: 'change-my-password-dialog', action: 'close' })
    // disconnect 清内存 savedAuth 并回未认证态（App.vue watch 重置会话 UI → LoginView）
    rpcClient.disconnect()
    pushNotification('success', '密码已修改，所有已登录会话（含本机记住我）将失效，需重新输入密码', { source: 'user' })
  } catch (e) {
    // 错误码 → 中文（useUsers 不吞错，Dialog 层行内展示——未公开的设计文档 §3）
    const code = (e as { code?: number })?.code ?? 0
    const message = e instanceof Error ? e.message : String(e)
    submitError.value = describeUserError(code, message)
  }
}

function handleClose(): void {
  emitViewAction({ viewId: 'change-my-password-dialog', action: 'close' })
}
</script>

<style scoped>
.change-my-password-dialog { padding: 4px; }
.form-row { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
.form-row label { width: 60px; font-size: 12px; color: var(--text-primary); flex-shrink: 0; line-height: 26px; }
.field { flex: 1; min-width: 0; }
.form-input {
  width: 100%;
  box-sizing: border-box;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  padding: 5px 10px;
  font-size: 12px;
  outline: none;
}
.form-input:focus { border-color: var(--accent-orange); }

.field-error { font-size: 11px; color: #f14c4c; margin-top: 3px; }
.submit-error {
  font-size: 11px;
  color: #f14c4c;
  background: rgba(241, 76, 76, 0.1);
  border: 1px solid rgba(241, 76, 76, 0.4);
  border-radius: 4px;
  padding: 5px 10px;
  margin-bottom: 10px;
}

.dialog-footer-bar {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid var(--border-color);
}

.dialog-btn {
  padding: 5px 16px;
  font-size: 12px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  background: var(--bg-dark);
  color: var(--text-primary);
  cursor: pointer;
  outline: none;
}

.dialog-btn:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.dialog-btn.primary {
  background: var(--accent-orange);
  border-color: var(--accent-orange);
  color: white;
}
</style>
