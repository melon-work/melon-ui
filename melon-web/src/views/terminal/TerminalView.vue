<template>
  <div ref="rootEl" class="terminal-view">
    <!-- 终端标签栏 -->
    <div v-if="tabs.length > 0" class="terminal-tabs">
      <div
        v-for="tab in tabs"
        :key="tab.sessionId"
        class="terminal-tab"
        :class="{ active: activeSessionId === tab.sessionId }"
        @click="activateTab(tab.sessionId)"
      >
        <span class="tab-icon">⌨</span>
        <span class="tab-title">{{ tab.title }}</span>
        <span class="tab-close" @click.stop="closeTab(tab.sessionId)">×</span>
      </div>
      <div class="tab-new" title="新建终端" @click="createTerminal">+</div>
      <!-- 标题栏右侧 ✕：唯一显式关闭入口——销毁全部终端会话并收起面板；
           切换/收起面板不销毁会话（KeepAlive 保活） -->
      <div class="tabs-close" title="关闭终端面板（关闭所有终端会话）" @click="closeAllTerminals">✕</div>
    </div>

    <!-- xterm 实例容器（v-show 切换，不销毁） -->
    <div class="terminal-instances">
      <div
        v-for="tab in tabs"
        :key="tab.sessionId"
        :ref="(el) => setContainerRef(tab.sessionId, el as HTMLElement)"
        v-show="activeSessionId === tab.sessionId"
        class="terminal-instance"
      />
      <div v-if="tabs.length === 0" class="terminal-empty">
        <p>没有打开的终端</p>
        <button class="btn-new-terminal" @click="createTerminal">新建终端</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted, onUnmounted, onActivated, onDeactivated, inject, nextTick } from 'vue'
import { Terminal } from '@xterm/xterm'
import type { ILink, ILinkProvider } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'

import {
  terminalApi,
  onTerminalData,
  onTerminalExit,
  bytesToBase64,
} from '@/api/terminal'
import { workspaceApi } from '@/api/workspace'
import { on, emitViewAction } from '@/composables/useEventBus'
import { findTraceMatches, resolveTraceTarget, jumpToTrace } from '@/utils/trace-parser'

// 最大终端实例数（未公开的设计文档 §9 风险表）
const MAX_TERMINALS = 10
const textEncoder = new TextEncoder()

interface TerminalTab {
  sessionId: string
  title: string
  terminal: Terminal
  fitAddon: FitAddon
  container?: HTMLElement
  /** 创建终端时的工作区根路径（trace 跳转 candidateRoots 之一） */
  cwd: string
}

// 最近一次从 workspaceApi.getInfo 取到的根路径（trace 跳转 candidateRoots 的第二候选）
let lastKnownRootPath = ''

const rootEl = ref<HTMLElement | null>(null)
const tabs = reactive<TerminalTab[]>([])
const activeSessionId = ref<string | null>(null)
const containerRefs = new Map<string, HTMLElement>()

let unsubData: (() => void) | null = null
let unsubExit: (() => void) | null = null
let unsubCmdNew: (() => void) | null = null
let unsubCmdKill: (() => void) | null = null

let resizeObserver: ResizeObserver | null = null

// ── 容器 ref 管理 ──
function setContainerRef(sessionId: string, el: HTMLElement | null) {
  if (el) {
    containerRefs.set(sessionId, el)
    // 终端实例已创建但还未挂载到 DOM 时，此时挂载
    const tab = tabs.find((t) => t.sessionId === sessionId)
    if (tab && !tab.container) {
      tab.container = el
      try {
        tab.terminal.open(el)
        tab.fitAddon.fit()
      } catch (e) {
        console.error('[Terminal] open failed:', e)
      }
    }
  }
}

// ── 创建终端 ──
async function createTerminal() {
  // 最大终端数限制（未公开的设计文档 §9）
  if (tabs.length >= MAX_TERMINALS) {
    console.warn(`[Terminal] 已达到最大终端数量（${MAX_TERMINALS}），请先关闭旧终端`)
    return
  }

  // 从 workspaceApi 获取当前工作区根路径作为终端 cwd
  let cwd = '.'
  try {
    const wsInfo = await workspaceApi.getInfo()
    if (wsInfo && wsInfo.rootPath) {
      cwd = wsInfo.rootPath
    }
  } catch {
    // workspaceApi 不可用（未打开项目），使用默认 cwd
  }

  const cols = 80
  const rows = 24

  let sessionId: string
  try {
    const result = await terminalApi.create({ cwd, size: { cols, rows } })
    sessionId = result.sessionId
  } catch (e) {
    console.error('[Terminal] 创建终端失败:', e)
    return
  }

  // 创建 xterm 实例
  const terminal = new Terminal({
    cursorBlink: true,
    fontSize: 14,
    fontFamily: '"JetBrains Mono", Consolas, "Courier New", monospace',
    theme: {
      background: '#1e1f22',
      foreground: '#d4d4d4',
      cursor: '#c97a2e',
      selectionBackground: '#264f78',
      black: '#1e1f22',
      red: '#f44747',
      green: '#6a9955',
      yellow: '#d7ba7d',
      blue: '#569cd6',
      magenta: '#c586c0',
      cyan: '#4ec9b0',
      white: '#d4d4d4',
    },
  })

  const fitAddon = new FitAddon()
  terminal.loadAddon(fitAddon)
  terminal.loadAddon(new WebLinksAddon())

  // ── trace-jump link provider（未公开的设计文档 §3）──
  // 每行渲染时 findTraceMatches 纯函数拆链（零 RPC）；点击激活时跳过 stat 预校验
  // 直接拼路径跳转，文件不存在走 openEditorTab 的 readFile 既有错误提示。
  registerTraceLinks(terminal, () => ({ cwd, rootPath: lastKnownRootPath }))

  const tab: TerminalTab = {
    sessionId,
    title: `终端 ${tabs.length + 1}`,
    terminal,
    fitAddon,
    cwd,
  }

  tabs.push(tab)
  activeSessionId.value = sessionId

  // 等待 DOM 更新后挂载
  await nextTick()
  const container = containerRefs.get(sessionId)
  if (container) {
    tab.container = container
    try {
      terminal.open(container)
      fitAddon.fit()
    } catch (e) {
      console.error('[Terminal] open failed:', e)
    }
  }

  // 监听用户输入 → 发送到后端（字节级 Base64）
  terminal.onData((data: string) => {
    const encoded = bytesToBase64(textEncoder.encode(data))
    terminalApi.write(sessionId, encoded).catch((e) => console.error('[Terminal] write failed:', e))
  })

  // 监听容器内 resize → 通知后端
  terminal.onResize(({ cols, rows }) => {
    terminalApi.resize(sessionId, cols, rows).catch(() => {})
  })

  // 聚焦
  terminal.focus()
}

// ── trace-jump：xterm link provider（未公开的设计文档 §3）──
// xterm 渲染行时回调 provideLinks（bufferLineNumber 为 1 基 buffer 行号）；
// 行文本 translateToString(true)（trim 右侧空白）经 findTraceMatches 拆链，
// 命中区间映射为 xterm cell 坐标（1 基，end 为包含端 = 字符区间右开索引）。
// 已知限制（记入 overview 风险表）：CJK 宽字符下 cell 索引与字符串索引错位
// （路径主体 ASCII，接受）；xterm 软换行跨 buffer line 的长路径不拼接（P1）。
function registerTraceLinks(terminal: Terminal, getRoots: () => { cwd: string; rootPath: string }) {
  const provider: ILinkProvider = {
    provideLinks(bufferLineNumber: number, callback: (links: ILink[] | undefined) => void) {
      const line = terminal.buffer.active.getLine(bufferLineNumber - 1)?.translateToString(true)
      if (!line) {
        callback([])
        return
      }
      const matches = findTraceMatches(line)
      if (matches.length === 0) {
        callback([])
        return
      }
      const links: ILink[] = matches.map((m) => ({
        range: {
          // xterm 坐标 1 基：start.x = 字符起始 + 1，end.x = 区间右开索引（包含端 cell）
          start: { x: m.start + 1, y: bufferLineNumber },
          end: { x: m.end, y: bufferLineNumber },
        },
        text: line.slice(m.start, m.end),
        activate: (_event: MouseEvent, _text: string) => {
          const { cwd, rootPath } = getRoots()
          // candidateRoots = [该终端创建时的 cwd, 当前 workspace rootPath]；
          // 终端场景跳过 stat 预校验（§1.2 策略）：用户手势直接跳，
          // 文件不存在走 openEditorTab 的 readFile 既有错误提示路径（避免每行渲染都打 RPC）
          resolveTraceTarget(m, [cwd, rootPath], { statCheck: false }).then((resolved) => {
            if (resolved) jumpToTrace(resolved)
          })
        },
      }))
      callback(links)
    },
  }
  terminal.registerLinkProvider(provider)
}

// ── 激活标签 ──
function activateTab(sessionId: string) {
  activeSessionId.value = sessionId
  const tab = tabs.find((t) => t.sessionId === sessionId)
  if (tab) {
    nextTick(() => {
      try {
        tab.fitAddon.fit()
        tab.terminal.focus()
      } catch (e) {
        console.error('[Terminal] activate fit failed:', e)
      }
    })
  }
}

// ── 关闭标签 ──
async function closeTab(sessionId: string) {
  const idx = tabs.findIndex((t) => t.sessionId === sessionId)
  if (idx < 0) return

  const tab = tabs[idx]
  tab.terminal.dispose()
  containerRefs.delete(sessionId)
  tabs.splice(idx, 1)

  // 通知后端销毁 PTY
  try {
    await terminalApi.kill(sessionId)
  } catch (e) {
    console.error('[Terminal] kill failed:', e)
  }

  // 激活相邻标签
  if (activeSessionId.value === sessionId) {
    const nextTab = tabs[Math.min(idx, tabs.length - 1)]
    if (nextTab) {
      activateTab(nextTab.sessionId)
    } else {
      activeSessionId.value = null
    }
  }
}

// ── 关闭所有终端（标签栏右侧 ✕，唯一显式全关入口）──
// 面板切换/收起走 KeepAlive 保活不销毁会话；仅此入口销毁全部 xterm 实例
// 与后端 PTY，并收起面板（下次展开自动新建终端）。
// 收起走 PanelContainer 注入的 close（精确收起当前宿主面板）；脱离面板宿主时兜底走视图动作。
const panelContext = inject<{ close: () => void } | null>('panelContext', null)

async function closeAllTerminals() {
  if (tabs.length === 0) return

  const closed = [...tabs]
  activeSessionId.value = null
  tabs.splice(0)
  containerRefs.clear()

  for (const tab of closed) {
    try {
      tab.terminal.dispose()
    } catch {
      // 重复 dispose 忽略
    }
    terminalApi.kill(tab.sessionId).catch((e) => console.error('[Terminal] kill failed:', e))
  }

  if (panelContext) {
    panelContext.close()
  } else {
    emitViewAction({ viewId: 'terminal', action: 'close' })
  }
}

onMounted(() => {
  // 终端输出数据
  unsubData = onTerminalData(({ sessionId, data }) => {
    const tab = tabs.find((t) => t.sessionId === sessionId)
    if (tab) {
      // base64ToBytes 在 api/terminal 中；这里延迟导入避免循环
      import('@/api/terminal').then(({ base64ToBytes }) => {
        // 直接写 Uint8Array，保留原始字节（含 ANSI 转义），不做 UTF-8 解码
        try {
          tab.terminal.write(base64ToBytes(data))
        } catch (e) {
          console.error('[Terminal] write output failed:', e)
        }
      })
    }
  })

  // 终端退出
  unsubExit = onTerminalExit(({ sessionId }) => {
    const tab = tabs.find((t) => t.sessionId === sessionId)
    if (tab) {
      tab.terminal.write('\r\n\x1b[90m[进程已退出]\x1b[0m\r\n')
    }
  })

  // 命令系统接入：terminal.new 事件
  unsubCmdNew = on('terminal:new', () => {
    createTerminal()
  })
  // 命令系统接入：terminal.kill-active 事件
  unsubCmdKill = on('terminal:kill-active', () => {
    if (activeSessionId.value) {
      closeTab(activeSessionId.value)
    }
  })

  // 容器尺寸自适应
  if (rootEl.value) {
    resizeObserver = new ResizeObserver(() => {
      const tab = tabs.find((t) => t.sessionId === activeSessionId.value)
      if (tab?.container) {
        try {
          tab.fitAddon.fit()
        } catch (e) {
          // fit 在 dispose 后可能抛错，忽略
        }
      }
    })
    resizeObserver.observe(rootEl.value)
  }

  // 自动创建第一个终端
  createTerminal()
})

// ── KeepAlive 保活（views.json keepAlive: true + BottomPanel KeepAlive）──
// 面板切走/收起仅失活（DOM 摘除、实例与滚动缓冲保留），切回重新挂回。
let wasDeactivated = false

onDeactivated(() => {
  wasDeactivated = true
})

onActivated(() => {
  // 初次挂载紧跟的 activated 跳过：onMounted 已发起自动建终端（异步进行中，防双开）
  if (!wasDeactivated) return
  wasDeactivated = false

  const tab = tabs.find((t) => t.sessionId === activeSessionId.value)
  if (tab) {
    // DOM 挂回后尺寸可能已变（失活期间无 resize 通知），重算并聚焦
    nextTick(() => {
      try {
        tab.fitAddon.fit()
        tab.terminal.focus()
      } catch (e) {
        console.error('[Terminal] reactivate fit failed:', e)
      }
    })
  } else {
    // ✕ 全关后再展开面板：无会话可恢复，自动新建
    createTerminal()
  }
})

onUnmounted(() => {
  // 取消订阅
  unsubData?.()
  unsubExit?.()
  unsubCmdNew?.()
  unsubCmdKill?.()
  resizeObserver?.disconnect()

  // 清理所有 xterm 实例并销毁后端 PTY（KeepAlive 下 unmount 仅发生于
  // 错误边界重建/应用卸载，此时不应残留孤儿会话进程）
  for (const tab of tabs) {
    try {
      tab.terminal.dispose()
    } catch {
      // 重复 dispose 忽略
    }
    terminalApi.kill(tab.sessionId).catch(() => {})
  }
  tabs.splice(0)
})
</script>

<style scoped>
.terminal-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg-darkest, #1e1f22);
}

.terminal-tabs {
  display: flex;
  align-items: center;
  height: 28px;
  background: var(--bg-dark, #2b2d30);
  border-bottom: 1px solid var(--border-color, #3c3c3c);
  padding: 0 4px;
  flex-shrink: 0;
}

.terminal-tab {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px 10px;
  height: 24px;
  font-size: 11px;
  color: var(--text-secondary, #9a9a9a);
  cursor: pointer;
  border-radius: 3px 3px 0 0;
  transition: color 0.15s, background 0.15s;
}

.terminal-tab:hover {
  color: var(--text-primary, #d4d4d4);
  background: var(--bg-darker, #353639);
}

.terminal-tab.active {
  color: var(--text-bright, #ffffff);
  background: var(--bg-darkest, #1e1f22);
}

.tab-close {
  margin-left: 4px;
  opacity: 0.5;
  font-size: 14px;
  line-height: 1;
}

.tab-close:hover {
  opacity: 1;
  color: var(--accent-red, #f44747);
}

.tab-new {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  font-size: 16px;
  color: var(--text-secondary, #9a9a9a);
  cursor: pointer;
  border-radius: 3px;
}

.tab-new:hover {
  color: var(--text-bright, #ffffff);
  background: var(--bg-darker, #353639);
}

/* 标题栏最右 ✕：margin-left:auto 推到行尾 */
.tabs-close {
  margin-left: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  font-size: 13px;
  color: var(--text-secondary, #9a9a9a);
  cursor: pointer;
  border-radius: 3px;
}

.tabs-close:hover {
  color: var(--accent-red, #f44747);
  background: var(--bg-darker, #353639);
}

.terminal-instances {
  flex: 1;
  position: relative;
  overflow: hidden;
}

.terminal-instance {
  width: 100%;
  height: 100%;
}

.terminal-instance :deep(.xterm) {
  height: 100%;
  padding: 4px;
}

/* xterm 终端滚动条深色化（.xterm-viewport 由 xterm.js 内部管理，需 :deep 穿透） */
.terminal-instance :deep(.xterm-viewport::-webkit-scrollbar) { width: 8px; height: 8px; }
.terminal-instance :deep(.xterm-viewport::-webkit-scrollbar-track) { background: transparent; }
.terminal-instance :deep(.xterm-viewport::-webkit-scrollbar-thumb) {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.terminal-instance :deep(.xterm-viewport::-webkit-scrollbar-thumb:hover) { background: #5a5d5f; }

.terminal-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-secondary, #9a9a9a);
  gap: 12px;
}

.btn-new-terminal {
  padding: 6px 16px;
  background: var(--accent-orange, #c97a2e);
  color: #fff;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 13px;
}

.btn-new-terminal:hover {
  background: var(--accent-orange-light, #d4893e);
}
</style>
