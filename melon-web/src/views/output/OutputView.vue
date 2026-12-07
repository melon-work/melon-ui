<template>
  <div class="output-view">
    <!-- 输出头部（单一任务输出流） -->
    <div class="output-header">
      <span class="output-title">任务输出</span>
      <span class="output-count">{{ lines.length }} 行</span>
    </div>

    <!-- 输出内容（行内 trace 链接：段级渲染，命中段可点击跳转） -->
    <div ref="scrollContainer" class="output-content" @scroll="onScroll">
      <div
        v-for="line in lines"
        :key="line.id"
        class="output-line"
        :class="lineClass(line)"
      >
        <span v-if="showTimestamp" class="line-time">{{ formatTime(line.timestamp) }}</span>
        <span class="line-text">
          <TraceLinkText
            :text="line.text"
            :cache-key="`output-line-${line.id}`"
            :candidate-roots="candidateRoots"
          />
        </span>
      </div>
    </div>

    <!-- 空状态 -->
    <div v-if="lines.length === 0" class="output-empty">暂无输出</div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted, nextTick } from 'vue'
import { onTaskOutput, onTaskStatusChanged, type TaskRunInfo } from '@/api/task'
import { base64ToBytes } from '@/api/terminal'
import { onPanelAction } from '@/composables/useEventBus'
import { pushNotification } from '@/composables/useNotifications'
import { onOutputReplay } from '@/composables/useOutputReplay'
import { workspaceApi } from '@/api/workspace'
import {
  cleanOutputLine,
  createOutputLineSplitter,
  decodeOutputLine,
} from '@/utils/outputText'
import TraceLinkText, { clearTraceLinkCache } from '@/components/test/TraceLinkText.vue'

interface OutputLine {
  /** 行唯一 id（v-for key 与 trace 段缓存键，避免行增长/重渲染错位） */
  id: number
  text: string
  stream: 'stdout' | 'stderr' | 'info'
  timestamp: number
  taskId?: string
}

const lines = reactive<OutputLine[]>([])
const showTimestamp = ref(true)
const scrollContainer = ref<HTMLElement | null>(null)
const autoScroll = ref(true)

let lineIdCounter = 0

// ── trace-jump（未公开的设计文档 §4）──
// 工作区根路径：相对路径 trace 的解析根（stat 预校验命中才渲染链接）。
// 异步获取，后到时 TraceLinkText 会失效缓存重新解析。
const rootPath = ref('')
const candidateRoots = computed(() => (rootPath.value ? [rootPath.value] : []))

let unsubOutput: (() => void) | null = null
let unsubStatus: (() => void) | null = null
let unsubPanel: (() => void) | null = null
let unsubReplay: (() => void) | null = null

// 字节级行缓冲：跨 chunk 行合并 + 行级容错解码（UTF-8 → GBK 回退），
// 渲染前剥离 ANSI 转义/控制字符（否则显示为方框与残屑文字），见 utils/outputText.ts
const outputSplitter = createOutputLineSplitter()

function lineClass(line: OutputLine): Record<string, boolean> {
  return {
    'line-stdout': line.stream === 'stdout',
    'line-stderr': line.stream === 'stderr',
    'line-info': line.stream === 'info',
  }
}

function formatTime(ts: number): string {
  const d = new Date(ts)
  const hh = d.getHours().toString().padStart(2, '0')
  const mm = d.getMinutes().toString().padStart(2, '0')
  const ss = d.getSeconds().toString().padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function onScroll() {
  if (!scrollContainer.value) return
  const el = scrollContainer.value
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 20
  autoScroll.value = atBottom
}

function scrollToBottom() {
  if (!autoScroll.value) return
  nextTick(() => {
    if (scrollContainer.value) {
      scrollContainer.value.scrollTop = scrollContainer.value.scrollHeight
    }
  })
}

/** 追加一行输出（净化后为空的行——纯 ANSI 残屑/空白——按旧行为丢弃） */
function pushLine(text: string, stream: OutputLine['stream'], taskId?: string) {
  if (text === '') return
  lines.push({
    id: ++lineIdCounter,
    text,
    stream,
    timestamp: Date.now(),
    taskId,
  })
}

/** 清空输出（由 header action "clear" 触发；同步清空 trace 段缓存） */
function clearOutput() {
  lines.splice(0, lines.length)
  clearTraceLinkCache()
}

/** 复制全部输出（由 header action "copy" 触发；纯行文本，不含时间戳列） */
async function copyAllOutput() {
  if (lines.length === 0) return
  const text = lines.map((line) => line.text).join('\n')
  try {
    await navigator.clipboard.writeText(text)
    pushNotification('success', `已复制 ${lines.length} 行输出`)
  } catch (err) {
    pushNotification('error', `复制输出失败：${(err as Error).message}`)
  }
}

onMounted(() => {
  // trace-jump：取工作区根路径（相对路径 trace 解析根）；失败（未打开工作区）则保持纯文本
  workspaceApi
    .getInfo()
    .then((info) => {
      if (info?.rootPath) rootPath.value = info.rootPath
    })
    .catch(() => {})

  // 订阅任务输出
  unsubOutput = onTaskOutput(({ data, stream, taskId }) => {
    // 字节级 Base64 解码 → 行缓冲切分 → 行级容错解码 + 净化（ANSI/控制字符/\r 重绘）
    const lineBytes = outputSplitter.append(base64ToBytes(data))
    for (const bytes of lineBytes) {
      pushLine(cleanOutputLine(decodeOutputLine(bytes)), stream, taskId)
    }
    if (lineBytes.length > 0) scrollToBottom()
  })

  // 订阅任务状态变更
  unsubStatus = onTaskStatusChanged((info: TaskRunInfo) => {
    if (info.status === 'completed' || info.status === 'failed') {
      // 先冲出行缓冲残余（子进程最后一行常无尾随换行），再落终态标记行
      for (const bytes of outputSplitter.flush()) {
        pushLine(cleanOutputLine(decodeOutputLine(bytes)), 'stdout', info.taskId)
      }
    }
    if (info.status === 'completed') {
      lines.push({
        id: ++lineIdCounter,
        text: `✓ 任务 "${info.taskLabel}" 完成 (退出码: ${info.exitCode ?? 'N/A'})`,
        stream: 'info',
        timestamp: Date.now(),
        taskId: info.taskId,
      })
      scrollToBottom()
    } else if (info.status === 'failed') {
      lines.push({
        id: ++lineIdCounter,
        text: `✗ 任务 "${info.taskLabel}" 失败 (退出码: ${info.exitCode ?? 'N/A'})`,
        stream: 'stderr',
        timestamp: Date.now(),
        taskId: info.taskId,
      })
      scrollToBottom()
    }
  })

  // 面板 header action 接线：viewId=output, actionId=clear/copy
  // 注意 PanelActionPayload.panel 用驼峰（bottomLeft/bottomRight），靠 viewId 二级路由区分同名 action
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId !== 'output') return
    if (actionId === 'clear') {
      clearOutput()
    } else if (actionId === 'copy') {
      copyAllOutput()
    }
  })

  // 历史回放（任务面板点击运行历史条目）：消费 useOutputReplay 的积压/实时请求
  unsubReplay = onOutputReplay((replayLines) => {
    let pushed = 0
    for (const line of replayLines) {
      // 回放文本在后端已 from_utf8_lossy（字节信息已丢），此处只做 ANSI/控制字符净化
      pushLine(cleanOutputLine(line.text), line.stream, line.taskId)
      pushed++
    }
    if (pushed > 0) scrollToBottom()
  })
})

onUnmounted(() => {
  unsubOutput?.()
  unsubStatus?.()
  unsubPanel?.()
  unsubReplay?.()
})
</script>

<style scoped>
.output-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 13px;
  background: var(--bg-darkest, #1e1f22);
}

.output-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px;
  height: 24px;
  background: var(--bg-dark, #2b2d30);
  border-bottom: 1px solid var(--border-color, #3c3c3c);
  flex-shrink: 0;
}

.output-title {
  font-size: 11px;
  color: var(--text-secondary, #9a9a9a);
}

.output-count {
  font-size: 11px;
  color: var(--text-secondary, #9a9a9a);
}

.output-content {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
  /* 覆盖 App.vue .app 全局 user-select:none——输出内容是阅读型文本，
     需支持选择/复制（头部/计数保持不可选），先例见 AiAssistantView/WaterChatView */
  user-select: text;
  -webkit-user-select: text;
}

/* 深色滚动条，与 Left/Right/Bottom 面板保持一致 */
.output-content::-webkit-scrollbar { width: 8px; height: 8px; }
.output-content::-webkit-scrollbar-track { background: transparent; }
.output-content::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.output-content::-webkit-scrollbar-thumb:hover { background: #5a5d5f; }

.output-line {
  display: flex;
  padding: 0 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
}

.line-stdout {
  color: var(--text-primary, #d4d4d4);
}

.line-stderr {
  color: var(--accent-red, #f44747);
}

.line-info {
  color: var(--accent-blue, #569cd6);
}

.line-time {
  color: var(--text-secondary, #9a9a9a);
  margin-right: 8px;
  font-size: 11px;
  flex-shrink: 0;
}

.line-text {
  flex: 1;
}

.output-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-secondary, #9a9a9a);
}
</style>
