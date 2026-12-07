<template>
  <div class="memory-edit-dialog">
    <div class="form-row">
      <label>类型</label>
      <div class="field">
        <!-- 编辑态 type 只读（update 只传 title/content，不改 type） -->
        <select v-if="!isEdit" v-model="type" class="form-input" data-testid="memory-type-select">
          <option v-for="t in typeOptions" :key="t.value" :value="t.value">{{ t.label }}</option>
        </select>
        <div v-else class="type-readonly type-badge" :class="`type-${type}`">{{ typeLabel(type) }}</div>
      </div>
    </div>

    <div class="form-row">
      <label>标题</label>
      <div class="field">
        <input type="text" v-model="title" class="form-input" data-testid="memory-title-input"
          placeholder="如同类标题已存在将覆写" />
        <div v-if="fieldErrors.title" class="field-error">{{ fieldErrors.title }}</div>
      </div>
    </div>

    <div class="form-row">
      <label>内容</label>
      <div class="field">
        <textarea v-model="content" class="form-input content-input" rows="6" data-testid="memory-content-input"
          placeholder="记忆内容（换行保留）"></textarea>
        <div class="field-hint">{{ content.length }} 字（内部换行保留，首尾空白自动去除）</div>
        <div v-if="fieldErrors.content" class="field-error">{{ fieldErrors.content }}</div>
      </div>
    </div>

    <!-- 提交失败错误条 -->
    <div v-if="submitError" class="submit-error">{{ submitError }}</div>

    <!-- footer 自渲染（裸壳 Dialog 规范） -->
    <div class="dialog-footer-bar">
      <span class="footer-spacer"></span>
      <button class="dialog-btn primary" :disabled="submitting" @click="handleSave">{{ submitting ? '保存中…' : '保存' }}</button>
      <button class="dialog-btn" @click="handleClose">取消</button>
    </div>
  </div>
</template>

<!-- 记忆编辑/新建裸壳 Dialog（ProviderEditDialog 范式）：
     params { entry? } —— entry 存在即编辑态（type 只读，只改 title/content），
     缺省为新建态（write，命中同 type+title 覆写——updated=true 提示"已覆写同标题记忆"）。
     content 保留内部换行，首尾空白自动去除，仅校验非空。保存成功关弹窗 + 列表已随 composable 刷新。 -->
<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { emitViewAction } from '@/composables/useEventBus'
import { useWaterMemory } from '@/composables/useWaterMemory'
import { pushNotification } from '@/composables/useNotifications'
import type { MemoryEntry, MemoryType } from '@/api/water'

const props = defineProps<{
  /** DialogManager 透传：{ entry }（列表行"编辑"emit open 时携带；新建态无 entry） */
  params?: { entry?: MemoryEntry }
}>()

/** 编辑态条目（每次 open 重新 mount，params 即权威快照） */
const entry = computed(() => props.params?.entry)
const isEdit = computed(() => !!entry.value)

const typeOptions: { value: MemoryType; label: string }[] = [
  { value: 'user', label: '用户偏好' },
  { value: 'feedback', label: '反馈' },
  { value: 'project', label: '项目' },
  { value: 'reference', label: '参考' },
]

function typeLabel(t: MemoryType): string {
  const o = typeOptions.find((x) => x.value === t)
  return o ? o.label : t
}

// ── 表单本地状态 ──

const type = ref<MemoryType>(entry.value?.memoryType ?? 'user')
const title = ref(entry.value?.title ?? '')
const content = ref(entry.value?.content ?? '')

const fieldErrors = reactive<{ title: string; content: string }>({ title: '', content: '' })
const submitError = ref('')
const submitting = ref(false)

const { save, update } = useWaterMemory()

function validate(): boolean {
  fieldErrors.title = ''
  fieldErrors.content = ''
  if (!title.value.trim()) {
    fieldErrors.title = '标题不能为空'
  }
  if (!content.value.trim()) {
    fieldErrors.content = '内容不能为空'
  }
  return !fieldErrors.title && !fieldErrors.content
}

// ── 提交：新建走 write（覆写语义提示）；编辑走 update（只传 title/content） ──

async function handleSave(): Promise<void> {
  submitError.value = ''
  if (!validate()) return
  submitting.value = true
  try {
    if (isEdit.value && entry.value) {
      await update(entry.value.id, { title: title.value.trim(), content: content.value })
      pushNotification('success', '记忆已更新', { source: 'water' })
    } else {
      // write 命中同 type+title 时覆写（updated=true），而非重复新增
      const overwritten = await save({
        type: type.value,
        title: title.value.trim(),
        content: content.value,
      })
      pushNotification('success', overwritten ? '已覆写同标题记忆' : '记忆已保存', { source: 'water' })
    }
    emitViewAction({ viewId: '#water-memory/memory-edit-dialog', action: 'close' })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    submitError.value = message
  } finally {
    submitting.value = false
  }
}

function handleClose(): void {
  emitViewAction({ viewId: '#water-memory/memory-edit-dialog', action: 'close' })
}
</script>

<style scoped>
.memory-edit-dialog { padding: 4px; }

.form-row { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
.form-row label { width: 64px; font-size: 12px; color: var(--text-primary); flex-shrink: 0; line-height: 26px; }
.field { flex: 1; min-width: 0; }

/* 编辑态 type 只读徽标（配色与列表一致） */
.type-readonly {
  display: inline-block;
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  line-height: 18px;
}
.type-readonly.type-user { color: #4ec9b0; background: rgba(78, 201, 176, 0.12); }
.type-readonly.type-feedback { color: #d7ba7d; background: rgba(215, 186, 125, 0.12); }
.type-readonly.type-project { color: #569cd6; background: rgba(86, 156, 214, 0.12); }
.type-readonly.type-reference { color: #c586c0; background: rgba(197, 134, 192, 0.12); }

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

.content-input {
  resize: vertical;
  min-height: 96px;
  font-family: inherit;
  line-height: 1.5;
}

.field-hint { font-size: 11px; color: var(--text-secondary); margin-top: 3px; }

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
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid var(--border-color);
}

.footer-spacer { flex: 1; }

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
.dialog-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-bright);
}
.dialog-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.dialog-btn.primary {
  background: var(--accent-orange);
  border-color: var(--accent-orange);
  color: white;
}
</style>
