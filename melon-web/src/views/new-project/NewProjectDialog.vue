<template>
  <div class="new-project-dialog">
    <!-- 模式切换：模板 | AI 生成（未公开的设计文档 §5.3：原「空项目」并入模板模式首卡「空白项目」） -->
    <div class="mode-switch">
      <button
        type="button"
        class="mode-btn"
        :class="{ active: mode === 'template' }"
        @click="mode = 'template'"
      >模板</button>
      <button
        type="button"
        class="mode-btn"
        :class="{ active: mode === 'ai' }"
        :disabled="!aiAvailable"
        :title="aiAvailable ? '' : aiUnavailableHint"
        @click="mode = 'ai'"
      >AI 生成</button>
    </div>
    <p v-if="!aiAvailable" class="ai-unavailable-hint">{{ aiUnavailableHint }}</p>

    <!-- 模板卡片单选列表（§5.3）：首卡固定「空白项目」（不传 templateId）；
         其余来自 workspace/listTemplates。AI 模式不选模板（模板区不出现） -->
    <template v-if="mode === 'template'">
      <div class="tpl-list" role="radiogroup" aria-label="项目模板">
        <button
          type="button"
          class="tpl-card"
          :class="{ selected: selectedTemplateId === '' }"
          role="radio"
          :aria-checked="selectedTemplateId === ''"
          @click="selectTemplate('')"
        >
          <span class="tpl-name">空白项目</span>
          <span class="tpl-desc">不使用模板，创建空目录</span>
        </button>
        <button
          v-for="tpl in templates"
          :key="tpl.id"
          type="button"
          class="tpl-card"
          :class="{ selected: selectedTemplateId === tpl.id }"
          role="radio"
          :aria-checked="selectedTemplateId === tpl.id"
          @click="selectTemplate(tpl.id)"
        >
          <span class="tpl-name">{{ tpl.name }}</span>
          <span class="tpl-desc">{{ tpl.description }}</span>
        </button>
      </div>
      <!-- listTemplates 失败降级（§5.3）：仅空白卡可用 + 提示行，不阻塞创建（远端旧后端兼容） -->
      <p v-if="templatesLoadFailed" class="tpl-load-hint">模板列表加载失败（仅空白项目可用）</p>
    </template>

    <div class="form-row">
      <label>项目名称</label>
      <input
        ref="nameInput"
        v-model="name"
        type="text"
        placeholder="my-project"
        class="form-input"
        @keydown.enter.prevent="handleCreate"
      />
      <span v-if="nameHint" class="field-hint">{{ nameHint }}</span>
    </div>
    <div class="form-row">
      <label>位置</label>
      <div class="location-cell">
        <input
          v-model="location"
          type="text"
          placeholder="/home/user/projects"
          class="form-input"
        />
        <button type="button" class="browse-btn" @click="browseLocation">浏览…</button>
      </div>
    </div>
    <div class="preview-row">
      <span>将创建：{{ previewPath || '—' }}</span>
    </div>
    <label class="checkbox-row">
      <input v-model="gitInit" type="checkbox" />
      <span>初始化 Git 仓库</span>
    </label>

    <!-- AI 生成模式附加字段 -->
    <template v-if="mode === 'ai'">
      <div class="form-row form-row-column">
        <label>需求描述</label>
        <textarea
          v-model="description"
          class="form-textarea"
          rows="4"
          placeholder="例如：用 Rust 写一个命令行 TODO 工具，支持增删查，数据存 JSON 文件"
        ></textarea>
        <span v-if="descriptionHint" class="field-hint">{{ descriptionHint }}</span>
      </div>
      <label class="checkbox-row">
        <input v-model="planFirst" type="checkbox" :disabled="!planAvailable" />
        <span>先出方案再动手（计划模式{{ planAvailable ? '，只读' : '——不可用' }}）</span>
      </label>
      <label class="checkbox-row">
        <input v-model="autoApprove" type="checkbox" />
        <span>自动批准项目内的文件写入（危险操作仍需确认）</span>
      </label>
    </template>

    <p v-if="error" class="error-hint">{{ error }}</p>

    <div class="dialog-footer-bar">
      <button class="dialog-btn primary" :disabled="!canCreate" @click="handleCreate">
        {{ creating ? '创建中…' : '创建' }}
      </button>
      <button class="dialog-btn" :disabled="creating" @click="handleClose">取消</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue'
import { fsApi } from '@/api/fs'
import { waterApi } from '@/api/water'
import { workspaceApi, type ProjectTemplateInfo } from '@/api/workspace'
import { emitViewAction, on as onEvent } from '@/composables/useEventBus'
import { createProject, joinProjectPath, LAST_LOCATION_KEY } from '@/composables/useProjectCreate'
import { pushNotification } from '@/composables/useNotifications'

const mode = ref<'template' | 'ai'>('template')
const name = ref('')
const location = ref('')
const gitInit = ref(true)
const description = ref('')
const planFirst = ref(true)
const autoApprove = ref(true)
const creating = ref(false)
const error = ref('')
const nameInput = ref<HTMLInputElement>()

// ── 模板模式（未公开的设计文档 §5.3）：selectedTemplateId='' 表示空白卡（不传 templateId）──
const selectedTemplateId = ref('')
const templates = ref<ProjectTemplateInfo[]>([])
const templatesLoadFailed = ref(false)

// AI 可用性（设计 §4.2）：agent/list 探测——失败禁 AI 模式；无 plan 定义禁"先出方案"
const aiAvailable = ref(true)
const aiUnavailableHint = ref('')
const planAvailable = ref(true)

// ── 浏览回填：复用 OpenFolderDialog select 模式（resultEvent 定向回传，见设计 §3.5）──
let unsubDirSelected: (() => void) | null = null
unsubDirSelected = onEvent('new-project:dir-selected', (path: string) => {
  if (typeof path === 'string' && path) location.value = path
})
onUnmounted(() => {
  unsubDirSelected?.()
})

onMounted(async () => {
  // 位置默认值：上次使用位置 → Home → 留空
  const last = localStorage.getItem(LAST_LOCATION_KEY)
  if (last) {
    location.value = last
  } else {
    try {
      const home = await fsApi.getHomeDir()
      // 异步返回前用户可能已手输或经「浏览…」选定位置——不覆盖用户输入
      if (!location.value) location.value = home
    } catch { /* 获取失败留空，用户可手输或浏览 */ }
  }
  nextTick(() => nameInput.value?.focus())

  // AI 可用性探测（best-effort，不阻塞表单交互）
  try {
    const r = await waterApi.agentList()
    const ids = (r.agents ?? []).map((a) => a.id)
    if (!ids.includes('water-agent:plan')) {
      // plan agent 缺席：禁用并取消勾选"先出方案"（回落 code 直接搭建）
      planAvailable.value = false
      planFirst.value = false
    }
  } catch {
    aiAvailable.value = false
    aiUnavailableHint.value = 'AI 助手不可用（water 插件未启用）'
    if (mode.value === 'ai') mode.value = 'template'
  }

  // 模板列表拉取（best-effort，§5.3）：失败降级为仅空白卡 + 提示行，不阻塞创建
  try {
    const r = await workspaceApi.listTemplates()
    templates.value = r.templates ?? []
  } catch {
    templatesLoadFailed.value = true
  }
})

// ── 选卡（§5.3）：gitInit 随所选模板默认（空白=true，模板=其 gitInit ?? true）。
//    切换即重置——设计口径"随所选模板默认，用户可改"，用户改后切卡仍跟随新卡默认 ──
function selectTemplate(id: string) {
  selectedTemplateId.value = id
  const tpl = templates.value.find((t) => t.id === id)
  gitInit.value = id === '' ? true : (tpl?.gitInit ?? true)
}

// ── 校验（就地提示；不满足时创建按钮禁用）──

const nameHint = computed(() => {
  const n = name.value.trim()
  if (!n) return ''
  if (n.includes('/') || n.includes('\\')) return '项目名称不能包含 / 或 \\'
  return ''
})

const descriptionHint = computed(() =>
  mode.value === 'ai' && description.value.trim() === '' ? '请描述要生成的项目需求' : '',
)

const canCreate = computed(() => {
  if (creating.value) return false
  const n = name.value.trim()
  if (!n || n.includes('/') || n.includes('\\')) return false
  if (!location.value.trim()) return false
  if (mode.value === 'ai' && !description.value.trim()) return false
  return true
})

const previewPath = computed(() => {
  const parent = location.value.trim()
  const n = name.value.trim()
  if (!parent || !n) return ''
  return joinProjectPath(parent, n)
})

// ── 浏览：打开文件夹选择器（select 模式 + 定向 resultEvent 回填位置）──
function browseLocation() {
  emitViewAction({
    viewId: 'open-folder-dialog',
    action: 'open',
    params: { mode: 'select', resultEvent: 'new-project:dir-selected' },
  })
}

// ── 创建（编排见 useProjectCreate）──
async function handleCreate() {
  if (!canCreate.value) return
  creating.value = true
  error.value = ''
  try {
    const result = await createProject({
      parentDir: location.value.trim(),
      name: name.value.trim(),
      gitInit: gitInit.value,
      // 空白卡/AI 模式不传（undefined 字段序列化时被丢弃，等效不传字段）
      templateId: mode.value === 'template' && selectedTemplateId.value !== ''
        ? selectedTemplateId.value
        : undefined,
      ai: mode.value === 'ai'
        ? {
            description: description.value.trim(),
            planFirst: planFirst.value && planAvailable.value,
            autoApprove: autoApprove.value,
          }
        : undefined,
    })
    if (result.status === 'cancelled') return // 用户取消了确认：留在对话框
    // AI 会话启动失败不回滚项目：toast 提示后照常关闭
    if (result.aiError) {
      pushNotification('warning', `项目已创建，但 AI 会话启动失败：${result.aiError}`)
    }
    emitViewAction({ viewId: 'new-project', action: 'close' })
  } catch (e: any) {
    // 后端错误（名称非法/父目录不存在等）：对话框内展示，保持打开
    error.value = e?.message || String(e)
  } finally {
    creating.value = false
  }
}

function handleClose() {
  emitViewAction({ viewId: 'new-project', action: 'close' })
}
</script>

<style scoped>
.new-project-dialog { padding: 4px; }
.form-row { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
.form-row label { width: 70px; font-size: 12px; color: var(--text-primary); flex-shrink: 0; }
.form-row-column { flex-direction: column; align-items: stretch; gap: 6px; }
.form-input, .form-textarea {
  flex: 1;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  padding: 5px 10px;
  font-size: 12px;
  outline: none;
  font-family: inherit;
}
.form-textarea { resize: vertical; min-height: 64px; }
.form-input:focus, .form-textarea:focus { border-color: var(--accent-orange); }

.location-cell { flex: 1; display: flex; align-items: center; gap: 6px; min-width: 0; }

.browse-btn {
  padding: 4px 10px;
  font-size: 12px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  background: var(--bg-dark);
  color: var(--text-primary);
  cursor: pointer;
  flex-shrink: 0;
}
.browse-btn:hover { background: var(--bg-hover); color: var(--text-bright); }

.mode-switch {
  display: flex;
  gap: 6px;
  margin-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
  padding-bottom: 8px;
}
.mode-btn {
  padding: 4px 14px;
  font-size: 12px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  background: var(--bg-dark);
  color: var(--text-primary);
  cursor: pointer;
}
.mode-btn.active {
  background: var(--accent-orange);
  border-color: var(--accent-orange);
  color: white;
}
.mode-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.ai-unavailable-hint { margin: 0 0 10px; font-size: 11px; color: var(--accent-red); }

/* 模板卡片单选列表（未公开的设计文档 §5.3）：纵向列表、radio 语义（role=radio 的 button） */
.tpl-list { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; }
.tpl-card {
  display: flex;
  flex-direction: column;
  gap: 2px;
  text-align: left;
  padding: 8px 12px;
  font-size: 12px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: var(--bg-dark);
  color: var(--text-primary);
  cursor: pointer;
  outline: none;
}
.tpl-card:hover { background: var(--bg-hover); color: var(--text-bright); }
.tpl-card.selected { border-color: var(--accent-orange); }
.tpl-card.selected .tpl-name { color: var(--accent-orange); }
.tpl-name { font-size: 12px; font-weight: 600; }
.tpl-desc { font-size: 11px; color: var(--text-secondary); }
.tpl-load-hint { margin: 0 0 10px; font-size: 11px; color: var(--text-secondary); }

.preview-row {
  font-size: 11px;
  color: var(--text-secondary);
  margin-bottom: 12px;
  word-break: break-all;
}

.checkbox-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-primary);
  margin-bottom: 10px;
  cursor: pointer;
}

.field-hint { font-size: 11px; color: var(--accent-red); flex-shrink: 0; }
.form-row-column .field-hint { flex-shrink: 1; }

.error-hint {
  margin: 0 0 10px;
  font-size: 12px;
  color: var(--accent-red);
  word-break: break-all;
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

.dialog-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.dialog-btn.primary {
  background: var(--accent-orange);
  border-color: var(--accent-orange);
  color: white;
}

.dialog-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
