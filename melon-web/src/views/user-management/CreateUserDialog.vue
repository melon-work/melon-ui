<template>
  <div class="create-user-dialog">
    <div class="form-row">
      <label>用户名</label>
      <div class="field">
        <input
          type="text"
          v-model="username"
          placeholder="字母 / 数字 / 下划线 / 连字符"
          class="form-input"
        />
        <div v-if="fieldErrors.username" class="field-error">{{ fieldErrors.username }}</div>
      </div>
    </div>
    <div class="form-row">
      <label>显示名</label>
      <div class="field">
        <input type="text" v-model="displayName" placeholder="选填，缺省同用户名" class="form-input" />
      </div>
    </div>
    <div class="form-row">
      <label>密码</label>
      <div class="field">
        <input type="password" v-model="password" placeholder="登录密码" class="form-input" />
        <div v-if="fieldErrors.password" class="field-error">{{ fieldErrors.password }}</div>
      </div>
    </div>
    <div class="form-row">
      <label>确认密码</label>
      <div class="field">
        <input type="password" v-model="confirmPassword" placeholder="再次输入密码" class="form-input" />
        <div v-if="fieldErrors.confirmPassword" class="field-error">{{ fieldErrors.confirmPassword }}</div>
      </div>
    </div>

    <!-- 提交失败错误条（describeUserError 映射后的中文文案） -->
    <div v-if="submitError" class="submit-error">{{ submitError }}</div>

    <!-- footer 自渲染（裸壳 Dialog 规范：DialogManager 已 :footer="false"） -->
    <div class="dialog-footer-bar">
      <button class="dialog-btn primary" @click="handleCreate">创建</button>
      <button class="dialog-btn" @click="handleClose">取消</button>
    </div>
  </div>
</template>

<!-- 新建用户裸壳 Dialog（用户管理 v2 Task 5，设计依据 未公开的设计文档 §5.1）：
     username（必填 trim + 字符集校验）/ displayName（选填，空则不传由后端补缺省）/ password + 确认。
     无 scope 字段（后端缺省 ["*"]）；成功自行 close，失败行内错误条。 -->
<script setup lang="ts">
import { reactive, ref } from 'vue'
import { emitViewAction } from '@/composables/useEventBus'
import { useUsers } from '@/composables/useUsers'
import { describeUserError } from '@/api/user'
import { prepareAndDerive } from '@/api/passwordKdf'

/** 对齐 WS routing_id 约束的用户名字符集（非 # 前缀习惯） */
const USERNAME_RE = /^[A-Za-z0-9_-]{1,64}$/

const username = ref('')
const displayName = ref('')
const password = ref('')
const confirmPassword = ref('')

const fieldErrors = reactive<{ username: string; password: string; confirmPassword: string }>({
  username: '',
  password: '',
  confirmPassword: '',
})
const submitError = ref('')

const { createUser } = useUsers()

/** 前置校验：不过只写行内错误、不发 RPC */
function validate(): boolean {
  fieldErrors.username = ''
  fieldErrors.password = ''
  fieldErrors.confirmPassword = ''
  const name = username.value.trim()
  if (!name) {
    fieldErrors.username = '用户名不能为空'
  } else if (!USERNAME_RE.test(name)) {
    fieldErrors.username = '用户名只能包含字母、数字、下划线和连字符（1-64 位）'
  }
  if (!password.value) fieldErrors.password = '密码不能为空'
  if (password.value !== confirmPassword.value) fieldErrors.confirmPassword = '两次输入的密码不一致'
  return !fieldErrors.username && !fieldErrors.password && !fieldErrors.confirmPassword
}

async function handleCreate(): Promise<void> {
  submitError.value = ''
  if (!validate()) return
  try {
    // password 语义为派生值（阶段 13）：先用目标用户名的 salt 派生再提交——
    // 明文直发会被后端当派生值存储，新建用户从此登不上
    const derived = await prepareAndDerive(username.value.trim(), password.value)
    await createUser({
      username: username.value.trim(),
      password: derived,
      // 空显示名不传，由后端补缺省（= username）
      displayName: displayName.value.trim() || undefined,
    })
    emitViewAction({ viewId: 'create-user-dialog', action: 'close' })
  } catch (e) {
    // 错误码 → 中文（useUsers 不吞错，Dialog 层行内展示——未公开的设计文档 §3）
    const code = (e as { code?: number })?.code ?? 0
    const message = e instanceof Error ? e.message : String(e)
    submitError.value = describeUserError(code, message)
  }
}

function handleClose(): void {
  emitViewAction({ viewId: 'create-user-dialog', action: 'close' })
}
</script>

<style scoped>
.create-user-dialog { padding: 4px; }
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
