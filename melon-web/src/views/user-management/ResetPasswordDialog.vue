<template>
  <div class="reset-password-dialog">
    <!-- 目标用户名（DialogManager 经 DialogInstance.params 透传，OpenFolderDialog 同款 defineProps） -->
    <div class="target-line">
      为目标用户 <span class="target-name">{{ targetUsername }}</span> 设置新密码
    </div>
    <div class="form-row">
      <label>新密码</label>
      <div class="field">
        <input type="password" v-model="newPassword" placeholder="新密码" class="form-input" />
        <div v-if="fieldErrors.newPassword" class="field-error">{{ fieldErrors.newPassword }}</div>
      </div>
    </div>
    <div class="form-row">
      <label>确认密码</label>
      <div class="field">
        <input type="password" v-model="confirmPassword" placeholder="再次输入新密码" class="form-input" />
        <div v-if="fieldErrors.confirmPassword" class="field-error">{{ fieldErrors.confirmPassword }}</div>
      </div>
    </div>

    <!-- 提交失败错误条（describeUserError 映射后的中文文案） -->
    <div v-if="submitError" class="submit-error">{{ submitError }}</div>

    <!-- footer 自渲染（裸壳 Dialog 规范：DialogManager 已 :footer="false"） -->
    <div class="dialog-footer-bar">
      <button class="dialog-btn primary" @click="handleReset">重置</button>
      <button class="dialog-btn" @click="handleClose">取消</button>
    </div>
  </div>
</template>

<!-- 重置密码裸壳 Dialog（用户管理 v2 Task 5，设计依据 未公开的设计文档 §5.2）：
     管理员视角——params.username 定位目标，新密码 + 确认两次一致；无旧密码字段（后端契约就不收）。
     成功 → close + toast"已重置"；失败行内错误条。 -->
<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { emitViewAction } from '@/composables/useEventBus'
import { useUsers } from '@/composables/useUsers'
import { describeUserError } from '@/api/user'
import { pushNotification } from '@/composables/useNotifications'
import { prepareAndDerive } from '@/api/passwordKdf'

const props = defineProps<{
  /** DialogManager 透传：{ username }（UserManagementView 行操作 emit open 时携带） */
  params?: { username?: string }
}>()

const targetUsername = computed(() => props.params?.username ?? '')

const newPassword = ref('')
const confirmPassword = ref('')

const fieldErrors = reactive<{ newPassword: string; confirmPassword: string }>({
  newPassword: '',
  confirmPassword: '',
})
const submitError = ref('')

const { resetPassword } = useUsers()

/** 前置校验：不过只写行内错误、不发 RPC */
function validate(): boolean {
  fieldErrors.newPassword = ''
  fieldErrors.confirmPassword = ''
  if (!newPassword.value) fieldErrors.newPassword = '密码不能为空'
  if (newPassword.value !== confirmPassword.value) fieldErrors.confirmPassword = '两次输入的密码不一致'
  return !fieldErrors.newPassword && !fieldErrors.confirmPassword
}

async function handleReset(): Promise<void> {
  submitError.value = ''
  if (!validate()) return
  try {
    // newPassword 语义为派生值（阶段 13）：先用目标用户名的 salt 派生再提交——
    // 明文直发会被后端当派生值存储，该账号从此新旧密码都登不上
    const derived = await prepareAndDerive(targetUsername.value, newPassword.value)
    await resetPassword(targetUsername.value, derived)
    emitViewAction({ viewId: 'reset-password-dialog', action: 'close' })
    pushNotification('success', '已重置', { source: 'user' })
  } catch (e) {
    // 错误码 → 中文（useUsers 不吞错，Dialog 层行内展示——未公开的设计文档 §3）
    const code = (e as { code?: number })?.code ?? 0
    const message = e instanceof Error ? e.message : String(e)
    submitError.value = describeUserError(code, message)
  }
}

function handleClose(): void {
  emitViewAction({ viewId: 'reset-password-dialog', action: 'close' })
}
</script>

<style scoped>
.reset-password-dialog { padding: 4px; }

.target-line {
  font-size: 12px;
  color: var(--text-secondary);
  margin-bottom: 12px;
  padding: 6px 10px;
  background: var(--bg-light);
  border-radius: 4px;
}
.target-name {
  font-family: monospace;
  color: var(--text-bright);
  word-break: break-all;
}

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
