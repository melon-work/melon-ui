<template>
  <div class="lang-actions">
    <button type="button" class="lang-actions__btn" @click="openCreateDialog">＋ 新增语言…</button>
    <button type="button" class="lang-actions__btn lang-actions__btn--danger" @click="onDelete">
      {{ builtin ? '重置为内置默认' : '删除此语言' }}
    </button>

    <!-- 新增语言/补 lsp 声明对话框（多字段，复用 ModalDialog 壳；footer 自管以便出错保持打开） -->
    <ModalDialog
      v-model:visible="dialogVisible"
      :title="dialogTitle"
      width="420px"
      :footer="false"
      @cancel="dialogVisible = false"
    >
      <div class="lang-create">
        <!-- 模式反馈：新建 / 为纯高亮语言补 lsp / 冲突 -->
        <p v-if="mode === 'addLsp'" class="lang-create__hint lang-create__hint--ok">
          languages/{{ langId }} 已存在（仅高亮）：将为其补充 LSP 声明，文件后缀沿用现有条目。
        </p>
        <p v-else-if="mode === 'conflict'" class="lang-create__hint lang-create__hint--err">
          languages/{{ langId || '…' }} 已存在（含 lsp 声明），请在左侧直接编辑该域。
        </p>
        <p v-else class="lang-create__hint">将创建 languages/{{ langId || '…' }} 配置并加入下方"语言服务"分组。</p>

        <label class="lang-create__field">
          <span>语言 id *</span>
          <input
            v-model="form.languageId"
            class="lang-create__input"
            placeholder="如 zig、kotlin（字母/数字/-/_）"
            spellcheck="false"
          />
        </label>
        <label class="lang-create__field" :class="{ 'lang-create__field--disabled': mode === 'addLsp' }">
          <span>文件后缀 *（逗号/空格分隔）</span>
          <input
            v-model="form.extensions"
            class="lang-create__input"
            :disabled="mode === 'addLsp'"
            :placeholder="mode === 'addLsp' ? '沿用现有条目' : '如 zig、zon'"
            spellcheck="false"
          />
        </label>
        <label class="lang-create__field">
          <span>语言服务器名 *（serverName）</span>
          <input v-model="form.serverName" class="lang-create__input" placeholder="如 zls" spellcheck="false" />
        </label>
        <label class="lang-create__field">
          <span>PATH 二进制名（留空 = 同 serverName）</span>
          <input v-model="form.pathBin" class="lang-create__input" placeholder="如 zls" spellcheck="false" />
        </label>
        <label class="lang-create__field">
          <span>可执行文件路径（留空 = 环境变量 / PATH 自动发现）</span>
          <input v-model="form.binaryPath" class="lang-create__input" placeholder="如 D:/tools/zls.exe" spellcheck="false" />
        </label>

        <p v-if="error" class="lang-create__hint lang-create__hint--err">{{ error }}</p>

        <div class="lang-create__footer">
          <button type="button" class="dialog-btn dialog-btn--primary" :disabled="!canSubmit" @click="onSubmit">
            {{ submitting ? '写入中…' : '确定' }}
          </button>
          <button type="button" class="dialog-btn" :disabled="submitting" @click="dialogVisible = false">取消</button>
        </div>
      </div>
    </ModalDialog>
  </div>
</template>

<script setup lang="ts">
/**
 * LanguageDomainActions —— 语言域生命周期动作（设置面板"语言服务"分组内挂载）
 *
 * "新增语言…"/"删除此语言"是写/删 `languages/{lang}` section 的普通动作（与
 * "编辑后点应用"同一性质）：提交后经 useLanguageSettingsDomains 的补位刷新链
 * （reloadLanguageEntry → 差量注册/注销 → 后端 reloadLanguages），域的出现/消失
 * 完全由注册表驱动——本组件不注册任何域、不渲染任何配置字段（非特权路径）。
 *
 * 新增对话框三模式（按语言注册表现算）：全新语言 / 为纯高亮语言补 lsp 声明
 * （extensions 沿用现有）/ 冲突（已有 lsp，提示直接编辑）。
 */
import { computed, reactive, ref } from 'vue'
import ModalDialog from '@/components/ModalDialog.vue'
import { pushNotification } from '@/composables/useNotifications'
import { confirmDialog } from '@/composables/useConfirmDialog'
import {
  createLanguageDomain,
  deleteLanguageDomain,
  isBuiltinLanguage,
  isValidLanguageId,
} from '@/composables/useLanguageSettingsDomains'
import { useLanguageRegistry } from '@/composables/useLanguageRegistry'

const props = defineProps<{
  /** 当前选中语言域 id（languages/{lang}） */
  domainId: string
}>()

const emit = defineEmits<{
  /** 新增/补 lsp 完成，参数为可直接选中的域 id */
  created: [domainId: string]
  /** 删除/重置完成，参数为原域 id（调用方按域是否仍注册决定刷新或跳转） */
  deleted: [domainId: string]
}>()

// ── 删除/重置（当前域）──

const builtin = computed(() => isBuiltinLanguage(props.domainId.slice('languages/'.length)))

async function onDelete(): Promise<void> {
  const lang = props.domainId.slice('languages/'.length)
  const ok = await confirmDialog({
    title: builtin.value ? '重置为内置默认' : '删除语言',
    message: builtin.value
      ? `确定删除 languages/${lang} 配置段？该语言将回落到内置默认配置（域保留）。`
      : `确定删除 languages/${lang}？该语言将从"语言服务"分组移除（可随时重新新增）。`,
    hint: builtin.value ? '后端 specs 将热重载，运行中的服务器不受影响。' : '此操作删除配置段；文件不会被触碰。',
    confirmText: builtin.value ? '重置' : '删除',
  })
  if (!ok) return
  try {
    await deleteLanguageDomain(lang)
    pushNotification('success', `languages/${lang} 已${builtin.value ? '重置为内置默认' : '删除'}`, { source: 'settings' })
    emit('deleted', props.domainId)
  } catch (e) {
    pushNotification('error', `删除失败：${(e as Error).message}`, { source: 'settings' })
  }
}

// ── 新增语言对话框 ──

const dialogVisible = ref(false)
const submitting = ref(false)
const error = ref('')
const form = reactive({ languageId: '', extensions: '', serverName: '', pathBin: '', binaryPath: '' })

const langId = computed(() => form.languageId.trim())

/** 对话框模式：invalid（空/非法 id）/ new / addLsp（纯高亮补声明）/ conflict（已有 lsp） */
const mode = computed<'invalid' | 'new' | 'addLsp' | 'conflict'>(() => {
  const id = langId.value
  if (!id || !isValidLanguageId(id)) return 'invalid'
  const entry = useLanguageRegistry().entries.value[id]
  if (entry?.lsp) return 'conflict'
  if (entry) return 'addLsp'
  return 'new'
})

const dialogTitle = computed(() =>
  mode.value === 'addLsp' ? `为 ${langId.value} 补充 LSP 声明` : '新增语言',
)

const canSubmit = computed(
  () =>
    (mode.value === 'new' || mode.value === 'addLsp') &&
    form.serverName.trim() !== '' &&
    (mode.value !== 'new' || form.extensions.trim() !== '') &&
    !submitting.value,
)

function openCreateDialog(): void {
  Object.assign(form, { languageId: '', extensions: '', serverName: '', pathBin: '', binaryPath: '' })
  error.value = ''
  dialogVisible.value = true
}

async function onSubmit(): Promise<void> {
  if (!canSubmit.value || submitting.value) return
  submitting.value = true
  error.value = ''
  try {
    const domainId = await createLanguageDomain({ ...form })
    pushNotification(
      'success',
      mode.value === 'addLsp' ? `已为 ${langId.value} 补充 LSP 声明` : `已新增语言 ${langId.value}`,
      { source: 'settings' },
    )
    dialogVisible.value = false
    emit('created', domainId)
  } catch (e) {
    // 保持对话框打开（footer 自管）：id 冲突等异步错误就地展示，输入不丢
    error.value = (e as Error).message
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.lang-actions {
  display: flex;
  gap: 8px;
  margin: 0 0 4px;
}

.lang-actions__btn {
  padding: 3px 10px;
  font-size: 11px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  background: var(--bg-dark);
  color: var(--text-primary);
  cursor: pointer;
}

.lang-actions__btn:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.lang-actions__btn--danger:hover {
  border-color: var(--danger, #e5534b);
  color: var(--danger, #e5534b);
}

/* ── 新增对话框（dialog-btn 样式与 ModalDialog 内置按钮同形；slot 内容不吃其 scoped 样式，本地复刻） ── */
.lang-create {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.lang-create__hint {
  margin: 0;
  font-size: 11px;
  color: var(--text-secondary);
  word-break: break-all;
}

.lang-create__hint--ok {
  color: var(--success, #57ab5a);
}

.lang-create__hint--err {
  color: var(--danger, #e5534b);
}

.lang-create__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--text-primary);
}

.lang-create__field--disabled {
  opacity: 0.6;
}

.lang-create__input {
  box-sizing: border-box;
  width: 100%;
  padding: 6px 8px;
  font-size: 12px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: var(--bg-input, var(--bg-dark));
  color: var(--text-primary);
  outline: none;
}

.lang-create__input:focus {
  border-color: var(--accent-orange);
}

.lang-create__footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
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

.dialog-btn--primary {
  background: var(--accent-orange);
  border-color: var(--accent-orange);
  color: white;
}

.dialog-btn--primary:hover {
  opacity: 0.9;
}

.dialog-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
