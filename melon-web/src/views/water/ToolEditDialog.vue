<template>
  <div class="tool-edit-dialog">
    <div class="form-row">
      <label>工具名</label>
      <div class="field">
        <div class="name-input-group">
          <span class="name-prefix">custom_</span>
          <input type="text" v-model="nameSuffix" class="form-input name-suffix-input" data-testid="tool-name-input"
            placeholder="如 grep_log" spellcheck="false" />
        </div>
        <div v-if="fieldErrors.name" class="field-error">{{ fieldErrors.name }}</div>
        <div class="field-hint">仅小写字母 / 数字 / 下划线；最终注册名 custom_{{ nameSuffix || '…' }}</div>
      </div>
    </div>

    <div class="form-row">
      <label>描述</label>
      <div class="field">
        <textarea v-model="description" class="form-input desc-input" rows="3" data-testid="tool-desc-input"
          placeholder="工具用途说明（供模型决策调用）"></textarea>
        <div v-if="fieldErrors.description" class="field-error">{{ fieldErrors.description }}</div>
      </div>
    </div>

    <div class="form-row">
      <label>参数 schema</label>
      <div class="field">
        <textarea v-model="schemaText" class="form-input schema-input" rows="6" data-testid="tool-schema-input"
          spellcheck="false" placeholder='{"type":"object","properties":{…}}'></textarea>
        <div v-if="fieldErrors.schema" class="field-error">{{ fieldErrors.schema }}</div>
        <div class="field-hint">JSON Schema（type 须为 object）；解析失败无法保存</div>
      </div>
    </div>

    <div class="form-row">
      <label>执行绑定</label>
      <div class="field">
        <div class="exec-row">
          <select v-model="execTarget" class="form-input exec-target-select" data-testid="tool-target-select">
            <option v-for="t in TARGET_WHITELIST" :key="t" :value="t">{{ t }}</option>
          </select>
          <span class="exec-arrow">→</span>
          <input type="text" v-model="execMethod" class="form-input exec-method-input" data-testid="tool-method-input"
            placeholder="如 git/branch" spellcheck="false" />
        </div>
        <div v-if="fieldErrors.method" class="field-error">{{ fieldErrors.method }}</div>
        <div class="field-hint">args 将平铺为该方法的 RPC params——schema 应按方法参数设计，含 rootPath 类会话参数时须声明</div>
      </div>
    </div>

    <div class="form-row">
      <label>风险等级</label>
      <div class="field">
        <span class="risk-readonly risk-badge risk-c">c</span>
        <span class="field-hint inline">透传工具一律 C 级（每次调用审批）</span>
      </div>
    </div>

    <!-- 提交失败错误条（-32126 等后端校验错） -->
    <div v-if="submitError" class="submit-error" data-testid="tool-submit-error">{{ submitError }}</div>

    <!-- footer 自渲染（裸壳 Dialog 规范） -->
    <div class="dialog-footer-bar">
      <span class="footer-spacer"></span>
      <button class="dialog-btn primary" :disabled="submitting" @click="handleSave">{{ submitting ? '保存中…' : '保存' }}</button>
      <button class="dialog-btn" @click="handleClose">取消</button>
    </div>
  </div>
</template>

<!-- 自定义工具编辑/新建裸壳 Dialog（MemoryEditDialog 范式）：
     params { tool? } —— tool 存在即编辑态（预填全量，保存按名替换整组重发），
     缺省为新建态。工具名 custom_ 前缀固定 + 可编辑后缀（实时校验 ^[a-z0-9_]+$）；
     参数 schema 为 JSON textarea（前端只拦解析失败，type==object 等语义校验交后端 -32126
     错误路径显示在 submitError）；执行绑定 target 下拉（白名单 13 插件）+ method 输入；
     风险等级固定 C 级（后端强制透传工具一律 c，只读展示）。保存 = 改本地数组后整组
     register（upsert 语义），成功关弹窗（列表已随 composable 刷新）。 -->
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { emitViewAction } from '@/composables/useEventBus'
import { useWaterTools } from '@/composables/useWaterTools'
import { pushNotification } from '@/composables/useNotifications'
import type { ToolDescriptor } from '@/api/water'

const props = defineProps<{
  /** DialogManager 透传：{ tool }（列表行"编辑"emit open 时携带；新建态无 tool） */
  params?: { tool?: ToolDescriptor }
}>()

/** 编辑态条目（每次 open 重新 mount，params 即权威快照） */
const entry = computed(() => props.params?.tool)
const isEdit = computed(() => !!entry.value)

/** 自定义工具 target 白名单（后端 -32126 校验同款；透传执行 13 个插件） */
const TARGET_WHITELIST = [
  '#water-guard', '#water-agent', '#core-fs', '#core-terminal', '#core-search',
  '#core-git', '#core-workspace', '#core-mq', '#water-memory', '#water-skills',
  '#water-mcp', '#core-info', '#water-context',
]

// ── 表单本地状态 ──

const NAME_PREFIX = 'custom_'

const nameSuffix = ref(entry.value?.name.startsWith(NAME_PREFIX) ? entry.value.name.slice(NAME_PREFIX.length) : '')
const description = ref(entry.value?.description ?? '')
const schemaText = ref(
  entry.value?.parametersSchema ? JSON.stringify(entry.value.parametersSchema, null, 2) : '{\n  "type": "object",\n  "properties": {}\n}',
)
const execTarget = ref(entry.value?.execution?.target ?? '#core-fs')
const execMethod = ref(entry.value?.execution?.method ?? '')

const fieldErrors = reactive<{ name: string; description: string; schema: string; method: string }>({
  name: '', description: '', schema: '', method: '',
})
const submitError = ref('')
const submitting = ref(false)

const { customTools, saveCustom } = useWaterTools()

// 工具名后缀实时校验（^[a-z0-9_]+$；提交时 validate 再统一复核）
watch(nameSuffix, (v) => {
  fieldErrors.name = /^[a-z0-9_]+$/.test(v) ? '' : '后缀仅允许小写字母 / 数字 / 下划线（不可为空）'
})

function validate(): boolean {
  fieldErrors.name = ''
  fieldErrors.description = ''
  fieldErrors.schema = ''
  fieldErrors.method = ''
  if (!/^[a-z0-9_]+$/.test(nameSuffix.value)) {
    fieldErrors.name = '后缀仅允许小写字母 / 数字 / 下划线（不可为空）'
  }
  if (!description.value.trim()) {
    fieldErrors.description = '描述不能为空'
  }
  // 前端只拦 JSON 解析失败；type==object 等语义校验交后端（-32126 → submitError）
  try {
    JSON.parse(schemaText.value)
  } catch {
    fieldErrors.schema = '参数 schema 不是合法 JSON'
  }
  if (!execMethod.value.trim()) {
    fieldErrors.method = '执行绑定 method 不能为空（execution 为必填）'
  }
  return !fieldErrors.name && !fieldErrors.description && !fieldErrors.schema && !fieldErrors.method
}

// ── 提交：加入本地数组（同名替换）后整组 register（upsert 语义） ──

async function handleSave(): Promise<void> {
  submitError.value = ''
  if (!validate()) return
  let parametersSchema: Record<string, any>
  try {
    parametersSchema = JSON.parse(schemaText.value)
  } catch {
    return // 竞态兜底（validate 已拦）
  }
  const descriptor: ToolDescriptor = {
    name: `${NAME_PREFIX}${nameSuffix.value}`,
    description: description.value.trim(),
    parametersSchema,
    risk: { level: 'c', refineable: false }, // 后端强制：透传工具一律 c 级
    source: 'custom',
    version: entry.value?.version ?? '0.1.0',
    execution: { target: execTarget.value, method: execMethod.value.trim() },
  }
  submitting.value = true
  try {
    // 整组重发：同名替换（编辑/改名），异名追加（新增）
    const others = customTools.value.filter((t) => t.name !== descriptor.name)
    await saveCustom([...others, descriptor])
    pushNotification('success', isEdit.value ? '自定义工具已更新' : '自定义工具已注册', { source: 'water' })
    emitViewAction({ viewId: '#water-tools/tool-edit-dialog', action: 'close' })
  } catch (e) {
    // 后端 -32126（custom_ 前缀 / execution 必填 / target 白名单 / risk c / schema.type）等
    const message = e instanceof Error ? e.message : String(e)
    submitError.value = message
  } finally {
    submitting.value = false
  }
}

function handleClose(): void {
  emitViewAction({ viewId: '#water-tools/tool-edit-dialog', action: 'close' })
}
</script>

<style scoped>
.tool-edit-dialog { padding: 4px; }

.form-row { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
.form-row label { width: 64px; font-size: 12px; color: var(--text-primary); flex-shrink: 0; line-height: 26px; }
.field { flex: 1; min-width: 0; }

/* 工具名：custom_ 前缀固定 + 后缀输入 */
.name-input-group {
  display: flex;
  align-items: center;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
}
.name-input-group:focus-within { border-color: var(--accent-orange); }

.name-prefix {
  font-size: 12px;
  font-family: var(--font-mono, monospace);
  color: var(--text-secondary);
  padding: 5px 0 5px 10px;
  flex-shrink: 0;
  user-select: none;
}

.name-suffix-input { border: none; border-radius: 0 4px 4px 0; font-family: var(--font-mono, monospace); }
.name-suffix-input:focus { border: none; }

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

.desc-input { resize: vertical; min-height: 56px; line-height: 1.5; }

.schema-input {
  resize: vertical;
  min-height: 96px;
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  line-height: 1.5;
}

/* 执行绑定：target 下拉 → method 输入 */
.exec-row { display: flex; align-items: center; gap: 6px; }
.exec-arrow { color: var(--text-secondary); flex-shrink: 0; }
.exec-target-select { flex: 1; min-width: 0; font-family: var(--font-mono, monospace); }
.exec-method-input { flex: 1.2; min-width: 0; font-family: var(--font-mono, monospace); }

/* 风险等级只读徽标（c 红，配色与面板列表一致） */
.risk-readonly {
  display: inline-block;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  line-height: 18px;
  font-family: var(--font-mono, monospace);
}
.risk-readonly.risk-c { color: #f14c4c; background: rgba(241, 76, 76, 0.12); }

.field-hint { font-size: 11px; color: var(--text-secondary); margin-top: 3px; }
.field-hint.inline { display: inline-block; margin-top: 0; margin-left: 8px; }

.field-error { font-size: 11px; color: #f14c4c; margin-top: 3px; }

.submit-error {
  font-size: 11px;
  color: #f14c4c;
  background: rgba(241, 76, 76, 0.1);
  border: 1px solid rgba(241, 76, 76, 0.4);
  border-radius: 4px;
  padding: 5px 10px;
  margin-bottom: 10px;
  word-break: break-all;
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
