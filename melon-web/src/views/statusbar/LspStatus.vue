<template>
  <span class="status-item" :title="tooltip">
    <span class="status-indicator" :class="indicatorClass"></span>
    {{ label }}
    <!-- 索引进度：仅在 indexing 状态且有进度信息时展示 -->
    <span v-if="progressText" class="progress-text">{{ progressText }}</span>
  </span>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { on, emit } from '@/composables/useEventBus'
import { lspClient } from '@/composables/useLspClient'
import { normalizeServerLanguage } from '@/api/lsp'
import { inferLanguageFromPath } from '@/utils/language'
import type { LspStatus } from '@/api/lsp'

// 活跃文件信息（跟随焦点 group）
const activeFilePath = ref<string | null>(null)
const activeFileLanguage = ref<string>('')

// 状态显示（从 lspClient.getLangStates() 获取）
const label = ref('未启动')
const tooltip = ref('语言服务器未启动')
const status = ref<LspStatus>('idle')
const serverName = ref<string>('')

// 索引进度（仅 indexing 状态下展示）
const progressPercentage = ref<number | undefined>(undefined)
const progressMessage = ref<string | undefined>(undefined)

const indicatorClass = computed(() => `ind-${status.value}`)

// 从 getLangStates() 获取多语言状态
const langStates = computed(() => lspClient.getLangStates())

// 当前焦点 group 活跃文件对应的 server 语言
const activeServerLang = computed(() => {
  if (!activeFileLanguage.value) return null
  return normalizeServerLanguage(activeFileLanguage.value)
})

/** 进度展示文本：优先用 percentage，无则降级用 message */
const progressText = computed(() => {
  // 仅 indexing 状态展示
  if (status.value !== 'indexing') return ''
  if (typeof progressPercentage.value === 'number') {
    return `${progressPercentage.value}%`
  }
  if (progressMessage.value) {
    return progressMessage.value
  }
  return ''
})

onMounted(() => {
  // 监听焦点 group 的活跃文件变更（task-G 新增 groupId 字段）
  on('active-file-changed', ({ filePath }: any) => {
    activeFilePath.value = filePath
    // 推断语言，用于显示对应 server 状态
    activeFileLanguage.value = filePath ? inferLanguageFromPath(filePath) : ''
    updateStatusDisplay()
  })

  // 监听来自 useLspClient 的 LSP 状态更新（阶段5 新增 languageId、serverName 字段）
  // payload: { label?, active?, status?, message?, languageId?, serverName? }
  on('lsp-status-update', (payload: any) => {
    // 如果事件携带 languageId，更新该语言的状态显示
    if (payload.languageId) {
      const st = langStates.value[payload.languageId]
      if (st) {
        // 如果是当前焦点文件对应的语言，则更新显示
        if (payload.languageId === activeServerLang.value) {
          status.value = st.status
          serverName.value = payload.serverName || serverLabelFromLang(payload.languageId)
          updateStatusDisplay()
        }
      }
    } else if (payload.status) {
      // 兼容旧格式：无 languageId 时全局更新（rust-analyzer 旧行为）
      status.value = payload.status
      const serverLabelName = payload.label || 'rust-analyzer' // 兼容旧格式的默认
      label.value = payload.label || statusLabel(payload.status, serverLabelName)
      tooltip.value = payload.message || statusTooltip(payload.status, serverLabelName)
    }
  })

  // 监听索引进度更新
  // payload: { percentage?, message? }（清空时两者均为 undefined）
  on('lsp-progress-update', (payload: { percentage?: number; message?: string }) => {
    progressPercentage.value = payload.percentage
    progressMessage.value = payload.message
  })

  // 主动请求当前状态
  emit('lsp-status-request')
})

/** 根据 activeServerLang 的当前状态更新显示 */
function updateStatusDisplay() {
  const serverLang = activeServerLang.value
  if (!serverLang || !activeFilePath.value) {
    // 非 LSP 语言或无活跃文件
    label.value = '未启动'
    tooltip.value = '语言服务器未启动'
    status.value = 'idle'
    serverName.value = ''
    return
  }

  const st = langStates.value[serverLang]
  if (!st) {
    label.value = '未启动'
    tooltip.value = '语言服务器未启动'
    status.value = 'idle'
    return
  }

  status.value = st.status
  const serverLabelName = serverName.value || serverLabelFromLang(serverLang)
  label.value = statusLabel(st.status, serverLabelName)
  tooltip.value = statusTooltip(st.status, serverLabelName)
}

/** server 名称映射（与后端 SERVER_SPECS.serverName 对齐） */
function serverLabelFromLang(lang: string): string {
  const map: Record<string, string> = {
    rust: 'rust-analyzer',
    typescript: 'typescript-language-server',
    html: 'vscode-html-languageserver',
    css: 'vscode-css-languageserver',
    json: 'vscode-json-languageserver',
    vue: 'vue-language-server',
    python: 'pyright-langserver',
  }
  return map[lang] || lang
}

function statusLabel(s: LspStatus, serverName: string): string {
  switch (s) {
    case 'indexing':
      return `${serverName}: 索引中...`
    case 'ready':
      return `${serverName}: 就绪`
    case 'crashed':
      return `${serverName}: 已崩溃`
    case 'not_installed':
      return `${serverName}: 未安装`
    default:
      return `${serverName}: 未启动`
  }
}

function statusTooltip(s: LspStatus, serverName: string): string {
  switch (s) {
    case 'indexing':
      return `${serverName} 正在索引工作区`
    case 'ready':
      return '语言服务器运行中'
    case 'crashed':
      return `${serverName} 进程已崩溃，重新打开工作区可恢复`
    case 'not_installed':
      return `未找到 ${serverName}，请安装或设置对应环境变量`
    default:
      return '语言服务器未启动'
  }
}

// onMounted 内注册的 on 监听随组件卸载需清理；useEventBus.on 返回取消订阅函数
// 此处为保持与原实现一致的简洁，监听存活于整个会话（statusbar 单例），不显式清理
onUnmounted(() => {
  // statusbar 组件为单例，通常不卸载；保留空实现以备扩展
})
</script>

<style scoped>
.status-item {
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: default;
  padding: 2px 6px;
  border-radius: 3px;
}
.status-item:hover {
  background: var(--bg-light);
  color: var(--text-bright);
}
.status-indicator {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-secondary);
}
.status-indicator.ind-ready {
  background: var(--accent-green);
}
.status-indicator.ind-indexing {
  background: var(--accent-yellow, #d7ba7d);
}
.status-indicator.ind-crashed {
  background: var(--accent-red, #f44747);
}
.status-indicator.ind-not_installed {
  background: var(--accent-orange, #c97a2e);
}
.status-indicator.ind-idle {
  background: var(--text-secondary);
}
.progress-text {
  margin-left: 2px;
  font-size: 10px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}
</style>
