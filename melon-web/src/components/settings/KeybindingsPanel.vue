<template>
  <div class="keybindings-panel">
    <div class="keybindings-panel__header">
      <span class="keybindings-panel__title">命令快捷键</span>
      <span class="keybindings-panel__hint">点击"重绑"后按下新快捷键;Esc 取消;清空后保存即禁用</span>
    </div>

    <div v-if="conflicts.length > 0" class="keybindings-panel__conflicts">
      <div v-for="c of conflicts" :key="c.shortcut" class="keybindings-panel__conflict">
        ⚠ 冲突:{{ c.shortcut }} 同时绑定到 {{ c.commandIds.join(', ') }}
      </div>
    </div>

    <div class="keybindings-panel__list">
      <div v-for="cmd of commands" :key="cmd.id" class="kb-row">
        <div class="kb-row__label">
          <span class="kb-row__label-text">{{ cmd.label }}</span>
          <span v-if="cmd.description" class="kb-row__desc">{{ cmd.description }}</span>
        </div>

        <!-- 当前快捷键(只读) -->
        <div class="kb-row__current">
          <span v-if="currentShortcut(cmd.id)" class="kb-key">{{ currentShortcut(cmd.id) }}</span>
          <span v-else class="kb-key kb-key--empty">—</span>
          <span
            v-if="isOverridden(cmd.id) === 'disabled'"
            class="kb-row__badge kb-row__badge--disabled"
          >已禁用</span>
          <span
            v-else-if="isOverridden(cmd.id) === 'overridden'"
            class="kb-row__badge kb-row__badge--overridden"
          >已自定义</span>
        </div>

        <!-- 重绑输入框(捕获按键模式) -->
        <div class="kb-row__rebind">
          <div v-if="rebindingId === cmd.id" class="kb-rebind">
            <input
              ref="rebindInputRef"
              type="text"
              class="kb-rebind__input"
              :class="{ 'kb-rebind__input--conflict': !!rebindConflict(cmd.id) }"
              :value="rebindPreview"
              placeholder="按下快捷键..."
              readonly
              @keydown="onRebindKeydown(cmd.id, $event)"
              @blur="cancelRebind"
            />
            <span v-if="rebindConflict(cmd.id)" class="kb-rebind__conflict-tip">
              与「{{ rebindConflict(cmd.id) }}」冲突
            </span>
            <div class="kb-rebind__actions">
              <button
                type="button"
                class="kb-btn kb-btn--primary"
                :disabled="!rebindPreview"
                @mousedown.prevent="confirmRebind(cmd.id)"
              >保存</button>
              <button
                type="button"
                class="kb-btn"
                @mousedown.prevent="disableRebind(cmd.id)"
                title="清空并禁用该命令快捷键"
              >禁用</button>
              <button
                type="button"
                class="kb-btn"
                @mousedown.prevent="cancelRebind"
              >取消</button>
            </div>
          </div>

          <!-- 普通操作按钮 -->
          <div v-else class="kb-row__actions">
            <button type="button" class="kb-btn" @click="startRebind(cmd.id)">重绑</button>
            <button
              v-if="isOverridden(cmd.id) !== 'default'"
              type="button"
              class="kb-btn"
              @click="onReset(cmd.id)"
            >恢复默认</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * KeybindingsPanel —— 快捷键重绑面板(专用组件,非 schema 通用控件)
 *
 * 设计依据:未公开的设计文档 §6.3、未公开的设计文档 §3.6
 *
 * 职责:
 *  - 遍历 listCommands() 显示命令列表(label + 当前快捷键 + 重绑按钮 + 恢复默认)
 *  - 当前快捷键从 getMergedKeybindings() 读(已合并 commands.json 默认 + 用户覆盖)
 *  - 重绑输入框:点击"重绑"后显示输入框,捕获按键,拼接为 "Ctrl+Shift+Key" 格式
 *  - 冲突提示:重绑时检测同 shortcut 是否已绑其他命令(基于 findConflicts + 实时检查)
 *  - "恢复默认"按钮:单条恢复(调 setKeybinding(cmdId, defaultShortcut))
 *  - null 禁用:清空 = 设 null(调 setKeybinding(cmdId, null))
 *
 * 不做:
 *  - 不用 schema 通用控件(用专用 UI,每行命令 label + 当前快捷键 + 重绑输入框 + 恢复按钮)
 *  - 不处理全局快捷键冲突(仅提示,不强制阻止保存,用户可强制覆盖)
 *
 * Vue 3 Composition API + <script setup lang="ts">,scoped CSS + CSS Custom Properties。
 */
import { computed, nextTick, ref } from 'vue'
import { listCommands, type CommandDefinition } from '@/composables/useCommandRegistry'
import {
  findConflicts,
  getMergedKeybindings,
  resetKeybinding,
  setKeybinding,
} from '@/composables/useKeybindings'

/** 当前正在重绑的命令 id(null 表示未进入重绑模式) */
const rebindingId = ref<string | null>(null)

/** 重绑预览(拼接后的快捷键字符串,如 "Ctrl+Shift+P") */
const rebindPreview = ref<string>('')

/** 重绑输入框 ref(数组形式,Vue 3 模板 ref 用) */
const rebindInputRef = ref<HTMLInputElement | null>(null)

/** 命令列表(响应式 computed,因 listCommands 返回数组每次新引用) */
const commands = computed<CommandDefinition[]>(() => listCommands())

/** 当前已存在的冲突列表(基于 findConflicts,供顶部提示) */
const conflicts = computed(() => findConflicts())

/**
 * 读取命令的当前快捷键(已合并)。
 * 优先级:mergedKeybindings[cmdId] > commands.json 默认 shortcut。
 */
function currentShortcut(cmdId: string): string {
  const merged = getMergedKeybindings()
  return merged[cmdId] ?? ''
}

/**
 * 判断命令的快捷键状态:
 *  - 'default':未在 merged 中或与 commands.json 默认一致
 *  - 'overridden':用户已覆盖(merged 中有但与默认不同)
 *  - 'disabled':用户显式设为 null(merged 中无,但 commands.json 有默认)
 */
function isOverridden(cmdId: string): 'default' | 'overridden' | 'disabled' {
  const merged = getMergedKeybindings()
  const cmd = commands.value.find((c) => c.id === cmdId)
  const defaultShortcut = cmd?.shortcut ?? ''
  if (cmdId in merged) {
    return merged[cmdId] === defaultShortcut ? 'default' : 'overridden'
  }
  // 不在 merged 中:可能未设置(无默认)或被显式禁用(overrides 中 null)
  // getMergedKeybindings 已合并 commands.json 默认,若默认存在但 merged 中无 -> 被 null 禁用
  return defaultShortcut ? 'disabled' : 'default'
}

/** 进入重绑模式:聚焦输入框,清空预览 */
function startRebind(cmdId: string): void {
  rebindingId.value = cmdId
  rebindPreview.value = ''
  nextTick(() => {
    rebindInputRef.value?.focus()
  })
}

/** 取消重绑:退出重绑模式,清空预览 */
function cancelRebind(): void {
  rebindingId.value = null
  rebindPreview.value = ''
}

/**
 * 重绑输入框 keydown 处理:捕获按键,拼接为快捷键字符串。
 *
 * 规则:
 *  - 忽略单独的修饰键(Ctrl/Shift/Alt/Meta 单按),等待主键
 *  - Esc:取消重绑
 *  - Enter:确认保存(若已有预览)
 *  - 其他键:拼接为 "Ctrl+Shift+Alt+Meta+Key" 格式(仅按下激活的修饰键 + 主键)
 *  - 主键统一小写(与 parseShortcut/eventMatchesShortcut 对齐)
 */
function onRebindKeydown(cmdId: string, event: KeyboardEvent): void {
  // Esc:取消
  if (event.key === 'Escape') {
    event.preventDefault()
    cancelRebind()
    return
  }
  // Enter:确认
  if (event.key === 'Enter') {
    event.preventDefault()
    if (rebindPreview.value) {
      confirmRebind(cmdId)
    }
    return
  }
  // 单独修饰键:忽略,等待主键
  if (
    event.key === 'Control' ||
    event.key === 'Shift' ||
    event.key === 'Alt' ||
    event.key === 'Meta'
  ) {
    event.preventDefault()
    return
  }
  event.preventDefault()
  // 拼接:激活的修饰键 + 主键(小写)
  const parts: string[] = []
  if (event.ctrlKey) parts.push('Ctrl')
  if (event.shiftKey) parts.push('Shift')
  if (event.altKey) parts.push('Alt')
  if (event.metaKey) parts.push('Meta')
  // 主键:空格用 'Space',其他用 event.key 小写
  let key = event.key
  if (key === ' ') key = 'Space'
  parts.push(key.toLowerCase())
  rebindPreview.value = parts.join('+')
}

/**
 * 检查重绑预览是否与现有命令冲突(返回冲突命令 label,无冲突返回空串)。
 * 排除自身(自身已有快捷键不算冲突)。
 */
function rebindConflict(cmdId: string): string {
  if (!rebindPreview.value) return ''
  const merged = getMergedKeybindings()
  for (const [otherCmdId, shortcut] of Object.entries(merged)) {
    if (otherCmdId === cmdId) continue
    if (shortcut === rebindPreview.value) {
      const cmd = commands.value.find((c) => c.id === otherCmdId)
      return cmd?.label ?? otherCmdId
    }
  }
  return ''
}

/** 确认重绑:调 setKeybinding 写入,退出重绑模式 */
async function confirmRebind(cmdId: string): Promise<void> {
  if (!rebindPreview.value) return
  try {
    await setKeybinding(cmdId, rebindPreview.value)
  } catch (e) {
    console.warn('[KeybindingsPanel] setKeybinding failed:', e)
  }
  cancelRebind()
}

/** 禁用该命令快捷键:设为 null */
async function disableRebind(cmdId: string): Promise<void> {
  try {
    await setKeybinding(cmdId, null)
  } catch (e) {
    console.warn('[KeybindingsPanel] disable (set null) failed:', e)
  }
  cancelRebind()
}

/** 恢复单条默认:删除用户覆盖(resetKeybinding 内部调 setDomain) */
async function onReset(cmdId: string): Promise<void> {
  try {
    await resetKeybinding(cmdId)
  } catch (e) {
    console.warn('[KeybindingsPanel] resetKeybinding failed:', e)
  }
}
</script>

<style scoped>
.keybindings-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 4px 0;
}

.keybindings-panel__header {
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--border-color);
}

.keybindings-panel__title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-bright);
}

.keybindings-panel__hint {
  font-size: 11px;
  color: var(--text-secondary);
}

/* 顶部冲突提示列表 */
.keybindings-panel__conflicts {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px 8px;
  background: rgba(188, 63, 60, 0.15);
  border: 1px solid var(--accent-red);
  border-radius: 4px;
}

.keybindings-panel__conflict {
  font-size: 11px;
  color: var(--accent-red);
}

.keybindings-panel__list {
  display: flex;
  flex-direction: column;
}

/* 单行:label | 当前快捷键 | 重绑/操作 */
.kb-row {
  display: grid;
  grid-template-columns: 1fr 140px 220px;
  align-items: center;
  gap: 12px;
  padding: 6px 4px;
  border-bottom: 1px solid var(--border-color);
  font-size: 12px;
}

.kb-row:last-child {
  border-bottom: none;
}

.kb-row__label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.kb-row__label-text {
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kb-row__desc {
  font-size: 11px;
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kb-row__current {
  display: flex;
  align-items: center;
  gap: 6px;
}

/* 快捷键键帽样式 */
.kb-key {
  display: inline-block;
  background: var(--bg-hover);
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 11px;
  color: var(--text-secondary);
  font-family: 'JetBrains Mono', monospace;
  white-space: nowrap;
}

.kb-key--empty {
  color: var(--text-secondary);
  opacity: 0.5;
}

.kb-row__badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 3px;
  border: 1px solid var(--border-color);
  white-space: nowrap;
}

.kb-row__badge--overridden {
  color: var(--accent-orange);
  border-color: var(--accent-orange);
}

.kb-row__badge--disabled {
  color: var(--text-secondary);
  background: var(--bg-dark);
}

.kb-row__actions {
  display: flex;
  gap: 6px;
}

/* 重绑输入框容器 */
.kb-rebind {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 4px 0;
}

.kb-rebind__input {
  width: 100%;
  box-sizing: border-box;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-bright);
  padding: 4px 8px;
  font-size: 12px;
  outline: none;
  font-family: 'JetBrains Mono', monospace;
}

.kb-rebind__input:focus {
  border-color: var(--accent-orange);
}

.kb-rebind__input--conflict {
  border-color: var(--accent-red);
}

.kb-rebind__conflict-tip {
  font-size: 10px;
  color: var(--accent-red);
}

.kb-rebind__actions {
  display: flex;
  gap: 4px;
}

/* 通用按钮 */
.kb-btn {
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  padding: 3px 10px;
  font-size: 11px;
  cursor: pointer;
  font-family: inherit;
}

.kb-btn:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}

.kb-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.kb-btn--primary {
  background: var(--accent-orange);
  color: var(--text-white);
  border-color: var(--accent-orange);
}

.kb-btn--primary:hover {
  background: var(--accent-orange-hover);
  color: var(--text-white);
}
</style>
