<template>
  <div class="edit-user-dialog">
    <div class="form-row">
      <label>用户名</label>
      <div class="field">
        <!-- 只读展示：patch 定位键不可改（未公开的设计文档 §5.3） -->
        <div class="username-readonly">{{ username }}</div>
      </div>
    </div>
    <div class="form-row">
      <label>显示名</label>
      <div class="field">
        <input type="text" v-model="displayName" placeholder="显示名" class="form-input" />
        <div v-if="fieldErrors.displayName" class="field-error">{{ fieldErrors.displayName }}</div>
      </div>
    </div>
    <div class="form-row">
      <label>权限</label>
      <div class="field">
        <!-- scope tag 输入器：回车/逗号添加、× 删除、去重 -->
        <div class="scope-editor">
          <span v-for="(tag, i) in scopeTags" :key="tag" class="scope-tag">
            <span class="scope-tag-text">{{ tag }}</span>
            <button type="button" class="scope-tag-remove" :title="`移除 ${tag}`" @click="removeScopeTag(i)">×</button>
          </span>
          <input
            type="text"
            v-model="scopeInput"
            placeholder="输入权限后回车，如 * read write"
            class="scope-input"
            @keydown="onScopeKeydown"
            @blur="commitScopeInput"
          />
        </div>
        <div v-if="fieldErrors.scope" class="field-error">{{ fieldErrors.scope }}</div>
      </div>
    </div>

    <!-- 提交失败错误条（describeUserError 映射后的中文文案） -->
    <div v-if="submitError" class="submit-error">{{ submitError }}</div>

    <!-- footer 自渲染（裸壳 Dialog 规范：DialogManager 已 :footer="false"） -->
    <div class="dialog-footer-bar">
      <button class="dialog-btn primary" @click="handleSave">保存</button>
      <button class="dialog-btn" @click="handleClose">取消</button>
    </div>
  </div>
</template>

<!-- 编辑用户裸壳 Dialog（用户管理 v2 Task 6，设计依据 未公开的设计文档 §5.3）：
     params { username, displayName, scope } 预填当前值；username 只读（patch 定位键）；
     displayName 非空校验；scope tag 输入器非空数组校验。
     提交 updateUser({ username, displayName, scope }) 两字段均提供（表单全量预填）；
     成功自行 close（列表经 useUsers 响应式自动刷新），失败行内错误条。 -->
<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { emitViewAction } from '@/composables/useEventBus'
import { useUsers } from '@/composables/useUsers'
import { describeUserError } from '@/api/user'

const props = defineProps<{
  /** DialogManager 透传：{ username, displayName, scope }（UserManagementView 行"编辑"emit open 时携带） */
  params?: { username?: string; displayName?: string; scope?: string[] }
}>()

const username = computed(() => props.params?.username ?? '')

// 表单本地状态自 params 初始化（dialog 栈关闭即销毁组件，每次 open 重新 mount）
const displayName = ref(props.params?.displayName ?? '')
const scopeTags = ref<string[]>([...(props.params?.scope ?? [])])
const scopeInput = ref('')

const fieldErrors = reactive<{ displayName: string; scope: string }>({
  displayName: '',
  scope: '',
})
const submitError = ref('')

const { updateUser } = useUsers()

/** 提交输入框中的未落袋文字为 tag（支持逗号分隔多值粘贴），去重后清空输入框 */
function commitScopeInput(): void {
  const parts = scopeInput.value.split(',').map((s) => s.trim()).filter(Boolean)
  for (const p of parts) {
    if (!scopeTags.value.includes(p)) scopeTags.value.push(p)
  }
  if (parts.length > 0) scopeInput.value = ''
}

/** 回车/逗号提交当前输入为 tag */
function onScopeKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Enter' && e.key !== ',') return
  e.preventDefault()
  commitScopeInput()
}

function removeScopeTag(index: number): void {
  scopeTags.value.splice(index, 1)
}

/** 前置校验：不过只写行内错误、不发 RPC */
function validate(): boolean {
  fieldErrors.displayName = ''
  fieldErrors.scope = ''
  if (!displayName.value.trim()) fieldErrors.displayName = '显示名不能为空'
  if (scopeTags.value.length === 0) fieldErrors.scope = '至少保留一项权限'
  return !fieldErrors.displayName && !fieldErrors.scope
}

async function handleSave(): Promise<void> {
  submitError.value = ''
  // 先落袋输入框中的未提交文字（如直接输入 * 后点保存——未回车不落袋会被
  // 「至少保留一项权限」误拦，且输入被静默丢弃；后端 scope/set 接受 ["*"]）
  commitScopeInput()
  if (!validate()) return
  try {
    // 两字段均提供——表单全量预填，无需部分提交（未公开的设计文档 §5.3）
    await updateUser({
      username: username.value,
      displayName: displayName.value.trim(),
      scope: [...scopeTags.value],
    })
    emitViewAction({ viewId: 'edit-user-dialog', action: 'close' })
  } catch (e) {
    // 错误码 → 中文（useUsers 不吞错，Dialog 层行内展示——未公开的设计文档 §3）
    const code = (e as { code?: number })?.code ?? 0
    const message = e instanceof Error ? e.message : String(e)
    submitError.value = describeUserError(code, message)
  }
}

function handleClose(): void {
  emitViewAction({ viewId: 'edit-user-dialog', action: 'close' })
}
</script>

<style scoped>
.edit-user-dialog { padding: 4px; }
.form-row { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
.form-row label { width: 60px; font-size: 12px; color: var(--text-primary); flex-shrink: 0; line-height: 26px; }
.field { flex: 1; min-width: 0; }

/* username 只读展示（非 input，等宽字体与列表列一致） */
.username-readonly {
  font-family: monospace;
  font-size: 12px;
  color: var(--text-bright);
  background: var(--bg-light);
  border-radius: 4px;
  padding: 5px 10px;
  line-height: 18px;
  word-break: break-all;
}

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

/* scope tag 输入器 */
.scope-editor {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  padding: 4px 8px;
}
.scope-editor:focus-within { border-color: var(--accent-orange); }
.scope-input {
  flex: 1;
  min-width: 120px;
  background: transparent;
  border: none;
  color: var(--text-primary);
  font-size: 12px;
  padding: 2px 0;
  outline: none;
}
.scope-tag {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  background: var(--bg-light);
  border: 1px solid var(--border-color);
  border-radius: 3px;
  padding: 1px 4px 1px 6px;
  font-size: 11px;
  font-family: monospace;
  color: var(--text-bright);
}
.scope-tag-remove {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  padding: 0 2px;
  outline: none;
}
.scope-tag-remove:hover { color: #f14c4c; }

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
